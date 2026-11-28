// P3 socket 扇出测量：双客户端同房间，msg:create 到达时差 + msg:update 合批间隔
import { createRequire } from 'node:module';
import path from 'node:path';
const require = createRequire(path.join(process.cwd(), 'apps/web/package.json'));
const { io } = require('socket.io-client');

const base = process.argv[2] ?? 'http://localhost';
const api = base + '/api/v1';
async function call(p, { method = 'GET', token, ws, body } = {}) {
  const r = await fetch(api + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(ws ? { 'X-Workspace-Id': String(ws) } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  return r.json();
}
const reg = await call('/auth/register', { method: 'POST', body: { email: `sf_${Date.now()}@atoms.demo`, password: 'User#2026demo', username: `sf${Date.now() % 100000}` } });
const token = reg.data.token, ws = reg.data.workspaces[0].id;

function client() {
  return io(base, { path: '/socket.io', transports: ['websocket'], query: { token }, reconnection: false });
}
const c1 = client(), c2 = client();
await Promise.all([c1, c2].map((c) => new Promise((res, rej) => { c.on('connect', res); c.on('connect_error', rej); setTimeout(() => rej(new Error('timeout')), 8000); })));

const created = await call('/chats', { method: 'POST', token, ws, body: { prompt: '做一个显示 hello world 的页面' } });
const chatId = created.data.chat.chat_id;
const ackT = [];
for (const c of [c1, c2]) {
  const t0 = Date.now();
  await new Promise((res) => { const t = setTimeout(res, 3000); c.emit('join_chat', { chat_id: chatId }, () => { clearTimeout(t); ackT.push(Date.now() - t0); res(); }); });
}
const creates = {};
const updates = [];
c1.on('msg:create', () => { creates.c1 = Date.now(); });
c2.on('msg:create', () => { creates.c2 = Date.now(); });
c1.on('msg:update', () => updates.push(Date.now()));

const t0 = Date.now();
while (Date.now() - t0 < 120000) {
  const d = await call(`/chats/${chatId}`, { token, ws });
  if (!d.data.active_round) break;
  await new Promise((r) => setTimeout(r, 2000));
}
const skew = creates.c1 && creates.c2 ? Math.abs(creates.c1 - creates.c2) : null;
const gaps = updates.slice(1).map((t, i) => t - updates[i]).sort((a, b) => a - b);
const median = gaps[Math.floor(gaps.length / 2)] ?? null;
console.log(JSON.stringify({ join_ack_rtt_ms: ackT, msg_create_fanout_skew_ms: skew, msg_update_count: updates.length, update_gap_median_ms: median }));
const pass = skew !== null && skew < 500 && ackT.every((t) => t < 500);
console.log(pass ? 'PASS socket 扇出 <500ms' : 'FAIL socket 扇出');
c1.disconnect(); c2.disconnect();
process.exit(pass ? 0 : 1);