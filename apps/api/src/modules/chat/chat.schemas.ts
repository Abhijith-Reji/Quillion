import { z } from 'zod';

export const askSchema = z.object({
  conversation_id: z.string().uuid().optional(),
  question: z.string().trim().min(1).max(4000),
  category_ids: z.array(z.string().uuid()).optional(),
  document_ids: z.array(z.string().uuid()).optional(),
  replace_last_turn: z.boolean().optional(),
});
