<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import type { AdminUser, AuditEntry, Envelope, ModelConfig, MonitoringOverview, UserDetail } from '@atoms/protocol';

const TOKEN_KEY = 'atoms.admin.token';
const token = ref<string | null>(localStorage.getItem(TOKEN_KEY));
const me = ref<UserDetail | null>(null);
const tab = ref<'users' | 'models' | 'monitor' | 'audit'>('users');
const err = ref('');
const email = ref('');
const password = ref('');
const users = ref<AdminUser[]>([]);
const models = ref<ModelConfig[]>([]);
const audit = ref<AuditEntry[]>([]);
const overview = ref<MonitoringOverview | null>(null);
const series = ref<Record<string, { t: number; v: number }[]>>({});
const sandboxes = ref<{ chat_id: string; workspace_id: number; driver: string; status: string; container_id: string | null; last_active_at: string }[]>([]);
const SERIES_KEYS = ['api_p95', 'error_rate', 'socket_connections', 'rounds_active', 'queue_waiting'] as const;
const SERIES_LABEL: Record<string, string> = {
  api_p95: 'API p95 (s)', error_rate: '错误率', socket_connections: 'socket 连接', rounds_active: '活跃 round', queue_waiting: '队列 waiting'
};

function spark(key: string): string {
  const pts = series.value[key] ?? [];
  if (pts.length < 2) return '';
  const max = Math.max(...pts.map((p) => p.v), 0.001);
  const w = 220, h = 48;
  return pts.map((p, i) => `${((i / (pts.length - 1)) * w).toFixed(1)},${(h - (p.v / max) * (h - 4) - 2).toFixed(1)}`).join(' ');
}
function latest(key: string): string {
  const pts = series.value[key] ?? [];
  const v = pts[pts.length - 1]?.v;
  return v === undefined ? '—' : (v < 1 ? v.toFixed(3) : v.toFixed(1));
}
const newModel = ref({ alias: '', provider: 'dashscope', base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1', upstream_model: 'qwen-max' });
let timer: number | undefined;

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(init?.headers as Record<string, string> | undefined) };
  if (token.value) headers.authorization = `Bearer ${token.value}`;
  const res = await fetch(`/api/v1${path}`, { ...init, headers });
  const body = (await res.json()) as Envelope<T>;
  if (body.code !== 0) {
    if (body.code === 4401 || body.code === 4403) {
      localStorage.removeItem(TOKEN_KEY);
      token.value = null;
      me.value = null;
    }
    throw new Error(body.message);
  }
  return body.data;
}

async function login(): Promise<void> {
  err.value = '';
  try {
    const r = await api<{ token: string; user: UserDetail }>('/auth/login', { method: 'POST', body: JSON.stringify({ email: email.value, password: password.value }) });
    if (r.user.platform_role !== 'admin') throw new Error('该账号不是平台管理员');
    localStorage.setItem(TOKEN_KEY, r.token);
    token.value = r.token;
    me.value = r.user;
    await loadTab();
  } catch (e) {
    err.value = (e as Error).message;
  }
}

function logout(): void {
  localStorage.removeItem(TOKEN_KEY);
  token.value = null;
  me.value = null;
}

async function loadTab(): Promise<void> {
  err.value = '';
  try {
    if (tab.value === 'users') users.value = (await api<{ data_list: AdminUser[] }>('/admin/users?page_num=50')).data_list;
    if (tab.value === 'models') models.value = (await api<{ data_list: ModelConfig[] }>('/admin/models')).data_list;
    if (tab.value === 'audit') audit.value = (await api<{ data_list: AuditEntry[] }>('/admin/audit?page_num=50')).data_list;
    if (tab.value === 'monitor') {
      overview.value = await api<MonitoringOverview>('/admin/monitoring/overview');
      const [sb, ...ss] = await Promise.all([
        api<{ data_list: typeof sandboxes.value }>('/admin/monitoring/sandboxes'),
        ...SERIES_KEYS.map((k) => api<{ key: string; points: { t: number; v: number }[] }>(`/admin/monitoring/series?key=${k}&minutes=30`))
      ]);
      sandboxes.value = sb.data_list;
      series.value = Object.fromEntries(ss.map((s) => [s.key, s.points]));
    }
  } catch (e) {
    err.value = (e as Error).message;
  }
}

async function switchTab(t: typeof tab.value): Promise<void> {
  tab.value = t;
  await loadTab();
}

async function toggleUser(u: AdminUser): Promise<void> {
  const next = u.status === 'active' ? 'disabled' : 'active';
  if (!confirm(`确认${next === 'disabled' ? '禁用' : '启用'}用户 ${u.username}？操作将落审计。`)) return;
  await api(`/admin/users/${u.id}`, { method: 'PATCH', body: JSON.stringify({ status: next }) });
  await loadTab();
}

async function toggleModel(m: ModelConfig): Promise<void> {
  if (!confirm(`确认${m.enabled ? '禁用' : '启用'}模型 ${m.alias}？新 run 立即生效并落审计。`)) return;
  await api(`/admin/models/${m.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: !m.enabled }) });
  await loadTab();
}

async function createModel(): Promise<void> {
  await api('/admin/models', { method: 'POST', body: JSON.stringify(newModel.value) });
  newModel.value.alias = '';
  newModel.value.upstream_model = '';
  await loadTab();
}

onMounted(async () => {
  if (!token.value) return;
  try {
    const u = await api<UserDetail>('/user/detail');
    if (u.platform_role !== 'admin') throw new Error('该账号不是平台管理员');
    me.value = u;
    await loadTab();
  } catch {
    logout();
  }
  timer = window.setInterval(() => {
    if (tab.value === 'monitor' && token.value) void loadTab();
  }, 10000);
});

onUnmounted(() => window.clearInterval(timer));
</script>

<template>
  <div class="wrap">
    <header>
      <strong>Atoms 管理台</strong>
      <span v-if="me" class="muted">{{ me.username }}（平台管理员）</span>
      <button v-if="me" class="ghost" @click="logout">退出</button>
    </header>

    <div v-if="!me" class="card">
      <h2>管理员登录</h2>
      <input v-model="email" type="email" placeholder="管理员邮箱" />
      <input v-model="password" type="password" placeholder="密码" />
      <p class="err">{{ err }}</p>
      <button @click="login">登录</button>
      <p class="muted">普通注册用户无法进入本入口；admin 由 seed-admin 创建。</p>
    </div>

    <template v-else>
      <nav>
        <button :class="{ on: tab === 'users' }" @click="switchTab('users')">用户管理</button>
        <button :class="{ on: tab === 'models' }" @click="switchTab('models')">模型配置</button>
        <button :class="{ on: tab === 'monitor' }" @click="switchTab('monitor')">监控</button>
        <button :class="{ on: tab === 'audit' }" @click="switchTab('audit')">审计</button>
      </nav>
      <p class="err">{{ err }}</p>

      <div v-if="tab === 'users'" class="card">
        <table>
          <thead><tr><th>ID</th><th>用户名</th><th>邮箱</th><th>套餐</th><th>状态</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="u in users" :key="u.id">
              <td>{{ u.id }}</td><td>{{ u.username }}</td><td>{{ u.email }}</td><td>{{ u.plan }}</td>
              <td><span :class="u.status === 'active' ? 'ok' : 'bad'">{{ u.status }}</span></td>
              <td><button class="ghost" @click="toggleUser(u)">{{ u.status === 'active' ? '禁用' : '启用' }}</button></td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="tab === 'models'" class="card">
        <table>
          <thead><tr><th>别名</th><th>provider</th><th>上游模型</th><th>单价(quota)</th><th>状态</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="m in models" :key="m.id">
              <td>{{ m.alias }}</td><td>{{ m.provider }}</td><td>{{ m.upstream_model }}</td><td>{{ m.credit_price_quota }}</td>
              <td><span :class="m.enabled ? 'ok' : 'bad'">{{ m.enabled ? 'enabled' : 'disabled' }}</span></td>
              <td><button class="ghost" @click="toggleModel(m)">{{ m.enabled ? '禁用' : '启用' }}</button></td>
            </tr>
          </tbody>
        </table>
        <h3>新增模型</h3>
        <input v-model="newModel.alias" placeholder="别名（如 qwen-max）" />
        <input v-model="newModel.upstream_model" placeholder="上游模型名" />
        <input v-model="newModel.base_url" placeholder="OpenAI-compatible base URL" />
        <button :disabled="!newModel.alias || !newModel.upstream_model" @click="createModel">创建</button>
      </div>

      <div v-if="tab === 'monitor'" class="card">
        <template v-if="overview">
          <p class="muted">
            队列 waiting={{ overview.queue.waiting }} active={{ overview.queue.active }} failed={{ overview.queue.failed }} ·
            沙箱 running={{ overview.sandboxes.running }} sleeping={{ overview.sandboxes.sleeping }} ·
            活跃 round={{ overview.rounds_active }} · socket={{ overview.socket_connections }}
          </p>
          <table>
            <thead><tr><th>服务</th><th>类型</th><th>状态</th><th>uptime(s)</th><th>内存(MB)</th></tr></thead>
            <tbody>
              <tr v-for="s in overview.services" :key="s.name">
                <td>{{ s.name }}</td><td>{{ s.kind }}</td>
                <td><span :class="s.up ? 'ok' : 'bad'">{{ s.up ? 'up' : 'down' }}</span></td>
                <td>{{ s.uptime_sec ?? '—' }}</td><td>{{ s.mem_mb ?? '—' }}</td>
              </tr>
            </tbody>
          </table>
          <div class="charts">
            <div v-for="k in SERIES_KEYS" :key="k" class="chart">
              <div class="chart-head"><span>{{ SERIES_LABEL[k] }}</span><strong>{{ latest(k) }}</strong></div>
              <svg viewBox="0 0 220 48" preserveAspectRatio="none" aria-hidden="true">
                <polyline :points="spark(k)" fill="none" stroke="#0969da" stroke-width="1.5" />
              </svg>
            </div>
          </div>
          <h4>沙箱池（限额 cpu 1.0 / mem 1.5G / pids 256 / 空闲 10min 休眠）</h4>
          <table>
            <thead><tr><th>chat</th><th>ws</th><th>驱动</th><th>状态</th><th>容器</th><th>最后活跃</th></tr></thead>
            <tbody>
              <tr v-for="s in sandboxes" :key="s.chat_id">
                <td class="mono">{{ s.chat_id.slice(0, 8) }}</td><td>{{ s.workspace_id }}</td><td>{{ s.driver }}</td>
                <td><span :class="s.status === 'running' ? 'ok' : 'muted'">{{ s.status }}</span></td>
                <td class="mono">{{ s.container_id ?? '—' }}</td><td>{{ s.last_active_at }}</td>
              </tr>
            </tbody>
          </table>
        </template>
        <p v-else class="muted">加载中…</p>
      </div>

      <div v-if="tab === 'audit'" class="card">
        <table>
          <thead><tr><th>ID</th><th>管理员</th><th>动作</th><th>对象</th><th>时间</th></tr></thead>
          <tbody>
            <tr v-for="a in audit" :key="a.id">
              <td>{{ a.id }}</td><td>{{ a.admin_id }}</td><td>{{ a.action }}</td><td>{{ a.target_type }}#{{ a.target_id }}</td><td>{{ a.created_at }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </div>
</template>

<style>
body { margin: 0; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; background: #f4f5f7; color: #17181a; }
.wrap { max-width: 1000px; margin: 0 auto; padding: 24px 16px; }
header { display: flex; gap: 12px; align-items: center; margin-bottom: 16px; }
header button { margin-left: auto; }
nav { display: flex; gap: 8px; margin-bottom: 12px; }
nav button { background: #e5e7eb; color: #17181a; }
nav button.on { background: #4f6bf5; color: #fff; }
.card { background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 20px; }
input { display: block; width: 100%; box-sizing: border-box; margin: 8px 0; padding: 10px; border: 1px solid #d1d5db; border-radius: 8px; }
button { padding: 8px 14px; border: 0; border-radius: 8px; background: #4f6bf5; color: #fff; cursor: pointer; }
button.ghost { background: #eef0f3; color: #17181a; }
button:disabled { opacity: .5; }
table { width: 100%; border-collapse: collapse; font-size: 14px; }
th, td { text-align: left; padding: 8px 6px; border-bottom: 1px solid #eef0f3; }
.ok { color: #15803d; }
.bad { color: #b91c1c; }
.err { color: #b91c1c; font-size: 13px; min-height: 18px; }
.muted { color: #6b7280; font-size: 13px; }
.charts { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; margin: 16px 0; }
.chart { border: 1px solid #e5e7eb; border-radius: 8px; padding: 8px 10px; }
.chart-head { display: flex; justify-content: space-between; font-size: 12px; color: #6b7280; margin-bottom: 4px; }
.chart-head strong { color: #17181a; }
.chart svg { width: 100%; height: 48px; }
h4 { font-size: 13px; color: #374151; margin: 14px 0 6px; }
.mono { font-family: ui-monospace, monospace; font-size: 12px; }
</style>