import { z } from 'zod';

export const updateAdminConfigSchema = z.object({
  endpoint_url: z.string().trim().min(1).max(500).optional(),
  default_llm_model: z.string().trim().min(1).max(120).optional(),
  embedding_model: z.string().trim().min(1).max(120).optional(),
  default_num_ctx: z.number().int().min(512).max(131072).optional(),
  max_users: z.number().int().min(1).max(10000).optional(),
  api_key: z.string().max(1000).optional(),
});

export const testConnSchema = z.object({
  endpoint_url: z.string().trim().min(1).max(500).optional(),
});
