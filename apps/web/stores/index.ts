import { defineStore } from 'pinia';
import type { ChatDetail, MessagesSync, TimelineEntry, VersionDetail, Wallet } from '@atoms/protocol';
import { mergeTimelineContent } from '@atoms/protocol';

export const useChatStore = defineStore('chat', {
  state: () => ({
    chat: null as ChatDetail | null,
    revision: 0,
    list: [] as ChatDetail[],
    presence: [] as { id: number; username: string }[]
  }),
  getters: {
    working: (s) => s.chat?.status === 'working' || !!s.chat?.active_round
  },
  actions: {
    setChat(c: ChatDetail) {
      this.chat = c;
      this.revision = c.revision;
    },
    applyUpdate(u: { revision: number; status: string; active_round: ChatDetail['active_round'] }) {
      if (!this.chat) return;
      if (u.revision < this.revision) return;
      this.revision = u.revision;
      this.chat = { ...this.chat, status: u.status, active_round: u.active_round };
    },
    setPresence(users: { id: number; username: string }[]) {
      this.presence = users;
    }
  }
});

export const useMessageStore = defineStore('message', {
  state: () => ({
    chatId: '' as string,
    messages: [] as import('@atoms/protocol').Message[],
    loaded: false
  }),
  getters: {
    maxId: (s) => s.messages.reduce((m, x) => Math.max(m, x.id), 0)
  },
  actions: {
    reset(chatId: string) {
      this.chatId = chatId;
      this.loaded = false;
      this.messages = [];
      if (import.meta.client) {
        const uid = localStorage.getItem('atoms.uid') ?? '';
        const cached = sessionStorage.getItem(`atoms.messages.${chatId}.${uid}`);
        if (cached) {
          try { this.messages = JSON.parse(cached); this.loaded = true; } catch { /* ignore */ }
        }
      }
    },
    applySync(sync: MessagesSync) {
      const byId = new Map(this.messages.map((m) => [m.id, m]));
      for (const m of sync.messages) byId.set(m.id, m);
      this.messages = [...byId.values()].sort((a, b) => a.id - b.id);
      this.loaded = true;
      this.cache();
    },
    upsert(m: import('@atoms/protocol').Message) {
      const i = this.messages.findIndex((x) => x.id === m.id);
      if (i >= 0) this.messages[i] = m;
      else this.messages.push(m);
      this.cache();
    },
    patchContent(id: number, content: import('@atoms/protocol').Message['content'], metadata: Record<string, unknown>, actionDatas?: import('@atoms/protocol').ToolAction[], type?: string) {
      const m = this.messages.find((x) => x.id === id);
      if (m) {
        m.content = content;
        m.metadata = { ...m.metadata, ...metadata };
        if (actionDatas) m.action_datas = actionDatas;
        if (type) m.type = type;
        this.cache();
      }
    },
    cache() {
      if (import.meta.client && this.chatId) {
        const uid = localStorage.getItem('atoms.uid') ?? '';
        sessionStorage.setItem(`atoms.messages.${this.chatId}.${uid}`, JSON.stringify(this.messages.slice(-200)));
      }
    }
  }
});

export const useTimelineStore = defineStore('timeline', {
  state: () => ({
    entries: [] as TimelineEntry[]
  }),
  actions: {
    reset() { this.entries = []; },
    replaceAll(entries: TimelineEntry[]) { this.entries = entries; },
    start(entry: TimelineEntry) {
      const i = this.entries.findIndex((e) => e.index === entry.index);
      if (i >= 0) this.entries[i] = entry;
      else this.entries.push(entry);
    },
    content(index: number, chunk: { content: string; content_index: number | null }) {
      const e = this.entries.find((x) => x.index === index);
      if (!e) return;
      const merged = mergeTimelineContent(e, chunk);
      if (merged === null) return;
      e.content = merged;
      if (chunk.content_index !== null) e.content_index = chunk.content_index;
    },
    end(index: number) {
      const e = this.entries.find((x) => x.index === index);
      if (e) e.is_running = false;
    }
  }
});

export const useWalletStore = defineStore('wallet', {
  state: () => ({
    wallet: null as Wallet | null
  }),
  getters: {
    credits: (s) => (s.wallet ? s.wallet.balance_quota / 100000 : 0),
    exhausted: (s) => !!s.wallet && s.wallet.balance_quota <= 0
  },
  actions: {
    set(w: Wallet) { this.wallet = w; }
  }
});

export const useVersionStore = defineStore('version', {
  state: () => ({
    versions: [] as VersionDetail[],
    publishing: false
  }),
  actions: {
    setAll(list: VersionDetail[]) {
      this.versions = list;
      this.publishing = list.some((v) => v.build_status === 'pending' || v.build_status === 'running');
    },
    applyEvent(p: { version: string; link: string | null; build_status: VersionDetail['build_status']; stage: string | null }) {
      const v = this.versions.find((x) => x.version === p.version);
      if (v) {
        v.build_status = p.build_status;
        if (p.link) v.link = p.link;
        if (p.stage) {
          const s = v.stages.find((x) => x.stage === p.stage);
          if (s) s.status = p.build_status === 'failed' ? 'failed' : 'running';
          else v.stages.push({ stage: p.stage as VersionDetail['stages'][number]['stage'], status: 'running', detail: {}, ts: new Date().toISOString() });
        }
      }
      this.publishing = this.versions.some((x) => x.build_status === 'pending' || x.build_status === 'running');
    }
  }
});