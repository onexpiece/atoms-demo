import { describe, expect, it } from 'vitest';
import {
  ApiError,
  ErrCode,
  SocketEvents,
  ToolCommand,
  createChatSchema,
  deltaOpSchema,
  fail,
  mergeTimelineContent,
  ok,
  registerSchema,
  timelineContentPayloadSchema
} from '../src/index.js';

describe('envelope', () => {
  it('ok 携带 code 0 与 now_ts', () => {
    const e = ok({ a: 1 });
    expect(e.code).toBe(0);
    expect(e.now_ts).toBeGreaterThan(0);
  });
  it('错误码映射 http 状态', () => {
    expect(new ApiError(ErrCode.UNAUTHORIZED, 'x').httpStatus).toBe(401);
    expect(new ApiError(ErrCode.FORBIDDEN, 'x').httpStatus).toBe(403);
    expect(new ApiError(ErrCode.QUOTA_EXHAUSTED, 'x').httpStatus).toBe(402);
    expect(fail(ErrCode.BAD_REQUEST, 'x').code).toBe(4001);
  });
});

describe('auth 契约', () => {
  it('拒绝弱口令与非法邮箱', () => {
    expect(registerSchema.safeParse({ email: 'a@b.co', password: '12345678' }).success).toBe(true);
    expect(registerSchema.safeParse({ email: 'a@b.co', password: 'short' }).success).toBe(false);
    expect(registerSchema.safeParse({ email: 'nope', password: '12345678' }).success).toBe(false);
  });
  it('prompt 长度边界', () => {
    expect(createChatSchema.safeParse({ prompt: 'x'.repeat(8001) }).success).toBe(false);
    expect(createChatSchema.safeParse({ prompt: '做一个卡丁车游戏' }).success).toBe(true);
  });
});

describe('消息 Delta 与工具占位', () => {
  it('解析 insert 与 action_data 两种 op', () => {
    const uuid = '0fb0d55c-0353-4e61-a781-c80c6f61541b';
    expect(deltaOpSchema.safeParse({ insert: 'hi' }).success).toBe(true);
    expect(deltaOpSchema.safeParse({ action_data: { uuid } }).success).toBe(true);
    expect(deltaOpSchema.safeParse({ action_data: { uuid: 'not-uuid' } }).success).toBe(false);
  });
});

describe('timeline 增量去重（对齐 atoms 客户端规则）', () => {
  const editor = { block_type: 'Editor' as const, content: 'abc', content_index: 3 };
  it('Editor 丢弃回退与重复 content_index', () => {
    expect(mergeTimelineContent(editor, { content: 'd', content_index: 3 })).toBeNull();
    expect(mergeTimelineContent(editor, { content: 'd', content_index: 2 })).toBeNull();
    expect(mergeTimelineContent(editor, { content: 'd', content_index: 4 })).toBe('d');
    expect(mergeTimelineContent(editor, { content: 'd', content_index: null })).toBeNull();
  });
  it('Terminal 追加、Browser 覆盖', () => {
    expect(mergeTimelineContent({ block_type: 'Terminal', content: 'a', content_index: null }, { content: 'b', content_index: null })).toBe('ab');
    expect(mergeTimelineContent({ block_type: 'Browser-RT', content: 'old', content_index: null }, { content: 'new', content_index: null })).toBe('new');
  });
  it('Notebook 合并 outputs', () => {
    const prev = JSON.stringify([{ cell_type: 'code', outputs: [1] }]);
    const merged = mergeTimelineContent({ block_type: 'Notebook', content: prev, content_index: null }, { content: '[2,3]', content_index: null });
    expect(JSON.parse(merged as string)).toEqual([{ cell_type: 'code', outputs: [1, 2, 3] }]);
  });
  it('timeline:content payload 契约', () => {
    expect(timelineContentPayloadSchema.safeParse({ chat_id: 'c1', index: 1, content: 'x', content_index: 2 }).success).toBe(true);
  });
});

describe('协议常量', () => {
  it('socket 事件名唯一且与调研对齐', () => {
    const names = Object.values(SocketEvents);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain('msg:create');
    expect(names).toContain('timeline:content');
    expect(names).toContain('join_chat_ack');
  });
  it('工具命令名为 atoms 实测子集', () => {
    expect(Object.values(ToolCommand)).toContain('editor_edit_file_by_replace');
    expect(Object.values(ToolCommand)).toContain('terminal_run_command');
  });
});