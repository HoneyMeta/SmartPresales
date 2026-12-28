// Reading the page: walking through shadow roots, visibility, text, hit testing. Everything here is read-only.
import type { Point, Rect } from '../shared/messages.ts';

export type Root = Document | ShadowRoot;

export const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
/** Next animation frame; a hidden or minimized window has none, so a timer stands in. */
export const frame = () => new Promise<void>((resolve) => {
  let done = false;
  const go = () => { if (!done) { done = true; clearTimeout(t); resolve(); } };
  const t = setTimeout(go, 100);
  requestAnimationFrame(go);
});

/** The document and every open shadow root in it (or below `scope`). */
export function roots(scope: Root | Element = document): (Root | Element)[] {
  const out: (Root | Element)[] = [scope];
  for (let i = 0; i < out.length; i++) {
    const r = out[i]!;
    if (r instanceof Element && r.shadowRoot && i === 0) out.push(r.shadowRoot);
    for (const el of r.querySelectorAll('*')) if (el.shadowRoot) out.push(el.shadowRoot);
  }
  return out;
}
export function queryAll(css: string, scope: Root | Element = document): Element[] {
  const all = roots(scope);
  return all.length === 1 ? [...all[0]!.querySelectorAll(css)] : all.flatMap((r) => [...r.querySelectorAll(css)]);
}
/** parentElement that also leaves shadow roots and follows slots */
export function parentOf(el: Element): Element | null {
  if (el.assignedSlot) return el.assignedSlot;
  if (el.parentElement) return el.parentElement;
  const r = el.getRootNode();
  return r instanceof ShadowRoot ? r.host : null;
}
export function contains(outer: Element, inner: Element | null): boolean {
  for (let e = inner; e; e = parentOf(e)) if (e === outer) return true;
  // A slotted element's light-DOM ancestors count as well.
  return !!inner && outer.contains(inner);
}
export function closest(el: Element, css: string): Element | null {
  for (let e: Element | null = el; e; e = parentOf(e)) if (e.matches(css)) return e;
  return null;
}

// ───────────── text ─────────────
const CJK = '\\u2e80-\\u303f\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef';
const BETWEEN_CJK = new RegExp(`(?<=[${CJK}]) (?=[${CJK}])`, 'g');
/** One line, single spaces. Spaces between Chinese characters go: Ant Design writes a two-character button as "确 定". */
export const norm = (s: string) => s.replace(/[\u200b-\u200f\ufeff\u00ad]/g, '').replace(/\s+/g, ' ').trim().replace(BETWEEN_CJK, '');
export const squeeze = (s: string) => s.replace(/[\s\u200b-\u200f\ufeff\u00ad]+/g, '').toLowerCase();
export const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'TITLE']);
export const skipped = (el: Element) => SKIP.has(el.tagName);

/** All text below an element including shadow trees, without asking for layout. Used to rule elements out quickly. */
export function rawText(el: Element): string {
  if (!el.shadowRoot && !el.querySelector('slot') && !hasShadowBelow(el)) return el.textContent ?? '';
  let out = '';
  const walk = (n: Node) => {
    if (n.nodeType === Node.TEXT_NODE) { out += n.nodeValue; return; }
    if (n instanceof Element) {
      if (skipped(n)) return;
      if (n.shadowRoot) { for (const c of n.shadowRoot.childNodes) walk(c); return; }
      if (n instanceof HTMLSlotElement) { const a = n.assignedNodes(); for (const c of a.length ? a : n.childNodes) walk(c); return; }
    }
    for (const c of n.childNodes) walk(c);
  };
  walk(el);
  return out;
}
function hasShadowBelow(el: Element): boolean {
  if (!anyShadow()) return false;
  for (const e of el.querySelectorAll('*')) if (e.shadowRoot) return true;
  return false;
}
let shadowKnown = { at: -1, any: false };
/** Most pages have no shadow DOM at all; remembering that for a moment saves a walk per element. */
function anyShadow(): boolean {
  const now = performance.now();
  if (now - shadowKnown.at > 100) shadowKnown = { at: now, any: roots().length > 1 };
  return shadowKnown.any;
}

/** Text as a person sees it. */
export function visibleText(el: Element): string {
  if (el instanceof HTMLInputElement) return /^(button|submit|reset)$/.test(el.type) ? el.value : '';
  if (el instanceof HTMLElement && !hasShadowBelow(el) && !el.shadowRoot) return norm(el.innerText);
  return norm(rawText(el));
}

// ───────────── visibility ─────────────
export const toRect = (r: { x: number; y: number; width: number; height: number }): Rect => ({ x: r.x, y: r.y, width: r.width, height: r.height });

/** Box of an element; for one without its own (display: contents, floated children) the box around its children. */
export function boxOf(el: Element): DOMRect {
  const r = el.getBoundingClientRect();
  if (r.width > 0 && r.height > 0) return r;
  let l = Infinity, t = Infinity, rr = -Infinity, b = -Infinity;
  for (const c of (el.shadowRoot ?? el).children) {
    const k = c.getBoundingClientRect();
    if (k.width > 0 && k.height > 0) { l = Math.min(l, k.left); t = Math.min(t, k.top); rr = Math.max(rr, k.right); b = Math.max(b, k.bottom); }
  }
  return l === Infinity ? r : new DOMRect(l, t, rr - l, b - t);
}

export function isVisible(el: Element): boolean {
  if (!el.isConnected || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return false;
  const r = boxOf(el);
  if (r.width <= 1 && r.height <= 1) return false; // screen-reader-only text
  if (r.width <= 0 || r.height <= 0) return false;
  if ((r.right <= 0 || r.bottom <= 0) && parked(el, r)) return false;
  return !clippedAway(el, r);
}
/** Placed left of or above everything ("left: -9999px"), as opposed to scrolled out of view. */
function parked(el: Element, r: DOMRect): boolean {
  let x = scrollX, y = scrollY;
  for (let e = parentOf(el); e && e !== document.documentElement; e = parentOf(e)) { x += Math.abs(e.scrollLeft); y += e.scrollTop; }
  return r.right + x <= 0 || r.bottom + y <= 0;
}
/** Ancestors that cut off what sticks out of them, following the containing blocks of absolute and fixed elements. */
function* clippers(el: Element): Generator<[Element, CSSStyleDeclaration]> {
  let position = getComputedStyle(el).position;
  // Overflow on <body> applies to the viewport, not to the box of <body>.
  for (let e = parentOf(el); e && e !== document.documentElement && e !== document.body; e = parentOf(e)) {
    const cs = getComputedStyle(e);
    if (cs.transform === 'none' && (position === 'fixed' || (position === 'absolute' && cs.position === 'static'))) continue;
    if (cs.overflow !== 'visible' && cs.display !== 'contents') yield [e, cs];
    position = cs.position;
  }
}
/** Inside something collapsed to nothing, or cut off in a direction a person cannot scroll. */
function clippedAway(el: Element, box: DOMRect): boolean {
  let { left, right, top, bottom } = box;
  for (const [e, cs] of clippers(el)) {
    const b = e.getBoundingClientRect();
    if (b.width < 1 || b.height < 1) return true;
    const x = /hidden|clip/.test(cs.overflowX) && e.scrollWidth <= e.clientWidth, y = /hidden|clip/.test(cs.overflowY) && e.scrollHeight <= e.clientHeight;
    if ((x && (right <= b.left || left >= b.right)) || (y && (bottom <= b.top || top >= b.bottom))) return true;
    // What lies in a scrolling box can be brought to where that box is; boxes further out only matter for the box itself.
    if (!x && e.scrollWidth > e.clientWidth) { left = b.left; right = b.right; }
    if (!y && e.scrollHeight > e.clientHeight) { top = b.top; bottom = b.bottom; }
  }
  return false;
}

/** The part of an element that is really on screen: cut by every scrolling or clipping box around it and by the viewport. */
export function shownRect(el: Element): { x: number; y: number; width: number; height: number } {
  const r = boxOf(el);
  let l = r.left, t = r.top, rr = r.right, b = r.bottom;
  for (const [e, cs] of clippers(el)) {
    const k = e.getBoundingClientRect();
    if (cs.overflowX !== 'visible') { l = Math.max(l, k.left); rr = Math.min(rr, k.right); }
    if (cs.overflowY !== 'visible') { t = Math.max(t, k.top); b = Math.min(b, k.bottom); }
  }
  l = Math.max(l, 0); t = Math.max(t, 0); rr = Math.min(rr, innerWidth); b = Math.min(b, innerHeight);
  return { x: l, y: t, width: Math.max(0, rr - l), height: Math.max(0, b - t) };
}

// ───────────── hit testing ─────────────
export function elementAt(x: number, y: number): Element | null {
  let el = document.elementFromPoint(x, y);
  while (el?.shadowRoot) {
    const inner = el.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }
  return el;
}
/** Does a click at this point reach the element? Labels stand for their control; pointer-events: none passes to what lies behind. */
export function reaches(el: Element, x: number, y: number): boolean {
  const hit = elementAt(x, y);
  if (!hit) return false;
  if (contains(el, hit)) return true;
  if (contains(hit, el) && getComputedStyle(el).pointerEvents === 'none') return true;
  const label = closest(hit, 'label');
  return label instanceof HTMLLabelElement && !!label.control && contains(el, label.control);
}
/** A point where a click reaches the element: its middle, or another spot when the middle is covered or belongs to something else. */
export function clickPoint(el: Element): Point | null {
  const r = shownRect(el);
  if (r.width < 1 || r.height < 1) return null;
  const text = el.matches('a, span, em, b, strong, label') ? el.getClientRects()[0] : undefined;
  const spots: Point[] = [{ x: r.x + r.width / 2, y: r.y + r.height / 2 }];
  // The middle of a link that wraps over two lines can lie outside of it.
  if (text) spots.push({ x: text.x + text.width / 2, y: text.y + text.height / 2 });
  for (const [fx, fy] of [[0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75], [0.1, 0.5], [0.9, 0.5], [0.2, 0.2], [0.8, 0.8]] as const) spots.push({ x: r.x + r.width * fx, y: r.y + r.height * fy });
  return spots.find((p) => reaches(el, p.x, p.y)) ?? null;
}

// ───────────── waiting ─────────────
let changedAt = performance.now();
const waiting = new Set<() => void>();
let observer: MutationObserver | null = null;
export function watchChanges() {
  if (observer) return;
  observer = new MutationObserver(() => { changedAt = performance.now(); for (const w of [...waiting]) w(); });
  observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
}
export function stopWatching() { observer?.disconnect(); observer = null; }
/** Resolves on the next change of the page, or after ms. Shadow trees and layout are not observed, hence the short timer. */
export const nextChange = (ms: number) => new Promise<void>((resolve) => {
  const go = () => { waiting.delete(go); clearTimeout(t); setTimeout(resolve, 0); };
  const t = setTimeout(go, Math.min(ms, 120));
  waiting.add(go);
});
/** ms since the page last changed */
export const quietFor = () => performance.now() - changedAt;
export async function settled(quiet: number, max: number) {
  const until = performance.now() + max;
  while (performance.now() < until && quietFor() < quiet) await sleep(Math.max(10, quiet - quietFor()));
}
