import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../../lib/auth-hooks.js';
import {
  conversationIdSchema,
  exportConversationsQuerySchema,
  listConversationsQuerySchema,
  patchConversationSchema,
} from './conversations.schemas.js';
import {
  deleteConversation,
  exportConversations,
  getConversationById,
  listConversations,
  updateConversation,
} from './conversations.service.js';

export async function conversationRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/conversations', { preHandler: [requireAuth] }, (req) => {
    const { search } = listConversationsQuerySchema.parse(req.query);
    return listConversations(req.auth!, search);
  });

  app.get('/api/conversations/export', { preHandler: [requireAuth] }, async (req, reply) => {
    const { format } = exportConversationsQuerySchema.parse(req.query);
    const exported = await exportConversations(req.auth!, format);
    reply
      .header('Content-Type', exported.contentType)
      .header('Content-Disposition', `attachment; filename="${exported.filename}"`)
      .send(exported.body);
  });

  app.get('/api/conversations/:id', { preHandler: [requireAuth] }, (req) => {
    const { id } = conversationIdSchema.parse(req.params);
    return getConversationById(req.auth!, id);
  });

  app.patch('/api/conversations/:id', { preHandler: [requireAuth] }, (req) => {
    const { id } = conversationIdSchema.parse(req.params);
    const body = patchConversationSchema.parse(req.body);
    return updateConversation(req.auth!, id, body);
  });

  app.delete('/api/conversations/:id', { preHandler: [requireAuth] }, (req) => {
    const { id } = conversationIdSchema.parse(req.params);
    return deleteConversation(req.auth!, id);
  });
}
