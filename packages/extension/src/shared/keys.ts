// "Ctrl+Shift+K", "Enter", "Ctrl+A Delete" → key strokes. Shared by page events and real input.
export interface KeyStroke {
  key: string;
  code: string;
  keyCode: number;
  /** bits as in the DevTools protocol: 1 Alt, 2 Ctrl, 4 Meta, 8 Shift */
  mods: number;
}
const NAMED: Record<string, [string, string, number]> = {
  enter: ['Enter', 'Enter', 13], return: ['Enter', 'Enter', 13], 回车: ['Enter', 'Enter', 13], tab: ['Tab', 'Tab', 9], escape: ['Escape', 'Escape', 27], esc: ['Escape', 'Escape', 27],
  space: [' ', 'Space', 32], 空格: [' ', 'Space', 32], backspace: ['Backspace', 'Backspace', 8], delete: ['Delete', 'Delete', 46], del: ['Delete', 'Delete', 46], insert: ['Insert', 'Insert', 45],
  home: ['Home', 'Home', 36], end: ['End', 'End', 35], pageup: ['PageUp', 'PageUp', 33], pagedown: ['PageDown', 'PageDown', 34],
  arrowup: ['ArrowUp', 'ArrowUp', 38], up: ['ArrowUp', 'ArrowUp', 38], arrowdown: ['ArrowDown', 'ArrowDown', 40], down: ['ArrowDown', 'ArrowDown', 40],
  arrowleft: ['ArrowLeft', 'ArrowLeft', 37], left: ['ArrowLeft', 'ArrowLeft', 37], arrowright: ['ArrowRight', 'ArrowRight', 39], right: ['ArrowRight', 'ArrowRight', 39],
  plus: ['+', 'Equal', 187],
};
const MODS: Record<string, number> = { alt: 1, option: 1, ctrl: 2, control: 2, meta: 4, cmd: 4, command: 4, win: 4, shift: 8 };
const SIGNS: Record<string, [string, number]> = {
  '-': ['Minus', 189], '=': ['Equal', 187], '[': ['BracketLeft', 219], ']': ['BracketRight', 221], '\\': ['Backslash', 220], ';': ['Semicolon', 186], "'": ['Quote', 222],
  ',': ['Comma', 188], '.': ['Period', 190], '/': ['Slash', 191], '`': ['Backquote', 192],
};

function one(name: string, mods: number): KeyStroke {
  const n = NAMED[name.toLowerCase()];
  if (n) return { key: n[0], code: n[1], keyCode: n[2], mods };
  const f = /^f([1-9]|1[0-2])$/i.exec(name);
  if (f) return { key: name.toUpperCase(), code: name.toUpperCase(), keyCode: 111 + Number(f[1]), mods };
  if ([...name].length !== 1) throw new Error(`不认识的按键：${name}`);
  if (/[a-z]/i.test(name)) {
    const shift = mods & 8;
    return { key: shift ? name.toUpperCase() : mods ? name.toLowerCase() : name, code: 'Key' + name.toUpperCase(), keyCode: name.toUpperCase().charCodeAt(0), mods: mods | (!mods && /[A-Z]/.test(name) ? 8 : 0) };
  }
  if (/\d/.test(name)) return { key: name, code: 'Digit' + name, keyCode: name.charCodeAt(0), mods };
  const s = SIGNS[name];
  return { key: name, code: s?.[0] ?? '', keyCode: s?.[1] ?? 0, mods };
}
/** Strokes separated by spaces, keys of one stroke joined with "+". */
export function parseKeys(keys: string): KeyStroke[] {
  const strokes = keys.trim() === '' ? (keys ? ['Space'] : []) : keys.trim().split(/\s+/);
  if (!strokes.length) throw new Error('没有写要按哪个键');
  return strokes.map((s) => {
    if (s === '+') return one('plus', 0);
    const parts = s.split('+').map((p, i, all) => (p === '' && i === all.length - 1 ? 'plus' : p)).filter(Boolean);
    let mods = 0;
    while (parts.length > 1) {
      const m = MODS[parts[0]!.toLowerCase()];
      if (m === undefined) throw new Error(`不认识的组合键：${s}`);
      mods |= m;
      parts.shift();
    }
    return one(parts[0]!, mods);
  });
}
/** Physical key names for the recorder. */
export function strokeOf(e: { key: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }): string {
  const name = e.key === ' ' ? 'Space' : e.key === '+' ? 'plus' : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta', name].filter(Boolean).join('+');
}
