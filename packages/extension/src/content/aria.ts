// Role, accessible name and state of an element, following the ARIA rules (HTML-AAM for implicit roles, accname for names) as far as
// they matter for finding things in business software.
import { closest, isVisible, norm, parentOf, queryAll, skipped, visibleText } from './dom.ts';

const BY_TAG: Record<string, string> = {
  ARTICLE: 'article', ASIDE: 'complementary', BUTTON: 'button', DATALIST: 'listbox', DD: 'definition', DETAILS: 'group', DIALOG: 'dialog', DT: 'term',
  FIELDSET: 'group', FIGURE: 'figure', H1: 'heading', H2: 'heading', H3: 'heading', H4: 'heading', H5: 'heading', H6: 'heading', HR: 'separator',
  LI: 'listitem', MAIN: 'main', MENU: 'list', METER: 'meter', NAV: 'navigation', OL: 'list', OPTGROUP: 'group', OPTION: 'option', OUTPUT: 'status',
  P: 'paragraph', PROGRESS: 'progressbar', SEARCH: 'search', SUMMARY: 'button', TABLE: 'table', TBODY: 'rowgroup', TEXTAREA: 'textbox', TFOOT: 'rowgroup',
  THEAD: 'rowgroup', TR: 'row', UL: 'list', IFRAME: 'iframe', FRAME: 'iframe',
};
const BY_INPUT: Record<string, string> = {
  button: 'button', submit: 'button', reset: 'button', image: 'button', checkbox: 'checkbox', radio: 'radio', range: 'slider', number: 'spinbutton', search: 'searchbox',
};

export function roleOf(el: Element): string {
  const own = el.getAttribute('role')?.trim().split(/\s+/)[0]?.toLowerCase();
  if (own && own !== 'presentation' && own !== 'none') return own;
  switch (el.tagName) {
    case 'A': case 'AREA': return el.hasAttribute('href') ? 'link' : '';
    case 'INPUT': {
      const type = (el as HTMLInputElement).type;
      if (type === 'hidden') return '';
      if (el.hasAttribute('list') && !BY_INPUT[type]) return 'combobox';
      return BY_INPUT[type] ?? 'textbox';
    }
    case 'SELECT': return (el as HTMLSelectElement).multiple || (el as HTMLSelectElement).size > 1 ? 'listbox' : 'combobox';
    case 'IMG': return el.getAttribute('alt') === '' ? '' : 'img';
    case 'svg': return 'img';
    case 'HEADER': return closest(el, 'article, aside, main, nav, section') ? '' : 'banner';
    case 'FOOTER': return closest(el, 'article, aside, main, nav, section') ? '' : 'contentinfo';
    case 'FORM': return el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') || el.hasAttribute('name') ? 'form' : '';
    case 'SECTION': return el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') ? 'region' : '';
    case 'TD': return closest(el, 'table')?.matches('[role=grid], [role=treegrid]') ? 'gridcell' : 'cell';
    case 'TH': return el.getAttribute('scope') === 'row' ? 'rowheader' : 'columnheader';
    default: return (el as HTMLElement).isContentEditable && el.hasAttribute('contenteditable') ? 'textbox' : BY_TAG[el.tagName] ?? '';
  }
}
/** CSS that covers every element that can have the role, so that a search does not have to look at the whole page. */
export function selectorFor(role: string): string {
  const css = [`[role~="${CSS.escape(role)}"]`];
  for (const [tag, r] of Object.entries(BY_TAG)) if (r === role) css.push(tag.toLowerCase());
  for (const [type, r] of Object.entries(BY_INPUT)) if (r === role) css.push(`input[type="${type}"]`);
  const more: Record<string, string> = {
    link: 'a[href], area[href]', textbox: 'input, [contenteditable]', combobox: 'select, input[list]', listbox: 'select', img: 'img, svg', banner: 'header', contentinfo: 'footer',
    form: 'form', region: 'section', cell: 'td', gridcell: 'td', columnheader: 'th', rowheader: 'th', button: 'input[type=image]',
  };
  if (more[role]) css.push(more[role]);
  return css.join(', ');
}
/** What people call a role; used in messages and logs. */
const ROLE_WORD: Record<string, string> = {
  button: '按钮', link: '链接', textbox: '输入框', searchbox: '搜索框', combobox: '下拉框', checkbox: '复选框', radio: '单选项', tab: '页签', menuitem: '菜单', option: '选项', switch: '开关',
  row: '行', cell: '单元格', gridcell: '单元格', columnheader: '列标题', dialog: '弹窗', heading: '标题', img: '图片', treeitem: '树节点', spinbutton: '数字框', table: '表格', listitem: '列表项', iframe: '内嵌页面',
};
export const roleWord = (r: string) => ROLE_WORD[r] ?? r;

const FROM_CONTENT = new Set(['button', 'cell', 'checkbox', 'columnheader', 'gridcell', 'heading', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'radio', 'row', 'rowheader', 'switch', 'tab', 'tooltip', 'treeitem', 'listitem']);

function byIds(el: Element, attr: string): Element[] {
  const ids = el.getAttribute(attr)?.trim();
  if (!ids) return [];
  const root = el.getRootNode() as Document | ShadowRoot;
  return ids.split(/\s+/).map((id) => root.getElementById?.(id) ?? null).filter((x) => x !== null);
}
export function labelsOf(el: Element): HTMLLabelElement[] {
  return 'labels' in el && el.labels ? [...(el.labels as NodeListOf<HTMLLabelElement>)] : [];
}

/** Text of an element's content the way a screen reader puts it together. */
function contentName(el: Element, depth = 0): string {
  if (depth > 12) return '';
  let out = '';
  const nodes = el instanceof HTMLSlotElement && el.assignedNodes().length ? el.assignedNodes() : (el.shadowRoot ?? el).childNodes;
  for (const n of nodes) {
    if (n.nodeType === Node.TEXT_NODE) { out += n.nodeValue; continue; }
    if (!(n instanceof Element) || skipped(n) || n.getAttribute('aria-hidden') === 'true') continue;
    if (!n.checkVisibility({ visibilityProperty: true })) continue;
    const label = n.getAttribute('aria-label')?.trim();
    let part: string;
    if (label) part = label;
    else if (n instanceof HTMLImageElement) part = n.alt;
    else if (n instanceof HTMLInputElement) part = /^(checkbox|radio|hidden|password)$/.test(n.type) ? '' : n.value;
    else if (n instanceof HTMLSelectElement) part = n.selectedOptions[0]?.text ?? '';
    else if (n instanceof SVGElement) part = n.querySelector(':scope > title')?.textContent ?? '';
    else part = contentName(n, depth + 1);
    if (!part) continue;
    const inline = getComputedStyle(n).display.startsWith('inline');
    out += inline ? part : ` ${part} `;
  }
  return out;
}

export function nameOf(el: Element): string {
  const by = byIds(el, 'aria-labelledby');
  if (by.length) { const t = norm(by.map((x) => x.getAttribute('aria-label') || contentName(x)).join(' ')); if (t) return t; }
  const label = el.getAttribute('aria-label');
  if (label?.trim()) return norm(label);
  if (el instanceof HTMLInputElement && /^(button|submit|reset|image)$/.test(el.type)) {
    const t = el.type === 'image' ? el.alt : el.value;
    if (t) return norm(t);
    if (el.type === 'submit') return '提交';
    if (el.type === 'reset') return '重置';
  }
  const labels = labelsOf(el);
  if (labels.length) { const t = norm(labels.map((l) => contentName(l)).join(' ')); if (t) return t; }
  if (el instanceof HTMLImageElement && el.alt) return norm(el.alt);
  if (el instanceof HTMLFieldSetElement) { const t = el.querySelector(':scope > legend'); if (t) return norm(contentName(t)); }
  if (el instanceof HTMLTableElement && el.caption) return norm(contentName(el.caption));
  if (el instanceof SVGElement) { const t = el.querySelector(':scope > title')?.textContent; if (t) return norm(t); }
  if (FROM_CONTENT.has(roleOf(el)) || el instanceof HTMLOptionElement) { const t = norm(contentName(el)); if (t) return t; }
  const title = el.getAttribute('title');
  if (title?.trim()) return norm(title);
  const ph = el.getAttribute('placeholder') ?? el.getAttribute('aria-placeholder');
  if (ph?.trim()) return norm(ph);
  return isControl(el) ? formItemLabel(el) : '';
}

export const CONTROL = 'input:not([type=hidden]), textarea, select, [contenteditable=""], [contenteditable=true], [contenteditable=plaintext-only], [role=combobox], [role=textbox], [role=checkbox], [role=radio], [role=switch], [role=slider], [role=spinbutton], [role=searchbox]';
export const isControl = (el: Element) => el.matches(CONTROL);

const WHOLE_ITEM = '.el-form-item, .ant-form-item, .form-item, .form-group, .ivu-form-item, .arco-form-item, .n-form-item, .t-form__item, .van-field';
const ITEM = `${WHOLE_ITEM}, [class*="form-item"], [class*="FormItem"]`;
const ITEM_LABEL = 'label, .el-form-item__label, .ant-form-item-label, .form-label, [class*="label"]';
/** Component libraries often draw the label next to a control without connecting the two. */
function formItemLabel(el: Element): string {
  for (let item = closest(el, ITEM); item;) {
    const label = queryAll(ITEM_LABEL, item).find((l) => !l.contains(el) && !l.querySelector('input, textarea, select') && visibleText(l));
    if (label) return norm(visibleText(label)).replace(/[*：:\s]+$|^[*\s]+/g, '');
    // Parts of an item have similar class names ("ant-form-item-control"); the label is further out, but not beyond the item itself.
    const up: Element | null = item.matches(WHOLE_ITEM) ? null : parentOf(item);
    item = up && closest(up, ITEM);
  }
  return '';
}
/** Controls that belong to a label element or to a piece of text that only looks like one. */
export function controlsFor(label: Element): Element[] {
  if (label instanceof HTMLLabelElement && label.control) return [label.control];
  const out: Element[] = [];
  if (label.id) out.push(...queryAll(`[aria-labelledby~="${CSS.escape(label.id)}"]`));
  if (out.length) return out;
  // Climb until an ancestor holds a control. A container with several belongs to more than this label, except in a form item.
  for (let e = parentOf(label), i = 0; e && i < 5 && e !== document.body; e = parentOf(e), i++) {
    const found = queryAll(CONTROL, e).filter((c) => !label.contains(c));
    if (!found.length) continue;
    if (found.length === 1 || e.matches(ITEM)) return found;
    const next = found.find((c) => label.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING);
    // <th>数量</th><td><input></td> and similar rows: the first control after the text.
    return next && i < 2 ? [next] : [];
  }
  return [];
}

export function isDisabled(el: Element): boolean {
  const base = closest(el, 'button, a, input, select, textarea, option, label, li, [role], [tabindex]') ?? el;
  for (const e of base === el ? [el] : [el, base]) {
    if (e.matches(':disabled') || e.getAttribute('aria-disabled') === 'true' || e.matches('.is-disabled, .disabled')) return true;
    if (/(^|\s)ant-[\w-]+-disabled(\s|$)/.test(e.getAttribute('class') ?? '')) return true;
  }
  const label = el instanceof HTMLLabelElement ? el : base instanceof HTMLLabelElement ? base : null;
  if (label?.control?.matches(':disabled')) return true;
  // A wrapped select or input: the component carries the state, the inner element does not always.
  const comp = closest(el, '.el-select__wrapper, .el-input__wrapper, .el-select, .el-input, .ant-select');
  return !!comp?.matches('.is-disabled, .ant-select-disabled');
}

/** Element that shows a control whose real input is hidden (checkbox, switch, select, upload …). Null when nothing of it is visible. */
export function visibleProxy(el: Element): Element | null {
  const box = closest(el, '.el-select__wrapper, .ant-select-selector, .el-select, .ant-select');
  if (box && el !== box && el.matches('input, [role=combobox]') && isVisible(box)) return box;
  if (isVisible(el)) return el;
  if (!isControl(el) && !(el instanceof HTMLInputElement)) return null;
  for (const l of labelsOf(el)) if (isVisible(l)) return l;
  for (let e = parentOf(el), i = 0; e && i < 4 && e !== document.body; e = parentOf(e), i++) {
    if (!isVisible(e)) continue;
    const r = e.getBoundingClientRect();
    return r.height <= 160 && queryAll(CONTROL, e).length <= 2 ? e : null;
  }
  return null;
}

const quote = (s: string) => `"${s.length > 40 ? s.slice(0, 39) + '…' : s}"`;
/** `button "报工"`: short text for logs and messages */
export function describe(el: Element): string {
  // A <span> inside a button is described by the button.
  const e = roleOf(el) ? el : (closest(el, 'button, a[href], [role=button], [role=tab], [role=menuitem], [role=option], [role=treeitem]') ?? el);
  const role = roleOf(e);
  const name = nameOf(e) || visibleText(e).slice(0, 60);
  const what = role || e.tagName.toLowerCase();
  return name ? `${what} ${quote(name)}` : what + (e.id ? '#' + e.id : e.classList[0] ? '.' + e.classList[0] : '');
}
/** 按钮“报工”: the same for people */
export function say(el: Element): string {
  const role = roleOf(el);
  const name = nameOf(el) || visibleText(el).slice(0, 30);
  return `${role ? roleWord(role) : '元素'}${name ? `“${name.length > 30 ? name.slice(0, 29) + '…' : name}”` : ''}`;
}
