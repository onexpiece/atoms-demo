// P1 演示路径 1 协议级断言。用法: node deploy/scripts/p1-assert.mjs [BASE_URL]
// 覆盖：socket 事件流、think 文本、工具卡、timeline、preview、扣费、断线 10s 对账不丢不重、stop、刷新回放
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
async function call(p, { method = 'GET', token, ws, body } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(api + p, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(ws ? { 'X-Workspace-Id': String(ws) } : {})
        },
        body: body ? JSON.stringify(body) : undefined
      });
      return await r.json();
    } catch (e) {
      if (attempt >= 4) throw e;
      await sleep(2000);
    }
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const email = `p1_${Date.now()}@atoms.demo`;
const reg = await call('/auth/register', { method: 'POST', body: { email, password: 'User#2026demo', username: `p1${Date.now() % 100000}` } });
const token = reg.data.token;
const ws = reg.data.workspaces[0].id;
const walletBefore = (await call('/wallet', { token, ws })).data.balance_quota;

// --- socket 连接与 join ack ---
const events = { msgCreate: 0, msgUpdate: 0, textDeltas: 0, tlStart: 0, tlContent: 0, tlEnd: 0, chatUpdate: 0 };
let socket = io(base, { path: '/socket.io', transports: ['websocket'], query: { token }, reconnection: false });
await new Promise((res, rej) => { socket.on('connect', res); socket.on('connect_error', rej); setTimeout(() => rej(new Error('connect timeout')), 8000); });
function wire(s) {
  s.on('msg:create', () => events.msgCreate++);
  s.on('msg:update', (p) => { events.msgUpdate++; if ((p.content ?? []).some((d) => d.insert)) events.textDeltas++; });
  s.on('timeline:start', () => events.tlStart++);
  s.on('timeline:content', () => events.tlContent++);
  s.on('timeline:end', () => events.tlEnd++);
  s.on('chat:update', () => events.chatUpdate++);
}
wire(socket);
const created = await call('/chats', { method: 'POST', token, ws, body: { prompt: '做一个计数器页面：一个按钮，点击后数字加一，用 Tailwind 美化' } });
const chatId = created.data.chat.chat_id;
const ack = await new Promise((res) => {
  const t = setTimeout(() => res({ ok: false, code: -1 }), 3000);
  socket.emit('join_chat', { chat_id: chatId }, (a) => { clearTimeout(t); res(a); });
});
record('join_chat ack ok ≤3s', ack.ok === true && ack.code === 0, JSON.stringify(ack));

// --- 第一轮：等待完成 ---
async function waitReady(id, timeoutMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const d = await call(`/chats/${id}`, { token, ws });
    if (!d.data.active_round) return d.data;
    await sleep(3000);
  }
  throw new Error('round timeout');
}
const detail1 = await waitReady(chatId, 240000);
record('round1 completed', detail1.status === 'ready', detail1.status);
record('socket msg:create ≥1', events.msgCreate >= 1, String(events.msgCreate));
record('socket think 文本流 (msg:update 含 insert)', events.textDeltas >= 1, String(events.textDeltas));
record('timeline start/content/end 成对', events.tlStart >= 1 && events.tlContent >= events.tlStart && events.tlEnd >= events.tlStart,
  `${events.tlStart}/${events.tlContent}/${events.tlEnd}`);
record('chat:update 推送 ≥1（working 推送可能早于 join，由对账覆盖）', events.chatUpdate >= 1, String(events.chatUpdate));

const sync1 = await call(`/chats/${chatId}/messages`, { token, ws });
const assistant = sync1.data.messages.find((m) => m.role === 'assistant' || m.role === 'Engineer');
const hasText = assistant.content.some((d) => d.insert);
const hasCards = assistant.content.some((d) => d.action_data) && assistant.action_datas.length >= 1;
record('消息含 think 文本 + 工具卡片', hasText && hasCards, `text=${hasText} cards=${assistant.action_datas.length}`);
const tl = await call(`/chats/${chatId}/block-timelines`, { token, ws });
record('block_timeline 快照 ≥1', tl.data.data_list.length >= 1, String(tl.data.data_list.length));
const pv = await fetch(`${base}/preview/${chatId}/`);
record('preview HTTP 200', pv.status === 200, String(pv.status));
const walletAfter1 = (await call('/wallet', { token, ws })).data.balance_quota;
record('余额正确扣减', walletAfter1 < walletBefore, `${walletBefore} -> ${walletAfter1}`);

// --- 第二轮：断线 10s → 重连 rejoin → 对账不丢不重 ---
const before2 = await call(`/chats/${chatId}/messages`, { token, ws });
const knownIds = new Set(before2.data.messages.map((m) => m.id));
socket.disconnect();
await call(`/chats/${chatId}/messages`, { method: 'POST', token, ws, body: { content: '把按钮文字改成"点击 +1"，并在下方显示当前计数' } });
await sleep(10000); // 断线期间错过推送
socket = io(base, { path: '/socket.io', transports: ['websocket'], query: { token }, reconnection: false });
await new Promise((res, rej) => { socket.on('connect', res); socket.on('connect_error', rej); setTimeout(() => rej(new Error('reconnect timeout')), 8000); });
wire(socket);
const ack2 = await new Promise((res) => {
  const t = setTimeout(() => res({ ok: false }), 3000);
  socket.emit('join_chat', { chat_id: chatId }, (a) => { clearTimeout(t); res(a); });
});
record('断线重连 rejoin ack', ack2.ok === true);
// 对账：since_id 拉取
const maxKnown = Math.max(...knownIds);
const repaired = await call(`/chats/${chatId}/messages?since_id=${maxKnown}`, { token, ws });
for (const m of repaired.data.messages) knownIds.add(m.id);
await waitReady(chatId, 240000);
const full = await call(`/chats/${chatId}/messages`, { token, ws });
const fullIds = full.data.messages.map((m) => m.id);
const missing = fullIds.filter((id) => !knownIds.has(id));
const dup = new Set(fullIds).size !== fullIds.length;
record('断线 10s 对账后消息不丢', missing.length === 0, `missing=${missing.length}`);
record('消息不重（id 唯一）', !dup);
record('刷新完整回放（≥4 条消息）', fullIds.length >= 4, String(fullIds.length));

// --- stop ---
const r3 = await call(`/chats/${chatId}/messages`, { method: 'POST', token, ws, body: { content: '重新设计整个页面为深色主题并加动画效果' } });
await sleep(2000);
const stopped = await call(`/runs/${r3.data.round_id}/stop`, { method: 'POST', token, ws });
record('stop 返回 stopped/user_stop', stopped.data?.status === 'stopped' && stopped.data?.reason === 'user_stop', JSON.stringify(stopped.data));
await sleep(3000);
const d3 = await call(`/chats/${chatId}`, { token, ws });
record('stop 后 chat 回 ready', d3.data.status === 'ready' && !d3.data.active_round, d3.data.status);

socket.disconnect();
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);