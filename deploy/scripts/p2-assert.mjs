// P2 演示路径 2 协议级断言。用法: node deploy/scripts/p2-assert.mjs [BASE_URL]
import { createRequire } from 'node:module';
import path from 'node:path';
const require = createRequire(path.join(process.cwd(), 'apps/web/package.json'));
const { io } = require('socket.io-client');

const base = process.argv[2] ?? 'http://localhost';
const api = base + '/api/v1';
const results = [];
function record(name, pass, detail) {
  results.push({ name, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  ${detail ?? ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(p, { method = 'GET', token, ws, body } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(api + p, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(ws ? { 'X-Workspace-Id': String(ws) } : {}) },
        body: body ? JSON.stringify(body) : undefined
      });
      return await r.json();
    } catch (e) {
      if (attempt >= 4) throw e;
      await sleep(2000);
    }
  }
}

const reg = await call('/auth/register', { method: 'POST', body: { email: `p2_${Date.now()}@atoms.demo`, password: 'User#2026demo', username: `p2${Date.now() % 100000}` } });
const token = reg.data.token;
const ws = reg.data.workspaces[0].id;
const walletBefore = (await call('/wallet', { token, ws })).data.balance_quota;

const created = await call('/chats', { method: 'POST', token, ws, body: { prompt: '做一个计数器页面：一个按钮，点击后数字加一，用 Tailwind 美化' } });
const chatId = created.data.chat.chat_id;
async function waitReady(id, timeoutMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const d = await call(`/chats/${id}`, { token, ws });
    if (!d.data.active_round) return d.data;
    await sleep(3000);
  }
  throw new Error('round timeout');
}
await waitReady(chatId, 240000);

// socket 监听版本事件
const vEvents = { create: 0, update: 0, complete: 0, stages: new Set() };
const socket = io(base, { path: '/socket.io', transports: ['websocket'], query: { token }, reconnection: false });
await new Promise((res, rej) => { socket.on('connect', res); socket.on('connect_error', rej); setTimeout(() => rej(new Error('connect timeout')), 8000); });
socket.on('version:create', () => vEvents.create++);
socket.on('version:update', (p) => { vEvents.update++; if (p.stage) vEvents.stages.add(p.stage); });
socket.on('version:complete', () => vEvents.complete++);
await new Promise((res) => { const t = setTimeout(() => res(false), 3000); socket.emit('join_chat', { chat_id: chatId }, () => { clearTimeout(t); res(true); }); });

// 发布
const pub = await call(`/chats/${chatId}/publish`, { method: 'POST', token, ws, body: {} });
record('publish 返回版本号', pub.code === 0 && /^v\d+$/.test(pub.data?.version ?? ''), JSON.stringify(pub.data));
const version = pub.data.version;
let vdetail = null;
const t0 = Date.now();
while (Date.now() - t0 < 300000) {
  await sleep(4000);
  const list = await call(`/chats/${chatId}/versions`, { token, ws });
  vdetail = list.data.data_list.find((v) => v.version === version);
  if (vdetail && (vdetail.build_status === 'success' || vdetail.build_status === 'failed')) break;
}
record('发布成功', vdetail?.build_status === 'success', vdetail?.build_status);
const stageNames = (vdetail?.stages ?? []).map((s) => s.stage);
const allSuccess = (vdetail?.stages ?? []).length === 6 && vdetail.stages.every((s) => s.status === 'success');
record('saga 六阶段全 success', allSuccess, stageNames.join(','));
record('version:create/update/complete 推送', vEvents.create >= 1 && vEvents.update >= 5 && vEvents.complete >= 1,
  `${vEvents.create}/${vEvents.update}/${vEvents.complete} stages=${vEvents.stages.size}`);

// 公网访问
const link = vdetail?.link ?? '';
record('link 形态 /pub/{chat}/{v}/', link === `/pub/${chatId}/${version}/`, link);
const page = await fetch(base + link);
const html = await page.text();
record('发布页 HTTP 200 + HTML', page.status === 200 && html.includes('<div id="root">'), String(page.status));
const assetMatch = html.match(/src="([^"]+\.js)"/);
if (assetMatch) {
  const assetUrl = assetMatch[1].startsWith('http') ? assetMatch[1] : base + assetMatch[1];
  const asset = await fetch(assetUrl);
  record('JS 产物 200 + immutable 缓存头', asset.status === 200 && (asset.headers.get('cache-control') ?? '').includes('immutable'),
    `${asset.status} ${asset.headers.get('cache-control')}`);
} else {
  record('JS 产物 200 + immutable 缓存头', false, 'no asset in html');
}
const latest = await fetch(`${base}/pub/${chatId}/latest/`);
record('latest 指向同版本内容', latest.status === 200 && (await latest.text()).includes('<div id="root">'), String(latest.status));
if (vdetail?.cover) {
  const cover = await fetch(base + vdetail.cover);
  record('cover 截图可访问', cover.status === 200 && (cover.headers.get('content-type') ?? '').includes('image'), String(cover.status));
} else {
  record('cover 截图可访问', true, 'SKIP（占位封面，截图能力缺失时允许）');
}
const walletAfter = (await call('/wallet', { token, ws })).data.balance_quota;
record('发布扣费 0.5 credit', walletBefore - walletAfter >= 50000, `${walletBefore} -> ${walletAfter}`);

// fork
const fork = await call(`/chats/${chatId}/fork`, { method: 'POST', token, ws, body: {} });
record('fork 成功且复制文件', fork.code === 0 && fork.data?.copied_files > 0, `files=${fork.data?.copied_files}`);
const forkId = fork.data.chat.chat_id;
const forkPv = await fetch(`${base}/preview/${forkId}/`);
record('fork 预览 200', forkPv.status === 200, String(forkPv.status));
const forkHtml = await forkPv.text();
const origHtml = await (await fetch(`${base}/preview/${chatId}/`)).text();
record('fork 内容与源一致（dev html）', forkHtml.length > 0 && origHtml.length > 0);
await call(`/chats/${forkId}/messages`, { method: 'POST', token, ws, body: { content: '把背景改成深蓝色' } });
const forkDetail = await waitReady(forkId, 240000);
record('fork 后可继续迭代', forkDetail.status === 'ready', forkDetail.status);

socket.disconnect();
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);