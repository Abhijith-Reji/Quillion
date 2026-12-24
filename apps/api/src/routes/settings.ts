import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenantTx } from '../db/pool.js';
import { requireAuth } from '../lib/auth-hooks.js';
import { loadInstanceAiConfig } from '../services/ollama.js';

const updateWorkspaceSettingsSchema = z.object({
  llm_model: z.string().trim().min(1).max(120).optional(),
  temperature: z.number().min(0).max(2).optional(),
  top_p: z.number().min(0).max(1).optional(),
  max_context_tokens: z.number().int().min(512).max(131072).optional(),
  top_k: z.number().int().min(1).max(30).optional(),
  similarity_threshold: z.number().min(0).max(1).optional(),
  chunk_size: z.number().int().min(150).max(1500).optional(),
  chunk_overlap: z.number().int().min(0).max(400).optional(),
  system_prompt: z.string().trim().min(1).max(4000).optional(),
});

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/settings', { preHandler: [requireAuth] }, async (req) => {
    const auth = req.auth!;
    const instanceCfg = await loadInstanceAiConfig();

    const workspace = await withTenantTx(auth, async (client) => {
      const existing = await client.query(
        `SELECT llm_model, temperature, top_p, max_context_tokens, top_k, similarity_threshold, chunk_size, chunk_overlap, system_prompt, updated_at
         FROM workspace_ai_settings WHERE tenant_id = $1 AND user_id = $2`,
        [auth.tenantId, auth.userId],
      );
      if (existing.rowCount && existing.rowCount > 0) return existing.rows[0];
      const inserted = await client.query(
        `INSERT INTO workspace_ai_settings (tenant_id, user_id, llm_model, max_context_tokens)
         VALUES ($1, $2, $3, $4)
         RETURNING llm_model, temperature, top_p, max_context_tokens, top_k, similarity_threshold, chunk_size, chunk_overlap, system_prompt, updated_at`,
        [auth.tenantId, auth.userId, instanceCfg.default_llm_model, instanceCfg.default_num_ctx],
      );
      return inserted.rows[0];
    });

    return {
      workspace,
      instance_summary: {
        default_llm_model: instanceCfg.default_llm_model,
        embedding_model: instanceCfg.embedding_model,
        embedding_dim: instanceCfg.embedding_dim,
        default_num_ctx: instanceCfg.default_num_ctx,
      },
    };
  });

  app.put('/api/settings', { preHandler: [requireAuth] }, async (req) => {
    const auth = req.auth!;
    const body = updateWorkspaceSettingsSchema.parse(req.body);
    return withTenantTx(auth, async (client) => {
      const res = await client.query(
        `UPDATE workspace_ai_settings
         SET llm_model = COALESCE($3, llm_model),
             temperature = COALESCE($4, temperature),
             top_p = COALESCE($5, top_p),
             max_context_tokens = COALESCE($6, max_context_tokens),
             top_k = COALESCE($7, top_k),
             similarity_threshold = COALESCE($8, similarity_threshold),
             chunk_size = COALESCE($9, chunk_size),
             chunk_overlap = COALESCE($10, chunk_overlap),
             system_prompt = COALESCE($11, system_prompt),
             updated_at = now()
         WHERE tenant_id = $1 AND user_id = $2
         RETURNING llm_model, temperature, top_p, max_context_tokens, top_k, similarity_threshold, chunk_size, chunk_overlap, system_prompt, updated_at`,
        [
          auth.tenantId,
          auth.userId,
          body.llm_model ?? null,
          body.temperature ?? null,
          body.top_p ?? null,
          body.max_context_tokens ?? null,
          body.top_k ?? null,
          body.similarity_threshold ?? null,
          body.chunk_size ?? null,
          body.chunk_overlap ?? null,
          body.system_prompt ?? null,
        ],
      );
      return { workspace: res.rows[0] };
    });
  });
}
