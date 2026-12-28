// The page as an indented accessibility-style tree, for a language model that has to find an element or explain what is shown.
// What is on screen comes first when space runs out; long lists are shortened to what helps to recognise them.
import type { SnapshotPart } from '../shared/messages.ts';
import { isControl, isDisabled, nameOf, roleOf, visibleProxy } from './aria.ts';
import { boxOf, closest, cut, isVisible, norm, skipped, visibleText } from './dom.ts';
import { frameKey, ref } from './locate.ts';

interface Node_ {
  role: string;
  name: string;
  attrs: string[];
  value?: string;
  ref?: string;
  onScreen: boolean;
  kids: Node_[];
  /** plain text line */
  text?: string;
  /** iframe: placeholder for the snapshot of the frame inside */
  token?: string;
}

const INTERACTIVE = new Set(['button', 'link', 'textbox', 'searchbox', 'combobox', 'listbox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'treeitem', 'gridcell']);
/** Roles whose name already says everything below them. */
const LEAF = new Set(['button', 'link', 'textbox', 'searchbox', 'spinbutton', 'slider', 'checkbox', 'radio', 'switch', 'tab', 'option', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'heading', 'img', 'progressbar', 'columnheader', 'paragraph', 'separator']);
/** Containers worth a line of their own. */
const KEEP = new Set(['dialog', 'alertdialog', 'table', 'grid', 'treegrid', 'row', 'cell', 'rowheader', 'list', 'listitem', 'navigation', 'main', 'form', 'region', 'tablist', 'tabpanel', 'menu', 'menubar', 'tree', 'group', 'radiogroup', 'alert', 'status', 'banner', 'search', 'toolbar', 'complementary', 'article', 'combobox', 'listbox', 'gridcell', 'treeitem', 'iframe']);
const MAX_LIST = 12;
const DRAWN = 'input, [role=combobox], [role=switch], [role=checkbox], [role=radio]';
const SELECT = '.el-select, .ant-select';

export function snapshot(maxChars: number): SnapshotPart {
  const frames: SnapshotPart['frames'] = [];
  const inView = (el: Element) => { const r = boxOf(el); return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };

  const children = (el: Element): Node_[] => {
    const out: Node_[] = [];
    let text = '';
    const flush = () => { const t = norm(text); if (t) out.push({ role: 'text', name: '', attrs: [], text: t, onScreen: inView(el), kids: [] }); text = ''; };
    const nodes = el instanceof HTMLSlotElement && el.assignedNodes().length ? el.assignedNodes() : (el.shadowRoot ?? el).childNodes;
    for (const n of nodes) {
      if (n.nodeType === Node.TEXT_NODE) { text += n.nodeValue; continue; }
      if (!(n instanceof Element) || skipped(n)) continue;
      const shown = n.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      // Hidden inputs of switches and checkboxes are shown by what is drawn around them.
      const kids = shown ? visit(n) : [n, ...n.querySelectorAll(DRAWN)].filter((c) => isControl(c) && visibleProxy(c)).flatMap((c) => visit(c));
      if (kids.length === 1 && kids[0]!.text !== undefined && getComputedStyle(n).display.startsWith('inline')) { text += ` ${kids[0]!.text} `; continue; }
      if (!kids.length) continue;
      flush();
      out.push(...kids);
    }
    flush();
    return out;
  };

  const visit = (el: Element): Node_[] => {
    if (el.matches(SELECT)) {
      // The chosen value is drawn beside the field and would appear twice.
      const field = el.querySelector('input, [role=combobox]');
      if (field && !el.parentElement?.closest(SELECT)) return visit(field);
    }
    const role = roleOf(el);
    if (role === 'iframe') {
      if (!isVisible(el)) return [];
      const key = frameKey(el), token = `\u0001${frames.length}\u0001`;
      if (key) frames.push({ token, key });
      return [{ role, name: nameOf(el), attrs: key ? [] : ['内容读不到'], onScreen: inView(el), kids: [], token: key ? token : undefined }];
    }
    const clickable = !role && isClickable(el);
    if (!clickable && !LEAF.has(role) && !KEEP.has(role)) return children(el);
    const node: Node_ = { role: role || 'clickable', name: '', attrs: states(el, role), onScreen: inView(visibleProxy(el) ?? el), kids: [] };
    if (role === 'paragraph') { const t = visibleText(el); return t ? [{ ...node, text: t }] : []; }
    if (INTERACTIVE.has(role) || clickable) node.ref = ref(el);
    if (isControl(el)) { node.name = nameOf(el); node.value = valueOf(el); return [node]; }
    if (LEAF.has(role) || clickable) {
      node.name = nameOf(el) || visibleText(el);
      if (!node.name && clickable) node.name = iconName(el);
      return !node.name && (role === 'img' || clickable) ? [] : role === 'separator' ? [] : [node];
    }
    node.kids = children(el);
    if (role === 'cell' || role === 'gridcell' || role === 'listitem' || role === 'rowheader') {
      // Text only: one line instead of two.
      if (!node.kids.length) return role === 'cell' ? [{ ...node, text: '' }] : [];
      if (node.kids.every((k) => k.text !== undefined)) return [{ ...node, name: node.kids.map((k) => k.text).join(' '), kids: [] }];
    } else if (role !== 'row') {
      node.name = role === 'iframe' ? '' : explicitName(el);
      if (!node.kids.length && !node.name) return [];
      if (!node.name && /^(group|status|region|list|form)$/.test(role) && node.kids.length === 1) return node.kids;
    }
    return [node];
  };

  const body = document.body ? children(document.body) : [];
  const out = render(body, maxChars);
  const text = document.body ? norm2(document.body.innerText) : '';
  return {
    url: location.href, title: document.title, tree: out.text, text: cut(text, Math.max(1000, Math.round(maxChars / 2))), truncated: out.truncated,
    viewport: { width: innerWidth, height: innerHeight }, frames,
  };
}
const norm2 = (s: string) => s.split('\n').map((l) => norm(l)).filter(Boolean).join('\n');

/** Names given on purpose; containers must not repeat all the text inside them. */
function explicitName(el: Element): string {
  if (el.matches('[aria-label], [aria-labelledby], fieldset, table')) return nameOf(el);
  const head = el.querySelector('.el-dialog__title, .el-drawer__title, .el-message-box__title, .ant-modal-title');
  return head && /dialog/.test(roleOf(el)) ? visibleText(head) : '';
}
function isClickable(el: Element): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.hasAttribute('onclick') || el.matches('[tabindex="0"]')) return !!visibleText(el) && visibleText(el).length < 80;
  if (getComputedStyle(el).cursor !== 'pointer') return false;
  const p = el.parentElement;
  // cursor is inherited: only the element where it starts is the thing to click.
  if (p && getComputedStyle(p).cursor === 'pointer') return false;
  if (closest(el, 'button, a[href], label, [role=button], [role=tab], [role=option], [role=menuitem]')) return false;
  return !el.querySelector('button, a[href], input, select, textarea, [role=button], [role=menuitem], [role=tab]') && el.innerText.length < 80;
}
/** A clickable picture without any text can still say what it is by the name of its icon. */
function iconName(el: Element): string {
  const use = el.querySelector('use')?.getAttribute('href')?.split('#')[1];
  const cls = [el, ...el.querySelectorAll('[class*="icon-"]')].flatMap((e) => [...e.classList]).map((c) => /icon-([a-z][\w-]+)$/.exec(c)?.[1]).find(Boolean);
  const name = el.getAttribute('title') || (use ?? cls ?? '').replace(/^icon-/, '');
  return name ? `图标 ${name}` : '';
}
function states(el: Element, role: string): string[] {
  const out: string[] = [];
  const aria = (n: string) => el.getAttribute(`aria-${n}`);
  if (role === 'heading') { const l = aria('level') ?? /^H(\d)$/.exec(el.tagName)?.[1]; if (l) out.push(`level=${l}`); }
  if (el instanceof HTMLInputElement && /^(checkbox|radio)$/.test(el.type) ? el.checked : aria('checked') === 'true') out.push('checked');
  if (aria('selected') === 'true' || (role === 'tab' && el.matches('.is-active')) || (el instanceof HTMLOptionElement && el.selected)) out.push('selected');
  if (role === 'menuitem' && el.matches('.is-active, .ant-menu-item-selected')) out.push('selected');
  if (aria('expanded') === 'true' || (el instanceof HTMLDetailsElement && el.open)) out.push('expanded');
  if (aria('expanded') === 'false') out.push('collapsed');
  if (aria('current') && aria('current') !== 'false') out.push('current');
  if (aria('invalid') === 'true') out.push('invalid');
  if ((INTERACTIVE.has(role) || !role) && isDisabled(el)) out.push('disabled');
  if (el === document.activeElement && isControl(el)) out.push('focused');
  return out;
}
function valueOf(el: Element): string | undefined {
  if (el instanceof HTMLInputElement) {
    if (el.type === 'password') return el.value ? '（已填写，内容不显示）' : undefined;
    if (/^(checkbox|radio)$/.test(el.type)) return undefined;
    if (el.value) return el.value;
  } else if (el instanceof HTMLTextAreaElement) return el.value || undefined;
  else if (el instanceof HTMLSelectElement) return [...el.selectedOptions].map((o) => o.text.trim()).join('、') || undefined;
  const box = closest(el, '.el-select, .ant-select');
  if (box) for (const css of ['.el-tag, .ant-select-selection-item', '.el-select__placeholder:not(.is-transparent)', '.el-select__selected-item:not(.el-select__input-wrapper, .el-select__placeholder)']) {
    const chosen = [...box.querySelectorAll(css)].map((e) => visibleText(e)).filter(Boolean);
    if (chosen.length) return chosen.join('、');
  }
  return el.matches('[contenteditable]') ? visibleText(el) || undefined : undefined;
}

// ───────────── output ─────────────
function render(nodes: Node_[], max: number): { text: string; truncated: boolean } {
  const all = lines(nodes, 0, false);
  const full = all.join('\n');
  if (full.length <= max) return { text: full, truncated: false };
  const seen = lines(nodes, 0, true).join('\n');
  if (seen.length <= max) return { text: seen, truncated: true };
  const end = seen.lastIndexOf('\n', max - 20);
  return { text: seen.slice(0, end > 0 ? end : max - 20) + '\n… 后面的内容省略', truncated: true };
}
const anyOnScreen = (n: Node_): boolean => n.onScreen || n.kids.some(anyOnScreen);
function lines(nodes: Node_[], depth: number, onlySeen: boolean): string[] {
  const out: string[] = [];
  const pad = '  '.repeat(depth);
  let away = 0;
  const flushAway = () => { if (away) out.push(`${pad}- … 屏幕外还有 ${away} 项`); away = 0; };
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    // A run of equal neighbours is a list: rows of a table, options, menu entries.
    let run = 1;
    while (i + run < nodes.length && nodes[i + run]!.role === n.role) run++;
    const list = nodes.slice(i, i + run);
    // Many short texts in a row are a list drawn with plain boxes; longer ones are prose and stay.
    if (run > MAX_LIST && (/^(row|listitem|option|treeitem|menuitem|link|clickable|button)$/.test(n.role) || (n.role === 'text' && list.every((k) => k.text!.length < 40)))) {
      const on = list.filter(anyOnScreen);
      const picked = new Set((on.length ? on : list).slice(0, MAX_LIST));
      flushAway();
      for (const k of list) if (picked.has(k)) out.push(...one(k, depth, onlySeen));
      out.push(`${pad}- … 还有 ${run - picked.size} 行`);
      i += run - 1;
      continue;
    }
    if (onlySeen && !anyOnScreen(n)) { away++; continue; }
    flushAway();
    out.push(...one(n, depth, onlySeen));
  }
  flushAway();
  return out;
}
function one(n: Node_, depth: number, onlySeen: boolean): string[] {
  const pad = '  '.repeat(depth);
  if (n.role === 'text' || n.role === 'paragraph') return [`${pad}- text: ${cut(n.text!, 300)}`];
  // A row reads best as one line of its texts, with what can be operated in it below.
  if (n.role === 'row' && n.kids.length && n.kids.every((k) => !k.ref)) {
    const plain = n.kids.filter((k) => !k.kids.length), rest = n.kids.filter((k) => k.kids.length).flatMap((k) => (/cell|header/.test(k.role) ? k.kids : [k]));
    if (plain.some((k) => k.name || k.text)) return [`${pad}- row${n.attrs.map((a) => ` [${a}]`).join('')}: ${plain.map((k) => cut(k.name || k.text || '', 60)).filter(Boolean).join(' | ')}`, ...lines(rest, depth + 1, onlySeen)];
  }
  const head = `${pad}- ${n.role}${n.name ? ` "${cut(n.name, 100).replaceAll('"', "'")}"` : ''}${n.attrs.map((a) => ` [${a}]`).join('')}${n.ref ? ` [ref=${n.ref}]` : ''}${n.value !== undefined ? `: ${cut(norm(n.value), 120)}` : ''}`;
  return [head, ...(n.token ? [`${pad}  ${n.token}`] : []), ...lines(n.kids, depth + 1, onlySeen)];
}
