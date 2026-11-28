import { z } from 'zod';
import { messageSchema } from './chat.js';
import { publishStageSchema } from './publish.js';
import { runSummarySchema } from './run.js';
import { timelineEntrySchema } from './timeline.js';

export const SocketEvents = {
  MSG_CREATE: 'msg:create',
  MSG_UPDATE: 'msg:update',
  CHAT_UPDATE: 'chat:update',
  TIMELINE_START: 'timeline:start',
  TIMELINE_CONTENT: 'timeline:content',
  TIMELINE_END: 'timeline:end',
  VERSION_CREATE: 'version:create',
  VERSION_UPDATE: 'version:update',
  VERSION_COMPLETE: 'version:complete',
  QUOTA_DAILY_EXHAUSTED: 'quota:daily_exhausted',
  CONFIG_CHANGE: 'config:change',
  PRESENCE_UPDATE: 'presence:update',
  JOIN_CHAT: 'join_chat',
  LEAVE_CHAT: 'leave_chat',
  JOIN_CHAT_ACK: 'join_chat_ack'
} as const;

export type SocketEventName = (typeof SocketEvents)[keyof typeof SocketEvents];

export const joinChatSchema = z.object({ chat_id: z.string().min(1).max(64) });
export const joinChatAckSchema = z.object({
  chat_id: z.string(),
  ok: z.boolean(),
  code: z.number().int()
});

export const msgCreatePayloadSchema = z.object({ chat_id: z.string(), message: messageSchema });
export const chatUpdatePayloadSchema = z.object({
  chat_id: z.string(),
  revision: z.number().int(),
  status: z.string(),
  active_round: runSummarySchema.nullable()
});
export const msgUpdatePayloadSchema = z.object({
  chat_id: z.string(),
  id: z.number().int(),
  content: messageSchema.shape.content,
  action_datas: messageSchema.shape.action_datas,
  metadata: z.record(z.unknown()),
  type: z.string().optional()
});
export const timelineStartPayloadSchema = z.object({ chat_id: z.string(), entry: timelineEntrySchema });
export const timelineContentPayloadSchema = z.object({
  chat_id: z.string(),
  index: z.number().int(),
  content: z.string(),
  content_index: z.number().int().nullable()
});
export const timelineEndPayloadSchema = z.object({ chat_id: z.string(), index: z.number().int() });
export const versionPayloadSchema = z.object({
  chat_id: z.string(),
  version: z.string(),
  link: z.string().nullable(),
  build_status: z.enum(['pending', 'running', 'success', 'failed']),
  stage: publishStageSchema.nullable()
});
export const quotaExhaustedPayloadSchema = z.object({ user_id: z.number().int() });
export const configChangePayloadSchema = z.object({ kind: z.enum(['models', 'plans']), version: z.number().int() });

export const SOCKET_PATH = '/socket.io';
export const JOIN_ACK_TIMEOUT_MS = 3000;
export const RECONCILE_MAX_ATTEMPTS = 3;
export const RECONCILE_BASE_DELAY_MS = 3000;