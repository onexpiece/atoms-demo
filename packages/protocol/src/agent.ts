import { z } from 'zod';

/** 角色注册表：文档接力管线 pm→arch→design→code→test（Q3 重构，参考 AgentStudio） */
export const AGENT_ROLES = ['PM', 'Architect', 'Designer', 'Engineer', 'Tester', 'Leader', 'Researcher', 'Analyst'] as const;
export const agentRoleSchema = z.enum(AGENT_ROLES);
export type AgentRole = (typeof AGENT_ROLES)[number];

export const taskItemSchema = z.object({
  id: z.string().min(1).max(64),
  text: z.string().min(1).max(500),
  done: z.boolean(),
  approved: z.boolean().default(false)
});
export type TaskItem = z.infer<typeof taskItemSchema>;

export const taskMetadataSchema = z.object({
  tasks: z.array(taskItemSchema).min(1).max(20)
});

export const patchTaskSchema = z.object({
  task_id: z.string().min(1).max(64),
  done: z.boolean().optional(),
  approved: z.boolean().optional(),
  text: z.string().min(1).max(500).optional()
}).refine((v) => v.done !== undefined || v.approved !== undefined || v.text !== undefined, '至少提供一个修改字段');
export type PatchTaskInput = z.infer<typeof patchTaskSchema>;

export const suggestionsSchema = z.array(z.string().min(1).max(200)).max(5);

/** @提及解析：输入以 @Role 开头时路由到单角色 */
export function parseMention(content: string): { role: AgentRole; rest: string } | null {
  const m = content.match(/^@(Leader|Researcher|PM|Architect|Engineer|Analyst)\s+([\s\S]+)/);
  if (!m || !m[1] || !m[2]) return null;
  return { role: m[1] as AgentRole, rest: m[2] };
}