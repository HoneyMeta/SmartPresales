// Rows, tree nodes, list entries and cards. What was clicked in one of them is recorded in two ways: by what identifies the record (an
// order number), and by its place. Demo data changes from day to day, and then the same place is the best guess.
import type { Locator } from '../shared/messages.ts';
import { isControl, nameOf, roleOf, visibleProxy } from './aria.ts';
import { closest, contains, norm, parentOf, queryAll, rawText, squeeze, visibleText } from './dom.ts';
import { matchAll } from './locate.ts';
import { classesOf, leadsTo, selectorsOf, stableCss, TEST_ATTRS } from './record-target.ts';

export interface Item {
  el: Element;
  kind: 'row' | 'node' | 'entry';
  /** what all items of this collection have in common */
  css: string;
  /** the table, tree or list */
  root: Element;
}
const CELL = 'td, th, [role=cell], [role=gridcell], .el-table-v2__row-cell';
const ROW = 'tr, [role=row], .el-table-v2__row';
const NODE = '.el-tree-node__content, .ant-tree-treenode, [role=treeitem]';
const TREE = '.el-tree, .ant-tree, [role=tree]';
const ENTRY = 'li, [role=listitem], .ant-list-item';
const TABLE = 'table, [role=table], [role=grid], [role=treegrid], .el-table-v2';
/** Lists that are part of the application, not of its data. */
const FIXED = 'nav, [role=navigation], [role=menu], [role=menubar], [role=tablist], [role=listbox], [role=toolbar], .el-menu, .ant-menu, .el-pagination, .ant-pagination, .el-breadcrumb, .ant-breadcrumb, .el-tabs__nav, .ant-tabs-nav, .el-dropdown-menu, .ant-dropdown-menu, .el-steps, .ant-steps, .el-form-item, .ant-form-item';
const CARD = /(^|[-_])(card|tile|item|entry|record|panel|box)s?($|[-_])/i;

/** Tables are also used to arrange forms; those have no header. */
function isDataRow(row: Element): boolean {
  if (closest(row, 'thead') || !queryAll(CELL, row).some((c) => !c.matches('th, [role=columnheader]'))) return false;
  if (!row.matches('tr') || row.matches('.el-table__row, .ant-table-row, .vxe-body--row')) return true;
  const table = closest(row, 'table');
  return !!table && (!!table.querySelector('thead') || table.matches('[role=grid], [role=treegrid]') || [...table.querySelectorAll('tr')].some((r) => r.querySelectorAll('th').length > 1 && !r.querySelector('td')));
}
function make(el: Element, kind: Item['kind'], root: Element | null): Item {
  root ??= parentOf(el) ?? el;
  const tag = el.tagName.toLowerCase(), depth = (e: Element) => { let n = 0; for (let x: Element | null = e; x && x !== root; x = parentOf(x)) n++; return n; };
  const same = kind === 'entry' ? tag : (kind === 'row' ? ROW : NODE).split(', ').find((s) => el.matches(s))!;
  const peers = queryAll(same, root).filter((p) => (kind === 'entry' ? depth(p) === depth(el) : !closest(p, 'thead')));
  // The class that most of them share; of several the first, which is the most general one. One that marks few of them (urgent, late) is
  // no way to count.
  let best = '', most = 0;
  for (const c of classesOf(el)) { const n = peers.filter((p) => p.classList.contains(c)).length; if (n > most && n * 2 >= peers.length) { best = c; most = n; } }
  const role = el.getAttribute('role');
  return { el, kind, root, css: best ? `${tag}.${CSS.escape(best)}` : role ? `[role="${CSS.escape(role)}"]` : tag === 'tr' ? 'tbody tr' : tag };
}
/** The smallest item of a collection that the element is part of. */
export function itemOf(from: Element): Item | null {
  for (let e = closest(from, ROW); e;) {
    if (isDataRow(e)) return make(e, 'row', closest(e, TABLE));
    const up = parentOf(e);
    e = up && closest(up, ROW);
  }
  if (closest(from, FIXED)) return null;
  const node = closest(from, NODE);
  if (node) return make(node, 'node', closest(node, TREE));
  const entry = closest(from, ENTRY);
  if (entry) return make(entry, 'entry', null);
  for (let e: Element | null = from, i = 0; e && i < 8 && e !== document.body; e = parentOf(e), i++) {
    if (!classesOf(e).some((c) => CARD.test(c))) continue;
    // Cards lie side by side, or each in a grid cell of its own.
    for (const slot of [e, parentOf(e)]) {
      const rack = slot && parentOf(slot);
      if (!rack || (slot !== e && slot!.childElementCount > 1)) continue;
      const it = make(e, 'entry', rack), like = queryAll(it.css, rack);
      if (like.length > 1 && like.every((x) => (slot === e ? parentOf(x) === rack : parentOf(parentOf(x) ?? x) === rack))) return it;
    }
  }
  return null;
}

// ───────────── what identifies a record ─────────────
const NUMBER = /^[¥$€]?\s*[-+]?\d[\d,.\s]*(%|[\p{L}/²³]{1,4})?$/u;
const DATE = /^(\d{4}[-/.年]\d{1,2}([-/.月]\d{1,2}日?)?|\d{1,2}[-/月]\d{1,2}日?)?\s*(\d{1,2}:\d{2}(:\d{2})?)?$/;
const STATE = /^(是|否|有|无|正常|异常|启用|停用|禁用|草稿|合格|不合格|通过|驳回|高|中|低|普通|紧急|加急|[已未待可进].{1,4}|.{1,4}中|on|off|yes|no|ok|ng|open|closed|active|inactive)$/i;
/** 4: a number that people know the record by; 2: a name; 1: a state, which others may have tomorrow; 0: a quantity or a date */
export function identity(t: string): number {
  if (t.length < 2 || t.length > 40) return 0;
  if (/^\d{8,}$/.test(t)) return 4;
  if (NUMBER.test(t) || DATE.test(t)) return 0;
  if (/^[A-Za-z0-9][\w\-/.#]*$/.test(t) && /\d/.test(t) && /[A-Za-z\-/]/.test(t)) return 4;
  return STATE.test(t) ? 1 : 2;
}
function shown(l: Locator | string, scope?: Element): Element[] {
  try {
    const found = typeof l === 'string' ? queryAll(l, scope) : l.within ? shown(l.within, scope).flatMap((s) => matchAll({ ...l, within: undefined }, s)) : matchAll(l, scope);
    return found.filter((e) => visibleProxy(e));
  } catch { return []; }
}
const textOf = (el: Element) => visibleText(el) || norm(rawText(el)); // fixed columns are copies of the table with everything else hidden
/** "工单 WO261223019 已下达": the number is what lasts */
const CODE = /(?<![\w-])[A-Za-z]{1,8}[-_/]?\d[\w\-/]{3,}/;
/** The text of the item that no other one of the collection has. */
function keyOf(item: Item): string | null {
  const peers = queryAll(item.css, item.root).filter((e) => e !== item.el && !contains(e, item.el) && !contains(item.el, e));
  const cells = item.kind === 'row' ? queryAll(CELL, item.el) : [];
  let pieces = cells.length ? cells.map(textOf) : queryAll('*', item.el).filter((e) => !e.childElementCount).map(textOf);
  if (!pieces.some((t) => identity(t))) pieces = [textOf(item.el)];
  let best: string | null = null, top = 0;
  for (const [i, piece] of pieces.entries()) {
    const code = identity(piece) < 4 ? CODE.exec(piece)?.[0] : undefined, t = code ?? piece;
    let score = code ? 3 : identity(t);
    if (!score || peers.some((p) => squeeze(rawText(p)).includes(squeeze(t)))) continue;
    // A column where no value comes twice holds names; one where it does, a kind or a state.
    if (cells.length && peers.length > 2) { const all = peers.slice(0, 60).map((p) => { const c = queryAll(CELL, p)[i]; return c ? textOf(c) : ''; }); if (new Set(all).size === all.length) score += 1; }
    if (score > top) { top = score; best = t; }
  }
  return best;
}

// ───────────── where it is ─────────────
/** The nth item of its collection, and which collection that is when the page has several. */
function placeOf(item: Item): Locator | null {
  const at = (scope?: Element) => { const all = shown(item.css, scope); return all.every((e) => contains(item.root, e)) ? all.indexOf(item.el) : -1; };
  const outer: Element[] = [];
  for (let e: Element | null = item.root; e && e !== document.body && outer.length < 12; e = parentOf(e)) outer.push(e);
  for (const e of outer) {
    const mark = TEST_ATTRS.map((a) => e.getAttribute(a)).find((v) => v);
    const nth = mark && shown({ testid: mark }).length === 1 ? at(e) : -1;
    if (nth >= 0) return { css: item.css, nth, within: { testid: mark! } };
  }
  const dialog = closest(item.root, '[role=dialog], dialog, .el-dialog, .el-drawer');
  if (dialog && nameOf(dialog) && roleOf(dialog) === 'dialog') { const nth = at(dialog); if (nth >= 0) return { css: item.css, nth, within: { role: 'dialog', name: nameOf(dialog) } }; }
  const alone = at();
  if (alone >= 0) return { css: item.css, nth: alone };
  for (const e of outer) { const css = stableCss(e), nth = css ? at(e) : -1; if (nth >= 0) return { css: item.css, nth, within: { css: css! } }; }
  const nth = shown(item.css).indexOf(item.el);
  return nth >= 0 ? { css: item.css, nth } : null;
}
export function cellOf(el: Element, item: Item): Element | null { const c = closest(el, CELL); return c && c !== item.el && contains(item.el, c) ? c : null; }
/** Where in the item: the column, and what in the cell; for others the part that has a class of its own. Most exact first. */
function insideCss(el: Element, item: Item): string[] {
  const cell = item.kind === 'row' ? cellOf(el, item) : null;
  const column = cell ? `${cell.matches('[role]') ? `[role="${cell.getAttribute('role')}"]` : cell.tagName.toLowerCase()}:nth-child(${[...(cell.parentElement?.children ?? [])].indexOf(cell) + 1})` : '';
  const out: string[] = [];
  if (el !== cell && el !== item.el) {
    const mine = [...selectorsOf(el), el.tagName.toLowerCase()].map((c) => (column ? `${column} ${c}` : c));
    const only = mine.find((c) => { const m = queryAll(c, item.el); return m.length === 1 && m[0] === el; });
    if (only) out.push(only);
  }
  if (column) out.push(column);
  return out;
}

export const operable = (el: Element) => isControl(el) || el.matches('button, a[href], [role=button], [role=link]');
/** A button in a list of commands is not data: it is known by its name, and another one in its place would be a mistake. */
export const isCommand = (el: Element, item: Item) => item.kind !== 'row' && operable(el) && !!nameOf(el) && shown({ role: roleOf(el), name: nameOf(el), exact: true }).length === 1;
/** Locators for something in an item: first those that find the same record again, then those that find the same place. */
export function itemTargets(el: Element, item: Item): Locator[] {
  const out: Locator[] = [], known = new Set<string>();
  const put = (l: Locator) => { const k = JSON.stringify(l); if (known.has(k)) return true; if (!leadsTo(l, el)) return false; known.add(k); out.push(l); return true; };
  const key = keyOf(item), place = placeOf(item), only = (l: Locator) => shown(l).length === 1;
  // The same number can be in several tables of a page; then it takes the name of the table as well.
  const record: Locator[] = [];
  if (key) {
    const by: Locator = { css: item.css, text: key };
    if (item.kind === 'row') record.push({ role: 'row', name: key });
    record.push(by);
    if (place?.within) record.push({ ...by, within: place.within });
    const sure = record.filter((l) => { const m = shown(l); return m.length === 1 && m[0] === item.el; });
    if (sure.length) record.splice(0, record.length, ...sure);
  }
  const inRecord = (l: Locator) => record.some((within) => put({ ...l, within }));
  const inPlace = (l: Locator) => !!place && put({ ...l, within: place });
  const css = insideCss(el, item), role = roleOf(el), name = nameOf(el);

  if (operable(el)) {
    const parts: Locator[] = [];
    const mark = TEST_ATTRS.map((a) => el.getAttribute(a)).find((v) => v);
    if (mark) parts.push({ testid: mark });
    if (role && name && name.length <= 40) parts.push({ role, name, exact: true });
    const hint = el.getAttribute('placeholder');
    if (hint) parts.push({ placeholder: hint, exact: true });
    // A link that is the order number itself needs no row around it.
    if (role && identity(name) === 4 && shown({ role, name, exact: true }).length === 1) put({ role, name, exact: true });
    for (const p of parts) inRecord(p);
    // The place alone must not lead to another button (delete instead of view), so the name stays part of it where there is one.
    if (parts.length) for (const p of parts) inPlace(p);
    else { for (const c of css) if (inRecord({ css: c })) break; for (const c of css) if (inPlace({ css: c })) break; }
    return out;
  }
  const text = visibleText(el), own = text.length > 0 && text.length <= 40;
  if (own && (identity(text) === 4 || text === key)) {
    const t: Locator = { text, exact: true };
    if (only(t)) put(t); else if (place?.within && only({ ...t, within: place.within })) put({ ...t, within: place.within });
  }
  if (el === item.el) { for (const l of record) if (put(l)) break; if (place) put(place); return out; }
  if (own && text !== key) inRecord({ text, exact: true });
  for (const c of css) inRecord({ css: c });
  for (const c of css) inPlace({ css: c });
  // A tree node or a list entry: any place on it will do.
  if (!css.length) { for (const l of record) if (put(l)) break; if (place) put(place); }
  return out;
}
