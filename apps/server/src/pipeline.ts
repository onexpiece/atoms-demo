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
  /** code 角色携带产物文件名，前端紧凑卡/编辑器实时上屏据此显示（Q9 React 产物模式） */
  artifact?: string;
}

const ROLES: Record<string, RoleSpec> = {
  pm: {
    role: 'PM', type: 'prd', temperature: 0.4,
    system: '你是资深产品经理，擅长把模糊的想法拆解成清晰、可执行的需求。输出使用简体中文 Markdown，600 字以内。第一行必须是 `# 产品名称`。包含：产品定位、目标用户与使用场景、核心功能清单（可验收，逐条保留用户原话的功能措辞与语义——用户要“筛选”就写“筛选”，不得改写为“排序”等近义功能，不得遗漏或替换用户明确提出的功能）、非目标（明确不做什么）。'
  },
  arch: {
    role: 'Architect', type: 'arch', temperature: 0.3,
    system: '你是前端架构师，为 React 多文件小型工程设计落地方案。输出简体中文 Markdown，500 字以内。技术形态固定为：多文件工程（src/App.jsx 主组件 + 按需 src/components/*.jsx、src/hooks/*.js、src/lib/*.js、src/index.css；React 18 函数组件 + hooks），样式用 Tailwind 类或 index.css，沙箱已预装 react/react-dom/tailwind（禁止其它第三方依赖、禁 CDN/外部字体/图片/接口）。给出：目录结构与组件/状态划分（useState/useRef）、数据流、关键算法（游戏类给 rAF 主循环 + useEffect 挂载/清理、canvas ref、键盘/触控输入、计分/胜负）、性能与兼容注意。'
  },
  design: {
    role: 'Designer', type: 'design', temperature: 0.6,
    system: '你是 UI/UX 设计师，擅长用文字和线框图描述界面。输出简体中文 Markdown，500 字以内。包含：页面结构（用一个 text 代码块画 ASCII 线框图）、各区域交互说明、色板（给 hex 值，文本与背景对比度≥4.5:1）、排版层级（标题/正文字号）、动效与反馈。设计必须有辨识度，禁止千篇一律的灰底白卡。'
  },
  code: {
    role: 'Engineer', type: 'code', temperature: 0.3, thinking: true, artifact: 'src/App.jsx',
    system: '你是资深 React 前端工程师，输出一个**多文件小型工程**，便于后续按文件扩展。每个文件用一个带 path 属性的代码块表示，格式 ```jsx path=src/xxx.jsx（css 用 ```css path=src/index.css），代码块之外不要输出任何文字。硬性契约：1. 必须包含 src/App.jsx 且默认导出 `export default function App()`；2. 按需拆分 src/components/*.jsx、src/hooks/*.js、src/lib/*.js、src/index.css（简单应用可只有 App.jsx+index.css，复杂应用应拆组件）；3. 只可 import react/react-dom 及本工程相对路径文件，禁止其它第三方依赖与任何 CDN/外部资源；4. 样式用 Tailwind 类名或组件内 <style>；若写 src/index.css，首行必须保留 `@import "tailwindcss";`（丢失则全部 Tailwind 类静默失效）；禁止输出 index.html（模板入口自动提供）；严格逐条实现用户原始需求与 PRD 的每项功能，不得用近义功能替代（如把“筛选”做成“排序”）；5. 交互真实可用：事件绑定、状态更新、动画用 requestAnimationFrame（useEffect 挂载并 cleanup cancel）；6. 游戏类必须可玩：canvas ref + rAF 主循环 + 键盘/触控输入 + 计分/胜负 + 开始/结束覆盖层；7. 视觉遵循设计师色板与线框、对比度达标；8. 中文文案；9. 修复轮输出修复后的**全部文件**（同样带 path）。'
  },
  test: {
    role: 'Tester', type: 'test', temperature: 0.2,
    system: '你是严格的测试工程师，负责验收前端代码，只做静态审查，不修改代码。检查：React 组件是否完整可运行（import 合法、hooks 使用正确、括号/JSX 闭合）、逐条对照用户原始需求与 PRD 核对功能覆盖（用户要“筛选”就必须有筛选，做成“排序”等近义替代即核心功能缺失→FAIL）、是否引入禁用依赖、交互是否真实可用。输出第一行必须是 VERDICT: PASS 或 VERDICT: FAIL（只有存在导致无法运行或核心功能缺失的问题时才 FAIL），随后用简体中文 Markdown 给出检查表和问题描述。'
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

export interface ArtifactFile { path: string; code: string }

/** 多文件工程解析（Q12，参考 atoms 目录树）：```lang path=src/... 代码块；无 path 的首块视为 src/App.jsx */
export function extractFiles(text: string): ArtifactFile[] {
  const map = new Map<string, string>();
  const re = /```[a-zA-Z]*[ \t]*(?:path=([^\s`]+))?[ \t]*\r?\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  let unnamed = 0;
  while ((m = re.exec(text))) {
    const code = (m[2] ?? '').trim();
    if (!code) continue;
    let path = m[1]?.trim();
    if (!path) { path = unnamed === 0 ? 'src/App.jsx' : `src/components/Part${unnamed}.jsx`; unnamed++; }
    map.set(path, code);
  }
  return [...map.entries()].map(([path, code]) => ({ path, code }));
}

const balanced = (s: string): boolean => {
  let d = 0;
  for (const ch of s) {
    if (ch === '{' || ch === '(' || ch === '[') d++;
    else if (ch === '}' || ch === ')' || ch === ']') d--;
    if (d < 0) return false;
  }
  return d === 0;
};

/** 截断防线：每个文件括号配平，且 src/App.jsx 必须含 export default；否则走修复路径 */
export function isCompleteFiles(files: ArtifactFile[]): boolean {
  if (!files.length) return false;
  const app = files.find((f) => f.path === 'src/App.jsx');
  if (!app || !/export\s+default/.test(app.code)) return false;
  return files.every((f) => balanced(f.code));
}

export function filesToBlocks(files: ArtifactFile[]): string {
  return files.map((f) => '```' + (f.path.endsWith('.css') ? 'css' : 'jsx') + ' path=' + f.path + '\n' + f.code + '\n```').join('\n');
}

export interface ArtifactWriteDeps {
  driver: SandboxDriver; handle: SandboxHandle; db: Db; io: SocketServer;
  chatId: string; ws: number; uid: number;
}

const TAILWIND_IMPORT = '@import "tailwindcss";';

/** 样式护栏：index.css 必须保留 tailwind 入口（丢失则全部 utilities 静默失效）；index.html 由模板提供，禁止产物覆盖 */
export function guardFiles(files: ArtifactFile[]): ArtifactFile[] {
  return files
    .filter((f) => f.path !== 'index.html')
    .map((f) =>
      f.path === 'src/index.css' && !/@import\s+["']tailwindcss["']/.test(f.code)
        ? { path: f.path, code: `${TAILWIND_IMPORT}\n${f.code}` }
        : f
    );
}

/** 产物落盘共享回路（生成管线与版本恢复复用）：写沙箱 + tool_actions + Editor timeline + 推送 */
export async function writeArtifactFiles(d: ArtifactWriteDeps, raw: ArtifactFile[]): Promise<void> {
  const { driver, handle, db, io, chatId, ws, uid } = d;
  const files = guardFiles(raw);
  await db.withAdmin(async (c) =>
    c.query('UPDATE sandboxes SET last_active_at=now() WHERE chat_id=$1', [chatId])
  );
  // 还原模板入口（旧自包含 index.html 会绕过 main.jsx）+ 逐文件写盘触发 vite HMR
  await driver.exec(handle, ['sh', '-c', 'cp /template/index.html /app/index.html'], { timeoutMs: 15000 });
  for (const f of files) await driver.writeFile(handle, f.path, f.code);
  await db.withWorkspace(ws, uid, async (c) => {
    for (const f of files) {
      const uuid = randomUUID();
      await c.query(
        `INSERT INTO tool_actions(chat_id, workspace_id, message_uuid, uuid, command_name, src_path, file_key, block_type, status, extra)
         VALUES ($1,$2,$3,$4,'editor_write',$5,$5,'Editor','success',$6)`,
        [chatId, ws, uuid, uuid, f.path, JSON.stringify({ bytes: f.code.length })]
      );
    }
  });
  // 多文件整组替换 Editor timeline 属系统操作（app_user 被 REVOKE DELETE），用 admin 连接
  await db.withAdmin(async (c) => {
    await c.query(`DELETE FROM block_timeline WHERE chat_id=$1 AND block_type='Editor'`, [chatId]);
    for (let i = 0; i < files.length; i++) {
      const f = files[i]!;
      await c.query(
        `INSERT INTO block_timeline(chat_id, workspace_id, index, block_type, block_owner, file_key, src_path, is_running, content, content_index, version, created_at)
         VALUES ($1,$2,$3,'Editor','engineer',$4,$4,false,$5,1,'',now())`,
        [chatId, ws, i, f.path, f.code]
      );
    }
  });
  for (let i = 0; i < files.length; i++) {
    const f = files[i]!;
    emitToChat(io, chatId, SocketEvents.TIMELINE_START, {
      chat_id: chatId,
      entry: { index: i, block_type: 'Editor', block_owner: 'engineer', file: f.path, src_path: f.path, is_running: false, content: f.code.slice(0, 20000), content_index: 1, version: '', created_at: new Date().toISOString() }
    });
  }
}

export class DocumentPipeline {
  constructor(private d: PipelineDeps) {}

  private async createRoleMessage(spec: RoleSpec): Promise<number> {
    const { db, io, chatId, ws, uid, roundId, attempt } = this.d;
    const r = await db.withWorkspace(ws, uid, async (c) =>
      c.query<{ id: number }>(
        `INSERT INTO messages(chat_id, workspace_id, round_id, attempt, role, type, content, metadata)
         VALUES ($1,$2,$3,$4,$5,$6,'[]',$7) RETURNING id`,
        [chatId, ws, roundId, attempt, spec.role, spec.type, spec.artifact ? JSON.stringify({ artifact: spec.artifact }) : '{}']
      )
    );
    const id = r.rows[0]!.id;
    const dto: Message = {
      id, round_id: roundId, attempt, role: spec.role, type: spec.type,
      content: [], action_datas: [], metadata: spec.artifact ? { artifact: spec.artifact } : {}, version: null, uuid: null,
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
        '继续输出剩余内容：从上次截断处原样接续（不要重复已输出部分，不要任何解释），直到所有文件闭合（src/App.jsx 含 export default）且全部带 path 代码块完整。',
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

  private async writeArtifact(files: ArtifactFile[]): Promise<void> {
    const { driver, handle, db, io, chatId, ws, uid } = this.d;
    await writeArtifactFiles({ driver, handle, db, io, chatId, ws, uid }, files);
  }

  private async smoke(kind: string): Promise<{ ok: boolean; errors: string[]; state: string }> {
    const { driver, handle } = this.d;
    await this.touchSandbox();
    const r = await driver.exec(handle, ['sh', '-c', `SANDBOX_KIND='${kind}' node /template/smoke.mjs`], { timeoutMs: 90000 });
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
    if (syntax) lines.push('- 组件存在 JS/JSX 编译或引用错误（vite error overlay 会捕获）→ 先修语法与 import：括号/逗号闭合、模板字符串、被截断续写的接缝处、只 import react 或相对路径文件。');
    if (frozen) {
      lines.push(
        '- 游戏主循环未启动：rAF 循环没有在 useEffect 内挂载，或挂载条件（running 状态）初始即为 false 且"开始"按钮未能置 true。',
        '- useEffect 依赖数组缺失/错误导致循环体未执行或被提前 cleanup（cancelAnimationFrame）。',
        '- "开始"按钮 onClick 未更新状态（setState）或按钮在渲染树外/被覆盖层遮挡。',
        '- 键盘监听未在 useEffect 中挂载到 window，或挂载在 canvas 等未聚焦元素上。',
        '- HUD（得分/时间）更新与 canvas 渲染写在互斥条件里，启动条件不满足时全部静默跳过。'
      );
    }
    if (httpErr) lines.push('- 页面/资源 HTTP 错误 → 检查组件完整性（是否截断）与内联资源。');
    return lines.join('\n');
  }

  async execute(prompt: string): Promise<{ title: string | null; verdict: 'PASS' | 'FAIL' | null; repairs: number }> {
    const kind = classifyKind(prompt);
    const req = `用户原始需求（必须逐条实现，功能措辞不得替换，如“筛选”≠“排序”）：\n${prompt}\n`;
    const prd = (await this.runRole('pm', `用户想法：${prompt}\n产品类型参考：${kind}\n请输出 PRD。`)).text;
    const title = prd.match(/^#\s*(.+)$/m)?.[1]?.trim() ?? null;
    if (title) await this.d.setTitle(title.slice(0, 60));
    if (await this.d.isStopped()) return { title, verdict: null, repairs: 0 };

    const arch = (await this.runRole('arch', `产品需求：\n${prd}\n请基于以上 PRD 输出技术方案。`)).text;
    if (await this.d.isStopped()) return { title, verdict: null, repairs: 0 };
    const design = (await this.runRole('design', `产品需求：\n${prd}\n请基于以上 PRD 输出交互原型。`)).text;
    if (await this.d.isStopped()) return { title, verdict: null, repairs: 0 };

    let codeText = await this.runCodeWithContinuation(`${req}产品需求：\n${prd}\n技术方案：\n${arch}\n交互原型：\n${design}\n请实现完整应用（多文件工程，带 path 代码块）。`);
    let artifact = extractFiles(codeText);
    let repairs = 0;
    let verdict: 'PASS' | 'FAIL' | null = null;

    for (let round = 0; round <= 3; round++) {
      // 修复循环内同样受墙钟/输出预算约束（原先只在 pm/arch/design 后检查，长修复会绕过预算）
      if (await this.d.isStopped()) break;
      if (!isCompleteFiles(artifact)) {
        const report = artifact.length
          ? '工程文件未闭合（疑似被输出长度截断：括号不配平，或 src/App.jsx 缺少 export default）。请输出完整闭合的全部文件，必要时精简实现规模。'
          : '未检测到带 path 的代码块。请输出多文件工程（必含 src/App.jsx，默认导出）。';
        if (round === 3) break;
        repairs++;
        codeText = await this.runCodeWithContinuation(`${req}产品需求：\n${prd}\n测试工程师发现以下问题：\n${report}\n请修复并输出修复后的全部文件（每个文件一个带 path 的代码块）。`);
        artifact = extractFiles(codeText);
        continue;
      }
      await this.writeArtifact(artifact);
      const sm = await this.smoke(kind);
      const testText = (await this.runRole('test', `${req}产品需求：\n${prd}\n待测工程（React 多文件）：\n${filesToBlocks(artifact)}\n运行时自检结果：${sm.ok ? 'ok' : 'errors: ' + sm.errors.join('; ')}\n请检查并给出 VERDICT。`)).text;
      verdict = parseVerdict(testText);
      if (verdict === 'PASS' && sm.ok) break;
      if (round === 3) break;
      repairs++;
      const report = `${this.smokeSection(sm)}\n\n## 测试工程师静态审查\n${testText}`;
      codeText = await this.runCodeWithContinuation(`${req}产品需求：\n${prd}\n测试工程师与运行时自检发现以下问题（**优先修复"运行时自检失败"一节，那是 headless 实测现象**）：\n${report}\n当前工程：\n${filesToBlocks(artifact)}\n请修复全部问题，并输出修复后的全部文件（每个文件一个带 path 的代码块）。`);
      artifact = extractFiles(codeText);
    }
    if (isCompleteFiles(artifact)) await this.writeArtifact(artifact);
    return { title, verdict, repairs };
  }
}