<script setup lang="ts">
import type { AuthResult } from '@atoms/protocol';
const { call } = useApi();
const email = ref('');
const password = ref('');
const err = ref('');
const busy = ref(false);

async function submit(): Promise<void> {
  busy.value = true;
  err.value = '';
  try {
    const r = await call<AuthResult>('/auth/register', { method: 'POST', body: JSON.stringify({ email: email.value, password: password.value }) });
    localStorage.setItem('atoms.token', r.token);
    localStorage.setItem('atoms.workspace', String(r.workspaces[0]?.id ?? ''));
    localStorage.setItem('atoms.uid', String(r.user.id));
    await navigateTo('/');
  } catch (e) {
    err.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="card">
    <h2>注册</h2>
    <p class="muted">注册即创建免费工作区与每日 15 积分；用户名自动生成。</p>
    <input v-model="email" type="email" placeholder="邮箱" autocomplete="email" />
    <input v-model="password" type="password" placeholder="密码（至少 8 位）" autocomplete="new-password" />
    <p class="err">{{ err }}</p>
    <button :disabled="busy || !email || password.length < 8" @click="submit">注册</button>
    <p class="muted">已有账号？<NuxtLink to="/login">登录</NuxtLink></p>
  </div>
</template>

<style scoped>
.card { max-width: 400px; margin: 12vh auto; background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 32px; box-shadow: var(--shadow); }
h2 { margin: 0 0 20px; font-size: 22px; font-weight: 800; letter-spacing: -.01em; }
input { display: block; width: 100%; margin: 10px 0; padding: 11px 14px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg); font-size: 14px; transition: border-color .15s, box-shadow .15s; }
input:focus { outline: none; border-color: var(--primary); box-shadow: 0 0 0 3px rgba(76,141,255,.22); background: var(--surface-2); }
button { width: 100%; margin-top: 14px; padding: 11px; border: none; border-radius: var(--radius); background: var(--primary); color: #fff; font-size: 15px; font-weight: 700; box-shadow: var(--shadow); }
button:hover:not(:disabled) { background: var(--primary-strong); }
.err { color: var(--danger); font-size: 13px; min-height: 18px; margin: 6px 0 0; }
.muted { color: var(--muted); font-size: 13px; margin-top: 16px; }
</style>
