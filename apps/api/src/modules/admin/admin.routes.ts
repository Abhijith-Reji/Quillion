import type { FastifyInstance } from 'fastify';
import { requireAdmin } from '../../lib/auth-hooks.js';
import { testOllamaConnection } from '../../services/ollama.js';
import { testConnSchema, updateAdminConfigSchema } from './admin.schemas.js';
import {
  getAdminConfig,
  getAdminUsersStorage,
  reindexActiveDocuments,
  updateAdminConfig,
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
}
