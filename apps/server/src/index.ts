import Redis from 'ioredis';
import { Worker } from 'bullmq';
import { SANDBOX_IDLE_SLEEP_MS } from '@atoms/sandbox-driver';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { Db } from './db.js';
import { queueJobs } from './metrics.js';

async function main(): Promise<void> {
  const cfg = loadConfig();
  const db = new Db(cfg);
  const redis = new Redis(cfg.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: true });
  await redis.connect();
  const { publicApp, opsApp, io, queue, orch, storage, publisher, publishQueue } = buildApp(cfg, db, redis);

  // 进程重启孤儿轮回收：BullMQ job 随旧进程丢失，标记失败避免 chat 永久 working（新库未迁移时跳过）
  const hasRounds = await db.withAdmin(async (c) =>
    (await c.query("SELECT to_regclass('public.rounds') AS r")).rows[0]?.r
  );
  if (hasRounds) {
    await db.withAdmin(async (c) =>
      c.query(`UPDATE rounds SET status='failed', reason='internal_error', finished_at=now() WHERE status IN ('queued','running')`)
    );
    await db.withAdmin(async (c) =>
      c.query(`UPDATE chats SET status='ready', revision=revision+1, updated_at=now() WHERE status='working'`)
    );
  }

  for (let i = 0; i < 5; i++) {
    try { await storage.ensureBuckets(); break; } catch (e) {
      if (i === 4) console.error(JSON.stringify({ msg: 'minio buckets init failed', err: String(e).slice(0, 200) }));
      else await new Promise((r) => setTimeout(r, 3000));
    }
  }

  // 4C8G 档沙箱并发 2（ADR-0007）
  const worker = new Worker(
    'runs',
    async (job) => { await orch.run(Number(job.data.roundId)); },
    { connection: redis, concurrency: 2 }
  );
  worker.on('failed', (job, err) => {
    console.error(JSON.stringify({ msg: 'job failed', roundId: job?.data?.roundId, err: String(err).slice(0, 300) }));
  });

  // 发布构建并发 1（4C8G 档，ADR-0007）
  const publishWorker = new Worker(
    'publishes',
    async (job) => {
      const d = job.data as { chatId: string; ws: number; uid: number; version: string; summary: string };
      await publisher.run(d.chatId, d.ws, d.uid, d.version, d.summary);
    },
    { connection: redis, concurrency: 1 }
  );
  publishWorker.on('failed', (job, err) => {
    console.error(JSON.stringify({ msg: 'publish job failed', data: job?.data, err: String(err).slice(0, 300) }));
  });

  // 队列深度指标（监控时序图数据源）
  const metricsTimer = setInterval(() => {
    void (async () => {
      for (const [name, q] of [['runs', queue], ['publishes', publishQueue]] as const) {
        const counts = await q.getJobCounts('waiting', 'active', 'failed', 'delayed');
        for (const [state, n] of Object.entries(counts)) queueJobs.set({ queue: name, state }, n);
      }
    })().catch(() => undefined);
  }, 15000);

  // 每日免费额度重置（幂等：WHERE reset_at < now()；只追加 ledger）
  const resetTimer = setInterval(() => {
    void db.withAdmin(async (c) => {
      const due = await c.query<{ user_id: number; workspace_id: number; daily_free_quota: number }>(
        `SELECT w.user_id, m.workspace_id, w.daily_free_quota FROM wallets w
         JOIN LATERAL (SELECT workspace_id FROM workspace_members WHERE user_id = w.user_id ORDER BY workspace_id LIMIT 1) m ON true
         WHERE w.reset_at < now()`
      );
      for (const row of due.rows) {
        await c.query(
          `UPDATE wallets SET balance_quota = balance_quota + daily_free_quota, reset_at = reset_at + interval '1 day'
           WHERE user_id=$1 AND reset_at < now()`, [row.user_id]
        );
        await c.query(
          `INSERT INTO ledger_entries(user_id, workspace_id, delta_quota, reason) VALUES ($1,$2,$3,'daily_reset')`,
          [row.user_id, row.workspace_id, row.daily_free_quota]
        );
      }
    }).catch(() => undefined);
  }, 60000);

  // 空闲沙箱休眠（10min，rules/backend 沙箱节）；在途 round 的沙箱不睡——
  // 清扫器只认 last_active_at（预览流量），流水线的 exec 不会刷新它，长修复循环会被误杀
  const sweeper = setInterval(() => {
    void (async () => {
      const idle = await db.withAdmin(async (c) =>
        (await c.query(
          `SELECT chat_id FROM sandboxes WHERE status='running'
           AND last_active_at < now() - ($1 || ' milliseconds')::interval
           AND chat_id NOT IN (SELECT chat_id FROM rounds WHERE status IN ('queued','running'))`,
          [String(SANDBOX_IDLE_SLEEP_MS)]
        )).rows
      );
      for (const row of idle as { chat_id: string }[]) {
        await orch.driver.sleep(row.chat_id).catch(() => undefined);
        await db.withAdmin(async (c) => c.query(`UPDATE sandboxes SET status='sleeping' WHERE chat_id=$1`, [row.chat_id]));
        console.log(JSON.stringify({ msg: 'sandbox slept', chat_id: row.chat_id }));
      }
    })().catch(() => undefined);
  }, 60000);

  await publicApp.listen({ port: cfg.PORT, host: '0.0.0.0' });
  await opsApp.listen({ port: cfg.OPS_PORT, host: '0.0.0.0' });
  publicApp.log.info(`api on :${cfg.PORT}, ops on :${cfg.OPS_PORT}, driver=${cfg.SANDBOX_DRIVER}`);

  const shutdown = async (): Promise<void> => {
    clearInterval(sweeper);
    clearInterval(metricsTimer);
    clearInterval(resetTimer);
    io.close();
    await worker.close();
    await publishWorker.close();
    await queue.close();
    await publishQueue.close();
    await publicApp.close();
    await opsApp.close();
    await redis.quit();
    await db.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void main();