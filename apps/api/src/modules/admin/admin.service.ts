import argon2 from 'argon2';
import { getEnv } from '../../config/env.js';
import { AUTO_LOGOUT_LIMITS } from '../../config/session-policy.js';
import { withSystemTx } from '../../db/pool.js';
import { encryptSecret } from '../../lib/crypto.js';
import { ApiError } from '../../lib/errors.js';
import { validateAiEndpointUrl } from '../../lib/ssrf.js';
import { loadInstanceAiConfig } from '../../services/ollama.js';

export async function getAdminConfig() {
  const cfg = await loadInstanceAiConfig();
  const stats = await withSystemTx(async (client) => {
    const [userRes, docRes, activeDocRes, driftRes] = await Promise.all([
      client.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM users'),
      client.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM documents'),
      client.query<{ cnt: string }>(
        'SELECT COUNT(*)::text AS cnt FROM documents WHERE is_active = true AND active_version_id IS NOT NULL',
      ),
      client.query<{ active_chunks: string; mismatched_chunks: string }>(
        `SELECT
           COUNT(*)::text AS active_chunks,
           COUNT(*) FILTER (WHERE embedding_model <> $1)::text AS mismatched_chunks
         FROM document_chunks
         WHERE is_active = true`,
        [cfg.embedding_model],
      ),
    ]);
    return {
      current_users: Number(userRes.rows[0]?.cnt ?? '0'),
      total_documents: Number(docRes.rows[0]?.cnt ?? '0'),
      active_documents: Number(activeDocRes.rows[0]?.cnt ?? '0'),
      active_chunks: Number(driftRes.rows[0]?.active_chunks ?? '0'),
      mismatched_chunks: Number(driftRes.rows[0]?.mismatched_chunks ?? '0'),
    };
  });

  return {
    config: {
      endpoint_url: cfg.endpoint_url,
      allowed_hosts: cfg.allowed_hosts_json,
      has_api_key: Boolean(cfg.api_key_encrypted),
      default_llm_model: cfg.default_llm_model,
      embedding_model: cfg.embedding_model,
      embedding_dim: cfg.embedding_dim,
      default_num_ctx: cfg.default_num_ctx,
      max_users: cfg.max_users,
      auto_logout_enabled: cfg.auto_logout_enabled,
      default_auto_logout_minutes: cfg.default_auto_logout_minutes,
      auto_logout_limits: AUTO_LOGOUT_LIMITS,
      updated_at: cfg.updated_at,
    },
    stats,
  };
}

export async function updateAdminConfig(body: {
  endpoint_url?: string;
  default_llm_model?: string;
  embedding_model?: string;
  default_num_ctx?: number;
  max_users?: number;
  auto_logout_enabled?: boolean;
  default_auto_logout_minutes?: number;
  api_key?: string;
}) {
  const current = await loadInstanceAiConfig();

  let validatedEndpoint: string | null = null;
  if (body.endpoint_url) {
    const envAllowed = getEnv()
      .OLLAMA_ALLOWED_HOSTS.split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const allowed = Array.from(new Set([...(current.allowed_hosts_json || []), ...envAllowed]));
    validatedEndpoint = validateAiEndpointUrl(body.endpoint_url, allowed).toString().replace(/\/+$/, '');
  }

  let apiKeyAction: 'keep' | 'clear' | 'set' = 'keep';
  let encryptedKey: string | null = null;
  if (body.api_key !== undefined) {
    const trimmed = body.api_key.trim();
    if (trimmed === '') {
      apiKeyAction = 'clear';
    } else {
      apiKeyAction = 'set';
      encryptedKey = encryptSecret(trimmed);
    }
  }

  const updated = await withSystemTx(async (client) => {
    const res = await client.query(
      `UPDATE instance_ai_config
       SET endpoint_url = COALESCE($1, endpoint_url),
           default_llm_model = COALESCE($2, default_llm_model),
           embedding_model = COALESCE($3, embedding_model),
           default_num_ctx = COALESCE($4, default_num_ctx),
           max_users = COALESCE($5, max_users),
           auto_logout_enabled = COALESCE($6, auto_logout_enabled),
           default_auto_logout_minutes = COALESCE($7, default_auto_logout_minutes),
           api_key_encrypted = CASE
             WHEN $8 = 'clear' THEN NULL
             WHEN $8 = 'set' THEN $9
             ELSE api_key_encrypted
           END,
           updated_at = now()
       WHERE id = 1
       RETURNING endpoint_url, allowed_hosts_json, (api_key_encrypted IS NOT NULL) AS has_api_key,
                 default_llm_model, embedding_model, embedding_dim, default_num_ctx, max_users,
                 auto_logout_enabled, default_auto_logout_minutes, updated_at`,
      [
        validatedEndpoint,
        body.default_llm_model ?? null,
        body.embedding_model ?? null,
        body.default_num_ctx ?? null,
        body.max_users ?? null,
        body.auto_logout_enabled ?? null,
        body.default_auto_logout_minutes ?? null,
        apiKeyAction,
        encryptedKey,
      ],
    );
    return {
      ...res.rows[0],
      auto_logout_limits: AUTO_LOGOUT_LIMITS,
    };
  });

  return { config: updated };
}

export async function reindexActiveDocuments() {
  return withSystemTx(async (client) => {
    const activeDocs = await client.query<{ tenant_id: string; version_id: string }>(
      `SELECT d.tenant_id, d.active_version_id AS version_id
       FROM documents d
       WHERE d.is_active = true AND d.active_version_id IS NOT NULL`,
    );

    let queued = 0;
    for (const row of activeDocs.rows) {
      // Avoid duplicating an already queued/processing job for the same version
      const dup = await client.query(
        `SELECT 1 FROM ingestion_jobs WHERE version_id = $1 AND status IN ('queued', 'processing') LIMIT 1`,
        [row.version_id],
      );
      if (dup.rowCount && dup.rowCount > 0) continue;

      await client.query(`INSERT INTO ingestion_jobs (tenant_id, version_id, status) VALUES ($1, $2, 'queued')`, [
        row.tenant_id,
        row.version_id,
      ]);
      queued++;
    }

    return { queued_count: queued, active_documents: activeDocs.rowCount ?? 0 };
  });
}

export async function getAdminUsersStorage() {
  return withSystemTx(async (client) => {
    const res = await client.query<{
      id: string;
      display_name: string;
      email: string;
      role: string;
      status: string;
      storage_used_bytes: string;
      storage_quota_bytes: string;
      document_count: number;
      created_at: string;
    }>(
      `SELECT u.id, u.display_name, u.email, u.role, u.status,
              u.storage_used_bytes, u.storage_quota_bytes, u.created_at,
              COUNT(d.id)::int AS document_count
       FROM users u
       LEFT JOIN documents d ON d.user_id = u.id
       GROUP BY u.id
       ORDER BY u.storage_used_bytes DESC, u.created_at ASC`,
    );

    const users = res.rows.map((u) => {
      const used = Number(u.storage_used_bytes);
      const quota = Number(u.storage_quota_bytes);
      return {
        id: u.id,
        display_name: u.display_name,
        email: u.email,
        role: u.role,
        status: u.status,
        document_count: u.document_count,
        storage_used_bytes: used,
        storage_quota_bytes: quota,
        usage_percent: quota > 0 ? Number(((used / quota) * 100).toFixed(2)) : 0,
        created_at: u.created_at,
      };
    });

    return {
      users,
      totals: {
        user_count: users.length,
        document_count: users.reduce((sum, u) => sum + u.document_count, 0),
        storage_used_bytes: users.reduce((sum, u) => sum + u.storage_used_bytes, 0),
        storage_quota_bytes: users.reduce((sum, u) => sum + u.storage_quota_bytes, 0),
      },
    };
  });
}

export async function updateAdminUser(
  actorUserId: string,
  targetUserId: string,
  input: { status?: 'active' | 'suspended'; storage_quota_bytes?: number },
) {
  if (actorUserId === targetUserId && input.status === 'suspended') {
    throw new ApiError(400, 'You cannot suspend your own admin account.');
  }

  return withSystemTx(async (client) => {
    const res = await client.query<{
      id: string;
      status: string;
      storage_quota_bytes: string;
    }>(
      `UPDATE users
       SET status = COALESCE($2, status),
           storage_quota_bytes = COALESCE($3, storage_quota_bytes),
           updated_at = now()
       WHERE id = $1
       RETURNING id, status, storage_quota_bytes`,
      [targetUserId, input.status ?? null, input.storage_quota_bytes ?? null],
    );
    if (res.rowCount === 0) {
      throw new ApiError(404, 'User not found');
    }

    if (input.status === 'suspended') {
      await client.query(
        `UPDATE auth_sessions
         SET revoked_at = COALESCE(revoked_at, now()), revoked_reason = 'admin_suspended'
         WHERE user_id = $1 AND revoked_at IS NULL`,
        [targetUserId],
      );
    }

    const row = res.rows[0]!;
    return {
      user: {
        id: row.id,
        status: row.status,
        storage_quota_bytes: Number(row.storage_quota_bytes),
      },
    };
  });
}

export async function resetAdminUserPassword(targetUserId: string, newPassword: string) {
  const newHash = await argon2.hash(newPassword, { type: argon2.argon2id });
  return withSystemTx(async (client) => {
    const res = await client.query(
      `UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1 RETURNING id`,
      [targetUserId, newHash],
    );
    if (res.rowCount === 0) {
      throw new ApiError(404, 'User not found');
    }
    await client.query(
      `UPDATE auth_sessions
       SET revoked_at = COALESCE(revoked_at, now()), revoked_reason = 'admin_password_reset'
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [targetUserId],
    );
    return { ok: true };
  });
}
