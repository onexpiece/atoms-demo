import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  ApiError,
  ErrCode,
  PLAN_CATALOG,
  UPGRADE_BONUS_QUOTA,
  acceptInviteSchema,
  batchCheckSchema,
  exploreItemSchema,
  inviteInputSchema,
  inviteSchema,
  memberSchema,
  ok,
  shareResultSchema,
  upgradeInputSchema,
  walletSchema
} from '@atoms/protocol';
import type { Db } from '../db.js';
import type { Orchestrator } from '../orchestrator.js';
import { hasPerm } from '../rbac.js';

const ws = { workspace: true };

export function registerCollabRoutes(app: FastifyInstance, db: Db, orch: Orchestrator): void {
  app.get('/plans', { config: { public: true } }, async () =>
    ok({ data_list: Object.entries(PLAN_CATALOG).map(([plan, e]) => ({ plan, ...e })) })
  );

  // demo 升级（ADR-0010：无真实支付，生产化替换为 Stripe）
  app.post('/billing/upgrade', { config: ws }, async (request) => {
    const input = upgradeInputSchema.parse(request.body);
    const { workspaceId: wsId, userId } = request.ctx;
    await db.withAdmin(async (c) => c.query('UPDATE workspaces SET plan=$1 WHERE id=$2', [input.plan, wsId]));
    const w = await db.withWorkspace(wsId!, userId, async (c) => {
      await c.query(
        `INSERT INTO ledger_entries(user_id, workspace_id, delta_quota, reason) VALUES ($1,$2,$3,'upgrade_bonus')`,
        [userId, wsId, UPGRADE_BONUS_QUOTA]
      );
      const r = await c.query(
        'UPDATE wallets SET balance_quota = balance_quota + $1, daily_free_quota = $2 WHERE user_id=$3 RETURNING balance_quota, daily_free_quota, reset_at',
        [UPGRADE_BONUS_QUOTA, PLAN_CATALOG[input.plan].daily_free_quota, userId]
      );
      return r.rows[0]!;
    });
    return ok({
      plan: input.plan,
      wallet: walletSchema.parse({
        balance_quota: Number(w.balance_quota),
        daily_free_quota: Number(w.daily_free_quota),
        reset_at: new Date(w.reset_at as string).toISOString()
      })
    });
  });

  app.get('/workspaces/:id/members', { config: ws }, async (request) => {
    const { workspaceId: wsId, userId } = request.ctx;
    const rows = await db.withWorkspace(wsId!, userId, async (c) =>
      (await c.query(
        `SELECT m.user_id, u.username, u.email, m.role FROM workspace_members m JOIN users u ON u.id = m.user_id
         WHERE m.workspace_id=$1 ORDER BY m.user_id`, [wsId]
      )).rows
    );
    return ok({ data_list: (rows as Record<string, unknown>[]).map((r) => memberSchema.parse({ user_id: Number(r.user_id), username: r.username, email: r.email, role: r.role })) });
  });

  app.post('/workspaces/:id/invites', { config: ws }, async (request) => {
    const { workspaceId: wsId, userId, role } = request.ctx;
    if (role !== 'owner' && role !== 'admin') throw new ApiError(ErrCode.FORBIDDEN, '仅 owner/admin 可邀请');
    const input = inviteInputSchema.parse(request.body);
    const token = randomUUID();
    const r = await db.withWorkspace(wsId!, userId, async (c) =>
      c.query<{ id: number }>(
        `INSERT INTO invites(workspace_id, email, role, token, invited_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [wsId, input.email, input.role, token, userId]
      )
    );
    return ok(inviteSchema.parse({
      id: r.rows[0]!.id, email: input.email, role: input.role, token, status: 'pending', created_at: new Date().toISOString()
    }));
  });

  app.get('/workspaces/:id/invites', { config: ws }, async (request) => {
    const { workspaceId: wsId, userId } = request.ctx;
    const rows = await db.withWorkspace(wsId!, userId, async (c) =>
      (await c.query('SELECT * FROM invites WHERE workspace_id=$1 ORDER BY id DESC', [wsId])).rows
    );
    return ok({
      data_list: (rows as Record<string, unknown>[]).map((r) => inviteSchema.parse({
        id: Number(r.id), email: r.email, role: r.role, token: r.token, status: r.status,
        created_at: new Date(r.created_at as string).toISOString()
      }))
    });
  });

  app.post('/invites/accept', async (request) => {
    const input = acceptInviteSchema.parse(request.body);
    const { userId } = request.ctx;
    const invite = await db.withAdmin(async (c) =>
      (await c.query('SELECT * FROM invites WHERE token=$1', [input.token])).rows[0]
    );
    if (!invite || invite.status !== 'pending') throw new ApiError(ErrCode.BAD_REQUEST, '邀请无效或已使用');
    await db.withAdmin(async (c) => {
      await c.query(
        `INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
        [invite.workspace_id, userId, invite.role]
      );
      await c.query(`UPDATE invites SET status='accepted', accepted_at=now() WHERE id=$1`, [invite.id]);
    });
    return ok({ workspace_id: Number(invite.workspace_id), role: invite.role });
  });

  app.post('/rbac/batch-check', { config: ws }, async (request) => {
    const input = batchCheckSchema.parse(request.body);
    const { role } = request.ctx;
    const checks: Record<string, boolean> = {};
    for (const p of input.perms) checks[p] = role ? hasPerm(role, p) : false;
    return ok({ checks });
  });

  app.post('/chats/:id/share', { config: { ...ws, perm: 'chat:write' } }, async (request) => {
    const { id } = request.params as { id: string };
    const { workspaceId: wsId, userId } = request.ctx;
    const r = await db.withWorkspace(wsId!, userId, async (c) => {
      const cur = await c.query<{ access_mode: string }>('SELECT access_mode FROM chats WHERE chat_id=$1', [id]);
      if (!cur.rows[0]) throw new ApiError(ErrCode.BAD_REQUEST, 'chat 不存在');
      const next = cur.rows[0].access_mode === 'public' ? 'private' : 'public';
      await c.query('UPDATE chats SET access_mode=$1, revision=revision+1, updated_at=now() WHERE chat_id=$2', [next, id]);
      return next;
    });
    return ok(shareResultSchema.parse({ chat_id: id, access_mode: r, share_url: r === 'public' ? `/share/${id}` : '' }));
  });

  app.get('/explore', { config: { public: true } }, async () => {
    const rows = await db.withAdmin(async (c) =>
      (await c.query(
        `SELECT ch.chat_id, ch.title, u.username AS owner_name, ch.version_count, ch.updated_at
         FROM chats ch JOIN users u ON u.id = ch.owner_id
         WHERE ch.access_mode='public' ORDER BY ch.updated_at DESC LIMIT 36`
      )).rows
    );
    return ok({
      data_list: (rows as Record<string, unknown>[]).map((r) => exploreItemSchema.parse({
        chat_id: r.chat_id, title: r.title, owner_name: r.owner_name, version_count: Number(r.version_count),
        updated_at: new Date(r.updated_at as string).toISOString()
      }))
    });
  });

  // 免登录只读分享页数据
  app.get('/share/:chatId', { config: { public: true } }, async (request) => {
    const { chatId } = request.params as { chatId: string };
    const chat = await db.withAdmin(async (c) =>
      (await c.query(`SELECT chat_id, title, status, access_mode, version_count, updated_at FROM chats WHERE chat_id=$1`, [chatId])).rows[0]
    );
    if (!chat || chat.access_mode !== 'public') throw new ApiError(ErrCode.BAD_REQUEST, '分享不存在或未公开');
    const msgs = await db.withAdmin(async (c) =>
      (await c.query('SELECT * FROM messages WHERE chat_id=$1 ORDER BY id ASC LIMIT 500', [chatId])).rows
    );
    return ok({
      chat: { chat_id: chat.chat_id, title: chat.title, version_count: Number(chat.version_count), updated_at: new Date(chat.updated_at as string).toISOString() },
      messages: (msgs as Record<string, unknown>[]).map((r) => ({
        id: Number(r.id), role: r.role, type: r.type, content: r.content, action_datas: r.action_datas, metadata: r.metadata,
        created_at: new Date(r.created_at as string).toISOString()
      }))
    });
  });

  // remix：公开 chat 复制到自己的工作区（跨租只读源 + 本租写入）
  app.post('/chats/:id/remix', { config: { ...ws, perm: 'chat:write' } }, async (request) => {
    const { id } = request.params as { id: string };
    const { workspaceId: wsId, userId } = request.ctx;
    const src = await db.withAdmin(async (c) =>
      (await c.query('SELECT * FROM chats WHERE chat_id=$1', [id])).rows[0]
    );
    if (!src) throw new ApiError(ErrCode.BAD_REQUEST, 'chat 不存在');
    if (src.access_mode !== 'public' && Number(src.workspace_id) !== wsId) throw new ApiError(ErrCode.FORBIDDEN, '仅公开项目可 remix');
    const newId = randomUUID();
    await db.withWorkspace(wsId!, userId, async (c) =>
      c.query(
        `INSERT INTO chats(chat_id, workspace_id, owner_id, title, status, config, fork_from) VALUES ($1,$2,$3,$4,'ready',$5,$6)`,
        [newId, wsId, userId, `Remix: ${String(src.title).slice(0, 40)}`, JSON.stringify(src.config), id]
      )
    );
    const srcHandle = await orch.driver.ensure(id);
    const dstHandle = await orch.driver.ensure(newId);
    const list = await orch.driver.exec(srcHandle, ['sh', '-c',
      'cd /app && find . -path ./node_modules -prune -o -path ./dist -prune -o -type f -print | sed "s|^\\./||"'
    ], { timeoutMs: 30000 });
    const files = list.stdout.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 300);
    for (const rel of files) {
      const b64 = await orch.driver.exec(srcHandle, ['base64', '-w0', rel], { timeoutMs: 30000 });
      if (b64.exitCode === 0) await orch.driver.writeFileBase64(dstHandle, rel, b64.stdout.trim());
    }
    // 镜像源 chat 的 block_timeline（编辑器与产物判定数据源）——否则 Remix 后编辑器为空（Q10 修复）
    await db.withWorkspace(wsId!, userId, async (c) =>
      c.query(
        `INSERT INTO block_timeline(chat_id, workspace_id, index, block_type, block_owner, file_key, src_path, is_running, content, content_index, version, created_at)
         SELECT $1, $2, index, block_type, block_owner, file_key, src_path, is_running, content, content_index, version, now()
         FROM block_timeline WHERE chat_id=$3`,
        [newId, wsId, id]
      )
    );
    const probeUrl = orch.driver.kind === 'docker-local' ? `http://traefik:8081/preview/${newId}/` : dstHandle.devUrl;
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const r = await fetch(probeUrl, { signal: AbortSignal.timeout(2000) }).catch(() => null);
      if (r?.ok) break;
      await new Promise((res) => setTimeout(res, 500));
    }
    return ok({ chat_id: newId, copied_files: files.length });
  });
}