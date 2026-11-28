import { describe, expect, it } from 'vitest';
import {
  ROUND_MAX_TOOL_CALLS,
  ROUND_MAX_WALL_CLOCK_MS,
  chatDetailSchema,
  chatUpdatePayloadSchema,
  ledgerEntrySchema,
  messagesSyncSchema,
  quotaToCredits,
  runSummarySchema,
  sendMessageSchema,
  walletSchema
} from '../src/index.js';

const run = {
  round_id: 7,
  attempt: 0,
  status: 'running',
  reason: null,
  started_at: '2026-11-28T00:00:00.000Z',
  finished_at: null
};

describe('P1 契约', () => {
  it('runSummary 合法状态通过', () => {
    expect(runSummarySchema.parse(run).status).toBe('running');
    expect(runSummarySchema.parse({ ...run, status: 'stopped', reason: 'user_stop' }).reason).toBe('user_stop');
  });

  it('runSummary 拒绝非法状态/原因', () => {
    expect(runSummarySchema.safeParse({ ...run, status: 'paused' }).success).toBe(false);
    expect(runSummarySchema.safeParse({ ...run, reason: 'alien' }).success).toBe(false);
  });

  it('sendMessage 长度边界', () => {
    expect(sendMessageSchema.safeParse({ content: '' }).success).toBe(false);
    expect(sendMessageSchema.safeParse({ content: 'x'.repeat(8001) }).success).toBe(false);
    expect(sendMessageSchema.safeParse({ content: '做一个卡丁车游戏' }).success).toBe(true);
  });

  it('messagesSync 携带 revision', () => {
    const sync = messagesSyncSchema.parse({ messages: [], revision: 12, has_more: false });
    expect(sync.revision).toBe(12);
  });

  it('chatDetail = summary + active_round + revision', () => {
    const detail = chatDetailSchema.parse({
      chat_id: 'c1',
      workspace_id: 1,
      title: 't',
      status: 'working',
      access_mode: 'private',
      config: {
        project: { mode: 'web' },
        framework: 'vite-react',
        agent_mode: 'lite',
        template_name: null,
        coding_agent: { provider: 'dashscope' }
      },
      version_count: 0,
      uris: { dev: '/preview/c1/', prod: '', custom: null },
      created_at: '2026-11-28T00:00:00.000Z',
      updated_at: '2026-11-28T00:00:00.000Z',
      active_round: run,
      revision: 3
    });
    expect(detail.active_round?.round_id).toBe(7);
  });

  it('chat:update payload 带 revision 与 active_round', () => {
    const p = chatUpdatePayloadSchema.parse({ chat_id: 'c1', revision: 4, status: 'working', active_round: run });
    expect(p.revision).toBe(4);
    expect(chatUpdatePayloadSchema.safeParse({ chat_id: 'c1', revision: 4, status: 'ready', active_round: null }).success).toBe(true);
  });

  it('wallet 整数 quota 与 credit 换算', () => {
    const w = walletSchema.parse({ balance_quota: 1500000, daily_free_quota: 1500000, reset_at: '2026-11-28T00:00:00.000Z' });
    expect(quotaToCredits(w.balance_quota)).toBe(15);
    expect(walletSchema.safeParse({ ...w, balance_quota: 1.5 }).success).toBe(false);
  });

  it('ledger 只追加条目契约', () => {
    const e = ledgerEntrySchema.parse({
      id: 1,
      delta_quota: -20000,
      reason: 'llm_usage',
      chat_id: 'c1',
      round_id: 7,
      ref_message_id: 9,
      created_at: '2026-11-28T00:00:00.000Z'
    });
    expect(e.delta_quota).toBe(-20000);
  });

  it('round 预算常量为正且有限', () => {
    expect(ROUND_MAX_TOOL_CALLS).toBeGreaterThan(0);
    expect(ROUND_MAX_WALL_CLOCK_MS).toBeGreaterThan(60000);
  });
});