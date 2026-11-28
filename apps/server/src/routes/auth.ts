import type { FastifyInstance } from 'fastify';
import {
  ApiError,
  ErrCode,
  authResultSchema,
  loginSchema,
  ok,
  registerSchema,
  userDetailSchema,
  type AuthResult,
  type UserDetail,
  type Workspace
} from '@atoms/protocol';
import { hashPassword, signToken, verifyPassword } from '../auth.js';
import type { AppConfig } from '../config.js';
import type { Db } from '../db.js';

const DAILY_FREE_QUOTA = 100 * 100000;

function randomUsername(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 8; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return `Atoms_${s}`;
}

async function loadWorkspaces(db: Db, userId: number): Promise<Workspace[]> {
  return db.withAdmin(async (c) => {
    const r = await c.query<Workspace>(
      `SELECT w.id, w.name, w.owner_id, w.plan, w.is_default, m.role
       FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id
       WHERE m.user_id = $1 ORDER BY w.id`,
      [userId]
    );
    return r.rows;
  });
}

function toDetail(r: {
  id: number;
  username: string;
  email: string;
  platform_role: 'user' | 'admin';
  status: 'active' | 'disabled';
  lang: string;
  created_at: Date;
}): UserDetail {
  return userDetailSchema.parse({ ...r, created_at: r.created_at.toISOString() });
}

export function registerAuthRoutes(app: FastifyInstance, cfg: AppConfig, db: Db): void {
  app.post('/auth/register', { config: { public: true } }, async (request) => {
    const input = registerSchema.parse(request.body);
    const hash = await hashPassword(input.password);
    const result = await db.withAdmin(async (c) => {
      const dup = await c.query('SELECT 1 FROM users WHERE email = $1', [input.email]);
      if (dup.rowCount && dup.rowCount > 0) throw new ApiError(ErrCode.BAD_REQUEST, '邮箱已注册');
      const username = input.username ?? randomUsername();
      let u;
      try {
        u = await c.query(
          `INSERT INTO users(username, email, password_hash, platform_role, status, lang)
           VALUES ($1,$2,$3,'user','active','zh') RETURNING *`,
          [username, input.email, hash]
        );
      } catch (e) {
        const pgErr = e as { code?: string; constraint?: string };
        if (pgErr.code === '23505') {
          throw new ApiError(ErrCode.BAD_REQUEST, pgErr.constraint === 'users_username_key' ? '用户名已被使用' : '邮箱已注册');
        }
        throw e;
      }
      const user = u.rows[0] as Parameters<typeof toDetail>[0];
      const w = await c.query(
        `INSERT INTO workspaces(owner_id, name, plan, is_default) VALUES ($1,$2,'free',true) RETURNING id`,
        [user.id, `${username}'s Atoms`]
      );
      const wsId = (w.rows[0] as { id: number }).id;
      await c.query(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,'owner')`, [wsId, user.id]);
      await c.query(
        `INSERT INTO wallets(user_id, balance_quota, daily_free_quota, reset_at)
         VALUES ($1,$2,$2, now() + interval '1 day')`,
        [user.id, DAILY_FREE_QUOTA]
      );
      return user;
    });
    const token = signToken(cfg, { sub: result.id, platform_role: result.platform_role });
    const body: AuthResult = authResultSchema.parse({
      token,
      user: toDetail(result),
      workspaces: await loadWorkspaces(db, result.id)
    });
    return ok(body);
  });

  app.post('/auth/login', { config: { public: true } }, async (request) => {
    const input = loginSchema.parse(request.body);
    // 演示账号是公网免注册入口：配置了访问码后，仅持码者可用（防止爬过 README/登录页的路人直登烧额度）
    if (cfg.DEMO_ACCESS_TOKEN && input.email === cfg.DEMO_ACCOUNT_EMAIL && input.access_token !== cfg.DEMO_ACCESS_TOKEN) {
      throw new ApiError(ErrCode.FORBIDDEN, '演示账号需要访问码（见分享给你的演示链接）');
    }
    const row = await db.withAdmin(async (c) => {
      const r = await c.query('SELECT * FROM users WHERE email = $1', [input.email]);
      return r.rows[0] as (Parameters<typeof toDetail>[0] & { password_hash: string }) | undefined;
    });
    if (!row || !(await verifyPassword(input.password, row.password_hash))) {
      throw new ApiError(ErrCode.UNAUTHORIZED, '邮箱或密码错误');
    }
    if (row.status !== 'active') throw new ApiError(ErrCode.FORBIDDEN, '账号已禁用');
    const token = signToken(cfg, { sub: row.id, platform_role: row.platform_role });
    return ok(
      authResultSchema.parse({ token, user: toDetail(row), workspaces: await loadWorkspaces(db, row.id) })
    );
  });

  app.get('/user/detail', async (request) => {
    const row = await db.withAdmin(async (c) => {
      const r = await c.query('SELECT * FROM users WHERE id = $1', [request.ctx.userId]);
      return r.rows[0] as Parameters<typeof toDetail>[0];
    });
    return ok(userDetailSchema.parse(toDetail(row)));
  });
}