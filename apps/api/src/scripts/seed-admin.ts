import argon2 from 'argon2';
import { getEnv } from '../config/env.js';
import { closePool, withSystemTx } from '../db/pool.js';

async function main(): Promise<void> {
  const email = (process.env['ADMIN_EMAIL'] || '').trim().toLowerCase();
  const password = process.env['ADMIN_PASSWORD'] || '';
  const displayName = (process.env['ADMIN_DISPLAY_NAME'] || 'Workspace Admin').trim();

  if (!email || !email.includes('@')) {
    throw new Error('Set ADMIN_EMAIL to a valid email address before running seed:admin');
  }
  if (password.length < 8) {
    throw new Error('Set ADMIN_PASSWORD (at least 8 characters) before running seed:admin');
  }

  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
  const env = getEnv();

  await withSystemTx(async (client) => {
    const existing = await client.query<{ id: string; tenant_id: string }>(
      'SELECT id, tenant_id FROM users WHERE LOWER(email) = $1',
      [email],
    );

    const existingAdmin = await client.query<{ id: string; email: string }>(
      `SELECT id, email FROM users WHERE role = 'admin' LIMIT 1`,
    );

    if (
      existingAdmin.rowCount &&
      existingAdmin.rowCount > 0 &&
      existingAdmin.rows[0]!.email.toLowerCase() !== email
    ) {
      throw new Error(
        `An admin account already exists (${existingAdmin.rows[0]!.email}). Quillion allows only one admin account.`,
      );
    }

    if (existing.rowCount && existing.rowCount > 0) {
      const user = existing.rows[0]!;
      await client.query(
        `UPDATE users
         SET role = 'admin', status = 'active', password_hash = $1, display_name = $2, updated_at = now()
         WHERE id = $3`,
        [passwordHash, displayName, user.id],
      );
      console.log(`Updated existing admin user: ${email}`);
      return;
    }

    const tenantRes = await client.query<{ id: string }>(
      `INSERT INTO tenants (name, type) VALUES ($1, 'individual') RETURNING id`,
      [`${displayName} Workspace`],
    );
    const tenantId = tenantRes.rows[0]!.id;

    const userRes = await client.query<{ id: string }>(
      `INSERT INTO users (tenant_id, email, password_hash, display_name, role, status, storage_quota_bytes)
       VALUES ($1, $2, $3, $4, 'admin', 'active', $5)
       RETURNING id`,
      [tenantId, email, passwordHash, displayName, env.DEFAULT_STORAGE_QUOTA_BYTES],
    );
    const userId = userRes.rows[0]!.id;

    await client.query(
      `INSERT INTO categories (tenant_id, user_id, name, is_default, is_active)
       VALUES ($1, $2, 'General', true, true)
       ON CONFLICT DO NOTHING`,
      [tenantId, userId],
    );

    await client.query(
      `INSERT INTO workspace_ai_settings (tenant_id, user_id, llm_model, max_context_tokens)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (tenant_id, user_id) DO NOTHING`,
      [tenantId, userId, env.DEFAULT_LLM_MODEL, env.DEFAULT_NUM_CTX],
    );

    console.log(`Seeded new admin user: ${email} (tenant: ${tenantId})`);
  });

  await closePool();
}

main().catch(async (err) => {
  console.error('seed:admin failed:', err);
  await closePool();
  process.exit(1);
});
