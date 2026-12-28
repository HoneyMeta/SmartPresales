// Which iframe element belongs to which frame. A cross-origin parent and child cannot look at each other, and Chrome tells an
// extension neither. So every child frame posts a random key to its parent, whose content script notes the sending window.
import type { Locator, Point } from '../shared/messages.ts';
import { closest, elementAt, frame, queryAll } from './dom.ts';
import { setFrameKey } from './locate.ts';
import { stableCss } from './record-target.ts';

const MARK = 'smartpresales-frame';
export const myKey = `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
const keys = new Map<MessageEventSource, string>();

export function announce() { if (window.parent !== window) window.parent.postMessage({ [MARK]: myKey }, '*'); }

function onMessage(e: MessageEvent) {
  const key = e.data && typeof e.data === 'object' ? (e.data as Record<string, unknown>)[MARK] : undefined;
  if (typeof key !== 'string' || !e.source) return;
  // We listen before any page script, so the page never gets to see this.
  e.stopImmediatePropagation();
  if (key.length < 60) keys.set(e.source, key);
}
export function listenForFrames() {
  addEventListener('message', onMessage, true);
  setFrameKey((el) => { const w = (el as HTMLIFrameElement).contentWindow; return w ? keys.get(w) ?? null : null; });
}
export const stopListening = () => removeEventListener('message', onMessage, true);

const byKey = (key: string) => queryAll('iframe, frame').find((f) => { const w = (f as HTMLIFrameElement).contentWindow; return !!w && keys.get(w) === key; }) as HTMLIFrameElement | undefined;

function geometry(el: HTMLIFrameElement) {
  const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
  // CSS transforms scale the frame's content along with it.
  const sx = el.offsetWidth ? r.width / el.offsetWidth : 1, sy = el.offsetHeight ? r.height / el.offsetHeight : 1;
  const n = (v: string) => Number.parseFloat(v) || 0;
  return { x: r.x + (el.clientLeft + n(cs.paddingLeft)) * sx, y: r.y + (el.clientTop + n(cs.paddingTop)) * sy, sx, sy, width: el.clientWidth * sx, height: el.clientHeight * sy };
}
export async function child(a: { key: string; at?: Point; reveal?: boolean }) {
  const el = byKey(a.key);
  if (!el) return null;
  let g = geometry(el);
  const point = () => ({ x: g.x + (a.at?.x ?? 0) * g.sx, y: g.y + (a.at?.y ?? 0) * g.sy });
  const inside = (p: Point) => p.x >= 0 && p.y >= 0 && p.x < innerWidth && p.y < innerHeight;
  if (a.reveal && a.at && !inside(point())) {
    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    g = geometry(el);
    if (!inside(point())) document.scrollingElement?.scrollBy({ top: point().y - innerHeight / 2, left: Math.min(0, point().x), behavior: 'instant' });
    await frame();
    g = geometry(el);
  }
  const p = point();
  const hit = a.at && inside(p) ? elementAt(p.x, p.y) : null;
  return { ...g, clear: !a.at || hit === el || (!!hit && closest(hit, 'iframe, frame') === el) };
}
export function childLocator(key: string): Locator | null {
  const el = byKey(key);
  if (!el) return null;
  const css = stableCss(el);
  if (css) return { css };
  const title = el.title || el.getAttribute('name');
  if (title) return { css: `iframe[${el.title ? 'title' : 'name'}="${CSS.escape(title)}"]` };
  return { css: 'iframe', nth: queryAll('iframe').indexOf(el) };
}
