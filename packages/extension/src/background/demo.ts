// The demo tab: opening, following, navigating, and the check that it stays on the allowed hosts.
import { blockedMessage, hostAllowed, splitHost } from '../../../core/src/browser/protocol.ts';
import { displayUrl, privateEntry, redactEntry, remoteSite } from '../../../core/src/browser/network.ts';
import type { ActResult, TabInfo } from '../../../core/src/browser/types.ts';
import type { Note } from '../shared/messages.ts';
import type { Debug } from './debug.ts';
import { type Frames, Gone } from './frames.ts';
import { pushRoute } from './route.ts';
import { live, type Signal } from './locate.ts';
import { Fail, save, sleep, state } from './state.ts';

const GROUP_TITLE = 'SmartPresales 演示';
/** how long a new page may take to show its content before the demo goes on regardless */
const DRAWN_MS = 4000;
const NET: [RegExp, string][] = [
  [/CONNECTION_REFUSED|CONNECTION_RESET|EMPTY_RESPONSE/, '对方拒绝连接，服务可能没有启动'],
  [/NAME_NOT_RESOLVED/, '域名解析不到，请检查地址'],
  [/INTERNET_DISCONNECTED|ADDRESS_UNREACHABLE|NETWORK_CHANGED/, '网络不通'],
  [/TIMED_OUT/, '连接超时'],
  [/CERT_|SSL_/, '网站证书有问题'],
];

export class Demo {
  onTab: (t: TabInfo | null) => void = () => {};
  onNavigated: (e: { url: string; title: string }) => void = () => {};
  managed: () => boolean = () => false;
  private readonly frames: Frames;
  private readonly debug: Debug;
  /** a new tab is being taken over; actions wait for it */
  private adopting: Promise<void> | null = null;
  private adoptingId = -1;
  /** an action opened a tab on a host that is not allowed */
  private strayed: string | null = null;
  /** until then a new tab counts as opened by our action */
  private actingUntil = 0;
  private scripts: Promise<void> = Promise.resolve();
  private lastUrl = '';

  constructor(frames: Frames, debug: Debug) { this.frames = frames; this.debug = debug; }

  // ───────────── tab ─────────────
  async get(): Promise<chrome.tabs.Tab | null> { return state.tab === null ? null : chrome.tabs.get(state.tab).catch(() => null); }
  async need(): Promise<chrome.tabs.Tab> {
    const t = await this.get();
    if (!t) throw new Fail('no_tab', '演示标签页已经关闭，请重新打开演示页面');
    return t;
  }
  static info(t: chrome.tabs.Tab): TabInfo { return { id: t.id!, url: displayUrl(t.url || t.pendingUrl || ''), title: redactEntry(t.title ?? ''), active: t.active }; }
  async info(): Promise<TabInfo | undefined> { const t = await this.get(); return t ? Demo.info(t) : undefined; }
  /** Only tabs on allowed hosts: what else the user has open is none of the client's business. */
  async tabs(): Promise<TabInfo[]> { return (await chrome.tabs.query({})).filter((t) => t.id !== undefined && hostAllowed(t.url ?? '', state.want.hosts)).map((t) => Demo.info(t)); }

  private async take(id: number, front: boolean): Promise<void> {
    if (state.tab !== id) { this.frames.drop(); state.tab = id; save(); }
    const t = await chrome.tabs.update(id, { active: true });
    if (front && t) await chrome.windows.update(t.windowId, { focused: true }).catch(() => {});
    await this.group(id);
    if (this.managed() || state.want.capture) await this.debug.attach(id); // a recording goes on in the new tab
    await this.wakePage(id);
    const now = await this.info();
    this.lastUrl = now?.url ?? '';
    this.onTab(now ?? null);
  }
  private async group(id: number) {
    try {
      const t = await chrome.tabs.get(id);
      if (state.group !== null && t.groupId === state.group) return;
      const win = state.group === null ? null : await chrome.tabGroups.get(state.group).catch(() => null);
      const groupId = await chrome.tabs.group(win?.windowId === t.windowId ? { tabIds: [id], groupId: state.group! } : { tabIds: [id], createProperties: { windowId: t.windowId } });
      await chrome.tabGroups.update(groupId, { title: GROUP_TITLE, color: 'cyan', collapsed: false });
      state.group = groupId;
      save();
    } catch { /* windows without a tab strip have no groups */ }
  }

  async open(url: string, sig?: Signal): Promise<TabInfo> {
    if (!hostAllowed(url, state.want.hosts)) throw new Fail('blocked_host', blockedMessage(url));
    const home = chrome.runtime.getURL('ready.html');
    const spare = this.managed() && state.tab === null ? (await chrome.tabs.query({})).find((t) => t.url?.startsWith(home) || t.url === 'about:blank') : undefined;
    let id = spare?.id;
    if (id === undefined) {
      const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
      id = win ? (await chrome.tabs.create({ url: 'about:blank', active: true, windowId: win.id })).id! : (await chrome.windows.create({ url: 'about:blank', focused: true }))!.tabs![0]!.id!;
    }
    await this.take(id, true);
    const r = await this.navigate(url, remoteSite(url) ? 45_000 : 30_000, sig);
    if (!r.ok) throw new Fail(r.code ?? 'error', r.message ?? '页面没有打开');
    return Demo.info(await this.need());
  }
  async use(id: number): Promise<TabInfo> {
    const t = await chrome.tabs.get(id).catch(() => null);
    if (!t) throw new Fail('no_tab', '这个标签页已经关闭');
    if (!hostAllowed(t.url ?? '', state.want.hosts)) throw new Fail('blocked_host', blockedMessage(t.url ?? ''));
    if (!state.borrowed.includes(id) && t.groupId === -1) state.borrowed.push(id);
    await this.take(id, true);
    const e = await this.ready(Date.now() + 10_000);
    if (e) throw new Fail(e.code ?? 'error', e.message ?? '');
    return Demo.info(await this.need());
  }
  /** The demo is over: the page is left as it is, without anything of ours. */
  async release() {
    this.frames.drop();
    await this.debug.detach();
    const mine = state.borrowed;
    Object.assign(state, { tab: null, back: [], borrowed: [], cursor: null });
    save();
    for (const id of mine) await chrome.tabs.ungroup(id).catch(() => {});
    this.onTab(null);
  }

  // ───────────── content scripts ─────────────
  /** The content script is registered for the allowed hosts only, so that other pages never run any code of ours. */
  hosts(): Promise<void> {
    this.scripts = this.scripts.then(async () => {
      // Chrome refuses "*://" together with a port, so both schemes are written out.
      const matches = state.want.hosts.map(splitHost).filter((h) => h !== null).flatMap((h) => ['http', 'https'].map((s) => `${s}://${h.wild ? '*.' : ''}${h.name}${h.port ? ':' + h.port : ''}/*`));
      const old = await chrome.scripting.getRegisteredContentScripts({ ids: ['content'] }).catch(() => []);
      if (old[0] && matches.length && [...old[0].matches ?? []].sort().join() === [...matches].sort().join()) return;
      if (old.length) await chrome.scripting.unregisterContentScripts({ ids: ['content'] }).catch(() => {});
      if (matches.length) {
        await chrome.scripting.registerContentScripts([{ id: 'content', js: ['content.js'], matches, allFrames: true, matchOriginAsFallback: true, runAt: 'document_start', persistAcrossSessions: false }])
          .catch((e: Error) => console.warn('registerContentScripts:', e.message)); // ready() injects by hand then
      }
    });
    return this.scripts;
  }
  /** Starts the content script in a page that was loaded before it was registered. False when the tab shows Chrome's error page. */
  private async wakePage(id: number): Promise<boolean> {
    const t = await chrome.tabs.get(id).catch(() => null);
    if (!t || !hostAllowed(t.url ?? '', state.want.hosts)) return true;
    try { await chrome.scripting.executeScript({ target: { tabId: id, allFrames: true }, files: ['content.js'], injectImmediately: true }); } catch (e) {
      if (/error page/i.test((e as Error).message)) return false;
    }
    await chrome.tabs.sendMessage(id, { t: 'activate' } satisfies Note).catch(() => {});
    return true;
  }

  // ───────────── navigation ─────────────
  /** null when the tab is on an allowed page (or none yet) */
  outside(t: chrome.tabs.Tab): ActResult | null {
    const url = t.url ?? '';
    if (!url || url === 'about:blank' || url.startsWith(chrome.runtime.getURL(''))) return null;
    return hostAllowed(url, state.want.hosts) ? null : { ok: false, code: 'blocked_host', message: blockedMessage(url) };
  }
  /** Waits until the page can be worked with. `after`: number of the document that is being left, `from`: its address. */
  async ready(until: number, after = -1, from?: string, sig?: Signal): Promise<ActResult | null> {
    let idle = 0, tried = 0, off = 0;
    for (;;) {
      if (sig) live(sig);
      const t = await this.need();
      const top = this.frames.top;
      const fresh = top && top.doc !== after ? top : null;
      const out = this.outside(t);
      // The error page of an address that did not answer may turn up only now, on the way to the next one: what counts is where the tab stays.
      if (out && !t.pendingUrl && t.url !== from) { off ||= Date.now(); if (Date.now() - off > 250) return out; await sleep(40); continue; }
      off = 0;
      if (fresh?.parsed && !t.pendingUrl && (fresh.loaded || Date.now() - fresh.parsedAt > 1500)) return null;
      if (!fresh && t.status === 'complete' && !t.pendingUrl) {
        idle ||= Date.now();
        if (Date.now() - idle > 250 && tried < 5) {
          tried++;
          idle = Date.now();
          if (!(await this.wakePage(t.id!))) return { ok: false, code: 'page_error', message: `页面打不开：${new URL(t.url!).host} 没有响应，请检查地址、网络和服务是否启动` };
        }
      } else idle = 0;
      if (Date.now() > until) return out ?? { ok: false, code: 'timeout', message: '页面还没有加载完' };
      await sleep(40);
    }
  }
  async navigate(url: string, timeout: number, sig?: Signal): Promise<ActResult> {
    if (sig) live(sig);
    const t = await this.need();
    let abs: string;
    try { abs = new URL(url, /^https?:/.test(t.url ?? '') ? t.url : undefined).href; } catch { return { ok: false, code: 'error', message: '地址写法有误' }; }
    if (!hostAllowed(abs, state.want.hosts)) return { ok: false, code: 'blocked_host', message: blockedMessage(abs) };
    await this.hosts();
    const before = this.frames.top;
    const until = Date.now() + timeout;
    const path = (u: string) => u.replace(/#.*$/, '');
    const again = abs === t.url;
    const inPage = !again && !!before && path(abs) === path(t.url ?? '') && abs.includes('#');
    const remote = remoteSite(abs), entry = privateEntry(abs);
    if (!entry && !again && !inPage && before?.parsed && !t.pendingUrl && await pushRoute(t.id!, abs) && this.frames.top?.doc === before.doc) {
      // The mouse is still where the last click was: whatever is there now would show itself as pointed at.
      if (this.managed() && this.debug.on(t.id!)) { await this.frames.everywhere('guard', { ms: 400 }, 1000).catch(() => {}); await this.debug.mouseMove(0, 0).catch(() => {}); }
      for (let i = 0; i < 20 && (await this.need()).url !== abs; i++) await sleep(25);
      await this.drawn(until, remote, sig);
      return { ok: true, desc: displayUrl(abs) };
    }
    if (sig) live(sig);
    if (this.debug.on(t.id!) && !again) {
      // Tells the reason when the page cannot be loaded; chrome.tabs does not.
      const r = await this.debug.send<{ errorText?: string }>('Page.navigate', { url: abs }, timeout).catch(() => null);
      if (r?.errorText && !/ERR_ABORTED/.test(r.errorText)) return { ok: false, code: 'page_error', message: `页面打不开：${NET.find(([re]) => re.test(r.errorText!))?.[1] ?? r.errorText}（${new URL(abs).host}）` };
      if (sig) live(sig);
      if (!r && entry) return { ok: false, code: 'timeout', message: '专用入口未响应，请先检查浏览器中的登录状态' };
      if (!r) await chrome.tabs.update(t.id!, { url: abs });
    } else if (again) await chrome.tabs.reload(t.id!);
    else await chrome.tabs.update(t.id!, { url: abs });
    if (inPage) {
      while (Date.now() < until && this.frames.top?.doc === before.doc && (await this.need()).url !== abs) { if (sig) live(sig); await sleep(30); }
      if (this.frames.top?.doc !== before.doc) { const e = await this.ready(until, -1, undefined, sig); if (e) return e; }
    } else {
      const e = await this.ready(until, before?.doc ?? -1, again ? undefined : t.url, sig);
      if (e) return e.code === 'timeout' ? { ...e, message: `页面 ${Math.round(timeout / 1000)} 秒内没有加载完` } : e;
    }
    await this.drawn(until, remote, sig);
    return { ok: true, desc: displayUrl(abs) };
  }
  /** Single-page applications draw their content after "load", and their data later still. Never fails: what is there has to do. */
  private async drawn(until: number, remote = false, sig?: Signal): Promise<void> {
    const end = Math.min(until, Date.now() + (remote ? 15_000 : DRAWN_MS));
    for (;;) {
      if (sig) live(sig);
      const top = this.frames.top, max = end - Date.now();
      if (max <= 0) return;
      if (top && await top.call('drawn', { quiet: remote ? 200 : 120, max }, max + 2000).then(() => true, (e: Error) => !(e instanceof Gone))) {
        if (sig) live(sig);
        return;
      }
      // The page went on to another one, for example to the sign-in page.
      await sleep(40);
      if (await this.ready(end, -1, undefined, sig)) return;
    }
  }

  // ───────────── around an action ─────────────
  begin() { this.actingUntil = Date.now() + 60_000; this.strayed = null; }
  /** After a click: did it lead to another page, a new tab, or off the allowed hosts? `doc` and `from`: the page before it. */
  async settle(doc: number | undefined, from: string | undefined, until: number, sig: Signal, redraw: boolean): Promise<ActResult | null> {
    const began = Date.now(), remote = remoteSite(from);
    const arrive = async () => {
      const end = remote ? until : Math.max(until, Date.now() + 10_000);
      const e = await this.ready(end, -1, undefined, sig);
      if (!e) await this.drawn(end, remote, sig);
      return e;
    };
    await sleep(70);
    if (this.adopting) { await this.adopting; this.actingUntil = Date.now() + 1000; return this.strayed ? this.stray() : arrive(); }
    if (this.strayed) return this.stray();
    for (;;) {
      live(sig);
      const t = await this.need();
      const top = this.frames.top;
      if (!top || top.doc !== doc) return arrive();
      const spent = Date.now() - began;
      if (remote && t.pendingUrl) {
        if (Date.now() >= until) return { ok: false, code: 'timeout', message: '点击后的页面仍在加载' };
        await sleep(40); continue;
      }
      if (!(t.pendingUrl && spent < 10_000) && !(t.status === 'loading' && spent < 1200)) {
        this.actingUntil = Date.now() + 1000;
        const out = this.outside(t);
        // Another page of a single-page application: same document, new address.
        if (!out && from !== undefined && (t.url !== from || (remote && redraw))) await this.drawn(remote ? until : Date.now() + DRAWN_MS, remote, sig);
        return out;
      }
      await sleep(40);
    }
  }
  private stray(): ActResult { const url = this.strayed!; this.strayed = null; return { ok: false, code: 'blocked_host', message: blockedMessage(url) }; }

  /** A link without target handling by the page: opened by us because Chrome blocks new tabs without a real click. */
  async openLink(url: string) {
    if (!hostAllowed(url, state.want.hosts)) { this.strayed = url; return; }
    const t = await this.need();
    // onCreated does not name the opener of tabs made by an extension, so it is said here.
    const made = await chrome.tabs.create({ url, active: true, openerTabId: t.id, windowId: t.windowId, index: t.index + 1 });
    this.created({ ...made, active: true, openerTabId: t.id });
  }
  /** New tab opened from the demo tab: the demo goes on there. */
  created(tab: chrome.tabs.Tab) {
    if (tab.id === undefined || tab.openerTabId === undefined || tab.openerTabId !== state.tab || !tab.active || this.adoptingId === tab.id) return;
    const id = this.adoptingId = tab.id, ours = Date.now() < this.actingUntil;
    const run = async () => {
      let url = tab.pendingUrl || tab.url || '';
      for (let i = 0; i < 50 && (!url || url === 'about:blank'); i++) { await sleep(40); const t = await chrome.tabs.get(id).catch(() => null); if (!t) return; url = t.pendingUrl || t.url || ''; }
      if (hostAllowed(url, state.want.hosts)) {
        if (state.tab !== null) state.back.push(state.tab);
        await this.take(id, false);
      } else if (ours && /^https?:/.test(url)) {
        this.strayed = url;
        // Nothing of an unknown site may stay on the customer's screen.
        await chrome.tabs.remove(id).catch(() => {});
        if (state.tab !== null) await chrome.tabs.update(state.tab, { active: true }).catch(() => {});
      }
    };
    const p = run().catch(() => {}).finally(() => { if (this.adopting === p) this.adopting = null; });
    this.adopting = p;
  }
  async removed(id: number) {
    state.back = state.back.filter((x) => x !== id);
    state.borrowed = state.borrowed.filter((x) => x !== id);
    if (id !== state.tab) { save(); return; }
    this.frames.drop();
    state.tab = null;
    for (let prev = state.back.pop(); prev !== undefined; prev = state.back.pop()) if (await chrome.tabs.get(prev).catch(() => null)) { await this.take(prev, false); return; }
    save();
    this.onTab(null);
  }
  updated(id: number, change: { url?: string; title?: string; status?: string }, tab: chrome.tabs.Tab) {
    if (id !== state.tab) return;
    if (change.url && change.url !== this.lastUrl) {
      this.lastUrl = change.url;
      if (/^https?:/.test(change.url)) setTimeout(() => { void this.info().then((t) => { if (t && t.url === change.url) this.onNavigated({ url: t.url, title: t.title }); }); }, 60);
    }
    if (change.url || change.title !== undefined) this.onTab(Demo.info(tab));
  }
  /** After the worker was restarted, or the client came back. */
  async resume() {
    const t = await this.get();
    if (!t) { if (state.tab !== null) { state.tab = null; save(); } return; }
    if (this.managed()) await this.debug.attach(t.id!);
    this.lastUrl = t.url ?? '';
    if (!this.frames.top) await this.wakePage(t.id!);
  }
  async show() {
    const t = await this.need();
    if (!t.active) await chrome.tabs.update(t.id!, { active: true });
    const w = await chrome.windows.get(t.windowId).catch(() => null);
    if (w?.state === 'minimized') {
      // Giving it the focus brings it back the way it was; state 'normal' would leave a window that had been maximized small.
      const back = await chrome.windows.update(t.windowId, { focused: true }).catch(() => null);
      if (!back || back.state === 'minimized') await chrome.windows.update(t.windowId, { state: 'normal' });
    }
    // Real input was cut off (the page showed a frame that extensions may not debug, someone detached it): take it up again.
    if (this.managed() && !this.debug.on(t.id!)) await this.debug.attach(t.id!);
  }
}
