import { z } from 'zod';
import { versionSchema } from './chat.js';

/** 发布 saga 阶段（rules/backend 计量与发布节；顺序固定） */
export const PUBLISH_STAGES = ['db_snapshot', 'build', 'asset_binding', 'security_scan', 'version_create_notify', 'quota'] as const;
export const publishStageSchema = z.enum(PUBLISH_STAGES);
export type PublishStage = (typeof PUBLISH_STAGES)[number];

export const stageStatusSchema = z.enum(['pending', 'running', 'success', 'failed', 'skipped']);
export type StageStatus = z.infer<typeof stageStatusSchema>;

export const versionStageSchema = z.object({
  stage: publishStageSchema,
  status: stageStatusSchema,
  detail: z.record(z.unknown()),
  ts: z.string()
});
export type VersionStage = z.infer<typeof versionStageSchema>;

export const publishInputSchema = z.object({
  summary: z.string().max(500).optional()
});

export const forkInputSchema = z.object({
  prompt: z.string().min(1).max(8000).optional()
});

/** 编辑态版本恢复：把已发布版本的源码快照写回沙箱与编辑器 */
export const restoreResultSchema = z.object({
  version: z.string(),
  restored_files: z.number().int()
});
export type RestoreResult = z.infer<typeof restoreResultSchema>;

export const versionDetailSchema = versionSchema.extend({
  stages: z.array(versionStageSchema),
  created_at: z.string()
});
export type VersionDetail = z.infer<typeof versionDetailSchema>;

/** 发布固定成本 0.5 credit（plan §12 记录，改动需 ADR） */
export const PUBLISH_COST_QUOTA = 50000;