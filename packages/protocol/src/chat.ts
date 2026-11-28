import { z } from 'zod';
import { blockTypeSchema } from './timeline.js';

export const ToolCommand = {
  EDITOR_READ: 'editor_read',
  EDITOR_WRITE: 'editor_write',
  EDITOR_EDIT_FILE_BY_REPLACE: 'editor_edit_file_by_replace',
  EDITOR_APPEND_FILE: 'editor_append_file',
  TERMINAL_RUN_COMMAND: 'terminal_run_command',
  BROWSER_GOTO: 'browser_goto',
  BROWSER_TAKE_SCREENSHOT: 'browsertool_take_screenshot',
  DEPLOYER_DEPLOY_TO_PUBLIC: 'deployer_deploy_to_public'
} as const;

export const toolCommandSchema = z.enum([
  ToolCommand.EDITOR_READ,
  ToolCommand.EDITOR_WRITE,
  ToolCommand.EDITOR_EDIT_FILE_BY_REPLACE,
  ToolCommand.EDITOR_APPEND_FILE,
  ToolCommand.TERMINAL_RUN_COMMAND,
  ToolCommand.BROWSER_GOTO,
  ToolCommand.BROWSER_TAKE_SCREENSHOT,
  ToolCommand.DEPLOYER_DEPLOY_TO_PUBLIC
]);

export const toolActionSchema = z.object({
  command_name: toolCommandSchema,
  uuid: z.string().uuid(),
  src_path: z.string(),
  file: z.string(),
  block_type: blockTypeSchema,
  status: z.enum(['running', 'success', 'failed']),
  extra: z.record(z.unknown())
});
export type ToolAction = z.infer<typeof toolActionSchema>;

export const deltaOpSchema = z.union([
  z.object({ insert: z.string() }),
  z.object({ action_data: z.object({ uuid: z.string().uuid() }) })
]);

export const messageSchema = z.object({
  id: z.number().int(),
  round_id: z.number().int(),
  attempt: z.number().int(),
  role: z.string(),
  type: z.string(),
  content: z.array(deltaOpSchema),
  action_datas: z.array(toolActionSchema),
  metadata: z.record(z.unknown()),
  version: z.string().nullable(),
  uuid: z.string().uuid().nullable(),
  created_at: z.string()
});
export type Message = z.infer<typeof messageSchema>;

export const chatConfigSchema = z.object({
  project: z.object({ mode: z.enum(['web', 'video']) }),
  framework: z.string(),
  agent_mode: z.enum(['lite', 'full']),
  template_name: z.string().nullable(),
  coding_agent: z.object({ provider: z.string() })
});

export const chatSummarySchema = z.object({
  chat_id: z.string(),
  workspace_id: z.number().int(),
  title: z.string(),
  status: z.string(),
  access_mode: z.enum(['public', 'private']),
  config: chatConfigSchema,
  version_count: z.number().int(),
  uris: z.object({ dev: z.string(), prod: z.string(), custom: z.string().nullable() }),
  created_at: z.string(),
  updated_at: z.string()
});
export type ChatSummary = z.infer<typeof chatSummarySchema>;

export const createChatSchema = z.object({
  prompt: z.string().min(1).max(8000),
  agent_mode: z.enum(['lite', 'full']).default('lite'),
  project_mode: z.enum(['web', 'video']).default('web'),
  deep_research: z.boolean().default(false)
});

export const versionSchema = z.object({
  version: z.string(),
  summary: z.string(),
  cover: z.string(),
  link: z.string(),
  build_status: z.enum(['pending', 'running', 'success', 'failed']),
  consume_credits: z.number().nullable(),
  metadata: z.record(z.unknown())
});
export type Version = z.infer<typeof versionSchema>;

export const pageQuerySchema = z.object({
  cur_page: z.coerce.number().int().min(1).default(1),
  page_num: z.coerce.number().int().min(1).max(1200).default(36)
});

export interface Page<T> {
  total: number;
  data_list: T[];
  has_more: boolean;
}