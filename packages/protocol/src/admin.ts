import { z } from 'zod';
import { planSchema, platformRoleSchema } from './auth.js';

export const adminUserSchema = z.object({
  id: z.number().int(),
  username: z.string(),
  email: z.string(),
  platform_role: platformRoleSchema,
  status: z.enum(['active', 'disabled']),
  plan: planSchema,
  created_at: z.string()
});
export type AdminUser = z.infer<typeof adminUserSchema>;

export const patchUserSchema = z
  .object({
    status: z.enum(['active', 'disabled']).optional(),
    plan: planSchema.optional(),
    daily_free_quota: z.number().int().min(0).optional()
  })
  .refine((v) => Object.keys(v).length > 0, { message: '至少提供一个变更字段' });

export const modelConfigSchema = z.object({
  id: z.number().int(),
  alias: z.string(),
  provider: z.string(),
  base_url: z.string().url(),
  upstream_model: z.string(),
  enabled: z.boolean(),
  credit_price_quota: z.number().int().min(0),
  weight: z.number().int().min(0),
  version: z.number().int(),
  updated_by: z.number().int().nullable(),
  updated_at: z.string()
});
export type ModelConfig = z.infer<typeof modelConfigSchema>;

export const upsertModelSchema = z.object({
  alias: z.string().min(1).max(64),
  provider: z.string().min(1).max(32),
  base_url: z.string().url(),
  upstream_model: z.string().min(1).max(64),
  enabled: z.boolean().default(true),
  credit_price_quota: z.number().int().min(0).default(1000),
  weight: z.number().int().min(0).default(1)
});

export const auditEntrySchema = z.object({
  id: z.number().int(),
  admin_id: z.number().int(),
  action: z.string(),
  target_type: z.string(),
  target_id: z.string(),
  before: z.record(z.unknown()).nullable(),
  after: z.record(z.unknown()).nullable(),
  ip: z.string(),
  created_at: z.string()
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;