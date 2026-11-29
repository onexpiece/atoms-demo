import type { FastifyInstance } from 'fastify';
import type { Queue } from 'bullmq';
import type { Server as SocketServer } from 'socket.io';
import type { Readable } from 'node:stream';
import {
  ApiError,
  ErrCode,
  PUBLISH_COST_QUOTA,
  SocketEvents,
  ok,
  publishInputSchema,
  restoreResultSchema,
  versionDetailSchema,
  versionStageSchema,
  type VersionDetail
} from '@atoms/protocol';
import type { SandboxDriver } from '@atoms/sandbox-driver';
import type { Db } from '../db.js';
import { writeArtifactFiles, type ArtifactFile } from '../pipeline.js';
import { emitToChat } from '../socket.js';
import type { Storage } from '../storage.js';
import { mimeOf } from '../storage.js';

const ws = { workspace: true };

async function streamToBuffer(s: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of s) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks);
}

export function registerPublishRoutes(
  app: FastifyInstance,
  db: Db,
  publishQueue: Queue,
  io: SocketServer,
  storage: Storage,
  driver: SandboxDriver
): void {
  const requireChat = async (chatId: string, wsId: number, userId: number) => {
    const r = await db.withWorkspace(wsId, userId, async (c) =>
      (await c.query('SELECT * FROM chats WHERE chat_id=$1', [chatId])).rows[0]
    );
    if (!r) throw new ApiError(ErrCode.BAD_REQUEST, 'chat 不存在');
    return r as Record<string, unknown>;
  };

  app.post('/chats/:id/publish', { config: { ...ws, perm: 'deployment:manage' } }, async (request) => {
    const { id } = request.params as { id: string };
    const input = publishInputSchema.parse(request.body ?? {});
    const { workspaceId: wsId, userId } = request.ctx;
    await requireChat(id, wsId!, userId);
    const active = await db.withAdmin(async (c) =>
      (await c.query(`SELECT 1 FROM rounds WHERE chat_id=$1 AND status IN ('queued','running')`, [id])).rowCount
    );
    if (active) throw new ApiError(ErrCode.BAD_REQUEST, '运行中不可发布');
    const w = await db.withWorkspace(wsId!, userId, async (c) =>
      (await c.query<{ balance_quota: number }>('SELECT balance_quota FROM wallets WHERE user_id=$1', [userId])).rows[0]
    );
    if (!w || w.balance_quota < PUBLISH_COST_QUOTA) throw new ApiError(ErrCode.QUOTA_EXHAUSTED, '积分不足以发布');
    const version = await db.withWorkspace(wsId!, userId, async (c) => {
      const n = await c.query<{ n: string }>('SELECT count(*)::text AS n FROM versions WHERE chat_id=$1', [id]);
      const v = `v${Number(n.rows[0]!.n) + 1}`;
      await c.query(
        `INSERT INTO versions(chat_id, workspace_id, version, summary, build_status) VALUES ($1,$2,$3,$4,'pending')`,
        [id, wsId, v, input.summary ?? '']
      );
      return v;
    });
    emitToChat(io, id, SocketEvents.VERSION_CREATE, { chat_id: id, version, link: null, build_status: 'pending', stage: null });
    await publishQueue.add('publish', { chatId: id, ws: wsId, uid: userId, version, summary: input.summary ?? '' }, { attempts: 1, removeOnComplete: 100, removeOnFail: 100 });
    return ok({ version });
  });

  app.get('/chats/:id/versions', { config: { ...ws, perm: 'deployment:read' } }, async (request) => {
    const { id } = request.params as { id: string };
    const { workspaceId: wsId, userId } = request.ctx;
    await requireChat(id, wsId!, userId);
    const rows = await db.withWorkspace(wsId!, userId, async (c) =>
      (await c.query('SELECT * FROM versions WHERE chat_id=$1 ORDER BY created_at DESC', [id])).rows
    );
    const stages = await db.withWorkspace(wsId!, userId, async (c) =>
      (await c.query('SELECT * FROM version_stages WHERE chat_id=$1 ORDER BY id ASC', [id])).rows
    );
    const byVersion = new Map<string, Map<string, Record<string, unknown>>>();
    for (const s of stages as Record<string, unknown>[]) {
      const v = String(s.version);
      if (!byVersion.has(v)) byVersion.set(v, new Map());
      byVersion.get(v)!.set(String(s.stage), s);
    }
    const list: VersionDetail[] = (rows as Record<string, unknown>[]).map((r) => {
      const sm = byVersion.get(String(r.version)) ?? new Map();
      return versionDetailSchema.parse({
        version: r.version,
        summary: r.summary,
        cover: r.cover_key ? `/pub/${id}/${r.version}/cover.png` : '',
        link: r.link,
        build_status: r.build_status,
        consume_credits: r.consume_credits === null ? null : Number(r.consume_credits) / 100000,
        metadata: r.metadata,
        stages: [...sm.values()].map((s) => versionStageSchema.parse({
          stage: s.stage, status: s.status, detail: s.detail, ts: new Date(s.ts as string).toISOString()
        })),
        created_at: new Date(r.created_at as string).toISOString()
      });
    });
    return ok({ data_list: list });
  });

  app.post('/chats/:id/versions/:v/retry', { config: { ...ws, perm: 'deployment:manage' } }, async (request) => {
    const { id, v } = request.params as { id: string; v: string };
    const { workspaceId: wsId, userId } = request.ctx;
    await requireChat(id, wsId!, userId);
    const row = await db.withWorkspace(wsId!, userId, async (c) =>
      (await c.query('SELECT build_status, summary FROM versions WHERE chat_id=$1 AND version=$2', [id, v])).rows[0]
    );
    if (!row) throw new ApiError(ErrCode.BAD_REQUEST, '版本不存在');
    if (row.build_status !== 'failed') throw new ApiError(ErrCode.BAD_REQUEST, '仅失败版本可重试');
    await db.withWorkspace(wsId!, userId, async (c) =>
      c.query(`UPDATE versions SET build_status='pending' WHERE chat_id=$1 AND version=$2`, [id, v])
    );
    await publishQueue.add('publish', { chatId: id, ws: wsId, uid: userId, version: v, summary: row.summary }, { attempts: 1 });
    return ok({ version: v });
  });

  app.post('/chats/:id/versions/:v/restore', { config: { ...ws, perm: 'deployment:manage' } }, async (request) => {
    const { id, v } = request.params as { id: string; v: string };
    const { workspaceId: wsId, userId } = request.ctx;
    await requireChat(id, wsId!, userId);
    const row = await db.withWorkspace(wsId!, userId, async (c) =>
      (await c.query('SELECT build_status FROM versions WHERE chat_id=$1 AND version=$2', [id, v])).rows[0]
    );
    if (!row) throw new ApiError(ErrCode.BAD_REQUEST, '版本不存在');
    if (row.build_status !== 'success') throw new ApiError(ErrCode.BAD_REQUEST, '仅已发布成功的版本可恢复');
    const active = await db.withAdmin(async (c) =>
      (await c.query(`SELECT 1 FROM rounds WHERE chat_id=$1 AND status IN ('queued','running')`, [id])).rowCount
    );
    if (active) throw new ApiError(ErrCode.BAD_REQUEST, '运行中不可恢复版本');
    const keys = await storage.listSources(id, v);
    if (!keys.length) throw new ApiError(ErrCode.BAD_REQUEST, '该版本无源码快照（发布于源码快照功能之前），无法恢复到编辑态');
    const files: ArtifactFile[] = [];
    for (const rel of keys) {
      const buf = await streamToBuffer(await storage.getSource(id, v, rel));
      files.push({ path: rel, code: buf.toString('utf8') });
    }
    const handle = await driver.ensure(id);
    await writeArtifactFiles({ driver, handle, db, io, chatId: id, ws: wsId!, uid: userId }, files);
    const rev = await db.withWorkspace(wsId!, userId, async (c) => {
      await c.query('UPDATE chats SET revision=revision+1, updated_at=now() WHERE chat_id=$1', [id]);
      return (await c.query<{ revision: number }>('SELECT revision FROM chats WHERE chat_id=$1', [id])).rows[0]!.revision;
    });
    emitToChat(io, id, SocketEvents.CHAT_UPDATE, { chat_id: id, revision: rev, status: 'ready', active_round: null });
    return ok(restoreResultSchema.parse({ version: v, restored_files: files.length }));
  });
}

/** 公网发布访问（免登录，根路径注册，不带 /api/v1 前缀）：/pub/{chat}/{v|latest}/… */
export function registerPubProxy(app: FastifyInstance, db: Db, storage: Storage): void {
  app.get('/pub/:chatId/:ver/*', { config: { public: true } }, async (request, reply) => {
    const { chatId, ver } = request.params as { chatId: string; ver: string };
    let rel = (request.params as Record<string, string>)['*'] ?? '';
    let version = ver;
    if (ver === 'latest') {
      const r = await db.withAdmin(async (c) =>
        (await c.query(`SELECT version FROM versions WHERE chat_id=$1 AND build_status='success' ORDER BY created_at DESC LIMIT 1`, [chatId])).rows[0]
      );
      if (!r) return reply.status(404).send({ code: 4001, message: '尚无已发布版本' });
      version = String(r.version);
    } else if (!/^v\d+$/.test(ver)) {
      return reply.status(400).send({ code: 4001, message: '非法版本号' });
    }
    if (!rel || rel.endsWith('/')) rel += 'index.html';
    if (rel.includes('..')) return reply.status(400).send({ code: 4001, message: '非法路径' });
    const tryGet = async (key: string) => storage.getPublish(chatId, version, key).catch(() => null);
    let stream = await tryGet(rel);
    if (!stream && !rel.includes('.')) {
      rel = 'index.html';
      stream = await tryGet(rel);
    }
    if (!stream) return reply.status(404).send({ code: 4001, message: '资源不存在' });
    reply.header('content-type', mimeOf(rel));
    reply.header('cache-control', ver === 'latest' ? 'no-cache' : 'public, max-age=31536000, immutable');
    return reply.send(stream);
  });
}