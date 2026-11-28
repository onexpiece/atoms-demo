// 探针：二分定位 qwen-max 静默空响应触发点。docker exec atoms-server-1 node /tmp/probe.mjs
import { createRequire } from 'node:module';
const require = createRequire('/app/apps/server/package.json');
const KEY = process.env.LLM_API_KEY;
const URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
const { Pool } = require('pg');

async function call(name, messages, tools) {
  const r = await fetch(URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ model: 'qwen-max', messages, tools, stream: false })
  });
  const j = await r.json();
  const ch = j.choices?.[0];
  console.log(name, 'http=' + r.status, 'finish=' + (ch?.finish_reason ?? '-'), 'completion=' + (j.usage?.completion_tokens ?? '-'), 'content=' + JSON.stringify((ch?.message?.content ?? '').slice(0, 60)), 'toolcalls=' + (ch?.message?.tool_calls?.length ?? 0), j.code ?? '');
}

const db = new Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
const c = await db.connect();
const rows = (await c.query("SELECT role, content::text AS content FROM messages WHERE chat_id='156f7033-4b30-4c58-9311-ae6786f8365e' ORDER BY id")).rows;
c.release(); await db.end();
const textOf = (r) => JSON.parse(r.content).filter((d) => d.insert).map((d) => d.insert).join('');
const researcher = rows.find((r) => r.role === 'Researcher');
const leader = rows.find((r) => r.role === 'Leader');
const userMsgs = rows.filter((r) => r.role === 'user').map((r) => ({ role: 'user', content: textOf(r) }));

const SYS = '你是工程师。用 editor_write 工具写文件。';
const tools = [{ type: 'function', function: { name: 'editor_write', description: '写文件', parameters: { type: 'object', properties: { file: { type: 'string' }, content: { type: 'string' } }, required: ['file', 'content'] } } }];

await call('A minimal', [{ role: 'system', content: SYS }, { role: 'user', content: '写一个 hello 页面' }], tools);
await call('B +leader', [{ role: 'system', content: SYS }, { role: 'assistant', content: '【Leader】' + textOf(leader).slice(0, 2000) }, { role: 'user', content: '继续' }], tools);
await call('C +researcher', [{ role: 'system', content: SYS }, { role: 'assistant', content: '【Researcher】' + textOf(researcher).slice(0, 6000) }, { role: 'user', content: '继续' }], tools);
await call('D researcher-full', [{ role: 'system', content: SYS }, { role: 'assistant', content: '【Researcher】' + textOf(researcher) }, { role: 'user', content: '继续' }], tools);
await call('E users-only', [{ role: 'system', content: SYS }, ...userMsgs.slice(-3)], tools);
await call('F no-tools', [{ role: 'system', content: SYS }, { role: 'assistant', content: '【Researcher】' + textOf(researcher).slice(0, 6000) }, { role: 'user', content: '继续' }], undefined);