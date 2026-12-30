// What the pages share: a live copy of the main process's state, and which page is open.
import { ElMessage, ElMessageBox } from 'element-plus';
import { computed, reactive } from 'vue';
import type { Result } from '../../shared/api.ts';
import { mayMeet, type AppEvents, type TaskState } from '../../shared/events.ts';
import type { Settings } from '../../shared/settings.ts';
import { api, attempt, clearNotices, on } from './api.ts';
import { resources } from './resources.ts';

type Boot = Result<'boot'>;
export type PageName = 'demo' | 'scripts' | 'knowledge' | 'delivery' | 'records' | 'publish' | 'settings' | 'customers' | 'sites' | 'meeting' | 'questions';
export const app = reactive({} as Boot & { tasks: TaskState[]; ready: boolean; meeting?: AppEvents['meeting']; teamAI?: boolean });
/** Not a customer: staff of a team, or somebody working alone. */
export const staff = computed(() => mayMeet(app.team));
/** Surface the actual assignment before a presentation, without leaking another user's key status. */
export const activeAnswer = computed(() => {
  if (!app.settings.use.answer && app.team.user && staff.value && app.team.online && app.teamAI) return '团队问答';
  const use = app.settings.use.answer, p = app.settings.providers.find(x => x.id === use?.provider);
  if (!p?.enabled || !use || !app.secrets['provider:' + p.id]?.length && !['ollama', 'lmstudio'].includes(p.preset) && !(p.preset === 'custom' && !p.id.startsWith('relay-'))) return '';
  return p.name + ' · ' + use.model;
});
export const nav = reactive({ page: 'demo' as PageName, arg: '', sharing: false });
export const go = (page: PageName, arg = '') => { if (page === 'meeting' && !staff.value) return; if (nav.sharing && page !== 'demo' && page !== 'meeting') return; nav.page = page; nav.arg = arg; };

export async function boot() {
  Object.assign(app, await api.boot(), { ready: true });
  if (app.team.user) go('customers');
  on('meeting', (s) => { if (staff.value) app.meeting = s; });
  on('player', (s) => { app.player = s; });
  on('training', (s) => { app.training = s; });
  on('browser', (s) => { app.browser = s; });
  on('team', (s) => {
    const changed = app.team.user?.id !== s.user?.id || app.team.phase !== s.phase;
    app.team = s;
    if (changed) {
      clearNotices();
      app.meeting = null; app.teamAI = false;
      app.selected = null; app.tasks = []; app.packs = []; nav.sharing = false;
      go(s.user ? 'customers' : 'demo');
      void api.boot().then((b) => { if (app.team.user?.id === b.team.user?.id && app.team.phase === b.team.phase) Object.assign(app, b); });
    }
  });
  on('settings', (s) => { app.settings = s.settings; app.secrets = s.secrets; void api.remoteInfo().then((r) => { app.remote = r; }); });
  on('packs', () => void api.packs().then((p) => { app.packs = p; }));
  on('task', (t) => { const i = app.tasks.findIndex((x) => x.id === t.id); if (t.state === 'running') { if (i < 0) app.tasks.push(t); else app.tasks[i] = t; } else if (i >= 0) app.tasks.splice(i, 1); });
  on('toast', (t) => ElMessage({ type: t.level, message: t.text, duration: 5000, showClose: true, grouping: true }));
  on('update', (v) => { app.update = v; });
  on('navigate', (p) => { const [page, arg] = p.split('/'); go(page as PageName, arg); });
}
/** Saves part of the settings; the new state comes back with the reply. */
export async function setPrivacy(hide:boolean) {
  if (!staff.value || app.settings.hideWhileSharing === hide) return;
  if (!hide && (nav.sharing || app.meeting || app.player.qa) &&
      !await ElMessageBox.confirm('关闭后，共享画面可能显示会议发言、智能体窗口和回答。请先确认已停止共享。','关闭隐蔽模式？',
      {confirmButtonText:'已停止共享，关闭', cancelButtonText:'保持保护', type:'warning', autofocus:false}).then(() => true, () => false)) return;
  if (!staff.value) return;
  await attempt(() => save({ hideWhileSharing:hide }), hide ? '已请求保护控制台和浮窗。建议只共享演示窗口，并检查共享预览。' : '已退出隐蔽模式');
}
export async function save(patch: Partial<Settings>) { const r = await api.saveSettings(patch); app.settings = r.settings; app.secrets = r.secrets; app.remote = r.remote; app.badHotkeys = r.badHotkeys; return r; }
/** Where the speech model is downloaded: people of a team have a window for it that also shows their product documents. */
export const showModels = () => { if (app.team.user) resources.open = true; else go('settings', 'offline'); };
/** The program may be used: without a team, or with somebody of it signed in. */
export const signedIn = computed(() => ['none', 'in'].includes(app.team?.phase));
export const task = (id: string) => computed(() => app.tasks.find((t) => t.id === id));
export const live = computed(() => !!app.player && !['idle', 'finished', 'error'].includes(app.player.phase));
export const usablePacks = computed(() => (app.packs ?? []).filter((p) => !p.error));
/** The product people last worked with, remembered on this computer. */
export const current = reactive({ pack: localStorage.getItem('pack') ?? '' });
export const pickPack = (id: string) => { current.pack = id; localStorage.setItem('pack', id); };
export const currentPack = computed(() => usablePacks.value.find((p) => p.id === current.pack) ?? usablePacks.value[0]);
