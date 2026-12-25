import type { FastifyInstance } from 'fastify';
import { requireAdmin } from '../../lib/auth-hooks.js';
import { testOllamaConnection } from '../../services/ollama.js';
import {
  adminResetPasswordSchema,
  adminUpdateUserSchema,
  adminUserIdParamsSchema,
  testConnSchema,
  updateAdminConfigSchema,
} from './admin.schemas.js';
import {
  getAdminConfig,
  getAdminUsersStorage,
  reindexActiveDocuments,
  resetAdminUserPassword,
  updateAdminConfig,
  updateAdminUser,
} from './admin.service.js';

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/admin/config', { preHandler: [requireAdmin] }, () => getAdminConfig());

  app.put('/api/admin/config', { preHandler: [requireAdmin] }, (req) => {
    const body = updateAdminConfigSchema.parse(req.body);
    return updateAdminConfig(body);
  });

  app.post('/api/admin/test-connection', { preHandler: [requireAdmin] }, (req) => {
    const body = testConnSchema.parse(req.body || {});
    return testOllamaConnection(body.endpoint_url);
  });

  app.post('/api/admin/reindex', { preHandler: [requireAdmin] }, () => reindexActiveDocuments());

  app.get('/api/admin/users/storage', { preHandler: [requireAdmin] }, () => getAdminUsersStorage());

  app.patch('/api/admin/users/:id', { preHandler: [requireAdmin] }, (req) => {
    const { id } = adminUserIdParamsSchema.parse(req.params);
    const body = adminUpdateUserSchema.parse(req.body);
    return updateAdminUser(req.auth!.userId, id, body);
  });

  app.post('/api/admin/users/:id/reset-password', { preHandler: [requireAdmin] }, (req) => {
    const { id } = adminUserIdParamsSchema.parse(req.params);
    const body = adminResetPasswordSchema.parse(req.body);
    return resetAdminUserPassword(id, body.new_password);
  });
}
