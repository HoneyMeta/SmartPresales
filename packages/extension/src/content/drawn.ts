// Is there something to look at? The "load" event does not say: a single-page application draws itself afterwards, and gets its data
// after that. A narrator who starts to speak at "load" speaks to a blank page.
import { boxOf, isVisible, norm, parentOf, queryAll, quietFor, roots, shownRect, skipped, sleep } from './dom.ts';

/** What says "loading" by itself, in the usual component libraries and by common habit. Only what is visible on screen counts. */
const INDICATORS = [
  '.el-loading-mask', '.el-skeleton', // Element Plus / Element UI
  '.ant-spin-spinning', '.ant-skeleton-active', // Ant Design
  '.n-spin-body', '.n-skeleton', '.arco-spin-loading', '.arco-skeleton', '.t-loading', '.t-skeleton', '.ivu-spin-fix', // Naive, Arco, TDesign, View
  '.van-loading', '.van-skeleton', '.layui-layer-loading', '.x-mask-loading', '.blockUI', '.v-skeleton-loader', '.p-skeleton', // Vant, Layui, Ext, jQuery, Vuetify, PrimeVue
  '.MuiSkeleton-root', '.MuiCircularProgress-indeterminate', '.MuiLinearProgress-indeterminate', // MUI
  '.spinner-border', '.spinner-grow', '.placeholder-glow', // Bootstrap
  '#nprogress .bar', '.loading-mask', '.loading-overlay', '.page-loading', '.app-loading', '.skeleton', '.skeleton-loader', '.shimmer',
].join(', ');
/** Regions that are marked as unfinished; what they show already may still be content. */
const BUSY = '[aria-busy="true"]';
/** An indicator that is only fading out, by the class names of Vue and React transitions. It still covers the page, but its work is done. */
const LEAVING = /(^|[\s-])(leave|exit)(-active|-to|-done|-start)?(\s|$)/;
/** Where applications put the current page. A big one without anything in it is still waiting for its page. */
const OUTLETS = 'main, [role="main"], #app, #root, .el-main, .ant-layout-content, .n-layout-content, .arco-layout-content, .app-main, .main-content, .page-container';
const MEDIA = 'img, svg, canvas, video, iframe, object, embed, input, textarea, select, button';

/** An empty outlet may be meant to be empty, so it is not waited for as long as a sign of loading. */
const OUTLET_MS = 1500;
/** A page that never stops changing (a clock, a chart) counts as finished this long after everything was there. */
const RESTLESS_MS = 1200;

/** Visible text or pictures below an element, apart from what an indicator says ("加载中…"). */
function shows(scope: Element): boolean {
  let left = 3000; // enough to get past hidden menus and dialogs; a page with more than that in front of its text is not worth the time
  for (const r of roots(scope)) {
    const walk = document.createTreeWalker(r, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n && left > 0; n = walk.nextNode(), left--) {
      const el = n.parentElement;
      if (el && norm(n.nodeValue!) && !skipped(el) && !el.closest(INDICATORS) && isVisible(el)) return true;
    }
  }
  return queryAll(MEDIA, scope).some((el) => (!(el instanceof HTMLImageElement) || (el.complete && el.naturalWidth > 0)) && !el.closest(INDICATORS) && isVisible(el));
}
const onScreen = (el: Element) => { const r = boxOf(el); return r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight; };

/** The places that are loading (the parent for an indicator, which itself is made anew each time) → whether that is only fading out. */
function loading(): Map<Element, boolean> {
  const at = new Map<Element, boolean>();
  for (const el of queryAll(INDICATORS)) {
    if (!isVisible(el) || !onScreen(el)) continue;
    const place = parentOf(el) ?? el;
    at.set(place, LEAVING.test(el.getAttribute('class') ?? '') && at.get(place) !== false);
  }
  for (const el of queryAll(BUSY)) if (isVisible(el) && onScreen(el)) at.set(el, false);
  return at;
}
function waitingOutlet(): boolean {
  return queryAll(OUTLETS).some((el) => {
    if (!isVisible(el)) return false;
    const r = shownRect(el);
    return r.width * r.height > innerWidth * innerHeight * 0.2 && !shows(el);
  });
}

/**
 * Answers when the page shows something, nothing on it is loading any more, and it has not changed for `quiet` ms; after `max` ms in any
 * case. A page that keeps itself up to date shows the same indicator again and again: each place is waited for only once.
 */
export async function drawn(quiet: number, max: number, signal?: AbortSignal): Promise<void> {
  const began = performance.now(), until = began + max;
  const finished = new Set<Element>();
  let before = new Map<Element, boolean>(), restless = 0;
  for (;;) {
    const now = performance.now();
    if (signal?.aborted || now >= until) return;
    const at = loading();
    // Gone, or already followed by the next one while it was fading out.
    for (const [p, leaving] of before) if (!at.has(p) || (leaving && !at.get(p))) finished.add(p);
    before = at;
    const there = ![...at.keys()].some((p) => !finished.has(p)) && !!document.body && shows(document.body) && !(now - began < OUTLET_MS && waitingOutlet());
    if (there) {
      restless ||= now + RESTLESS_MS;
      if (quietFor() >= quiet || now >= restless) return;
    } else restless = 0;
    await sleep(there ? Math.min(50, Math.max(10, quiet - quietFor())) : 50);
  }
}
