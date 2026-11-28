<script setup lang="ts">
import type { Message, TaskItem, ToolAction } from '@atoms/protocol';
import ToolCard from './ToolCard.vue';
import TaskCard from './TaskCard.vue';

const props = defineProps<{ message: Message; live?: boolean }>();
const emit = defineEmits<{
  jump: [action: ToolAction];
  patchTask: [messageId: number, taskId: string, patch: { done?: boolean; approved?: boolean }];
  suggest: [text: string];
}>();

const ROLE_META: Record<string, { label: string; avatar: string; color: string }> = {
  user: { label: '我', avatar: '🧑', color: 'var(--muted)' },
  PM: { label: '产品经理', avatar: '📋', color: '#e3b341' },
  Architect: { label: '架构师', avatar: '🏗️', color: 'var(--danger)' },
  Designer: { label: '设计师', avatar: '🎨', color: '#d2a8ff' },
  Engineer: { label: '工程师', avatar: '🛠️', color: 'var(--success)' },
  Tester: { label: '测试工程师', avatar: '🧪', color: 'var(--primary)' },
  Leader: { label: 'Leader', avatar: '🧭', color: '#d2a8ff' },
  Researcher: { label: 'Researcher', avatar: '🔬', color: 'var(--primary)' },
  Analyst: { label: 'Analyst', avatar: '📊', color: '#ffa657' },
  System: { label: '系统', avatar: '⚠️', color: 'var(--danger)' }
};
const meta = computed(() => ROLE_META[props.message.role] ?? { label: props.message.role, avatar: '🤖', color: 'var(--muted)' });
const fullText = computed(() =>
  props.message.content.filter((d): d is { insert: string } => 'insert' in d).map((d) => d.insert).join('')
);
const codeSizeKb = computed(() => (fullText.value.length / 1024).toFixed(1));
const artifactName = computed(() => (props.message.metadata as { artifact?: string }).artifact ?? 'index.html');

/** 角色文档折叠（用户拍板）：处理完的角色输出收成一行摘要，点击展开；正在流式的消息保持展开 */
const COLLAPSIBLE = new Set(['prd', 'arch', 'design', 'test', 'report']);
const collapsible = computed(() => COLLAPSIBLE.has(props.message.type));
const expanded = ref(false);
watch(() => props.live, (v, o) => { if (o && !v) expanded.value = false; });
onMounted(() => { if (props.live) expanded.value = true; });
const preview = computed(() => fullText.value.replace(/\s+/g, ' ').trim().slice(0, 72));
const verdict = computed(() => {
  if (props.message.type !== 'test') return null;
  const m = props.message.content.filter((d): d is { insert: string } => 'insert' in d).map((d) => d.insert).join('').match(/^\s*VERDICT:\s*(PASS|FAIL)/i);
  return m ? m[1]!.toUpperCase() : null;
});
const tasks = computed(() => (props.message.metadata as { tasks?: TaskItem[] }).tasks ?? []);
const suggestions = computed(() => (props.message.metadata as { suggestions?: string[] }).suggestions ?? []);

function actionOf(uuid: string): ToolAction | undefined {
  return props.message.action_datas.find((a) => a.uuid === uuid);
}
</script>

<template>
  <div class="msg" :class="`role-${props.message.role}`">
    <div class="msg-role">
      <span class="avatar" aria-hidden="true">{{ meta.avatar }}</span>
      <span :style="{ color: meta.color }">{{ meta.label }}</span>
      <span v-if="props.message.type === 'report'" class="badge">调研报告</span>
      <span v-if="props.message.type === 'prd'" class="badge">PRD</span>
      <span v-if="props.message.type === 'arch'" class="badge">技术方案</span>
      <span v-if="props.message.type === 'design'" class="badge">交互原型</span>
      <span v-if="props.message.type === 'code'" class="badge">产出 {{ artifactName }}</span>
      <span v-if="props.message.type === 'error'" class="badge bad">执行异常</span>
      <span v-if="verdict" class="badge" :class="verdict === 'PASS' ? 'ok' : 'bad'">VERDICT: {{ verdict }}</span>
    </div>
    <div v-if="props.message.type === 'code'" class="code-card">
      <span class="cc-icon" aria-hidden="true">📄</span>
      <div class="cc-main">
        <div class="cc-title">{{ artifactName }} <span class="cc-size">{{ codeSizeKb }} KB</span></div>
        <div class="cc-hint">代码在右侧编辑器实时显示</div>
      </div>
      <span v-if="!fullText" class="msg-thinking">生成中…</span>
    </div>
    <div v-else-if="props.message.type === 'error'" class="msg-body error-body">
      <span class="msg-text">{{ fullText }}</span>
    </div>
    <div v-else class="msg-body" :class="{ report: props.message.type === 'report' }">
      <button v-if="collapsible" class="fold" type="button" :aria-expanded="expanded" @click="expanded = !expanded">
        <span class="fold-preview">{{ preview || (props.live ? '生成中…' : '（无输出，本轮可能被中断）') }}</span>
        <span class="fold-mark">{{ expanded ? '收起' : '展开' }}</span>
      </button>
      <template v-if="!collapsible || expanded">
        <template v-for="(op, i) in props.message.content" :key="i">
          <span v-if="'insert' in op" class="msg-text">{{ op.insert }}</span>
          <ToolCard
            v-else-if="actionOf(op.action_data.uuid)"
            :action="actionOf(op.action_data.uuid)!"
            @jump="emit('jump', $event)"
          />
        </template>
        <TaskCard
          v-if="tasks.length"
          :tasks="tasks"
          :message-id="props.message.id"
          @patch="(mid, tid, p) => emit('patchTask', mid, tid, p)"
        />
        <span v-if="props.message.role !== 'user' && !fullText && !tasks.length" class="msg-thinking">思考中…</span>
        <div v-if="suggestions.length" class="chips">
          <button v-for="s in suggestions" :key="s" class="chip" @click="emit('suggest', s)">{{ s }}</button>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.msg { margin: 14px 0; }
.msg-role { display: flex; align-items: center; gap: 7px; font-size: 12.5px; font-weight: 700; margin-bottom: 6px; }
.avatar { font-size: 15px; }
.code-card { display: flex; align-items: center; gap: 12px; border: 1px solid var(--border); border-left: 3px solid var(--success); border-radius: 8px; padding: 10px 14px; background: var(--surface); box-shadow: var(--shadow); }
.cc-icon { font-size: 18px; }
.cc-main { flex: 1; min-width: 0; }
.cc-title { font-weight: 700; font-size: 13.5px; font-family: ui-monospace, Consolas, monospace; }
.cc-size { font-weight: 600; font-size: 12px; color: var(--muted); margin-left: 8px; }
.cc-hint { font-size: 12px; color: var(--muted); margin-top: 2px; }
.error-body { border: 1px solid var(--danger-border); border-left: 3px solid var(--danger); border-radius: 8px; padding: 10px 14px; background: var(--danger-soft); }
.fold { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; border: 1px dashed var(--border); background: var(--bg); border-radius: 8px; padding: 6px 12px; margin-bottom: 4px; font-size: 12.5px; color: var(--muted); }
.fold:hover { border-color: var(--primary); color: var(--text); }
.fold-preview { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fold-mark { font-size: 11px; font-weight: 700; white-space: nowrap; }
.badge { font-size: 10.5px; font-weight: 700; background: var(--primary-soft); color: var(--primary); border-radius: 999px; padding: 1px 9px; }
.badge.ok { background: var(--success-soft); color: var(--success); }
.badge.bad { background: var(--danger-soft); color: var(--danger); }
.role-user .msg-body { background: var(--primary-soft); border: 1px solid var(--primary-border); border-radius: 12px; padding: 10px 14px; }
.msg-body.report { border: 1px solid var(--border); border-left: 3px solid var(--primary); border-radius: 8px; padding: 12px 14px; background: var(--surface); box-shadow: var(--shadow); }
.msg-text { white-space: pre-wrap; word-break: break-word; line-height: 1.7; font-size: 14px; }
.msg-thinking { color: var(--muted); font-size: 13px; }
.chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.chip { border: 1px solid var(--border); background: var(--surface); border-radius: 999px; padding: 4px 14px; font-size: 12.5px; font-weight: 600; color: var(--primary); box-shadow: var(--shadow); }
.chip:hover { border-color: var(--primary); background: var(--primary-soft); }
</style>
