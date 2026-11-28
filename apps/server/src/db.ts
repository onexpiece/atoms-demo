import pg from 'pg';
import type { AppConfig } from './config.js';

// pg 默认把 int8(BIGSERIAL) 返回为字符串；ID 均在安全整数范围内，统一转 number 以通过 zod 契约
pg.types.setTypeParser(20, (v) => Number.parseInt(v, 10));

export type DbClient = pg.PoolClient;

export class Db {
  readonly app: pg.Pool;
  readonly admin: pg.Pool;

  constructor(cfg: AppConfig) {
    this.app = new pg.Pool({ connectionString: cfg.DATABASE_URL, max: 10, connectionTimeoutMillis: 3000 });
    this.admin = new pg.Pool({ connectionString: cfg.DATABASE_ADMIN_URL, max: 5, connectionTimeoutMillis: 3000 });
  }

  /** 业务事务：RLS 上下文注入（ADR-0006 三层锁之数据库层）。 */
  async withWorkspace<T>(workspaceId: number, userId: number, fn: (c: DbClient) => Promise<T>): Promise<T> {
    const client = await this.app.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL app.current_workspace = '${workspaceId}'`);
      await client.query(`SET LOCAL app."current_user" = '${userId}'`);
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }

  /** 平台级（auth/admin）：BYPASSRLS 角色，仅允许 auth 与 admin 命名空间使用。 */
  async withAdmin<T>(fn: (c: DbClient) => Promise<T>): Promise<T> {
    const client = await this.admin.connect();
    try {
      await client.query('BEGIN');
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.app.end();
    await this.admin.end();
  }
}