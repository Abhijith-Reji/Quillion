import type { FastifyInstance, FastifyReply } from 'fastify';
import argon2 from 'argon2';
import { z } from 'zod';
import { getEnv } from '../env.js';
import { withSystemTx, withTenantTx } from '../db/pool.js';
import { ApiError } from '../lib/errors.js';
import { generateOpaqueToken, sha256Hex } from '../lib/crypto.js';
import { signAccessToken } from '../lib/jwt.js';
import { requireActiveSession, requireAuth } from '../lib/auth-hooks.js';

const registerSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(72),
  display_name: z.string().trim().min(1).max(120),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(72),
});

const changePasswordSchema = z.object({
  current_password: z.string().min(1).max(72),
  new_password: z.string().min(8).max(72),
});

const updateProfileSchema = z.object({
  display_name: z.string().trim().min(1).max(120),
});

function setRefreshCookie(reply: FastifyReply, rawToken: string): void {
  const env = getEnv();
  reply.setCookie(env.COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax',
    path: '/api/auth',
    maxAge: env.JWT_REFRESH_TTL_SECONDS,
  });
}

function clearRefreshCookie(reply: FastifyReply): void {
  const env = getEnv();
  reply.clearCookie(env.COOKIE_NAME, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax',
    path: '/api/auth',
  });
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  // Public status so /register can show remaining capacity cleanly
  app.get('/api/auth/registration-status', async () => {
    return withSystemTx(async (client) => {
      const cfg = await client.query<{ max_users: number }>('SELECT max_users FROM instance_ai_config WHERE id = 1');
      const count = await client.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM users');
      const maxUsers = cfg.rows[0]?.max_users ?? 10;
      const currentUsers = Number(count.rows[0]?.cnt ?? '0');
      return {
        registration_open: currentUsers < maxUsers,
        max_users: maxUsers,
        current_users: currentUsers,
      };
    });
  });

  app.post('/api/auth/register', async (req, reply) => {
    const body = registerSchema.parse(req.body);
    const email = body.email.toLowerCase();
    const env = getEnv();
    const passwordHash = await argon2.hash(body.password, { type: argon2.argon2id });

    const created = await withSystemTx(async (client) => {
      // Lock singleton row to enforce max_users atomically against concurrent signups
      const cfg = await client.query<{ max_users: number; default_llm_model: string; default_num_ctx: number }>(
        `SELECT max_users, default_llm_model, default_num_ctx
         FROM instance_ai_config
         WHERE id = 1
         FOR UPDATE`,
      );
      const maxUsers = cfg.rows[0]?.max_users ?? 10;
      const defaultModel = cfg.rows[0]?.default_llm_model ?? env.DEFAULT_LLM_MODEL;
      const defaultCtx = cfg.rows[0]?.default_num_ctx ?? env.DEFAULT_NUM_CTX;

      const userCountRes = await client.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM users');
      const userCount = Number(userCountRes.rows[0]?.cnt ?? '0');
      if (userCount >= maxUsers) {
        throw new ApiError(
          403,
          `Account registration limit (${maxUsers}) reached. Contact an administrator.`,
          'REGISTRATION_LIMIT_REACHED',
        );
      }

      const existing = await client.query('SELECT 1 FROM users WHERE LOWER(email) = $1', [email]);
      if (existing.rowCount && existing.rowCount > 0) {
        throw new ApiError(409, 'An account with this email already exists');
      }

      const tenantRes = await client.query<{ id: string }>(
        `INSERT INTO tenants (name, type) VALUES ($1, 'individual') RETURNING id`,
        [`${body.display_name} Workspace`],
      );
      const tenantId = tenantRes.rows[0]!.id;

      // Always force role = 'user' on public registration
      const userRes = await client.query<{
        id: string;
        tenant_id: string;
        email: string;
        display_name: string;
        role: 'user' | 'admin';
        status: string;
        storage_quota_bytes: string;
        storage_used_bytes: string;
      }>(
        `INSERT INTO users (tenant_id, email, password_hash, display_name, role, status, storage_quota_bytes)
         VALUES ($1, $2, $3, $4, 'user', 'active', $5)
         RETURNING id, tenant_id, email, display_name, role, status, storage_quota_bytes, storage_used_bytes`,
        [tenantId, email, passwordHash, body.display_name, env.DEFAULT_STORAGE_QUOTA_BYTES],
      );
      const user = userRes.rows[0]!;

      await client.query(
        `INSERT INTO categories (tenant_id, user_id, name, is_default, is_active)
         VALUES ($1, $2, 'General', true, true)`,
        [tenantId, user.id],
      );

      await client.query(
        `INSERT INTO workspace_ai_settings (tenant_id, user_id, llm_model, max_context_tokens)
         VALUES ($1, $2, $3, $4)`,
        [tenantId, user.id, defaultModel, defaultCtx],
      );

      const sessionRes = await client.query<{ id: string }>(
        `INSERT INTO auth_sessions (user_id, tenant_id, user_agent, ip_address, expires_at)
         VALUES ($1, $2, $3, $4, now() + ($5 || ' seconds')::interval)
         RETURNING id`,
        [
          user.id,
          tenantId,
          req.headers['user-agent'] || null,
          req.ip || null,
          String(env.JWT_REFRESH_TTL_SECONDS),
        ],
      );
      const sessionId = sessionRes.rows[0]!.id;

      const rawRt = generateOpaqueToken(32);
      const rtHash = sha256Hex(rawRt);
      await client.query(
        `INSERT INTO refresh_tokens (session_id, tenant_id, token_hash, expires_at)
         VALUES ($1, $2, $3, now() + ($4 || ' seconds')::interval)`,
        [sessionId, tenantId, rtHash, String(env.JWT_REFRESH_TTL_SECONDS)],
      );

      return { user, sessionId, rawRt };
    });

    const accessToken = await signAccessToken({
      userId: created.user.id,
      sessionId: created.sessionId,
      tenantId: created.user.tenant_id,
      role: created.user.role,
    });

    setRefreshCookie(reply, created.rawRt);
    reply.code(201).send({
      access_token: accessToken,
      user: {
        id: created.user.id,
        tenant_id: created.user.tenant_id,
        email: created.user.email,
        display_name: created.user.display_name,
        role: created.user.role,
        status: created.user.status,
        storage_quota_bytes: Number(created.user.storage_quota_bytes),
        storage_used_bytes: Number(created.user.storage_used_bytes),
      },
    });
  });

  app.post('/api/auth/login', async (req, reply) => {
    const body = loginSchema.parse(req.body);
    const email = body.email.toLowerCase();
    const env = getEnv();

    const userRow = await withSystemTx(async (client) => {
      const res = await client.query<{
        id: string;
        tenant_id: string;
        email: string;
        password_hash: string;
        display_name: string;
        role: 'user' | 'admin';
        status: string;
        storage_quota_bytes: string;
        storage_used_bytes: string;
      }>(
        `SELECT id, tenant_id, email, password_hash, display_name, role, status, storage_quota_bytes, storage_used_bytes
         FROM users
         WHERE LOWER(email) = $1`,
        [email],
      );
      return res.rows[0] || null;
    });

    if (!userRow) {
      throw new ApiError(401, 'Invalid email or password');
    }
    if (userRow.status !== 'active') {
      throw new ApiError(403, 'Account is suspended');
    }
    const valid = await argon2.verify(userRow.password_hash, body.password);
    if (!valid) {
      throw new ApiError(401, 'Invalid email or password');
    }

    const { sessionId, rawRt } = await withSystemTx(async (client) => {
      const sessionRes = await client.query<{ id: string }>(
        `INSERT INTO auth_sessions (user_id, tenant_id, user_agent, ip_address, expires_at)
         VALUES ($1, $2, $3, $4, now() + ($5 || ' seconds')::interval)
         RETURNING id`,
        [
          userRow.id,
          userRow.tenant_id,
          req.headers['user-agent'] || null,
          req.ip || null,
          String(env.JWT_REFRESH_TTL_SECONDS),
        ],
      );
      const sid = sessionRes.rows[0]!.id;
      const rt = generateOpaqueToken(32);
      await client.query(
        `INSERT INTO refresh_tokens (session_id, tenant_id, token_hash, expires_at)
         VALUES ($1, $2, $3, now() + ($4 || ' seconds')::interval)`,
        [sid, userRow.tenant_id, sha256Hex(rt), String(env.JWT_REFRESH_TTL_SECONDS)],
      );
      return { sessionId: sid, rawRt: rt };
    });

    const accessToken = await signAccessToken({
      userId: userRow.id,
      sessionId,
      tenantId: userRow.tenant_id,
      role: userRow.role,
    });

    setRefreshCookie(reply, rawRt);
    return {
      access_token: accessToken,
      user: {
        id: userRow.id,
        tenant_id: userRow.tenant_id,
        email: userRow.email,
        display_name: userRow.display_name,
        role: userRow.role,
        status: userRow.status,
        storage_quota_bytes: Number(userRow.storage_quota_bytes),
        storage_used_bytes: Number(userRow.storage_used_bytes),
      },
    };
  });

  app.post('/api/auth/refresh', async (req, reply) => {
    const env = getEnv();
    const rawCookie = req.cookies[env.COOKIE_NAME];
    if (!rawCookie) {
      clearRefreshCookie(reply);
      throw new ApiError(401, 'Refresh token missing', 'TOKEN_MISSING');
    }

    const tokenHash = sha256Hex(rawCookie);

    const outcome = await withSystemTx(async (client) => {
      const tokRes = await client.query<{
        id: string;
        session_id: string;
        tenant_id: string;
        expires_at: string;
        consumed_at: string | null;
        user_id: string;
        role: 'user' | 'admin';
        status: string;
        session_revoked_at: string | null;
        session_expires_at: string;
      }>(
        `SELECT
           rt.id, rt.session_id, rt.tenant_id, rt.expires_at, rt.consumed_at,
           s.user_id, s.revoked_at AS session_revoked_at, s.expires_at AS session_expires_at,
           u.role, u.status
         FROM refresh_tokens rt
         INNER JOIN auth_sessions s ON s.id = rt.session_id
         INNER JOIN users u ON u.id = s.user_id
         WHERE rt.token_hash = $1
         FOR UPDATE OF rt`,
        [tokenHash],
      );

      if (tokRes.rowCount === 0) {
        return { kind: 'invalid' as const };
      }

      const row = tokRes.rows[0]!;
      // Replay of consumed token -> revoke entire session family immediately
      if (row.consumed_at !== null) {
        await client.query(
          `UPDATE auth_sessions
           SET revoked_at = COALESCE(revoked_at, now()), revoked_reason = 'token_reuse_detected'
           WHERE id = $1`,
          [row.session_id],
        );
        return { kind: 'reuse' as const };
      }

      if (
        row.session_revoked_at !== null ||
        new Date(row.expires_at).getTime() <= Date.now() ||
        new Date(row.session_expires_at).getTime() <= Date.now() ||
        row.status !== 'active'
      ) {
        return { kind: 'expired' as const };
      }

      const newRawRt = generateOpaqueToken(32);
      const newRtHash = sha256Hex(newRawRt);
      const insertRes = await client.query<{ id: string }>(
        `INSERT INTO refresh_tokens (session_id, tenant_id, token_hash, expires_at)
         VALUES ($1, $2, $3, now() + ($4 || ' seconds')::interval)
         RETURNING id`,
        [row.session_id, row.tenant_id, newRtHash, String(env.JWT_REFRESH_TTL_SECONDS)],
      );
      const newTokenId = insertRes.rows[0]!.id;

      await client.query(
        `UPDATE refresh_tokens SET consumed_at = now(), replaced_by = $2 WHERE id = $1`,
        [row.id, newTokenId],
      );
      await client.query(`UPDATE auth_sessions SET last_used_at = now() WHERE id = $1`, [row.session_id]);

      return {
        kind: 'ok' as const,
        userId: row.user_id,
        sessionId: row.session_id,
        tenantId: row.tenant_id,
        role: row.role,
        newRawRt,
      };
    });

    if (outcome.kind === 'reuse') {
      clearRefreshCookie(reply);
      throw new ApiError(401, 'Refresh token reuse detected. Session revoked.', 'TOKEN_REUSE_DETECTED');
    }
    if (outcome.kind !== 'ok') {
      clearRefreshCookie(reply);
      throw new ApiError(401, 'Session expired. Please sign in again.', 'SESSION_EXPIRED');
    }

    const accessToken = await signAccessToken({
      userId: outcome.userId,
      sessionId: outcome.sessionId,
      tenantId: outcome.tenantId,
      role: outcome.role,
    });

    setRefreshCookie(reply, outcome.newRawRt);
    return { access_token: accessToken };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const env = getEnv();
    const rawCookie = req.cookies[env.COOKIE_NAME];
    if (rawCookie) {
      const tokenHash = sha256Hex(rawCookie);
      await withSystemTx(async (client) => {
        await client.query(
          `UPDATE auth_sessions
           SET revoked_at = COALESCE(revoked_at, now()), revoked_reason = 'user_logout'
           WHERE id = (SELECT session_id FROM refresh_tokens WHERE token_hash = $1)`,
          [tokenHash],
        );
      });
    }
    clearRefreshCookie(reply);
    return { ok: true };
  });

  app.get('/api/me', { preHandler: [requireAuth] }, async (req) => {
    const auth = req.auth!;
    return withTenantTx(auth, async (client) => {
      const userRes = await client.query<{
        id: string;
        tenant_id: string;
        email: string;
        display_name: string;
        role: 'user' | 'admin';
        status: string;
        storage_quota_bytes: string;
        storage_used_bytes: string;
        created_at: string;
      }>(
        `SELECT id, tenant_id, email, display_name, role, status, storage_quota_bytes, storage_used_bytes, created_at
         FROM users WHERE id = $1`,
        [auth.userId],
      );
      const user = userRes.rows[0];
      if (!user) throw new ApiError(404, 'User not found');

      const docCountRes = await client.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM documents WHERE user_id = $1`,
        [auth.userId],
      );

      const sessionsRes = await client.query<{
        id: string;
        user_agent: string | null;
        ip_address: string | null;
        created_at: string;
        last_used_at: string;
        expires_at: string;
      }>(
        `SELECT id, user_agent, ip_address, created_at, last_used_at, expires_at
         FROM auth_sessions
         WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
         ORDER BY last_used_at DESC`,
        [auth.userId],
      );

      return {
        id: user.id,
        tenant_id: user.tenant_id,
        email: user.email,
        display_name: user.display_name,
        role: user.role,
        status: user.status,
        storage_quota_bytes: Number(user.storage_quota_bytes),
        storage_used_bytes: Number(user.storage_used_bytes),
        document_count: Number(docCountRes.rows[0]?.cnt ?? '0'),
        current_session_id: auth.sessionId,
        created_at: user.created_at,
        sessions: sessionsRes.rows,
      };
    });
  });

  app.patch('/api/me', { preHandler: [requireActiveSession] }, async (req) => {
    const auth = req.auth!;
    const body = updateProfileSchema.parse(req.body);
    return withTenantTx(auth, async (client) => {
      const res = await client.query(
        `UPDATE users SET display_name = $2, updated_at = now() WHERE id = $1
         RETURNING id, display_name`,
        [auth.userId, body.display_name],
      );
      return res.rows[0];
    });
  });

  app.post('/api/me/password', { preHandler: [requireActiveSession] }, async (req) => {
    const auth = req.auth!;
    const body = changePasswordSchema.parse(req.body);
    const hash = await withTenantTx(auth, async (client) => {
      const res = await client.query<{ password_hash: string }>(
        'SELECT password_hash FROM users WHERE id = $1',
        [auth.userId],
      );
      return res.rows[0]?.password_hash || null;
    });
    if (!hash || !(await argon2.verify(hash, body.current_password))) {
      throw new ApiError(400, 'Current password is incorrect');
    }
    const newHash = await argon2.hash(body.new_password, { type: argon2.argon2id });
    await withTenantTx(auth, async (client) => {
      await client.query(`UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`, [
        auth.userId,
        newHash,
      ]);
      // Revoke other active sessions after password change
      await client.query(
        `UPDATE auth_sessions
         SET revoked_at = now(), revoked_reason = 'password_changed'
         WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`,
        [auth.userId, auth.sessionId],
      );
    });
    return { ok: true };
  });

  app.delete('/api/me/sessions/:sessionId', { preHandler: [requireActiveSession] }, async (req) => {
    const auth = req.auth!;
    const { sessionId } = z.object({ sessionId: z.string().uuid() }).parse(req.params);
    await withTenantTx(auth, async (client) => {
      const res = await client.query(
        `UPDATE auth_sessions
         SET revoked_at = COALESCE(revoked_at, now()), revoked_reason = 'user_revoked'
         WHERE id = $1 AND user_id = $2`,
        [sessionId, auth.userId],
      );
      if (res.rowCount === 0) throw new ApiError(404, 'Session not found');
    });
    return { ok: true };
  });
}
