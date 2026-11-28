<script setup lang="ts">
import type { Message } from '@atoms/protocol';
import MessageItem from '~/components/MessageItem.vue';

const route = useRoute();
const chatId = route.params.id as string;
const chat = ref<{ chat_id: string; title: string; version_count: number } | null>(null);
const messages = ref<Message[]>([]);
const err = ref('');

onMounted(async () => {
  try {
    const r = await fetch(`/api/v1/share/${chatId}`);
    const j = await r.json();
    if (j.code !== 0) throw new Error(j.message);
    chat.value = j.data.chat;
    messages.value = j.data.messages;
  } catch (e) {
    err.value = (e as Error).message;
  }
});

async function remix() {
  if (!localStorage.getItem('atoms.token')) {
    await navigateTo('/login');
    return;
  }
  const ws = localStorage.getItem('atoms.workspace');
  const r = await fetch(`/api/v1/chats/${chatId}/remix`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('atoms.token')}`, 'X-Workspace-Id': ws ?? '' },
    body: '{}'
  }).then((x) => x.json());
  if (r.code === 0) await navigateTo(`/chat/${r.data.chat_id}`);
  else err.value = r.message;
}
</script>

<template>
  <div class="share">
    <header class="bar">
      <NuxtLink to="/explore">Explore</NuxtLink>
      <strong>{{ chat?.title ?? '加载中…' }}</strong>
      <span class="ro">只读分享</span>
      <button @click="remix">Remix 到我的工作区</button>
    </header>
    <p v-if="err" class="err">{{ err }}</p>
    <div class="messages">
      <MessageItem v-for="m in messages" :key="m.id" :message="m" />
      <p v-if="!messages.length && !err" class="muted">加载消息…</p>
    </div>
  </div>
</template>

<style scoped>
.share { max-width: 860px; margin: 0 auto; padding: 16px; }
.bar { display: flex; gap: 12px; align-items: center; padding: 10px 0; border-bottom: 1px solid #d0d7de; }
.bar strong { flex: 1; }
.bar a { color: #0969da; text-decoration: none; font-size: 13px; }
.ro { font-size: 12px; background: #fff8c5; border-radius: 4px; padding: 1px 8px; }
.bar button { border: none; background: #0969da; color: #fff; border-radius: 8px; padding: 6px 14px; cursor: pointer; }
.messages { padding: 12px 0; }
.err { color: #cf222e; }
.muted { color: #8b949e; }
</style>