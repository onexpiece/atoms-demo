export type SandboxStatus = 'creating' | 'running' | 'sleeping' | 'failed' | 'destroyed';

export interface SandboxHandle {
  chatId: string;
  driver: DriverKind;
  containerId: string | null;
  volumePath: string;
  /** 路径前缀形态下的 dev server base，ADR-0007 */
  basePath: string;
  devUrl: string;
  status: SandboxStatus;
}

export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface ExecOptions {
  cwd?: string;
  timeoutMs?: number;
  env?: Record<string, string>;
}

export type DriverKind = 'docker-local' | 'docker-remote' | 'local-process';

export interface SandboxLimits {
  cpus: number;
  memoryMb: number;
  pidsLimit: number;
  buildMemoryMb: number;
}

/** P1 实现 docker-local 与 local-process；docker-remote 为沙箱池化预留（ADR-0006）。 */
export interface SandboxDriver {
  readonly kind: DriverKind;
  ensure(chatId: string): Promise<SandboxHandle>;
  wake(chatId: string): Promise<SandboxHandle>;
  sleep(chatId: string): Promise<void>;
  status(chatId: string): Promise<SandboxStatus>;
  exec(handle: SandboxHandle, argv: string[], opts?: ExecOptions): Promise<ExecResult>;
  readFile(handle: SandboxHandle, relPath: string): Promise<string>;
  writeFile(handle: SandboxHandle, relPath: string, content: string): Promise<void>;
  /** 二进制安全写入（fork/产物复制用） */
  writeFileBase64(handle: SandboxHandle, relPath: string, b64: string): Promise<void>;
  screenshot(handle: SandboxHandle, urlPath: string): Promise<Buffer>;
  destroy(chatId: string): Promise<void>;
}

export const DEFAULT_LIMITS: SandboxLimits = {
  cpus: 1.0,
  memoryMb: 1536,
  pidsLimit: 256,
  buildMemoryMb: 2560
};

export const SANDBOX_IDLE_SLEEP_MS = 10 * 60 * 1000;

export { LocalProcessDriver } from './local-process.js';
export { DockerLocalDriver } from './docker-local.js';
export { safeJoin, TEMPLATE_DIR } from './paths.js';

import { LocalProcessDriver } from './local-process.js';
import { DockerLocalDriver } from './docker-local.js';

export function createDriver(kind: DriverKind, workdir: string, limits: SandboxLimits = DEFAULT_LIMITS): SandboxDriver {
  if (kind === 'local-process') return new LocalProcessDriver(workdir, limits);
  if (kind === 'docker-local') return new DockerLocalDriver(limits);
  throw new Error(`driver ${kind} 未实现（docker-remote 为池化预留）`);
}