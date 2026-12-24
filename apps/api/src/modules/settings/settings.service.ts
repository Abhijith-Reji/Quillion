import { withTenantTx } from '../../db/pool.js';
import type { AuthContext } from '../../lib/jwt.js';
import { loadInstanceAiConfig } from '../../services/ollama.js';

export async function getWorkspaceSettings(auth: AuthContext) {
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
}

export async function updateWorkspaceSettings(auth: AuthContext, input: Record<string, unknown>) {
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
        input['llm_model'] ?? null,
        input['temperature'] ?? null,
        input['top_p'] ?? null,
        input['max_context_tokens'] ?? null,
        input['top_k'] ?? null,
        input['similarity_threshold'] ?? null,
        input['chunk_size'] ?? null,
        input['chunk_overlap'] ?? null,
        input['system_prompt'] ?? null,
      ],
    );
    return { workspace: res.rows[0] };
  });
}
