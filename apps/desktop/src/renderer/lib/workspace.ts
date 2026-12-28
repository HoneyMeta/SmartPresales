import { onMounted, onUnmounted, ref } from 'vue';
import type { Workspace } from '../../shared/workspace.ts';
import { api } from './api.ts';
import { app, staff } from './state.ts';

export const timeOf = (n: number) => new Date(n).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short', hour12: false });
export const daysFromNow = (days = 30) => new Date(Date.now() + days * 86_400_000).setMilliseconds(0);
export const siteModes = { manual: '沿用网站账号', api: '接口开通', pool: '预置账号池' };

export function workspace(auto = false) {
  const data = ref<Workspace | null>(null), error = ref(''), loading = ref(false), updated = ref(0);
  let seq = 0;
  async function refresh() {
    const id = ++seq; loading.value = true;
    try {
      const w = await api.workspace();
      if (id === seq) { if (staff.value) app.teamAI = w.ai; data.value = w; error.value = ''; updated.value = Date.now(); }
    } catch (e) {
      if (id === seq) { data.value = null; error.value = (e as Error).message; }
    } finally { if (id === seq) loading.value = false; }
  }
  let timer: ReturnType<typeof setInterval> | undefined;
  onMounted(() => {
    void refresh();
    if (auto) { timer = setInterval(refresh, 300_000); window.addEventListener('online', refresh); }
  });
  onUnmounted(() => { seq++; clearInterval(timer); window.removeEventListener('online', refresh); });
  return { data, error, loading, refresh, updated };
}
