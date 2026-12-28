// Starts the separate demo Chrome window and loads the extension into it, and helps the user install the extension in their own Chrome.
//
// Official Chrome builds ignore --load-extension since version 137. The supported way for automation is the DevTools command
// Extensions.loadUnpacked, which Chrome accepts only over --remote-debugging-pipe together with --enable-unsafe-extension-debugging.
// The pipe has a second benefit: when the client goes away, however it ends, the pipe closes and Chrome shuts itself down.
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { promisify } from 'node:util';
import { CdpPipe } from './cdp-pipe.ts';

const run = promisify(execFile);
const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

export interface ChromeInfo { path: string; version: string }
export interface ManagedChromeOptions {
  /** profile folder of the demo window, never the user's own */
  userDataDir: string;
  /** built extension (folder with manifest.json) */
  extensionDir: string;
  /** bridge.managed. Without it, or without the token, the extension behaves as in the user's own Chrome. */
  bridge?: { port: number; token?: string };
  headless?: boolean;
  /** maximized when left out */
  windowSize?: { width: number; height: number };
  args?: string[];
  chromePath?: string;
}
export interface ChromeExit {
  /** closed: the user closed the window · stopped: close() was called · crashed: anything else */
  reason: 'closed' | 'stopped' | 'crashed';
  code: number | null;
}
export interface ManagedChrome {
  readonly pid: number;
  readonly version: string;
  readonly extensionId: string;
  readonly running: boolean;
  /** called once; also when Chrome has ended already */
  onExit(cb: (e: ChromeExit) => void): () => void;
  /** brings the window to the front */
  focus(): Promise<void>;
  close(): Promise<void>;
  readonly cdp: CdpPipe;
}

export class LaunchError extends Error {
  readonly code: 'no_chrome' | 'too_old' | 'in_use' | 'extension' | 'start';
  constructor(code: LaunchError['code'], message: string) { super(message); this.name = 'LaunchError'; this.code = code; }
}

/** Extensions.loadUnpacked and --silent-debugger-extension-api work together from here on; older versions are not tested. */
const MIN_CHROME = 137;

// ───────────── finding Chrome ─────────────
async function fromRegistry(): Promise<string[]> {
  if (process.platform !== 'win32') return [];
  const key = 'SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe';
  const found = await Promise.all(['HKCU', 'HKLM', 'HKLM\\SOFTWARE\\WOW6432Node'].map(async (hive) => {
    const full = hive.includes('WOW6432Node') ? hive + key.slice('SOFTWARE'.length) : `${hive}\\${key}`;
    try { return /REG_SZ\s+(.+?)\s*$/m.exec((await run('reg.exe', ['query', full, '/ve'], { windowsHide: true })).stdout)?.[1]; } catch { return undefined; }
  }));
  return found.filter((x) => x !== undefined).map((x) => x.replace(/^"|"$/g, ''));
}
export function chromeVersion(exe: string): string {
  // chrome.exe --version opens a window on Windows; the version folder next to the program says the same.
  try {
    const all = fs.readdirSync(path.dirname(exe)).filter((n) => /^\d+\.\d+\.\d+\.\d+$/.test(n));
    // While an update waits for a restart two folders exist; the running program is the older one until then.
    const num = (v: string) => v.split('.').reduce((a, x) => a * 100_000 + Number(x), 0);
    const newest = all.sort((a, b) => num(b) - num(a))[0];
    return newest ?? '';
  } catch { return ''; }
}
/** The installed Google Chrome, or null. SMARTPRESALES_CHROME overrides the search. */
export async function findChrome(): Promise<ChromeInfo | null> {
  const env = process.env;
  const tail = path.join('Google', 'Chrome', 'Application', 'chrome.exe');
  const list = [
    env.SMARTPRESALES_CHROME, ...await fromRegistry(),
    ...[env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter((d) => d !== undefined).map((d) => path.join(d, tail)),
  ];
  for (const p of list) if (p && fs.existsSync(p)) return { path: p, version: chromeVersion(p) };
  return null;
}

// ───────────── profile ─────────────
type Json = { [k: string]: unknown };
function merge(into: Json, from: Json): Json {
  for (const [k, v] of Object.entries(from)) {
    const old = into[k];
    into[k] = v && typeof v === 'object' && !Array.isArray(v) ? merge(old && typeof old === 'object' && !Array.isArray(old) ? old as Json : {}, v as Json) : v;
  }
  return into;
}
/** Settings that keep Chrome's own bubbles and prompts out of a demo. */
export const DEMO_PREFS: Json = {
  credentials_enable_service: false,
  profile: {
    password_manager_enabled: false, password_manager_leak_detection: false,
    // Pretend the last run ended well: after a crash Chrome would offer to restore pages in front of the customer.
    exit_type: 'Normal', exited_cleanly: true,
    default_content_setting_values: { notifications: 2, geolocation: 2 },
  },
  translate: { enabled: false }, translate_blocked_languages: ['en', 'zh-CN'],
  autofill: { profile_enabled: false, credit_card_enabled: false },
  signin: { allowed: false, allowed_on_next_startup: false },
  browser: { has_seen_welcome_page: true, check_default_browser: false },
  bookmark_bar: { show_on_all_tabs: false },
  background_mode: { enabled: false },
  extensions: { ui: { developer_mode: true } },
  search: { suggest_enabled: false }, alternate_error_pages: { enabled: false },
  in_product_help: { snoozed_feature: {} },
  session: { restore_on_startup: 5 },
};
export function preparePrefs(userDataDir: string): void {
  const file = path.join(userDataDir, 'Default', 'Preferences');
  let prefs: Json = {};
  try { prefs = JSON.parse(fs.readFileSync(file, 'utf8')) as Json; } catch { /* first run, or damaged by a crash: start over */ }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(merge(prefs, DEMO_PREFS)));
}

export function chromeArgs(o: Pick<ManagedChromeOptions, 'userDataDir' | 'headless' | 'windowSize' | 'args'>): string[] {
  const own = [
    `--user-data-dir=${o.userDataDir}`,
    '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--silent-debugger-extension-api',
    '--no-first-run', '--no-default-browser-check', '--disable-default-apps', '--disable-sync',
    '--hide-crash-restore-bubble', '--disable-session-crashed-bubble', '--disable-search-engine-choice-screen', '--noerrdialogs',
    '--disable-prompt-on-repost', '--disable-background-mode', '--disable-component-update',
    // The demo keeps running, and is recorded, while the presenter looks at another window.
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
    '--disable-popup-blocking',
    '--disable-features=Translate,MediaRouter,GlobalMediaControls,CalculateNativeWinOcclusion,PasswordLeakDetection,AutofillServerCommunication,OptimizationHints',
    ...(o.headless ? ['--headless=new', '--hide-scrollbars', '--mute-audio'] : []),
    o.windowSize ? `--window-size=${o.windowSize.width},${o.windowSize.height}` : o.headless ? '--window-size=1440,900' : '--start-maximized',
  ];
  // Chrome honours only the last --disable-features, so extra ones are folded into ours.
  const extra: string[] = [];
  for (const a of o.args ?? []) {
    const m = /^--disable-features=(.+)$/.exec(a);
    const i = own.findIndex((x) => x.startsWith('--disable-features='));
    if (m) own[i] += ',' + m[1]; else extra.push(a);
  }
  return [...own, ...extra, 'about:blank'];
}

// ───────────── leftovers of an earlier run ─────────────
/** Chrome holds <profile>/lockfile open while it runs and Windows removes it when the process ends, however it ends. */
function locked(userDataDir: string): boolean {
  const f = path.join(userDataDir, 'lockfile');
  if (!fs.existsSync(f)) return false;
  try { fs.unlinkSync(f); return false; } catch { return fs.existsSync(f); }
}
/** Main processes of Chrome that use exactly this profile folder. */
async function owners(userDataDir: string): Promise<number[]> {
  if (process.platform !== 'win32') return [];
  const script = "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | Where-Object { $_.CommandLine -notlike '*--type=*' } | ForEach-Object { \"$($_.ProcessId)`t$($_.CommandLine)\" }";
  try {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${script}`], { windowsHide: true, maxBuffer: 8 << 20 });
    const want = path.resolve(userDataDir).toLowerCase();
    return stdout.split(/\r?\n/).flatMap((line) => {
      const [pid, cmd = ''] = line.split('\t');
      const dir = /--user-data-dir=(?:"([^"]+)"|(\S+))|"--user-data-dir=([^"]+)"/.exec(cmd);
      const at = dir && (dir[1] ?? dir[2] ?? dir[3]);
      return at && path.resolve(at).toLowerCase() === want ? [Number(pid)] : [];
    });
  } catch { return []; }
}
async function clearLeftovers(userDataDir: string): Promise<void> {
  // A Chrome whose client just died is closing itself (its pipe broke): give it a moment before using force.
  for (let i = 0; i < 20 && locked(userDataDir); i++) await sleep(150);
  if (!locked(userDataDir)) return;
  for (const pid of await owners(userDataDir)) await run('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }).catch(() => {});
  for (let i = 0; i < 30 && locked(userDataDir); i++) await sleep(150);
  if (locked(userDataDir)) throw new LaunchError('in_use', '专用演示窗口的数据目录正被另一个 Chrome 占用，请关掉它再试');
}

// ───────────── launch ─────────────
const active = new Map<string, Promise<ManagedChrome>>();

/** Starts the demo window. When it is already running for this profile folder, that window is brought to the front and returned. */
export async function launchManagedChrome(o: ManagedChromeOptions): Promise<ManagedChrome> {
  const userDataDir = path.resolve(o.userDataDir);
  const key = userDataDir.toLowerCase();
  const old = await active.get(key)?.catch(() => null);
  if (old?.running) {
    if (o.bridge) await introduce(old.cdp, old.extensionId, o.bridge);
    await old.focus();
    return old;
  }
  const starting = start({ ...o, userDataDir });
  active.set(key, starting);
  try {
    const c = await starting;
    c.onExit(() => { if (active.get(key) === starting) active.delete(key); });
    return c;
  } catch (e) { if (active.get(key) === starting) active.delete(key); throw e; }
}

async function start(o: ManagedChromeOptions): Promise<ManagedChrome> {
  if (!fs.existsSync(path.join(o.extensionDir, 'manifest.json'))) throw new LaunchError('extension', `扩展目录不完整：${o.extensionDir} 里没有 manifest.json`);
  const chrome = o.chromePath ? { path: o.chromePath, version: chromeVersion(o.chromePath) } : await findChrome();
  if (!chrome) throw new LaunchError('no_chrome', '没有找到 Chrome，请先安装 Google Chrome 浏览器');
  const major = Number.parseInt(chrome.version, 10);
  if (major && major < MIN_CHROME) throw new LaunchError('too_old', `Chrome 版本太旧（${chrome.version}），请更新到 ${MIN_CHROME} 或更高版本`);
  fs.mkdirSync(o.userDataDir, { recursive: true });
  await clearLeftovers(o.userDataDir);
  preparePrefs(o.userDataDir);

  const child: ChildProcess = spawn(chrome.path, chromeArgs(o), { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: false });
  const cdp = new CdpPipe(child.stdio[3] as Writable, child.stdio[4] as Readable);
  let exit: ChromeExit | null = null;
  let stopping = false;
  const watchers = new Set<(e: ChromeExit) => void>();
  const tell = (e: ChromeExit) => {
    if (exit) return;
    exit = e;
    for (const w of watchers) { try { w(e); } catch { /* a listener must not stop the others */ } }
    watchers.clear();
  };
  /** the process is really gone, which can be a little later than the window */
  let gone = false;
  const ended = new Promise<void>((resolve) => {
    const done = (code: number | null) => {
      gone = true;
      cdp.end();
      tell({ reason: stopping ? 'stopped' : code === 0 ? 'closed' : 'crashed', code });
      resolve();
    };
    child.once('exit', done);
    child.once('error', () => done(null));
  });
  const kill = async () => {
    if (gone || child.pid === undefined) return;
    if (process.platform === 'win32') await run('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }).catch(() => child.kill());
    else child.kill('SIGKILL');
    await Promise.race([ended, sleep(5000)]);
  };

  try {
    await Promise.race([
      cdp.send('Browser.getVersion', {}, { timeout: 30_000 }),
      ended.then(() => { throw new Error('Chrome 启动后马上退出了'); }),
    ]);
    const extensionId = await loadExtension(cdp, o.extensionDir);
    await introduce(cdp, extensionId, o.bridge);
    // Chrome can live on without a window (a download, a print job, work of its own), or take its time to end. For the presenter the
    // demo window is closed already.
    await whenNoPages(cdp, () => {
      if (exit || stopping) return;
      tell({ reason: 'closed', code: null });
      void cdp.send('Browser.close', {}, { timeout: 3000 }).catch(() => {}).then(() => Promise.race([ended, sleep(5000)])).then(kill);
    });
    return {
      pid: child.pid!, version: chrome.version, extensionId, cdp,
      get running() { return !exit; },
      onExit(cb) { if (exit) { const e = exit; queueMicrotask(() => cb(e)); return () => {}; } watchers.add(cb); return () => { watchers.delete(cb); }; },
      async focus() {
        const page = (await targets(cdp).catch(() => [])).find((t) => t.type === 'page');
        if (page) await cdp.send('Target.activateTarget', { targetId: page.targetId }).catch(() => {});
      },
      async close() {
        if (gone) return;
        stopping = true;
        await cdp.send('Browser.close', {}, { timeout: 3000 }).catch(() => {});
        await Promise.race([ended, sleep(5000)]);
        await kill();
      },
    };
  } catch (e) {
    stopping = true;
    await kill();
    if (e instanceof LaunchError) throw e;
    throw new LaunchError('start', `专用演示窗口没有启动成功：${(e as Error).message}`);
  }
}

interface TargetInfo { targetId: string; type: string; url: string }
const targets = async (cdp: CdpPipe) => (await cdp.send<{ targetInfos: TargetInfo[] }>('Target.getTargets')).targetInfos;

async function whenNoPages(cdp: CdpPipe, done: () => void): Promise<void> {
  const pages = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  cdp.on((method, p) => {
    if (method === 'Target.targetCreated') { pages.add((p as { targetInfo: TargetInfo }).targetInfo.targetId); clearTimeout(timer); }
    if (method !== 'Target.targetDestroyed' || !pages.delete((p as { targetId: string }).targetId) || pages.size) return;
    clearTimeout(timer);
    timer = setTimeout(() => { if (!pages.size && !cdp.closed) done(); }, 1000);
  });
  await cdp.send('Target.setDiscoverTargets', { discover: true, filter: [{ type: 'page' }] });
}

async function loadExtension(cdp: CdpPipe, dir: string): Promise<string> {
  try { return (await cdp.send<{ id: string }>('Extensions.loadUnpacked', { path: path.resolve(dir) }, { timeout: 30_000 })).id; } catch (e) {
    throw new LaunchError('extension', `演示窗口装载扩展失败：${(e as Error).message}`);
  }
}

const SLOW_MS = 30_000; // Chrome's first start on a computer that is busy with other things
/** Opens the extension's own start page in the window and tells the extension which client it belongs to. */
async function introduce(cdp: CdpPipe, id: string, bridge?: { port: number; token?: string }): Promise<void> {
  const ready = `chrome-extension://${id}/ready.html`;
  // While a page shows the plain address, the extension waits to be told its client. "#own": nobody will, it shall look for one itself.
  const home = bridge ? ready : `${ready}#own`;
  let page = (await targets(cdp)).find((t) => t.type === 'page' && (t.url.startsWith(ready) || t.url === 'about:blank' || t.url.startsWith('chrome://newtab')));
  if (page && page.url !== home) {
    const { sessionId } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId: page.targetId, flatten: true });
    await cdp.send('Page.navigate', { url: home }, { sessionId, timeout: SLOW_MS });
    await cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {});
  }
  // In a window that is already showing the demo, use a tab of our own for the message and close it again.
  const extra = page ? null : (await cdp.send<{ targetId: string }>('Target.createTarget', { url: home, background: true })).targetId;
  const targetId = page?.targetId ?? extra!;
  if (bridge) {
    const expr = `(async () => { if (!globalThis.chrome?.storage) return false; await chrome.storage.local.set({ managed: ${JSON.stringify(bridge)} }); return true; })()`;
    let ok = false;
    for (const until = Date.now() + SLOW_MS; !ok && Date.now() < until;) {
      ok = await cdp.evaluate<boolean>(targetId, expr).catch(() => false);
      if (!ok) await sleep(50);
    }
    if (!ok) throw new LaunchError('extension', '扩展已装载，但没有响应');
  }
  if (extra) await cdp.send('Target.closeTarget', { targetId: extra }).catch(() => {});
  page = undefined;
}

// ───────────── the user's own Chrome ─────────────
export interface ExtensionSetup {
  /** Chrome was started or a new window opened in it */
  chromeOpened: boolean;
  /** the extension folder is shown in Explorer */
  folderOpened: boolean;
  /** to be typed or pasted into the address bar */
  address: string;
  extensionDir: string;
  /** what the user has to do, in order */
  steps: string[];
}
/**
 * Prepares the manual installation. Chrome refuses chrome:// addresses from the command line (checked with 148: it opens a new tab
 * page instead), so the address has to be entered by hand; the caller should put it on the clipboard.
 */
export async function openExtensionSetup(o: { extensionDir: string; chromePath?: string; open?: boolean }): Promise<ExtensionSetup> {
  const extensionDir = path.resolve(o.extensionDir);
  if (!fs.existsSync(path.join(extensionDir, 'manifest.json'))) throw new LaunchError('extension', `扩展目录不完整：${extensionDir} 里没有 manifest.json`);
  const chrome = o.chromePath ?? (await findChrome())?.path;
  if (!chrome) throw new LaunchError('no_chrome', '没有找到 Chrome，请先安装 Google Chrome 浏览器');
  const go = (exe: string, args: string[], verbatim = false) => new Promise<boolean>((resolve) => {
    if (o.open === false) { resolve(false); return; }
    const p = spawn(exe, args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: verbatim });
    p.once('error', () => resolve(false));
    p.once('spawn', () => { p.unref(); resolve(true); });
  });
  const folderOpened = await go('explorer.exe', [`/select,"${extensionDir}"`], true); // Explorer wants the quotes after the comma
  const chromeOpened = await go(chrome, ['--new-window']);
  return {
    chromeOpened, folderOpened, address: 'chrome://extensions', extensionDir,
    steps: [
      '在 Chrome 地址栏输入 chrome://extensions 并回车（Chrome 不允许别的程序直接打开这个页面）',
      '打开页面右上角的“开发者模式”，以后也要保持打开，否则扩展会被停用',
      `点左上角的“加载未打包的扩展程序”，选择文件夹：${extensionDir}`,
      '看到“SmartPresales 演示助手”出现在列表里就装好了，客户端会自动连上。Chrome 可能提示它“无法验证来源”，这是因为它不是从应用商店安装的',
    ],
  };
}
