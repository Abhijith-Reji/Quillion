import type { FastifyInstance, FastifyReply } from 'fastify';
import { getEnv } from '../../config/env.js';
import { requireActiveSession, requireAuth } from '../../lib/auth-hooks.js';
import { ApiError } from '../../lib/errors.js';
import {
  changePasswordSchema,
  loginSchema,
  registerSchema,
  sessionParamsSchema,
  updateProfileSchema,
} from './auth.schemas.js';
import {
  changeUserPassword,
  getCurrentUserProfile,
  getRegistrationStatus,
  loginUser,
  logoutByCookie,
  registerUser,
  revokeUserSession,
  rotateRefreshToken,
  updateUserProfile,
} from './auth.service.js';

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
  app.get('/api/auth/registration-status', () => getRegistrationStatus());

  app.post('/api/auth/register', { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = registerSchema.parse(req.body);
    const result = await registerUser({
      email: body.email,
      password: body.password,
      displayName: body.display_name,
      userAgent: req.headers['user-agent'] || null,
      ipAddress: req.ip || null,
    });
    setRefreshCookie(reply, result.refreshToken);
    reply.code(201).send({ access_token: result.access_token, user: result.user });
  });

  app.post('/api/auth/login', { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = loginSchema.parse(req.body);
    const result = await loginUser({
      email: body.email,
      password: body.password,
      userAgent: req.headers['user-agent'] || null,
      ipAddress: req.ip || null,
    });
    setRefreshCookie(reply, result.refreshToken);
    return { access_token: result.access_token, user: result.user };
  });

  app.post('/api/auth/refresh', async (req, reply) => {
    const rawCookie = req.cookies[getEnv().COOKIE_NAME];
    if (!rawCookie) {
      clearRefreshCookie(reply);
      throw new ApiError(401, 'Refresh token missing', 'TOKEN_MISSING');
    }
    const outcome = await rotateRefreshToken(rawCookie);
    if (outcome.kind === 'reuse') {
      clearRefreshCookie(reply);
      throw new ApiError(401, 'Refresh token reuse detected. Session revoked.', 'TOKEN_REUSE_DETECTED');
    }
    if (outcome.kind !== 'ok') {
      clearRefreshCookie(reply);
      throw new ApiError(401, 'Session expired. Please sign in again.', 'SESSION_EXPIRED');
    }
    setRefreshCookie(reply, outcome.refreshToken);
    return { access_token: outcome.access_token };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    await logoutByCookie(req.cookies[getEnv().COOKIE_NAME]);
    clearRefreshCookie(reply);
    return { ok: true };
  });

  app.get('/api/me', { preHandler: [requireAuth] }, (req) => getCurrentUserProfile(req.auth!));

  app.patch('/api/me', { preHandler: [requireActiveSession] }, (req) => {
    const body = updateProfileSchema.parse(req.body);
    return updateUserProfile(req.auth!, body);
  });

  app.post('/api/me/password', { preHandler: [requireActiveSession] }, (req) => {
    const body = changePasswordSchema.parse(req.body);
    return changeUserPassword(req.auth!, body.current_password, body.new_password);
  });

  app.delete('/api/me/sessions/:sessionId', { preHandler: [requireActiveSession] }, (req) => {
    const { sessionId } = sessionParamsSchema.parse(req.params);
    return revokeUserSession(req.auth!, sessionId);
  });
}
