// Turning a Locator into elements, and picking the right one when several match.
import type { Locator, QueryReply } from '../shared/messages.ts';
import { CONTROL, controlsFor, describe, isControl, isDisabled, nameOf, roleOf, selectorFor, visibleProxy } from './aria.ts';
import { boxOf, clickPoint, closest, contains, elementAt, isVisible, norm, queryAll, rawText, shownRect, skipped, squeeze, toRect, visibleText } from './dom.ts';

export class LocatorError extends Error {}

// ───────────── refs ─────────────
const byRef = new Map<string, WeakRef<Element>>();
const refOf = new WeakMap<Element, string>();
let nextRef = 1;
/** Every document gets its own block of numbers, so a ref of a page that is gone never points at something on the next one. */
export function setRefBase(base: number) { if (nextRef <= 1) nextRef = base + 1; }
export function ref(el: Element): string {
  let r = refOf.get(el);
  if (!r) { r = `e${nextRef++}`; refOf.set(el, r); byRef.set(r, new WeakRef(el)); }
  return r;
}
export function deref(r: string): Element | null {
  const el = byRef.get(r)?.deref();
  return el?.isConnected ? el : null;
}

// ───────────── matching ─────────────
const same = (value: string, want: string, exact?: boolean) => {
  const v = squeeze(value), w = squeeze(want);
  return w !== '' && (exact ? norm(value).toLowerCase() === norm(want).toLowerCase() || v === w : v.includes(w));
};

/** The innermost elements that show the text, so that "报工" gives the button and not the whole page. */
function byText(text: string, scope: Element | undefined): Element[] {
  const want = squeeze(text);
  if (!want) return [];
  const out: Element[] = [];
  const visit = (el: Element): boolean => {
    if (skipped(el)) return false;
    if (el instanceof HTMLInputElement) {
      const hit = /^(button|submit|reset)$/.test(el.type) && squeeze(el.value).includes(want);
      if (hit) out.push(el);
      return hit;
    }
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return false;
    if (!squeeze(rawText(el)).includes(want)) return false;
    let below = false;
    if (el.shadowRoot) for (const c of el.shadowRoot.children) below = visit(c) || below;
    for (const c of el.children) below = visit(c) || below;
    // A text that starts in one child and ends in another belongs to their parent. Hidden twins do not count as "shown below".
    if (!below) out.push(el);
    return true;
  };
  visit(scope ?? document.body ?? document.documentElement);
  return out;
}
function byTestId(v: string, scope: Element | undefined): Element[] {
  const m = /^([\w:-]+)=(.*)$/s.exec(v);
  const css = m ? `[${CSS.escape(m[1]!)}="${CSS.escape(m[2]!)}"]` : ['data-testid', 'data-test', 'data-tour', 'data-cy'].map((a) => `[${a}="${CSS.escape(v)}"]`).join(',');
  return queryAll(css, scope);
}
function byXpath(x: string, scope: Element | undefined): Element[] {
  try {
    const r = document.evaluate(x, scope ?? document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
    return Array.from({ length: r.snapshotLength }, (_, i) => r.snapshotItem(i)).filter((n) => n instanceof Element);
  } catch { throw new LocatorError(`xpath 写法有误：${x}`); }
}
function byPlaceholder(p: string, exact: boolean | undefined, scope: Element | undefined): Element[] {
  const out = queryAll('[placeholder], [aria-placeholder], [data-placeholder]', scope)
    .filter((e) => ['placeholder', 'aria-placeholder', 'data-placeholder'].some((a) => same(e.getAttribute(a) ?? '', p, exact)));
  // Custom dropdowns draw the hint as plain text.
  for (const e of queryAll('.el-select__placeholder, .ant-select-selection-placeholder, [class*="select"] [class*="placeholder"]', scope)) {
    if (!same(visibleText(e), p, exact)) continue;
    const box = closest(e, '.el-select__wrapper, .ant-select, [role=combobox], [class*="select"]');
    if (box && !out.includes(box)) out.push(box);
  }
  return out;
}
function byLabel(l: string, exact: boolean | undefined, scope: Element | undefined): Element[] {
  const clean = (s: string) => norm(s).replace(/^[*\s]+|[*：:\s]+$/g, '');
  const out: Element[] = [];
  const add = (e: Element) => { if (!out.includes(e) && (!scope || contains(scope, e))) out.push(e); };
  for (const e of queryAll(CONTROL, scope)) if (same(clean(nameFromLabel(e)), l, exact)) add(e);
  if (out.length) return out;
  for (const t of byText(l, scope)) {
    const label = closest(t, 'label, [class*="label"], th, dt') ?? t;
    if (same(clean(visibleText(label)), l, exact)) for (const c of controlsFor(label)) add(c);
  }
  return out;
}
/** nameOf without the parts that are not labels (placeholder, title) */
function nameFromLabel(e: Element): string {
  const n = nameOf(e);
  return n && (n === norm(e.getAttribute('placeholder') ?? '') || n === norm(e.getAttribute('title') ?? '')) ? '' : n;
}

/** All elements matching every part of the locator, in document order, visible or not. */
export function matchAll(l: Locator, scope?: Element): Element[] {
  let found: Element[];
  const used = new Set<keyof Locator>();
  const use = (k: keyof Locator, els: Element[]) => { used.add(k); return els; };
  if (l.css !== undefined) { try { found = use('css', queryAll(l.css, scope)); } catch (e) { throw e instanceof DOMException ? new LocatorError(`CSS 选择器写法有误：${l.css}`) : e; } }
  else if (l.testid !== undefined) found = use('testid', byTestId(l.testid, scope));
  else if (l.xpath !== undefined) found = use('xpath', byXpath(l.xpath, scope));
  else if (l.placeholder !== undefined) found = use('placeholder', byPlaceholder(l.placeholder, l.exact, scope));
  else if (l.label !== undefined) found = use('label', byLabel(l.label, l.exact, scope));
  else if (l.role !== undefined) found = use('role', byRole(l.role, l.name, scope));
  else if (l.text !== undefined) found = use('text', byText(l.text, scope).filter((e) => !l.exact || same(visibleText(e), l.text!, true)));
  else if (l.name !== undefined) found = byRole(null, l.name, scope);
  else throw new LocatorError('定位方式不能为空');
  const rest: [keyof Locator, (e: Element) => boolean][] = [
    ['testid', (e) => byTestId(l.testid!, undefined).includes(e)],
    ['xpath', (e) => byXpath(l.xpath!, undefined).includes(e)],
    ['placeholder', (e) => byPlaceholder(l.placeholder!, l.exact, undefined).includes(e)],
    ['label', (e) => byLabel(l.label!, l.exact, undefined).includes(e)],
    ['role', (e) => roleOf(e) === l.role],
    ['name', (e) => same(nameOf(e), l.name!, l.exact)],
    ['text', (e) => same(rawText(e) || visibleText(e), l.text!, false) && (!l.exact || same(visibleText(e), l.text!, true))],
  ];
  for (const [k, test] of rest) if (l[k] !== undefined && !used.has(k)) found = found.filter(test);
  return found;
}
function byRole(role: string | null, name: string | undefined, scope: Element | undefined): Element[] {
  const css = role ? selectorFor(role) : '[role], a[href], button, input, select, textarea, summary, h1, h2, h3, h4, h5, h6, img, [aria-label], [title], option, li, td, th';
  const want = name === undefined ? '' : squeeze(name);
  return queryAll(css, scope).filter((e) => {
    if (role && roleOf(e) !== role) return false;
    if (closest(e, '[aria-hidden=true]') && !isControl(e)) return false;
    // Working out a name asks for computed styles; the plain text rules most candidates out first.
    if (want && !isControl(e) && !e.hasAttribute('aria-label') && !e.hasAttribute('aria-labelledby') && !e.hasAttribute('title') && !e.querySelector('[aria-label], [title], img, title, input, select') && !(e instanceof HTMLInputElement) && e.tagName !== 'IMG') return squeeze(rawText(e)).includes(want);
    return true;
  });
}

interface Candidate { el: Element; proxy: Element; exact: boolean; covered: boolean; disabled: boolean; onScreen: boolean }
function rate(el: Element, proxy: Element, l: Locator): Candidate {
  const r = shownRect(proxy);
  const onScreen = r.width >= 1 && r.height >= 1;
  const exact = (l.name === undefined || same(nameOf(el), l.name, true)) && (l.text === undefined || same(visibleText(el), l.text, true));
  return { el, proxy, exact, onScreen, covered: onScreen && !clickPoint(proxy), disabled: isDisabled(el) };
}
/** Several elements fit: take the one a person would mean. */
function choose(list: Candidate[]): Candidate {
  // Behind an open dialog nothing can be used, so what lies in front goes first.
  const free = list.filter((c) => !c.covered);
  const pool = free.length ? free : list;
  const exact = pool.filter((c) => c.exact);
  const best = exact.length ? exact : pool;
  const score = (c: Candidate) => (c.disabled ? 2 : 0) + (c.onScreen ? 0 : 1);
  return best.reduce((a, b) => (score(b) < score(a) ? b : a));
}

export interface Match { el: Element; proxy: Element; index: number; count: number; covered: boolean }
export interface Looked { match?: Match; hidden?: string; frames: { index: number; key: string; loc: Locator }[] }

/** iframe element → key announced by the frame inside it; filled in by frames.ts */
export let frameKey: (el: Element) => string | null = () => null;
export function setFrameKey(f: typeof frameKey) { frameKey = f; }

/** Where a `within` chain leads: elements of this frame to search in, or iframes whose own content script has to search. */
function scopesOf(l: Locator): { scopes: (Element | undefined)[]; frames: string[] } {
  if (!l.within) return { scopes: [undefined], frames: [] };
  const outer = scopesOf(l.within);
  const all = outer.scopes.flatMap((s) => matchAll({ ...l.within!, within: undefined }, s)).filter((e) => visibleProxy(e));
  const n = l.within.nth;
  const some = n === undefined ? all : [all.at(n)].filter((e) => e !== undefined);
  const frames = some.filter((e) => e.matches('iframe, frame')).map((e) => frameKey(e)).filter((k) => k !== null);
  return { scopes: some.filter((e) => !e.matches('iframe, frame')), frames };
}

/** The first locator of the list that has a visible match. */
export function look(locs: Locator[]): Looked {
  const out: Looked = { frames: [] };
  let wrong: LocatorError | null = null, usable = 0;
  for (const [index, l] of locs.entries()) {
    let els: Element[];
    try {
      const { scopes, frames } = scopesOf(l);
      for (const key of frames) out.frames.push({ index, key, loc: { ...l, within: undefined } });
      els = [...new Set(scopes.flatMap((s) => matchAll(l, s)))];
      usable++;
    } catch (e) {
      if (!(e instanceof LocatorError)) throw e;
      wrong ??= e; // one bad entry must not spoil the others
      continue;
    }
    const seen: Candidate[] = [];
    const visible = els.map((el) => ({ el, proxy: visibleProxy(el) })).filter((c): c is { el: Element; proxy: Element } => c.proxy !== null);
    if (!visible.length) { if (els[0] && !out.hidden) out.hidden = describe(els[0]); continue; }
    let pick: { el: Element; proxy: Element; covered?: boolean } | undefined;
    if (l.nth !== undefined) pick = visible.at(l.nth);
    else if (visible.length === 1) pick = visible[0];
    else {
      // Rating asks for layout; with hundreds of matches the first few dozen are enough to find a usable one.
      for (const c of visible.slice(0, 60)) seen.push(rate(c.el, c.proxy, l));
      pick = choose(seen);
    }
    if (!pick) { out.hidden ??= describe(els[0]!); continue; }
    const covered = pick.covered ?? rate(pick.el, pick.proxy, l).covered;
    out.match = { el: pick.el, proxy: pick.proxy, index, count: visible.length, covered };
    return out;
  }
  if (wrong && !usable) throw wrong;
  return out;
}
export function toReply(l: Looked, locs: Locator[]): QueryReply {
  const reply: QueryReply = {};
  if (l.match) {
    const m = l.match;
    const nth = locs[m.index]!.nth;
    const note = m.count > 1 ? nth === undefined ? `（共 ${m.count} 个匹配，取了最合适的一个）` : `（共 ${m.count} 个匹配，取第 ${nth < 0 ? m.count + nth + 1 : nth + 1} 个）` : '';
    reply.hit = { index: m.index, ref: ref(m.el), rect: toRect(boxOf(m.proxy)), desc: describe(m.el) + note, count: m.count, covered: m.covered };
  } else if (l.hidden) reply.hidden = l.hidden;
  if (l.frames.length) reply.frames = l.frames;
  return reply;
}

/** Is this text visible anywhere in the frame? */
export function showsText(text: string): boolean {
  return byText(text, undefined).some((e) => isVisible(e) && squeeze(visibleText(e) || rawText(e)).includes(squeeze(text)));
}

/** What lies on top of an element, for the error message. */
export function coveredBy(el: Element): Element | null {
  const r = shownRect(el);
  const hit = elementAt(r.x + r.width / 2, r.y + r.height / 2);
  return hit && !contains(el, hit) ? closest(hit, '[role=dialog], dialog, .el-loading-mask, .el-overlay, .ant-modal-wrap, .ant-spin') ?? hit : null;
}
