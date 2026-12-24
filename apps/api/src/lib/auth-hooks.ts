import type { FastifyRequest } from 'fastify';
import { ApiError } from '../lib/errors.js';
import { verifyAccessToken, type AuthContext } from '../lib/jwt.js';
import { withSystemTx } from '../db/pool.js';

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

export async function requireAuth(req: FastifyRequest): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    throw new ApiError(401, 'Authentication required', 'TOKEN_MISSING');
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    throw new ApiError(401, 'Authentication required', 'TOKEN_MISSING');
  }
  req.auth = await verifyAccessToken(token);
}

export async function requireActiveSession(req: FastifyRequest): Promise<void> {
  await requireAuth(req);
  const auth = req.auth!;
  const alive = await withSystemTx(async (client) => {
    const res = await client.query(
      `SELECT 1 FROM auth_sessions
       WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > now()`,
      [auth.sessionId, auth.userId],
    );
    return (res.rowCount ?? 0) > 0;
  });
  if (!alive) {
    throw new ApiError(401, 'Session has been revoked', 'SESSION_REVOKED');
  }
}

export async function requireAdmin(req: FastifyRequest): Promise<void> {
  await requireActiveSession(req);
  if (req.auth!.role !== 'admin') {
    throw new ApiError(403, 'Administrator access required', 'FORBIDDEN');
  }
}
