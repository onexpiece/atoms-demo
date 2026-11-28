import { z } from 'zod';

export const blockTypeSchema = z.enum(['Editor', 'Terminal', 'Browser-RT', 'Browser', 'Notebook']);
export type BlockType = z.infer<typeof blockTypeSchema>;

export const timelineEntrySchema = z.object({
  index: z.number().int(),
  block_type: blockTypeSchema,
  block_owner: z.string(),
  file: z.string(),
  src_path: z.string(),
  is_running: z.boolean(),
  content: z.string(),
  content_index: z.number().int().nullable(),
  version: z.string(),
  created_at: z.string()
});
export type TimelineEntry = z.infer<typeof timelineEntrySchema>;

/**
 * 增量合并规则（对齐 atoms 客户端）：Editor 按 content_index 单调递增丢弃回退包；
 * Terminal 追加；Browser 覆盖；Notebook 合并 outputs。返回 null 表示丢弃该包。
 */
export function mergeTimelineContent(
  entry: Pick<TimelineEntry, 'block_type' | 'content' | 'content_index'>,
  chunk: { content: string; content_index: number | null }
): string | null {
  if (entry.block_type === 'Editor') {
    if (chunk.content_index === null) return null;
    if (entry.content_index !== null && chunk.content_index <= entry.content_index) return null;
    return chunk.content;
  }
  if (entry.block_type === 'Browser' || entry.block_type === 'Browser-RT') return chunk.content;
  if (entry.block_type === 'Notebook') {
    try {
      const cells = JSON.parse(entry.content || '[]') as unknown[];
      const incoming = JSON.parse(chunk.content || 'null') as unknown;
      if (incoming && typeof incoming === 'object' && 'cell_type' in incoming) cells.push(incoming);
      else if (Array.isArray(incoming) && cells.length > 0) {
        const last = cells[cells.length - 1] as { outputs?: unknown[] };
        last.outputs = [...(last.outputs ?? []), ...incoming];
      } else if (incoming !== null && cells.length > 0) {
        const last = cells[cells.length - 1] as { outputs?: unknown[] };
        last.outputs = [...(last.outputs ?? []), incoming];
      }
      return JSON.stringify(cells);
    } catch {
      return null;
    }
  }
  return entry.content + chunk.content;
}