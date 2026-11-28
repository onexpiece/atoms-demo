import { randomUUID } from 'node:crypto';
import type { Server as SocketServer } from 'socket.io';
import { SocketEvents, type Message } from '@atoms/protocol';
import type { SandboxDriver, SandboxHandle } from '@atoms/sandbox-driver';
import type { AppConfig } from './config.js';
import type { Db } from './db.js';
import { streamLlm, type ChatMsg, type ModelRouter } from './llm.js';
import { emitToChat } from './socket.js';

// Q3 重构（参考 AgentStudio）：文档接力管线 pm→arch→design→code→test + 修复环。
// 每个 agent 只拿 System + User 两条消息，上游产物以文档注入，不带对话历史（token 可控）。

export interface PipelineDeps {
  cfg: AppConfig;
  db: Db;
  io: SocketServer;
  driver: SandboxDriver;
  handle: SandboxHandle;
  router: ModelRouter;
  chatId: string;
  ws: number;
  uid: number;
  roundId: number;
  attempt: number;
  isStopped: () => Promise<boolean>;
  onTokens: (prompt: number, completion: number) => void;
  setTitle: (title: string) => Promise<void>;
}

interface RoleSpec {
  role: string;
  type: string;
  temperature: number;
  thinking?: boolean;
  system: string;
}

const ROLES: Record<string, RoleSpec> = {
  pm: {
    role: 'PM', type: 'prd', temperature: 0.4,
    system: '你是资深产品经理，擅长把模糊的想法拆解成清晰、可执行的需求。输出使用简体中文 Markdown，600 字以内。第一行必须是 `# 产品名称`。包含：产品定位、目标用户与使用场景、核心功能清单（可验收）、非目标（明确不做什么）。'
  },
  arch: {
    role: 'Architect', type: 'arch', temperature: 0.3,
    system: '你是前端架构师，为单文件网页应用设计落地方案。输出简体中文 Markdown，500 字以内。技术选型必须是单文件 index.html + 内联 CSS/JS，无外部依赖（禁 CDN/外部字体/图片/接口）。给出：模块划分、状态与数据流、关键算法（游戏类给主循环/输入/碰撞/计分设计）、性能与兼容注意。'
  },
  design: {
    role: 'Designer', type: 'design', temperature: 0.6,
    system: '你是 UI/UX 设计师，擅长用文字和线框图描述界面。输出简体中文 Markdown，500 字以内。包含：页面结构（用一个 text 代码块画 ASCII 线框图）、各区域交互说明、色板（给 hex 值，文本与背景对比度≥4.5:1）、排版层级（标题/正文字号）、动效与反馈。设计必须有辨识度，禁止千篇一律的灰底白卡。'
  },
  code: {
    role: 'Engineer', type: 'code', temperature: 0.3, thinking: true,
    system: '你是资深前端工程师。只输出一个完整的、自包含的单文件 HTML 应用，放在一个 ```html 代码块中，代码块之外不要输出任何文字。1. 内联全部 CSS 与 JavaScript；2. 不引用任何外部 CDN、字体、图片或接口；3. 交互真实可用：事件绑定、状态更新、动画用 requestAnimationFrame；4. 游戏类必须可玩：主循环 + 键盘/点击输入 + 计分/胜负判定 + 开始与结束覆盖层（覆盖层可用 DOM 按钮）；5. 视觉严格遵循设计师色板与线框，排版有设计感、对比度达标；6. 中文文案；7. 修复轮时只输出修复后的完整单文件 HTML。'
  },
  test: {
    role: 'Tester', type: 'test', temperature: 0.2,
    system: '你是严格的测试工程师，负责验收前端代码，只做静态审查，不修改代码。检查：是否完整可运行（标签闭合、无语法错误）、是否实现 PRD 核心功能、是否有外部依赖、交互是否真实可用。输出第一行必须是 VERDICT: PASS 或 VERDICT: FAIL（只有存在导致无法运行或核心功能缺失的问题时才 FAIL），随后用简体中文 Markdown 给出检查表和问题描述。'
  }
};

export function classifyKind(prompt: string): string {
  if (/游戏|贪吃蛇|2048|卡丁|竞速|射击|消除|棋/.test(prompt)) return '小游戏';
  if (/看板|报表|KPI|图表|仪表盘|监控/.test(prompt)) return '数据看板';
  return '网页应用';
}

export function parseVerdict(text: string): 'PASS' | 'FAIL' | null {
  const m = text.match(/^\s*VERDICT:\s*(PASS|FAIL)/i);
  return m ? (m[1]!.toUpperCase() as 'PASS' | 'FAIL') : null;
}

export function extractHtml(text: string): string | null {
  const m = text.match(/```html\s*([\s\S]*?)```/i);
  return m?.[1]?.trim() ?? null;
}

/** 截断防线：max_tokens 截断的产物可能闭合了 ``` 围栏但 HTML 结构不完整（vite 解析 EOF-in-text → 预览 500）。
 *  未闭合 </html> 一律视为无效产物，走修复路径；最终落盘只接受完整版本（保留上一轮已写入的完整产物）。 */
const isCompleteHtml = (a: string | null): a is string => !!a && /<\/html\s*>/i.test(a);

export class DocumentPipeline {
  constructor(private d: PipelineDeps) {}

  private async createRoleMessage(spec: RoleSpec): Promise<number> {
    const { db, io, chatId, ws, uid, roundId, attempt } = this.d;
    const r = await db.withWorkspace(ws, uid, async (c) =>
      c.query<{ id: number }>(
        `INSERT INTO messages(chat_id, workspace_id, round_id, attempt, role, type, content, metadata)
         VALUES ($1,$2,$3,$4,$5,$6,'[]','{}') RETURNING id`,
        [chatId, ws, roundId, attempt, spec.role, spec.type]
      )
    );
    const id = r.rows[0]!.id;
    const dto: Message = {
      id, round_id: roundId, attempt, role: spec.role, type: spec.type,
      content: [], action_datas: [], metadata: {}, version: null, uuid: null,
      created_at: new Date().toISOString()
    };
    emitToChat(io, chatId, SocketEvents.MSG_CREATE, { chat_id: chatId, message: dto });
    return id;
  }

  private async pushUpdate(id: number, text: string): Promise<void> {
    const { db, io, chatId, ws, uid } = this.d;
    const content = [{ insert: text }];
    await db.withWorkspace(ws, uid, async (c) =>
      c.query('UPDATE messages SET content=$1, updated_at=now() WHERE id=$2', [JSON.stringify(content), id])
    );
    emitToChat(io, chatId, SocketEvents.MSG_UPDATE, { chat_id: chatId, id, content, action_datas: [], metadata: {} });
  }

  private async runRole(key: keyof typeof ROLES, user: string, extra: ChatMsg[] = []): Promise<{ text: string; finish: string | null }> {
    const spec = ROLES[key]!;
    const messages: ChatMsg[] = [{ role: 'system', content: spec.system }, { role: 'user', content: user }, ...extra];
    const ac = new AbortController();
    const id = await this.createRoleMessage(spec);
    let text = '';
    let lastPush = 0;
    let finish: string | null = null;
    const isBuilder = key === 'code' || key === 'test';
    const route = isBuilder ? this.d.router.resolveEngineer() : this.d.router.resolve();
    for await (const ev of streamLlm(this.d.cfg, route, messages, [], ac.signal, {
      temperature: spec.temperature,
      thinking: spec.thinking ?? false,
      // flash 系思考不受 max_tokens 约束且单独计费（实测简单请求即可思考 5k+ tokens），
      // 必须用 thinking_budget 封顶，否则单次代码生成就烧穿 round 输出预算（Q5 实测）
      thinkingBudget: isBuilder ? this.d.cfg.LLM_ENGINEER_THINKING_BUDGET : undefined,
      maxTokens: isBuilder ? this.d.cfg.LLM_ENGINEER_MAX_TOKENS : 8192,
      window: isBuilder ? 128000 : 30000
    })) {
      if (ev.type === 'text') {
        text += ev.delta;
        const now = Date.now();
        if (now - lastPush > 150) { lastPush = now; await this.pushUpdate(id, text); }
      } else if (ev.type === 'finish') finish = ev.reason;
      else if (ev.type === 'usage') this.d.onTokens(ev.promptTokens, ev.completionTokens);
    }
    await this.pushUpdate(id, text);
    return { text, finish };
  }

  /** 长产物续写：max_tokens 截断时接续补全（商业化长输出能力） */
  private async runCodeWithContinuation(user: string): Promise<string> {
    let out = await this.runRole('code', user);
    let text = out.text;
    let continuations = 0;
    while (out.finish === 'length' && continuations < 4) {
      continuations++;
      out = await this.runRole('code',
        '继续输出剩余内容：从上次截断处原样接续（不要重复已输出部分，不要任何解释），直到完整闭合 </html> 与 ```html 代码块。',
        [{ role: 'assistant', content: text.slice(-8000) }, { role: 'user', content: '继续，从截断处接续输出剩余部分。' }]
      );
      text += out.text;
      await this.pushLatestCode(text);
    }
    return text;
  }

  private async pushLatestCode(text: string): Promise<void> {
    const { db, chatId, ws, uid } = this.d;
    const r = await db.withWorkspace(ws, uid, async (c) =>
      c.query<{ id: number }>(`SELECT id FROM messages WHERE chat_id=$1 AND type='code' ORDER BY id DESC LIMIT 1`, [chatId])
    );
    if (r.rows[0]) await this.pushUpdate(r.rows[0]!.id, text);
  }

  private async touchSandbox(): Promise<void> {
    await this.d.db.withAdmin(async (c) =>
      c.query(`UPDATE sandboxes SET last_active_at=now() WHERE chat_id=$1`, [this.d.chatId])
    );
  }

  private async writeArtifact(html: string): Promise<void> {
    const { driver, handle, db, io, chatId, ws, uid } = this.d;
    await this.touchSandbox();
    await driver.writeFile(handle, 'index.html', html);
    const uuid = randomUUID();
    await db.withWorkspace(ws, uid, async (c) => {
      await c.query(
        `INSERT INTO tool_actions(chat_id, workspace_id, message_uuid, uuid, command_name, src_path, file_key, block_type, status, extra)
         VALUES ($1,$2,$3,$4,'editor_write','index.html','index.html','Editor','success',$5)`,
        [chatId, ws, uuid, uuid, JSON.stringify({ bytes: html.length })]
      );
      // block_timeline 持久化：刷新/重连后编辑器与"是否有产物"判定都读这张表（Q3 重构时遗漏，
      // 导致刷新后编辑器空、预览守卫误判"无产物"）
      await c.query(
        `INSERT INTO block_timeline(chat_id, workspace_id, index, block_type, block_owner, file_key, src_path, is_running, content, content_index, version, created_at)
         VALUES ($1,$2,0,'Editor','engineer','index.html','index.html',false,$3,1,'',now())
         ON CONFLICT (chat_id, index) DO UPDATE SET content=$3, content_index=block_timeline.content_index+1, is_running=false, created_at=now()`,
        [chatId, ws, html]
      );
    });
    emitToChat(io, chatId, SocketEvents.TIMELINE_START, {
      chat_id: chatId,
      entry: { index: 0, block_type: 'Editor', block_owner: 'engineer', file: 'index.html', src_path: 'index.html', is_running: false, content: html.slice(0, 20000), content_index: 1, version: '', created_at: new Date().toISOString() }
    });
  }

  private async smoke(): Promise<{ ok: boolean; errors: string[]; state: string }> {
    const { driver, handle } = this.d;
    await this.touchSandbox();
    const r = await driver.exec(handle, ['sh', '-c', 'node /template/smoke.mjs'], { timeoutMs: 90000 });
    try {
      const j = JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))) as {
        ok: boolean; errors: string[]; title?: string;
        canvas?: { w: number; h: number } | null; buttons?: number; bodyText?: string;
      };
      const canvas = j.canvas && j.canvas.w ? `${j.canvas.w}×${j.canvas.h}` : '无/0×0';
      const state = `标题"${j.title ?? '-'}"、canvas ${canvas}、按钮 ${j.buttons ?? 0} 个、可见文案：${(j.bodyText ?? '').replace(/\s+/g, ' ').slice(0, 120)}`;
      return { ok: !!j.ok, errors: j.errors ?? [], state };
    } catch {
      return { ok: false, errors: [`smoke 输出不可解析: ${r.stdout.slice(0, 200)} ${r.stderr.slice(0, 200)}`], state: '不可用' };
    }
  }

  /** smoke 失败信号注入修复指令（一等公民：实测现象 + 运行时快照 + 根因排查清单），Q6 后用户拍板 */
  private smokeSection(sm: { ok: boolean; errors: string[]; state: string }): string {
    if (sm.ok) return '运行时自检：ok（页面加载、交互、画面推进 headless 实测全部通过）';
    const frozen = sm.errors.some((e) => /frozen|not advancing/i.test(e));
    const syntax = sm.errors.some((e) => /SyntaxError|Unexpected token|is not defined/i.test(e));
    const httpErr = sm.errors.some((e) => /http [45]\d\d/i.test(e));
    const lines = [
      '## 运行时自检失败（最高优先级，必须修复——以下是 headless 浏览器实测现象，不是推测）',
      ...sm.errors.map((e) => `- 实测现象：${e}`),
      `- 运行时快照：${sm.state}`,
      '',
      '实测典型根因（逐项排查，命中即修）：'
    ];
    if (syntax) lines.push('- 脚本存在 JS 语法/引用错误 → 整个 <script> 可能未执行，先修语法（重点：括号/逗号闭合、模板字符串、被截断续写的接缝处）。');
    if (frozen) {
      lines.push(
        '- 游戏主循环未启动：init/入口绑在 window.load 或条件跳过 → 改为脚本置于 </body> 前直接执行或 DOMContentLoaded。',
        '- "开始"按钮 click 监听未挂载或未调用启动函数（startGame/gameLoop），rAF 循环从未开始。',
        '- 键盘监听（方向键/Space）注册在未聚焦元素上，或 startGame 前后监听器重复/丢失。',
        '- HUD 更新与 canvas 渲染写在同一条件分支，启动条件不满足时全部静默跳过。'
      );
    }
    if (httpErr) lines.push('- 页面/资源 HTTP 错误 → 检查 HTML 结构完整性（是否截断）与内联资源。');
    return lines.join('\n');
  }

  async execute(prompt: string): Promise<{ title: string | null; verdict: 'PASS' | 'FAIL' | null; repairs: number }> {
    const kind = classifyKind(prompt);
    const prd = (await this.runRole('pm', `用户想法：${prompt}\n产品类型参考：${kind}\n请输出 PRD。`)).text;
    const title = prd.match(/^#\s*(.+)$/m)?.[1]?.trim() ?? null;
    if (title) await this.d.setTitle(title.slice(0, 60));
    if (await this.d.isStopped()) return { title, verdict: null, repairs: 0 };

    const arch = (await this.runRole('arch', `产品需求：\n${prd}\n请基于以上 PRD 输出技术方案。`)).text;
    if (await this.d.isStopped()) return { title, verdict: null, repairs: 0 };
    const design = (await this.runRole('design', `产品需求：\n${prd}\n请基于以上 PRD 输出交互原型。`)).text;
    if (await this.d.isStopped()) return { title, verdict: null, repairs: 0 };

    let codeText = await this.runCodeWithContinuation(`产品需求：\n${prd}\n技术方案：\n${arch}\n交互原型：\n${design}\n请实现完整应用。`);
    let artifact = extractHtml(codeText);
    let repairs = 0;
    let verdict: 'PASS' | 'FAIL' | null = null;

    for (let round = 0; round <= 3; round++) {
      // 修复循环内同样受墙钟/输出预算约束（原先只在 pm/arch/design 后检查，长修复会绕过预算）
      if (await this.d.isStopped()) break;
      if (!isCompleteHtml(artifact)) {
        const report = artifact
          ? '输出的 HTML 未闭合（疑似被输出长度截断）。请输出完整闭合的单文件 HTML，必要时精简实现规模，确保以 </html> 结尾。'
          : '未检测到 ```html 代码块或代码块为空。请只输出一个完整自包含单文件 HTML。';
        if (round === 3) break;
        repairs++;
        codeText = await this.runCodeWithContinuation(`测试工程师发现以下问题：\n${report}\n请修复全部问题，并输出修复后的完整单文件 HTML（只输出一个 \`\`\`html 代码块）。`);
        artifact = extractHtml(codeText);
        continue;
      }
      await this.writeArtifact(artifact);
      const sm = await this.smoke();
      const testText = (await this.runRole('test', `产品需求：\n${prd}\n待测代码：\n\`\`\`html\n${artifact}\n\`\`\`\n运行时自检结果：${sm.ok ? 'ok' : 'errors: ' + sm.errors.join('; ')}\n请检查并给出 VERDICT。`)).text;
      verdict = parseVerdict(testText);
      if (verdict === 'PASS' && sm.ok) break;
      if (round === 3) break;
      repairs++;
      const report = `${this.smokeSection(sm)}\n\n## 测试工程师静态审查\n${testText}`;
      codeText = await this.runCodeWithContinuation(`测试工程师与运行时自检发现以下问题（**优先修复"运行时自检失败"一节，那是 headless 实测现象**）：\n${report}\n当前代码：\n\`\`\`html\n${artifact}\n\`\`\`\n请修复全部问题，并输出修复后的完整单文件 HTML（只输出一个 \`\`\`html 代码块）。`);
      artifact = extractHtml(codeText);
    }
    if (isCompleteHtml(artifact)) await this.writeArtifact(artifact);
    return { title, verdict, repairs };
  }
}