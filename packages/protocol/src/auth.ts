import { z } from 'zod';

export const platformRoleSchema = z.enum(['user', 'admin']);
export const workspaceRoleSchema = z.enum(['owner', 'admin', 'editor', 'viewer']);
export type WorkspaceRole = z.infer<typeof workspaceRoleSchema>;
export const planSchema = z.enum(['free', 'pro', 'max']);

export const registerSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(8).max(72),
  username: z.string().min(3).max(32).optional()
});

export const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(72),
  access_token: z.string().max(128).optional()
});

export const tokenPayloadSchema = z.object({
  sub: z.number().int().positive(),
  platform_role: platformRoleSchema,
  iat: z.number().optional(),
  exp: z.number().optional()
});

export const userDetailSchema = z.object({
  id: z.number().int(),
  username: z.string(),
  email: z.string(),
  platform_role: platformRoleSchema,
  status: z.enum(['active', 'disabled']),
  lang: z.string(),
  created_at: z.string()
});

export const workspaceSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  owner_id: z.number().int(),
  plan: planSchema,
  is_default: z.boolean(),
  role: workspaceRoleSchema
});

export const authResultSchema = z.object({
  token: z.string(),
  user: userDetailSchema,
  workspaces: z.array(workspaceSchema)
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type TokenPayload = z.infer<typeof tokenPayloadSchema>;
export type UserDetail = z.infer<typeof userDetailSchema>;
export type Workspace = z.infer<typeof workspaceSchema>;
export type AuthResult = z.infer<typeof authResultSchema>;