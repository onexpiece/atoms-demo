import { describe, expect, it } from 'vitest';
import {
  AGENT_ROLES,
  createChatSchema,
  parseMention,
  patchTaskSchema,
  suggestionsSchema,
  taskItemSchema,
  taskMetadataSchema
} from '../src/index.js';

describe('P4 多 Agent 契约', () => {
  it('角色注册表含文档接力五角色', () => {
    expect(AGENT_ROLES).toContain('PM');
    expect(AGENT_ROLES).toContain('Architect');
    expect(AGENT_ROLES).toContain('Designer');
    expect(AGENT_ROLES).toContain('Engineer');
    expect(AGENT_ROLES).toContain('Tester');
  });

  it('taskItem 与 metadata', () => {
    const t = taskItemSchema.parse({ id: 't1', text: '实现计时器', done: false });
    expect(t.approved).toBe(false);
    expect(taskMetadataSchema.safeParse({ tasks: [] }).success).toBe(false);
    expect(taskMetadataSchema.safeParse({ tasks: [t] }).success).toBe(true);
  });

  it('patchTask 至少一个修改字段', () => {
    expect(patchTaskSchema.safeParse({ task_id: 't1' }).success).toBe(false);
    expect(patchTaskSchema.safeParse({ task_id: 't1', done: true }).success).toBe(true);
    expect(patchTaskSchema.safeParse({ task_id: 't1', text: '改文案' }).success).toBe(true);
  });

  it('createChat deep_research 默认 false', () => {
    const c = createChatSchema.parse({ prompt: 'x' });
    expect(c.deep_research).toBe(false);
    expect(c.agent_mode).toBe('lite');
    expect(createChatSchema.parse({ prompt: 'x', agent_mode: 'full', deep_research: true }).deep_research).toBe(true);
  });

  it('@提及解析', () => {
    expect(parseMention('@Researcher 调研卡丁车物理')).toEqual({ role: 'Researcher', rest: '调研卡丁车物理' });
    expect(parseMention('@Engineer 把按钮改红')).toEqual({ role: 'Engineer', rest: '把按钮改红' });
    expect(parseMention('普通消息')).toBeNull();
    expect(parseMention('@Unknown  hi')).toBeNull();
  });

  it('suggestions 上限 5', () => {
    expect(suggestionsSchema.safeParse(['a', 'b', 'c']).success).toBe(true);
    expect(suggestionsSchema.safeParse(['1', '2', '3', '4', '5', '6']).success).toBe(false);
  });
});