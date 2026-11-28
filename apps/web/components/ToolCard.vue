<script setup lang="ts">
import type { ToolAction } from '@atoms/protocol';

const props = defineProps<{ action: ToolAction }>();
const emit = defineEmits<{ jump: [action: ToolAction] }>();

const label: Record<string, string> = {
  editor_write: '写入文件',
  editor_read: '读取文件',
  editor_edit_file_by_replace: '替换编辑',
  editor_append_file: '追加文件',
  terminal_run_command: '执行命令',
  browsertool_take_screenshot: '截图',
  browser_goto: '浏览',
  deployer_deploy_to_public: '发布'
};
const statusText = { running: '执行中', success: '成功', failed: '失败' } as const;
</script>

<template>
  <button
    class="tool-card"
    :class="`st-${props.action.status}`"
    :aria-label="`${label[props.action.command_name] ?? props.action.command_name} ${props.action.file} ${statusText[props.action.status]}`"
    @click="emit('jump', props.action)"
  >
    <span class="tool-icon">{{ props.action.block_type === 'Terminal' ? '▶' : '📄' }}</span>
    <span class="tool-name">{{ label[props.action.command_name] ?? props.action.command_name }}</span>
    <span v-if="props.action.file" class="tool-file">{{ props.action.file }}</span>
    <span class="tool-status" :class="`st-${props.action.status}`">{{ statusText[props.action.status] }}</span>
  </button>
</template>

<style scoped>
.tool-card {
  display: inline-flex; align-items: center; gap: 6px;
  border: 1px solid var(--border, var(--border)); border-radius: 8px;
  padding: 4px 10px; margin: 4px 6px 4px 0; background: var(--card-bg, var(--surface-2));
  cursor: pointer; font-size: 12px; max-width: 100%;
}
.tool-card:hover { border-color: var(--primary); }
.tool-file { font-family: monospace; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 220px; }
.tool-status.st-running { color: var(--warn); }
.tool-status.st-success { color: var(--success); }
.tool-status.st-failed { color: var(--danger); }
</style>