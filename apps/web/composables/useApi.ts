import type { Envelope } from '@atoms/protocol';

export function useApi() {
  const config = useRuntimeConfig();
  const token = (): string | null => (import.meta.client ? localStorage.getItem('atoms.token') : null);

  async function call<T>(path: string, init?: RequestInit): Promise<T> {
    const headers: Record<string, string> = { 'content-type': 'application/json', ...(init?.headers as Record<string, string> | undefined) };
    const t = token();
    if (t) headers.authorization = `Bearer ${t}`;
    const ws = import.meta.client ? localStorage.getItem('atoms.workspace') : null;
    if (ws) headers['x-workspace-id'] = ws;
    const res = await fetch(`${config.public.apiBase}${path}`, { ...init, headers });
    const body = (await res.json()) as Envelope<T>;
    if (body.code !== 0) {
      if (body.code === 4401 && import.meta.client) {
        localStorage.removeItem('atoms.token');
        await navigateTo('/login');
      }
      throw new Error(body.message || '请求失败');
    }
    return body.data;
  }

  return { call, token };
}