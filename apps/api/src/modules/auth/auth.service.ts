import argon2 from 'argon2';
import { getEnv } from '../../config/env.js';
import {
  AUTO_LOGOUT_DEFAULT_MINUTES,
  AUTO_LOGOUT_MAX_MINUTES,
  AUTO_LOGOUT_MIN_MINUTES,
} from '../../config/session-policy.js';
import { withSystemTx, withTenantTx } from '../../db/pool.js';
import { generateOpaqueToken, sha256Hex } from '../../lib/crypto.js';
import { ApiError } from '../../lib/errors.js';
import { signAccessToken, type AuthContext } from '../../lib/jwt.js';

export async function getRegistrationStatus() {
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
}

export async function registerUser(params: {
  email: string;
  password: string;
  displayName: string;
  userAgent: string | null;
  ipAddress: string | null;
}) {
  const env = getEnv();
  const email = params.email.toLowerCase();
  const passwordHash = await argon2.hash(params.password, { type: argon2.argon2id });

  const created = await withSystemTx(async (client) => {
    const cfg = await client.query<{ max_users: number; default_llm_model: string; default_num_ctx: number }>(
      `SELECT max_users, default_llm_model, default_num_ctx FROM instance_ai_config WHERE id = 1 FOR UPDATE`,
    );
    const maxUsers = cfg.rows[0]?.max_users ?? 10;
    const defaultModel = cfg.rows[0]?.default_llm_model ?? env.DEFAULT_LLM_MODEL;
    const defaultCtx = cfg.rows[0]?.default_num_ctx ?? env.DEFAULT_NUM_CTX;

    const countRes = await client.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM users');
    if (Number(countRes.rows[0]?.cnt ?? '0') >= maxUsers) {
      throw new ApiError(
        403,
        `Account registration limit (${maxUsers}) reached. Contact an administrator.`,
        'REGISTRATION_LIMIT_REACHED',
      );
    }

    const dup = await client.query('SELECT 1 FROM users WHERE LOWER(email) = $1', [email]);
    if (dup.rowCount && dup.rowCount > 0) {
      throw new ApiError(409, 'An account with this email already exists');
    }

    const tenantRes = await client.query<{ id: string }>(
      `INSERT INTO tenants (name, type) VALUES ($1, 'individual') RETURNING id`,
      [`${params.displayName} Workspace`],
    );
    const tenantId = tenantRes.rows[0]!.id;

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
      [tenantId, email, passwordHash, params.displayName, env.DEFAULT_STORAGE_QUOTA_BYTES],
    );
    const user = userRes.rows[0]!;

    await client.query(
      `INSERT INTO categories (tenant_id, user_id, name, is_default, is_active) VALUES ($1, $2, 'General', true, true)`,
      [tenantId, user.id],
    );
    await client.query(
      `INSERT INTO workspace_ai_settings (tenant_id, user_id, llm_model, max_context_tokens) VALUES ($1, $2, $3, $4)`,
      [tenantId, user.id, defaultModel, defaultCtx],
    );

    const sessionRes = await client.query<{ id: string }>(
      `INSERT INTO auth_sessions (user_id, tenant_id, user_agent, ip_address, expires_at)
       VALUES ($1, $2, $3, $4, now() + ($5 || ' seconds')::interval) RETURNING id`,
      [user.id, tenantId, params.userAgent, params.ipAddress, String(env.JWT_REFRESH_TTL_SECONDS)],
    );
    const sessionId = sessionRes.rows[0]!.id;

    const rawRt = generateOpaqueToken(32);
    await client.query(
      `INSERT INTO refresh_tokens (session_id, tenant_id, token_hash, expires_at)
       VALUES ($1, $2, $3, now() + ($4 || ' seconds')::interval)`,
      [sessionId, tenantId, sha256Hex(rawRt), String(env.JWT_REFRESH_TTL_SECONDS)],
    );

    return { user, sessionId, rawRt };
  });

  const accessToken = await signAccessToken({
    userId: created.user.id,
    sessionId: created.sessionId,
    tenantId: created.user.tenant_id,
    role: created.user.role,
  });

  return {
    access_token: accessToken,
    refreshToken: created.rawRt,
    user: {
      ...created.user,
      storage_quota_bytes: Number(created.user.storage_quota_bytes),
      storage_used_bytes: Number(created.user.storage_used_bytes),
    },
  };
}

export async function loginUser(params: {
  email: string;
  password: string;
  userAgent: string | null;
  ipAddress: string | null;
}) {
  const env = getEnv();
  const email = params.email.toLowerCase();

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
       FROM users WHERE LOWER(email) = $1`,
      [email],
    );
    return res.rows[0] || null;
  });

  if (!userRow || !(await argon2.verify(userRow.password_hash, params.password))) {
    throw new ApiError(401, 'Invalid email or password');
  }
  if (userRow.status !== 'active') {
    throw new ApiError(403, 'Account is suspended');
  }

  const { sessionId, rawRt } = await withSystemTx(async (client) => {
    const sRes = await client.query<{ id: string }>(
      `INSERT INTO auth_sessions (user_id, tenant_id, user_agent, ip_address, expires_at)
       VALUES ($1, $2, $3, $4, now() + ($5 || ' seconds')::interval) RETURNING id`,
      [userRow.id, userRow.tenant_id, params.userAgent, params.ipAddress, String(env.JWT_REFRESH_TTL_SECONDS)],
    );
    const sid = sRes.rows[0]!.id;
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

  return {
    access_token: accessToken,
    refreshToken: rawRt,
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
}

export async function rotateRefreshToken(rawCookie: string) {
  const env = getEnv();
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
      `SELECT rt.id, rt.session_id, rt.tenant_id, rt.expires_at, rt.consumed_at,
              s.user_id, s.revoked_at AS session_revoked_at, s.expires_at AS session_expires_at,
              u.role, u.status
       FROM refresh_tokens rt
       INNER JOIN auth_sessions s ON s.id = rt.session_id
       INNER JOIN users u ON u.id = s.user_id
       WHERE rt.token_hash = $1
       FOR UPDATE OF rt`,
      [tokenHash],
    );

    if (tokRes.rowCount === 0) return { kind: 'invalid' as const };
    const row = tokRes.rows[0]!;

    if (row.consumed_at !== null) {
      await client.query(
        `UPDATE auth_sessions SET revoked_at = COALESCE(revoked_at, now()), revoked_reason = 'token_reuse_detected' WHERE id = $1`,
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
    const ins = await client.query<{ id: string }>(
      `INSERT INTO refresh_tokens (session_id, tenant_id, token_hash, expires_at)
       VALUES ($1, $2, $3, now() + ($4 || ' seconds')::interval) RETURNING id`,
      [row.session_id, row.tenant_id, sha256Hex(newRawRt), String(env.JWT_REFRESH_TTL_SECONDS)],
    );
    await client.query(`UPDATE refresh_tokens SET consumed_at = now(), replaced_by = $2 WHERE id = $1`, [
      row.id,
      ins.rows[0]!.id,
    ]);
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

  if (outcome.kind !== 'ok') return outcome;

  const accessToken = await signAccessToken({
    userId: outcome.userId,
    sessionId: outcome.sessionId,
    tenantId: outcome.tenantId,
    role: outcome.role,
  });

  return { kind: 'ok' as const, access_token: accessToken, refreshToken: outcome.newRawRt };
}

export async function logoutByCookie(rawCookie?: string): Promise<void> {
  if (!rawCookie) return;
  await withSystemTx(async (client) => {
    await client.query(
      `UPDATE auth_sessions SET revoked_at = COALESCE(revoked_at, now()), revoked_reason = 'user_logout'
       WHERE id = (SELECT session_id FROM refresh_tokens WHERE token_hash = $1)`,
      [sha256Hex(rawCookie)],
    );
  });
}

export async function getCurrentUserProfile(auth: AuthContext) {
  const policy = await withSystemTx(async (client) => {
    const cfgRes = await client.query<{
      auto_logout_enabled: boolean;
      default_auto_logout_minutes: number;
    }>('SELECT auto_logout_enabled, default_auto_logout_minutes FROM instance_ai_config WHERE id = 1');
    return {
      enabled: cfgRes.rows[0]?.auto_logout_enabled ?? true,
      default_minutes: cfgRes.rows[0]?.default_auto_logout_minutes ?? AUTO_LOGOUT_DEFAULT_MINUTES,
    };
  });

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
      auto_logout_minutes: number | null;
      created_at: string;
    }>(
      `SELECT id, tenant_id, email, display_name, role, status, storage_quota_bytes, storage_used_bytes,
              auto_logout_minutes, created_at
       FROM users WHERE id = $1`,
      [auth.userId],
    );
    const user = userRes.rows[0];
    if (!user) throw new ApiError(404, 'User not found');

    const [docRes, sessionsRes] = await Promise.all([
      client.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM documents WHERE user_id = $1`, [auth.userId]),
      client.query(
        `SELECT id, user_agent, ip_address, created_at, last_used_at, expires_at
         FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
         ORDER BY last_used_at DESC`,
        [auth.userId],
      ),
    ]);

    return {
      ...user,
      storage_quota_bytes: Number(user.storage_quota_bytes),
      storage_used_bytes: Number(user.storage_used_bytes),
      document_count: Number(docRes.rows[0]?.cnt ?? '0'),
      current_session_id: auth.sessionId,
      sessions: sessionsRes.rows,
      auto_logout: {
        enabled: policy.enabled,
        timeout_minutes: user.auto_logout_minutes ?? policy.default_minutes,
        user_timeout_minutes: user.auto_logout_minutes,
        default_minutes: policy.default_minutes,
        min_minutes: AUTO_LOGOUT_MIN_MINUTES,
        max_minutes: AUTO_LOGOUT_MAX_MINUTES,
      },
    };
  });
}

export async function updateUserProfile(
  auth: AuthContext,
  input: { display_name?: string; auto_logout_minutes?: number | null },
) {
  const hasAutoLogout = input.auto_logout_minutes !== undefined;
  return withTenantTx(auth, async (client) => {
    const res = await client.query(
      `UPDATE users
       SET display_name = COALESCE($2, display_name),
           auto_logout_minutes = CASE WHEN $3 THEN $4::integer ELSE auto_logout_minutes END,
           updated_at = now()
       WHERE id = $1
       RETURNING id, display_name, auto_logout_minutes`,
      [auth.userId, input.display_name ?? null, hasAutoLogout, input.auto_logout_minutes ?? null],
    );
    return res.rows[0];
  });
}

export async function changeUserPassword(auth: AuthContext, currentPassword: string, newPassword: string) {
  const hash = await withTenantTx(auth, async (client) => {
    const res = await client.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [
      auth.userId,
    ]);
    return res.rows[0]?.password_hash || null;
  });
  if (!hash || !(await argon2.verify(hash, currentPassword))) {
    throw new ApiError(400, 'Current password is incorrect');
  }
  const newHash = await argon2.hash(newPassword, { type: argon2.argon2id });
  await withTenantTx(auth, async (client) => {
    await client.query(`UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`, [
      auth.userId,
      newHash,
    ]);
    await client.query(
      `UPDATE auth_sessions SET revoked_at = now(), revoked_reason = 'password_changed'
       WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`,
      [auth.userId, auth.sessionId],
    );
  });
  return { ok: true };
}

export async function revokeUserSession(auth: AuthContext, sessionId: string) {
  await withTenantTx(auth, async (client) => {
    const res = await client.query(
      `UPDATE auth_sessions SET revoked_at = COALESCE(revoked_at, now()), revoked_reason = 'user_revoked'
       WHERE id = $1 AND user_id = $2`,
      [sessionId, auth.userId],
    );
    if (res.rowCount === 0) throw new ApiError(404, 'Session not found');
  });
  return { ok: true };
}
