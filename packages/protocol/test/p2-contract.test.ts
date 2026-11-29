import { describe, expect, it } from 'vitest';
import {
  PUBLISH_COST_QUOTA,
  PUBLISH_STAGES,
  forkInputSchema,
  publishInputSchema,
  publishStageSchema,
  restoreResultSchema,
  versionDetailSchema,
  versionPayloadSchema,
  versionStageSchema
} from '../src/index.js';

describe('P2 发布契约', () => {
  it('saga 六阶段顺序固定', () => {
    expect([...PUBLISH_STAGES]).toEqual(['db_snapshot', 'build', 'asset_binding', 'security_scan', 'version_create_notify', 'quota']);
    expect(publishStageSchema.safeParse('deploy').success).toBe(false);
  });

  it('versionStage 状态枚举', () => {
    const s = versionStageSchema.parse({ stage: 'build', status: 'running', detail: {}, ts: '2026-11-28T00:00:00.000Z' });
    expect(s.stage).toBe('build');
    expect(versionStageSchema.safeParse({ ...s, status: 'done' }).success).toBe(false);
  });

  it('version payload 携带 stage（实时阶段可见）', () => {
    const p = versionPayloadSchema.parse({ chat_id: 'c1', version: 'v1', link: null, build_status: 'running', stage: 'asset_binding' });
    expect(p.stage).toBe('asset_binding');
    expect(versionPayloadSchema.parse({ chat_id: 'c1', version: 'v1', link: '/pub/c1/v1/', build_status: 'success', stage: null }).stage).toBeNull();
  });

  it('publish/fork 输入边界', () => {
    expect(publishInputSchema.safeParse({ summary: 'x'.repeat(501) }).success).toBe(false);
    expect(publishInputSchema.safeParse({}).success).toBe(true);
    expect(forkInputSchema.safeParse({ prompt: '' }).success).toBe(false);
    expect(forkInputSchema.safeParse({}).success).toBe(true);
  });

  it('versionDetail = version + stages + created_at', () => {
    const d = versionDetailSchema.parse({
      version: 'v1',
      summary: '首个版本',
      cover: '',
      link: '/pub/c1/v1/',
      build_status: 'success',
      consume_credits: 0.5,
      metadata: {},
      stages: [{ stage: 'quota', status: 'success', detail: {}, ts: '2026-11-28T00:00:00.000Z' }],
      created_at: '2026-11-28T00:00:00.000Z'
    });
    expect(d.stages).toHaveLength(1);
  });

  it('发布成本为整数 quota', () => {
    expect(Number.isInteger(PUBLISH_COST_QUOTA)).toBe(true);
    expect(PUBLISH_COST_QUOTA).toBe(50000);
  });

  it('restore 结果契约（编辑态版本恢复）', () => {
    expect(restoreResultSchema.parse({ version: 'v1', restored_files: 3 }).restored_files).toBe(3);
    expect(restoreResultSchema.safeParse({ version: 'v1', restored_files: 1.5 }).success).toBe(false);
  });
});