import type { Server as SocketServer } from 'socket.io';
import {
  PUBLISH_COST_QUOTA,
  SocketEvents,
  type PublishStage,
  type StageStatus
} from '@atoms/protocol';
import type { SandboxDriver } from '@atoms/sandbox-driver';
import type { AppConfig } from './config.js';
import type { Db } from './db.js';
import { ledgerWrites } from './metrics.js';
import { emitToChat } from './socket.js';
import { Storage, mimeOf } from './storage.js';

const MAX_ASSET_FILES = 500;
const MAX_ASSET_BYTES = 5 * 1024 * 1024;

export class Publisher {
  constructor(
    private cfg: AppConfig,
    private db: Db,
    private io: SocketServer,
    private driver: SandboxDriver,
    private storage: Storage
  ) {}

  private async setStage(
    chatId: string, ws: number, uid: number, version: string,
    stage: PublishStage, status: StageStatus, detail: Record<string, unknown>
  ): Promise<void> {
    await this.db.withWorkspace(ws, uid, async (c) =>
      c.query(
        'INSERT INTO version_stages(chat_id, workspace_id, version, stage, status, detail) VALUES ($1,$2,$3,$4,$5,$6)',
        [chatId, ws, version, stage, status, JSON.stringify(detail)]
      )
    );
    emitToChat(this.io, chatId, SocketEvents.VERSION_UPDATE, {
      chat_id: chatId, version, link: null,
      build_status: status === 'failed' ? 'failed' : 'running', stage
    });
  }

  async run(chatId: string, ws: number, uid: number, version: string, summary: string): Promise<void> {
    const log = { chat_id: chatId, version, workspace_id: ws };
    let current: PublishStage = 'db_snapshot';
    try {
      // 1. db_snapshot：事件日志快照元数据（消息/工具/timeline 计数 + revision）
      const snap = await this.db.withWorkspace(ws, uid, async (c) => {
        const m = await c.query<{ n: string }>('SELECT count(*)::text AS n FROM messages WHERE chat_id=$1', [chatId]);
        const t = await c.query<{ n: string }>('SELECT count(*)::text AS n FROM tool_actions WHERE chat_id=$1', [chatId]);
        const b = await c.query<{ n: string }>('SELECT count(*)::text AS n FROM block_timeline WHERE chat_id=$1', [chatId]);
        const ch = await c.query<{ revision: number }>('SELECT revision FROM chats WHERE chat_id=$1', [chatId]);
        return { messages: Number(m.rows[0]!.n), tool_actions: Number(t.rows[0]!.n), timeline: Number(b.rows[0]!.n), revision: Number(ch.rows[0]!.revision) };
      });
      await this.setStage(chatId, ws, uid, version, 'db_snapshot', 'success', snap);

      // 2. build：沙箱内 vite build，base 注入发布前缀（ADR-0007）
      current = 'build';
      await this.setStage(chatId, ws, uid, version, 'build', 'running', {});
      const handle = await this.driver.ensure(chatId);
      const base = `/pub/${chatId}/${version}/`;
      const buildCmd = ['sh', '-c', `cd /app && SANDBOX_BASE='${base}' npm run build`];
      let build = await this.driver.exec(handle, buildCmd, { timeoutMs: 300000 });
      if (build.exitCode !== 0 && /postcss|tailwind\.config/i.test(build.stderr)) {
        // Agent 误建 Tailwind v3 风格配置会破坏 v4 构建；模板不含这些文件，移除后重试一次
        await this.driver.exec(handle, ['sh', '-c', 'rm -f /app/postcss.config.js /app/postcss.config.cjs /app/tailwind.config.js /app/tailwind.config.cjs'], { timeoutMs: 10000 });
        build = await this.driver.exec(handle, buildCmd, { timeoutMs: 300000 });
      }
      if (build.exitCode !== 0 || build.timedOut) {
        throw Object.assign(new Error('build failed'), { detail: { exit: build.exitCode, stderr: build.stderr.slice(-1500) } });
      }
      await this.setStage(chatId, ws, uid, version, 'build', 'success', { base });

      // 3. asset_binding：dist 产物入对象存储不可变前缀
      current = 'asset_binding';
      await this.setStage(chatId, ws, uid, version, 'asset_binding', 'running', {});
      const list = await this.driver.exec(handle, ['sh', '-c', 'cd /app/dist && find . -type f | sed "s|^\\./||"'], { timeoutMs: 30000 });
      const files = list.stdout.split('\n').map((s) => s.trim()).filter(Boolean);
      if (!files.length) throw Object.assign(new Error('dist 为空'), { detail: {} });
      if (files.length > MAX_ASSET_FILES) throw Object.assign(new Error('产物文件数超限'), { detail: { count: files.length } });
      let bytes = 0;
      for (const rel of files) {
        // base64 传输保证二进制产物（图片/字体）不被 utf8 转码破坏；argv 直传避免 shell 注入
        const b64 = await this.driver.exec(handle, ['base64', '-w0', `dist/${rel}`], { timeoutMs: 30000 });
        if (b64.exitCode !== 0) throw Object.assign(new Error(`读取产物失败: ${rel}`), { detail: { stderr: b64.stderr.slice(0, 200) } });
        const buf = Buffer.from(b64.stdout.trim(), 'base64');
        if (buf.length > MAX_ASSET_BYTES) throw Object.assign(new Error(`单文件超限: ${rel}`), { detail: { bytes: buf.length } });
        bytes += buf.length;
        if (bytes > 50 * 1024 * 1024) throw Object.assign(new Error('产物总体积超限'), { detail: { bytes } });
        await this.storage.putPublish(chatId, version, rel, buf);
      }
      // 源码快照：编辑态版本恢复数据源（dist 压缩不可逆，必须另存 src）
      const srcList = await this.driver.exec(handle, ['sh', '-c', 'cd /app && find src -type f 2>/dev/null'], { timeoutMs: 30000 });
      const srcFiles = srcList.stdout.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, MAX_ASSET_FILES);
      for (const rel of srcFiles) {
        const b64 = await this.driver.exec(handle, ['base64', '-w0', rel], { timeoutMs: 30000 });
        if (b64.exitCode === 0) await this.storage.putSource(chatId, version, rel, Buffer.from(b64.stdout.trim(), 'base64'));
      }
      await this.setStage(chatId, ws, uid, version, 'asset_binding', 'success', { files: files.length, bytes, sourceFiles: srcFiles.length });

      // 4. security_scan（简化）：外链脚本与 eval 启发式检查，仅告警不阻断
      current = 'security_scan';
      const warnings: string[] = [];
      for (const rel of files.filter((f) => /\.(html|js|mjs)$/.test(f)).slice(0, 50)) {
        const content = await this.driver.readFile(handle, `dist/${rel}`);
        if (/<script[^>]+src=["']https?:/i.test(content)) warnings.push(`external script: ${rel}`);
        if (/\beval\s*\(/.test(content)) warnings.push(`eval usage: ${rel}`);
      }
      await this.setStage(chatId, ws, uid, version, 'security_scan', 'success', { warnings });

      // 5. version_create_notify：封面（可选截图）+ 版本落库 + 推送
      current = 'version_create_notify';
      let coverKey = '';
      try {
        // 截图走 dev server（base=/preview/{chat}/），发布前缀在 dev server 上不存在
        const png = await this.driver.screenshot(handle, handle.basePath);
        coverKey = await this.storage.putCover(chatId, version, png);
      } catch { /* 截图能力缺失时用占位封面（前端渲染） */ }
      const link = `/pub/${chatId}/${version}/`;
      await this.db.withWorkspace(ws, uid, async (c) =>
        c.query(
          `UPDATE versions SET build_status='success', link=$1, summary=$2, cover_key=$3, consume_credits=$4, metadata=$5
           WHERE chat_id=$6 AND version=$7`,
          [link, summary, coverKey, PUBLISH_COST_QUOTA, JSON.stringify({ snap, warnings }), chatId, version]
        )
      );
      await this.db.withWorkspace(ws, uid, async (c) =>
        c.query('UPDATE chats SET version_count=version_count+1, pinned_version=$1, revision=revision+1, updated_at=now() WHERE chat_id=$2', [version, chatId])
      );
      await this.setStage(chatId, ws, uid, version, 'version_create_notify', 'success', { link, cover: coverKey });
      emitToChat(this.io, chatId, SocketEvents.VERSION_COMPLETE, { chat_id: chatId, version, link, build_status: 'success', stage: null });

      // 6. quota：发布成本扣减（ledger 只追加）
      current = 'quota';
      await this.db.withWorkspace(ws, uid, async (c) => {
        await c.query(
          `INSERT INTO ledger_entries(user_id, workspace_id, chat_id, delta_quota, reason) VALUES ($1,$2,$3,$4,'publish')`,
          [uid, ws, chatId, -PUBLISH_COST_QUOTA]
        );
        ledgerWrites.inc();
        await c.query('UPDATE wallets SET balance_quota = balance_quota - $1 WHERE user_id=$2', [PUBLISH_COST_QUOTA, uid]);
      });
      await this.setStage(chatId, ws, uid, version, 'quota', 'success', { cost: PUBLISH_COST_QUOTA });
      console.log(JSON.stringify({ ...log, msg: 'publish success', files: files.length }));
    } catch (e) {
      const err = e as Error & { detail?: Record<string, unknown> };
      await this.setStage(chatId, ws, uid, version, current, 'failed', { error: err.message.slice(0, 300), ...(err.detail ?? {}) }).catch(() => undefined);
      await this.db.withWorkspace(ws, uid, async (c) =>
        c.query(`UPDATE versions SET build_status='failed' WHERE chat_id=$1 AND version=$2`, [chatId, version])
      ).catch(() => undefined);
      emitToChat(this.io, chatId, SocketEvents.VERSION_UPDATE, { chat_id: chatId, version, link: null, build_status: 'failed', stage: current });
      console.error(JSON.stringify({ ...log, msg: 'publish failed', stage: current, err: err.message.slice(0, 300) }));
    }
  }
}

export { mimeOf };