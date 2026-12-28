// Service worker: connects the client (link.ts) with the demo tab (demo.ts, frames.ts) and answers requests.
// Every chrome.* listener is registered in the first turn, otherwise the event that started the worker would be lost.
import { BIN_FRAME, BIN_RESULT, type Method, type Methods, packBinary } from '../../../core/src/browser/protocol.ts';
import type { Found, PageSnapshot, RecordedEvent } from '../../../core/src/browser/types.ts';
import { displayUrl, publicRecording, redactEntry } from '../../../core/src/browser/network.ts';
import type { FromContent, HighlightSpec, Note, PopupState } from '../shared/messages.ts';
import { Actions } from './actions.ts';
import { Debug, jpegSize, toBytes } from './debug.ts';
import { Demo } from './demo.ts';
import { type Frame, Frames, Gone } from './frames.ts';
import { BINARY_SENT, Link } from './link.ts';
import { check, type Hit, locate } from './locate.ts';
import { Fail, loadState, managedConfig, ready, save, sleep, state } from './state.ts';

const frames = new Frames();
const debug = new Debug();
const demo = new Demo(frames, debug);
const actions = new Actions(frames, debug, demo, highlight);
const link = new Link({
  hello: async () => ({ tab: await demo.info() }),
  welcome, request, lost: () => { actions.cancel(); state.want.capture = null; save(); void film().catch(() => {}); tidyLater(); },
});
demo.managed = frames.managed = () => link.managed;
demo.onTab = (t) => link.emit({ t: 'evt', e: 'tab', d: t });
demo.onNavigated = (e) => { link.emit({ t: 'evt', e: 'navigated', d: e }); recordNavigation(e); };

// ───────────── events ─────────────
chrome.tabs.onUpdated.addListener((id, change, tab) => { void ready.then(() => { demo.updated(id, change, tab); if (change.status === 'loading') void link.kick(); }); });
chrome.tabs.onActivated.addListener(() => { void ready.then(() => link.kick()); });
chrome.tabs.onCreated.addListener((tab) => { void ready.then(() => demo.created(tab)); });
chrome.tabs.onRemoved.addListener((id) => { void ready.then(() => demo.removed(id)); });
chrome.runtime.onStartup.addListener(() => { void ready.then(() => link.kick()); });
chrome.runtime.onInstalled.addListener(() => { void ready.then(() => link.kick()); });
chrome.alarms.onAlarm.addListener(() => { void ready.then(() => link.kick()); });
chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.managed) void ready.then(() => link.restart()); });
chrome.runtime.onMessage.addListener((m: Note, _s, answer) => {
  if (m.t !== 'popup') return;
  void ready.then(async () => {
    if (m.do === 'connect') void link.kick(true);
    if (m.do === 'disconnect') { await demo.release(); link.disconnect(); }
    const t = await demo.info();
    answer({ link: state.off ? 'off' : link.status, managed: link.managed, version: chrome.runtime.getManifest().version, tab: t && { title: t.title, url: t.url } } satisfies PopupState);
    badge();
  });
  return true;
});

// ───────────── client ─────────────
async function welcome(m: { state: typeof state.want }) {
  // A client that has just started knows nothing yet; what is on the page belongs to an earlier one and goes.
  state.want = m.state;
  save();
  badge();
  await demo.hosts();
  if (!state.want.capture) await film().catch(() => {}); // an earlier run of this worker may have left a recording behind
  await demo.resume();
  frames.top?.call('subtitle', state.want.subtitle).catch(() => {});
  frames.top?.call('card', state.want.card).catch(() => {});
  if (!state.want.subtitle && !state.want.card && !state.want.highlight) { state.cursor = null; frames.top?.call('clear', {}).catch(() => {}); }
  void highlight(state.want.highlight);
  void frames.everywhere('record', { on: state.want.recording });
  void frames.everywhere('presenterKeys', { on: state.want.presenterKeys });
  if (state.want.capture) void film().catch(() => {});
}
/**
 * The page is left as it is while the client comes back, which takes a second or two. A client that is gone for good must not leave a
 * card in front of the user's page. One that returns even later sends everything again.
 */
let tidying: ReturnType<typeof setTimeout> | undefined;
function tidyLater() {
  clearTimeout(tidying);
  tidying = setTimeout(() => {
    const w = state.want;
    if (link.connected || !(w.subtitle || w.card || w.highlight || w.recording || w.presenterKeys || w.capture)) return;
    if (w.capture) void handlers.stopCapture({}, 0).catch(() => {});
    void handlers.clearOverlay({}, 0).catch(() => {});
    if (w.recording) void handlers.recording({ on: false }, 0).catch(() => {});
    if (w.presenterKeys) void handlers.presenterKeys({ on: false }, 0).catch(() => {});
  }, 10_000);
}
function badge() {
  const on = link.connected;
  void chrome.action.setBadgeText({ text: on ? '●' : '' });
  void chrome.action.setBadgeBackgroundColor({ color: '#e8912d' });
}

type Handlers = { [K in Method]: (p: Methods[K][0], id: number) => Promise<Methods[K][1] | typeof BINARY_SENT> };
const handlers: Handlers = {
  tabs: () => demo.tabs(),
  openTab: async ({ url }) => {
    const sig = actions.signal();
    try { return await demo.open(url, sig); } finally { sig.done(); }
  },
  useTab: ({ id }) => demo.use(id),
  navigate: async ({ url, timeout }) => {
    const sig = actions.signal();
    try { return await demo.navigate(url, timeout, sig); } catch (e) { if (e instanceof Fail) return { ok: false, code: e.code, message: redactEntry(e.message) }; throw e; } finally { sig.done(); }
  },
  find: async ({ target, timeout }): Promise<Found | null> => {
    const sig = actions.signal();
    try {
      const until = Date.now() + timeout;
      const off = await demo.ready(until, -1, undefined, sig);
      if (off) { if (off.code === 'blocked_host') throw new Fail(off.code, off.message!); return null; }
      const { f, hit } = await locate(frames, target, Math.max(0, until - Date.now()), sig);
      return { ref: hit.ref, rect: await frames.rectToTop(f, hit.rect), index: hit.index, desc: redactEntry(hit.desc) };
    } catch (e) { if (e instanceof Fail && (e.code === 'not_found' || e.code === 'not_visible')) return null; throw e; } finally { sig.done(); }
  },
  act: async ({ action, ref, animate }) => {
    const r = await actions.act(action, ref, animate);
    if (r.desc) r.desc = redactEntry(r.desc);
    if (r.message) r.message = redactEntry(r.message);
    return r;
  },
  check: async ({ cond, timeout }) => {
    const sig = actions.signal();
    try { const result = await check(frames, demo, cond, timeout, sig); return { ...result, detail: redactEntry(result.detail) }; }
    catch (e) { return { ok: false, detail: redactEntry((e as Error).message) }; } finally { sig.done(); }
  },
  snapshot: ({ maxChars, visibleOnly }) => snapshot(maxChars, visibleOnly),
  screenshot: async ({ quality }, id) => {
    const b = await screenshot(quality);
    link.binary(packBinary({ kind: BIN_RESULT, id, ...jpegSize(b), time: Date.now() }, b));
    return BINARY_SENT;
  },
  subtitle: async (s) => { state.want.subtitle = s; save(); await frames.top?.call('subtitle', s); return null; },
  card: async (c) => { state.want.card = c; save(); await frames.top?.call('card', c); return null; },
  highlight: (h) => highlight(h),
  clearOverlay: async () => {
    Object.assign(state.want, { subtitle: null, card: null });
    state.cursor = null;
    save();
    await highlight(null);
    await frames.top?.call('clear', {});
    return null;
  },
  startCapture: async (o) => { state.want.capture = o; save(); await film(); return null; },
  stopCapture: async () => { state.want.capture = null; save(); await film(); return null; },
  recording: async ({ on }) => {
    state.want.recording = on;
    save();
    await frames.everywhere('record', { on });
    if (on) { const t = await demo.info(); if (t) recordNavigation({ url: t.url, title: t.title }, true); } else { await sleep(50); await recordQueue; }
    return null;
  },
  presenterKeys: async ({ on }) => { state.want.presenterKeys = on; save(); await frames.everywhere('presenterKeys', { on }); return null; },
  hosts: async ({ hosts }) => { state.want.hosts = hosts; save(); await demo.hosts(); return null; },
  cancel: async () => { actions.cancel(); return null; },
  reload: async () => { state.want.capture = null; await film().catch(() => {}); setTimeout(() => chrome.runtime.reload(), 50); return null; },
  release: async () => {
    state.want.capture = null;
    await film().catch(() => {});
    await frames.top?.call('clear', {}).catch(() => {});
    await demo.release();
    return null;
  },
};
async function request(m: Method, p: unknown, id: number): Promise<unknown> {
  const h = handlers[m] as ((p: unknown, id: number) => Promise<unknown>) | undefined;
  if (!h) throw new Fail('error', `扩展不认识的请求：${String(m)}，请更新扩展`);
  await demo.hosts(); // a page opened before the registration is through would come up without our script
  return h(p, id);
}

// ───────────── what pages report ─────────────
frames.onReport = (f, m) => {
  if (m.t === 'hotkey') link.emit({ t: 'evt', e: 'hotkey', d: { name: m.name } });
  else if (m.t === 'userInput') { lastUserInput = Date.now(); link.emit({ t: 'evt', e: 'userInput', d: { kind: m.kind } }); }
  else if (m.t === 'recorded') recorded(f, m);
  else if (m.t === 'ringLost' && state.want.highlight) void highlight(state.want.highlight, undefined, 1500);
};
/** After a navigation the subtitle and the card come back with the page itself (init message); the highlight has to be found again. */
frames.onTop = () => { if (state.want.highlight) void highlight(state.want.highlight, undefined, 3000); };
debug.onDialog = (d) => link.emit({ t: 'evt', e: 'dialog', d });

// ───────────── highlight ─────────────
let ringRun = 0;
async function highlight(h: HighlightSpec | null, known?: Hit, timeout = 3000, again = false): Promise<boolean> {
  const my = ++ringRun;
  state.want.highlight = h;
  save();
  if (!h) { await frames.top?.call('ring', null).catch(() => {}); return true; }
  const sig = actions.signal();
  try {
    const { f, hit } = known ?? await locate(frames, h.target, timeout, sig);
    if (my !== ringRun) return true;
    const p = await f.call('prepare', { ref: hit.ref, timeout: 1500, enabled: false, animate: true }, 6000);
    // Scrolling there can have changed a virtual list.
    if (p.code === 'stale' && !again && my === ringRun) return await highlight(h, undefined, timeout, true);
    // Covered is fine here (a table under its own floating header), gone is not.
    if (!p.ok && p.code !== 'covered') return false;
    if (my !== ringRun) return true;
    const style = h.style ?? 'ring';
    if (f.id === 0) { await f.call('ring', { ref: hit.ref, caption: h.caption, style, animate: true }); return true; }
    await frames.toTop(f, { x: p.x || p.rect.x, y: p.y || p.rect.y }, true).catch(() => {});
    await frames.top?.call('ring', { rect: await frames.rectToTop(f, p.rect), radius: 4, caption: h.caption, style, animate: true });
    void followInFrame(my, f, hit.ref);
    return true;
  } catch { return false; } finally { sig.done(); }
}
/** The top page cannot see into another frame, so the position of the element is carried over from there. */
async function followInFrame(my: number, f: Frame, ref: string) {
  while (my === ringRun && f.alive) {
    const d = await f.call('describe', { ref }).catch(() => null);
    if (my !== ringRun) return;
    if (!d) break;
    const rect = await frames.rectToTop(f, d.rect).catch(() => null);
    await frames.top?.call('moveRing', { rect }).catch(() => {});
    await sleep(90);
  }
  if (my !== ringRun) return;
  await frames.top?.call('ring', null).catch(() => {});
  if (state.want.highlight) await highlight(state.want.highlight, undefined, 1500);
}

// ───────────── snapshot ─────────────
async function snapshot(maxChars: number, visibleOnly = false): Promise<PageSnapshot> {
  const off = await demo.ready(Date.now() + 5000);
  if (off?.code === 'blocked_host') throw new Fail('blocked_host', off.message!);
  const top = frames.top;
  if (!top) throw new Fail('timeout', '页面还没有加载完');
  const main = await top.call('snapshot', { maxChars, visibleOnly }, visibleOnly ? 2000 : 10_000);
  if (visibleOnly) {
    // Do not combine frames from another application or fall back to an older, unfiltered reader.
    if (!main.safeView) throw new Fail('timeout', '请刷新演示页，启用新版页面读取');
    return { url: displayUrl(main.url), safeView: true, title: '', tree: '', text: main.text, viewport: main.viewport, truncated: main.truncated };
  }
  let truncated = main.truncated;
  const fill = async (tree: string, inside: typeof main.frames, room: number, depth: number): Promise<string> => {
    for (const { token, key } of inside) {
      const at = tree.indexOf(token);
      if (at < 0) continue;
      const indent = ' '.repeat(at - (tree.lastIndexOf('\n', at) + 1));
      const f = depth < 4 ? frames.byKey(key) : null;
      const part = room > 200 ? await f?.call('snapshot', { maxChars: Math.max(500, Math.floor(room * 0.7)) }, 5000).catch(() => null) : null;
      let text = `- ${f ? '（内容省略）' : '（内容读不到）'}`;
      if (part) { text = await fill(part.tree, part.frames, room - part.tree.length, depth + 1); truncated ||= part.truncated; room -= text.length; }
      tree = tree.slice(0, at) + text.split('\n').map((l, i) => (i ? indent + l : l)).join('\n') + tree.slice(at + token.length);
    }
    return tree;
  };
  // The frames get what the page itself leaves over, and at least a quarter.
  const tree = await fill(main.tree, main.frames, Math.max(maxChars - main.tree.length, Math.floor(maxChars / 4)), 0);
  return { url: displayUrl(main.url), title: redactEntry(main.title), tree: redactEntry(tree), text: redactEntry(main.text), viewport: main.viewport, truncated };
}

// ───────────── pictures ─────────────
async function screenshot(quality: number): Promise<Uint8Array<ArrayBuffer>> {
  const t = await demo.need();
  if (debug.on(t.id!)) { try { return await debug.screenshot(quality); } catch { /* the plain way then */ } }
  if (!t.active) { await chrome.tabs.update(t.id!, { active: true }); await sleep(150); }
  const url = await limited(() => chrome.tabs.captureVisibleTab(t.windowId, { format: 'jpeg', quality }));
  return toBytes(url.slice(url.indexOf(',') + 1));
}
let shotAt = 0;
let shots: Promise<unknown> = Promise.resolve();
/** Chrome allows two captureVisibleTab calls per second. */
function limited<T>(run: () => Promise<T>): Promise<T> {
  const p = shots.then(async () => { await sleep(Math.max(0, shotAt + 520 - Date.now())); shotAt = Date.now(); return run(); });
  shots = p.catch(() => {});
  return p;
}
debug.onFrame = ({ data, time }) => {
  // A slow client gets fewer frames rather than late ones.
  if (link.backlog > 3_000_000) return;
  link.binary(packBinary({ kind: BIN_FRAME, id: 0, ...jpegSize(data), time }, data));
};
debug.onLost = () => {
  if (!state.want.capture) return;
  // Chrome detaches when the tab closes; the demo may be going on in the tab before.
  setTimeout(() => { if (state.want.capture) void film().catch(() => {}); }, 300);
};
/** Starts or ends the recording, whichever is wanted. One at a time: a start that overtook the end of the one before would be lost. */
let filming: Promise<unknown> = Promise.resolve();
function film(): Promise<void> {
  const run = filming.then(async () => {
    const o = state.want.capture;
    if (!o) {
      await debug.stopCapture();
      // In the user's own Chrome this also takes the "is debugging" bar away.
      if (!link.managed || !debug.on(state.tab)) await debug.detach(state.tab);
      return;
    }
    const t = await demo.need();
    debug.forget();
    if (!(await attach(t.id!))) throw new Fail('error', '录不了画面：Chrome 不允许调试这个标签页');
    await debug.startCapture(o);
  });
  filming = run.catch(() => {});
  return run;
}
const attach = debug.attach.bind(debug);
/** When the demo moves to a new tab, the recording moves with it. */
debug.attach = async (tab) => {
  const was = debug.on(tab);
  const ok = await attach(tab);
  if (ok && !was && state.want.capture) await film().catch(() => {});
  return ok;
};

// ───────────── recording ─────────────
let recordQueue: Promise<unknown> = Promise.resolve();
let lastStep = 0, lastUserInput = 0;
function recorded(f: Frame, m: Extract<FromContent, { t: 'recorded' }>) {
  if (!state.want.recording) return;
  lastStep = Date.now();
  const e = { ...m.e };
  recordQueue = recordQueue.then(async () => {
    if (f.id !== 0 && e.target) {
      // Would the same locator lead somewhere else in the whole page? Then say which iframe is meant.
      const sig = actions.signal();
      const first = await locate(frames, e.target, 0, sig).catch(() => null);
      sig.done();
      if (first && first.f !== f) {
        for (const p of frames.list()) {
          const within = f.key ? await p.call('childLocator', { key: f.key }, 1000).catch(() => null) : null;
          if (within) { e.target = (e.target as object[]).map((l) => ({ ...l, within })) as typeof e.target; break; }
        }
      }
    }
    await emitStep(e);
  }).catch(() => {});
}
async function emitStep(e: Omit<RecordedEvent, 'url' | 'title' | 'image'>) {
  const before = await demo.info();
  if (!before) return;
  await sleep(350); // the picture shows the result of the step
  const image = await thumbnail().catch(() => undefined);
  link.emit({ t: 'evt', e: 'recorded', d: publicRecording({ ...e, url: before.url, title: before.title, ...(image ? { image } : {}) }) });
}
/** Opening an address is a step of its own only when no click or key led there. */
function recordNavigation(t: { url: string; title: string }, start = false) {
  if (!state.want.recording || !/^https?:/.test(t.url)) return;
  if (!start && Date.now() - Math.max(lastStep, lastUserInput) < 5000) return;
  const at = Date.now();
  recordQueue = recordQueue.then(() => emitStep({ kind: 'navigate', at, value: displayUrl(t.url) })).catch(() => {});
}
async function thumbnail(): Promise<string> {
  const bmp = await createImageBitmap(new Blob([await screenshot(70)], { type: 'image/jpeg' }));
  const k = Math.min(1, 480 / bmp.width);
  const c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const b = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.6 })).arrayBuffer());
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return `data:image/jpeg;base64,${btoa(s)}`;
}

// ───────────── start ─────────────
void (async () => {
  await loadState();
  link.managed = !!(await managedConfig())?.token;
  if (!(await chrome.alarms.get('look'))) await chrome.alarms.create('look', { periodInMinutes: 0.5 });
  void link.kick();
  tidyLater();
})();
self.addEventListener('unhandledrejection', (e) => {
  // Frames vanish in the middle of calls all the time; everything else should be visible in the extension's error list.
  if ((e as PromiseRejectionEvent).reason instanceof Gone) e.preventDefault();
});
