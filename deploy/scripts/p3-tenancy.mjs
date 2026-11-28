// P3 多租加固复核。用法: node deploy/scripts/p3-tenancy.mjs [BASE_URL]
const base = process.argv[2] ?? 'http://localhost';
const api = base + '/api/v1';
const results = [];
function record(name, pass, detail) {
  results.push({ name, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  ${detail ?? ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(p, { method = 'GET', token, ws, body } = {}) {
  const r = await fetch(api + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(ws ? { 'X-Workspace-Id': String(ws) } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: r.status, j: await r.json().catch(() => null) };
}
async function register(tag) {
  const { j } = await call('/auth/register', { method: 'POST', body: { email: `${tag}_${Date.now()}@atoms.demo`, password: 'User#2026demo', username: `${tag}${Date.now() % 100000}` } });
  return { token: j.data.token, ws: j.data.workspaces[0].id, uid: j.data.user.id };
}

const a = await register('ta');
const b = await register('tb');

// 1. 跨租 workspace 头：A token + B ws → 4403
const cross = await call('/chats', { token: a.token, ws: b.ws });
record('跨租 workspace 头 → 4403', cross.j?.code === 4403, `code=${cross.j?.code}`);

// 2. 跨租 chat 访问：A 建 chat，B 同 ws 头访问 → 拒绝（RLS 隐藏 → 4001）
const ca = await call('/chats', { method: 'POST', token: a.token, ws: a.ws, body: { prompt: '做一个显示 hello 的页面' } });
const chatA = ca.j.data.chat.chat_id;
const crossChat = await call(`/chats/${chatA}`, { token: b.token, ws: b.ws });
record('跨租 chat 访问被拒', crossChat.j?.code === 4403 || crossChat.j?.code === 4001, `code=${crossChat.j?.code}`);

// 3. free plan 并发上限 1：round 运行中再发 → 429
await sleep(1500);
const second = await call(`/chats/${chatA}/messages`, { method: 'POST', token: a.token, ws: a.ws, body: { content: '再改一下标题' } });
record('free 并发上限 → 429', second.j?.code === 429, `code=${second.j?.code}`);

// 4. 无 workspace 头 → 4001
const noWs = await call('/chats', { token: a.token });
record('缺 X-Workspace-Id → 4001', noWs.j?.code === 4001, `code=${noWs.j?.code}`);

// 5. 普通用户访问 admin → 4403
const adm = await call('/admin/users', { token: a.token });
record('普通用户 admin 路由 → 4403', adm.j?.code === 4403, `code=${adm.j?.code}`);

// 等首轮结束避免影响后续测试
const t0 = Date.now();
while (Date.now() - t0 < 240000) {
  const d = await call(`/chats/${chatA}`, { token: a.token, ws: a.ws });
  if (!d.j.data.active_round) break;
  await sleep(3000);
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log('CHAT_FOR_INSPECT=' + chatA);
process.exit(failed.length ? 1 : 0);