import Fastify from 'fastify';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { ZodError } from 'zod';
import { ApiError, ErrCode, fail } from '@atoms/protocol';
import type { AppConfig } from './config.js';
import { registerContext } from './context.js';
import type { Db } from './db.js';
import { httpDuration, registry } from './metrics.js';
import { RateLimiter } from './ratelimit.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerChatRoutes, registerPreviewProxy } from './routes/chats.js';
import { registerCollabRoutes } from './routes/collab.js';
import { registerPublishRoutes, registerPubProxy } from './routes/publish.js';
import { Orchestrator } from './orchestrator.js';
import { Publisher } from './publisher.js';
import { Storage } from './storage.js';
import { attachSocket } from './socket.js';

export function buildApp(cfg: AppConfig, db: Db, redis: Redis) {
  const publicApp = Fastify({ logger: cfg.NODE_ENV !== 'test' });
  const queue = new Queue('runs', { connection: redis });
  const io = attachSocket(publicApp, cfg, db);
  const limiter = new RateLimiter(redis, cfg.RATE_USER_PER_MIN, cfg.RATE_WORKSPACE_PER_MIN);
  const orch = new Orchestrator(cfg, db, redis, io);
  const storage = new Storage(cfg);
  const publisher = new Publisher(cfg, db, io, orch.driver, storage);
  const publishQueue = new Queue('publishes', { connection: redis });

  registerContext(publicApp, cfg, db, limiter);

  // 空 body + Content-Type: application/json 是常见客户端行为（如 stop），容忍为空对象
  publicApp.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body: string, done) => {
    if (!body) return done(null, {});
    try {
      done(null, JSON.parse(body));
    } catch (e) {
      (e as { statusCode?: number }).statusCode = 400;
      done(e as Error, undefined);
    }
  });

  publicApp.decorateRequest('startTime', 0);
  publicApp.addHook('onRequest', async (request) => {
    request.startTime = Date.now();
  });
  publicApp.addHook('onResponse', async (request, reply) => {
    httpDuration.observe(
      { route: request.routeOptions.url ?? 'unknown', method: request.method, status: String(reply.statusCode) },
      (Date.now() - request.startTime) / 1000
    );
  });

  publicApp.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiError) {
      return reply.status(error.httpStatus).send(fail(error.code, error.message, error.data));
    }
    if (error instanceof ZodError) {
      return reply.status(400).send(fail(ErrCode.BAD_REQUEST, error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')));
    }
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (statusCode === 400) {
      return reply.status(400).send(fail(ErrCode.BAD_REQUEST, '请求体解析失败'));
    }
    request.log.error({ err: error }, 'unhandled error');
    return reply.status(500).send(fail(ErrCode.INTERNAL, '内部错误'));
  });

  registerPubProxy(publicApp, db, storage);
  registerPreviewProxy(publicApp, db, orch);

  publicApp.register(
    async (scope) => {
      registerAuthRoutes(scope, cfg, db);
      registerAdminRoutes(scope, cfg, db, redis, queue, io);
      registerChatRoutes(scope, db, queue, io, orch);
      registerPublishRoutes(scope, db, publishQueue, io, storage, orch.driver);
      registerCollabRoutes(scope, db, orch);
    },
    { prefix: '/api/v1' }
  );

  const opsApp = Fastify({ logger: false });
  opsApp.get('/healthz', async () => ({ ok: true }));
  opsApp.get('/readyz', async (_request, reply) => {
    const pgOk = await db.withAdmin(async (c) => (await c.query('SELECT 1')).rowCount === 1).catch(() => false);
    // ioredis maxRetriesPerRequest=null（BullMQ 要求）会无限重试，探针必须限时失败
    const redisOk = await Promise.race([
      redis.ping().then((p) => p === 'PONG').catch(() => false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2000))
    ]);
    if (!pgOk || !redisOk) return reply.status(503).send({ ok: false, pg: pgOk, redis: redisOk });
    return { ok: true, pg: pgOk, redis: redisOk };
  });
  opsApp.get('/metrics', async (_request, reply) => {
    return reply.type(registry.contentType).send(await registry.metrics());
  });

  return { publicApp, opsApp, io, queue, orch, storage, publisher, publishQueue };
}