// The content scripts of the demo tab: one port per frame, calls with answers, and positions translated from a frame to the window.
import { hostAllowed } from '../../../core/src/browser/protocol.ts';
import { type FromContent, type Op, type OpArgs, type OpResult, type Point, PORT_NAME, type Rect, type ToContent } from '../shared/messages.ts';
import { Fail, ready, save, sleep, state } from './state.ts';

/** The frame went away (navigation, removed iframe) before it answered. `going`: after it had started to run page code. */
export class Gone extends Error {
  readonly going: boolean;
  constructor(going: boolean) { super('页面已经离开'); this.going = going; }
}
interface Waiting { resolve: (v: unknown) => void; reject: (e: Error) => void; going: boolean; timer: ReturnType<typeof setTimeout> }

export class Frame {
  readonly port: chrome.runtime.Port;
  readonly id: number;
  readonly doc: number;
  key = '';
  parsed = false;
  parsedAt = 0;
  loaded = false;
  alive = true;
  private n = 1;
  private readonly waiting = new Map<number, Waiting>();
  constructor(port: chrome.runtime.Port, doc: number) { this.port = port; this.id = port.sender!.frameId ?? 0; this.doc = doc; }

  call<K extends Op>(op: K, a: OpArgs<K>, timeout = 10_000): Promise<OpResult<K>> {
    if (!this.alive) return Promise.reject(new Gone(false));
    const id = this.n++;
    return new Promise<OpResult<K>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Fail('timeout', '页面没有响应，可能弹出了系统对话框（alert/confirm），请先处理'));
      }, timeout);
      this.waiting.set(id, { resolve: resolve as (v: unknown) => void, reject, going: false, timer });
      this.send({ t: 'call', id, op, a });
    });
  }
  send(m: ToContent) { try { this.port.postMessage(m); } catch { this.end(); } }
  receive(m: FromContent) {
    if (m.t === 'going') { const w = this.waiting.get(m.id); if (w) w.going = true; return; }
    if (m.t !== 'done') return;
    const w = this.waiting.get(m.id);
    if (!w) return;
    this.waiting.delete(m.id);
    clearTimeout(w.timer);
    if (m.ok) w.resolve(m.r); else w.reject(m.error === 'stale' ? new Fail('stale', '元素已经从页面上消失') : new Error(m.error));
  }
  end() {
    if (!this.alive) return;
    this.alive = false;
    for (const w of this.waiting.values()) { clearTimeout(w.timer); w.reject(new Gone(w.going)); }
    this.waiting.clear();
  }
}

/** Numbers per document. Refs stay unique for the whole browser session, so an old one is never taken for something new. */
const REF_BLOCK = 100_000;

export class Frames {
  private readonly all = new Map<number, Frame>();
  /** told about everything a page reports by itself */
  onReport: (f: Frame, m: FromContent) => void = () => {};
  onTop: (f: Frame) => void = () => {};
  managed: () => boolean = () => false;

  constructor() {
    chrome.runtime.onConnect.addListener((port) => { if (port.name === PORT_NAME) this.accept(port); });
  }

  private accept(port: chrome.runtime.Port) {
    // Messages that arrive before the state is loaded must not get lost.
    const early: FromContent[] = [];
    let frame: Frame | null = null, closed = false;
    port.onMessage.addListener((m: FromContent) => { if (frame) this.handle(frame, m); else early.push(m); });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      closed = true;
      if (!frame) return;
      frame.end();
      if (this.all.get(frame.id) === frame) this.all.delete(frame.id);
    });
    void ready.then(() => {
      const s = port.sender!;
      if (closed) return;
      const url = s.url ?? '';
      // about:blank and srcdoc frames belong to the page that made them.
      const allowed = /^about:/.test(url) || hostAllowed(url, state.want.hosts);
      if (s.tab?.id === undefined || s.tab.id !== state.tab || !allowed) { port.postMessage({ t: 'sleep' } satisfies ToContent); port.disconnect(); return; }
      frame = new Frame(port, state.docs++);
      save();
      this.all.get(frame.id)?.end();
      this.all.set(frame.id, frame);
      if (frame.id === 0) for (const [id, f] of this.all) if (id !== 0 && !f.alive) this.all.delete(id);
      frame.send({
        t: 'init', top: frame.id === 0, refBase: frame.doc * REF_BLOCK, managed: this.managed(), recording: state.want.recording, presenterKeys: state.want.presenterKeys,
        subtitle: frame.id === 0 ? state.want.subtitle : null, card: frame.id === 0 ? state.want.card : null, cursor: frame.id === 0 ? state.cursor : null,
      });
      for (const m of early) this.handle(frame, m);
      if (frame.id === 0) this.onTop(frame);
    });
  }
  private handle(f: Frame, m: FromContent) {
    if (m.t === 'hi') f.key = m.key;
    else if (m.t === 'ready') { if (!f.parsed) { f.parsed = true; f.parsedAt = Date.now(); } if (m.loaded) f.loaded = true; } else if (m.t === 'going' || m.t === 'done') f.receive(m);
    else if (this.all.get(f.id) === f) this.onReport(f, m);
  }

  get top(): Frame | null { const f = this.all.get(0); return f?.alive ? f : null; }
  /** top frame first */
  list(): Frame[] { return [...this.all.values()].filter((f) => f.alive).sort((a, b) => a.id - b.id); }
  byRef(ref: string): Frame | null { const doc = Math.floor(Number(ref.replace(/^e/, '')) / REF_BLOCK); return this.list().find((f) => f.doc === doc) ?? null; }
  byKey(key: string): Frame | null { return this.list().find((f) => f.key === key) ?? null; }
  /** the same request to every frame; those that cannot answer are left out */
  async everywhere<K extends Op>(op: K, a: OpArgs<K>, timeout = 3000): Promise<{ f: Frame; r: OpResult<K> }[]> {
    const got = await Promise.all(this.list().map((f) => f.call(op, a, timeout).then((r) => ({ f, r }), () => null)));
    return got.filter((x) => x !== null);
  }
  /** the demo moves to another tab */
  drop() {
    for (const f of this.all.values()) { f.send({ t: 'sleep' }); f.end(); }
    this.all.clear();
  }

  // ───────────── positions ─────────────
  /** Point of a frame → point of the window. `clear` is false when something in an outer page lies on top there. */
  async toTop(f: Frame, p: Point, reveal: boolean): Promise<Point & { clear: boolean; sx: number; sy: number }> {
    let at = { ...p }, clear = true, cur = f, sx = 1, sy = 1;
    for (let depth = 0; cur.id !== 0 && depth < 8; depth++) {
      const up = await this.parentOf(cur, at, reveal);
      if (!up) throw new Fail('not_visible', '找不到元素所在的内嵌页面');
      at = { x: up.g.x + at.x * up.g.sx, y: up.g.y + at.y * up.g.sy };
      sx *= up.g.sx; sy *= up.g.sy;
      clear &&= up.g.clear;
      cur = up.f;
    }
    return { ...at, clear, sx, sy };
  }
  async rectToTop(f: Frame, r: Rect): Promise<Rect> {
    if (f.id === 0) return r;
    const p = await this.toTop(f, r, false);
    return { x: p.x, y: p.y, width: r.width * p.sx, height: r.height * p.sy };
  }
  private async parentOf(f: Frame, at: Point, reveal: boolean) {
    for (let i = 0; i < 4; i++) {
      for (const o of this.list()) {
        if (o === f) continue;
        const g = await o.call('child', { key: f.key, at, reveal }, 3000).catch(() => null);
        if (g) return { f: o, g };
      }
      // The parent's script came later than the child's message: let the child say it again.
      await f.call('announce', {}, 1000).catch(() => {});
      await sleep(40);
    }
    return null;
  }
}
