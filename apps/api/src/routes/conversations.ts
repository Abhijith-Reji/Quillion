import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenantTx } from '../db/pool.js';
import { requireAuth } from '../lib/auth-hooks.js';
import { ApiError } from '../lib/errors.js';

const patchConversationSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  is_pinned: z.boolean().optional(),
});

export async function conversationRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/conversations', { preHandler: [requireAuth] }, async (req) => {
    const auth = req.auth!;
    const { search } = z.object({ search: z.string().trim().max(200).optional() }).parse(req.query);
    return withTenantTx(auth, async (client) => {
      const params: unknown[] = [auth.tenantId, auth.userId];
      let whereExtra = '';
      if (search) {
        params.push(`%${search}%`);
        whereExtra = `AND c.title ILIKE $3`;
      }
      const res = await client.query(
        `SELECT
           c.id, c.title, c.scope_json, c.is_pinned, c.created_at, c.updated_at,
           COUNT(m.id)::int AS message_count
         FROM conversations c
         LEFT JOIN messages m ON m.conversation_id = c.id
         WHERE c.tenant_id = $1 AND c.user_id = $2 ${whereExtra}
         GROUP BY c.id
         ORDER BY c.is_pinned DESC, c.updated_at DESC
         LIMIT 100`,
        params,
      );
      return { conversations: res.rows };
    });
  });

  app.get('/api/conversations/:id', { preHandler: [requireAuth] }, async (req) => {
    const auth = req.auth!;
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return withTenantTx(auth, async (client) => {
      const convRes = await client.query(
        `SELECT id, title, scope_json, is_pinned, created_at, updated_at
         FROM conversations WHERE id = $1 AND tenant_id = $2 AND user_id = $3`,
        [id, auth.tenantId, auth.userId],
      );
      if (convRes.rowCount === 0) throw new ApiError(404, 'Conversation not found');

      const msgRes = await client.query(
        `SELECT id, role, content, citations_json, created_at
         FROM messages
         WHERE conversation_id = $1 AND tenant_id = $2 AND user_id = $3
         ORDER BY created_at ASC`,
        [id, auth.tenantId, auth.userId],
      );
      return { conversation: convRes.rows[0], messages: msgRes.rows };
    });
  });

  app.patch('/api/conversations/:id', { preHandler: [requireAuth] }, async (req) => {
    const auth = req.auth!;
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = patchConversationSchema.parse(req.body);
    return withTenantTx(auth, async (client) => {
      const res = await client.query(
        `UPDATE conversations
         SET title = COALESCE($2, title),
             is_pinned = COALESCE($3, is_pinned),
             updated_at = now()
         WHERE id = $1 AND tenant_id = $4 AND user_id = $5
         RETURNING id, title, scope_json, is_pinned, created_at, updated_at`,
        [id, body.title ?? null, body.is_pinned ?? null, auth.tenantId, auth.userId],
      );
      if (res.rowCount === 0) throw new ApiError(404, 'Conversation not found');
      return { conversation: res.rows[0] };
    });
  });

  app.delete('/api/conversations/:id', { preHandler: [requireAuth] }, async (req) => {
    const auth = req.auth!;
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return withTenantTx(auth, async (client) => {
      const res = await client.query(
        `DELETE FROM conversations WHERE id = $1 AND tenant_id = $2 AND user_id = $3`,
        [id, auth.tenantId, auth.userId],
      );
      if (res.rowCount === 0) throw new ApiError(404, 'Conversation not found');
      return { ok: true };
    });
  });
}
