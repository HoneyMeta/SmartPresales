// The scroll action. Business software rarely scrolls the page itself but some box inside a fixed frame.
import { boxOf, clickPoint, frame, isVisible, parentOf, queryAll } from './dom.ts';
import { deref } from './locate.ts';
import { visibleProxy } from './aria.ts';
import { reveal, still } from './pointer.ts';

const canScroll = (e: Element) => {
  if (e.scrollHeight <= e.clientHeight + 4 || e.clientHeight < 40) return false;
  if (e === document.scrollingElement) return getComputedStyle(e).overflowY !== 'hidden' && getComputedStyle(document.body).overflowY !== 'hidden';
  return /auto|scroll|overlay/.test(getComputedStyle(e).overflowY);
};
/** The area a person at the mouse wheel would scroll: in an open dialog that one, otherwise the largest on the page. */
function mainScroller(): Element | null {
  const all = [document.scrollingElement, ...queryAll('*')].filter((e): e is Element => !!e && canScroll(e) && (e === document.scrollingElement || isVisible(e)));
  const usable = all.filter((e) => e === document.scrollingElement || clickPoint(e));
  const area = (e: Element) => (e === document.scrollingElement ? innerWidth * innerHeight : e.clientWidth * e.clientHeight);
  return (usable.length ? usable : all).reduce<Element | null>((a, b) => (!a || area(b) > area(a) ? b : a), null);
}
async function glide(el: Element, top: number, animate: boolean) {
  const from = el.scrollTop, to = Math.max(0, Math.min(top, el.scrollHeight - el.clientHeight));
  const way = to - from;
  if (Math.abs(way) < 1) return false;
  if (!animate || document.visibilityState !== 'visible' || matchMedia('(prefers-reduced-motion: reduce)').matches) { el.scrollTo({ top: to, behavior: 'instant' }); return true; }
  // Own animation: the browser's is over in an instant for short ways and cannot be followed on a projector.
  const time = Math.min(1100, 320 + Math.abs(way) * 0.5), start = performance.now();
  for (;;) {
    await frame();
    const t = Math.min(1, (performance.now() - start) / time);
    el.scrollTo({ top: from + way * (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2), behavior: 'instant' });
    if (t >= 1) return true;
  }
}

export async function scroll(a: { ref?: string; to?: 'top' | 'bottom' | 'center'; by?: number; animate: boolean }): Promise<{ moved: boolean; area: number }> {
  const el = a.ref ? deref(a.ref) : null;
  if (a.ref && !el) throw new Error('stale');
  const size = (e: Element | null) => (e ? e.clientWidth * e.clientHeight : 0);
  if (el) {
    const own = canScroll(el) ? el : null;
    if (own && (a.by !== undefined || (a.to && a.to !== 'center'))) return { moved: await glide(own, a.by !== undefined ? own.scrollTop + a.by : a.to === 'top' ? 0 : own.scrollHeight, a.animate), area: size(own) };
    const proxy = visibleProxy(el) ?? el;
    if (a.by !== undefined) {
      let box: Element | null = proxy;
      while (box && !canScroll(box)) box = parentOf(box);
      box ??= document.scrollingElement;
      return { moved: box ? await glide(box, box.scrollTop + a.by, a.animate) : false, area: size(box) };
    }
    const was = boxOf(proxy).y;
    await reveal(proxy, a.animate, a.to === 'top' ? 'start' : a.to === 'bottom' ? 'end' : undefined);
    await still(proxy, 1500);
    return { moved: Math.abs(boxOf(proxy).y - was) > 1, area: innerWidth * innerHeight };
  }
  const box = mainScroller();
  if (!box) return { moved: false, area: 0 };
  const room = box.scrollHeight - box.clientHeight;
  const top = a.by !== undefined ? box.scrollTop + a.by : a.to === 'top' ? 0 : a.to === 'bottom' ? room : a.to === 'center' ? room / 2 : box.scrollTop + box.clientHeight * 0.8;
  return { moved: await glide(box, top, a.animate), area: size(box) };
}
