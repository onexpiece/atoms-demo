import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { Server as SocketServer } from 'socket.io';
import {
  ROUND_MAX_OUTPUT_TOKENS,
  ROUND_MAX_WALL_CLOCK_MS,
  SocketEvents,
  type Message,
  type RunSummary
} from '@atoms/protocol';
import { createDriver, type SandboxDriver } from '@atoms/sandbox-driver';
import type { AppConfig } from './config.js';
import type { Db } from './db.js';
import { ledgerWrites, roundsActive } from './metrics.js';
import { ModelRouter } from './llm.js';
import { DocumentPipeline } from './pipeline.js';
import { emitToChat } from './socket.js';

interface RoundRow {
  round_id: number;
  chat_id: string;
  workspace_id: number;
  user_id: number;
  attempt: number;
  status: string;
  prompt: string;
}

const PROMPT_TOKEN_QUOTA = 5;
const COMPLETION_TOKEN_QUOTA = 10;

export class Orchestrator {
  readonly driver: SandboxDriver;
  private router: ModelRouter;
  private aborts = new Map<number, AbortController>();

  constructor(private cfg: AppConfig, private db: Db, private redis: Redis, private io: SocketServer) {
    this.driver = createDriver(cfg.SANDBOX_DRIVER, cfg.SANDBOX_WORKDIR);
    this.router = new ModelRouter(cfg, db, redis);
  }

  async requestStop(roundId: number): Promise<void> {
    await this.redis.set(`run:stop:${roundId}`, '1', 'EX', 3600);
    this.aborts.get(roundId)?.abort();
  }

  private async isStopped(roundId: number): Promise<boolean> {
    return (await this.redis.get(`run:stop:${roundId}`)) === '1';
  }

  private async setRound(roundId: number, status: string, reason: string | null): Promise<void> {
    await this.db.withAdmin(async (c) => {
      await c.query(
        `UPDATE rounds SET status=$1, reason=$2,
         started_at = CASE WHEN $1='running' THEN now() ELSE started_at END,
         finished_at = CASE WHEN $1 IN ('completed','stopped','failed') THEN now() ELSE finished_at END
         WHERE round_id=$3`,
        [status, reason, roundId]
      );
    });
  }

  private async pushChatUpdate(chatId: string, ws: number, uid: number, status: string): Promise<void> {
    const r = await this.db.withWorkspace(ws, uid, async (c) =>
      c.query<{ revision: number }>(
        'UPDATE chats SET status=$1, revision=revision+1, updated_at=now() WHERE chat_id=$2 RETURNING revision',
        [status, chatId]
      )
    );
    const revision = r.rows[0]!.revision;
    const active = await this.activeRound(chatId);
    emitToChat(this.io, chatId, SocketEvents.CHAT_UPDATE, { chat_id: chatId, revision, status, active_round: active });
  }

  async activeRound(chatId: string): Promise<RunSummary | null> {
    const r = await this.db.withAdmin(async (c) =>
      c.query(
        `SELECT round_id, attempt, status, reason, started_at, finished_at FROM rounds
         WHERE chat_id=$1 AND status IN ('queued','running') ORDER BY round_id DESC LIMIT 1`,
        [chatId]
      )
    );
    const row = r.rows[0] as Record<string, unknown> | undefined;
    return row ? toRunSummary(row) : null;
  }

  async run(roundId: number): Promise<void> {
    const round = await this.db.withAdmin(async (c) =>
      (await c.query<RoundRow>('SELECT * FROM rounds WHERE round_id=$1', [roundId])).rows[0]
    );
    if (!round || round.status !== 'queued') return;
    const { chat_id: chatId, workspace_id: ws, user_id: uid } = round;
    const log = { chat_id: chatId, round_id: roundId, user_id: uid, workspace_id: ws };
    const started = Date.now();
    let promptTokens = 0;
    let completionTokens = 0;
    let budgetExceeded = false;

    try {
      await this.setRound(roundId, 'running', null);
      roundsActive.inc();
      await this.pushChatUpdate(chatId, ws, uid, 'working');

      const handle = await this.driver.ensure(chatId);
      await this.db.withAdmin(async (c) =>
        c.query(
          `INSERT INTO sandboxes(chat_id, workspace_id, driver, container_id, volume_path, base_path, dev_url, status, last_active_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'running',now())
           ON CONFLICT (chat_id) DO UPDATE SET status='running', container_id=$4, dev_url=$7, last_active_at=now()`,
          [chatId, ws, handle.driver, handle.containerId, handle.volumePath, handle.basePath, handle.devUrl]
        )
      );

      const pipeline = new DocumentPipeline({
        cfg: this.cfg, db: this.db, io: this.io, driver: this.driver, handle, router: this.router,
        chatId, ws, uid, roundId, attempt: round.attempt,
        isStopped: async () => {
          if (await this.isStopped(roundId)) return true;
          if (Date.now() - started > ROUND_MAX_WALL_CLOCK_MS || completionTokens >= ROUND_MAX_OUTPUT_TOKENS) {
            budgetExceeded = true;
            return true;
          }
          return false;
        },
        onTokens: (p, c) => { promptTokens += p; completionTokens += c; },
        setTitle: async (title) => {
          await this.db.withWorkspace(ws, uid, async (c) =>
            c.query('UPDATE chats SET title=$1, updated_at=now() WHERE chat_id=$2', [title, chatId])
          );
        }
      });
      const result = await pipeline.execute(round.prompt);

      const stopped = await this.isStopped(roundId);
      const finalReason = stopped ? 'user_stop' : budgetExceeded ? 'budget_exceeded' : null;
      const status = finalReason ? 'stopped' : 'completed';
      const cost = promptTokens * PROMPT_TOKEN_QUOTA + completionTokens * COMPLETION_TOKEN_QUOTA;
      const exhausted = await this.db.withWorkspace(ws, uid, async (c) => {
        if (cost > 0) {
          await c.query(
            `INSERT INTO ledger_entries(user_id, workspace_id, chat_id, round_id, delta_quota, reason)
             VALUES ($1,$2,$3,$4,$5,'llm_usage')`,
            [uid, ws, chatId, roundId, -cost]
          );
          ledgerWrites.inc();
          const w = await c.query<{ balance_quota: number }>(
            'UPDATE wallets SET balance_quota = balance_quota - $1 WHERE user_id=$2 RETURNING balance_quota',
            [cost, uid]
          );
          return w.rows[0]!.balance_quota <= 0;
        }
        return false;
      });
      await this.setRound(roundId, status, finalReason);
      await this.pushChatUpdate(chatId, ws, uid, 'ready');
      if (finalReason === 'budget_exceeded') {
        await this.pushSystemCard(chatId, ws, uid, roundId, round.attempt,
          `本轮因输出预算或时长上限提前停止（消耗 ${Math.max(1, Math.round(cost / 100000))} credits）。最新产物已保存至编辑器与预览，但未完成最终验证——可继续发消息让工程师接着修。`);
      }
      if (exhausted) emitToChat(this.io, chatId, SocketEvents.QUOTA_DAILY_EXHAUSTED, { user_id: uid });
      console.log(JSON.stringify({ ...log, msg: 'round finished', status, reason: finalReason, verdict: result.verdict, repairs: result.repairs, cost }));
    } catch (e) {
      const reason = (e as Error).name === 'AbortError' && (await this.isStopped(roundId)) ? 'user_stop'
        : /^llm\b/.test(String((e as Error).message)) ? 'llm_error'
        : 'internal_error';
      await this.setRound(roundId, reason === 'user_stop' ? 'stopped' : 'failed', reason);
      if (reason !== 'user_stop') {
        const friendly = reason === 'llm_error' ? '本轮模型调用失败' : '本轮内部错误';
        await this.pushSystemCard(chatId, ws, uid, roundId, round.attempt,
          `${friendly}（${String((e as Error).message).slice(0, 140)}）。已生成的代码保留在编辑器中，可重试。`).catch(() => undefined);
      }
      await this.pushChatUpdate(chatId, ws, uid, 'ready').catch(() => undefined);
      console.error(JSON.stringify({ ...log, msg: 'round failed', reason, err: String((e as Error).message).slice(0, 300) }));
    } finally {
      roundsActive.dec();
      this.aborts.delete(roundId);
    }
  }

  /** round 失败/截停的系统提示卡：落库并推送（否则前端只见"已就绪"，用户无从知晓失败） */
  private async pushSystemCard(chatId: string, ws: number, uid: number, roundId: number, attempt: number, text: string): Promise<void> {
    const uuid = randomUUID();
    const content = JSON.stringify([{ insert: text }]);
    const r = await this.db.withWorkspace(ws, uid, async (c) =>
      c.query<{ id: number; created_at: Date }>(
        `INSERT INTO messages(chat_id, workspace_id, round_id, attempt, role, type, content, metadata, uuid)
         VALUES ($1,$2,$3,$4,'System','error',$5,'{}',$6) RETURNING id, created_at`,
        [chatId, ws, roundId, attempt, content, uuid]
      )
    );
    const row = r.rows[0]!;
    const dto: Message = {
      id: row.id, round_id: roundId, attempt, role: 'System', type: 'error',
      content: [{ insert: text }], action_datas: [], metadata: {}, version: null,
      uuid, created_at: row.created_at.toISOString()
    };
    emitToChat(this.io, chatId, SocketEvents.MSG_CREATE, { chat_id: chatId, message: dto });
  }
}

export function toRunSummary(row: Record<string, unknown>): RunSummary {
  return {
    round_id: Number(row.round_id),
    attempt: Number(row.attempt),
    status: row.status as RunSummary['status'],
    reason: (row.reason ?? null) as RunSummary['reason'],
    started_at: row.started_at ? new Date(row.started_at as string).toISOString() : null,
    finished_at: row.finished_at ? new Date(row.finished_at as string).toISOString() : null
  };
}