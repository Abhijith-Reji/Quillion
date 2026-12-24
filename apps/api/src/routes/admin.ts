import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withSystemTx } from '../db/pool.js';
import { getEnv } from '../env.js';
import { requireAdmin } from '../lib/auth-hooks.js';
import { encryptSecret } from '../lib/crypto.js';
import { validateAiEndpointUrl } from '../lib/ssrf.js';
import { loadInstanceAiConfig, testOllamaConnection } from '../services/ollama.js';

const updateAdminConfigSchema = z.object({
  endpoint_url: z.string().trim().min(1).max(500).optional(),
  default_llm_model: z.string().trim().min(1).max(120).optional(),
  embedding_model: z.string().trim().min(1).max(120).optional(),
  default_num_ctx: z.number().int().min(512).max(131072).optional(),
  max_users: z.number().int().min(1).max(10000).optional(),
  // Optional API key: pass non-empty string to encrypt & store, empty string to clear, omit to leave unchanged
  api_key: z.string().max(1000).optional(),
});

const testConnSchema = z.object({
  endpoint_url: z.string().trim().min(1).max(500).optional(),
});

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/admin/config', { preHandler: [requireAdmin] }, async () => {
    const cfg = await loadInstanceAiConfig();
    const stats = await withSystemTx(async (client) => {
      const userRes = await client.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM users');
      const docRes = await client.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM documents');
      return {
        current_users: Number(userRes.rows[0]?.cnt ?? '0'),
        total_documents: Number(docRes.rows[0]?.cnt ?? '0'),
      };
    });

    return {
      config: {
        endpoint_url: cfg.endpoint_url,
        allowed_hosts: cfg.allowed_hosts_json,
        has_api_key: Boolean(cfg.api_key_encrypted),
        default_llm_model: cfg.default_llm_model,
        embedding_model: cfg.embedding_model,
        embedding_dim: cfg.embedding_dim,
        default_num_ctx: cfg.default_num_ctx,
        max_users: cfg.max_users,
        updated_at: cfg.updated_at,
      },
      stats,
    };
  });

  app.put('/api/admin/config', { preHandler: [requireAdmin] }, async (req) => {
    const body = updateAdminConfigSchema.parse(req.body);
    const current = await loadInstanceAiConfig();

    let validatedEndpoint: string | null = null;
    if (body.endpoint_url) {
      const envAllowed = getEnv()
        .OLLAMA_ALLOWED_HOSTS.split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const allowed = Array.from(new Set([...(current.allowed_hosts_json || []), ...envAllowed]));
      validatedEndpoint = validateAiEndpointUrl(body.endpoint_url, allowed).toString().replace(/\/+$/, '');
    }

    let apiKeyAction: 'keep' | 'clear' | 'set' = 'keep';
    let encryptedKey: string | null = null;
    if (body.api_key !== undefined) {
      const trimmed = body.api_key.trim();
      if (trimmed === '') {
        apiKeyAction = 'clear';
      } else {
        apiKeyAction = 'set';
        encryptedKey = encryptSecret(trimmed);
      }
    }

    const updated = await withSystemTx(async (client) => {
      const res = await client.query(
        `UPDATE instance_ai_config
         SET endpoint_url = COALESCE($1, endpoint_url),
             default_llm_model = COALESCE($2, default_llm_model),
             embedding_model = COALESCE($3, embedding_model),
             default_num_ctx = COALESCE($4, default_num_ctx),
             max_users = COALESCE($5, max_users),
             api_key_encrypted = CASE
               WHEN $6 = 'clear' THEN NULL
               WHEN $6 = 'set' THEN $7
               ELSE api_key_encrypted
             END,
             updated_at = now()
         WHERE id = 1
         RETURNING endpoint_url, allowed_hosts_json, (api_key_encrypted IS NOT NULL) AS has_api_key,
                   default_llm_model, embedding_model, embedding_dim, default_num_ctx, max_users, updated_at`,
        [
          validatedEndpoint,
          body.default_llm_model ?? null,
          body.embedding_model ?? null,
          body.default_num_ctx ?? null,
          body.max_users ?? null,
          apiKeyAction,
          encryptedKey,
        ],
      );
      return res.rows[0];
    });

    return { config: updated };
  });

  app.post('/api/admin/test-connection', { preHandler: [requireAdmin] }, async (req) => {
    const body = testConnSchema.parse(req.body || {});
    return testOllamaConnection(body.endpoint_url);
  });

  app.get('/api/admin/users/storage', { preHandler: [requireAdmin] }, async () => {
    return withSystemTx(async (client) => {
      const res = await client.query<{
        id: string;
        display_name: string;
        email: string;
        role: string;
        status: string;
        storage_used_bytes: string;
        storage_quota_bytes: string;
        document_count: number;
        created_at: string;
      }>(
        `SELECT
           u.id, u.display_name, u.email, u.role, u.status,
           u.storage_used_bytes, u.storage_quota_bytes, u.created_at,
           COUNT(d.id)::int AS document_count
         FROM users u
         LEFT JOIN documents d ON d.user_id = u.id
         GROUP BY u.id
         ORDER BY u.storage_used_bytes DESC, u.created_at ASC`,
      );

      const users = res.rows.map((u) => {
        const used = Number(u.storage_used_bytes);
        const quota = Number(u.storage_quota_bytes);
        return {
          id: u.id,
          display_name: u.display_name,
          email: u.email,
          role: u.role,
          status: u.status,
          document_count: u.document_count,
          storage_used_bytes: used,
          storage_quota_bytes: quota,
          usage_percent: quota > 0 ? Number(((used / quota) * 100).toFixed(2)) : 0,
          created_at: u.created_at,
        };
      });

      const totalUsed = users.reduce((sum, u) => sum + u.storage_used_bytes, 0);
      const totalQuota = users.reduce((sum, u) => sum + u.storage_quota_bytes, 0);
      const totalDocuments = users.reduce((sum, u) => sum + u.document_count, 0);

      return {
        users,
        totals: {
          user_count: users.length,
          document_count: totalDocuments,
          storage_used_bytes: totalUsed,
          storage_quota_bytes: totalQuota,
        },
      };
    });
  });
}
