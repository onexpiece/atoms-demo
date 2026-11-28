<script setup lang="ts">
import type { TaskItem } from '@atoms/protocol';

const props = defineProps<{ tasks: TaskItem[]; messageId: number }>();
const emit = defineEmits<{ patch: [messageId: number, taskId: string, patch: { done?: boolean; approved?: boolean }] }>();
</script>

<template>
  <div class="task-card" role="group" aria-label="任务清单">
    <div class="task-head">任务清单（勾选将影响后续构建）</div>
    <label v-for="t in props.tasks" :key="t.id" class="task-row">
      <input
        type="checkbox"
        :checked="t.done"
        :aria-label="`任务 ${t.text}`"
        @change="emit('patch', props.messageId, t.id, { done: !t.done })"
      />
      <span :class="{ done: t.done }">{{ t.text }}</span>
      <button
        v-if="!t.approved"
        class="approve"
        :aria-label="`确认任务 ${t.text}`"
        @click.prevent="emit('patch', props.messageId, t.id, { approved: true })"
      >确认</button>
      <span v-else class="approved">已确认</span>
    </label>
  </div>
</template>

<style scoped>
.task-card { border: 1px solid var(--border); border-radius: var(--radius); padding: 12px 14px; margin: 10px 0; background: var(--surface); box-shadow: var(--shadow); }
.task-head { font-size: 12px; font-weight: 700; color: var(--muted); margin-bottom: 8px; letter-spacing: .02em; }
.task-row { display: flex; align-items: flex-start; gap: 10px; padding: 6px 4px; font-size: 13.5px; cursor: pointer; border-radius: 6px; }
.task-row:hover { background: var(--bg); }
.task-row input { margin-top: 3px; }
.task-row span:not(.approved) { flex: 1; text-align: left; line-height: 1.5; }
.task-row .done { text-decoration: line-through; color: var(--muted); }
.approve { margin-left: auto; border: 1px solid var(--border); background: var(--surface); color: var(--muted); border-radius: 999px; font-size: 11px; font-weight: 600; padding: 2px 10px; flex: none; }
.approve:hover { border-color: var(--success); color: var(--success); }
.approved { margin-left: auto; font-size: 11px; font-weight: 700; color: var(--success); flex: none; }
</style>
