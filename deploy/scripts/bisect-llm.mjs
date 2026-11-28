// 回放 /tmp/llm-empty.json 二分定位。docker exec atoms-server-1 node /tmp/bisect.mjs
import { createRequire } from 'node:module';
const require = createRequire('/app/apps/server/package.json');
const fs = require('fs');
const { model, messages, tools } = JSON.parse(fs.readFileSync('/tmp/llm-empty.json', 'utf8'));
const KEY = process.env.LLM_API_KEY;
const URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';

async function call(name, msgs) {
  const r = await fetch(URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ model, messages: msgs, tools, stream: false })
  });
  const j = await r.json();
  const ch = j.choices?.[0];
  const empty = !ch?.message?.content && !ch?.message?.tool_calls?.length;
  console.log(name, 'n=' + msgs.length, 'finish=' + (ch?.finish_reason ?? '-'), 'completion=' + (j.usage?.completion_tokens ?? '-'), empty ? 'EMPTY' : 'ok', j.code ?? '');
  return empty;
}

console.log('roles:', messages.map((m) => m.role).join(','));
await call('full', messages);
// 保留 system + 最后一条 user，逐步加入历史前缀
const sys = messages[0];
const lastUser = [...messages].reverse().find((m) => m.role === 'user');
for (const k of [5, 10, 20, 30, 40]) {
  const prefix = messages.slice(1, k);
  await call('prefix' + k, [sys, ...prefix, lastUser]);
}
// 去掉 Researcher / Leader 消息
await call('no-researcher', messages.filter((m) => !String(m.content).startsWith('【Researcher】')));
await call('no-leader', messages.filter((m) => !String(m.content).startsWith('【Leader】')));
await call('no-both', messages.filter((m) => !String(m.content).startsWith('【Researcher】') && !String(m.content).startsWith('【Leader】')));