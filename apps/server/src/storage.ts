import * as Minio from 'minio';
import type { Readable } from 'node:stream';
import type { AppConfig } from './config.js';

const MIME: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  ico: 'image/x-icon',
  webp: 'image/webp',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  txt: 'text/plain; charset=utf-8',
  map: 'application/json',
  wasm: 'application/wasm'
};

export function mimeOf(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return MIME[ext] ?? 'application/octet-stream';
}

/** 对象存储：发布产物不可变前缀 {chat}/{version}/，latest 由代理解析（不复制）。 */
export class Storage {
  readonly client: Minio.Client;
  constructor(private cfg: AppConfig) {
    const u = new URL(cfg.MINIO_ENDPOINT);
    this.client = new Minio.Client({
      endPoint: u.hostname,
      port: Number(u.port || (u.protocol === 'https:' ? 443 : 80)),
      useSSL: u.protocol === 'https:',
      accessKey: cfg.MINIO_ACCESS_KEY,
      secretKey: cfg.MINIO_SECRET_KEY
    });
  }

  async ensureBuckets(): Promise<void> {
    for (const b of [this.cfg.MINIO_BUCKET_FILES, this.cfg.MINIO_BUCKET_PUBLISHES]) {
      if (!(await this.client.bucketExists(b))) await this.client.makeBucket(b);
    }
  }

  async putPublish(chatId: string, version: string, relPath: string, content: Buffer): Promise<void> {
    await this.client.putObject(
      this.cfg.MINIO_BUCKET_PUBLISHES,
      `${chatId}/${version}/${relPath}`,
      content,
      content.length,
      { 'Content-Type': mimeOf(relPath) }
    );
  }

  getPublish(chatId: string, version: string, relPath: string): Promise<Readable> {
    return this.client.getObject(this.cfg.MINIO_BUCKET_PUBLISHES, `${chatId}/${version}/${relPath}`);
  }

  async putCover(chatId: string, version: string, png: Buffer): Promise<string> {
    const key = `${chatId}/${version}/cover.png`;
    await this.client.putObject(this.cfg.MINIO_BUCKET_PUBLISHES, key, png, png.length, { 'Content-Type': 'image/png' });
    return key;
  }

  /** 源码快照（files 桶，独立于公网 pub 前缀）：编辑态版本恢复的数据源，dist 不可逆故必须存 src */
  async putSource(chatId: string, version: string, relPath: string, content: Buffer): Promise<void> {
    await this.client.putObject(
      this.cfg.MINIO_BUCKET_FILES,
      `sources/${chatId}/${version}/${relPath}`,
      content,
      content.length,
      { 'Content-Type': mimeOf(relPath) }
    );
  }

  getSource(chatId: string, version: string, relPath: string): Promise<Readable> {
    return this.client.getObject(this.cfg.MINIO_BUCKET_FILES, `sources/${chatId}/${version}/${relPath}`);
  }

  async listSources(chatId: string, version: string): Promise<string[]> {
    const prefix = `sources/${chatId}/${version}/`;
    const stream = this.client.listObjects(this.cfg.MINIO_BUCKET_FILES, prefix, true);
    const keys: string[] = [];
    for await (const o of stream) keys.push(o.name.slice(prefix.length));
    return keys;
  }
}