<script setup lang="ts">
import type { ExploreItem } from '@atoms/protocol';

const items = ref<ExploreItem[]>([]);
const err = ref('');

onMounted(async () => {
  const j = await fetch('/api/v1/explore').then((r) => r.json());
  if (j.code === 0) items.value = j.data.data_list;
  else err.value = j.message;
});
</script>

<template>
  <div class="explore">
    <header class="bar">
      <NuxtLink to="/">← 我的项目</NuxtLink>
      <h2>Explore · 公开项目</h2>
    </header>
    <p v-if="err" class="err">{{ err }}</p>
    <div class="grid">
      <NuxtLink v-for="it in items" :key="it.chat_id" :to="`/share/${it.chat_id}`" class="card">
        <strong>{{ it.title || it.chat_id }}</strong>
        <span class="muted">{{ it.owner_name }} · {{ it.version_count }} 个版本</span>
      </NuxtLink>
    </div>
    <p v-if="!items.length && !err" class="muted">还没有公开项目，在工作台点"分享"发布第一个。</p>
  </div>
</template>

<style scoped>
.explore { max-width: 860px; margin: 0 auto; padding: 16px; }
.bar { display: flex; gap: 14px; align-items: center; margin-bottom: 16px; }
.bar a { color: var(--primary); text-decoration: none; font-size: 13px; }
.bar h2 { font-size: 18px; margin: 0; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 12px; }
.card { display: flex; flex-direction: column; gap: 6px; border: 1px solid var(--border); border-radius: 10px; padding: 14px; text-decoration: none; color: inherit; }
.card:hover { border-color: var(--primary); }
.muted { color: var(--muted); font-size: 12px; }
.err { color: var(--danger); }
</style>