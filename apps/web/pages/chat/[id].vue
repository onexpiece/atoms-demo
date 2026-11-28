<script setup lang="ts">
import type { ChatDetail, MessagesSync, TimelineEntry, ToolAction, VersionDetail, Wallet } from '@atoms/protocol';
import MessageItem from '~/components/MessageItem.vue';
import BlockPanel from '~/components/BlockPanel.vue';
import { useChatStore, useMessageStore, useTimelineStore, useVersionStore, useWalletStore } from '~/stores';

const route = useRoute();
const router = useRouter();
const chatId = route.params.id as string;
const { call } = useApi();
const { join, leave, reconcile, ensure } = useSocket();
const chatStore = useChatStore();
const messageStore = useMessageStore();
const timelineStore = useTimelineStore();
const walletStore = useWalletStore();
const versionStore = useVersionStore();

const input = ref('');
const sending = ref(false);
const errorMsg = ref('');
const activeBlock = ref(typeof route.query.block === 'string' ? route.query.block : 'Editor');
const activeFile = ref('');
const panelMax = ref(false);
const listEl = ref<HTMLElement | null>(null);

const working = computed(() => chatStore.working);
const exhausted = computed(() => walletStore.exhausted);

async function loadAll() {
  const [chat, sync, tl, wallet, versions] = await Promise.all([
    call<ChatDetail>(`/chats/${chatId}`),
    call<MessagesSync>(`/chats/${chatId}/messages`),
    call<{ data_list: TimelineEntry[] }>(`/chats/${chatId}/block-timelines`),
    call<Wallet>('/wallet'),
    call<{ data_list: VersionDetail[] }>(`/chats/${chatId}/versions`)
  ]);
  chatStore.setChat(chat);
  messageStore.applySync(sync);
  timelineStore.replaceAll(tl.data_list);
  walletStore.set(wallet);
  versionStore.setAll(versions.data_list);
}

async function publish() {
  errorMsg.value = '';
  try {
    await call(`/chats/${chatId}/publish`, { method: 'POST', body: JSON.stringify({}) });
    selectBlock('Versions', '');
    const r = await call<{ data_list: VersionDetail[] }>(`/chats/${chatId}/versions`);
    versionStore.setAll(r.data_list);
  } catch (e) {
    errorMsg.value = (e as Error).message;
  }
}

async function fork() {
  errorMsg.value = '';
  try {
    const r = await call<{ chat: ChatDetail }>(`/chats/${chatId}/fork`, { method: 'POST', body: JSON.stringify({}) });
    await navigateTo(`/chat/${r.chat.chat_id}`);
  } catch (e) {
    errorMsg.value = (e as Error).message;
  }
}

async function retryVersion(v: string) {
  await call(`/chats/${chatId}/versions/${v}/retry`, { method: 'POST' }).catch((e) => { errorMsg.value = (e as Error).message; });
}

async function patchTask(messageId: number, taskId: string, patch: { done?: boolean; approved?: boolean }) {
  await call(`/chats/${chatId}/messages/${messageId}/tasks`, { method: 'PATCH', body: JSON.stringify({ task_id: taskId, ...patch }) })
    .catch((e) => { errorMsg.value = (e as Error).message; });
}

function suggest(text: string) {
  input.value = text;
}

const ROLES = ['Leader', 'Researcher', 'PM', 'Architect', 'Engineer', 'Analyst'];
const showMentions = computed(() => input.value.startsWith('@') && !input.value.includes(' '));
function pickRole(r: string) {
  input.value = `@${r} `;
}

const shareUrl = ref('');
async function toggleShare() {
  const r = await call<{ access_mode: string; share_url: string }>(`/chats/${chatId}/share`, { method: 'POST' })
    .catch((e) => { errorMsg.value = (e as Error).message; return null; });
  if (r) shareUrl.value = r.access_mode === 'public' ? location.origin + r.share_url : '';
}
async function upgrade() {
  const r = await call<{ wallet: Wallet }>('/billing/upgrade', { method: 'POST', body: JSON.stringify({ plan: 'pro' }) })
    .catch((e) => { errorMsg.value = (e as Error).message; return null; });
  if (r) walletStore.set(r.wallet);
}

async function send() {
  const content = input.value.trim();
  if (!content || sending.value || exhausted.value) return;
  sending.value = true;
  errorMsg.value = '';
  try {
    await call(`/chats/${chatId}/messages`, { method: 'POST', body: JSON.stringify({ content }) });
    input.value = '';
    await reconcile();
  } catch (e) {
    errorMsg.value = (e as Error).message;
  } finally {
    sending.value = false;
  }
}

async function stop() {
  const round = chatStore.chat?.active_round;
  if (!round) return;
  await call(`/runs/${round.round_id}/stop`, { method: 'POST' }).catch(() => undefined);
}

function jump(action: ToolAction) {
  activeBlock.value = action.block_type === 'Terminal' ? 'Terminal' : 'Editor';
  activeFile.value = action.file;
  void router.replace({ query: { ...route.query, block: activeBlock.value } });
}

function selectBlock(block: string, file: string) {
  activeBlock.value = block;
  activeFile.value = file;
  void router.replace({ query: { ...route.query, block } });
}

// 贴底跟随：新增消息与流式内容增长都跟随滚动；用户上翻阅读（距底 >80px）时不打扰
const nearBottom = () => {
  const el = listEl.value;
  return !!el && el.scrollHeight - el.scrollTop - el.clientHeight < 80;
};
const scrollToBottom = () => { const el = listEl.value; if (el) el.scrollTop = el.scrollHeight; };
watch(() => messageStore.messages.length, () => { if (nearBottom()) nextTick(scrollToBottom); });
watch(() => messageStore.messages.reduce((n, m) => n + m.content.reduce((k, op) => k + ('insert' in op ? op.insert.length : 0), 0), 0), () => { if (nearBottom()) nextTick(scrollToBottom); });

// 非工作态触发对账（推送+拉取双通道，rules/frontend 强制）
watch(working, (w, prev) => {
  if (prev && !w) void reconcile();
});

onMounted(async () => {
  if (!localStorage.getItem('atoms.token')) {
    await navigateTo('/login');
    return;
  }
  messageStore.reset(chatId);
  timelineStore.reset();
  ensure();
  await loadAll();
  await join(chatId);
});

onBeforeUnmount(() => leave(chatId));
</script>

<template>
  <div class="workbench" :class="{ max: panelMax }">
    <div class="left">
      <header class="bar">
        <NuxtLink to="/" class="back" aria-label="返回列表">←</NuxtLink>
        <span class="title">{{ chatStore.chat?.title ?? '加载中…' }}</span>
        <span class="status" :class="{ working }">{{ working ? '运行中' : '就绪' }}</span>
        <span class="presence" aria-label="在线成员">
          <span v-for="u in chatStore.presence" :key="u.id" class="pavatar" :title="u.username">{{ u.username.slice(0, 1).toUpperCase() }}</span>
        </span>
        <span class="balance" :class="{ exhausted }">{{ walletStore.credits.toFixed(2) }} credits</span>
        <button class="fork" @click="toggleShare">{{ shareUrl ? '取消分享' : '分享' }}</button>
        <button v-if="working" class="stop" @click="stop">停止</button>
        <button v-else class="publish" :disabled="exhausted || versionStore.publishing" @click="publish">
          {{ versionStore.publishing ? '发布中…' : '发布' }}
        </button>
        <button class="fork" @click="fork">Fork</button>
      </header>

      <div ref="listEl" class="messages">
        <MessageItem
          v-for="(m, i) in messageStore.messages" :key="m.id" :message="m"
          :live="i === messageStore.messages.length - 1 && working"
          @jump="jump" @patch-task="patchTask" @suggest="suggest"
        />
        <div v-if="!messageStore.loaded" class="loading">加载消息…</div>
      </div>

      <div v-if="shareUrl" class="share-bar">公开链接：<a :href="shareUrl" target="_blank" rel="noopener">{{ shareUrl }}</a>（免登录只读）</div>
      <div v-if="exhausted" class="quota-bar">
        积分已耗尽，明日免费额度重置后可继续。
        <button class="upgrade" @click="upgrade">升级 Pro（演示）</button>
      </div>
      <div v-if="errorMsg" class="error-bar">{{ errorMsg }}</div>
      <form class="composer" @submit.prevent="send">
        <div v-if="showMentions" class="mentions" role="listbox" aria-label="选择角色">
          <button v-for="r in ROLES" :key="r" type="button" @click="pickRole(r)">@{{ r }}</button>
        </div>
        <textarea
          v-model="input"
          rows="2"
          placeholder="描述你想构建或修改的内容…"
          :disabled="exhausted"
          aria-label="消息输入"
          @keydown.enter.exact.prevent="send"
        />
        <div class="composer-bar">
          <span class="composer-hint">Enter 发送</span>
          <button type="submit" class="send" :disabled="!input.trim() || sending || exhausted" aria-label="发送">↑</button>
        </div>
      </form>
    </div>

    <BlockPanel
      :chat-id="chatId" :active-block="activeBlock" :active-file="activeFile" :maximized="panelMax"
      @select="selectBlock" @retry-version="retryVersion" @maximize="panelMax = !panelMax"
    />
  </div>
</template>

<style scoped>
.workbench { display: grid; grid-template-columns: minmax(380px, 44%) 1fr; grid-template-rows: minmax(0, 1fr); height: 100vh; overflow: hidden; background: var(--bg); }
.workbench.max { grid-template-columns: 1fr; }
.workbench.max .left { display: none; }
.left { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--surface); border-right: 1px solid var(--border); }
.bar { display: flex; align-items: center; gap: 10px; padding: 12px 18px; border-bottom: 1px solid var(--border); background: var(--surface); }
.back { text-decoration: none; color: var(--muted); font-size: 18px; line-height: 1; padding: 4px; border-radius: 6px; }
.back:hover { background: var(--bg); color: var(--text); }
.title { font-weight: 650; font-size: 14px; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.status { font-size: 12px; font-weight: 600; color: var(--success); background: var(--success-soft); border-radius: 999px; padding: 2px 10px; white-space: nowrap; }
.status.working { color: var(--warn); background: var(--warn-soft); }
.presence { display: flex; gap: 3px; }
.pavatar { width: 24px; height: 24px; border-radius: 50%; background: linear-gradient(135deg, #6366f1, #8b5cf6); color: #fff; font-size: 11px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; border: 2px solid var(--bg); box-shadow: 0 0 0 1px var(--border); }
.balance { font-size: 12px; font-weight: 600; color: var(--muted); background: var(--bg); border: 1px solid var(--border); border-radius: 999px; padding: 2px 10px; white-space: nowrap; }
.balance.exhausted { color: var(--danger); background: var(--danger-soft); border-color: var(--danger-border); }
.stop { border: 1px solid var(--danger-border); color: var(--danger); background: var(--danger-soft); border-radius: 8px; padding: 4px 12px; font-size: 12px; font-weight: 600; }
.stop:hover { background: var(--danger-soft); }
.publish { border: none; background: var(--primary); color: #fff; border-radius: 8px; padding: 5px 14px; font-size: 12px; font-weight: 600; box-shadow: var(--shadow); }
.publish:hover:not(:disabled) { background: var(--primary-strong); }
.publish:disabled { background: var(--muted); box-shadow: none; }
.fork { border: 1px solid var(--border); background: var(--surface); color: var(--text); border-radius: 8px; padding: 4px 12px; font-size: 12px; font-weight: 600; }
.fork:hover { border-color: var(--primary); color: var(--primary); }
.messages { flex: 1; min-height: 0; overflow-y: auto; padding: 18px 20px; }
.loading { color: var(--muted); font-size: 13px; }
.quota-bar { background: var(--warn-soft); border-top: 1px solid var(--warn-border); padding: 10px 18px; font-size: 13px; color: #4d3800; display: flex; align-items: center; }
.upgrade { border: none; background: var(--success); color: #fff; border-radius: 8px; padding: 4px 12px; font-size: 12px; font-weight: 600; margin-left: 10px; }
.share-bar { background: var(--primary-soft); border-top: 1px solid var(--primary-border); padding: 8px 18px; font-size: 12px; color: #1e40af; }
.share-bar a { font-weight: 600; }
.error-bar { background: var(--danger-soft); border-top: 1px solid var(--danger-border); color: var(--danger); padding: 8px 18px; font-size: 13px; }
.composer { display: flex; flex-direction: column; margin: 12px 16px 14px; padding: 10px 12px 8px; border: 1px solid var(--border-strong); border-radius: 14px; background: var(--surface-2); position: relative; transition: border-color .15s, box-shadow .15s; }
.composer:focus-within { border-color: var(--primary-border); box-shadow: 0 0 0 3px rgba(76, 141, 255, .14); }
.composer textarea { resize: none; border: none; background: transparent; padding: 2px 4px; font-size: 14px; font-family: inherit; color: var(--text); }
.composer textarea:focus { outline: none; }
.composer-bar { display: flex; align-items: center; justify-content: space-between; padding: 4px 2px 0; }
.composer-hint { font-size: 11px; color: var(--muted); }
.send { width: 32px; height: 32px; border-radius: 50%; background: #fff; color: #0a0b0d; font-size: 16px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; transition: transform .12s, opacity .12s; }
.send:hover:not(:disabled) { transform: scale(1.06); }
.send:disabled { background: var(--border-strong); color: var(--muted); }
.mentions { position: absolute; bottom: calc(100% + 6px); left: 0; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 8px; display: flex; gap: 6px; flex-wrap: wrap; box-shadow: var(--shadow); z-index: 10; }
.mentions button { border: 1px solid var(--border); background: var(--bg); color: var(--text); border-radius: 999px; font-size: 12px; font-weight: 600; padding: 3px 12px; }
.mentions button:hover { border-color: var(--primary); color: var(--primary); background: var(--primary-soft); }
@media (max-width: 900px) {
  .workbench { grid-template-columns: 1fr; grid-template-rows: minmax(0, 1fr) minmax(0, 1fr); }
}
</style>