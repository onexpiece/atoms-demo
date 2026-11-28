<script setup lang="ts">
import type { ChatDetail, Member, UserDetail, Wallet } from '@atoms/protocol';
import { useChatStore } from '~/stores';

const { call, token } = useApi();
const chatStore = useChatStore();
const user = ref<UserDetail | null>(null);
const prompt = ref('');
const creating = ref(false);
const errorMsg = ref('');
const agentMode = ref<'lite' | 'full'>('lite');
const deepResearch = ref(false);
const members = ref<Member[]>([]);
const inviteEmail = ref('');
const inviteRole = ref<'admin' | 'editor' | 'viewer'>('viewer');
const inviteLink = ref('');
const wallet = ref<Wallet | null>(null);
const wsId = () => localStorage.getItem('atoms.workspace') ?? '';

onMounted(async () => {
  if (!token()) {
    await navigateTo('/login');
    return;
  }
  user.value = await call<UserDetail>('/user/detail');
  const r = await call<{ data_list: ChatDetail[] }>('/chats');
  chatStore.list = r.data_list;
  members.value = (await call<{ data_list: Member[] }>(`/workspaces/${wsId()}/members`)).data_list;
  wallet.value = await call<Wallet>('/wallet');
});

async function invite() {
  if (!inviteEmail.value.trim()) return;
  const r = await call<{ token: string }>(`/workspaces/${wsId()}/invites`, {
    method: 'POST', body: JSON.stringify({ email: inviteEmail.value.trim(), role: inviteRole.value })
  }).catch((e) => { errorMsg.value = (e as Error).message; return null; });
  if (r) {
    inviteLink.value = `${location.origin}/login?invite=${r.token}`;
    inviteEmail.value = '';
    members.value = (await call<{ data_list: Member[] }>(`/workspaces/${wsId()}/members`)).data_list;
  }
}

async function upgrade() {
  const r = await call<{ wallet: Wallet }>('/billing/upgrade', { method: 'POST', body: JSON.stringify({ plan: 'pro' }) })
    .catch((e) => { errorMsg.value = (e as Error).message; return null; });
  if (r) wallet.value = r.wallet;
}

async function create() {
  const p = prompt.value.trim();
  if (!p || creating.value) return;
  creating.value = true;
  errorMsg.value = '';
  try {
    const r = await call<{ chat: ChatDetail }>('/chats', { method: 'POST', body: JSON.stringify({ prompt: p, agent_mode: agentMode.value, deep_research: agentMode.value === 'full' && deepResearch.value }) });
    await navigateTo(`/chat/${r.chat.chat_id}`);
  } catch (e) {
    errorMsg.value = (e as Error).message;
  } finally {
    creating.value = false;
  }
}

function logout(): void {
  localStorage.removeItem('atoms.token');
  localStorage.removeItem('atoms.workspace');
  void navigateTo('/login');
}
</script>

<template>
  <div class="shell">
    <aside class="side">
      <div class="brand">Atoms Demo</div>
      <nav class="nav">
        <NuxtLink to="/" class="nav-item active">首页</NuxtLink>
        <NuxtLink to="/explore" class="nav-item">Explore 广场</NuxtLink>
      </nav>
      <div class="side-sec">最近项目</div>
      <NuxtLink v-for="c in chatStore.list.slice(0, 8)" :key="c.chat_id" :to="`/chat/${c.chat_id}`" class="recent">{{ c.title || c.chat_id }}</NuxtLink>
      <p v-if="!chatStore.list.length" class="side-empty">还没有项目，从首页开始。</p>
      <div class="side-foot">
        <button class="upcard" @click="upgrade">升级 Pro（演示）<span>解锁更高并发</span></button>
        <div class="userrow">
          <span class="uavatar">{{ (user?.username ?? '?').slice(0, 1).toUpperCase() }}</span>
          <span class="uname">{{ user?.username }}</span>
          <button class="logout" @click="logout">退出</button>
        </div>
      </div>
    </aside>

    <main class="main">
      <div class="main-top">
        <span v-if="wallet" class="credit-pill">{{ (wallet.balance_quota / 100000).toFixed(2) }} credits</span>
      </div>
      <section class="hero">
        <h2>你今天想创造什么？</h2>
        <form class="create" @submit.prevent="create">
          <textarea
            v-model="prompt"
            rows="3"
            placeholder="描述你的想法，例如：做一个贪食蛇小游戏，方向键控制，有计分和难度…"
            aria-label="项目描述"
            @keydown.enter.exact.prevent="create"
          />
          <div class="create-bar">
            <div class="modes">
              <label><input v-model="agentMode" type="radio" value="lite" /> 单 Agent</label>
              <label><input v-model="agentMode" type="radio" value="full" /> 多 Agent 团队</label>
              <label v-if="agentMode === 'full'"><input v-model="deepResearch" type="checkbox" /> 深度研究</label>
            </div>
            <button type="submit" class="send" :disabled="!prompt.trim() || creating" aria-label="开始构建">{{ creating ? '…' : '↑' }}</button>
          </div>
        </form>
        <div class="chips">
          <button class="chip" @click="prompt = '做一个贪食蛇小游戏，方向键控制，有计分和难度'">贪食蛇</button>
          <button class="chip" @click="prompt = '做一个 2048 游戏，支持键盘和触屏滑动，有计分和最高分记录'">2048</button>
          <button class="chip" @click="prompt = '做一个数据看板，展示销售趋势图表和关键指标卡片'">数据看板</button>
        </div>
        <p v-if="errorMsg" class="err">{{ errorMsg }}</p>
      </section>

      <section class="list">
        <h3>工作区</h3>
        <div class="ws-panel">
          <div class="ws-row">
            <span v-for="m in members" :key="m.user_id" class="member" :title="`${m.email} (${m.role})`">{{ m.username }} · {{ m.role }}</span>
            <button class="link" @click="upgrade">升级 Pro（演示）</button>
          </div>
          <form class="invite" @submit.prevent="invite">
            <input v-model="inviteEmail" type="email" placeholder="邀请邮箱" aria-label="邀请邮箱" />
            <select v-model="inviteRole" aria-label="邀请角色">
              <option value="viewer">viewer</option>
              <option value="editor">editor</option>
              <option value="admin">admin</option>
            </select>
            <button type="submit">邀请</button>
          </form>
          <p v-if="inviteLink" class="muted">邀请链接（演示直接展示）：<a :href="inviteLink">{{ inviteLink }}</a></p>
        </div>

        <h3>我的项目</h3>
        <NuxtLink v-for="c in chatStore.list" :key="c.chat_id" :to="`/chat/${c.chat_id}`" class="item">
          <span class="item-title">{{ c.title || c.chat_id }}</span>
          <span class="item-status" :class="{ working: c.status === 'working' }">{{ c.status === 'working' ? '运行中' : '就绪' }}</span>
        </NuxtLink>
        <p v-if="!chatStore.list.length" class="muted">还没有项目，从上面开始。</p>
      </section>
    </main>
  </div>
</template>

<style scoped>
.shell { display: grid; grid-template-columns: 240px 1fr; height: 100vh; background: var(--bg); }
.side { display: flex; flex-direction: column; background: #0d0e11; border-right: 1px solid var(--border); padding: 16px 12px; overflow-y: auto; }
.brand { font-size: 16px; font-weight: 800; letter-spacing: -.01em; padding: 4px 10px 16px; }
.nav { display: flex; flex-direction: column; gap: 2px; }
.nav-item { color: var(--muted); font-size: 13px; font-weight: 600; padding: 8px 10px; border-radius: 8px; text-decoration: none; }
.nav-item:hover { color: var(--text); background: var(--surface-2); text-decoration: none; }
.nav-item.active { color: var(--text); background: var(--surface-2); }
.side-sec { font-size: 11px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: .06em; margin: 20px 10px 8px; }
.recent { color: var(--muted); font-size: 12.5px; padding: 6px 10px; border-radius: 8px; text-decoration: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.recent:hover { color: var(--text); background: var(--surface-2); text-decoration: none; }
.side-empty { color: var(--muted); font-size: 12px; padding: 6px 10px; }
.side-foot { margin-top: auto; display: flex; flex-direction: column; gap: 10px; padding-top: 16px; }
.upcard { text-align: left; border: 1px solid var(--border); background: var(--surface); border-radius: 10px; padding: 10px 12px; font-size: 13px; font-weight: 700; color: var(--text); display: flex; flex-direction: column; gap: 2px; }
.upcard span { font-size: 11px; font-weight: 500; color: var(--muted); }
.upcard:hover { border-color: var(--primary-border); }
.userrow { display: flex; align-items: center; gap: 8px; padding: 4px 6px; }
.uavatar { width: 26px; height: 26px; border-radius: 50%; background: linear-gradient(135deg, var(--primary), #7c5cff); color: #fff; font-size: 12px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; flex: none; }
.uname { flex: 1; font-size: 12.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.logout { color: var(--muted); font-size: 12px; }
.logout:hover { color: var(--danger); }
.main { overflow-y: auto; padding: 16px 28px 60px; }
.main-top { display: flex; justify-content: flex-end; margin-bottom: 8px; }
.credit-pill { font-size: 12px; font-weight: 600; color: var(--muted); background: var(--surface); border: 1px solid var(--border); border-radius: 999px; padding: 3px 12px; }
.hero { max-width: 720px; margin: 9vh auto 0; text-align: center; }
.hero h2 { margin: 0 0 22px; font-size: 30px; font-weight: 800; letter-spacing: -.02em; }
.create { text-align: left; border: 1px solid var(--border-strong); background: var(--surface-2); border-radius: 16px; padding: 14px 14px 10px; transition: border-color .15s, box-shadow .15s; }
.create:focus-within { border-color: var(--primary-border); box-shadow: 0 0 0 3px rgba(76,141,255,.14); }
.create textarea { width: 100%; border: none; background: transparent; resize: none; font-size: 14.5px; font-family: inherit; color: var(--text); padding: 2px 4px; }
.create textarea:focus { outline: none; }
.create-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-top: 8px; }
.modes { display: flex; gap: 14px; font-size: 12.5px; color: var(--muted); }
.modes label { display: flex; align-items: center; gap: 6px; cursor: pointer; font-weight: 600; }
.send { width: 36px; height: 36px; border-radius: 50%; background: #fff; color: #0a0b0d; font-size: 17px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; flex: none; transition: transform .12s; }
.send:hover:not(:disabled) { transform: scale(1.06); }
.send:disabled { background: var(--border-strong); color: var(--muted); }
.chips { display: flex; gap: 10px; justify-content: center; margin-top: 16px; }
.chip { border: 1px solid var(--border); background: var(--surface); color: var(--muted); border-radius: 999px; padding: 5px 16px; font-size: 12.5px; font-weight: 600; }
.chip:hover { color: var(--text); border-color: var(--primary-border); }
.err { color: var(--danger); font-size: 13px; margin-top: 12px; }
.list { max-width: 720px; margin: 40px auto 0; }
.list h3 { font-size: 12px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: .06em; margin: 22px 0 10px; }
.ws-panel { border: 1px solid var(--border); border-radius: var(--radius); padding: 14px 16px; background: var(--surface); }
.ws-row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 10px; }
.member { font-size: 12px; font-weight: 600; background: var(--bg); border: 1px solid var(--border); border-radius: 999px; padding: 3px 12px; }
.link { background: none; border: none; color: var(--muted); cursor: pointer; font-size: 13px; }
.link:hover { color: var(--primary); }
.invite { display: flex; gap: 8px; }
.invite input { flex: 1; border: 1px solid var(--border); border-radius: 8px; padding: 6px 10px; font-size: 13px; background: var(--bg); color: var(--text); }
.invite select { border: 1px solid var(--border); border-radius: 8px; font-size: 13px; background: var(--bg); color: var(--text); }
.invite button { border: none; background: var(--primary); color: #fff; border-radius: 8px; padding: 6px 16px; cursor: pointer; font-size: 13px; font-weight: 600; }
.item { display: flex; justify-content: space-between; align-items: center; padding: 13px 16px; border: 1px solid var(--border); border-radius: var(--radius); margin-bottom: 10px; text-decoration: none; color: inherit; background: var(--surface); transition: border-color .15s; }
.item:hover { border-color: var(--primary-border); text-decoration: none; }
.item-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; font-size: 14px; }
.item-status { font-size: 11px; font-weight: 700; color: var(--success); background: var(--success-soft); border-radius: 999px; padding: 2px 10px; flex: none; }
.item-status.working { color: var(--warn); background: var(--warn-soft); }
.muted { color: var(--muted); font-size: 13px; }
@media (max-width: 900px) { .shell { grid-template-columns: 1fr; } .side { display: none; } }
</style>
