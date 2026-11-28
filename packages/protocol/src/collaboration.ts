import { z } from 'zod';
import { workspaceRoleSchema } from './auth.js';

export const inviteInputSchema = z.object({
  email: z.string().email().max(254),
  role: z.enum(['admin', 'editor', 'viewer'])
});

export const inviteSchema = z.object({
  id: z.number().int(),
  email: z.string(),
  role: workspaceRoleSchema,
  token: z.string(),
  status: z.enum(['pending', 'accepted', 'revoked']),
  created_at: z.string()
});
export type Invite = z.infer<typeof inviteSchema>;

export const acceptInviteSchema = z.object({ token: z.string().uuid() });

export const memberSchema = z.object({
  user_id: z.number().int(),
  username: z.string(),
  email: z.string(),
  role: workspaceRoleSchema
});
export type Member = z.infer<typeof memberSchema>;

export const batchCheckSchema = z.object({
  perms: z.array(z.string().min(1).max(64)).min(1).max(20)
});

export const shareResultSchema = z.object({
  chat_id: z.string(),
  access_mode: z.enum(['public', 'private']),
  share_url: z.string()
});

export const exploreItemSchema = z.object({
  chat_id: z.string(),
  title: z.string(),
  owner_name: z.string(),
  version_count: z.number().int(),
  updated_at: z.string()
});
export type ExploreItem = z.infer<typeof exploreItemSchema>;

export const presenceUserSchema = z.object({ id: z.number().int(), username: z.string() });
export const presencePayloadSchema = z.object({
  chat_id: z.string(),
  users: z.array(presenceUserSchema)
});