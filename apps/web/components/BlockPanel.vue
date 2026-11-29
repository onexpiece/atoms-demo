<script setup lang="ts">
import type { TimelineEntry } from '@atoms/protocol';
import { useTimelineStore, useVersionStore, useMessageStore, useChatStore } from '~/stores';

const props = defineProps<{ chatId: string; activeBlock: string; activeFile: string; maximized?: boolean }>();
const emit = defineEmits<{ select: [block: string, file: string]; retryVersion: [version: string]; maximize: [] }>();
const timelineStore = useTimelineStore();
const versionStore = useVersionStore();
const messageStore = useMessageStore();
const chatStore = useChatStore();
const route = useRoute();
const { call } = useApi();

const tabs = ['Editor', 'Terminal', 'Browser-RT', 'Versions'] as const;
const tabLabel: Record<string, string> = { Editor: 'Editor', Terminal: 'Terminal', 'Browser-RT': '预览', Versions: '版本' };
const previewRetry = ref(0);
const previewKey = ref(0);
const previewSource = ref<'dev' | 'latest' | string>('dev');
const waking = ref(false);

/** 生成中的代码实时上屏：Engineer 的 code 消息流式更新驱动编辑器（writeArtifact 前 tool_actions 为空，
 *  原实现编辑器在生成全程空白、代码只能看聊天刷屏——Q7 修复） */
const liveCode = computed<string | null>(() => {
  const msgs = messageStore.messages;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i]!.type === 'code') {
      return msgs[i]!.content.filter((d): d is { insert: string } => 'insert' in d).map((d) => d.insert).join('');
    }
  }
  return null;
});
/** 最新产物文件名（Q9 React 产物模式 src/App.jsx；历史消息回退 index.html） */
const liveArtifact = computed(() => {
  const msgs = messageStore.messages;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i]!.type === 'code') {
      return (msgs[i]!.metadata as { artifact?: string }).artifact ?? 'index.html';
    }
  }
  return 'index.html';
});
const editorFiles = computed(() => {
  const seen = new Map<string, TimelineEntry>();
  for (const e of timelineStore.entries) {
    if (e.block_type === 'Editor' && e.file) seen.set(e.file, e);
  }
  // 流式期间（尚无落盘 timeline）用最新消息合成主文件占位；落盘后以多文件 timeline 为准
  if (liveCode.value !== null && seen.size === 0) {
    seen.set(liveArtifact.value, {
      index: -1, block_type: 'Editor', block_owner: 'engineer',
      file: liveArtifact.value, src_path: liveArtifact.value, is_running: false,
      content: liveCode.value, content_index: null, version: '', created_at: ''
    });
  }
  return [...seen.values()];
});
/** atoms 式可折叠目录树（Q12）：把文件路径聚合成 dir/file 行 */
interface TreeRow { kind: 'dir' | 'file'; path: string; name: string; depth: number }
const collapsed = ref<Set<string>>(new Set());
const treeRows = computed<TreeRow[]>(() => {
  const dirs = new Map<string, { name: string; depth: number; children: string[] }>();
  const files: { path: string; name: string; depth: number }[] = [];
  const ensureDir = (path: string, name: string, depth: number) => {
    if (!dirs.has(path)) dirs.set(path, { name, depth, children: [] });
    return dirs.get(path)!;
  };
  for (const f of editorFiles.value) {
    const parts = f.file.split('/');
    let cur = '';
    for (let i = 0; i < parts.length - 1; i++) {
      const parent = cur;
      cur = cur ? `${cur}/${parts[i]}` : parts[i]!;
      ensureDir(cur, parts[i]!, i);
      if (parent) dirs.get(parent)!.children.push(cur);
    }
    files.push({ path: f.file, name: parts[parts.length - 1]!, depth: parts.length - 1 });
    if (cur) dirs.get(cur)!.children.push(f.file);
  }
  const rows: TreeRow[] = [];
  const walkDir = (path: string) => {
    const d = dirs.get(path)!;
    rows.push({ kind: 'dir', path, name: d.name, depth: d.depth });
    if (collapsed.value.has(path)) return;
    const childDirs = [...new Set(d.children.filter((c) => dirs.has(c)))].sort();
    const childFiles = d.children.filter((c) => !dirs.has(c)).sort();
    for (const cd of childDirs) walkDir(cd);
    for (const cf of childFiles) {
      const f = files.find((x) => x.path === cf)!;
      rows.push({ kind: 'file', path: cf, name: f.name, depth: f.depth });
    }
  };
  const roots = [...dirs.values()].filter((d) => d.depth === 0).map((d) => d.name).sort();
  for (const r of roots) walkDir(r);
  for (const f of files.filter((x) => x.depth === 0).sort((a, b) => a.path.localeCompare(b.path))) {
    rows.push({ kind: 'file', path: f.path, name: f.name, depth: 0 });
  }
  return rows;
});
function toggleDir(path: string) {
  const s = new Set(collapsed.value);
  if (s.has(path)) s.delete(path); else s.add(path);
  collapsed.value = s;
}
const currentFile = computed(() =>
  editorFiles.value.find((f) => f.file === props.activeFile) ?? editorFiles.value[editorFiles.value.length - 1]
);
const terminalEntries = computed(() => timelineStore.entries.filter((e) => e.block_type === 'Terminal'));
const successVersions = computed(() => versionStore.versions.filter((v) => v.build_status === 'success'));
/** 真实落盘产物（tool_actions/timeline）；无产物时预览区给引导文案而不是空白模板页 */
const hasArtifact = computed(() => timelineStore.entries.some((e) => e.block_type === 'Editor'));
const previewPort = Number(useRuntimeConfig().public.previewPort) || 0;
/** 预览/发布产物走独立端口异源入口（ADR-0012）：与主站不同源，生成代码无法读取主站 localStorage 凭据。
 *  previewPort=0 时为 L2 裸 dev 降级形态，保持同源相对路径（devProxy）。 */
const previewOrigin = ref('');
const previewSrc = computed(() =>
  previewSource.value === 'dev'
    ? `${previewOrigin.value}/preview/${props.chatId}/`
    : `${previewOrigin.value}/pub/${props.chatId}/${previewSource.value}/`
);

function selectTab(t: string) {
  emit('select', t, t === 'Editor' ? (currentFile.value?.file ?? '') : '');
}

async function probeAndWake() {
  if (previewSource.value !== 'dev') return;
  // 跨源后无法直接 fetch 预览判活；wake 服务端幂等确保沙箱+dev server 就绪
  waking.value = true;
  await call(`/chats/${props.chatId}/wake`, { method: 'POST' }).catch(() => { previewRetry.value++; });
  previewKey.value++;
  waking.value = false;
}

function refreshPreview() {
  if (previewSource.value === 'dev') void probeAndWake();
  else previewKey.value++;
}

const restoring = ref<string | null>(null);
const restoreError = ref('');
async function restoreVersion(v: string) {
  if (!window.confirm(`恢复 ${v} 到编辑态会覆盖当前编辑内容，确定继续？`)) return;
  restoring.value = v;
  restoreError.value = '';
  try {
    await call(`/chats/${props.chatId}/versions/${v}/restore`, { method: 'POST' });
    const tl = await call<{ data_list: TimelineEntry[] }>(`/chats/${props.chatId}/block-timelines`);
    timelineStore.replaceAll(tl.data_list);
    previewSource.value = 'dev';
    refreshPreview();
  } catch (e) {
    restoreError.value = (e as Error).message;
  } finally {
    restoring.value = null;
  }
}

watch(() => props.activeBlock, (b) => {
  if (b === 'Browser-RT') void probeAndWake();
});
watch(() => route.query.block, (b) => {
  if (typeof b === 'string' && b && b !== props.activeBlock) emit('select', b, props.activeFile);
});
onMounted(() => {
  previewOrigin.value = previewPort ? `${location.protocol}//${location.hostname}:${previewPort}` : '';
  if (props.activeBlock === 'Browser-RT') void probeAndWake();
});
</script>

<template>
  <div class="panel">
    <div class="tabs" role="tablist">
      <button
        v-for="t in tabs" :key="t" role="tab"
        :class="{ active: props.activeBlock === t }"
        :aria-selected="props.activeBlock === t"
        @click="selectTab(t)"
      >{{ tabLabel[t] }}</button>
    </div>

    <div v-if="props.activeBlock === 'Editor'" class="editor">
      <div class="file-list">
        <template v-for="row in treeRows" :key="row.kind + row.path">
          <button
            v-if="row.kind === 'dir'"
            class="tree-dir"
            :style="{ paddingLeft: (8 + row.depth * 12) + 'px' }"
            @click="toggleDir(row.path)"
          >{{ collapsed.has(row.path) ? '▸' : '▾' }} {{ row.name }}</button>
          <button
            v-else
            class="tree-file"
            :class="{ active: currentFile?.file === row.path }"
            :style="{ paddingLeft: (20 + row.depth * 12) + 'px' }"
            @click="emit('select', 'Editor', row.path)"
          >{{ row.name }}</button>
        </template>
        <div v-if="!editorFiles.length" class="empty">暂无文件</div>
      </div>
      <pre class="file-content">{{ currentFile?.content ?? '' }}</pre>
    </div>

    <div v-else-if="props.activeBlock === 'Terminal'" class="terminal">
      <div v-for="e in terminalEntries" :key="e.index" class="term-entry">
        <pre>{{ e.content }}</pre>
        <span v-if="e.is_running" class="running">运行中…</span>
      </div>
      <div v-if="!terminalEntries.length" class="empty">暂无命令</div>
    </div>

    <div v-else-if="props.activeBlock === 'Versions'" class="versions">
      <div v-if="restoreError" class="restore-error">{{ restoreError }}</div>
      <div v-for="v in versionStore.versions" :key="v.version" class="vcard">
        <img v-if="v.cover" :src="previewOrigin + v.cover" :alt="`${v.version} 封面`" class="cover" />
        <div v-else class="cover placeholder">{{ v.version }}</div>
        <div class="vinfo">
          <div class="vhead">
            <strong>{{ v.version }}</strong>
            <span class="vstatus" :class="`bs-${v.build_status}`">{{ { pending: '排队', running: '构建中', success: '已发布', failed: '失败' }[v.build_status] }}</span>
          </div>
          <p class="vsummary">{{ v.summary || '（无摘要）' }}</p>
          <div class="stages">
            <span v-for="s in v.stages" :key="s.stage" class="stage" :class="`ss-${s.status}`">{{ s.stage }}</span>
          </div>
          <div class="vactions">
            <a v-if="v.build_status === 'success'" :href="previewOrigin + v.link" target="_blank" rel="noopener">打开链接</a>
            <button v-if="v.build_status === 'success'" @click="previewSource = v.version; emit('select', 'Browser-RT', '')">切换预览</button>
            <button v-if="v.build_status === 'success'" :disabled="restoring === v.version" @click="restoreVersion(v.version)">{{ restoring === v.version ? '恢复中…' : '恢复' }}</button>
            <button v-if="v.build_status === 'failed'" @click="emit('retryVersion', v.version)">重试</button>
          </div>
        </div>
      </div>
      <div v-if="!versionStore.versions.length" class="empty">还没有发布版本，点击顶栏"发布"。</div>
    </div>

    <div v-else class="preview">
      <template v-if="hasArtifact">
        <ClientOnly>
          <iframe
            :key="previewKey"
            :src="previewSrc"
            title="应用预览"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          />
        </ClientOnly>
        <div class="preview-bar">
          <select v-model="previewSource" aria-label="预览来源" @change="refreshPreview">
            <option value="dev">开发预览</option>
            <option value="latest">latest 发布</option>
            <option v-for="v in successVersions" :key="v.version" :value="v.version">{{ v.version }}</option>
          </select>
          <span class="bar-right">
            <span v-if="waking">沙箱唤醒中…</span>
            <span v-else-if="previewRetry > 0">重试 {{ previewRetry }} 次</span>
            <a :href="previewSrc" target="_blank" rel="noopener">新窗口</a>
            <button @click="emit('maximize')">{{ props.maximized ? '还原' : '最大化' }}</button>
            <button @click="refreshPreview">刷新预览</button>
          </span>
        </div>
      </template>
      <div v-else class="preview-empty">
        <p v-if="chatStore.working">代码生成中，完成后这里会显示应用预览…</p>
        <p v-else>本轮还没有可预览的应用——发送消息让工程师开始或重试，产物写入后此处自动显示。</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.panel { display: flex; flex-direction: column; height: calc(100% - 20px); margin: 10px; background: var(--surface); min-width: 0; border: 1.5px solid var(--primary-border); border-radius: 14px; overflow: hidden; box-shadow: var(--shadow-lg); }
.tabs { display: flex; gap: 6px; padding: 10px 12px; border-bottom: 1px solid var(--border); background: var(--surface); }
.tabs button { color: var(--muted); font-size: 12.5px; font-weight: 600; padding: 5px 14px; border-radius: 999px; border: 1px solid transparent; }
.tabs button:hover { color: var(--text); background: var(--surface-2); }
.tabs button.active { color: #fff; background: var(--primary); border-color: var(--primary); }
.editor { display: flex; flex: 1; min-height: 0; background: var(--code-bg); }
.file-list { width: 220px; border-right: 1px solid #21262d; overflow-y: auto; padding: 8px 6px; background: #161b22; }
.file-list button { display: block; width: 100%; text-align: left; color: var(--muted); padding: 4px 8px; font-size: 12px; font-family: ui-monospace, 'Cascadia Code', Consolas, monospace; border-radius: 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.file-list button:hover { color: var(--code-text); background: #21262d; }
.tree-dir { color: #9da7b3; font-weight: 600; }
.tree-file.active { color: #79c0ff; background: #1f2937; }
.file-content { flex: 1; overflow: auto; margin: 0; padding: 14px 16px; font-size: 12.5px; line-height: 1.65; color: var(--code-text); background: var(--code-bg); font-family: ui-monospace, 'Cascadia Code', Consolas, monospace; }
.terminal { flex: 1; min-height: 0; overflow-y: auto; background: var(--code-bg); color: var(--code-text); padding: 14px 16px; }
.term-entry pre { margin: 0 0 10px; font-size: 12.5px; line-height: 1.6; white-space: pre-wrap; word-break: break-all; font-family: ui-monospace, Consolas, monospace; }
.running { color: var(--warn); font-size: 12px; }
.preview { flex: 1; display: flex; flex-direction: column; min-height: 0; }
.preview-empty { flex: 1; display: flex; align-items: center; justify-content: center; color: var(--muted); font-size: 14px; background: var(--bg); text-align: center; padding: 20px; }
.preview iframe { flex: 1; border: none; width: 100%; background: var(--bg); }
.preview-bar { display: flex; gap: 10px; justify-content: space-between; align-items: center; padding: 8px 12px; border-top: 1px solid var(--border); font-size: 12px; color: var(--muted); background: var(--surface); }
.bar-right { display: flex; gap: 8px; align-items: center; }
.preview-bar a { color: var(--primary); font-weight: 600; text-decoration: none; }
.preview-bar select { border: 1px solid var(--border); border-radius: 8px; padding: 3px 8px; font-size: 12px; background: var(--bg); color: var(--text); }
.preview-bar button { border: 1px solid var(--border); background: var(--surface); color: var(--text); border-radius: 8px; padding: 3px 12px; font-size: 12px; font-weight: 600; }
.preview-bar button:hover { border-color: var(--primary); color: var(--primary); }
.versions { flex: 1; min-height: 0; overflow-y: auto; padding: 16px; background: var(--bg); }
.vcard { display: flex; gap: 14px; border: 1px solid var(--border); border-radius: var(--radius); padding: 12px; margin-bottom: 12px; background: var(--surface); box-shadow: var(--shadow); }
.cover { width: 168px; height: 105px; object-fit: cover; border-radius: 8px; border: 1px solid var(--border); }
.cover.placeholder { display: flex; align-items: center; justify-content: center; background: linear-gradient(135deg, var(--primary), #7c5cff); color: #fff; font-weight: 800; font-size: 22px; }
.vinfo { flex: 1; min-width: 0; }
.vhead { display: flex; gap: 8px; align-items: center; }
.vhead strong { font-size: 15px; }
.vstatus { font-size: 11px; font-weight: 700; border-radius: 999px; padding: 1px 10px; }
.bs-success { color: var(--success); background: var(--success-soft); }
.bs-running, .bs-pending { color: var(--warn); background: var(--warn-soft); }
.bs-failed { color: var(--danger); background: var(--danger-soft); }
.vsummary { font-size: 13px; color: var(--muted); margin: 4px 0 8px; }
.stages { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 8px; }
.stage { font-size: 10.5px; font-weight: 600; border-radius: 4px; padding: 1px 7px; background: var(--bg); border: 1px solid var(--border); color: var(--muted); }
.ss-success { border-color: var(--success-border); color: var(--success); background: var(--success-soft); }
.ss-running { border-color: var(--warn-border); color: var(--warn); background: var(--warn-soft); }
.ss-failed { border-color: var(--danger-border); color: var(--danger); background: var(--danger-soft); }
.vactions { display: flex; gap: 8px; }
.vactions a, .vactions button { font-size: 12px; font-weight: 600; border: 1px solid var(--border); background: var(--surface); border-radius: 8px; padding: 3px 12px; text-decoration: none; color: var(--primary); }
.vactions a:hover, .vactions button:hover { border-color: var(--primary); background: var(--primary-soft); }
.empty { color: var(--muted); font-size: 13px; padding: 14px; }
.restore-error { color: var(--danger); background: var(--danger-soft); border: 1px solid var(--danger-border); border-radius: 8px; padding: 8px 12px; font-size: 13px; margin-bottom: 12px; }
.vactions button:disabled { opacity: .6; cursor: default; }
</style>
