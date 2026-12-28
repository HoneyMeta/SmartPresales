// Typed access to the main process. `api.name(...)` calls the function of that name in main/handlers.ts.
import { ElMessage, ElMessageBox } from 'element-plus';
import type { Bridge } from '../../preload/index.ts';
import type { Handlers } from '../../shared/api.ts';
import type { AppEvents, EventName } from '../../shared/events.ts';

declare global { interface Window { smartpresales: Bridge } }
export const bridge = window.smartpresales;

type Api = { [K in keyof Handlers]: (...a: Parameters<Handlers[K]>) => Promise<Awaited<ReturnType<Handlers[K]>>> };
/** Vue's reactive objects cannot be sent between processes. */
const plain = (x: unknown) => (x instanceof Uint8Array || x === undefined || x === null || typeof x !== 'object' ? x : JSON.parse(JSON.stringify(x)));
export const api = new Proxy({} as Api, {
  get: (_t, method: string) => async (...args: unknown[]) => { const r = await bridge.call(method, args.map(plain)); if (!r.ok) throw new Error(r.error); return r.value; },
});

const listeners = new Map<EventName, Set<(d: any) => void>>();
bridge.onEvent((name, data) => { for (const f of listeners.get(name as EventName) ?? []) f(data); });
export function on<K extends EventName>(name: K, f: (d: AppEvents[K]) => void) { const s = listeners.get(name) ?? new Set(); listeners.set(name, s); s.add(f); return () => { s.delete(f); }; }

let view = 0;
/** An outgoing account's notifications must not linger over the next login or shared screen, even as they animate out. */
export function clearNotices() {
  view++;
  document.querySelectorAll<HTMLElement>('.el-message, .el-overlay-message-box').forEach((el) => { el.style.visibility = 'hidden'; });
  ElMessage.closeAll(); ElMessageBox.close();
}
/** Runs something the user asked for and says how it went. Cancelling is not an error. */
export async function attempt<T>(f: () => Promise<T>, done?: string | ((v: T) => string)): Promise<T | undefined> {
  const at = view;
  try { const v = await f(); const m = typeof done === 'function' ? done(v) : done; if (m && at === view) ElMessage.success({ message: m, grouping: true }); return v; }
  catch (e) { const m = (e as Error).message; if (at === view && !/^已取消/.test(m)) ElMessage.error({ message: m, duration: Math.min(9000, 3000 + m.length * 60), showClose: true, grouping: true }); return undefined; }
}
export const bytes = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
export const clock = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
export const when = (t: number) => { const d = new Date(t), today = new Date().toDateString() === d.toDateString(), p = (n: number) => String(n).padStart(2, '0'); return `${today ? '今天' : `${d.getFullYear() === new Date().getFullYear() ? '' : d.getFullYear() + ' 年 '}${d.getMonth() + 1} 月 ${d.getDate()} 日`} ${p(d.getHours())}:${p(d.getMinutes())}`; };
