import { ApiError, ErrCode, type workspaceRoleSchema } from '@atoms/protocol';
import type { z } from 'zod';

export type WorkspaceRole = z.infer<typeof workspaceRoleSchema>;

export const PERMS: Record<WorkspaceRole, readonly string[]> = {
  owner: ['chat:read', 'chat:write', 'chat:delete', 'deployment:read', 'deployment:manage'],
  admin: ['chat:read', 'chat:write', 'chat:delete', 'deployment:read', 'deployment:manage'],
  editor: ['chat:read', 'chat:write', 'deployment:read'],
  viewer: ['chat:read']
};

export function hasPerm(role: WorkspaceRole, perm: string): boolean {
  return PERMS[role].includes(perm);
}

export function requirePerm(role: WorkspaceRole, perm: string): void {
  if (!hasPerm(role, perm)) throw new ApiError(ErrCode.FORBIDDEN, `缺少权限 ${perm}`);
}