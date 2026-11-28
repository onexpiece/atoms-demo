// P5 验收断言。用法: node deploy/scripts/p5-assert.mjs [BASE_URL]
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
      return { status: r.status, j: await r.json().catch(() => null) };
    } catch (e) {
      if (attempt >= 4) throw e;
      await sleep(2000);
    }
  }
}
async function register(tag) {
  const email = `${tag}_${Date.now()}@atoms.demo`;
  const { j } = await call('/auth/register', { method: 'POST', body: { email, password: 'User#2026demo', username: `${tag}${Date.now() % 100000}` } });
  return { token: j.data.token, ws: j.data.workspaces[0].id, uid: j.data.user.id, email };
}
async function waitReady(chatId, token, ws, timeoutMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const { j } = await call(`/chats/${chatId}`, { token, ws });
    if (!j.data.active_round) return j.data;
    await sleep(3000);
  }
  throw new Error('round timeout');
}

const a = await register('pa');
const b = await register('pb');

// 1. A 建 chat 并分享
const ca = await call('/chats', { method: 'POST', token: a.token, ws: a.ws, body: { prompt: '做一个显示问候语的页面' } });
const chatA = ca.j.data.chat.chat_id;
await waitReady(chatA, a.token, a.ws, 240000);
const share = await call(`/chats/${chatA}/share`, { method: 'POST', token: a.token, ws: a.ws });
record('分享开关 → public + share_url', share.j?.code === 0 && share.j.data.access_mode === 'public' && share.j.data.share_url === `/share/${chatA}`, JSON.stringify(share.j?.data));

// 2. 免登录只读
const anon = await call(`/share/${chatA}`);
record('免登录分享页可读', anon.j?.code === 0 && anon.j.data.messages.length >= 2, `msgs=${anon.j?.data?.messages?.length}`);
const anonWrite = await call(`/chats/${chatA}/messages`, { method: 'POST', body: { content: 'hack' } });
record('免登录写被拒 4401', anonWrite.j?.code === 4401, `code=${anonWrite.j?.code}`);

// 3. Explore
const explore = await call('/explore');
record('Explore 含公开项目', explore.j?.data?.data_list?.some((x) => x.chat_id === chatA), `n=${explore.j?.data?.data_list?.length}`);

// 4. remix：B 复制 A 的公开项目到自己工作区
const remix = await call(`/chats/${chatA}/remix`, { method: 'POST', token: b.token, ws: b.ws, body: {} });
record('remix 成功', remix.j?.code === 0 && remix.j.data.copied_files > 0, `files=${remix.j?.data?.copied_files}`);
const remixId = remix.j.data.chat_id;
const remixDetail = await call(`/chats/${remixId}`, { token: b.token, ws: b.ws });
record('remix 归属 B 工作区', remixDetail.j?.data?.workspace_id === b.ws, `ws=${remixDetail.j?.data?.workspace_id}`);

// 5. 邀请 viewer：A 邀 B 进 A 工作区
const inv = await call(`/workspaces/${a.ws}/invites`, { method: 'POST', token: a.token, ws: a.ws, body: { email: b.email, role: 'viewer' } });
record('邀请创建', inv.j?.code === 0 && !!inv.j.data.token, `code=${inv.j?.code}`);
const acc = await call('/invites/accept', { method: 'POST', token: b.token, body: { token: inv.j.data.token } });
record('接受邀请', acc.j?.code === 0 && acc.j.data.workspace_id === a.ws, JSON.stringify(acc.j?.data));

// 6. viewer 只读：B 以 A 工作区身份读 OK 写 4403
const vRead = await call(`/chats/${chatA}/messages`, { token: b.token, ws: a.ws });
const vWrite = await call(`/chats/${chatA}/messages`, { method: 'POST', token: b.token, ws: a.ws, body: { content: 'viewer 试图写' } });
record('viewer 可读', vRead.j?.code === 0, `code=${vRead.j?.code}`);
record('viewer 写被拒 4403', vWrite.j?.code === 4403, `code=${vWrite.j?.code}`);

// 7. batch-check
const bc = await call('/rbac/batch-check', { method: 'POST', token: b.token, ws: a.ws, body: { perms: ['chat:read', 'chat:write', 'deployment:manage'] } });
record('batch-check viewer 权限矩阵', bc.j?.data?.checks?.['chat:read'] === true && bc.j?.data?.checks?.['chat:write'] === false, JSON.stringify(bc.j?.data?.checks));

// 8. presence：双 socket 同房间
function client(token) { return io(base, { path: '/socket.io', transports: ['websocket'], query: { token }, reconnection: false }); }
const s1 = client(a.token), s2 = client(b.token);
await Promise.all([s1, s2].map((s) => new Promise((res, rej) => { s.on('connect', res); s.on('connect_error', rej); setTimeout(() => rej(new Error('conn')), 8000); })));
let presenceUsers = 0;
s1.on('presence:update', (p) => { presenceUsers = Math.max(presenceUsers, p.users.length); });
for (const s of [s1, s2]) await new Promise((res) => { const t = setTimeout(res, 3000); s.emit('join_chat', { chat_id: chatA }, () => { clearTimeout(t); res(); }); });
await sleep(800);
record('presence 双用户可见', presenceUsers >= 2, `users=${presenceUsers}`);
s1.disconnect(); s2.disconnect();

// 9. demo 升级 → pro 并发 2
const up = await call('/billing/upgrade', { method: 'POST', token: a.token, ws: a.ws, body: { plan: 'pro' } });
record('升级 pro + 额度奖励', up.j?.code === 0 && up.j.data.plan === 'pro', `code=${up.j?.code}`);
const c2 = await call('/chats', { method: 'POST', token: a.token, ws: a.ws, body: { prompt: '做一个倒计时页面' } });
await sleep(1500);
const second = await call(`/chats/${c2.j.data.chat.chat_id}/messages`, { method: 'POST', token: a.token, ws: a.ws, body: { content: '加一个暂停按钮' } });
record('pro 并发 2 不再 429', second.j?.code === 0, `code=${second.j?.code}`);

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log('CHAT_A=' + chatA);
process.exit(failed.length ? 1 : 0);