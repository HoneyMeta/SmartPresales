// Getting an element ready for a click, and pointer events made in the page. Real input through the debugger uses only the first half.
import type { Point, Prepared } from '../shared/messages.ts';
import { isDisabled, say, visibleProxy } from './aria.ts';
import { boxOf, clickPoint, closest, contains, elementAt, frame, nextChange, parentOf, rawText, shownRect, squeeze, toRect } from './dom.ts';
import { coveredBy, deref } from './locate.ts';

const nothing = { x: 0, y: 0, rect: { x: 0, y: 0, width: 0, height: 0 } };

// ───────────── ready to be clicked ─────────────
/** True when a scroll would show more of the element than can be seen now. */
function needsScroll(el: Element): boolean {
  const box = boxOf(el), seen = shownRect(el);
  if (seen.width < 1 || seen.height < 1) return true;
  // Something larger than its scroll area can never be seen whole.
  return seen.height < Math.min(box.height, innerHeight * 0.5) - 1 || seen.width < Math.min(box.width, innerWidth * 0.5) - 1;
}
/** In the middle of the screen; something taller than the screen from its beginning, half way down a long chart nobody knows where they are. */
export async function reveal(el: Element, animate: boolean, block: ScrollLogicalPosition = boxOf(el).height > innerHeight * 0.9 ? 'start' : 'center'): Promise<void> {
  const smooth = animate && document.visibilityState === 'visible' && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ block, inline: 'nearest', behavior: smooth ? 'smooth' : 'instant' });
  if (smooth) await still(el, 1500);
}
/** Waits until the element stays in one place. False when it keeps moving. */
export async function still(el: Element, max: number): Promise<boolean> {
  const until = performance.now() + max;
  let last = boxOf(el), calm = 0, first = true;
  while (performance.now() < until) {
    await frame();
    const now = boxOf(el);
    const moved = Math.abs(now.x - last.x) + Math.abs(now.y - last.y) + Math.abs(now.width - last.width) + Math.abs(now.height - last.height);
    last = now;
    // A smooth scroll starts a frame or two late, so one calm frame proves nothing yet.
    if (moved < 0.5) { if (++calm >= (first ? 3 : 4)) return true; } else { calm = 0; first = false; }
  }
  return false;
}

/** What the element is about: its row, when it is in one. */
const record = (el: Element) => squeeze(rawText(closest(el, 'tr, [role=row], li, [role=listitem], [role=treeitem], .el-table-v2__row') ?? el)).slice(0, 300);
/** `sure`: it has been looked for again and is still the same */
export async function prepare(a: { ref: string; timeout: number; enabled: boolean; animate: boolean; sure?: boolean }, signal?: AbortSignal): Promise<Prepared> {
  const until = performance.now() + a.timeout;
  let why: Prepared = { ok: false, ...nothing, code: 'not_visible', message: '元素还不可见' };
  let scrolled = 0, moving = false, before = '';
  for (;;) {
    if (signal?.aborted) return why;
    const el = deref(a.ref);
    if (!el) return { ok: false, ...nothing, code: 'stale' };
    const proxy = visibleProxy(el);
    if (!proxy) why = { ok: false, ...nothing, code: 'not_visible', message: `${say(el)}在页面上但看不见` };
    else if (a.enabled && isDisabled(el)) why = { ok: false, ...nothing, code: 'disabled', message: `${say(el)}是灰的，现在不能操作` };
    else {
      if (needsScroll(proxy) && scrolled < 4) { before ||= record(el); scrolled++; await reveal(proxy, a.animate && scrolled === 1); }
      // Something that never stops is used where it is; the caller aims again right before the click.
      if (!moving && !(await still(proxy, Math.min(1500, Math.max(200, until - performance.now()))))) moving = true;
      // Virtual lists use the same elements for other records after scrolling: it has to be looked for once more, now that it is in view.
      if (before && !a.sure && record(el) !== before) return { ok: false, ...nothing, code: 'stale' };
      const now = aim({ ref: a.ref });
      if (now.ok || now.code === 'stale') return now;
      why = now;
    }
    if (performance.now() >= until) return why;
    await nextChange(80);
  }
}
export function aim(a: { ref: string }): Prepared {
  const el = deref(a.ref);
  const proxy = el && visibleProxy(el);
  if (!el || !proxy) return { ok: false, ...nothing, code: 'stale' };
  const p = clickPoint(proxy) ?? (proxy !== el ? clickPoint(el) : null);
  const rect = toRect(boxOf(proxy));
  if (p) return { ok: true, ...p, rect };
  const top = coveredBy(proxy);
  return { ok: false, x: 0, y: 0, rect, code: 'covered', message: `${say(el)}被${top ? say(top) : '别的内容'}挡住了` };
}

// ───────────── events ─────────────
let hovered: Element | null = null;
let at: Point = { x: 0, y: 0 };

const chain = (el: Element | null) => { const out: Element[] = []; for (let e = el; e; e = parentOf(e)) out.push(e); return out; };
interface Fire { button?: number; buttons?: number; detail?: number; related?: Element | null }
function fire(el: Element, type: string, p: Point, o: Fire = {}): boolean {
  const silent = /(enter|leave)$/.test(type); // these do not bubble
  const init: PointerEventInit = {
    bubbles: !silent, cancelable: !silent, composed: true, view: window, detail: o.detail ?? 0, clientX: p.x, clientY: p.y,
    screenX: screenX + p.x, screenY: screenY + p.y, button: o.button ?? 0, buttons: o.buttons ?? 0, relatedTarget: o.related ?? null,
  };
  const pointer = type.startsWith('pointer') || type === 'click' || type === 'contextmenu' || type === 'auxclick';
  return el.dispatchEvent(pointer ? new PointerEvent(type, { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true, pressure: o.buttons ? 0.5 : 0 }) : new MouseEvent(type, init));
}
/** Moves the invisible pointer of the page: what it leaves gets out/leave, what it enters over/enter, as with a real mouse. */
export function moveTo(el: Element, p: Point) {
  const from = hovered?.isConnected ? hovered : null;
  at = p;
  if (from !== el) {
    const was = chain(from), is = chain(el);
    if (from) {
      fire(from, 'pointerout', p, { related: el }); fire(from, 'mouseout', p, { related: el });
      for (const e of was) if (!is.includes(e)) { fire(e, 'pointerleave', p, { related: el }); fire(e, 'mouseleave', p, { related: el }); }
    }
    fire(el, 'pointerover', p, { related: from }); fire(el, 'mouseover', p, { related: from });
    for (const e of is.toReversed()) if (!was.includes(e)) { fire(e, 'pointerenter', p, { related: from }); fire(e, 'mouseenter', p, { related: from }); }
    hovered = el;
  }
  fire(el, 'pointermove', p); fire(el, 'mousemove', p);
}
export const pointerAt = () => at;

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, iframe, [tabindex], [contenteditable]';
/** focus() in a window that is not in front changes activeElement but sends no events; components that open on focus need them. */
export function focusOn(el: Element | null) {
  const next = el && (closest(el, FOCUSABLE) as HTMLElement | null);
  const root = (next?.getRootNode() ?? document) as Document | ShadowRoot;
  const before = root.activeElement;
  if (next && before === next) return;
  const real = document.hasFocus();
  const tell = (e: Element, type: string, related: Element | null) => e.dispatchEvent(new FocusEvent(type, { bubbles: type.startsWith('focus') && type.length > 5, composed: true, relatedTarget: related }));
  if (next) next.focus({ preventScroll: true }); else (before as HTMLElement | null)?.blur?.();
  if (real) return;
  if (before && before !== document.body) { tell(before, 'blur', next); tell(before, 'focusout', next); }
  if (next && root.activeElement === next) { tell(next, 'focus', before); tell(next, 'focusin', before); }
}

/** One click with everything a real one sends before and after it. */
export function clickAt(el: Element, p: Point, count: number, button: 'left' | 'right'): { openTab?: string } {
  const hit = elementAt(p.x, p.y);
  const proxy = visibleProxy(el) ?? el;
  // The deepest element under the pointer gets the events, unless a moving page has put something else there meanwhile.
  const target = hit && (contains(el, hit) || contains(proxy, hit)) ? hit : hit && contains(hit, el) && getComputedStyle(el).pointerEvents === 'none' ? hit : el;
  const b = button === 'right' ? 2 : 0, held = button === 'right' ? 2 : 1;
  moveTo(target, p);
  let openTab: string | undefined;
  // Chrome blocks new tabs from a click that no person made; the service worker opens them instead.
  const catchLink = (e: Event) => {
    const a = e.composedPath().find((x) => x instanceof HTMLAnchorElement) as HTMLAnchorElement | undefined;
    if (e.defaultPrevented || !a?.href || !/^https?:/.test(a.href) || !/^_blank$/i.test(a.target)) return;
    e.preventDefault();
    openTab = a.href;
  };
  addEventListener('click', catchLink);
  try {
    for (let i = 1; i <= count; i++) {
      const o = { button: b, detail: i };
      fire(target, 'pointerdown', p, { ...o, detail: 0, buttons: held });
      if (fire(target, 'mousedown', p, { ...o, buttons: held }) && i === 1) focusOn(target);
      fire(target, 'pointerup', p, { ...o, detail: 0 });
      if (target.isConnected) fire(target, 'mouseup', p, o);
      // Pressing may have replaced the element (a list drawn anew): the browser then sends the click to what is there now.
      const last = target.isConnected ? target : elementAt(p.x, p.y);
      if (!last) break;
      if (button === 'right') { fire(last, 'contextmenu', p, o); fire(last, 'auxclick', p, o); } else {
        fire(last, 'click', p, o);
        if (i === 2) fire(last, 'dblclick', p, o);
      }
    }
  } finally { removeEventListener('click', catchLink); }
  return openTab ? { openTab } : {};
}

/** Closes popups that react to a press somewhere else. The page root is used because nothing listens for a click on itself there. */
export function clickAway() {
  const el = document.body, p = { x: 1, y: 1 };
  for (const [type, buttons] of [['pointerdown', 1], ['mousedown', 1], ['pointerup', 0], ['mouseup', 0], ['click', 0]] as const) fire(el, type, p, { buttons, detail: 1 });
}
