// Subtitle, drawn cursor, highlight and cards on top of the page.
//
// Everything lives in one popover element attached to <html>. A popover is painted in the browser's top layer, above any z-index and,
// as long as it was opened last, above native dialogs and full-screen elements; so it is opened again whenever something else joins
// the top layer. The closed shadow root keeps page styles out, and constructed style sheets work under a strict CSP.
import type { DesiredState, Point, Rect } from '../../shared/messages.ts';
import { visibleProxy } from '../aria.ts';
import { closest, contains, elementAt, frame, queryAll, shownRect, sleep } from '../dom.ts';
import { deref } from '../locate.ts';
import { type IconName, icon, pointer } from './icons.ts';
import { CSS_TEXT } from './style.ts';

type Card = NonNullable<DesiredState['card']>;
type Sub = NonNullable<DesiredState['subtitle']>;
interface Ring { ref?: string; rect?: Rect | null; radius?: number; caption?: string; style: 'ring' | 'spotlight'; animate: boolean }

const HOST = 'smartpresales-overlay';
/** What puts itself over the whole page, with or without a mask: Element Plus and UI, Ant Design, Naive, Arco, TDesign, MUI, Bootstrap. */
const MODAL = 'dialog, [aria-modal=true], .el-overlay, .v-modal, .ant-modal-root, .ant-drawer, .n-modal-container, .n-drawer-container, .arco-modal-container, .arco-drawer-container, .t-dialog__ctx, .t-drawer, .MuiModal-root, .modal, .modal-backdrop';
const div = (cls: string, ...kids: (Node | string)[]) => { const d = document.createElement('div'); if (cls) d.className = cls; d.append(...kids); return d; };
const hits = (a: Rect, b: Rect, gap = 0) => a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export class Overlay {
  /** the element the ring follows has left the page */
  onRingLost: () => void = () => {};
  private host: HTMLElement | null = null;
  private layer!: HTMLElement;
  private subEl!: HTMLElement;
  private cursorEl!: HTMLElement;
  private ringEl!: HTMLElement;
  private capEl!: HTMLElement;
  private scrimEl!: HTMLElement;
  private cardEl: HTMLElement | null = null;

  private sub: Sub | null = null;
  private cardData: Card | null = null;
  private ringData: Ring | null = null;
  private cursorAt: Point | null = null;
  private focus: Rect | null = null;
  private pages: ReturnType<typeof setTimeout>[] = [];
  private moving = 0;
  private looping = false;
  private topLayer: Element[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  private image: { canvas: HTMLCanvasElement; w: number; h: number } | null = null;

  // ───────────── container ─────────────
  private ensure() {
    if (!this.host) this.build();
    const host = this.host!;
    if (!host.isConnected) document.documentElement.append(host);
    if (!host.matches(':popover-open')) this.promote();
    if (!this.timer) {
      this.timer = setInterval(() => this.keep(), 300);
      document.addEventListener('toggle', this.onToggle, true);
      document.addEventListener('fullscreenchange', this.onFullscreen, true);
      addEventListener('resize', this.onResize);
    }
  }
  private build() {
    const host = document.createElement(HOST);
    host.popover = 'manual';
    host.setAttribute('aria-hidden', 'true');
    // Inline and !important: a page rule like "html > * { display: none }" must not reach it.
    const css: Record<string, string> = {
      all: 'initial', display: 'block', position: 'fixed', inset: '0', width: '100vw', height: '100vh', 'max-width': 'none', 'max-height': 'none', margin: '0', padding: '0', border: '0',
      background: 'transparent', overflow: 'visible', 'pointer-events': 'none', opacity: '1', visibility: 'visible', 'z-index': '2147483647', transform: 'none', filter: 'none',
    };
    for (const [k, v] of Object.entries(css)) host.style.setProperty(k, v, 'important');
    const root = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS_TEXT);
    root.adoptedStyleSheets = [sheet];
    this.subEl = div('sub');
    this.cursorEl = div('cursor', div('halo'), pointer());
    this.ringEl = div('ring', div('edge'));
    this.capEl = div('cap');
    this.scrimEl = div('scrim');
    this.layer = div('layer', this.ringEl, this.capEl, this.scrimEl, this.cursorEl, this.subEl);
    root.append(this.layer);
    this.host = host;
  }
  /** Opens the popover again, which puts it above everything that has joined the top layer since. */
  private promote() {
    const host = this.host!;
    this.topLayer = this.inTopLayer();
    try {
      if (host.matches(':popover-open')) host.hidePopover();
      host.showPopover();
    } catch { /* detached this very moment; the timer tries again */ }
  }
  private inTopLayer = () => queryAll(':modal, :popover-open, :fullscreen').filter((e) => e !== this.host);
  private onToggle = (e: Event) => { if (e.target !== this.host && this.host?.isConnected && this.inTopLayer().length) this.promote(); };
  private onFullscreen = () => { if (this.host?.isConnected) { this.promote(); this.layout(); } };
  private onResize = () => this.layout();
  /** Dialogs in shadow roots send no event we could hear, and pages throw away nodes they do not know. */
  private keep() {
    if (!this.host) return;
    if (!this.host.isConnected) { this.ensure(); this.layout(); return; }
    const now = this.inTopLayer();
    if (now.length !== this.topLayer.length || now.some((e, i) => e !== this.topLayer[i]) || !this.host.matches(':popover-open')) this.promote();
  }
  /** Called when the page has changed in some way that may have removed us. */
  check() { if (this.host && this.timer && !this.host.isConnected) this.keep(); }
  private idle() {
    if (this.sub || this.cardData || this.ringData || this.cursorAt) return;
    setTimeout(() => { if (!this.sub && !this.cardData && !this.ringData && !this.cursorAt) this.remove(); }, 400);
  }
  remove() {
    clearInterval(this.timer);
    this.timer = undefined;
    document.removeEventListener('toggle', this.onToggle, true);
    document.removeEventListener('fullscreenchange', this.onFullscreen, true);
    removeEventListener('resize', this.onResize);
    this.host?.remove();
    this.host = null;
    this.cardEl = null;
  }
  clear() {
    this.pages.forEach(clearTimeout);
    this.moving++;
    Object.assign(this, { sub: null, cardData: null, ringData: null, cursorAt: null, focus: null, image: null, looping: false });
    if (!this.host) return;
    for (const e of [this.subEl, this.cursorEl, this.ringEl, this.capEl, this.scrimEl, this.cardEl]) e?.classList.remove('on');
    this.idle();
  }
  /** After a navigation: everything back at once, without the entrance animations. */
  restore(s: { subtitle: Sub | null; card: Card | null; cursor: Point | null }) {
    if (!s.subtitle && !s.card && !s.cursor) return;
    this.ensure();
    this.layer.classList.add('still');
    if (s.cursor) { this.place(s.cursor); this.cursorAt = s.cursor; this.cursorEl.classList.add('on'); }
    this.setSubtitle(s.subtitle);
    this.setCard(s.card);
    void frame().then(frame).then(() => this.layer.classList.remove('still'));
  }
  private layout() {
    if (!this.host) return;
    if (this.sub) this.setSubtitle(this.sub);
    this.fitCard();
    this.placeRing(true);
  }

  // ───────────── subtitle ─────────────
  setSubtitle(s: Sub | null) {
    this.pages.forEach(clearTimeout);
    this.pages = [];
    const same = !!s && s.text === this.sub?.text && this.subEl?.classList.contains('on');
    this.sub = s;
    if (!s) { if (this.host) { this.subEl.classList.remove('on'); this.fitCard(); } this.idle(); return; }
    this.ensure();
    const el = this.subEl;
    el.dataset.size = s.style?.size ?? 'medium';
    el.dataset.at = s.style?.position ?? 'bottom';
    const parts = this.paginate(s.text);
    const show = (text: string, fade: boolean) => {
      const span = document.createElement('span');
      span.textContent = text;
      el.replaceChildren(span);
      // A block that has wrapped keeps the full width it was offered; the surface should end where the longer line does.
      const range = document.createRange();
      range.selectNodeContents(span);
      const lines = [...range.getClientRects()];
      if (lines.length > 1) span.style.width = `${Math.ceil(Math.max(...lines.map((r) => r.right)) - Math.min(...lines.map((r) => r.left))) + 2}px`;
      if (fade && !calm()) span.animate([{ opacity: 0.25 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
    };
    show(parts[0]!, el.classList.contains('on') && !same);
    this.dodge();
    el.classList.add('on');
    // A sentence too long for two lines is shown in parts, at about the pace it is spoken.
    let at = 0;
    parts.slice(0, -1).forEach((p, i) => { at += p.length * 215; this.pages.push(setTimeout(() => { show(parts[i + 1]!, true); this.dodge(); }, at)); });
    this.fitCard();
  }
  private paginate(text: string): string[] {
    const el = this.subEl;
    const span = document.createElement('span');
    el.replaceChildren(span);
    const fits = (t: string) => { span.textContent = t; const line = Number.parseFloat(getComputedStyle(el).fontSize) * 1.46; return span.getBoundingClientRect().height <= line * 2 + 2; };
    if (fits(text)) return [text];
    const out: string[] = [];
    let cur = '';
    for (const piece of text.split(/(?<=[，。；！？、：,;!?])|(?<=\. )/)) {
      if (cur && !fits(cur + piece)) {
        // Better to stop after a finished clause than to fill the line, unless that leaves almost nothing.
        const stop = Math.max(...[...'。；！？;'].map((c) => cur.lastIndexOf(c))) + 1;
        const n = stop > cur.length * 0.45 ? stop : cur.length;
        out.push(cur.slice(0, n));
        cur = cur.slice(n);
      }
      cur += piece;
      while (!fits(cur)) {
        let n = cur.length;
        while (n > 1 && !fits(cur.slice(0, n))) n = Math.floor(n * 0.9);
        out.push(cur.slice(0, n));
        cur = cur.slice(n);
      }
    }
    if (cur) out.push(cur);
    return out;
  }
  /** Moves the subtitle to the other edge while it would hide what is being shown. */
  private dodge() {
    if (!this.sub) return;
    const el = this.subEl, home = this.sub.style?.position ?? 'bottom';
    el.dataset.at = home;
    const about = [this.focus, this.ringRect()].filter((r) => r !== null).filter((r) => r.height < innerHeight * 0.45);
    if (!about.length) return;
    const at = (): Rect => { const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; };
    if (!about.some((r) => hits(at(), r, 6))) return;
    el.dataset.at = home === 'bottom' ? 'top' : 'bottom';
    if (about.some((r) => hits(at(), r, 6))) el.dataset.at = home;
  }
  setFocus(r: Rect | null) {
    this.focus = r;
    if (!this.host) return;
    this.dodge();
    if (this.cardData?.kind === 'task') this.fitCard();
  }

  // ───────────── cursor ─────────────
  private place(p: Point) { this.cursorEl.style.transform = `translate3d(${p.x}px, ${p.y}px, 0)`; }
  get cursor() { return this.cursorAt; }
  async moveCursor(x: number, y: number, animate: boolean): Promise<void> {
    this.ensure();
    const from = this.cursorAt ?? { x: innerWidth * 0.62, y: innerHeight * 0.7 };
    const shown = this.cursorEl.classList.contains('on');
    const my = ++this.moving;
    this.cursorEl.classList.remove('aside');
    this.cursorAt = { x, y };
    if (!shown) this.place(from);
    this.cursorEl.classList.add('on');
    const dx = x - from.x, dy = y - from.y, way = Math.hypot(dx, dy);
    if (!animate || way < 2 || document.visibilityState !== 'visible') { this.place({ x, y }); return; }
    if (!shown) await sleep(60);
    const time = calm() ? 120 : Math.min(820, 260 + way * 0.52);
    // A slight arc: a hand never moves the mouse along a ruler.
    const bend = calm() ? 0 : Math.min(46, way * 0.1) * (dx * dy >= 0 ? 1 : -1);
    const nx = -dy / way, ny = dx / way, start = performance.now();
    for (;;) {
      await frame();
      if (my !== this.moving) return;
      const t = Math.min(1, (performance.now() - start) / time);
      const e = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
      const b = 4 * e * (1 - e) * bend;
      this.place({ x: from.x + dx * e + nx * b, y: from.y + dy * e + ny * b });
      if (t >= 1) return;
    }
  }
  ripple(x: number, y: number, count: number) {
    if (!this.host) return;
    for (let i = 0; i < count; i++) {
      const r = div('ripple');
      r.style.left = `${x}px`;
      r.style.top = `${y}px`;
      this.layer.insertBefore(r, this.cursorEl);
      const steps = calm() ? [{ opacity: 0.8 }, { opacity: 0 }] : [{ opacity: 0.95, transform: 'scale(.18)' }, { opacity: 0.6, offset: 0.45 }, { opacity: 0, transform: 'scale(1)' }];
      const a = r.animate(steps, { duration: 560, delay: i * 150, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'both' });
      a.finished.then(() => r.remove(), () => r.remove());
    }
    if (!calm()) this.cursorEl.querySelector('svg')!.animate([{ transform: 'scale(1)' }, { transform: 'scale(.84)', offset: 0.35 }, { transform: 'scale(1)' }], { duration: 240, iterations: count });
  }
  /** The person has taken the real mouse: step back so that only one pointer catches the eye. */
  cursorAside() { if (this.host && this.cursorAt) this.cursorEl.classList.add('aside'); }

  // ───────────── highlight ─────────────
  private ringTarget(): Element | null { const el = this.ringData?.ref ? deref(this.ringData.ref) : null; return el && (visibleProxy(el) ?? el); }
  private ringRect(): Rect | null {
    const d = this.ringData;
    if (!d) return null;
    if (!d.ref) return d.rect ?? null;
    const el = this.ringTarget();
    if (!el) return null;
    const r = shownRect(el);
    return r.width < 1 || r.height < 1 || this.underneath(el, r) ? null : r;
  }
  private under = false;
  private lookedAt = 0;
  /** A dialog or drawer has been opened over the element since: a ring there would seem to belong to what lies on top. */
  private underneath(el: Element, r: Rect): boolean {
    const now = performance.now();
    if (now - this.lookedAt < 100) return this.under;
    this.lookedAt = now;
    const hit = elementAt(r.x + r.width / 2, r.y + r.height / 2), top = hit && !contains(el, hit) ? closest(hit, MODAL) : null;
    return (this.under = !!top && !contains(top, el));
  }
  setRing(d: Ring | null) {
    const had = this.ringData;
    this.ringData = d;
    this.lookedAt = 0;
    if (!d) { if (this.host) { this.ringEl.classList.remove('on'); this.capEl.classList.remove('on'); this.dodge(); } this.idle(); return; }
    this.ensure();
    this.ringEl.classList.toggle('spot', d.style === 'spotlight');
    const el = this.ringTarget();
    const radius = d.radius ?? (el ? Math.min(18, Number.parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0) : 0);
    this.ringEl.style.borderRadius = `${Math.max(6, radius + 5)}px`;
    this.capEl.replaceChildren(...(d.caption ? [d.caption, document.createElement('i')] : []));
    this.ringEl.classList.add('on');
    this.placeRing(true);
    this.dodge();
    if (this.cardData?.kind === 'task') this.fitCard();
    if (d.animate && d.style === 'ring' && !calm() && (had?.ref !== d.ref || !had)) {
      this.ringEl.firstElementChild!.animate([{ inset: '-16px', opacity: 0 }, { inset: '0', opacity: 1 }], { duration: 300, easing: 'cubic-bezier(.2,.8,.3,1)' });
    }
    if (!this.looping) { this.looping = true; void this.follow(); }
  }
  moveRing(rect: Rect | null) { if (this.ringData && !this.ringData.ref) this.ringData.rect = rect; }
  private ringAt = '';
  private async follow() {
    while (this.ringData && this.host) {
      if (this.ringData.ref && !deref(this.ringData.ref)) { this.ringEl.classList.remove('on'); this.capEl.classList.remove('on'); this.ringData = null; this.onRingLost(); break; }
      this.placeRing(false);
      await frame();
    }
    this.looping = false;
  }
  private placeRing(force: boolean) {
    if (!this.ringData || !this.host) return;
    const r = this.ringRect();
    this.ringEl.classList.toggle('on', !!r);
    if (!r) { this.capEl.classList.remove('on'); this.ringAt = ''; return; }
    const pad = 5, edge = 5;
    // Kept inside the window: a frame around something as wide as the page would otherwise not be visible at all.
    // Whole pixels keep the line crisp after the video has been compressed.
    const l = Math.round(Math.max(edge, r.x - pad)), t = Math.round(Math.max(edge, r.y - pad)), rr = Math.round(Math.min(innerWidth - edge, r.x + r.width + pad)), b = Math.round(Math.min(innerHeight - edge, r.y + r.height + pad));
    const key = [l, t, rr, b, innerWidth, innerHeight].map((n) => n.toFixed(1)).join();
    if (!force && key === this.ringAt) return;
    this.ringAt = key;
    Object.assign(this.ringEl.style, { transform: `translate(${l}px, ${t}px)`, width: `${Math.max(0, rr - l)}px`, height: `${Math.max(0, b - t)}px` });
    if (this.ringData.caption) this.placeCaption({ x: l, y: t, width: rr - l, height: b - t });
  }
  /** Next to the element on the first side with room, clear of the subtitle and the card. */
  private placeCaption(r: Rect) {
    const el = this.capEl, w = el.offsetWidth, h = el.offsetHeight, gap = 14, m = 10;
    const taken = [this.sub ? this.subEl : null, this.cardEl].filter((e) => e !== null).map((e) => e.getBoundingClientRect());
    const cx = Math.max(m, Math.min(innerWidth - w - m, r.x + r.width / 2 - w / 2)), cy = Math.max(m, Math.min(innerHeight - h - m, r.y + r.height / 2 - h / 2));
    const spots = [
      { side: 'below', x: cx, y: r.y + r.height + gap }, { side: 'above', x: cx, y: r.y - h - gap },
      { side: 'right', x: r.x + r.width + gap, y: cy }, { side: 'left', x: r.x - w - gap, y: cy },
    ];
    const free = (s: { x: number; y: number }) => s.x >= m - 1 && s.y >= m - 1 && s.x + w <= innerWidth - m + 1 && s.y + h <= innerHeight - m + 1 && !taken.some((k) => hits({ ...s, width: w, height: h }, k, 6));
    // No room beside it (a whole table is highlighted): inside, at the lower edge.
    const s = spots.find(free) ?? { side: 'in', x: cx, y: Math.max(m, Math.min(r.y + r.height - h - m, ...taken.filter((k) => k.top > innerHeight / 2).map((k) => k.top - h - m))) };
    el.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px)`;
    const tip = el.querySelector('i')!;
    const ax = Math.max(14, Math.min(w - 14, r.x + r.width / 2 - s.x)), ay = Math.max(12, Math.min(h - 12, r.y + r.height / 2 - s.y));
    const pos: Record<string, Partial<CSSStyleDeclaration>> = { below: { left: `${ax}px`, top: '0px' }, above: { left: `${ax}px`, top: `${h}px` }, right: { left: '0px', top: `${ay}px` }, left: { left: `${w}px`, top: `${ay}px` }, in: {} };
    Object.assign(tip.style, { left: '', top: '', display: s.side === 'in' ? 'none' : '' }, pos[s.side]);
    el.classList.add('on');
  }

  // ───────────── cards ─────────────
  setCard(c: Card | null) {
    const old = this.cardEl;
    this.cardData = c;
    this.cardEl = null;
    this.image = null;
    if (old) { old.classList.remove('on'); setTimeout(() => old.remove(), 260); }
    if (!c) { if (this.host) this.scrimEl.classList.remove('on'); this.idle(); return; }
    this.ensure();
    const el = div(`card ${c.kind}`);
    const tag = (name: IconName, text: string) => div('tag', icon(name), text);
    const head = c.title ? div('head', c.title) : null, body = c.body ? div('body', c.body) : null;
    const add = (...n: (Node | null)[]) => el.append(...n.filter((x) => x !== null));
    if (c.kind === 'question') add(tag('question', '提问'), head, body);
    else if (c.kind === 'task') add(tag('task', '请您操作'), head, body);
    else if (c.kind === 'notice') { const box = div(''); box.append(...[head, body].filter((x) => x !== null)); add(icon('notice'), box); }
    else if (c.kind === 'answer') {
      add(tag('answer', '回答'), head, body);
      if (c.sources?.length) { const list = div('', ...c.sources.slice(0, 4).map((s) => { const p = document.createElement('p'); p.textContent = s; return p; })); const b = document.createElement('b'); b.textContent = '出处'; add(div('src', b, list)); }
    } else {
      const canvas = document.createElement('canvas');
      add(canvas, head, body);
      if (c.image) void this.draw(canvas, c.image);
    }
    this.layer.insertBefore(el, this.cursorEl);
    this.cardEl = el;
    this.scrimEl.classList.toggle('dark', c.kind === 'image');
    this.scrimEl.classList.toggle('on', c.kind === 'image' || c.kind === 'answer');
    this.fitCard();
    void el.offsetWidth; // so that the entrance is a transition
    el.classList.add('on');
  }
  /** Drawn on a canvas because the page's img-src rule may forbid data: images; decoding a blob is not subject to it. */
  private async draw(canvas: HTMLCanvasElement, url: string) {
    const m = /^data:([\w/+.-]+);base64,(.+)$/s.exec(url);
    if (!m) return;
    try {
      const bytes = Uint8Array.from(atob(m[2]!), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bytes], { type: m[1]! }));
      canvas.width = bmp.width;
      canvas.height = bmp.height;
      canvas.getContext('2d')!.drawImage(bmp, 0, 0);
      if (this.cardEl?.contains(canvas)) { this.image = { canvas, w: bmp.width, h: bmp.height }; this.fitCard(); }
      bmp.close();
    } catch { /* not an image: the title and text are still shown */ }
  }
  private fitCard() {
    const el = this.cardEl, c = this.cardData;
    if (!el || !c || !this.host) return;
    const sub = this.sub ? this.subEl.getBoundingClientRect() : null;
    const top = sub && sub.top < innerHeight / 2 ? sub.bottom + 14 : 0, bottom = sub && sub.top > innerHeight / 2 ? sub.top - 14 : innerHeight;
    if (c.kind === 'image') {
      el.style.top = `${Math.max(innerHeight * 0.034, top)}px`;
      el.style.bottom = `${Math.max(innerHeight * 0.034, innerHeight - bottom)}px`;
      if (this.image) {
        const words = [...el.children].filter((x) => x !== this.image!.canvas).reduce((h, x) => h + x.getBoundingClientRect().height + innerHeight * 0.016, 0);
        const k = Math.min(el.clientWidth / this.image.w, (el.clientHeight - words) / this.image.h, 2);
        Object.assign(this.image.canvas.style, { width: `${this.image.w * k}px`, height: `${this.image.h * k}px`, flex: 'none' });
      }
    } else if (c.kind === 'answer') {
      const room = bottom - top;
      el.style.top = `${top + room / 2}px`;
      el.style.maxHeight = `${Math.min(innerHeight * 0.8, room - 30)}px`;
      const body = el.querySelector<HTMLElement>('.body');
      el.style.fontSize = '';
      for (let k = 0.95; body && k > 0.62 && body.scrollHeight > body.clientHeight + 1; k -= 0.05) el.style.fontSize = `calc(clamp(16px, 1.3vw, 26px) * ${k})`;
    } else if (c.kind === 'task') {
      const avoid = [this.focus, this.ringRect(), sub].filter((r) => r !== null);
      for (const [side, at] of [['right', 'bottom'], ['right', 'top'], ['left', 'bottom'], ['left', 'top']] as const) {
        el.dataset.side = side;
        el.dataset.at = at;
        const b = el.getBoundingClientRect();
        if (!avoid.some((r) => hits(b, r, 10))) return;
      }
      el.dataset.side = 'right';
      el.dataset.at = 'bottom';
    } else el.style.top = top ? `${top}px` : '';
  }
}
