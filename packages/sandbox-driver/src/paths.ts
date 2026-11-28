import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 路径穿越防护：所有沙箱文件操作必须落在 workdir 内（rules/backend 安全节）。 */
export function safeJoin(root: string, relPath: string): string {
  const abs = resolve(root, relPath);
  if (abs !== root && !abs.startsWith(root + sep)) {
    throw new Error(`path traversal blocked: ${relPath}`);
  }
  return abs;
}

export const TEMPLATE_DIR = fileURLToPath(new URL('../template/', import.meta.url));