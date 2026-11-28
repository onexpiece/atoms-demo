<script setup lang="ts">
import type { AuthResult } from '@atoms/protocol';
const { call } = useApi();
const route = useRoute();
const email = ref('');
const password = ref('');
const err = ref('');
const busy = ref(false);
const access = ref('');

onMounted(() => {
  const fromUrl = route.query.t;
  const saved = localStorage.getItem('atoms.access');
  access.value = typeof fromUrl === 'string' && fromUrl ? fromUrl : saved ?? '';
  if (access.value) localStorage.setItem('atoms.access', access.value);
});

async function submit(): Promise<void> {
  busy.value = true;
  err.value = '';
  try {
    const r = await call<AuthResult>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: email.value, password: password.value, access_token: access.value || undefined })
    });
    localStorage.setItem('atoms.token', r.token);
    localStorage.setItem('atoms.workspace', String(r.workspaces[0]?.id ?? ''));
    localStorage.setItem('atoms.uid', String(r.user.id));
    const invite = route.query.invite;
    if (typeof invite === 'string' && invite) {
      const acc = await call<{ workspace_id: number }>('/invites/accept', { method: 'POST', body: JSON.stringify({ token: invite }) }).catch(() => null);
      if (acc) localStorage.setItem('atoms.workspace', String(acc.workspace_id));
    }
    await navigateTo('/');
  } catch (e) {
    err.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

/** 笔试要求"无需注册即可测试"：评测者一键进入共享演示账号（每日自动重置 100 credits） */
async function demoLogin(): Promise<void> {
  email.value = 'demo@atoms.demo';
  password.value = 'Demo#2026';
  await submit();
}
</script>

<template>
  <div class="card">
    <h2>登录</h2>
    <input v-model="email" type="email" placeholder="邮箱" autocomplete="email" />
    <input v-model="password" type="password" placeholder="密码" autocomplete="current-password" />
    <p class="err">{{ err }}</p>
    <button :disabled="busy || !email || !password" @click="submit">登录</button>
    <button class="demo" v-if="access" :disabled="busy" @click="demoLogin">演示账号一键进入（免注册）</button>
    <p class="muted">没有账号？<NuxtLink to="/register">注册</NuxtLink></p>
  </div>
</template>

<style scoped>
.card { max-width: 400px; margin: 12vh auto; background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 32px; box-shadow: var(--shadow); }
h2 { margin: 0 0 20px; font-size: 22px; font-weight: 800; letter-spacing: -.01em; }
input { display: block; width: 100%; margin: 10px 0; padding: 11px 14px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg); font-size: 14px; transition: border-color .15s, box-shadow .15s; }
input:focus { outline: none; border-color: var(--primary); box-shadow: 0 0 0 3px rgba(76,141,255,.22); background: var(--surface-2); }
button { width: 100%; margin-top: 14px; padding: 11px; border: none; border-radius: var(--radius); background: var(--primary); color: #fff; font-size: 15px; font-weight: 700; box-shadow: var(--shadow); }
button:hover:not(:disabled) { background: var(--primary-strong); }
button.demo { background: var(--surface); color: var(--primary); border: 1.5px solid var(--primary); box-shadow: none; }
button.demo:hover:not(:disabled) { background: var(--primary-soft); }
.err { color: var(--danger); font-size: 13px; min-height: 18px; margin: 6px 0 0; }
.muted { color: var(--muted); font-size: 13px; margin-top: 16px; }
</style>
