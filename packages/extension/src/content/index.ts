// Content script, one per frame of pages on the allowed hosts. In any tab but the demo tab it says hello once, is told to sleep, and
// does nothing further: no observers, no listeners.
import { type ContentOps, type FromContent, type Note, type Op, PORT_NAME, type ToContent } from '../shared/messages.ts';
import * as anchor from './anchor.ts';
import { closeDialogs } from './dialogs.ts';
import { boxOf, contains, elementAt, nextChange, settled, stopWatching, toRect, watchChanges } from './dom.ts';
import { drawn } from './drawn.ts';
import { describe, visibleProxy } from './aria.ts';
import { fetchFields } from './fetch.ts';
import { announce, child, childLocator, listenForFrames, myKey, stopListening } from './frames.ts';
import { active, commit, edit, forceValue, pressKeys, readValue, typeInto } from './keyboard.ts';
import { deref, look, LocatorError, setRefBase, showsText, toReply } from './locate.ts';
import { Overlay } from './overlay/index.ts';
import { aim, clickAt, moveTo, prepare } from './pointer.ts';
import { Recorder } from './record.ts';
import { scroll } from './scroll.ts';
import { rememberPopups, selectDone, selectKind, selectNative, selectOption } from './select.ts';
import { snapshot } from './snapshot.ts';
import { visiblePage } from './visible-page.ts';

const need = (ref: string): Element => { const el = deref(ref); if (!el) throw new Error('stale'); return el; };

// ───────────── telling our input from the person's ─────────────
let guardUntil = 0;
let landedOn: Element | null = null;
let presenterKeys = false;
const guarded = () => performance.now() < guardUntil;

let toldAt: Record<string, number> = {};
function tellInput(kind: string) {
  const now = performance.now();
  if (now - (toldAt[kind] ?? -1000) < 400) return;
  toldAt[kind] = now;
  post({ t: 'userInput', kind });
}
function onPointer(e: PointerEvent) {
  if (!e.isTrusted) return;
  const el = e.composedPath()[0];
  if (guarded()) { landedOn = el instanceof Element ? el : null; return; }
  tellInput('click');
}
let mouse = { x: -1, y: -1, n: 0 };
function onMove(e: MouseEvent) {
  if (!e.isTrusted || guarded()) return;
  // Chrome repeats the last position when the page under a resting mouse changes.
  if (mouse.x >= 0 && Math.abs(e.clientX - mouse.x) + Math.abs(e.clientY - mouse.y) > 3) mouse.n++;
  mouse = { x: e.clientX, y: e.clientY, n: mouse.n };
  if (mouse.n >= 3) { mouse.n = 0; overlay.cursorAside(); }
}
function onKey(e: KeyboardEvent) {
  if (!e.isTrusted || guarded()) return;
  const name = hotkey(e);
  if (name) {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) post({ t: 'hotkey', name });
    return;
  }
  if (!/^(Control|Alt|Shift|Meta|AltGraph|CapsLock)$/.test(e.key)) tellInput('type');
}
function hotkey(e: KeyboardEvent): 'pause' | 'next' | 'prev' | 'stop' | null {
  if (e.ctrlKey && e.altKey && !e.shiftKey && !e.metaKey) {
    switch (e.code) { case 'Space': return 'pause'; case 'ArrowRight': return 'next'; case 'ArrowLeft': return 'prev'; case 'Escape': return 'stop'; }
  }
  if (presenterKeys && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) { if (e.code === 'PageDown') return 'next'; if (e.code === 'PageUp') return 'prev'; }
  return null;
}

const overlay = new Overlay();
overlay.onRingLost = () => post({ t: 'ringLost' });
const recorder = new Recorder((e) => post({ t: 'recorded', e }), (e) => guarded() || (e instanceof KeyboardEvent && !!hotkey(e)));

// ───────────── operations ─────────────
let waits = new AbortController();
const ops: ContentOps = {
  async query({ locs, wait }) {
    const until = performance.now() + wait;
    for (;;) {
      let l;
      try { l = look(locs); } catch (e) { if (e instanceof LocatorError) return { error: e.message }; throw e; }
      if (l.match || l.frames.length || performance.now() >= until) return toReply(l, locs);
      await nextChange(until - performance.now());
    }
  },
  describe({ ref }) { const el = deref(ref), p = el && visibleProxy(el); return el && p ? { desc: describe(el), rect: toRect(boxOf(p)) } : null; },
  prepare: (a) => prepare(a, waits.signal), aim,
  leaves({ items }) {
    return items.map((i) => {
      try {
        if (i.k === 'text') return { ok: showsText(i.text) };
        const { match: m, frames } = look(i.locs);
        return { ok: !!m, ...(i.k === 'value' && m ? { value: readValue(m.el) } : {}), ...(m || !frames.length ? {} : { frames }) };
      } catch (e) { if (e instanceof LocatorError) return { ok: false, error: e.message }; throw e; }
    });
  },
  async changed({ ms }) { await nextChange(ms); return null; },
  async settled({ quiet, max }) { await settled(quiet, max); return null; },
  async drawn({ quiet, max }) { await drawn(quiet, max, waits.signal); return null; },
  async cancelWaits() { waits.abort(); waits = new AbortController(); return null; },

  guard({ ms }) { arm(); if (ms > 0 && !guarded()) landedOn = null; guardUntil = ms > 0 ? performance.now() + ms : 0; return null; },
  landed({ ref }) {
    if (!landedOn) return { at: 'nowhere' };
    const el = deref(ref), p = el && visibleProxy(el), hit = landedOn;
    if (el && (contains(el, hit) || (p && contains(p, hit)) || contains(hit, el))) return { at: 'target' };
    if (el instanceof HTMLInputElement && [...(el.labels ?? [])].some((l) => contains(l, hit))) return { at: 'target' };
    return { at: 'elsewhere', desc: describe(hit) };
  },

  click({ ref, x, y, count, button }) { return clickAt(need(ref), { x, y }, count, button); },
  hover({ ref, x, y }) { const el = need(ref), hit = elementAt(x, y); moveTo(hit && contains(el, hit) ? hit : el, { x, y }); return null; },
  edit,
  async type({ ref, text, clear, delay }) { const el = need(ref); await typeInto(el, text, clear, delay); return { value: readValue(el) }; },
  value({ ref }) { return readValue(need(ref)); },
  setValue({ ref, text }) { const el = need(ref); forceValue(el, text); return { value: readValue(el) }; },
  commit({ ref }) { const el = deref(ref); if (el) commit(el); return null; },
  press({ keys }) { pressKeys(keys); return null; },
  focus() { const a = active(); return a && a !== document.body && a !== document.documentElement && !a.matches('iframe, frame') ? 'inside' : 'none'; },
  selectKind, selectNative,
  popups() { rememberPopups(); return null; },
  selectOption: (a) => selectOption(a, waits.signal), selectDone, scroll, closeDialogs,
  fetch: (a) => fetchFields(a, waits.signal),
  snapshot({ maxChars, visibleOnly }) { return visibleOnly ? visiblePage(maxChars) : snapshot(maxChars); },

  announce() { announce(); return null; },
  child: child as unknown as ContentOps['child'],
  childLocator({ key }) { return childLocator(key); },

  subtitle(a) { overlay.setSubtitle(a); return null; },
  card(a) { overlay.setCard(a); return null; },
  async cursor({ x, y, animate }) { await overlay.moveCursor(x, y, animate); return null; },
  ripple({ x, y, count }) { overlay.ripple(x, y, count); return null; },
  focusRect({ rect }) { overlay.setFocus(rect); return null; },
  ring(a) { overlay.setRing(a); return null; },
  moveRing({ rect }) { overlay.moveRing(rect); return null; },
  clear() { overlay.clear(); return null; },

  record({ on }) { recorder.set(on); return null; },
  presenterKeys({ on }) { presenterKeys = on; return null; },
};
/** These run page code, which may leave the page before the answer is out. */
const LEAVING = new Set<Op>(['click', 'press', 'type', 'setValue', 'commit', 'selectNative', 'closeDialogs']);

// ───────────── connection to the service worker ─────────────
let port: chrome.runtime.Port | null = null;
let awake = false;
function post(m: FromContent) { try { port?.postMessage(m); } catch { /* the service worker is restarting; the port is about to close */ } }

function connect() {
  if (port) return;
  // After the extension was reloaded this copy belongs to nobody; the new one is put into the page by the service worker.
  if (!chrome.runtime?.id) { sleepNow(); return; }
  let p: chrome.runtime.Port;
  try { p = chrome.runtime.connect({ name: PORT_NAME }); } catch { sleepNow(); return; }
  port = p;
  let asleep = false;
  p.onMessage.addListener((m: ToContent) => {
    if (m.t === 'sleep') { asleep = true; sleepNow(); p.disconnect(); port = null; }
    else if (m.t === 'init') wake(m);
    else void run(p, m);
  });
  p.onDisconnect.addListener(() => {
    void chrome.runtime?.lastError;
    if (port === p) port = null;
    // The service worker was stopped. Connecting again starts it, which also brings the client back within a second.
    if (!asleep && awake) setTimeout(connect, 60);
  });
  post({ t: 'hi', key: myKey });
  if (document.readyState !== 'loading') post({ t: 'ready', loaded: document.readyState === 'complete' });
}
async function run(p: chrome.runtime.Port, m: Extract<ToContent, { t: 'call' }>) {
  const answer = (a: FromContent) => { try { p.postMessage(a); } catch { /* port closed meanwhile */ } };
  try {
    if (LEAVING.has(m.op)) answer({ t: 'going', id: m.id });
    const r = await (ops[m.op] as (a: unknown) => unknown)(m.a);
    answer({ t: 'done', id: m.id, ok: true, r: r ?? null });
  } catch (e) { answer({ t: 'done', id: m.id, ok: false, error: (e as Error).message || String(e) }); }
}

function wake(m: Extract<ToContent, { t: 'init' }>) {
  setRefBase(m.refBase);
  presenterKeys = m.presenterKeys;
  if (!awake) {
    awake = true;
    watchChanges();
    arm();
    announce();
    if (m.top) anchor.hold();
    if (m.top) overlay.restore({ subtitle: m.subtitle, card: m.card, cursor: m.cursor });
  } else if (m.top) { overlay.setSubtitle(m.subtitle); overlay.setCard(m.card); }
  recorder.set(m.recording);
}
/** Repeated before every action: document.open() removes the listeners of a page that writes itself anew. Adding twice does no harm. */
function arm() {
  listenForFrames();
  addEventListener('pointerdown', onPointer, true);
  addEventListener('keydown', onKey, true);
  if (window === top) addEventListener('mousemove', onMove, { capture: true, passive: true });
}
function sleepNow() {
  stopListening();
  if (!awake) return;
  awake = false;
  stopWatching();
  removeEventListener('pointerdown', onPointer, true);
  removeEventListener('keydown', onKey, true);
  removeEventListener('mousemove', onMove, true);
  recorder.set(false);
  overlay.clear();
  anchor.release();
}

declare global { var smartpresalesContent: boolean | undefined }
// The script can arrive twice, registered and injected; the second copy leaves at once.
if (!globalThis.smartpresalesContent) {
  globalThis.smartpresalesContent = true;
  listenForFrames(); // before any script of the page, so that the page never sees our messages
  chrome.runtime.onMessage.addListener((m: Note) => { if (m.t === 'activate') connect(); });
  addEventListener('pageshow', (e) => { if (e.persisted && awake) connect(); });
  document.addEventListener('DOMContentLoaded', () => { post({ t: 'ready', loaded: false }); overlay.check(); });
  addEventListener('load', () => post({ t: 'ready', loaded: true }));
  // A page loaded in advance is not shown yet and may never be.
  if ((document as Document & { prerendering?: boolean }).prerendering) document.addEventListener('prerenderingchange', connect, { once: true });
  else connect();
}
