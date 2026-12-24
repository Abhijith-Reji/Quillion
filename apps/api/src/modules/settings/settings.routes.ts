import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../../lib/auth-hooks.js';
import { updateWorkspaceSettingsSchema } from './settings.schemas.js';
import { getWorkspaceSettings, updateWorkspaceSettings } from './settings.service.js';

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/settings', { preHandler: [requireAuth] }, (req) => getWorkspaceSettings(req.auth!));

  app.put('/api/settings', { preHandler: [requireAuth] }, (req) => {
    const body = updateWorkspaceSettingsSchema.parse(req.body);
    return updateWorkspaceSettings(req.auth!, body);
  });
}
