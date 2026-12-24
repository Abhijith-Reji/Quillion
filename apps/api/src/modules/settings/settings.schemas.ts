import { z } from 'zod';

export const updateWorkspaceSettingsSchema = z
  .object({
    llm_model: z.string().trim().min(1).max(120).optional(),
    temperature: z.number().min(0).max(2).optional(),
    top_p: z.number().min(0).max(1).optional(),
    max_context_tokens: z.number().int().min(512).max(131072).optional(),
    top_k: z.number().int().min(1).max(30).optional(),
    similarity_threshold: z.number().min(0).max(1).optional(),
    chunk_size: z.number().int().min(150).max(1500).optional(),
    chunk_overlap: z.number().int().min(0).max(400).optional(),
    system_prompt: z.string().trim().min(1).max(4000).optional(),
  })
  .refine(
    (v) =>
      v.chunk_size === undefined ||
      v.chunk_overlap === undefined ||
      v.chunk_overlap <= Math.floor(v.chunk_size / 2),
    { message: 'chunk_overlap must be at most half of chunk_size', path: ['chunk_overlap'] },
  );
