// P4 演示路径 4 协议级断言。用法: node deploy/scripts/p4-assert.mjs [BASE_URL]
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
async function waitReady(chatId, token, ws, timeoutMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const d = await call(`/chats/${chatId}`, { token, ws });
    if (!d.data.active_round) return d.data;
    await sleep(4000);
  }
  throw new Error('round timeout');
}

const reg = await call('/auth/register', { method: 'POST', body: { email: `p4_${Date.now()}@atoms.demo`, password: 'User#2026demo', username: `p4${Date.now() % 100000}` } });
const token = reg.data.token, ws = reg.data.workspaces[0].id;

// 1. full + deep_research 创建
const created = await call('/chats', { method: 'POST', token, ws, body: { prompt: '做一个番茄钟页面：25 分钟倒计时、开始/暂停按钮、完成提示', agent_mode: 'full', deep_research: true } });
const chatId = created.data.chat.chat_id;
record('full+DR 创建成功', created.code === 0 && created.data.chat.config.agent_mode === 'full', `code=${created.code}`);
await waitReady(chatId, token, ws, 420000);

const msgs = (await call(`/chats/${chatId}/messages`, { token, ws })).data.messages;
const roles = msgs.filter((m) => m.role !== 'user').map((m) => m.role);
record('多角色接力 Leader→Researcher→Engineer→Analyst', ['Leader', 'Researcher', 'Engineer', 'Analyst'].every((r) => roles.includes(r)), roles.join(','));
const taskMsg = msgs.find((m) => m.type === 'task');
record('Leader 产出任务卡', !!taskMsg && (taskMsg.metadata.tasks ?? []).length >= 3, `tasks=${taskMsg?.metadata?.tasks?.length}`);
const reportMsg = msgs.find((m) => m.type === 'report');
record('Researcher 报告先于 Engineer', !!reportMsg && msgs.indexOf(reportMsg) < msgs.findIndex((m) => m.role === 'Engineer'), reportMsg ? 'ok' : 'missing');
const analyst = msgs.find((m) => m.role === 'Analyst');
record('Analyst 建议 chips', (analyst?.metadata?.suggestions ?? []).length >= 1, `suggestions=${analyst?.metadata?.suggestions?.length}`);
const tl = (await call(`/chats/${chatId}/block-timelines`, { token, ws })).data.data_list;
record('Notebook 报告 block', tl.some((e) => e.block_type === 'Notebook'), tl.map((e) => e.block_type).join(','));

// 2. 任务勾选回写
const t0 = taskMsg.metadata.tasks[0];
const patched = await call(`/chats/${chatId}/messages/${taskMsg.id}/tasks`, { method: 'PATCH', token, ws, body: { task_id: t0.id, done: true } });
record('任务勾选回写', patched.code === 0 && patched.data.tasks.find((x) => x.id === t0.id).done === true, `code=${patched.code}`);

// 3. 勾选影响后续 run：续轮后 Engineer 提示词含任务状态（间接验证：续轮成功且引用任务）
await call(`/chats/${chatId}/messages`, { method: 'POST', token, ws, body: { content: '按任务清单继续完善界面' } });
await waitReady(chatId, token, ws, 300000);
const msgs2 = (await call(`/chats/${chatId}/messages`, { token, ws })).data.messages;
record('勾选后续轮正常完成', msgs2.length > msgs.length, `${msgs.length} -> ${msgs2.length}`);

// 4. @提及路由单角色
await call(`/chats/${chatId}/messages`, { method: 'POST', token, ws, body: { content: '@Researcher 补充番茄工作法的休息节奏建议' } });
await waitReady(chatId, token, ws, 180000);
const msgs3 = (await call(`/chats/${chatId}/messages`, { token, ws })).data.messages;
const lastRound = msgs3[msgs3.length - 1];
const newRoles = msgs3.slice(msgs2.length).filter((m) => m.role !== 'user').map((m) => m.role);
record('@Researcher 仅路由单角色', newRoles.length === 1 && newRoles[0] === 'Researcher', newRoles.join(','));
void lastRound;

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log('CHAT=' + chatId);
process.exit(failed.length ? 1 : 0);