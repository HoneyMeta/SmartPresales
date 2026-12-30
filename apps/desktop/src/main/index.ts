// Program start: one instance, windows, shortcuts, and the single channel the windows use to reach the runtime.
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, powerSaveBlocker, protocol, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { setPdfjsDir, setVecExtensionPath } from '@smartpresales/core/rag/index';
import type { AppEvents, EventName } from '../shared/events.ts';
import { meetingCapture } from './meeting-capture.ts';
import { WindowAudio } from './audio.ts';
import { demoFolder } from './demos.ts';
import { createHandlers, type Handlers } from './handlers.ts';
import { Log } from './log.ts';
import { followSystemProxy } from './net.ts';
import { Remote } from './remote.ts';
import { Runtime } from './runtime.ts';
import { dataDir, paths, Store } from './store.ts';
import { installedCopy, updateEngine } from './update-engine.ts';
import { Updates } from './updates.ts';
import { Bar, mainWindow, load, ours } from './windows.ts';

declare const __UPDATE_FEED__: string;

const here = fileURLToPath(new URL('.', import.meta.url));
/** Files next to the program: outside the archive when packaged, in the repository during development. */
const res = (name: string, dev: string) => (app.isPackaged ? join(process.resourcesPath, name) : join(here, '../../../..', dev));
const unpacked = (p: string) => p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');

/** What the window may ask for before somebody has signed in to the team. */
const SIGNED_OUT = new Set<keyof Handlers>(['boot', 'packs', 'remoteInfo', 'teamLogin', 'teamMfa', 'teamPassword', 'teamLogout', 'teamCheck', 'barSize', 'listening', 'updateCheck', 'updateGet', 'updateInstall']);
const CUSTOMER = new Set<keyof Handlers>(['updateCheck', 'updateGet', 'updateInstall', 'boot', 'packs', 'remoteInfo', 'teamPassword', 'teamLogout', 'teamCheck', 'openSite', 'workspace', 'workspaceAsk', 'downloadMaterial', 'closeBrowser', 'siteLogins', 'revealSiteLogin', 'knowledgeStatus', 'browserSetup', 'getChrome', 'models', 'downloadModel', 'cancelTask']);
const PORTAL_EVENTS = new Set<EventName>(['team', 'packs', 'settings', 'update']);

protocol.registerSchemesAsPrivileged([{ scheme: 'spmeeting', privileges: { standard: true, secure: true, stream: true } }]);
app.setName('SmartPresales');
if (process.env.SMARTPRESALES_DATA) { mkdirSync(join(dataDir(), 'electron'), { recursive: true }); app.setPath('userData', join(dataDir(), 'electron')); }
if (!app.requestSingleInstanceLock()) app.quit();
else void app.whenReady().then(main).catch((e) => { dialog.showErrorBox('蜂元售前智能体没有启动成功', (e as Error).stack ?? String(e)); app.exit(1); });

async function main() {
  mkdirSync(dataDir(), { recursive: true });
  const store = new Store(), log = new Log(paths.logs(), (s) => store.clean(s));
  log.write(`启动 ${app.getVersion()}，Electron ${process.versions.electron}，Chromium ${process.versions.chrome}`);
  followSystemProxy(log.write);
  process.on('uncaughtException', (e) => log.write('未处理的错误：' + (e.stack ?? e))); process.on('unhandledRejection', (e) => log.write('未处理的错误：' + ((e as Error)?.stack ?? e)));
  if (app.isPackaged) { setPdfjsDir(res('pdfjs', '')); const vec = join(process.resourcesPath, 'app.asar.unpacked/node_modules/sqlite-vec-windows-x64/vec0.dll'); if (existsSync(vec)) setVecExtensionPath(vec); }

  let win: BrowserWindow | null = null;
  let quitAfterSaving = false, hasBar = false, conceal = false;
  const bar = new Bar({ hidden: () => !!rt?.protectedNotes, place: () => store.settings.barAt, moved: (barAt) => { store.update({ barAt }); } });
  let rt: Runtime;
  const protect = () => {
    const hidden = !!rt?.protectedNotes;
    if (!win || win.isDestroyed() || hidden === conceal) return;
    conceal = hidden;
    win.setContentProtection(hidden); bar.protect();
    rt.player.hidePublicReply();
    if (!hidden && rt.meetings.active) {
      try {
        const s = rt.meetings.require().state;
        rt.meetings.setPrefs(s.id, {context:s.context,page:s.page});
      } catch { rt.meetings.checkAccess(); }
    }
  };
  const showControls = () => {
    const wanted = !rt.restricted && (rt.meetings.active || (rt.player.state.phase !== 'idle' && store.settings.showBar));
    if (hasBar !== wanted) { hasBar = wanted; bar.want(wanted); }
  };
  const emit = <K extends EventName>(name: K, data: AppEvents[K]) => {
    if (rt && (name === 'meeting' || name === 'team')) {
      protect(); showControls();
      if (name === 'meeting' && !data && quitAfterSaving) setImmediate(() => win?.close());
    }
    if (rt?.restricted && !PORTAL_EVENTS.has(name) && !(rt.team.customer && name === 'task' && (data as AppEvents['task']).id.startsWith('model:'))) return;
    for (const w of [win, bar.window]) if (w && !w.isDestroyed()) w.webContents.send('event', name, data);
  };
  const audio = new WindowAudio(() => win?.webContents ?? null, log.write, () => store.settings.player.rate); store.onChange(() => audio.pace());
  // SMARTPRESALES_DEV may name other folders: that is how updates and downloads are tested
  const feed = (process.env.SMARTPRESALES_DEV && process.env.SMARTPRESALES_UPDATE_URL) || __UPDATE_FEED__;
  rt = new Runtime({ store, log, emit, audio, files: { speechWorker: unpacked(join(here, 'speech-worker.js')), embedWorker: unpacked(join(here, 'embed-worker.js')), extensionDir: res('extension', 'packages/extension/dist'), shippedPacks: res('packs', 'packs') }, version: app.getVersion(), demos: (process.env.SMARTPRESALES_DEV && process.env.SMARTPRESALES_DEMOS_URL) || demoFolder(feed) });

  if (process.env.SMARTPRESALES_DEV) Object.assign(globalThis, { runtime: rt });   // tests/desktop/flow.mjs plays the person at the browser through it

  // ── remote control ──
  const remote: Remote = new Remote({
    state: () => rt.protectedNotes ? { ...rt.player.state, qa: null } : rt.player.state,
    do: async (op, arg) => {
      if (rt.restricted) throw new Error('请使用员工账号登录');
      if (op === 'ask') { void rt.ask(arg, 'phone').catch((e) => log.write('提问：' + (e as Error).message)); return; }
      if (op === 'stop') { await rt.player.stopControl(arg ? Number(arg) : undefined); return; }
      if (!rt.player.active) throw new Error('现在没有在演示');
      if (op === 'toggle') { if (rt.player.state.phase === 'paused') await rt.resume(); else rt.player.toggle(); }
      else if (op === 'next') rt.player.next(); else if (op === 'prev') rt.player.prev();
      else if (op === 'point') await rt.player.showPoint(Number(arg)); else if (op === 'goto') rt.player.goto(arg);
    },
  }, () => emit('settings', rt.settingsView()));

  // ── shortcuts that work while the demo window has the focus ──
  let listening = false;
  const listen = () => { listening = !listening; rt.listen(listening); };
  let taken: string[] = [];                                   // shortcuts another program already uses
  const applyHotkeys = () => {
    globalShortcut.unregisterAll();
    const h = store.settings.hotkeys, bad: string[] = [];
    const map: [string, () => void][] = [
      [h.pause, () => { if (rt.player.state.phase === 'paused') void rt.resume(); else rt.player.toggle(); }], [h.next, () => rt.player.next()], [h.prev, () => rt.player.prev()],
      [h.stop, () => void rt.player.stopControl()], [h.ask, listen],
    ];
    for (const [k, f] of map) if (k) { try { if (!globalShortcut.register(k, () => { if (!rt.restricted) f(); })) bad.push(k); } catch { bad.push(k); } }
    taken = bad; if (bad.length) log.write(`快捷键被别的程序占用：${bad.join('、')}`);
  };

  // ── new versions ──
  let closing = false;
  const settle = async () => {
    closing = true; globalShortcut.unregisterAll(); bar.close();
    await Promise.race([rt.stop().then(() => remote.apply(false)), new Promise((r) => setTimeout(r, 6000))]).catch((x) => log.write('退出时出错：' + (x as Error).message));
  };
  const updates = new Updates({
    engine: app.isPackaged && feed ? updateEngine(feed, log.write) : null, version: app.getVersion(), feed, installed: installedCopy(),
    busy: () => rt.player.active || !!rt.meetings.active, automatic: () => store.settings.updates.auto,
    // everything is closed by then: when the installer could not be started, the program has to come back by itself
    settle: async () => { await settle(); setTimeout(() => { log.write('安装程序没有启动，重新打开'); app.relaunch(); app.exit(0); }, 15_000); },
    open: (url) => shell.openExternal(url), changed: (v) => emit('update', v), log: log.write,
  });

  const handlers = createHandlers(rt, { main: () => (win && !win.isDestroyed() ? win : null), bar, remote, applyHotkeys, takenHotkeys: () => taken, updates });
  const from = (e: IpcMainEvent | IpcMainInvokeEvent) => ours(e.senderFrame?.url ?? '') && (e.sender === win?.webContents || e.sender === bar.window?.webContents);
  // The window can paint the startup artwork while the local database and team session open.
  let ready!: () => void;
  const initialized = new Promise<void>(resolve => { ready = resolve; });
  ipcMain.handle('call', async (e, method: keyof Handlers, args: unknown[]) => {
    if (!from(e) || !Object.hasOwn(handlers, method)) return { ok: false, error: '不允许的调用' };
    await initialized;
    if (!from(e)) return { ok: false, error: '窗口已关闭' };
    if (method.startsWith('meeting')) {
      try { void rt.meetings.scope; } catch { return { ok: false, error: '仅限已验证的员工或管理员' }; }
      if (e.sender !== win?.webContents && !['meetingStatus','meetingCommand','meetingPrefs','meetingAssist','meetingPick','meetingJudge','meetingNotCustomer'].includes(method)) return { ok: false, error: '请在会议助理中操作' };
    }
    if (!rt.team.open && !SIGNED_OUT.has(method)) return { ok: false, error: '请先登录' };
    if (rt.team.customer && !CUSTOMER.has(method)) return { ok: false, error: '当前操作未获授权' };
    if (rt.selected?.browseOnly && ['startRecording', 'saveScript', 'deleteScript', 'tryStep', 'dryRun', 'saveManifest', 'saveQa', 'startTraining', 'exportPack', 'buildSite', 'uploadSite', 'exportVideo'].includes(method))
      return { ok: false, error: '当前专属站点只使用浏览讲解，请在隔离环境编辑和录制' };
    try { return { ok: true, value: await (handlers[method] as (...a: unknown[]) => unknown).apply(handlers, args) }; }
    catch (err) { const x = err as Error; if (!/已取消/.test(x.message)) log.write(`${method}：${x.stack ?? x}`); return { ok: false, error: store.clean(x.message) }; }
  });
  ipcMain.on('audio', (e, r) => { if (from(e)) audio.report(r); });
  ipcMain.on('listening', (e, s: AppEvents['listening']) => { if (!from(e)) return; if (s.phase !== 'recording') listening = false; emit('listening', s); });

  meetingCapture(rt, () => win);
  let awake = -1, away = true, putAside = false;
  rt.player.onState((s) => {
    remote.push(rt.protectedNotes ? { ...s, qa: null } : s);
    const live = !['idle', 'finished', 'error'].includes(s.phase), bars = s.phase !== 'idle' && store.settings.showBar;
    // the bar is there from the click on "start" until the demo is put away, so there is always something to stop it with
    showControls();
    // Windows may refuse Chrome's focus request. Yield the desktop once, even when reusing a tab.
    // The presenter can bring the console back during playback. Never fight that choice on resume.
    if (away && s.phase === 'preparing' && win?.isVisible() && !win.isMinimized()) {
      putAside = true;
      win.minimize();
    }
    // With a bar the last page stays on screen for questions until the presenter stops the demo.
    if (putAside && (s.phase === 'idle' || s.phase === 'error' || (s.phase === 'finished' && !bars))) {
      putAside = false;
      if (win?.isMinimized()) win.restore();
    }
    if (live && awake < 0) awake = powerSaveBlocker.start('prevent-display-sleep'); else if (!live && awake >= 0) { powerSaveBlocker.stop(awake); awake = -1; }
    if ((s.phase === 'idle') !== away) { away = !away; if (away) void rt.afterDemo(); }
    protect();
  });
  store.onChange(() => { protect(); showControls(); });

  Menu.setApplicationMenu(null);
  win = mainWindow(rt.protectedNotes); conceal = rt.protectedNotes;
  win.on('restore', () => { putAside = false; });
  win.on('close', (e) => {
    if (rt.meetings.active) {
      e.preventDefault();
      if (quitAfterSaving || dialog.showMessageBoxSync(win!, { type: 'question', message: '会议正在进行，结束并保存后退出？', buttons: ['继续会议', '保存并退出'], defaultId: 0, cancelId: 0 }) === 0) return;
      quitAfterSaving = true; emit('meetingCommand','quit'); return;
    }
    if (!quitAfterSaving && rt.player.active && dialog.showMessageBoxSync(win!, { type: 'question', message: '正在演示，确定退出吗？', buttons: ['继续演示', '退出'], defaultId: 0, cancelId: 0 }) === 0) e.preventDefault(); });
  win.on('closed', () => { win = null; app.quit(); });
  if (process.env.SMARTPRESALES_DEV) win.webContents.on('before-input-event', (_e, i) => { if (i.type === 'keyDown' && i.key === 'F12') win?.webContents.toggleDevTools(); });
  app.on('second-instance', () => { if (win?.isMinimized()) win.restore(); win?.show(); win?.focus(); });

  const renderer = load(win, 'index');
  await rt.start(); protect();
  applyHotkeys();
  await remote.apply(!rt.restricted && store.settings.remote.enabled);
  store.onChange(() => { void remote.apply(!rt.restricted && store.settings.remote.enabled); });
  ready(); updates.start();
  await renderer;

  app.on('before-quit', (e) => {
    if (closing) return;
    e.preventDefault(); updates.stop();
    void settle().finally(() => app.exit(0));
  });
}
app.on('window-all-closed', () => app.quit());
