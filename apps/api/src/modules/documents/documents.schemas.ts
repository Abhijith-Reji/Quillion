import { z } from 'zod';

export const listDocumentsQuerySchema = z.object({
  category_id: z.string().uuid().optional(),
  status: z.enum(['all', 'active', 'processing', 'failed', 'inactive']).optional().default('all'),
  search: z.string().trim().max(200).optional(),
  sort: z.enum(['newest', 'oldest', 'title', 'size']).optional().default('newest'),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export const documentIdSchema = z.object({
  id: z.string().uuid(),
});

export const documentVersionParamsSchema = z.object({
  id: z.string().uuid(),
  versionId: z.string().uuid(),
});

export const patchDocumentSchema = z.object({
  title: z.string().trim().min(1).max(255).optional(),
  category_id: z.string().uuid().optional(),
  is_active: z.boolean().optional(),
});

export const downloadQuerySchema = z.object({
  download: z.string().optional(),
});
