import { describe, expect, it } from 'vitest';
import { ApiError, ErrCode } from '@atoms/protocol';
import { signToken, verifyToken, hashPassword, verifyPassword } from '../src/auth.js';
import { loadConfig, monitorTargets } from '../src/config.js';
import { guardFiles } from '../src/pipeline.js';
import { hasPerm, requirePerm } from '../src/rbac.js';

const cfg = loadConfig({});

describe('token', () => {
  it('签发/校验往返', () => {
    const t = signToken(cfg, { sub: 42, platform_role: 'user' });
    expect(verifyToken(cfg, t).sub).toBe(42);
  });
  it('篡改即 4401', () => {
    const t = signToken(cfg, { sub: 42, platform_role: 'user' });
    expect(() => verifyToken(cfg, `${t}x`)).toThrowError(ApiError);
    try {
      verifyToken(cfg, 'garbage');
    } catch (e) {
      expect((e as ApiError).code).toBe(ErrCode.UNAUTHORIZED);
    }
  });
});

describe('password', () => {
  it('hash 与校验', async () => {
    const h = await hashPassword('correct-horse-1');
    expect(await verifyPassword('correct-horse-1', h)).toBe(true);
    expect(await verifyPassword('wrong', h)).toBe(false);
  });
});

describe('rbac 矩阵', () => {
  it('viewer 只读', () => {
    expect(hasPerm('viewer', 'chat:read')).toBe(true);
    expect(hasPerm('viewer', 'chat:write')).toBe(false);
    expect(() => requirePerm('viewer', 'chat:write')).toThrowError(ApiError);
  });
  it('editor 不可管理部署', () => {
    expect(hasPerm('editor', 'chat:write')).toBe(true);
    expect(hasPerm('editor', 'deployment:manage')).toBe(false);
  });
  it('owner 全权限', () => {
    expect(hasPerm('owner', 'deployment:manage')).toBe(true);
    expect(hasPerm('owner', 'chat:delete')).toBe(true);
  });
});

describe('config', () => {
  it('默认值可解析且监控目标齐全', () => {
    expect(cfg.PORT).toBe(8080);
    expect(monitorTargets(cfg).map((t) => t.name)).toContain('postgres');
  });
});

describe('样式护栏 guardFiles', () => {
  it('index.css 丢失 tailwind 入口时自动前置（否则 utilities 全失效）', () => {
    const out = guardFiles([{ path: 'src/index.css', code: 'body { margin: 0; }' }]);
    expect(out[0]!.code.startsWith('@import "tailwindcss";')).toBe(true);
    expect(out[0]!.code).toContain('body { margin: 0; }');
  });
  it('已含 tailwind 入口则不重复添加', () => {
    const code = '@import "tailwindcss";\n.x { color: red; }';
    expect(guardFiles([{ path: 'src/index.css', code }])[0]!.code).toBe(code);
  });
  it('过滤 index.html（模板入口禁止产物覆盖）', () => {
    const out = guardFiles([
      { path: 'index.html', code: '<html></html>' },
      { path: 'src/App.jsx', code: 'export default function App(){}' }
    ]);
    expect(out.map((f) => f.path)).toEqual(['src/App.jsx']);
  });
});