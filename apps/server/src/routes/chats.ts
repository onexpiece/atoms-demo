import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Queue } from 'bullmq';
import type { Server as SocketServer } from 'socket.io';
import {
  ApiError,
  ErrCode,
  PLAN_CATALOG,
  SocketEvents,
  chatDetailSchema,
  createChatSchema,
  forkInputSchema,
  messagesQuerySchema,
  messagesSyncSchema,
  ok,
  pageQuerySchema,
  sendMessageSchema,
  stopRunResultSchema,
  timelineEntrySchema,
  walletSchema,
  ledgerEntrySchema,
  patchTaskSchema,
  taskMetadataSchema,
  type ChatDetail,
  type Message,
  type ToolAction
} from '@atoms/protocol';
import type { Db } from '../db.js';
import type { Orchestrator } from '../orchestrator.js';
import { emitToChat } from '../socket.js';

const ws = { workspace: true };

function rowToMessage(r: Record<string, unknown>): Message {
  return {
    id: Number(r.id),
    round_id: Number(r.round_id),
    attempt: Number(r.attempt),
    role: String(r.role),
    type: String(r.type),
    content: r.content as Message['content'],
    action_datas: r.action_datas as ToolAction[],
    metadata: r.metadata as Record<string, unknown>,
    version: (r.version ?? null) as string | null,
    uuid: (r.uuid ?? null) as string | null,
    created_at: new Date(r.created_at as string).toISOString()
  };
}

export function registerChatRoutes(
  app: FastifyInstance,
  db: Db,
  queue: Queue,
  io: SocketServer,
  orch: Orchestrator
): void {
  const requireChat = async (chatId: string, wsId: number, userId: number) => {
    const r = await db.withWorkspace(wsId, userId, async (c) =>
      (await c.query('SELECT * FROM chats WHERE chat_id=$1', [chatId])).rows[0]
    );
    if (!r) throw new ApiError(ErrCode.BAD_REQUEST, 'chat 不存在');
    return r as Record<string, unknown>;
  };

  const chatDetail = async (row: Record<string, unknown>): Promise<ChatDetail> => {
    const active = await orch.activeRound(String(row.chat_id));
    const chatId = String(row.chat_id);
    return chatDetailSchema.parse({
      chat_id: chatId,
      workspace_id: Number(row.workspace_id),
      title: row.title,
      status: row.status,
      access_mode: row.access_mode,
      config: row.config,
      version_count: Number(row.version_count),
      uris: { dev: `/preview/${chatId}/`, prod: '', custom: null },
      created_at: new Date(row.created_at as string).toISOString(),
      updated_at: new Date(row.updated_at as string).toISOString(),
      active_round: active,
      revision: Number(row.revision)
    });
  };

  const guardNewRound = async (wsId: number, userId: number) => {
    const w = await db.withWorkspace(wsId, userId, async (c) =>
      (await c.query<{ balance_quota: number }>('SELECT balance_quota FROM wallets WHERE user_id=$1', [userId])).rows[0]
    );
    if (!w || w.balance_quota <= 0) throw new ApiError(ErrCode.QUOTA_EXHAUSTED, '积分已耗尽');
    const plan = await db.withAdmin(async (c) =>
      (await c.query<{ plan: string }>('SELECT plan FROM workspaces WHERE id=$1', [wsId])).rows[0]
    );
    const active = await db.withAdmin(async (c) =>
      (await c.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM rounds WHERE workspace_id=$1 AND status IN ('queued','running')`, [wsId]
      )).rows[0]
    );
    const limit = PLAN_CATALOG[(plan?.plan ?? 'free') as keyof typeof PLAN_CATALOG]?.concurrency ?? 1;
    if (Number(active!.n) >= limit) throw new ApiError(ErrCode.RATE_LIMITED, '已有生成任务进行中，请等待完成后再试（当前套餐同时 1 个）');
  };

  const startRound = async (chatId: string, wsId: number, userId: number, prompt: string) => {
    await guardNewRound(wsId, userId);
    const roundId = await db.withWorkspace(wsId, userId, async (c) => {
      const r = await c.query<{ round_id: number }>(
        `INSERT INTO rounds(chat_id, workspace_id, user_id, prompt) VALUES ($1,$2,$3,$4) RETURNING round_id`,
        [chatId, wsId, userId, prompt]
      );
      const rid = r.rows[0]!.round_id;
      await c.query(
        `INSERT INTO messages(chat_id, workspace_id, round_id, role, type, content)
         VALUES ($1,$2,$3,'user','message',$4)`,
        [chatId, wsId, rid, JSON.stringify([{ insert: prompt }])]
      );
      await c.query('UPDATE chats SET revision=revision+1, updated_at=now() WHERE chat_id=$1', [chatId]);
      return rid;
    });
    await queue.add('run', { roundId }, { attempts: 1, removeOnComplete: 100, removeOnFail: 100 });
    return roundId;
  };

  app.post('/chats', { config: { ...ws, perm: 'chat:write' } }, async (request) => {
    const input = createChatSchema.parse(request.body);
    const { workspaceId: wsId, userId } = request.ctx;
    // 先检查后插 chat：并发/额度拒绝不得留下空壳项目（Q10 修复——曾因先插后检产生 0 消息孤儿 chat）
    await guardNewRound(wsId!, userId);
    const chatId = randomUUID();
    await db.withWorkspace(wsId!, userId, async (c) =>
      c.query(
        `INSERT INTO chats(chat_id, workspace_id, owner_id, title, status, config)
         VALUES ($1,$2,$3,$4,'working',$5)`,
        [chatId, wsId, userId, input.prompt.slice(0, 60), JSON.stringify({
          project: { mode: input.project_mode },
          framework: 'vite-react',
          agent_mode: input.agent_mode,
          deep_research: input.deep_research,
          template_name: null,
          coding_agent: { provider: 'dashscope' }
        })]
      )
    );
    const roundId = await startRound(chatId, wsId!, userId, input.prompt);
    const row = await requireChat(chatId, wsId!, userId);
    return ok({ chat: await chatDetail(row), round_id: roundId });
  });

  app.get('/chats', { config: { ...ws, perm: 'chat:read' } }, async (request) => {
    const q = pageQuerySchema.parse(request.query);
    const { workspaceId: wsId, userId } = request.ctx;
    const r = await db.withWorkspace(wsId!, userId, async (c) => {
      const total = await c.query<{ n: string }>('SELECT count(*)::text AS n FROM chats');
      const rows = await c.query(
        'SELECT * FROM chats ORDER BY updated_at DESC LIMIT $1 OFFSET $2',
        [q.page_num, (q.cur_page - 1) * q.page_num]
      );
      return { total: Number(total.rows[0]!.n), rows: rows.rows };
    });
    const list = [];
    for (const row of r.rows as Record<string, unknown>[]) list.push(await chatDetail(row));
    return ok({ total: r.total, data_list: list, has_more: q.cur_page * q.page_num < r.total });
  });

  app.get('/chats/:id', { config: { ...ws, perm: 'chat:read' } }, async (request) => {
    const { id } = request.params as { id: string };
    const { workspaceId: wsId, userId } = request.ctx;
    const row = await requireChat(id, wsId!, userId);
    return ok(await chatDetail(row));
  });

  app.get('/chats/:id/messages', { config: { ...ws, perm: 'chat:read' } }, async (request) => {
    const { id } = request.params as { id: string };
    const q = messagesQuerySchema.parse(request.query);
    const { workspaceId: wsId, userId } = request.ctx;
    const row = await requireChat(id, wsId!, userId);
    const r = await db.withWorkspace(wsId!, userId, async (c) => {
      if (q.since_id !== undefined) {
        const rows = await c.query(
          'SELECT * FROM messages WHERE chat_id=$1 AND id > $2 ORDER BY id ASC LIMIT 200', [id, q.since_id]
        );
        return { messages: rows.rows, has_more: rows.rowCount === 200 };
      }
      const rows = await c.query(
        'SELECT * FROM messages WHERE chat_id=$1 ORDER BY id DESC LIMIT $2 OFFSET $3',
        [id, q.page_num, (q.cur_page - 1) * q.page_num]
      );
      return { messages: rows.rows.reverse(), has_more: false };
    });
    return ok(messagesSyncSchema.parse({
      messages: (r.messages as Record<string, unknown>[]).map(rowToMessage),
      revision: Number(row.revision),
      has_more: r.has_more
    }));
  });

  app.get('/chats/:id/block-timelines', { config: { ...ws, perm: 'chat:read' } }, async (request) => {
    const { id } = request.params as { id: string };
    const { workspaceId: wsId, userId } = request.ctx;
    await requireChat(id, wsId!, userId);
    const rows = await db.withWorkspace(wsId!, userId, async (c) =>
      (await c.query('SELECT * FROM block_timeline WHERE chat_id=$1 ORDER BY index ASC', [id])).rows
    );
    return ok({
      data_list: (rows as Record<string, unknown>[]).map((r) => timelineEntrySchema.parse({
        index: Number(r.index),
        block_type: r.block_type,
        block_owner: r.block_owner,
        file: r.file_key,
        src_path: r.src_path,
        is_running: r.is_running,
        content: r.content,
        content_index: r.content_index === null ? null : Number(r.content_index),
        version: r.version,
        created_at: new Date(r.created_at as string).toISOString()
      }))
    });
  });

  app.post('/chats/:id/messages', { config: { ...ws, perm: 'chat:write' } }, async (request) => {
    const { id } = request.params as { id: string };
    const input = sendMessageSchema.parse(request.body);
    const { workspaceId: wsId, userId } = request.ctx;
    await requireChat(id, wsId!, userId);
    const roundId = await startRound(id, wsId!, userId, input.content);
    return ok({ round_id: roundId });
  });

  app.post('/chats/:id/wake', { config: { ...ws, perm: 'chat:write' } }, async (request) => {
    const { id } = request.params as { id: string };
    const { workspaceId: wsId, userId } = request.ctx;
    await requireChat(id, wsId!, userId);
    const handle = await orch.driver.wake(id);
    await db.withAdmin(async (c) =>
      c.query(`UPDATE sandboxes SET status='running', last_active_at=now() WHERE chat_id=$1`, [id])
    );
    return ok({ dev_url: handle.devUrl, status: handle.status });
  });

  app.post('/runs/:roundId/stop', { config: { ...ws, perm: 'chat:write' } }, async (request) => {
    const roundId = Number((request.params as { roundId: string }).roundId);
    if (!Number.isInteger(roundId) || roundId <= 0) throw new ApiError(ErrCode.BAD_REQUEST, '无效 round id');
    const { workspaceId: wsId, userId } = request.ctx;
    const r = await db.withWorkspace(wsId!, userId, async (c) =>
      (await c.query('SELECT chat_id, status FROM rounds WHERE round_id=$1', [roundId])).rows[0]
    );
    if (!r) throw new ApiError(ErrCode.BAD_REQUEST, 'round 不存在');
    await orch.requestStop(roundId);
    return ok(stopRunResultSchema.parse({ round_id: roundId, status: 'stopped', reason: 'user_stop' }));
  });

  app.get('/wallet', { config: ws }, async (request) => {
    const { userId } = request.ctx;
    const r = await db.withAdmin(async (c) =>
      (await c.query('SELECT balance_quota, daily_free_quota, reset_at FROM wallets WHERE user_id=$1', [userId])).rows[0]
    );
    if (!r) throw new ApiError(ErrCode.BAD_REQUEST, '钱包不存在');
    return ok(walletSchema.parse({
      balance_quota: Number(r.balance_quota),
      daily_free_quota: Number(r.daily_free_quota),
      reset_at: new Date(r.reset_at as string).toISOString()
    }));
  });

  app.get('/wallet/ledger', { config: ws }, async (request) => {
    const q = pageQuerySchema.parse(request.query);
    const { userId } = request.ctx;
    const r = await db.withAdmin(async (c) => {
      const total = await c.query<{ n: string }>('SELECT count(*)::text AS n FROM ledger_entries WHERE user_id=$1', [userId]);
      const rows = await c.query(
        'SELECT * FROM ledger_entries WHERE user_id=$1 ORDER BY id DESC LIMIT $2 OFFSET $3',
        [userId, q.page_num, (q.cur_page - 1) * q.page_num]
      );
      return { total: Number(total.rows[0]!.n), rows: rows.rows };
    });
    return ok({
      total: r.total,
      data_list: (r.rows as Record<string, unknown>[]).map((e) => ledgerEntrySchema.parse({
        id: Number(e.id),
        delta_quota: Number(e.delta_quota),
        reason: e.reason,
        chat_id: e.chat_id,
        round_id: e.round_id === null ? null : Number(e.round_id),
        ref_message_id: e.ref_message_id === null ? null : Number(e.ref_message_id),
        created_at: new Date(e.created_at as string).toISOString()
      })),
      has_more: q.cur_page * q.page_num < r.total
    });
  });

  app.patch('/chats/:id/messages/:mid/tasks', { config: { ...ws, perm: 'chat:write' } }, async (request) => {
    const { id, mid } = request.params as { id: string; mid: string };
    const messageId = Number(mid);
    if (!Number.isInteger(messageId) || messageId <= 0) throw new ApiError(ErrCode.BAD_REQUEST, '无效消息 id');
    const input = patchTaskSchema.parse(request.body);
    const { workspaceId: wsId, userId } = request.ctx;
    await requireChat(id, wsId!, userId);
    const updated = await db.withWorkspace(wsId!, userId, async (c) => {
      const r = await c.query<{ metadata: { tasks?: unknown[] }; type: string; content: Message['content']; action_datas: ToolAction[] }>(
        'SELECT metadata, type, content, action_datas FROM messages WHERE id=$1 AND chat_id=$2', [messageId, id]
      );
      const row = r.rows[0];
      if (!row || row.type !== 'task') throw new ApiError(ErrCode.BAD_REQUEST, '任务卡不存在');
      const meta = taskMetadataSchema.parse(row.metadata);
      const task = meta.tasks.find((t) => t.id === input.task_id);
      if (!task) throw new ApiError(ErrCode.BAD_REQUEST, '任务项不存在');
      if (input.done !== undefined) task.done = input.done;
      if (input.approved !== undefined) task.approved = input.approved;
      if (input.text !== undefined) task.text = input.text;
      await c.query('UPDATE messages SET metadata=$1, updated_at=now() WHERE id=$2', [JSON.stringify(meta), messageId]);
      await c.query('UPDATE chats SET revision=revision+1, updated_at=now() WHERE chat_id=$1', [id]);
      return { meta, content: row.content, actionDatas: row.action_datas };
    });
    const rev = await db.withWorkspace(wsId!, userId, async (c) =>
      (await c.query<{ revision: number }>('SELECT revision FROM chats WHERE chat_id=$1', [id])).rows[0]!.revision
    );
    emitToChat(io, id, SocketEvents.MSG_UPDATE, { chat_id: id, id: messageId, content: updated.content, action_datas: updated.actionDatas, metadata: updated.meta });
    emitToChat(io, id, SocketEvents.CHAT_UPDATE, { chat_id: id, revision: rev, status: 'ready', active_round: null });
    return ok(updated.meta);
  });

  app.post('/chats/:id/fork', { config: { ...ws, perm: 'chat:write' } }, async (request) => {
    const { id } = request.params as { id: string };
    const input = forkInputSchema.parse(request.body ?? {});
    const { workspaceId: wsId, userId } = request.ctx;
    const src = await requireChat(id, wsId!, userId);
    const newId = randomUUID();
    await db.withWorkspace(wsId!, userId, async (c) =>
      c.query(
        `INSERT INTO chats(chat_id, workspace_id, owner_id, title, status, config, fork_from)
         VALUES ($1,$2,$3,$4,'ready',$5,$6)`,
        [newId, wsId, userId, `Fork: ${String(src.title).slice(0, 40)}`, JSON.stringify(src.config), id]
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
    // 镜像源 chat 的 block_timeline（编辑器与产物判定数据源）——否则 Fork 后编辑器为空（Q10 修复）
    await db.withWorkspace(wsId!, userId, async (c) =>
      c.query(
        `INSERT INTO block_timeline(chat_id, workspace_id, index, block_type, block_owner, file_key, src_path, is_running, content, content_index, version, created_at)
         SELECT $1, $2, index, block_type, block_owner, file_key, src_path, is_running, content, content_index, version, now()
         FROM block_timeline WHERE chat_id=$3`,
        [newId, wsId, id]
      )
    );
    // 文件拷贝会触发 vite 重启；且 Traefik 发现新容器有传播延迟——按驱动形态探测真实访问路径
    const probeUrl = orch.driver.kind === 'docker-local'
      ? `http://traefik:8081/preview/${newId}/`
      : dstHandle.devUrl;
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const r = await fetch(probeUrl, { signal: AbortSignal.timeout(2000) }).catch(() => null);
      if (r?.ok) break;
      await new Promise((res) => setTimeout(res, 500));
    }
    let roundId: number | null = null;
    if (input.prompt) roundId = await startRound(newId, wsId!, userId, input.prompt);
    const row = await requireChat(newId, wsId!, userId);
    return ok({ chat: await chatDetail(row), round_id: roundId, copied_files: files.length });
  });
}

/** local-process 开发形态的 preview 代理（根路径注册；compose 形态由 Traefik 直达沙箱容器，HMR 可用） */
export function registerPreviewProxy(app: FastifyInstance, db: Db, orch: Orchestrator): void {
  app.get('/preview/:chatId/*', { config: { public: true } }, async (request, reply) => {
    const { chatId } = request.params as { chatId: string };
    const rest = (request.params as Record<string, string>)['*'] ?? '';
    const exists = await db.withAdmin(async (c) =>
      (await c.query('SELECT 1 FROM chats WHERE chat_id=$1', [chatId])).rowCount
    );
    if (!exists) return reply.status(404).send({ code: 4001, message: '沙箱不存在' });
    const status = await orch.driver.status(chatId);
    const handle = status === 'running' ? await orch.driver.ensure(chatId) : await orch.driver.wake(chatId);
    const target = `${handle.devUrl}${rest}`;
    const upstream = await fetch(target, { signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (!upstream) return reply.status(503).send({ code: 50001, message: '沙箱唤醒中，请重试' });
    reply.status(upstream.status);
    const ct = upstream.headers.get('content-type');
    if (ct) reply.header('content-type', ct);
    return reply.send(Buffer.from(await upstream.arrayBuffer()));
  });
}