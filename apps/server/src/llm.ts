import type { Redis } from 'ioredis';
import type { AppConfig } from './config.js';
import type { Db } from './db.js';

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ChatMsg {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface ToolDef {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export type LlmEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool_calls'; calls: ToolCall[] }
  | { type: 'usage'; promptTokens: number; completionTokens: number }
  | { type: 'finish'; reason: string | null };

/** 模型路由表：启动加载 + config:change 热重载（rules：worker 禁止每请求读配置库）。 */
export class ModelRouter {
  private table = new Map<string, { upstream_model: string; base_url: string; enabled: boolean }>();

  constructor(private cfg: AppConfig, private db: Db, redis: Redis) {
    void this.reload();
    const sub = redis.duplicate();
    void sub.subscribe('config:change');
    sub.on('message', () => void this.reload());
  }

  async reload(): Promise<void> {
    const rows = await this.db.withAdmin(async (c) =>
      (await c.query<{ alias: string; upstream_model: string; base_url: string; enabled: boolean }>(
        'SELECT alias, upstream_model, base_url, enabled FROM model_configs'
      )).rows
    );
    this.table = new Map(rows.map((r) => [r.alias, r]));
  }

  resolve(alias?: string): { model: string; baseUrl: string } {
    const key = alias ?? this.cfg.LLM_DEFAULT_MODEL;
    const hit = this.table.get(key);
    if (hit && hit.enabled) return { model: hit.upstream_model, baseUrl: hit.base_url };
    return { model: this.cfg.LLM_DEFAULT_MODEL, baseUrl: this.cfg.LLM_BASE_URL };
  }

  /** code/test 专用路由（ADR-0011：思考模式 + 128k 窗口模型） */
  resolveEngineer(): { model: string; baseUrl: string } {
    const hit = this.table.get(this.cfg.LLM_ENGINEER_MODEL);
    if (hit && hit.enabled) return { model: hit.upstream_model, baseUrl: hit.base_url };
    return { model: this.cfg.LLM_ENGINEER_MODEL, baseUrl: this.cfg.LLM_BASE_URL };
  }
}

/** OpenAI 兼容 SSE 流式客户端（百炼 DashScope compatible-mode）。 */
export async function* streamLlm(
  cfg: AppConfig,
  route: { model: string; baseUrl: string },
  messages: ChatMsg[],
  tools: ToolDef[],
  signal: AbortSignal,
  opts: { thinking?: boolean; thinkingBudget?: number; maxTokens?: number; window?: number; temperature?: number } = {}
): AsyncGenerator<LlmEvent> {
  // 窗口=输入+输出；默认输出预留超限会触发静默空响应（finish=stop, completion=0）
  const chars = messages.reduce((n, m) => n + (m.content?.length ?? 0), 0) + JSON.stringify(tools ?? []).length;
  const estPrompt = Math.ceil(chars / 3);
  const window = opts.window ?? 30000;
  const maxTokens = opts.maxTokens ?? Math.max(1024, Math.min(8192, window - estPrompt));
  const r = await fetch(`${route.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.LLM_API_KEY}` },
    body: JSON.stringify({
      model: route.model,
      messages,
      tools: tools.length ? tools : undefined,
      max_tokens: maxTokens,
      ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
      ...(opts.thinking ? { enable_thinking: true } : {}),
      ...(opts.thinkingBudget ? { thinking_budget: opts.thinkingBudget } : {}),
      stream: true,
      stream_options: { include_usage: true }
    }),
    signal
  });
  if (!r.ok || !r.body) {
    const text = await r.text().catch(() => '');
    throw new Error(`llm http ${r.status}: ${text.slice(0, 300)}`);
  }

  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const partial = new Map<number, ToolCall>();
  let usage: LlmEvent | null = null;
  let sawText = false;
  let lastRaw = '';
  let finishReason: string | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const parts = buf.split('\n\n');
    buf = parts.pop() ?? '';
    for (const part of parts) {
      for (const line of part.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        let j: {
          choices?: { delta?: { content?: string; tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[] }; finish_reason?: string | null }[];
          usage?: { prompt_tokens: number; completion_tokens: number };
          error?: { message?: string };
          code?: string;
          message?: string;
        };
        try { j = JSON.parse(data); } catch { continue; }
        lastRaw = data.slice(0, 400);
        if (j.error || (j.code && j.code !== '200' && j.code !== 200 as unknown as string)) {
          throw new Error(`llm stream error: ${j.error?.message ?? j.message ?? j.code}`);
        }
        if (j.usage) {
          usage = { type: 'usage', promptTokens: j.usage.prompt_tokens, completionTokens: j.usage.completion_tokens };
        }
        const delta = j.choices?.[0]?.delta;
        if (j.choices?.[0]?.finish_reason) finishReason = j.choices[0].finish_reason;
        if (delta?.content) { sawText = true; yield { type: 'text', delta: delta.content }; }
        for (const tc of delta?.tool_calls ?? []) {
          const cur = partial.get(tc.index) ?? { id: '', type: 'function' as const, function: { name: '', arguments: '' } };
          if (tc.id) cur.id = tc.id;
          if (tc.function?.name) cur.function.name += tc.function.name;
          if (tc.function?.arguments) cur.function.arguments += tc.function.arguments;
          partial.set(tc.index, cur);
        }
      }
    }
  }
  if (partial.size) {
    yield { type: 'tool_calls', calls: [...partial.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c) };
  }
  yield { type: 'finish', reason: finishReason };
  if (usage) yield usage;
  if (!sawText && !partial.size) {
    console.error(JSON.stringify({
      msg: 'llm empty stream', model: route.model, messages: messages.length,
      chars: messages.reduce((n, m) => n + (m.content?.length ?? 0), 0),
      finishReason, lastRaw
    }));
  }
}