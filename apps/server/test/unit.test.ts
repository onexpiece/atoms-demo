import { describe, expect, it } from 'vitest';
import { ApiError, ErrCode } from '@atoms/protocol';
import { signToken, verifyToken, hashPassword, verifyPassword } from '../src/auth.js';
import { loadConfig, monitorTargets } from '../src/config.js';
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