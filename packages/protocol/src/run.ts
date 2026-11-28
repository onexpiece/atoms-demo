import { z } from 'zod';
import { chatSummarySchema, messageSchema, pageQuerySchema } from './chat.js';

export const roundStatusSchema = z.enum(['queued', 'running', 'stopped', 'failed', 'completed']);
export type RoundStatus = z.infer<typeof roundStatusSchema>;

export const roundReasonSchema = z.enum(['user_stop', 'budget_exceeded', 'llm_error', 'sandbox_error', 'internal_error']);
export type RoundReason = z.infer<typeof roundReasonSchema>;

export const runSummarySchema = z.object({
  round_id: z.number().int(),
  attempt: z.number().int(),
  status: roundStatusSchema,
  reason: roundReasonSchema.nullable(),
  started_at: z.string().nullable(),
  finished_at: z.string().nullable()
});
export type RunSummary = z.infer<typeof runSummarySchema>;

export const sendMessageSchema = z.object({
  content: z.string().min(1).max(8000)
});
export type SendMessageInput = z.infer<typeof sendMessageSchema>;

export const messagesQuerySchema = pageQuerySchema.extend({
  since_id: z.coerce.number().int().min(0).optional()
});

export const messagesSyncSchema = z.object({
  messages: z.array(messageSchema),
  revision: z.number().int(),
  has_more: z.boolean()
});
export type MessagesSync = z.infer<typeof messagesSyncSchema>;

export const chatDetailSchema = chatSummarySchema.extend({
  active_round: runSummarySchema.nullable(),
  revision: z.number().int()
});
export type ChatDetail = z.infer<typeof chatDetailSchema>;

export const stopRunResultSchema = z.object({
  round_id: z.number().int(),
  status: z.literal('stopped'),
  reason: z.literal('user_stop')
});

/** round 级预算（ADR-0011 修订 3：输出 65536→131072——thinking 计费下满修复轮需 ~105k，
 *  原上限恰在第 3 次修复后、最终 verdict 前耗尽，可玩产物被误标 FAIL） */
export const ROUND_MAX_TOOL_CALLS = 80;
export const ROUND_MAX_WALL_CLOCK_MS = 25 * 60 * 1000;
export const ROUND_MAX_OUTPUT_TOKENS = 131072;