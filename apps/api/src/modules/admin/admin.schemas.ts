import { z } from 'zod';
import { AUTO_LOGOUT_MAX_MINUTES, AUTO_LOGOUT_MIN_MINUTES } from '../../config/session-policy.js';

export const updateAdminConfigSchema = z.object({
  endpoint_url: z.string().trim().min(1).max(500).optional(),
  default_llm_model: z.string().trim().min(1).max(120).optional(),
  embedding_model: z.string().trim().min(1).max(120).optional(),
  default_num_ctx: z.number().int().min(512).max(131072).optional(),
  max_users: z.number().int().min(1).max(10000).optional(),
  auto_logout_enabled: z.boolean().optional(),
  default_auto_logout_minutes: z
    .number()
    .int()
    .min(AUTO_LOGOUT_MIN_MINUTES)
    .max(AUTO_LOGOUT_MAX_MINUTES)
    .optional(),
  api_key: z.string().max(1000).optional(),
});

export const testConnSchema = z.object({
  endpoint_url: z.string().trim().min(1).max(500).optional(),
});

export const adminUserIdParamsSchema = z.object({
  id: z.string().uuid(),
});

export const adminUpdateUserSchema = z
  .object({
    status: z.enum(['active', 'suspended']).optional(),
    storage_quota_bytes: z
      .number()
      .int()
      .min(0)
      .max(1024 * 1024 * 1024 * 1024)
      .optional(),
  })
  .refine((v) => v.status !== undefined || v.storage_quota_bytes !== undefined, {
    message: 'At least one field must be provided',
  });

export const adminResetPasswordSchema = z.object({
  new_password: z.string().min(8).max(72),
});
