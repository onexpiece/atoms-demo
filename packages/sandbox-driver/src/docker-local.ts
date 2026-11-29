import Docker from 'dockerode';
import { extract, pack } from 'tar-stream';
import { Buffer } from 'node:buffer';
import path from 'node:path';
import type { ExecOptions, ExecResult, SandboxDriver, SandboxHandle, SandboxLimits, SandboxStatus } from './index.js';
import { DEFAULT_LIMITS } from './index.js';

const IMAGE = process.env.SANDBOX_IMAGE || 'atoms-sandbox:latest';
const NETWORK = process.env.SANDBOX_NETWORK || 'atoms_sandboxes';
const DEV_PORT = 5173;

function nameOf(chatId: string): string {
  return `atoms-sbx-${chatId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

/** DooD 兄弟容器（docker.sock 挂载）；容器名即沙箱网络内 DNS 名。 */
export class DockerLocalDriver implements SandboxDriver {
  readonly kind = 'docker-local' as const;
  private docker: Docker;

  constructor(private limits: SandboxLimits = DEFAULT_LIMITS) {
    this.docker = new Docker({ socketPath: process.env.DOCKER_SOCKET || '/var/run/docker.sock' });
  }

  private base(chatId: string): string {
    return `/preview/${chatId}/`;
  }

  private handle(chatId: string, containerId: string, status: SandboxHandle['status']): SandboxHandle {
    const base = this.base(chatId);
    return {
      chatId, driver: this.kind, containerId,
      volumePath: `/app`, basePath: base,
      devUrl: `http://${nameOf(chatId)}:${DEV_PORT}${base}`, status
    };
  }

  private async execRaw(containerId: string, argv: string[], timeoutMs: number): Promise<ExecResult> {
    const container = this.docker.getContainer(containerId);
    const exec = await container.exec({ Cmd: argv, AttachStdout: true, AttachStderr: true });
    const stream = await exec.start({ Detach: false, Tty: false });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    const { Writable } = await import('node:stream');
    this.docker.modem.demuxStream(
      stream,
      new Writable({ write(c, _e, cb) { out.push(Buffer.from(c)); cb(); } }),
      new Writable({ write(c, _e, cb) { err.push(Buffer.from(c)); cb(); } })
    );
    let timedOut = false;
    await Promise.race([
      new Promise<void>((res) => stream.on('end', () => res())),
      new Promise<void>((res) => setTimeout(() => { timedOut = true; res(); }, timeoutMs))
    ]);
    const info = await exec.inspect();
    return {
      exitCode: info.ExitCode ?? -1,
      stdout: Buffer.concat(out).toString('utf8'),
      stderr: Buffer.concat(err).toString('utf8'),
      timedOut
    };
  }

  private async startDev(containerId: string, chatId: string): Promise<void> {
    const base = this.base(chatId);
    // 幂等：dev server 已就绪则直接返回（wake/restore 重复调用不再 spawn 多余 vite 进程）
    const up = await this.execRaw(containerId, ['wget', '-qO-', `http://127.0.0.1:${DEV_PORT}${base}`], 5000);
    if (up.exitCode === 0) return;
    await this.execRaw(containerId, ['sh', '-c',
      `cd /app && SANDBOX_BASE='${base}' SANDBOX_PORT=${DEV_PORT} nohup node node_modules/vite/bin/vite.js >/tmp/vite.log 2>&1 &`
    ], 15000);
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      const r = await this.execRaw(containerId, ['wget', '-qO-', `http://127.0.0.1:${DEV_PORT}${base}`], 5000);
      if (r.exitCode === 0) return;
      await new Promise((r2) => setTimeout(r2, 1000));
    }
    throw new Error(`sandbox dev server not ready: ${chatId}`);
  }

  async ensure(chatId: string): Promise<SandboxHandle> {
    const name = nameOf(chatId);
    const volName = name;
    try { await this.docker.getVolume(volName).inspect(); } catch {
      await this.docker.createVolume({ Name: volName });
    }
    let container = this.docker.getContainer(name);
    let info: Docker.ContainerInspectInfo | null = null;
    try { info = await container.inspect(); } catch { /* 容器不存在 */ }
    // 迁移旧入口标签（ADR-0012）：entrypoints 非 webpreview 的旧容器重建；命名卷保留，/app 工作区数据不丢
    if (info && info.Config.Labels?.[`traefik.http.routers.${name}.entrypoints`] !== 'webpreview') {
      await container.remove({ force: true });
      info = null;
    }
    if (!info) {
      const created = await this.docker.createContainer({
        name,
        Image: IMAGE,
        Cmd: ['sleep', 'infinity'],
        WorkingDir: '/app',
        Labels: {
          'traefik.enable': 'true',
          [`traefik.http.routers.${name}.rule`]: `PathPrefix(\`/preview/${chatId}\`)`,
          [`traefik.http.routers.${name}.priority`]: '96',
          [`traefik.http.routers.${name}.entrypoints`]: 'webpreview',
          [`traefik.http.services.${name}.loadbalancer.server.port`]: String(DEV_PORT)
        },
        HostConfig: {
          Binds: [`${volName}:/app`],
          NetworkMode: NETWORK,
          Memory: this.limits.memoryMb * 1024 * 1024,
          NanoCpus: Math.round(this.limits.cpus * 1e9),
          PidsLimit: this.limits.pidsLimit,
          SecurityOpt: ['no-new-privileges']
        }
      });
      info = await created.inspect();
      // Traefik provider 只发现 atoms_edge 网络上的容器
      await this.docker.getNetwork(process.env.SANDBOX_EDGE_NETWORK || 'atoms_edge').connect({ Container: name });
      container = this.docker.getContainer(name);
    }
    if (!info.State.Running) await container.start();
    const init = await this.execRaw(container.id, ['sh', '-c',
      'test -f /app/package.json || (cp -a /template/. /app/ && cd /app && npm_config_registry=https://registry.npmmirror.com npm install --no-audit --no-fund)'
    ], 300000);
    if (init.exitCode !== 0) throw new Error(`sandbox init failed: ${init.stderr.slice(0, 500)}`);
    await this.startDev(container.id, chatId);
    return this.handle(chatId, container.id, 'running');
  }

  async wake(chatId: string): Promise<SandboxHandle> {
    return this.ensure(chatId);
  }

  async sleep(chatId: string): Promise<void> {
    try {
      await this.docker.getContainer(nameOf(chatId)).stop({ t: 5 });
    } catch (e) {
      const err = e as { statusCode?: number };
      if (err.statusCode !== 404 && err.statusCode !== 304) throw e;
    }
  }

  async status(chatId: string): Promise<SandboxStatus> {
    try {
      const info = await this.docker.getContainer(nameOf(chatId)).inspect();
      return info.State.Running ? 'running' : 'sleeping';
    } catch {
      return 'destroyed';
    }
  }

  async exec(handle: SandboxHandle, argv: string[], opts: ExecOptions = {}): Promise<ExecResult> {
    if (!handle.containerId) throw new Error('no container');
    const cwd = opts.cwd ? path.posix.join('/app', opts.cwd) : '/app';
    if (!cwd.startsWith('/app')) throw new Error('path traversal blocked');
    // 注入 SANDBOX_BASE：smoke/vite 相关命令需要与 dev server 一致的 base
    const wrapped = ['sh', '-c', 'cd "$1" && shift && SANDBOX_BASE="$1" && shift && exec "$@"', 'sh', cwd, handle.basePath, ...argv];
    return this.execRaw(handle.containerId, wrapped, opts.timeoutMs ?? 120000);
  }

  async readFile(handle: SandboxHandle, relPath: string): Promise<string> {
    if (!handle.containerId) throw new Error('no container');
    const abs = path.posix.join('/app', relPath);
    if (!abs.startsWith('/app/')) throw new Error('path traversal blocked');
    const tar = await this.docker.getContainer(handle.containerId).getArchive({ path: abs });
    return new Promise<string>((res, rej) => {
      const ex = extract();
      let content = '';
      let found = false;
      ex.on('entry', (_header, stream, next) => {
        found = true;
        stream.on('data', (d) => { content += d; });
        stream.on('end', () => next());
        stream.resume();
      });
      ex.on('finish', () => (found ? res(content) : rej(new Error(`file not found: ${relPath}`))));
      ex.on('error', rej);
      tar.pipe(ex);
    });
  }

  async writeFile(handle: SandboxHandle, relPath: string, content: string): Promise<void> {
    await this.putBuffer(handle, relPath, Buffer.from(content, 'utf8'));
  }

  async writeFileBase64(handle: SandboxHandle, relPath: string, b64: string): Promise<void> {
    await this.putBuffer(handle, relPath, Buffer.from(b64, 'base64'));
  }

  private async putBuffer(handle: SandboxHandle, relPath: string, buf: Buffer): Promise<void> {
    if (!handle.containerId) throw new Error('no container');
    const abs = path.posix.join('/app', relPath);
    if (!abs.startsWith('/app/')) throw new Error('path traversal blocked');
    const dir = path.posix.dirname(abs);
    await this.execRaw(handle.containerId, ['mkdir', '-p', dir], 10000);
    const p = pack();
    p.entry({ name: path.posix.basename(abs), size: buf.length }, buf);
    p.finalize();
    const chunks: Buffer[] = [];
    for await (const c of p) chunks.push(Buffer.from(c as Buffer));
    await this.docker.getContainer(handle.containerId).putArchive(Buffer.concat(chunks), { path: dir });
  }

  async screenshot(handle: SandboxHandle, urlPath: string): Promise<Buffer> {
    if (!handle.containerId) throw new Error('no container');
    const url = `http://127.0.0.1:${DEV_PORT}${urlPath}`;
    const r = await this.execRaw(handle.containerId, ['sh', '-c',
      `node /template/screenshot.mjs '${url}' && base64 -w0 /tmp/cover.png`
    ], 90000);
    if (r.exitCode !== 0) throw new Error(`screenshot failed: ${r.stderr.slice(0, 300)}`);
    return Buffer.from(r.stdout.trim(), 'base64');
  }

  async destroy(chatId: string): Promise<void> {
    const name = nameOf(chatId);
    try { await this.docker.getContainer(name).remove({ force: true }); } catch { /* gone */ }
    try { await this.docker.getVolume(name).remove(); } catch { /* gone */ }
  }
}