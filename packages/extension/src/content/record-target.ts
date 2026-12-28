// Locators for a recorded element: several independent ones, most durable first, each checked to lead back to the element.
import type { Locator } from '../shared/messages.ts';
import { isControl, labelsOf, nameOf, roleOf } from './aria.ts';
import { closest, contains, isVisible, norm, queryAll, visibleText } from './dom.ts';
import { isCommand, itemOf, itemTargets } from './items.ts';
import { look, matchAll } from './locate.ts';

export const TEST_ATTRS = ['data-testid', 'data-test', 'data-tour', 'data-cy'];
/** Generated names change with every build or page load: el-id-1024-3, css-1x2y3z, _btn_8f3a1, :r5: … */
const generated = (s: string) => /\d{3,}|^el-id-|^rc[-_]|^:r|^radix-|^css-|^sc-|^jsx-|[_-][a-z0-9]*\d[a-z0-9]*[a-z][a-z0-9]*$|__(?=[\w-]*[A-Z\d])[\w-]{5,8}$|^_/.test(s) && !/^[a-z]+(-[a-z]+)*-\d{1,2}$/i.test(s);
/** Classes that say how something looks at the moment, not what it is. */
const passing = (c: string) => /^(is|has|ant)-.*(active|open|focus|hover|selected|disabled|checked|current|loading)|^(is|has)-|active|hover|focus|selected|open$|show$|enter|leave|animat|transition|current|striped?$|(^|-)(odd|even|first|last)$/i.test(c);
export const classesOf = (el: Element) => [...el.classList].filter((c) => !generated(c) && !passing(c));
/** Selectors for the element itself, most specific first. */
export function selectorsOf(e: Element): string[] {
  const tag = e.tagName.toLowerCase(), out: string[] = [];
  if (e.id && !generated(e.id)) out.push(`#${CSS.escape(e.id)}`);
  const name = e.getAttribute('name');
  if (name && !generated(name)) out.push(`${tag}[name="${CSS.escape(name)}"]`);
  const cls = classesOf(e);
  // Specific classes come after general ones in most component libraries.
  if (cls.length) { out.push(`${tag}.${CSS.escape(cls.at(-1)!)}`); if (cls.length > 1) out.push(tag + cls.slice(0, 3).map((c) => `.${CSS.escape(c)}`).join('')); }
  return out;
}

/** Same element, or one inside the other with nothing else clickable in between. */
export function leadsTo(l: Locator, el: Element): boolean {
  let m;
  try { m = look([l]).match; } catch { return false; }
  return !!m && (m.el === el || m.proxy === el || contains(m.el, el) && !otherControls(m.el, el) || contains(el, m.el));
}
const otherControls = (outer: Element, el: Element) => queryAll('button, a[href], input, select, textarea', outer).some((x) => x !== el && !contains(x, el) && !contains(el, x));

export function stableCss(el: Element): string | null {
  // Hidden twins (closed dialogs stay in the page) do no harm, as finding prefers what is visible; for a control that is itself hidden
  // behind its drawing they do.
  const seen = isVisible(el);
  const only = (css: string) => { const m = queryAll(css).filter((e) => !seen || isVisible(e)); return m.length === 1 && m[0] === el; };
  const mine = selectorsOf(el);
  for (const c of mine) if (only(c)) return c;
  let p = el.parentElement;
  for (let i = 0; p && i < 5 && p !== document.body; p = p.parentElement, i++) for (const outer of selectorsOf(p)) for (const c of mine.length ? mine : [el.tagName.toLowerCase()]) if (only(`${outer} ${c}`)) return `${outer} ${c}`;
  return null;
}

/** Marks are also put on whole tables and sections. There they say nothing about what was clicked inside. */
const PARTS = 'button, a[href], input, select, textarea, table, tr, td, li, [role=row], [role=cell], [role=gridcell], [role=listitem], [role=option], [role=treeitem], [role=tab], [role=menuitem]';
/** `inside`: the one thing that may be in it */
export const isSmall = (marked: Element, inside?: Element) => visibleText(marked).length <= 60 + (inside ? visibleText(inside).length : 0)
  && !queryAll(PARTS, marked).some((x) => !inside || (x !== inside && !contains(x, inside) && !contains(inside, x)));

/** A container that tells equal buttons apart: the row, the dialog, the form item. */
function containers(el: Element): Locator[] {
  const out: Locator[] = [];
  const dialog = closest(el, '[role=dialog], dialog, .el-dialog, .el-drawer');
  if (dialog && nameOf(dialog)) out.push({ role: 'dialog', name: nameOf(dialog) });
  const row = closest(el, 'tr, [role=row]');
  if (row) {
    const cells = queryAll('td, th, [role=cell], [role=gridcell]', row).filter((c) => !contains(c, el)).map((c) => visibleText(c)).filter((t) => t.length > 1 && t.length < 40);
    // The first cell whose text no other row has: an order number rather than a status.
    const key = cells.find((t) => { try { return matchAll({ role: 'row', name: t }).filter((r) => isVisible(r)).length === 1; } catch { return false; } });
    if (key) out.push({ role: 'row', name: key });
  }
  const item = closest(el, 'li, [role=listitem], [class*="card"]');
  if (item && item !== el && !row) { const t = visibleText(item).slice(0, 24); if (t) out.push({ css: item.tagName === 'LI' ? 'li' : `.${CSS.escape([...item.classList].find((c) => /card/.test(c)) ?? '')}`, text: t }); }
  return out;
}

export function targetsFor(el: Element): Locator[] {
  const item = itemOf(el);
  if (item && !isCommand(el, item)) { const t = itemTargets(el, item); if (t.length) return t; }
  const out: Locator[] = [];
  const outers = containers(el);
  let fallback: Locator | null = null;
  const add = (l: Locator) => {
    if (leadsTo(l, el)) { out.push(l); return; }
    for (const within of outers) { const w = { ...l, within }; if (leadsTo(w, el)) { out.push(w); return; } }
    if (!fallback) {
      const same = matchAll(l).filter((e) => isVisible(e));
      const i = same.findIndex((e) => e === el || contains(e, el) || contains(el, e));
      if (i >= 0 && i < 20) { const n = { ...l, nth: i }; if (leadsTo(n, el)) fallback = n; }
    }
  };
  for (let e: Element | null = el, i = 0; e && i < 3; e = e.parentElement, i++) {
    const attr = TEST_ATTRS.find((a) => e!.getAttribute(a));
    // A marked parent only helps when there is nothing else in it.
    if (attr && (e === el || isSmall(e, el))) { add({ testid: e.getAttribute(attr)! }); break; }
  }
  const role = roleOf(el), name = nameOf(el);
  const control = isControl(el);
  if (role && name && name.length <= 40) add({ role, name, exact: true });
  if (control) {
    const label = labelsOf(el).map((l) => norm(visibleText(l)).replace(/^[*\s]+|[*：:\s]+$/g, '')).find((t) => t && t.length <= 30);
    if (label) add({ label, exact: true });
    const ph = el.getAttribute('placeholder');
    if (ph && ph.length <= 40) add({ placeholder: ph, exact: true });
  } else {
    const text = visibleText(el);
    if (text && text.length <= 30) add({ text, exact: true });
  }
  const css = stableCss(el);
  if (css && leadsTo({ css }, el)) out.push({ css });
  if (!out.length && fallback) out.push(fallback);
  return out;
}
