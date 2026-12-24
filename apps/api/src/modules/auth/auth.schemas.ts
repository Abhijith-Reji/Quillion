import { z } from 'zod';
import { AUTO_LOGOUT_MAX_MINUTES, AUTO_LOGOUT_MIN_MINUTES } from '../../config/session-policy.js';

export const registerSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(72),
  display_name: z.string().trim().min(1).max(120),
});

export const loginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(72),
});

export const changePasswordSchema = z.object({
  current_password: z.string().min(1).max(72),
  new_password: z.string().min(8).max(72),
});

export const updateProfileSchema = z
  .object({
    display_name: z.string().trim().min(1).max(120).optional(),
    auto_logout_minutes: z
      .number()
      .int()
      .min(AUTO_LOGOUT_MIN_MINUTES)
      .max(AUTO_LOGOUT_MAX_MINUTES)
      .nullable()
      .optional(),
  })
  .refine((v) => v.display_name !== undefined || v.auto_logout_minutes !== undefined, {
    message: 'At least one profile field must be provided',
  });

export const sessionParamsSchema = z.object({
  sessionId: z.string().uuid(),
});
