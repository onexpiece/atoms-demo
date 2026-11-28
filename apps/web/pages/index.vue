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
  <div class="home">
    <header class="top">
      <strong>Atoms Demo</strong>
      <NuxtLink to="/explore" class="explore-link">Explore</NuxtLink>
      <span v-if="user" class="muted">{{ user.username }}</span>
      <button class="link" @click="logout">退出</button>
    </header>

    <section class="hero">
      <h2>你今天想创造什么？</h2>
      <form class="create" @submit.prevent="create">
        <textarea
          v-model="prompt"
          rows="3"
          placeholder="例如：做一个贪食蛇小游戏，方向键控制，有计分和难度…"
          aria-label="项目描述"
          @keydown.enter.exact.prevent="create"
        />
        <button type="submit" :disabled="!prompt.trim() || creating">{{ creating ? '创建中…' : '开始构建' }}</button>
      </form>
      <div class="modes">
        <label><input v-model="agentMode" type="radio" value="lite" /> 单 Agent（lite）</label>
        <label><input v-model="agentMode" type="radio" value="full" /> 多 Agent 团队（full）</label>
        <label v-if="agentMode === 'full'"><input v-model="deepResearch" type="checkbox" /> 深度研究先行</label>
      </div>
      <p v-if="errorMsg" class="err">{{ errorMsg }}</p>
    </section>

    <section class="list">
      <h3>工作区</h3>
      <div class="ws-panel">
        <div class="ws-row">
          <span v-for="m in members" :key="m.user_id" class="member" :title="`${m.email} (${m.role})`">{{ m.username }} · {{ m.role }}</span>
          <span v-if="wallet" class="muted">{{ (wallet.balance_quota / 100000).toFixed(2) }} credits</span>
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
  </div>
</template>

<style scoped>
.home { max-width: 820px; margin: 0 auto; padding: 28px 20px 60px; }
.top { display: flex; gap: 14px; align-items: center; margin-bottom: 36px; }
.top strong { font-size: 17px; font-weight: 800; letter-spacing: -.01em; }
.explore-link { color: var(--primary); text-decoration: none; font-size: 13px; font-weight: 600; border: 1px solid var(--border); background: var(--surface); border-radius: 999px; padding: 3px 14px; }
.explore-link:hover { border-color: var(--primary); }
.top .muted { flex: 1; }
.link { background: none; border: none; color: var(--muted); cursor: pointer; font-size: 13px; }
.link:hover { color: var(--danger); }
.hero { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 28px; box-shadow: var(--shadow); }
.hero h2 { margin: 0 0 16px; font-size: 24px; font-weight: 800; letter-spacing: -.02em; }
.create { display: flex; gap: 12px; }
.create textarea { flex: 1; border: 1px solid var(--border); border-radius: var(--radius); padding: 12px 14px; font-size: 14px; font-family: inherit; resize: vertical; background: var(--bg); transition: border-color .15s, box-shadow .15s; }
.create textarea:focus { outline: none; border-color: var(--primary); box-shadow: 0 0 0 3px rgba(37,99,235,.15); background: #fff; }
.create button { border: none; background: var(--primary); color: #fff; border-radius: var(--radius); padding: 0 24px; cursor: pointer; font-size: 14px; font-weight: 700; box-shadow: var(--shadow); }
.create button:hover:not(:disabled) { background: #1d4ed8; }
.create button:disabled { background: #9ca3af; box-shadow: none; }
.modes { display: flex; gap: 18px; margin-top: 14px; font-size: 13px; color: var(--muted); }
.modes label { display: flex; align-items: center; gap: 6px; cursor: pointer; font-weight: 600; }
.err { color: var(--danger); font-size: 13px; }
.list { margin-top: 32px; }
.list h3 { font-size: 13px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: .06em; margin: 22px 0 10px; }
.ws-panel { border: 1px solid var(--border); border-radius: var(--radius); padding: 14px 16px; background: var(--surface); box-shadow: var(--shadow); }
.ws-row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 10px; }
.member { font-size: 12px; font-weight: 600; background: var(--bg); border: 1px solid var(--border); border-radius: 999px; padding: 3px 12px; }
.invite { display: flex; gap: 8px; }
.invite input { flex: 1; border: 1px solid var(--border); border-radius: 8px; padding: 6px 10px; font-size: 13px; background: var(--bg); }
.invite select { border: 1px solid var(--border); border-radius: 8px; font-size: 13px; background: var(--bg); color: var(--text); }
.invite button { border: none; background: var(--primary); color: #fff; border-radius: 8px; padding: 6px 16px; cursor: pointer; font-size: 13px; font-weight: 600; }
.item { display: flex; justify-content: space-between; align-items: center; padding: 13px 16px; border: 1px solid var(--border); border-radius: var(--radius); margin-bottom: 10px; text-decoration: none; color: inherit; background: var(--surface); box-shadow: var(--shadow); transition: border-color .15s, transform .15s; }
.item:hover { border-color: var(--primary); transform: translateY(-1px); }
.item-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; font-size: 14px; }
.item-status { font-size: 11px; font-weight: 700; color: var(--success); background: #dafbe1; border-radius: 999px; padding: 2px 10px; flex: none; }
.item-status.working { color: var(--warn); background: #fff8c5; }
.muted { color: var(--muted); font-size: 13px; }
</style>
