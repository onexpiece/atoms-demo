import { Queue } from 'bullmq';
import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import {
  ApiError,
  ErrCode,
  adminUserSchema,
  auditEntrySchema,
  modelConfigSchema,
  monitoringOverviewSchema,
  ok,
  pageQuerySchema,
  patchUserSchema,
  upsertModelSchema,
  type MonitoringOverview,
  type ServiceStatus
} from '@atoms/protocol';
import type { Server as SocketServer } from 'socket.io';
import { recordAudit } from '../audit.js';
import { monitorTargets, type AppConfig } from '../config.js';
import type { Db } from '../db.js';

async function probe(url: string): Promise<boolean> {
  if (!url) return false;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch {
    return false;
  }
}

export function registerAdminRoutes(
  app: FastifyInstance,
  cfg: AppConfig,
  db: Db,
  redis: Redis,
  queue: Queue,
  io: SocketServer
): void {
  const admin = { config: { admin: true } };

  app.get('/admin/users', admin, async (request) => {
    const { cur_page, page_num } = pageQuerySchema.parse(request.query);
    const keyword = String((request.query as Record<string, unknown>).keyword ?? '');
    return db.withAdmin(async (c) => {
      const like = `%${keyword}%`;
      const total = await c.query<{ n: string }>(
        'SELECT count(*)::text AS n FROM users WHERE username ILIKE $1 OR email ILIKE $1',
        [like]
      );
      const rows = await c.query(
        `SELECT u.id, u.username, u.email, u.platform_role, u.status, w.plan, u.created_at
         FROM users u LEFT JOIN wallets wal ON wal.user_id = u.id
         LEFT JOIN LATERAL (SELECT plan FROM workspaces WHERE owner_id = u.id AND is_default LIMIT 1) w ON true
         WHERE u.username ILIKE $1 OR u.email ILIKE $1
         ORDER BY u.id DESC LIMIT $2 OFFSET $3`,
        [like, page_num, (cur_page - 1) * page_num]
      );
      const n = Number(total.rows[0]?.n ?? 0);
      return ok({
        total: n,
        data_list: rows.rows.map((r) => adminUserSchema.parse({ ...r, created_at: (r.created_at as Date).toISOString() })),
        has_more: cur_page * page_num < n
      });
    });
  });

  app.patch('/admin/users/:id', admin, async (request) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) throw new ApiError(ErrCode.BAD_REQUEST, '无效的用户 ID');
    const patch = patchUserSchema.parse(request.body);
    const before = await db.withAdmin(async (c) => (await c.query('SELECT * FROM users WHERE id=$1', [id])).rows[0]);
    if (!before) throw new ApiError(ErrCode.BAD_REQUEST, '用户不存在');
    await db.withAdmin(async (c) => {
      if (patch.status) await c.query('UPDATE users SET status=$1, updated_at=now() WHERE id=$2', [patch.status, id]);
      if (patch.plan) await c.query('UPDATE workspaces SET plan=$1 WHERE owner_id=$2 AND is_default', [patch.plan, id]);
      if (patch.daily_free_quota !== undefined) {
        await c.query('UPDATE wallets SET daily_free_quota=$1 WHERE user_id=$2', [patch.daily_free_quota, id]);
      }
    });
    const after = await db.withAdmin(async (c) => (await c.query('SELECT * FROM users WHERE id=$1', [id])).rows[0]);
    await recordAudit(db, {
      adminId: request.ctx.userId,
      action: 'user.patch',
      targetType: 'user',
      targetId: String(id),
      before,
      after,
      ip: request.ip
    });
    return ok({ id });
  });

  app.get('/admin/models', admin, async () => {
    const rows = await db.withAdmin(async (c) => (await c.query('SELECT * FROM model_configs ORDER BY id')).rows);
    return ok({ data_list: rows.map((r) => modelConfigSchema.parse({ ...r, updated_at: (r.updated_at as Date).toISOString() })) });
  });

  app.post('/admin/models', admin, async (request) => {
    const input = upsertModelSchema.parse(request.body);
    const row = await db.withAdmin(async (c) => {
      const r = await c.query(
        `INSERT INTO model_configs(alias, provider, base_url, upstream_model, enabled, credit_price_quota, weight, version, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,1,$8) RETURNING *`,
        [input.alias, input.provider, input.base_url, input.upstream_model, input.enabled, input.credit_price_quota, input.weight, request.ctx.userId]
      );
      return r.rows[0];
    });
    await redis.publish('config:change', JSON.stringify({ kind: 'models', version: Date.now() }));
    await recordAudit(db, { adminId: request.ctx.userId, action: 'model.create', targetType: 'model', targetId: String(row.id), before: null, after: row, ip: request.ip });
    return ok(modelConfigSchema.parse({ ...row, updated_at: (row.updated_at as Date).toISOString() }));
  });

  app.patch('/admin/models/:id', admin, async (request) => {
    const id = Number((request.params as { id: string }).id);
    const input = upsertModelSchema.partial().parse(request.body);
    const before = await db.withAdmin(async (c) => (await c.query('SELECT * FROM model_configs WHERE id=$1', [id])).rows[0]);
    if (!before) throw new ApiError(ErrCode.BAD_REQUEST, '模型不存在');
    const row = await db.withAdmin(async (c) => {
      const r = await c.query(
        `UPDATE model_configs SET
           alias = COALESCE($1, alias), provider = COALESCE($2, provider), base_url = COALESCE($3, base_url),
           upstream_model = COALESCE($4, upstream_model), enabled = COALESCE($5, enabled),
           credit_price_quota = COALESCE($6, credit_price_quota), weight = COALESCE($7, weight),
           version = version + 1, updated_by = $8, updated_at = now()
         WHERE id = $9 RETURNING *`,
        [input.alias ?? null, input.provider ?? null, input.base_url ?? null, input.upstream_model ?? null, input.enabled ?? null, input.credit_price_quota ?? null, input.weight ?? null, request.ctx.userId, id]
      );
      return r.rows[0];
    });
    await redis.publish('config:change', JSON.stringify({ kind: 'models', version: Date.now() }));
    await recordAudit(db, { adminId: request.ctx.userId, action: 'model.patch', targetType: 'model', targetId: String(id), before, after: row, ip: request.ip });
    return ok(modelConfigSchema.parse({ ...row, updated_at: (row.updated_at as Date).toISOString() }));
  });

  app.get('/admin/audit', admin, async (request) => {
    const { cur_page, page_num } = pageQuerySchema.parse(request.query);
    return db.withAdmin(async (c) => {
      const total = await c.query<{ n: string }>('SELECT count(*)::text AS n FROM admin_audit');
      const rows = await c.query('SELECT * FROM admin_audit ORDER BY id DESC LIMIT $1 OFFSET $2', [page_num, (cur_page - 1) * page_num]);
      const n = Number(total.rows[0]?.n ?? 0);
      return ok({
        total: n,
        data_list: rows.rows.map((r) => auditEntrySchema.parse({ ...r, created_at: (r.created_at as Date).toISOString() })),
        has_more: cur_page * page_num < n
      });
    });
  });

  app.get('/admin/monitoring/overview', admin, async () => {
    const targets = monitorTargets(cfg);
    const services: ServiceStatus[] = [];
    for (const t of targets) {
      let up: boolean;
      if (t.name === 'postgres') up = await db.withAdmin(async (c) => (await c.query('SELECT 1')).rowCount === 1).catch(() => false);
      else if (t.name === 'redis') up = await redis.ping().then((p) => p === 'PONG').catch(() => false);
      else up = await probe(t.readyUrl);
      services.push({
        name: t.name,
        kind: t.kind,
        up,
        uptime_sec: t.name === 'server' ? Math.round(process.uptime()) : null,
        version: process.env.IMAGE_TAG ?? 'dev',
        cpu_pct: null,
        mem_mb: t.name === 'server' ? Math.round(process.memoryUsage().rss / 1048576) : null,
        restarts: null,
        detail: {}
      });
    }
    const counts = await queue.getJobCounts('waiting', 'active', 'delayed', 'failed');
    const sand = await db.withAdmin(async (c) => {
      const r = await c.query<{ status: string; n: string }>('SELECT status, count(*)::text AS n FROM sandboxes GROUP BY status');
      const m: Record<string, number> = {};
      for (const row of r.rows) m[row.status] = Number(row.n);
      return m;
    });
    const rounds = await db.withAdmin(async (c) => {
      const r = await c.query<{ n: string }>("SELECT count(*)::text AS n FROM chats WHERE status = 'working'");
      return Number(r.rows[0]?.n ?? 0);
    });
    const overview: MonitoringOverview = monitoringOverviewSchema.parse({
      services,
      queue: { waiting: counts.waiting ?? 0, active: counts.active ?? 0, delayed: counts.delayed ?? 0, failed: counts.failed ?? 0 },
      sandboxes: { running: sand.running ?? 0, sleeping: sand.sleeping ?? 0, creating: sand.creating ?? 0 },
      rounds_active: rounds,
      socket_connections: io.engine.clientsCount,
      ts: Date.now() / 1000
    });
    return ok(overview);
  });

  // PromQL 白名单代理（rules：禁任意 PromQL，Prometheus 不对外）
  const SERIES_QUERIES: Record<string, string> = {
    api_p95: 'histogram_quantile(0.95, sum(rate(atoms_http_request_duration_seconds_bucket[5m])) by (le))',
    error_rate: 'sum(rate(atoms_http_request_duration_seconds_count{status=~"5.."}[5m])) / clamp_min(sum(rate(atoms_http_request_duration_seconds_count[5m])), 0.001)',
    socket_connections: 'atoms_socket_connections',
    rounds_active: 'atoms_rounds_active',
    queue_waiting: 'sum(atoms_queue_jobs{state="waiting"})',
    ledger_writes_rate: 'sum(rate(atoms_ledger_writes_total[5m]))'
  };

  app.get('/admin/monitoring/series', admin, async (request) => {
    const { key, minutes } = request.query as { key?: string; minutes?: string };
    const promql = key ? SERIES_QUERIES[key] : undefined;
    if (!promql) throw new ApiError(ErrCode.BAD_REQUEST, '未知 series key');
    const mins = Math.min(Math.max(Number(minutes) || 30, 5), 180);
    const end = Math.floor(Date.now() / 1000);
    const start = end - mins * 60;
    const url = `${cfg.PROMETHEUS_URL}/api/v1/query_range?query=${encodeURIComponent(promql)}&start=${start}&end=${end}&step=30`;
    const r = await fetch(url, { signal: AbortSignal.timeout(5000) }).catch(() => null);
    if (!r || !r.ok) return ok({ key, points: [] });
    const j = await r.json() as { data?: { result?: { values: [number, string][] }[] } };
    const values = j.data?.result?.[0]?.values ?? [];
    return ok({ key, points: values.map(([t, v]) => ({ t, v: Number(v) })) });
  });

  app.get('/admin/monitoring/sandboxes', admin, async () => {
    const rows = await db.withAdmin(async (c) =>
      (await c.query('SELECT chat_id, workspace_id, driver, status, container_id, dev_url, last_active_at FROM sandboxes ORDER BY last_active_at DESC LIMIT 200')).rows
    );
    return ok({
      data_list: (rows as Record<string, unknown>[]).map((r) => ({
        chat_id: r.chat_id,
        workspace_id: Number(r.workspace_id),
        driver: r.driver,
        status: r.status,
        container_id: r.container_id ? String(r.container_id).slice(0, 12) : null,
        dev_url: r.dev_url,
        last_active_at: new Date(r.last_active_at as string).toISOString()
      })),
      limits: { cpus: 1.0, memory_mb: 1536, pids: 256, idle_sleep_min: 10 }
    });
  });
}