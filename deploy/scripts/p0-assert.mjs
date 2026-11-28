// P0 行为断言（VERIFY §2）。用法: node p0-assert.mjs <BASE_URL> <adminEmail> <adminPassword>
// 例: node deploy/scripts/p0-assert.mjs http://localhost <admin-email> '<admin-password>'
const [base, adminEmail, adminPassword] = process.argv.slice(2);
if (!base || !adminEmail || !adminPassword) {
  console.error('usage: node p0-assert.mjs <BASE_URL> <adminEmail> <adminPassword>');
  process.exit(2);
}
const results = [];
function record(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  ${detail ?? ''}`);
}
async function api(path, { method = 'GET', token, body, headers = {} } = {}) {
  const r = await fetch(base + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers
    },
    body: body ? JSON.stringify(body) : undefined
  });
  let j = null;
  try { j = await r.json(); } catch { /* non-json */ }
  return { status: r.status, j };
}

const email = `p0_${Date.now()}@atoms.demo`;
const password = 'User#2026demo';

// 1. 注册
const reg = await api('/api/v1/auth/register', { method: 'POST', body: { email, password, username: `p0_${Date.now()}` } });
record('register code=0 + token + default workspace',
  reg.j?.code === 0 && !!reg.j?.data?.token && reg.j?.data?.workspaces?.length >= 1,
  `http=${reg.status} code=${reg.j?.code}`);
const userToken = reg.j?.data?.token;

// 2. 重复邮箱
const dup = await api('/api/v1/auth/register', { method: 'POST', body: { email, password } });
record('duplicate email -> 4001', dup.j?.code === 4001, `code=${dup.j?.code}`);

// 3. 未带 Bearer
const noAuth = await api('/api/v1/user/detail');
record('no bearer -> 4401', noAuth.j?.code === 4401, `code=${noAuth.j?.code}`);

// 4. 带 token
const detail = await api('/api/v1/user/detail', { token: userToken });
record('user detail code=0', detail.j?.code === 0 && detail.j?.data?.email === email, `code=${detail.j?.code}`);

// 5. admin 登录
const adminLogin = await api('/api/v1/auth/login', { method: 'POST', body: { email: adminEmail, password: adminPassword } });
record('admin login code=0', adminLogin.j?.code === 0 && adminLogin.j?.data?.user?.platform_role === 'admin', `code=${adminLogin.j?.code}`);
const adminToken = adminLogin.j?.data?.token;

// 6. 普通用户访问 admin 接口
const forbidden = await api('/api/v1/admin/users', { token: userToken });
record('user token on admin route -> 4403', forbidden.j?.code === 4403, `code=${forbidden.j?.code}`);

// 7. admin 查看用户列表（含刚注册用户）
const users = await api('/api/v1/admin/users', { token: adminToken });
const found = JSON.stringify(users.j?.data ?? {}).includes(email);
record('admin users list contains new user', users.j?.code === 0 && found, `code=${users.j?.code}`);

// 8. workspace 作用域缺 X-Workspace-Id（若 P0 尚无 workspace 路由则跳过）
const wsProbe = await api('/api/v1/chats', { token: userToken });
if (wsProbe.status !== 404) {
  record('missing X-Workspace-Id -> 4001', wsProbe.j?.code === 4001, `code=${wsProbe.j?.code}`);
} else {
  record('missing X-Workspace-Id -> 4001', true, 'SKIP(P1 路由未接入)');
}

// 9. 限流：user 60/min，连发 70 次
let limited = 0;
for (let i = 0; i < 70; i++) {
  const r = await api('/api/v1/user/detail', { token: userToken });
  if (r.j?.code === 429) limited++;
}
record('rate limit -> 429 after >60/min', limited > 0, `429 count=${limited}`);

// 10. admin 禁用用户 → 其业务请求 4403
const userId = reg.j?.data?.user?.id;
const patch = await api(`/api/v1/admin/users/${userId}`, { method: 'PATCH', token: adminToken, body: { status: 'disabled' } });
const afterDisable = await api('/api/v1/user/detail', { token: userToken });
record('disabled user -> 4403', patch.j?.code === 0 && afterDisable.j?.code === 4403,
  `patch=${patch.j?.code} after=${afterDisable.j?.code}`);

// 11. 审计记录
const audit = await api('/api/v1/admin/audit', { token: adminToken });
record('audit has disable record', audit.j?.code === 0 && JSON.stringify(audit.j?.data ?? {}).includes('user.patch'),
  `code=${audit.j?.code}`);

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);