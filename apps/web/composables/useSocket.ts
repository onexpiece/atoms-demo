import { io, type Socket } from 'socket.io-client';
import {
  JOIN_ACK_TIMEOUT_MS,
  SocketEvents,
  type ChatDetail,
  type Message,
  type MessagesSync,
  type TimelineEntry
} from '@atoms/protocol';
import { useChatStore, useMessageStore, useTimelineStore, useVersionStore, useWalletStore } from '~/stores';

let socket: Socket | null = null;
const joined = new Set<string>();
const joinedAt = new Map<string, number>();

export function useSocket() {
  const chatStore = useChatStore();
  const messageStore = useMessageStore();
  const timelineStore = useTimelineStore();
  const walletStore = useWalletStore();
  const versionStore = useVersionStore();
  const { call } = useApi();

  function ensure(): Socket | null {
    if (!import.meta.client) return null;
    const token = localStorage.getItem('atoms.token');
    if (!token) return null;
    if (socket) return socket;
    socket = io('/', {
      path: '/socket.io',
      transports: ['websocket'],
      query: { token },
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000
    });
    socket.on(SocketEvents.MSG_CREATE, (p: { chat_id: string; message: Message }) => {
      if (p.chat_id === messageStore.chatId) messageStore.upsert(p.message);
    });
    socket.on(SocketEvents.MSG_UPDATE, (p: { chat_id: string; id: number; content: Message['content']; action_datas?: import('@atoms/protocol').ToolAction[]; metadata: Record<string, unknown>; type?: string }) => {
      if (p.chat_id === messageStore.chatId) messageStore.patchContent(p.id, p.content, p.metadata, p.action_datas, p.type);
    });
    socket.on(SocketEvents.CHAT_UPDATE, (p: { chat_id: string; revision: number; status: string; active_round: ChatDetail['active_round'] }) => {
      if (p.chat_id === chatStore.chat?.chat_id) chatStore.applyUpdate(p);
    });
    socket.on(SocketEvents.TIMELINE_START, (p: { chat_id: string; entry: TimelineEntry }) => {
      if (p.chat_id === chatStore.chat?.chat_id) timelineStore.start(p.entry);
    });
    socket.on(SocketEvents.TIMELINE_CONTENT, (p: { chat_id: string; index: number; content: string; content_index: number | null }) => {
      if (p.chat_id === chatStore.chat?.chat_id) timelineStore.content(p.index, p);
    });
    socket.on(SocketEvents.TIMELINE_END, (p: { chat_id: string; index: number }) => {
      if (p.chat_id === chatStore.chat?.chat_id) timelineStore.end(p.index);
    });
    socket.on(SocketEvents.QUOTA_DAILY_EXHAUSTED, () => {
      void call<import('@atoms/protocol').Wallet>('/wallet').then((w) => walletStore.set(w));
    });
    socket.on(SocketEvents.PRESENCE_UPDATE, (p: { chat_id: string; users: { id: number; username: string }[] }) => {
      if (p.chat_id === chatStore.chat?.chat_id) chatStore.setPresence(p.users);
    });
    const versionEvent = (p: { chat_id: string; version: string; link: string | null; build_status: import('@atoms/protocol').VersionDetail['build_status']; stage: string | null }) => {
      if (p.chat_id !== chatStore.chat?.chat_id) return;
      versionStore.applyEvent(p);
      if (p.build_status === 'success' || p.build_status === 'failed') {
        void call<{ data_list: import('@atoms/protocol').VersionDetail[] }>(`/chats/${p.chat_id}/versions`)
          .then((r) => versionStore.setAll(r.data_list));
        void call<import('@atoms/protocol').Wallet>('/wallet').then((w) => walletStore.set(w));
      }
    };
    socket.on(SocketEvents.VERSION_CREATE, versionEvent);
    socket.on(SocketEvents.VERSION_UPDATE, versionEvent);
    socket.on(SocketEvents.VERSION_COMPLETE, versionEvent);
    socket.on('connect', () => {
      for (const chatId of joined) void join(chatId);
      void reconcile();
    });
    return socket;
  }

  async function join(chatId: string): Promise<boolean> {
    const s = ensure();
    if (!s) return false;
    joined.add(chatId);
    joinedAt.set(chatId, Date.now());
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), JOIN_ACK_TIMEOUT_MS);
      s.emit(SocketEvents.JOIN_CHAT, { chat_id: chatId }, (ack: { ok: boolean; code: number }) => {
        clearTimeout(timer);
        resolve(!!ack?.ok);
      });
    });
  }

  function leave(chatId: string) {
    joined.delete(chatId);
    socket?.emit(SocketEvents.LEAVE_CHAT, { chat_id: chatId });
  }

  /** 对账回路：syncLatestMessages + refreshTimeline + getChat，revision guard，3 次 3s*2^n 退避 */
  async function reconcile(): Promise<void> {
    const chatId = chatStore.chat?.chat_id;
    if (!chatId) return;
    for (let attempt = 0; attempt < 3; attempt++) {
      const captured = chatStore.revision;
      try {
        const [sync, timelines, chat, wallet] = await Promise.all([
          call<MessagesSync>(`/chats/${chatId}/messages?since_id=${messageStore.maxId}`),
          call<{ data_list: TimelineEntry[] }>(`/chats/${chatId}/block-timelines`),
          call<ChatDetail>(`/chats/${chatId}`),
          call<import('@atoms/protocol').Wallet>('/wallet')
        ]);
        if (chatStore.revision > captured && chat.revision < chatStore.revision) return;
        messageStore.applySync(sync);
        timelineStore.replaceAll(timelines.data_list);
        chatStore.setChat(chat);
        walletStore.set(wallet);
        return;
      } catch {
        if (attempt < 2) await new Promise((r) => setTimeout(r, 3000 * 2 ** attempt));
      }
    }
  }

  function disconnect() {
    socket?.disconnect();
    socket = null;
    joined.clear();
  }

  return { ensure, join, leave, reconcile, disconnect, joinedAt };
}