// Everything a window can ask for. One table of functions: the window's `api` object is typed from it (see shared/api.ts).
// Arguments come from our own pages only (index.ts checks the sender), still nothing here takes a file path to write to without
// a system dialog, or hands out a stored key.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { asMarkdown, type CardAction, type MeetingOptions, type MeetingQuestion, type PromptOptions, type Utterance } from '../shared/meeting.ts';
import { app, clipboard, desktopCapturer, dialog, shell, type BrowserWindow, type OpenDialogOptions } from 'electron';
import { parse } from 'yaml';
import { findChrome, openExtensionSetup } from '@smartpresales/core/browser/launcher';
import { applyHeal, condense, draftNarration, fromRecording } from '@smartpresales/core/engine/author';
import { autoCheck, type Project } from '@smartpresales/core/engine/checklist';
import { dryRun, stepTargets } from '@smartpresales/core/engine/preflight';
import { reportMarkdown } from '@smartpresales/core/engine/session';
import { checkKeys, listModels, presetOf } from '@smartpresales/core/llm/providers';
import { CATALOG, downloadModel, installed, modelOf, removeModel, sizeOf } from '@smartpresales/core/models/catalog';
import { deleteScript, exportPack, importPack, parseYaml, saveManifest, saveQa, saveScript, toYaml } from '@smartpresales/core/pack/load';
import { allSteps, ScriptSchema, StepSchema, type DemoScript, type PackManifest, type QaFile, type Target } from '@smartpresales/core/pack/schema';
import { SUPPORTED_EXTENSIONS, type SourceInput } from '@smartpresales/core/rag/index';
import { markdownDocx } from '@smartpresales/core/util/docx';
import { RATE } from '../shared/rate.ts';
import type { ProviderConfig, Settings, VoiceChoice } from '../shared/settings.ts';
import { type CustomerInput, type PoolEntry, type SiteInput, type LoginChoice, type LoginInput, type LoginScope } from '../shared/workspace.ts';
import { WorkspaceClient, publicView } from './workspace.ts';
import { crmHandlers } from './crm.ts';
import { exportVideo, type VideoOptions } from './exporter.ts';
import { checklistWorkbook, type TrainingRecord } from './projects.ts';
import { buildSite, removeSiteLead, siteLeads, uploadSite, type SiteOptions } from './publish.ts';
import type { Remote } from './remote.ts';
import { assertBound, directFetch, probeRelay, relayConfig, relayModels, relayPatch, relayTarget, type RelayInput } from './relay.ts';
import type { Runtime, StartDemo } from './runtime.ts';
import { dataDir, paths } from './store.ts';
import type { Updates } from './updates.ts';
import type { VoiceSource } from './voices.ts';

export interface Shell { main: () => BrowserWindow | null; bar: { want(on: boolean): void; size(height: number): void }; remote: Remote; applyHotkeys: () => void; takenHotkeys: () => string[]; updates: Updates }
const SECRET = /^(provider:[\w-]+|pack:[a-z0-9-]+:(password|mcp)|site:token)$/;
const SLUG = /^[a-z0-9][a-z0-9-]*$/;

export function createHandlers(rt: Runtime, sh: Shell) {
  const toast = (level: 'info' | 'success' | 'warning' | 'error', text: string) => rt.emit('toast', { level, text });
  const pick = async (o: OpenDialogOptions) => { const w = sh.main(), r = await (w ? dialog.showOpenDialog(w, o) : dialog.showOpenDialog(o)); return r.canceled ? [] : r.filePaths; };
  const saveAs = async (name: string, data: Uint8Array | string, filter: { name: string; extensions: string[] }) => {
    const w = sh.main(), o = { defaultPath: join(app.getPath('documents'), name.replace(/[\\/:*?"<>|]/g, ' ')), filters: [filter] }, r = await (w ? dialog.showSaveDialog(w, o) : dialog.showSaveDialog(o));
    if (r.canceled || !r.filePath) return '';
    await writeFile(r.filePath, data); return r.filePath;
  };
  const provider = (id: string) => { const p = rt.settings.providers.find((x) => x.id === id); if (!p) throw new Error('服务商不存在'); return p; };
  const target = (o: { id: string; key?: string; baseUrl?: string }) => { const p = provider(o.id), baseUrl = o.baseUrl ?? p.baseUrl; assertBound({ id: p.id, baseUrl }); return { preset: p.preset, baseUrl, fetchFn: p.id.startsWith('relay-') ? directFetch : undefined, apiKey: o.key ?? rt.store.secret('provider:' + p.id) }; };
  const script = (packId: string, id: string) => { const s = rt.packs.get(packId).scripts.find((x) => x.id === id); if (!s) throw new Error('脚本不存在'); return s; };
  const origin = (packId?: string) => (packId ? `user:${packId}` : 'user');
  const mcp = (packId: string) => ({ url: rt.settings.packs[packId]?.mcpUrl || (() => { const m = rt.packs.get(packId).manifest.mcp; return m ? new URL(m.url, rt.packs.baseUrl(packId)).href : ''; })(), key: rt.store.secret(`pack:${packId}:mcp`) });

  return {
    // ── start ──
    async boot() {
      const restricted = rt.restricted;
      const player = restricted ? { ...rt.player.state, phase: 'idle' as const, packId: '', scriptId: '', title: '', section: '', step: null, next: null, subtitle: '', notice: null, qa: null } : rt.player.state;
      const training = restricted ? { ...rt.trainer.state, title: '', exercise: null, results: [], message: '' } : rt.trainer.state;
      return { ...rt.settingsView(), update: sh.updates.view, team: rt.team.view(), selected: rt.selected, packs: rt.packs.summaries(), player, training, browser: rt.browserView(), tasks: restricted ? [] : rt.tasks.list(), version: app.getVersion(), dataDir: restricted ? '' : dataDir(), problem: restricted ? '' : rt.store.problem, remote: this.remoteInfo(), badHotkeys: restricted ? [] : sh.takenHotkeys() };
    },

    // ── team ──
    async teamLogin(o: { url?: string; username: string; password: string }) { const mfa = await rt.team.login(o); return { ...rt.team.view(), mfa }; },
    async teamMfa(code: string) { await rt.team.mfa(code); return rt.team.view(); },
    async teamPassword(old: string, next: string) { await rt.team.password(old, next); return rt.team.view(); },
    async teamLogout() { if (rt.meetings.active) throw new Error('请先结束并保存会议'); await rt.putAway(); await rt.team.logout(); return rt.team.view(); },
    async teamCheck() { await rt.team.retry(); const v = rt.team.view(); if (v.user && !v.online) throw new Error('连不上团队服务器，请检查网络'); return v; },
    async teamLeave() { if (rt.meetings.active) throw new Error('请先结束并保存会议'); await rt.putAway(); await rt.team.leave(); return rt.team.view(); },
    /** The administration pages, in the usual browser: they have a sign-in of their own. */
    async openTeam() { if (rt.team.url) await shell.openExternal(rt.team.url + '/'); },

    // Meetings have their own store. No general path access, upload, hot mic or background capture.
    async meetingStatus() { return rt.meetings.status(); },
    async meetingInfo() {
      const scope = rt.meetings.scope, installed = !!(await rt.voices.localRecognition());
      if (scope !== rt.meetings.scope) throw new Error('客户空间已改变');
      return { status: rt.meetings.status(), history: rt.meetings.store().list(), installed, canVideo: !rt.selected?.browseOnly,
        ai: rt.answerModel()?.id === 'team/answer' ? '团队问答' : rt.answerModel() ? '本机配置的模型' : '本地知识库', protected: rt.protectedNotes };
    },
    async meetingSources() {
      const scope = rt.meetings.scope;
      if (rt.selected?.browseOnly) throw new Error('专属站点不允许屏幕录制');
      const sources = await desktopCapturer.getSources({ types: ['screen','window'], thumbnailSize: { width:0, height:0 } });
      if (scope !== rt.meetings.scope) return [];
      return sources.filter(s => !/蜂元售前智能体|演示控制条|SmartPresales/i.test(s.name)).map(s => ({ id:s.id, name:s.name.slice(0,120) }));
    },
    async meetingStart(o: MeetingOptions, prefs: PromptOptions) { return rt.meetings.start(o, prefs); },
    async meetingPause(id: string, paused: boolean) { rt.meetings.pause(id, paused); },
    async meetingPrefs(id: string, prefs: PromptOptions) { rt.meetings.setPrefs(id, prefs); },
    async meetingPart(id: string, data: Uint8Array) { await rt.meetings.part(id, data); },
    async meetingSpeech(id: string, channel: 'mic' | 'system', at: number, data: Uint8Array, cut = false) { return rt.meetings.speech(id, channel, at, data, cut === true); },
    async meetingVoice(id: string, channel: 'mic' | 'system') { rt.meetings.voice(id, channel); },
    /** Where the customer's words would go, to be shown before somebody switches the automatic help on. */
    async meetingJudge() { await rt.findJudge(); return { by: rt.judge()?.by ?? 'none' as const, name: rt.judge()?.name ?? '' }; },
    async meetingAssist(id: string, on: boolean) { await rt.meetings.setAssist(id, on === true); },
    async meetingPick(id: string, action: CardAction, card?: string) {
      if (!['show', 'pin', 'close', 'ignore', 'stop', 'again'].includes(action)) throw new Error('会议操作无效');
      await rt.meetings.pick(id, action, card);
    },
    async meetingBehind(id: string, count: number) { rt.meetings.behind(id, count); },
    async meetingNotCustomer(id: string) { rt.meetings.notCustomer(id); },
    async meetingAdd(id: string, line: Pick<Utterance,'text'|'role'|'speaker'>) { return rt.meetings.add(id, line); },
    async meetingCorrect(id: string, turn: string, line: Pick<Utterance,'text'|'role'|'speaker'> | null) { return rt.meetings.correct(id, turn, line); },
    async meetingAsk(id: string, o: MeetingQuestion) { return rt.meetings.answer(id, o); },
    async meetingRead(id: string) { return rt.meetings.view(id); },
    async meetingFinish(id: string, failed = false) { return rt.meetings.finish(id, failed); },
    async meetingDelete(id: string) { rt.meetings.delete(id); },
    async meetingCommand(command: 'answer'|'pause'|'finish'|'open'|'begin') {
      if (!['answer','pause','finish','open','begin'].includes(command)) throw new Error('会议操作无效');
      if (command !== 'begin') rt.meetings.require();
      else if (rt.meetings.active) throw new Error('会议已经在记录');
      if (command === 'open') { const w = sh.main(); if (w?.isMinimized()) w.restore(); w?.show(); w?.focus(); }
      rt.emit('meetingCommand', command);
    },
    async meetingExport(id: string, kind: 'media'|'notes'|'internal') {
      const storage = rt.meetings.store(), m = storage.open(id);
      if (rt.meetings.status()?.id === id) throw new Error('请先结束会议');
      const media = kind === 'media', ext = media ? 'webm' : 'md';
      const title = (m.title.replace(/[\\/:*?"<>|]/g, ' ').trim() || '会议') + (kind === 'internal' ? '（内部）' : '');
      const w = sh.main(), o = { defaultPath: join(app.getPath('documents'), title + '.' + ext), filters: [{ name: media ? '会议录制' : kind === 'internal' ? '内部会议记录' : '会议记录', extensions:[ext] }] };
      const r = await (w ? dialog.showSaveDialog(w, o) : dialog.showSaveDialog(o));
      if (r.canceled || !r.filePath) return false;
      if (rt.meetings.scope !== storage.scope) throw new Error('当前账号已变化');
      if (!r.filePath.toLowerCase().endsWith('.' + ext)) throw new Error('请使用 .' + ext + ' 后缀');
      if (media) await copyFile(storage.media(id), r.filePath);
      else await writeFile(r.filePath, '\uFEFF' + asMarkdown(storage.open(id), kind === 'internal'), 'utf8');
      return true;
    },

    // ── workspaces ──
    async workspace() { return publicView(await new WorkspaceClient(rt.team).manifest()); },
    async selectCustomer(id: string, login?: LoginChoice) { return rt.selectCustomer(id, false, login); },
    async openSite(id: string, login?: LoginChoice) { if (!id) throw new Error('请先选择客户'); return rt.selectCustomer(id, true, login); },
    async siteLogins(scope: LoginScope) { return new WorkspaceClient(rt.team).logins(scope); },
    async saveSiteLogin(scope: LoginScope, input: LoginInput) { return new WorkspaceClient(rt.team).saveLogin(scope, input); },
    async removeSiteLogin(scope: LoginScope, login: LoginChoice) { await new WorkspaceClient(rt.team).removeLogin(scope, login); },
    async revealSiteLogin(scope: LoginScope, login: LoginChoice) {
      if (rt.player.active) throw new Error('请先结束演示');
      return new WorkspaceClient(rt.team).reveal(scope, login);
    },
    async knowledgeStatus(check = false) { return rt.knowledgeStatus(check); },
    async siteFilm(save: boolean) {
      const film = rt.film, current = rt.selected;
      if (!film || !current) throw new Error('本机尚未关联讲解视频');
      const client = new WorkspaceClient(rt.team);
      const a = await client.assignment(current.customerId);
      if (a.siteId !== current.siteId || film !== rt.film) throw new Error('站点授权已变更');
      if (!save) {
        const error = await shell.openPath(film);
        if (error) throw new Error('请检查本机视频播放器');
        return true;
      }
      const out = await dialog.showSaveDialog({ title: '导出讲解视频', defaultPath: basename(film), filters: [{ name: 'MP4', extensions: ['mp4'] }] });
      if (out.canceled || !out.filePath) return false;
      client.verify();
      if (film !== rt.film) throw new Error('客户已切换');
      await copyFile(film, out.filePath);
      return true;
    },
    async saveSite(s: SiteInput) { return new WorkspaceClient(rt.team).saveSite(s); },
    async poolAdd(id: string, o: PoolEntry) { await new WorkspaceClient(rt.team).pool(id, o); },
    async saveCustomer(input: CustomerInput) { return new WorkspaceClient(rt.team).saveCustomer(input); },
    async issueWebsite(id: string) { return new WorkspaceClient(rt.team).issue(id); },
    ...crmHandlers(rt, { main: sh.main, pick, saveAs }),
    async publishMaterial(id: string, published: boolean) { await new WorkspaceClient(rt.team).publish(id, published); },
    async downloadMaterial(id: string) {
      const client = new WorkspaceClient(rt.team);
      const { name, bytes } = await client.download(id);
      const w = sh.main(), o = { defaultPath: join(app.getPath('downloads'), name.replace(/[\\/:*?"<>|]/g, ' ')) };
      const r = await (w ? dialog.showSaveDialog(w, o) : dialog.showSaveDialog(o));
      if (r.canceled || !r.filePath) return false;
      client.verify(); await writeFile(r.filePath, bytes); return true;
    },
    async workspaceAsk(question: string, includePage = true) {
      return new WorkspaceClient(rt.team).chat(question, async (pack) => {
        const page = includePage ? await rt.currentPage(question, false, undefined, pack) : undefined;
        const hits = await rt.kb.search(page?.focus ? page.focus + ' ' + question : question, { origin: [rt.portalOrigin(pack)], topK: 4 });
        return [...(page ? [{ title: page.title, text: page.text }] : []), ...hits.map(({ title, focus, text }) => ({ title, text: focus || text }))];
      });
    },

    // ── settings ──
    /** The team address is not among them: it changes by signing in or leaving. */
    async saveSettings({ team: _, ...patch }: Partial<Settings>) { patch.providers?.forEach(assertBound); rt.store.update(patch); if (patch.hotkeys) sh.applyHotkeys(); if (patch.remote) await sh.remote.apply(rt.settings.remote.enabled); return { ...rt.settingsView(), badHotkeys: sh.takenHotkeys(), remote: sh.remote.info() }; },
    async setSecret(name: string, value: string) { if (!SECRET.test(name)) throw new Error('名称不对'); rt.store.setSecret(name, value.trim()); return rt.settingsView(); },
    async checkProvider(o: { id: string; key?: string; baseUrl?: string; model: string }) { return checkKeys(target(o), o.model); },
    async fetchModels(o: { id: string; key?: string; baseUrl?: string }) { return listModels(target(o)); },
    async listRelayModels(o: RelayInput) {
      if (rt.restricted) throw new Error('请使用员工账号登录');
      return relayModels(relayTarget(o, k => rt.store.secret(k)));
    },
    async connectRelay(o: RelayInput) {
      const owner = rt.team.view().user?.id;
      if (rt.restricted || !owner) throw new Error('请使用员工账号登录');
      const t = relayTarget(o, k => rt.store.secret(k)), relay = relayConfig(o, t);
      const timing = await probeRelay(t, relay.model);
      if (rt.restricted || rt.team.view().user?.id !== owner) throw new Error('账号已变更，请重新测试');
      const patch = relayPatch(rt.settings, relay);
      rt.store.keepSecret('provider:' + relay.id, t.apiKey);
      rt.store.update(patch);
      return { id: relay.id, ...timing, ...rt.settingsView() };
    },
    async addProvider(name: string) {
      const id = `custom-${Date.now().toString(36)}`, p: ProviderConfig = { id, preset: 'custom', name: name.trim() || '自定义服务', enabled: true, baseUrl: '', models: [] };
      rt.store.update({ providers: [...rt.settings.providers, p] }); return id;
    },
    async removeProvider(id: string) { if (provider(id).preset !== 'custom') throw new Error('内置的服务商不能删除，可以停用'); rt.store.setSecret('provider:' + id, ''); rt.store.update({ providers: rt.settings.providers.filter((p) => p.id !== id) }); },
    async presetInfo(id: string) { const { models, voices, ...p } = presetOf(id); return p; },

    // ── voices and offline models ──
    async voices(s: VoiceSource) { return rt.voices.list(s); },
    /** `asInDemo`: a step of a script, with its recording if there is one. */
    async previewVoice(c: VoiceChoice, text: string, packId?: string, asInDemo = false) { return rt.preview(c, text, packId, asInDemo === true); },
    async models() { return Promise.all(CATALOG.filter(m => !rt.team.customer || m.kind === 'embed' || m.kind === 'rerank').map(async ({ files, ...m }) => ({ ...m, bytes: files.reduce((n, f) => n + f.size, 0), installed: await installed(paths.models(), modelOf(m.id)!) }))); },
    async downloadModel(id: string) {
      const m = modelOf(id); if (!m || (rt.team.customer && m.kind !== 'embed' && m.kind !== 'rerank')) throw new Error('没有这个模型');
      await rt.tasks.run(`model:${id}`, `下载 ${m.name}`, (t) => downloadModel(paths.models(), m, { signal: t.signal, onProgress: (p) => t.progress(p.done, p.total, `${(p.bytesPerSecond / 1e6).toFixed(1)} MB/秒`) }));
      rt.applyModels();
    },
    async removeModel(id: string) { const m = modelOf(id); if (m) await removeModel(paths.models(), m); rt.applyModels(); },
    async voiceCache() { return rt.speech.size(); },
    async clearVoiceCache() { await rt.speech.clear(); },
    async recognize(wav: Uint8Array) { return rt.recognize(wav); },

    // ── browser ──
    async openBrowser() { await rt.openBrowser(); await rt.focusBrowser(); },
    async closeBrowser() { await rt.closeBrowser(); },
    async browserSetup() {
      const custom = !rt.restricted && rt.settings.browser.chromePath;
      const chrome = custom ? existsSync(custom) : !!await findChrome();
      return { chrome, extension: existsSync(join(rt.files.extensionDir, 'manifest.json')) };
    },
    async getChrome() { await shell.openExternal('https://www.google.com/chrome/'); },
    async chromeInfo() { return rt.settings.browser.chromePath ? { path: rt.settings.browser.chromePath, version: '' } : findChrome(); },
    async pickChrome() { return (await pick({ title: '选择 chrome.exe', properties: ['openFile'], filters: [{ name: 'Chrome', extensions: ['exe'] }] }))[0] ?? ''; },
    async setupExtension() { const r = await openExtensionSetup({ extensionDir: rt.files.extensionDir, chromePath: rt.settings.browser.chromePath || undefined }); clipboard.writeText(r.address); return r; },
    async reloadExtension() { await rt.bridge.reloadExtension(); },

    // ── packs ──
    async packs() { return rt.packs.summaries(); },
    async pack(id: string) { const { pack, issues } = rt.packs.loaded(id); return { manifest: pack.manifest, scripts: pack.scripts, qa: pack.qa, checklists: pack.checklists, dir: pack.dir, knowledge: pack.knowledge.map((f) => basename(f)), issues }; },
    async createPack(o: { id: string; name: string; baseUrl: string; desc?: string }) { await rt.packs.create(o); },
    async removePack(id: string) { if (rt.packs.allows(id)) await rt.demos.drop(id); await rt.packs.remove(id); await rt.kb.removeOrigin(`pack:${id}`); },
    async restorePack(id: string) { await rt.packs.restore(id); void rt.syncKnowledge().catch(() => {}); },
    /** The demos that can be downloaded. Reading the list downloads none of them. */
    async demos() { return rt.demos.list(); },
    async getDemo(id: string, o: { pack?: boolean; voice?: boolean; replace?: boolean }) {
      if (!SLUG.test(id)) throw new Error('没有这个演示');
      await rt.tasks.run(`demo:${id}`, `下载演示“${rt.demos.name(id)}”`, (t) => rt.demos.get(id, o, t));
      if (o.pack) void rt.syncKnowledge().catch(() => {});
    },
    async dropDemoVoice(id: string) { await rt.demos.drop(id); },
    async saveManifest(id: string, m: PackManifest) { await saveManifest(rt.packs.get(id).dir, { ...m, id }); await rt.packs.reload(); void rt.syncKnowledge().catch(() => {}); },
    async saveQa(id: string, q: QaFile) { const saved = await saveQa(rt.packs.get(id).dir, q); rt.packs.noteAnswers(id, saved); await rt.packs.reload(); },
    async importPack() {
      const f = (await pick({ title: '导入产品包', properties: ['openFile'], filters: [{ name: '产品包', extensions: ['spack', 'zip'] }] }))[0]; if (!f) return null;
      const r = await importPack(new Uint8Array(await readFile(f)), paths.packs()); await rt.packs.reload(); void rt.syncKnowledge().catch(() => {});
      return { id: r.pack.manifest.id, name: r.pack.manifest.name, replaced: r.replaced, issues: r.issues.length };
    },
    async exportPack(id: string) { const p = rt.packs.get(id); return saveAs(`${p.manifest.name}-${p.manifest.version}.spack`, await exportPack(p.dir), { name: '产品包', extensions: ['spack'] }); },
    async reloadPacks() { await rt.packs.reload(); void rt.syncKnowledge().catch(() => {}); },
    async openPackDir(id: string) { await shell.openPath(rt.packs.get(id).dir); },
    /** Runs the command the user entered for putting the demo data back. */
    async resetDemo(id: string) {
      if (rt.selected) throw new Error('客户站点禁止重置');
      const r = rt.settings.packs[id]?.reset, m = rt.packs.get(id).manifest.reset;
      if (r?.command) {
        await rt.tasks.run('reset', '重置演示数据', (t) => new Promise<void>((resolve, reject) => {
          const p = spawn(r.command, { shell: true, cwd: r.cwd && existsSync(r.cwd) ? r.cwd : undefined, windowsHide: true }); let tail = '';
          const out = (b: Buffer) => { tail = (tail + b.toString()).slice(-600); }; p.stdout.on('data', out); p.stderr.on('data', out);
          t.signal.addEventListener('abort', () => p.kill(), { once: true }); p.on('error', reject);
          p.on('exit', (c) => (c === 0 ? resolve() : reject(new Error(`重置命令返回 ${c}：${tail.trim().split('\n').slice(-3).join(' ')}`))));
        }));
        return;
      }
      if (!m) throw new Error('还没有设置重置方法。可以在产品包设置里填写重置命令');
      const res = await fetch(new URL(m.url, rt.packs.baseUrl(id)), { method: m.method, ...(m.body === undefined ? {} : { body: JSON.stringify(m.body), headers: { 'content-type': 'application/json' } }), signal: AbortSignal.timeout(120000) });
      if (!res.ok) throw new Error(`重置失败：服务器返回 ${res.status}`);
    },

    // ── scripts ──
    async saveScript(packId: string, s: DemoScript, oldId?: string) { const dir = rt.packs.get(packId).dir, r = await saveScript(dir, s); if (oldId && oldId !== r.id) await deleteScript(dir, oldId); await rt.packs.reload(); return r; },
    async deleteScript(packId: string, id: string) { await deleteScript(rt.packs.get(packId).dir, id); await rt.packs.reload(); },
    async scriptYaml(packId: string, id: string) { return toYaml(script(packId, id)); },
    /** For the text editor: checks YAML and returns the script it describes. */
    async parseScript(text: string) { return parseYaml(ScriptSchema, text, '脚本'); },
    async parseStepPart(what: 'actions' | 'points' | 'check' | 'train', text: string) {
      const s = parseYaml(StepSchema, toYamlDoc({ id: 'x', title: 'x', [what]: parse(text) ?? undefined }), what); return s[what];
    },
    async partYaml(value: unknown) { return value === undefined || (Array.isArray(value) && !value.length) ? '' : toYaml(value); },
    async locate(packId: string, t: Target) { await rt.exclusive('定位', async () => { await rt.openBrowser(); await rt.focusBrowser(); if (!(await rt.bridge.highlight(t, { caption: '在这里' }))) throw new Error('当前页面上找不到这个位置'); setTimeout(() => void rt.bridge.highlight(null).catch(() => {}), 5000); }); },
    /** Performs one step without voice, to look at it. */
    async tryStep(packId: string, scriptId: string, stepId: string) { return rt.exclusive('试这一步', async () => { const p = await rt.ready(packId); await rt.focusBrowser(); return (await dryRun(rt.bridge, p, scriptId, { baseUrl: rt.packs.baseUrl(packId), steps: [stepId] }))[0] ?? null; }); },
    async stepTargets(packId: string, scriptId: string, stepId: string) { const f = allSteps(script(packId, scriptId)).find((x) => x.step.id === stepId); return f ? stepTargets(f.step) : []; },
    async dryRun(packId: string, scriptId: string, keepImages: boolean) { return rt.dry(packId, scriptId, keepImages); },
    async estimateVoice(packId: string, scriptId: string) { return rt.estimateVoice(packId, scriptId); },
    async prepareVoice(packId: string, scriptId: string) { await rt.prepareVoice(packId, scriptId); },
    async startRecording(packId: string, url: string) { await rt.startRecording(packId, url); },
    async stopRecording(packId: string, o: { id: string; title: string; draft: boolean; audience: string }) {
      if (!SLUG.test(o.id)) throw new Error('编号只能用小写字母、数字和短横线');
      const events = await rt.stopRecording(), p = rt.packs.get(packId); let s = fromRecording(events, { id: o.id, title: o.title, baseUrl: rt.packs.baseUrl(packId) }), note = '';
      if (o.draft) try { s = await rt.tasks.run('draft', '起草讲解词', (t) => draftNarration(s, rt.needLlm('write'), { product: p.manifest.name, audience: o.audience, kb: rt.kbFor(packId), signal: t.signal, onProgress: (d, n) => t.progress(d, n) })); }
      catch (e) { note = (e as Error).message; }           // the recording is worth more than the draft: keep it
      await saveScript(p.dir, { ...s, audience: o.audience }); await rt.packs.reload();
      return { id: o.id, steps: allSteps(s).length, note };
    },
    async cancelRecording() { await rt.stopRecording(); },
    async draft(packId: string, scriptId: string, o: { audience: string; onlyEmpty: boolean }) {
      const p = rt.packs.get(packId), s = await rt.tasks.run('draft', '起草讲解词', (t) => draftNarration(script(packId, scriptId), rt.needLlm('write'), { product: p.manifest.name, ...o, kb: rt.kbFor(packId), signal: t.signal, onProgress: (d, n) => t.progress(d, n) }));
      return s;                                               // shown in the editor; saved only when the user says so
    },
    async condense(packId: string, scriptId: string, o: { id: string; title: string; minutes: number; audience: string; focus: string }) {
      if (!SLUG.test(o.id)) throw new Error('编号只能用小写字母、数字和短横线');
      if (rt.packs.get(packId).scripts.some((s) => s.id === o.id)) throw new Error('这个编号已经用过了');
      const p = rt.packs.get(packId), s = await rt.tasks.run('draft', '生成短版脚本', (t) => condense(script(packId, scriptId), rt.needLlm('write'), { ...o, product: p.manifest.name, signal: t.signal, onProgress: (d, n) => t.progress(d, n) }));
      await saveScript(p.dir, s); await rt.packs.reload(); return s.id;
    },
    async applyHeal(packId: string, scriptId: string, stepId: string, action: number, suggestion: Target) { await saveScript(rt.packs.get(packId).dir, applyHeal(script(packId, scriptId), stepId, action, suggestion)); await rt.packs.reload(); },

    // ── demo ──
    async check(packId: string, scriptId?: string) { return rt.checkAll(packId, scriptId); },
    async startDemo(o: StartDemo) { await rt.startDemo(o); },
    /** The same demo from the beginning. */
    async replay() { await rt.replay(); },
    async pause() { rt.player.pause('手动暂停'); },
    async pauseForQuestion() { rt.player.pauseForQuestion(); },
    async resume() { await rt.resume(); },
    async toggle() { if (rt.player.state.phase === 'paused') await rt.resume(); else rt.player.toggle(); },
    async next() { rt.player.next(); }, async prev() { rt.player.prev(); }, async goto(stepId: string) { rt.player.goto(stepId); },
    async stopDemo(id?: number) { await rt.player.stopControl(id); },
    async showPoint(i: number) { await rt.player.showPoint(i); },
    async ask(q: string) { await rt.ask(q, 'console'); },
    async askAudio(wav: Uint8Array, id?: number) { rt.emit('listening', { phase: 'recognizing', level: 0 }); try { await rt.askAudio(wav, id); } finally { rt.emit('listening', { phase: 'off', level: 0 }); } },
    /** The microphone button and hotkey: the talk stops while the question is asked. */
    async listen(on: boolean) { rt.listen(on); },
    async finishListening(id: number) { rt.player.finishPrompt(id); },
    async listening(s: { phase: 'off' | 'recording' | 'recognizing'; level: number }) { rt.emit('listening', s); },
    async showBar(on: boolean) { sh.bar.want(on); },
    async setRate(rate: number) { if (!(rate >= RATE.min && rate <= RATE.max)) throw new Error('语速不对'); rt.store.update({ player: { ...rt.settings.player, rate } }); },
    async barSize(h: number) { sh.bar.size(h); },
    async showMain(page?: string) { const w = sh.main(); w?.show(); w?.focus(); if (page) rt.emit('navigate', page); },

    // ── training ──
    async startTraining(o: { packId: string; scriptId: string; steps?: string[]; learner: string; voice: boolean; projectId?: string; itemId?: string }) {
      const p = await rt.exclusive('准备带练', () => rt.ready(o.packId)); rt.trainingVoice = o.voice; await rt.focusBrowser();
      void rt.trainer.run(p, o.scriptId, { baseUrl: rt.packs.baseUrl(o.packId), learner: o.learner, steps: o.steps }).then(async (r) => {
        if (r.results.length) { const rec: TrainingRecord = { ...r, projectId: o.projectId, itemId: o.itemId }; await rt.projects.addTraining(rec); }
        toast('success', `带练结束：${r.passed}/${r.total} 题做对`);
      }).catch((e) => toast('error', (e as Error).message));
    },
    async trainingHint() { await rt.trainer.hint(); }, async trainingSkip() { rt.trainer.skipOne(); }, async stopTraining() { rt.trainer.stop(); },
    async trainingRecords() { return rt.projects.training(); },

    // ── projects ──
    async projects() { return rt.projects.list(); },
    async saveProject(p: Project) { if (!p.name.trim()) throw new Error('请填写项目名称'); return rt.projects.put(p); },
    async removeProject(id: string) { await rt.projects.remove(id); },
    async autoCheck(id: string) {
      const p = await rt.projects.get(id), c = rt.packs.get(p.packId).checklists.find((x) => x.id === p.checklistId), t = mcp(p.packId);
      if (!c) throw new Error('清单不存在'); if (!t.url) throw new Error('这个产品没有可以核对的接口'); if (!t.key) throw new Error('还没有填写产品的 MCP 密钥，请到产品包设置里填写');
      await autoCheck(c, t, (item, r) => { const x = (p.items[item] ??= { status: 'todo' }); x.auto = { ...r, at: Date.now() }; if (r.ok && (x.status === 'todo' || x.status === 'doing')) { x.status = 'done'; x.doneAt = Date.now(); } });
      return rt.projects.put(p);
    },
    async exportProject(id: string) { const p = await rt.projects.get(id), c = rt.packs.get(p.packId).checklists.find((x) => x.id === p.checklistId); if (!c) throw new Error('清单不存在'); return saveAs(`${p.name}-上线清单.xlsx`, await checklistWorkbook(c, p), { name: 'Excel', extensions: ['xlsx'] }); },

    // ── knowledge ──
    async docs() { return { docs: rt.docs(), stats: rt.kb.stats() }; },
    async addFiles(packId?: string) { const f = await pick({ title: '选择资料', properties: ['openFile', 'multiSelections'], filters: [{ name: '文档', extensions: SUPPORTED_EXTENSIONS.map((x) => x.slice(1)) }] }); return f.length ? rt.addSources(f.map((path) => ({ kind: 'file', path, origin: origin(packId) }))) : []; },
    async addPaths(list: string[], packId?: string) {
      const files: string[] = [];
      for (const p of list.slice(0, 500)) { const s = await stat(p).catch(() => null); if (s?.isFile()) files.push(p); else if (s?.isDirectory()) { for (const d of await readdir(p, { recursive: true, withFileTypes: true })) if (d.isFile() && !d.name.startsWith('~$')) files.push(join(d.parentPath, d.name)); } }
      const ok = files.filter((f) => SUPPORTED_EXTENSIONS.some((x) => f.toLowerCase().endsWith(x))); if (!ok.length) throw new Error('没有可以读取的文档。支持 Word、PDF、PPT、Excel、Markdown、网页和图片');
      return rt.addSources(ok.map((path) => ({ kind: 'file', path, origin: origin(packId) })));
    },
    async addFolder(packId?: string) { const d = await pick({ title: '选择文件夹', properties: ['openDirectory'] }); return d.length ? this.addPaths(d, packId) : []; },
    async addUrl(o: { url: string; depth: number; maxPages: number }, packId?: string) { const url = /^https?:\/\//i.test(o.url) ? o.url : 'https://' + o.url; new URL(url); return rt.addSources([{ kind: 'url', url, depth: o.depth, maxPages: o.maxPages, origin: origin(packId) }], '抓取网页'); },
    /** Notes are files too, so they can be edited and backed up. */
    async addNote(o: { title: string; text: string }, packId?: string) { if (!o.title.trim() || !o.text.trim()) throw new Error('请填写标题和内容'); const dir = join(paths.kb(), 'notes'); await mkdir(dir, { recursive: true }); const f = join(dir, `${o.title.trim().replace(/[\\/:*?"<>|]/g, ' ').slice(0, 60)}.md`); await writeFile(f, `# ${o.title.trim()}\n\n${o.text}\n`); return rt.addSources([{ kind: 'file', path: f, origin: origin(packId) }]); },
    async removeDocs(ids: string[]) {
      const docs = rt.docs().filter(d => !d.origin.startsWith('pack:') && ids.includes(d.id));
      if (docs.length) await rt.kb.remove(docs.map(d => d.id));
    },
    async refreshDocs(ids: string[]) { const d = rt.kb.docs().filter((x) => ids.includes(x.id) && !x.origin.startsWith('release:') && rt.origins().includes(x.origin)); return rt.addSources(d.map((x): SourceInput => (/^https?:/.test(x.uri) ? { kind: 'url', url: x.uri, origin: x.origin } : { kind: 'file', path: x.uri, origin: x.origin })), '更新资料'); },
    async rebuildIndex() { await rt.rebuildVectors(); },
    async search(q: string, packId?: string) { return rt.kbFor(packId).search(q, { topK: 8, debug: true }); },
    async askTest(q: string, packId?: string) { const p = packId ? rt.packs.get(packId) : null; return rt.answererFor(packId).ask(q, { qa: p?.qa, productName: p?.manifest.name, context: { page: await rt.currentPage(q, false, undefined, packId) } }); },
    async openDoc(uri: string) { if (/^https?:/.test(uri)) await shell.openExternal(uri); else if (rt.docs().some((d) => d.uri === uri)) await shell.openPath(uri); },

    // ── records ──
    async sessions() { return rt.sessions.list(); },
    async session(id: string) { return rt.sessions.report(id); },
    async updateSession(id: string, p: { customer?: string; note?: string }) { const m = await rt.sessions.update(id, p); rt.team.edited(id); return m; },
    async removeSession(id: string) { await rt.sessions.remove(id); },
    async summarize(id: string) { const s = await rt.sessions.summarize(id, rt.needLlm('write')); rt.team.edited(id); return s; },
    async exportSession(id: string, kind: 'docx' | 'md') { const r = await rt.sessions.report(id), md = reportMarkdown(r), name = `演示记录-${r.meta.customer || r.meta.title}-${new Date(r.meta.at).toLocaleDateString('sv-SE')}`; return kind === 'md' ? saveAs(name + '.md', md, { name: 'Markdown', extensions: ['md'] }) : saveAs(name + '.docx', await markdownDocx(md), { name: 'Word', extensions: ['docx'] }); },
    async copySession(id: string) { clipboard.writeText(reportMarkdown(await rt.sessions.report(id))); },

    // ── publishing ──
    async exportVideo(o: Omit<VideoOptions, 'out'>) {
      if (rt.selected?.browseOnly) throw new Error('该专属站点请在本地演练环境录制');
      const s = script(o.packId, o.scriptId), w = sh.main(), d = { defaultPath: join(app.getPath('videos'), `${s.title.replace(/[\\/:*?"<>|]/g, ' ')}.mp4`), filters: [{ name: 'MP4 视频', extensions: ['mp4'] }] }, r = await (w ? dialog.showSaveDialog(w, d) : dialog.showSaveDialog(d));
      return r.canceled || !r.filePath ? null : exportVideo(rt, { ...o, out: r.filePath });
    },
    async buildSite(o: SiteOptions) { return buildSite(rt, o); },
    async uploadSite(o: SiteOptions) { return uploadSite(rt, o); },
    async siteLeads() { return siteLeads(rt); },
    async removeSiteLead(id: string) { await removeSiteLead(rt, id); },

    // ── new versions ──
    async updateCheck() { await sh.updates.check(); return sh.updates.view; },
    async updateGet() { await sh.updates.get(); return sh.updates.view; },
    async updateInstall() { await sh.updates.install(); },

    // ── this computer ──
    remoteInfo() { return rt.restricted ? { running: false, urls: [] as string[], clients: 0, error: '' } : sh.remote.info(); },
    async cancelTask(id: string) { if (rt.team.customer && !id.startsWith('model:')) throw new Error('无权取消此任务'); rt.tasks.cancel(id); },
    async openExternal(url: string) { if (/^https:\/\//i.test(url)) await shell.openExternal(url); },
    async openFolder(kind: 'data' | 'logs' | 'file', file?: string) { if (kind === 'file') { if (file && existsSync(file)) shell.showItemInFolder(file); } else await shell.openPath(kind === 'data' ? dataDir() : paths.logs()); },
    async copy(text: string) { clipboard.writeText(text); },
    async sizeOfModels(ids: string[]) { return ids.reduce((n, id) => n + (modelOf(id) ? sizeOf(modelOf(id)!) : 0), 0); },
  };
}
const toYamlDoc = (o: unknown) => JSON.stringify(o);            // JSON is YAML
export type Handlers = ReturnType<typeof createHandlers>;
