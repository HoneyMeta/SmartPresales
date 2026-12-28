// Dropdowns: native <select>, and the ones component libraries draw themselves (Element Plus, Ant Design and alike), including lists
// that only keep the visible rows in the page.
import type { OptionReply } from '../shared/messages.ts';
import { isDisabled } from './aria.ts';
import { boxOf, closest, frame, isVisible, norm, queryAll, sleep, squeeze, visibleText } from './dom.ts';
import { readValue } from './keyboard.ts';
import { deref, ref } from './locate.ts';
import { clickAway } from './pointer.ts';

const POPUP = '.el-select-dropdown, .el-popper, .el-cascader__dropdown, .ant-select-dropdown, .ant-dropdown, .ant-cascader-dropdown, [role=listbox], [role=menu], [role=tree], .dropdown-menu, [class*="select-dropdown"], [class*="select-popup"]';
const OPTION = '[role=option], [role=menuitem], [role=menuitemradio], [role=treeitem], .el-select-dropdown__item, .el-dropdown-menu__item, .el-cascader-node, .ant-select-item-option, .ant-cascader-menu-item, li, option';

/** The part of a custom select that opens it, and whether it is open. */
export function selectKind(a: { ref: string }): { kind: 'native' | 'custom'; ref: string; open: boolean } {
  const el = deref(a.ref);
  if (!el) throw new Error('stale');
  const native = el instanceof HTMLSelectElement ? el : el instanceof HTMLLabelElement && el.control instanceof HTMLSelectElement ? el.control : el.querySelectorAll('select').length === 1 && !el.querySelector('[role=combobox]') ? el.querySelector('select') : null;
  if (native && isVisible(native)) return { kind: 'native', ref: ref(native), open: false };
  const label = el instanceof HTMLLabelElement ? el.control : null;
  const base = label ?? el;
  const box = closest(base, '.el-select__wrapper, .ant-select-selector') ?? queryAll('.el-select__wrapper, .ant-select-selector', base)[0] ?? base;
  const combo = [box, ...queryAll('[aria-expanded]', box)].find((e) => e.hasAttribute('aria-expanded'));
  const open = combo?.getAttribute('aria-expanded') === 'true' || !!closest(box, '.ant-select-open') || !!owned(box);
  return { kind: 'custom', ref: ref(box), open };
}
export function selectNative(a: { ref: string; option: string }): { ok: boolean; options: string[]; code?: string } {
  const el = deref(a.ref) as HTMLSelectElement;
  const all = [...el.options];
  const o = bestOption(all, a.option, (x) => x.text) ?? all.find((x) => x.value === a.option);
  const options = all.map((x) => x.text.trim()).filter(Boolean).slice(0, 12);
  if (!o) return { ok: false, options, code: 'no_option' };
  if (o.disabled) return { ok: false, options, code: 'disabled' };
  el.focus({ preventScroll: true });
  if (el.multiple) o.selected = true;
  else Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex')!.set!.call(el, o.index);
  el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return { ok: true, options };
}
/** The whole text first, then the start, then any part, so that "一号线" is not taken for "十一号线". */
function bestOption<T>(list: T[], want: string, text: (x: T) => string): T | undefined {
  const w = squeeze(want);
  const t = list.map((x) => squeeze(text(x)));
  for (const test of [(s: string) => s === w, (s: string) => s.startsWith(w), (s: string) => s.includes(w)]) { const i = t.findIndex(test); if (i >= 0) return list[i]; }
  return undefined;
}

let before = new Set<Element>();
const openPopups = () => queryAll(POPUP).filter((e) => isVisible(e) && !e.matches('.el-popper[role=tooltip]:not(:has(li, [role=option]))'));
export function rememberPopups() { before = new Set(openPopups()); }
/** Popup that the select itself names (aria-controls). */
function owned(box: Element): Element | null {
  for (const e of [box, ...queryAll('[aria-controls], [aria-owns]', box)]) {
    const id = e.getAttribute('aria-controls') ?? e.getAttribute('aria-owns');
    const list = id && (e.getRootNode() as Document | ShadowRoot).getElementById?.(id);
    if (!list) continue;
    // Ant Design points at an invisible helper list; the popup around it is what people see.
    const pop = closest(list, '.ant-select-dropdown, .el-popper, .el-select-dropdown') ?? list;
    if (isVisible(pop)) return pop;
  }
  return null;
}
function popupFor(box: Element): Element | null {
  const own = owned(box);
  if (own) return own;
  const all = openPopups();
  const fresh = all.filter((e) => !before.has(e));
  const list = fresh.length ? fresh : all;
  if (!list.length) return null;
  // Outermost of nested matches, and the one closest to the select.
  const outer = list.filter((e) => !list.some((o) => o !== e && o.contains(e)));
  const b = boxOf(box);
  const dist = (e: Element) => { const r = boxOf(e); return Math.abs(r.x - b.x) + Math.min(Math.abs(r.y - b.bottom), Math.abs(r.bottom - b.y)); };
  return outer.reduce((x, y) => (dist(y) < dist(x) ? y : x));
}
const optionsIn = (pop: Element) => {
  const all = queryAll(OPTION, pop).filter((e) => isVisible(e) && !e.matches('[role=listbox], [role=group]'));
  return all.filter((e) => !all.some((o) => o !== e && e.contains(o)) || e.matches('[role=option], .el-select-dropdown__item'));
};
const optionText = (e: Element) => visibleText(e) || e.getAttribute('title') || e.getAttribute('aria-label') || '';
function scrollerIn(pop: Element): Element | null {
  return [pop, ...queryAll('*', pop)].find((e) => e.scrollHeight > e.clientHeight + 4 && e.clientHeight > 20 && /(auto|scroll|hidden)/.test(getComputedStyle(e).overflowY) && e.querySelector(OPTION)) ?? null;
}

export async function selectOption(a: { ref: string; option: string; timeout: number }, signal?: AbortSignal): Promise<OptionReply> {
  const box = deref(a.ref);
  if (!box) throw new Error('stale');
  const until = performance.now() + a.timeout;
  let pop: Element | null = null;
  let seen: string[] = [];
  let filtered = false;
  while (!signal?.aborted && performance.now() < until) {
    pop = popupFor(box);
    if (!pop) { await sleep(40); continue; }
    await calm(pop);
    const want = a.option;
    let hit = bestOption(optionsIn(pop), want, optionText);
    // A row that merely contains the text may not be the right one while the exact one is further down the list.
    if (!hit || squeeze(optionText(hit)) !== squeeze(want)) {
      const r = await searchList(pop, want);
      hit = r.exact ?? hit ?? r.loose;
      seen = r.texts;
      if (hit && !hit.isConnected) hit = bestOption(optionsIn(pop), want, optionText);
    }
    if (signal?.aborted) break;
    if (hit) {
      hit.scrollIntoView({ block: 'nearest' });
      await frame();
      if (isDisabled(hit)) return { code: 'disabled', desc: norm(optionText(hit)) };
      return { ref: ref(hit), desc: norm(optionText(hit)) };
    }
    // Long lists are often loaded by typing: put the text into the filter once.
    const input = queryAll('input', closest(box, '.el-select, .ant-select') ?? box).find((e) => e instanceof HTMLInputElement && !e.readOnly && !e.disabled) as HTMLInputElement | undefined;
    if (!filtered && input) {
      filtered = true;
      input.focus({ preventScroll: true });
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, want);
      input.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: want, inputType: 'insertText' }));
    }
    await sleep(120);
  }
  return pop ? { code: 'no_option', options: seen.slice(0, 12) } : { code: 'no_popup' };
}
/** Popups grow into place; clicking during the animation misses. */
async function calm(pop: Element) {
  let last = boxOf(pop), same = 0;
  for (let i = 0; i < 40 && same < 3; i++) {
    await frame();
    const r = boxOf(pop);
    same = Math.abs(r.x - last.x) + Math.abs(r.y - last.y) + Math.abs(r.height - last.height) < 0.5 ? same + 1 : 0;
    last = r;
  }
}
/** Pages through a list from the top. Lists that draw only visible rows show each part after a scroll event. */
async function searchList(pop: Element, want: string): Promise<{ exact?: Element; loose?: Element; texts: string[] }> {
  const w = squeeze(want), texts: string[] = [];
  let loose: Element | undefined, looseTop = 0;
  const look = (): Element | undefined => {
    const list = optionsIn(pop);
    for (const o of list) { const t = norm(optionText(o)); if (t && !texts.includes(t)) texts.push(t); }
    if (!loose) { loose = bestOption(list, want, optionText); looseTop = box?.scrollTop ?? 0; }
    return list.find((o) => squeeze(optionText(o)) === w);
  };
  const box = scrollerIn(pop);
  if (!box) { const exact = look(); return { exact, loose, texts }; }
  const start = box.scrollTop;
  const go = async (top: number) => { box.scrollTop = top; box.dispatchEvent(new Event('scroll')); await frame(); await frame(); };
  await go(0);
  for (let i = 0; i < 400; i++) {
    const exact = look();
    if (exact) return { exact, loose, texts };
    const at = box.scrollTop;
    await go(at + box.clientHeight * 0.8);
    if (box.scrollTop <= at + 1) break;
  }
  await go(loose ? looseTop : start);
  if (loose && !loose.isConnected) loose = bestOption(optionsIn(pop), want, optionText);
  return { loose, texts };
}
/** After the choice: a list for several choices stays open and is closed here. */
export async function selectDone(a: { ref: string }): Promise<{ open: boolean }> {
  const box = deref(a.ref);
  if (!box) return { open: false };
  for (let i = 0; i < 12; i++) { if (!popupStill(box)) return { open: false }; await sleep(40); }
  clickAway();
  for (let i = 0; i < 12; i++) { if (!popupStill(box)) return { open: false }; await sleep(40); }
  return { open: true };
}
const popupStill = (box: Element) => !!owned(box) || openPopups().some((e) => !before.has(e));
export const shownValue = (el: Element) => readValue(el);
