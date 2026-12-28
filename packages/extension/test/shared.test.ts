import { describe, expect, it } from 'vitest';
import { parseKeys, strokeOf } from '../src/shared/keys.ts';

describe('keys', () => {
  it('reads combinations and sequences', () => {
    expect(parseKeys('Ctrl+Shift+k')).toEqual([{ key: 'K', code: 'KeyK', keyCode: 75, mods: 10 }]);
    expect(parseKeys('Enter Esc')).toEqual([{ key: 'Enter', code: 'Enter', keyCode: 13, mods: 0 }, { key: 'Escape', code: 'Escape', keyCode: 27, mods: 0 }]);
    expect(parseKeys('ctrl++')).toMatchObject([{ key: '+', mods: 2 }]);
    expect(parseKeys(' ')).toMatchObject([{ key: ' ', code: 'Space' }]);
    expect(parseKeys('A')).toMatchObject([{ key: 'A', mods: 8 }]);
    expect(parseKeys('F12')).toMatchObject([{ keyCode: 123 }]);
    expect(parseKeys('PageDown')).toMatchObject([{ code: 'PageDown', keyCode: 34 }]);
  });
  it('refuses what it does not know', () => {
    expect(() => parseKeys('Strg+A')).toThrow('组合键');
    expect(() => parseKeys('Entr')).toThrow('按键');
    expect(() => parseKeys('')).toThrow();
  });
  it('writes what it can read again', () => {
    const e = { key: 's', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false };
    expect(strokeOf(e)).toBe('Ctrl+S');
    expect(parseKeys(strokeOf({ ...e, key: ' ' }))).toMatchObject([{ key: ' ', mods: 2 }]);
    expect(parseKeys(strokeOf({ ...e, key: '+' }))).toMatchObject([{ key: '+', mods: 2 }]);
  });
});
