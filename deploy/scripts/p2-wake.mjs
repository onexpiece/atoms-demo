// P2 休眠→唤醒实测辅助。用法: node p2-wake.mjs setup|wake [BASE_URL]
// setup: 注册+建 chat+等就绪，凭据写临时文件；wake: 读凭据→POST wake→验证 preview 200
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const mode = process.argv[2];
const base = process.argv[3] ?? 'http://localhost';
const api = base + '/api/v1';
const tmp = path.join(os.tmpdir(), 'atoms-p2-wake.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(p, { method = 'GET', token, ws, body } = {}) {
  const r = await fetch(api + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(ws ? { 'X-Workspace-Id': String(ws) } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  return r.json();
}

if (mode === 'setup') {
  const reg = await call('/auth/register', { method: 'POST', body: { email: `wake_${Date.now()}@atoms.demo`, password: 'User#2026demo', username: `wk${Date.now() % 100000}` } });
  const token = reg.data.token, ws = reg.data.workspaces[0].id;
  const c = await call('/chats', { method: 'POST', token, ws, body: { prompt: '做一个显示当前时间的页面，每秒刷新' } });
  const chatId = c.data.chat.chat_id;
  const t0 = Date.now();
  while (Date.now() - t0 < 240000) {
    const d = await call(`/chats/${chatId}`, { token, ws });
    if (!d.data.active_round) break;
    await sleep(3000);
  }
  fs.writeFileSync(tmp, JSON.stringify({ chatId, token, ws }));
  console.log('CHAT=' + chatId);
} else if (mode === 'wake') {
  const { chatId, token, ws } = JSON.parse(fs.readFileSync(tmp, 'utf8'));
  const before = await fetch(`${base}/preview/${chatId}/`);
  console.log('preview-before-wake=' + before.status);
  const w = await call(`/chats/${chatId}/wake`, { method: 'POST', token, ws });
  console.log('wake code=' + w.code);
  let ok = false;
  for (let i = 0; i < 20; i++) {
    const r = await fetch(`${base}/preview/${chatId}/`);
    if (r.ok) { ok = true; break; }
    await sleep(1000);
  }
  console.log('preview-after-wake=' + (ok ? '200' : 'FAIL'));
  // 休眠期 Traefik 剔除 stopped 容器路由 → 404（而非 503）；前端 probeAndWake 对任何非 200 触发唤醒，体验等价
  process.exit(ok && before.status >= 400 ? 0 : 1);
} else {
  console.error('usage: setup|wake');
  process.exit(2);
}