import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ApiError, ErrCode, type WorkspaceRole } from '@atoms/protocol';
import { verifyToken } from './auth.js';
import type { Db } from './db.js';
import type { RateLimiter } from './ratelimit.js';
import { requirePerm } from './rbac.js';
import type { AppConfig } from './config.js';

export interface RequestCtx {
  userId: number;
  platformRole: 'user' | 'admin';
  workspaceId: number | null;
  role: WorkspaceRole | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    ctx: RequestCtx;
    startTime: number;
  }
  interface FastifyContextConfig {
    public?: boolean;
    admin?: boolean;
    workspace?: boolean;
    perm?: string;
  }
}

const kCtx = Symbol('requestCtx');
const unsetCtx: RequestCtx = { userId: 0, platformRole: 'user', workspaceId: null, role: null };

export function registerContext(app: FastifyInstance, cfg: AppConfig, db: Db, limiter: RateLimiter): void {
  // Fastify5 禁止共享引用类型装饰器；getter/setter 保证每请求独立
  app.decorateRequest('ctx', {
    getter(this: FastifyRequest): RequestCtx {
      return (this as unknown as Record<symbol, RequestCtx>)[kCtx] ?? { ...unsetCtx };
    },
    setter(this: FastifyRequest, value: RequestCtx): void {
      (this as unknown as Record<symbol, RequestCtx>)[kCtx] = value;
    }
  });
  app.addHook('preHandler', async (request: FastifyRequest, _reply: FastifyReply) => {
    const meta = request.routeOptions.config;
    if (meta.public) return;

    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new ApiError(ErrCode.UNAUTHORIZED, '身份验证错误');
    const payload = verifyToken(cfg, header.slice(7));
    const row = await db.withAdmin(async (c) => {
      const r = await c.query<{ id: number; platform_role: 'user' | 'admin'; status: string }>(
        'SELECT id, platform_role, status FROM users WHERE id = $1',
        [payload.sub]
      );
      return r.rows[0];
    });
    if (!row) throw new ApiError(ErrCode.UNAUTHORIZED, '身份验证错误');
    if (row.status !== 'active') throw new ApiError(ErrCode.FORBIDDEN, '账号已禁用');
    if (meta.admin && row.platform_role !== 'admin') throw new ApiError(ErrCode.FORBIDDEN, '需要平台管理员权限');

    request.ctx = { userId: row.id, platformRole: row.platform_role, workspaceId: null, role: null };
    if (!meta.admin) await limiter.check(row.id, null);

    if (meta.workspace) {
      const raw = request.headers['x-workspace-id'];
      const wsId = Number(raw);
      if (!raw || !Number.isInteger(wsId) || wsId <= 0) throw new ApiError(ErrCode.BAD_REQUEST, '必须提供 X-Workspace-Id');
      const member = await db.withAdmin(async (c) => {
        const r = await c.query<{ role: WorkspaceRole }>(
          'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
          [wsId, row.id]
        );
        return r.rows[0];
      });
      if (!member) throw new ApiError(ErrCode.FORBIDDEN, '不是该工作区成员');
      request.ctx.workspaceId = wsId;
      request.ctx.role = member.role;
      if (!meta.admin) await limiter.check(row.id, wsId);
      if (meta.perm) requirePerm(member.role, meta.perm);
    }
  });
}