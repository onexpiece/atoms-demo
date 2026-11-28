import { spawn, type ChildProcess } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import type { ExecOptions, ExecResult, SandboxDriver, SandboxHandle, SandboxLimits, SandboxStatus } from './index.js';
import { DEFAULT_LIMITS } from './index.js';
import { safeJoin, TEMPLATE_DIR } from './paths.js';

const NPM_REGISTRY = 'https://registry.npmmirror.com';

interface Proc { child: ChildProcess; port: number }

/** 仅限本机开发（rules/backend：启动时显式告警）。生产用 docker-local。 */
export class LocalProcessDriver implements SandboxDriver {
  readonly kind = 'local-process' as const;
  private procs = new Map<string, Proc>();

  constructor(private root: string, private limits: SandboxLimits = DEFAULT_LIMITS) {
    console.warn('[sandbox] local-process driver: 无容器隔离，仅限本机开发环境');
  }

  private dir(chatId: string): string {
    return join(this.root, chatId.replace(/[^a-zA-Z0-9_-]/g, '_'));
  }

  private async freePort(): Promise<number> {
    for (let p = 5200; p < 5400; p++) {
      const ok = await new Promise<boolean>((res) => {
        const s = createServer();
        s.once('error', () => res(false));
        s.listen(p, '127.0.0.1', () => s.close(() => res(true)));
      });
      if (ok) return p;
    }
    throw new Error('no free sandbox port');
  }

  private async startDev(chatId: string, dir: string, port: number): Promise<void> {
    const base = `/preview/${chatId}/`;
    const child = spawn(process.execPath, [join(dir, 'node_modules', 'vite', 'bin', 'vite.js')], {
      cwd: dir,
      env: { ...process.env, SANDBOX_BASE: base, SANDBOX_PORT: String(port) },
      detached: true,
      stdio: 'ignore'
    });
    child.unref();
    this.procs.set(chatId, { child, port });
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}${base}`, { signal: AbortSignal.timeout(2000) });
        if (r.ok) return;
      } catch { /* not up yet */ }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`dev server not ready: ${chatId}`);
  }

  async ensure(chatId: string): Promise<SandboxHandle> {
    const dir = this.dir(chatId);
    await mkdir(dir, { recursive: true });
    if (!existsSync(join(dir, 'package.json'))) {
      await cp(TEMPLATE_DIR, dir, { recursive: true });
    }
    if (!existsSync(join(dir, 'node_modules'))) {
      await this.exec(
        { chatId, driver: this.kind, containerId: null, volumePath: dir, basePath: '', devUrl: '', status: 'creating' },
        ['npm', 'install', '--no-audit', '--no-fund'],
        { env: { npm_config_registry: NPM_REGISTRY }, timeoutMs: 300000 }
      );
    }
    const existing = this.procs.get(chatId);
    const port = existing?.port ?? (await this.freePort());
    if (!existing || existing.child.exitCode !== null) {
      await this.startDev(chatId, dir, port);
    }
    const base = `/preview/${chatId}/`;
    return {
      chatId, driver: this.kind, containerId: null, volumePath: dir,
      basePath: base, devUrl: `http://127.0.0.1:${port}${base}`, status: 'running'
    };
  }

  async wake(chatId: string): Promise<SandboxHandle> {
    return this.ensure(chatId);
  }

  async sleep(chatId: string): Promise<void> {
    const p = this.procs.get(chatId);
    if (p) {
      p.child.kill();
      this.procs.delete(chatId);
    }
  }

  async status(chatId: string): Promise<SandboxStatus> {
    const p = this.procs.get(chatId);
    if (!p || p.child.exitCode !== null) return existsSync(this.dir(chatId)) ? 'sleeping' : 'destroyed';
    return 'running';
  }

  exec(handle: SandboxHandle, argv: string[], opts: ExecOptions = {}): Promise<ExecResult> {
    const cwd = opts.cwd ? safeJoin(handle.volumePath, opts.cwd) : handle.volumePath;
    const [cmd, ...args] = argv;
    if (!cmd) return Promise.resolve({ exitCode: -1, stdout: '', stderr: 'empty argv', timedOut: false });
    return new Promise((res) => {
      const win = process.platform === 'win32';
      const child: ChildProcess = spawn(cmd, args, {
        cwd,
        env: { ...process.env, ...opts.env },
        shell: win && cmd === 'npm'
      });
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; child.kill(); }, opts.timeoutMs ?? 120000);
      child.stdout?.on('data', (d: Buffer) => { stdout += d; });
      child.stderr?.on('data', (d: Buffer) => { stderr += d; });
      child.on('error', (e) => { clearTimeout(timer); res({ exitCode: -1, stdout, stderr: stderr + String(e), timedOut }); });
      child.on('close', (code) => { clearTimeout(timer); res({ exitCode: code ?? -1, stdout, stderr, timedOut }); });
    });
  }

  async readFile(handle: SandboxHandle, relPath: string): Promise<string> {
    return readFile(safeJoin(handle.volumePath, relPath), 'utf8');
  }

  async writeFile(handle: SandboxHandle, relPath: string, content: string): Promise<void> {
    const abs = safeJoin(handle.volumePath, relPath);
    await mkdir(join(abs, '..'), { recursive: true });
    await writeFile(abs, content, 'utf8');
  }

  async writeFileBase64(handle: SandboxHandle, relPath: string, b64: string): Promise<void> {
    const abs = safeJoin(handle.volumePath, relPath);
    await mkdir(join(abs, '..'), { recursive: true });
    await writeFile(abs, Buffer.from(b64, 'base64'));
  }

  async screenshot(): Promise<Buffer> {
    throw new Error('screenshot 未实现（P2 引入 playwright）');
  }

  async destroy(chatId: string): Promise<void> {
    await this.sleep(chatId);
    await rm(this.dir(chatId), { recursive: true, force: true });
  }
}