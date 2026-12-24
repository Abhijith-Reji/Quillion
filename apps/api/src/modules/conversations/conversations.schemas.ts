import { z } from 'zod';

export const listConversationsQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
});

export const exportConversationsQuerySchema = z.object({
  format: z.enum(['json', 'md']).optional().default('json'),
});

export const conversationIdSchema = z.object({
  id: z.string().uuid(),
});

export const patchConversationSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  is_pinned: z.boolean().optional(),
});
