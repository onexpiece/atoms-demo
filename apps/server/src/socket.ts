import type { FastifyInstance } from 'fastify';
import { Server as SocketServer } from 'socket.io';
import { ApiError, ErrCode, SOCKET_PATH, SocketEvents, joinChatSchema, presencePayloadSchema } from '@atoms/protocol';
import { verifyToken } from './auth.js';
import type { AppConfig } from './config.js';
import type { Db } from './db.js';
import { socketConnections } from './metrics.js';

const presence = new Map<string, Map<string, { id: number; username: string }>>();

function emitPresence(io: SocketServer, chatId: string): void {
  const users = [...(presence.get(chatId)?.values() ?? [])];
  io.to(`chat:${chatId}`).emit(SocketEvents.PRESENCE_UPDATE, presencePayloadSchema.parse({ chat_id: chatId, users }));
}

export function attachSocket(app: FastifyInstance, cfg: AppConfig, db: Db): SocketServer {
  const io = new SocketServer(app.server, {
    path: SOCKET_PATH,
    transports: ['websocket'],
    serveClient: false
  });

  io.use(async (socket, next) => {
    try {
      const token = (socket.handshake.auth?.token as string | undefined) ?? (socket.handshake.query.token as string | undefined);
      if (!token) throw new ApiError(ErrCode.UNAUTHORIZED, '身份验证错误');
      const payload = verifyToken(cfg, token);
      const row = await db.withAdmin(async (c) => {
        const r = await c.query<{ status: string; username: string }>('SELECT status, username FROM users WHERE id=$1', [payload.sub]);
        return r.rows[0];
      });
      if (!row || row.status !== 'active') throw new ApiError(ErrCode.FORBIDDEN, '账号已禁用');
      socket.data.userId = payload.sub;
      socket.data.username = row.username;
      socket.data.rooms = new Set<string>();
      next();
    } catch (e) {
      next(e instanceof Error ? e : new Error('auth failed'));
    }
  });

  io.on('connection', (socket) => {
    socketConnections.inc();
    socket.on(SocketEvents.JOIN_CHAT, async (raw: unknown, ack?: (r: unknown) => void) => {
      const parsed = joinChatSchema.safeParse(raw);
      if (!parsed.success) {
        ack?.({ chat_id: '', ok: false, code: ErrCode.BAD_REQUEST });
        return;
      }
      const chatId = parsed.data.chat_id;
      const member = await db.withAdmin(async (c) => {
        const r = await c.query(
          `SELECT 1 FROM chats ch JOIN workspace_members m ON m.workspace_id = ch.workspace_id
           WHERE ch.chat_id = $1 AND m.user_id = $2`,
          [chatId, socket.data.userId as number]
        );
        return (r.rowCount ?? 0) > 0;
      });
      if (!member) {
        ack?.({ chat_id: chatId, ok: false, code: ErrCode.FORBIDDEN });
        return;
      }
      await socket.join(`chat:${chatId}`);
      (socket.data.rooms as Set<string>).add(chatId);
      if (!presence.has(chatId)) presence.set(chatId, new Map());
      presence.get(chatId)!.set(socket.id, { id: socket.data.userId as number, username: socket.data.username as string });
      emitPresence(io, chatId);
      ack?.({ chat_id: chatId, ok: true, code: ErrCode.OK });
    });
    socket.on(SocketEvents.LEAVE_CHAT, async (raw: unknown) => {
      const parsed = joinChatSchema.safeParse(raw);
      if (parsed.success) {
        await socket.leave(`chat:${parsed.data.chat_id}`);
        (socket.data.rooms as Set<string>).delete(parsed.data.chat_id);
        presence.get(parsed.data.chat_id)?.delete(socket.id);
        emitPresence(io, parsed.data.chat_id);
      }
    });
    socket.on('disconnect', () => {
      socketConnections.dec();
      for (const chatId of (socket.data.rooms as Set<string>) ?? []) {
        presence.get(chatId)?.delete(socket.id);
        emitPresence(io, chatId);
      }
    });
  });

  return io;
}

export function emitToChat(io: SocketServer, chatId: string, event: string, payload: unknown): void {
  io.to(`chat:${chatId}`).emit(event, payload);
}