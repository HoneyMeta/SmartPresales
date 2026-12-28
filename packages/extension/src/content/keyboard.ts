// Text and key input made in the page.
import { type KeyStroke, parseKeys } from '../shared/keys.ts';
import { CONTROL, isDisabled, say, visibleProxy } from './aria.ts';
import { closest, contains, queryAll, sleep } from './dom.ts';
import { deref, ref } from './locate.ts';
import { focusOn } from './pointer.ts';

type Field = HTMLInputElement | HTMLTextAreaElement;
const isField = (el: Element | null): el is Field => el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !/^(button|submit|reset|image|checkbox|radio|file|hidden)$/.test(el.type));
const editable = (el: Element | null): el is HTMLElement => el instanceof HTMLElement && el.isContentEditable;
/** Inputs whose value is not free text: half a date is no value, so they are set in one go. */
const WHOLE = /^(date|time|datetime-local|month|week|color|range)$/;

/** The active element, also inside shadow roots. */
export function active(): Element | null {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

export function readValue(el: Element): string | null {
  if (isField(el)) return el.value;
  if (el instanceof HTMLInputElement) return /checkbox|radio/.test(el.type) ? String(el.checked) : el.value;
  if (el instanceof HTMLSelectElement) return [...el.selectedOptions].map((o) => o.text.trim()).join('、');
  if (editable(el)) return el.innerText.replace(/\n$/, '');
  // Custom selects show the choice as text; their inner input holds only what is typed into the filter.
  const box = closest(el, '.el-select, .ant-select');
  if (box) {
    const shown = queryAll('.el-select__selected-item:not(.is-hidden):not(.el-select__input-wrapper), .ant-select-selection-item', box).filter((e) => !e.querySelector('input') && !e.classList.contains('is-transparent')).map((e) => (e as HTMLElement).innerText.trim()).filter(Boolean);
    return shown.join('、');
  }
  const inner = queryAll(CONTROL, el)[0];
  return inner && inner !== el ? readValue(inner) : el instanceof HTMLElement ? el.innerText.trim() : null;
}

/** The place to type into behind a target, which may be a wrapper, a label or the input itself. */
export function edit(a: { ref: string; clear: boolean }): { ref: string; plain: boolean; max: number } | { code: string; message: string } {
  const el = deref(a.ref);
  if (!el) return { code: 'stale', message: '' };
  const label = el instanceof HTMLLabelElement ? el.control : null;
  const now = active();
  const field = [el, label, now && contains(visibleProxy(el) ?? el, now) ? now : null, ...queryAll('input, textarea, [contenteditable]', el)].find((e) => e && (isField(e) || editable(e))) ?? null;
  if (!field) return { code: 'error', message: `${say(el)}里没有可以输入文字的地方` };
  if (isDisabled(field) || (isField(field) && field.readOnly)) return { code: 'disabled', message: `${say(field)}是只读的，不能输入` };
  if (active() !== field) focusOn(field);
  if (isField(field)) {
    if (a.clear) field.select();
    else try { field.setSelectionRange(field.value.length, field.value.length); } catch { /* number, email: the caret stays where it is */ }
  } else {
    const s = getSelection(), r = document.createRange();
    r.selectNodeContents(field);
    if (!a.clear) r.collapse(false);
    s?.removeAllRanges(); s?.addRange(r);
  }
  return { ref: ref(field), plain: isField(field) && WHOLE.test(field.type), max: isField(field) ? field.maxLength : -1 };
}

const setter = (el: Field) => Object.getOwnPropertyDescriptor(el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')!.set!;
/** Writes through the browser's own setter: React compares with the value it wrote itself and would otherwise ignore the event. */
function put(el: Field, value: string, data: string | null, inputType: string) {
  setter(el).call(el, value);
  el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data, inputType }));
}
export const commit = (el: Element) => { el.dispatchEvent(new Event('change', { bubbles: true })); };

/** Pieces that appear one after another: single letters, Chinese two at a time as an input method commits them. */
export const pieces = (text: string) => text.match(/[\u3400-\u9fff]{1,2}|[\s\S]/gu) ?? [];

export async function typeInto(el: Element, text: string, clear: boolean, delay: number): Promise<void> {
  if (editable(el) && !isField(el)) {
    if (clear && el.innerText.trim()) document.execCommand('delete');
    // execCommand sends the beforeinput and input events rich text editors build on.
    for (const p of delay ? pieces(text) : [text]) {
      if (p && !document.execCommand('insertText', false, p)) { el.append(p); el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: p, inputType: 'insertText' })); }
      if (delay) await sleep(delay);
    }
    return;
  }
  if (!isField(el)) return;
  const start = clear ? '' : el.value;
  const max = el.maxLength >= 0 ? el.maxLength : Infinity;
  if (clear && el.value && text) put(el, '', null, 'deleteContentBackward');
  const parts = !delay || WHOLE.test(el.type) || el.type === 'number' ? [text] : pieces(text);
  let done = '';
  for (const p of parts) {
    done += p;
    const down = key('keydown', { key: p, code: '', keyCode: 0, mods: 0 });
    if (el.dispatchEvent(down)) put(el, (start + done).slice(0, max), p, 'insertText');
    el.dispatchEvent(key('keyup', { key: p, code: '', keyCode: 0, mods: 0 }));
    if (delay && parts.length > 1) await sleep(delay);
    if (!el.isConnected) return; // drawn anew while typing; the caller sees the value and repairs it
  }
  commit(el);
}
/** Last resort when real typing did not arrive (focus stolen, input ignored). */
export function forceValue(el: Element, text: string) {
  if (isField(el)) { put(el, text, text, 'insertReplacementText'); commit(el); }
}

// ───────────── keys ─────────────
export const CTRL = 2, ALT = 1, META = 4, SHIFT = 8;
function key(type: string, k: KeyStroke): KeyboardEvent {
  // keyCode is a legacy member Chrome still accepts here (missing from the type), and plenty of business software reads it.
  const init: KeyboardEventInit & { keyCode: number; which: number } = {
    key: k.key, code: k.code, bubbles: true, cancelable: true, composed: true, keyCode: k.keyCode, which: k.keyCode,
    ctrlKey: !!(k.mods & CTRL), altKey: !!(k.mods & ALT), metaKey: !!(k.mods & META), shiftKey: !!(k.mods & SHIFT),
  };
  return new KeyboardEvent(type, init);
}

/** Key presses for a page without real input: events plus the default action a browser would have performed. */
export function pressKeys(keys: string) {
  for (const k of parseKeys(keys)) {
    const el = active() ?? document.body;
    const go = el.dispatchEvent(key('keydown', k));
    const printable = [...k.key].length === 1 && !(k.mods & (CTRL | ALT | META));
    if (go && (printable || k.key === 'Enter') && el.isConnected) el.dispatchEvent(key('keypress', k));
    if (go && el.isConnected) defaultAction(el, k, printable);
    (el.isConnected ? el : document.body).dispatchEvent(key('keyup', k));
  }
}
function defaultAction(el: Element, k: KeyStroke, printable: boolean) {
  const shift = !!(k.mods & SHIFT);
  if (k.key === 'Tab') {
    const list = queryAll('a[href], button, input, select, textarea, [tabindex]').filter((e): e is HTMLElement => e instanceof HTMLElement && e.tabIndex >= 0 && !e.matches(':disabled') && e.checkVisibility({ visibilityProperty: true }));
    const i = list.indexOf(el as HTMLElement);
    focusOn(list[(i + (shift ? -1 : 1) + list.length) % list.length] ?? null);
  } else if (k.key === 'Escape') {
    const d = [...document.querySelectorAll('dialog:modal')].at(-1) as HTMLDialogElement | undefined;
    if (d) closeNative(d);
  } else if (k.key === 'Enter' && el instanceof HTMLTextAreaElement) insert(el, '\n');
  else if (k.key === 'Enter' && editable(el)) document.execCommand('insertParagraph');
  else if (k.key === 'Enter' && isField(el)) {
    commit(el);
    submitFrom(el);
  } else if ((k.key === 'Enter' && el.matches('button, a[href], summary, input')) || (k.key === ' ' && el.matches('button, summary, input[type=checkbox], input[type=radio], input[type=button], input[type=submit]'))) (el as HTMLElement).click();
  else if (k.key.toLowerCase() === 'a' && k.mods === CTRL) { if (isField(el)) el.select(); else document.execCommand('selectAll'); }
  else if (k.key === 'Backspace' || k.key === 'Delete') erase(el, k.key === 'Backspace');
  else if (printable) insert(el, k.key);
  else if (!k.mods && !isField(el) && /^(Page(Down|Up)|Home|End|Arrow(Down|Up))$/.test(k.key)) {
    const by: Record<string, number> = { PageDown: innerHeight * 0.9, PageUp: -innerHeight * 0.9, Home: -1e7, End: 1e7, ArrowDown: 40, ArrowUp: -40 };
    document.scrollingElement?.scrollBy({ top: by[k.key]!, behavior: 'smooth' });
  }
}
function insert(el: Element, text: string) {
  if (isField(el) && !el.readOnly) {
    let s = el.value.length, e = s;
    try { s = el.selectionStart ?? s; e = el.selectionEnd ?? e; } catch { /* types without a selection: append */ }
    put(el, el.value.slice(0, s) + text + el.value.slice(e), text, text === '\n' ? 'insertLineBreak' : 'insertText');
    try { el.setSelectionRange(s + text.length, s + text.length); } catch { /* same */ }
  } else if (editable(el)) document.execCommand('insertText', false, text);
}
function erase(el: Element, back: boolean) {
  if (editable(el) && !isField(el)) { document.execCommand(back ? 'delete' : 'forwardDelete'); return; }
  if (!isField(el) || el.readOnly) return;
  let s = el.value.length, e = s;
  try { s = el.selectionStart ?? s; e = el.selectionEnd ?? e; } catch { /* end of the field */ }
  if (s === e) { if (back) s = Math.max(0, s - 1); else e++; }
  put(el, el.value.slice(0, s) + el.value.slice(e), null, back ? 'deleteContentBackward' : 'deleteContentForward');
  try { el.setSelectionRange(s, s); } catch { /* same */ }
}
/** Enter in a text field submits its form the way browsers do: through the first submit button, or alone when there is one field. */
function submitFrom(el: Field) {
  const form = el.form;
  if (!form || el instanceof HTMLTextAreaElement) return;
  const button = [...form.elements].find((e) => (e instanceof HTMLButtonElement || e instanceof HTMLInputElement) && (e.type === 'submit' || e.type === 'image')) as HTMLElement | undefined;
  if (button) { if (!button.matches(':disabled')) button.click(); return; }
  if ([...form.elements].filter((e) => isField(e)).length === 1) form.requestSubmit();
}
export function closeNative(d: HTMLDialogElement): boolean {
  if (d.dispatchEvent(new Event('cancel', { cancelable: true }))) d.close();
  return !d.open;
}
