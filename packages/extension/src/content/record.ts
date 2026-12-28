// Turns what a person does on the page into script steps. Runs in every frame while recording is on.
import type { FromContent, Locator } from '../shared/messages.ts';
import { strokeOf } from '../shared/keys.ts';
import { describe, isControl, roleOf } from './aria.ts';
import { closest, contains, isVisible, norm, parentOf, queryAll, visibleText } from './dom.ts';
import { cellOf, itemOf } from './items.ts';
import { readValue } from './keyboard.ts';
import { isSmall, targetsFor } from './record-target.ts';

type Event_ = Extract<FromContent, { t: 'recorded' }>['e'];
const TEXTUAL = 'input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=reset], [type=image], [type=file], [type=range], [type=color]), textarea, [contenteditable=""], [contenteditable=true], [contenteditable=plaintext-only]';
const THING = 'button, a[href], input, select, textarea, label, summary, option, [role=button], [role=link], [role=tab], [role=menuitem], [role=option], [role=treeitem], [role=checkbox], [role=radio], [role=switch], [role=combobox], .el-select__wrapper, .ant-select-selector';
const MARKED = '[data-testid], [data-test], [data-tour], [data-cy]';
const PICKER = '.el-date-editor, .ant-picker', PICKER_POPUP = '.el-picker-panel, .el-picker__popper, .ant-picker-dropdown';

export class Recorder {
  private readonly send: (e: Event_) => void;
  private readonly skip: (e: Event) => boolean;
  private on = false;
  /** text being typed: one step however long it takes */
  private typing: { el: Element; target: Locator[]; desc: string; at: number; secret: boolean } | null = null;
  /** a dropdown was opened; becomes a select step when an option follows */
  private opened: { el: Element; event: Event_ } | null = null;
  private picker: { inputs: HTMLInputElement[]; before: string[]; at: number } | null = null;
  private last: { el: Element; at: number } | null = null;

  constructor(send: (e: Event_) => void, skip: (e: Event) => boolean) { this.send = send; this.skip = skip; }

  set(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    const f = on ? addEventListener : removeEventListener;
    f('click', this.click as EventListener, true);
    f('input', this.input, true);
    f('change', this.change, true);
    f('keydown', this.key as EventListener, true);
    f('focusout', this.blur, true);
    f('pagehide', this.leave, true);
    if (!on) this.flush();
  }
  private readonly leave = () => this.flush();
  flush() { this.flushTyping(); this.flushPicker(); if (this.opened) { const o = this.opened; this.opened = null; this.send(o.event); } }

  private flushTyping() {
    const t = this.typing;
    this.typing = null;
    if (!t) return;
    const e: Event_ = { kind: 'type', at: t.at, target: t.target, desc: t.desc };
    if (t.secret) e.secret = true; else e.value = readValue(t.el) ?? '';
    this.send(e);
  }
  private flushPicker() {
    const p = this.picker;
    this.picker = null;
    p?.inputs.forEach((el, i) => { if (el.isConnected && el.value !== p.before[i]) this.send({ kind: 'type', at: p.at, target: targetsFor(el), desc: describe(el), value: el.value }); });
  }

  private readonly click = (e: MouseEvent) => {
    if (!e.isTrusted || this.skip(e)) return;
    const hit = e.composedPath()[0];
    if (!(hit instanceof Element)) return;
    // Enter in a form makes the browser click the submit button; that step is recorded as the key.
    if (e.detail === 0 && this.last && e.timeStamp - this.last.at < 80) return;

    if (closest(hit, PICKER_POPUP)) return; // read from the field afterwards
    const editor = closest(hit, PICKER);
    if (editor) {
      this.flushTyping();
      if (!this.picker || !editor.contains(this.picker.inputs[0] ?? null)) { this.flush(); const inputs = queryAll('input', editor) as HTMLInputElement[]; this.picker = { inputs, before: inputs.map((x) => x.value), at: Date.now() }; }
      return;
    }
    this.flushPicker();

    const option = closest(hit, '[role=option], .el-select-dropdown__item, .ant-select-item-option');
    if (option && this.opened) {
      const o = this.opened;
      this.opened = null;
      this.send({ ...o.event, kind: 'select', value: norm(visibleText(option)) });
      return;
    }
    let { el, known } = whatWasMeant(hit);
    if (el instanceof HTMLLabelElement && el.control) el = el.control;
    if (el instanceof HTMLOptionElement || el instanceof HTMLSelectElement) return; // the change event tells more
    // A click on a label is followed by a second one that the browser sends to its control.
    if (this.last && this.last.el === el && e.timeStamp - this.last.at < 60) return;
    this.last = { el, at: e.timeStamp };
    if (this.typing && this.typing.el !== el) this.flushTyping();
    this.flushOpened();

    const box = closest(el, '.el-select__wrapper, .ant-select-selector');
    if (box) {
      const combo = queryAll('input, [role=combobox]', box)[0] ?? box;
      this.opened = { el: box, event: { kind: 'click', at: Date.now(), target: targetsFor(combo), desc: describe(combo) } };
      return;
    }
    // Clicking into a text field only places the caret; typing follows and is recorded.
    if (el.matches(TEXTUAL) && !(el as HTMLInputElement).readOnly) return;
    if (!known && (visibleText(el).length > 40 || !visibleText(el))) return; // blank space: closes popups, not a step
    const target = targetsFor(el);
    if (target.length) this.send({ kind: 'click', at: Date.now(), target, desc: describe(el) });
  };
  private flushOpened() { if (this.opened) { const o = this.opened; this.opened = null; this.send(o.event); } }

  private readonly input = (e: Event) => {
    if (!e.isTrusted || this.skip(e)) return;
    const el = e.composedPath()[0];
    if (!(el instanceof Element) || !el.matches(TEXTUAL)) return;
    if (closest(el, '.el-select, .ant-select')) return; // filter text of a dropdown: the choice is what counts
    if (this.typing?.el === el) return;
    this.flush();
    this.typing = { el, target: targetsFor(el), desc: describe(el), at: Date.now(), secret: el instanceof HTMLInputElement && el.type === 'password' };
  };
  private readonly change = (e: Event) => {
    const el = e.composedPath()[0];
    if (!e.isTrusted || this.skip(e) || !(el instanceof HTMLSelectElement)) return;
    this.flush();
    this.send({ kind: 'select', at: Date.now(), target: targetsFor(el), desc: describe(el), value: norm(el.selectedOptions[0]?.text ?? '') });
  };
  private readonly blur = (e: Event) => { if (this.typing && e.composedPath()[0] === this.typing.el) this.flushTyping(); };
  private readonly key = (e: KeyboardEvent) => {
    if (!e.isTrusted || this.skip(e) || e.repeat || e.isComposing || /^(Control|Alt|Shift|Meta|Tab|AltGraph|Process)$/.test(e.key)) return;
    const el = e.composedPath()[0];
    const inField = el instanceof Element && el.matches(TEXTUAL);
    const combo = (e.ctrlKey || e.altKey || e.metaKey) && e.key.length === 1;
    if (combo && /^[acvxzy]$/i.test(e.key)) return;
    if (!combo && !/^(Enter|Escape|F\d+)$/.test(e.key)) return;
    if (e.key === 'Enter' && (el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable))) return; // a new line, part of the text
    if (e.key === 'Enter' && el instanceof Element && isControl(el) && closest(el, '.el-select, .ant-select')) return;
    if (inField) this.flushTyping(); else this.flush();
    this.last = { el: document.body, at: e.timeStamp };
    this.send({ kind: 'press', at: Date.now(), value: strokeOf(e) });
  };
}

/** `known`: something that reacts to clicks; otherwise it may have been a click on nothing in particular. */
function whatWasMeant(hit: Element): { el: Element; known: boolean } {
  const item = itemOf(hit);
  let thing: Element | null = null;
  for (let e: Element | null = hit; e && !thing; e = parentOf(e)) if (e.matches(THING) || (e.matches(MARKED) && isSmall(e))) thing = e;
  thing ??= drawnControl(hit);
  // Around the whole row there is nothing that says more than the row does.
  if (thing && !(item && contains(thing, item.el))) return { el: thing, known: true };
  const hand = pointerStart(hit);
  if (!item) return { el: hand ?? hit, known: !!hand };
  // In a row that reacts as a whole the cell is noted all the same: cells can have clicks of their own.
  const cell = cellOf(hit, item);
  if (hand && hand !== item.el && contains(item.el, hand) && !(cell && contains(hand, cell))) return { el: hand, known: true };
  if (cell && (hit === cell || (hit.matches('div') && cell.childElementCount === 1 && parentOf(hit) === cell))) return { el: cell, known: true };
  const drawing = closest(hit, 'svg') ?? hit, text = visibleText(hit);
  if (drawing instanceof SVGElement || cell || (text && text.length <= 40)) return { el: drawing, known: true };
  return { el: item.el, known: !!hand || item.kind !== 'entry' };
}
/** Switches and checkboxes of component libraries: the control is hidden, the person clicks what is drawn beside it. */
function drawnControl(el: Element): Element | null {
  let e: Element | null = el;
  // A cell with a checkbox somewhere in it, or even in the next cell, is not the checkbox.
  for (let i = 0; e && i < 3 && !e.matches('td, th, tr, li, .cell, [role=cell], [role=gridcell], [role=row]'); e = e.parentElement, i++) {
    const c = e.querySelectorAll('input[type=checkbox], input[type=radio], [role=switch], [role=checkbox], [role=radio]');
    if (c.length) return c.length === 1 ? c[0]! : null;
  }
  return null;
}
/** The element whose own style shows the hand cursor, when a clickable thing is only recognisable by that. */
function pointerStart(el: Element): Element | null {
  if (getComputedStyle(el).cursor !== 'pointer') return null;
  let e = el;
  while (e.parentElement && getComputedStyle(e.parentElement).cursor === 'pointer') e = e.parentElement;
  return isVisible(e) && (contains(e, el) || roleOf(e)) ? e : null;
}
