import { describe, expect, it } from 'vitest';
import {
  PLAN_CATALOG,
  QUOTA_PER_CREDIT,
  acceptInviteSchema,
  batchCheckSchema,
  exploreItemSchema,
  inviteInputSchema,
  presencePayloadSchema,
  shareResultSchema,
  upgradeInputSchema
} from '../src/index.js';

describe('P5 商业化与协作契约', () => {
  it('plans catalog 并发 1/2/4 与额度', () => {
    expect(PLAN_CATALOG.free.concurrency).toBe(1);
    expect(PLAN_CATALOG.pro.concurrency).toBe(2);
    expect(PLAN_CATALOG.max.concurrency).toBe(4);
    expect(PLAN_CATALOG.free.daily_free_quota).toBe(100 * QUOTA_PER_CREDIT);
  });

  it('upgrade 仅 pro/max（demo，无 free 降级）', () => {
    expect(upgradeInputSchema.safeParse({ plan: 'pro' }).success).toBe(true);
    expect(upgradeInputSchema.safeParse({ plan: 'free' }).success).toBe(false);
  });

  it('invite 角色不含 owner', () => {
    expect(inviteInputSchema.safeParse({ email: 'a@b.co', role: 'viewer' }).success).toBe(true);
    expect(inviteInputSchema.safeParse({ email: 'a@b.co', role: 'owner' }).success).toBe(false);
    expect(acceptInviteSchema.safeParse({ token: 'not-uuid' }).success).toBe(false);
  });

  it('batch-check 1..20 权限点', () => {
    expect(batchCheckSchema.safeParse({ perms: [] }).success).toBe(false);
    expect(batchCheckSchema.safeParse({ perms: ['chat:read', 'chat:write'] }).success).toBe(true);
  });

  it('share/explore/presence payload', () => {
    expect(shareResultSchema.parse({ chat_id: 'c1', access_mode: 'public', share_url: '/share/c1' }).access_mode).toBe('public');
    expect(exploreItemSchema.safeParse({ chat_id: 'c1', title: 't', owner_name: 'u', version_count: 1, updated_at: 'x' }).success).toBe(true);
    expect(presencePayloadSchema.parse({ chat_id: 'c1', users: [{ id: 1, username: 'u' }] }).users).toHaveLength(1);
  });
});