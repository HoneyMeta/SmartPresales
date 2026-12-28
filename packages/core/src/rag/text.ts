// Text helpers shared by parsing, chunking, indexing and answering.
import { toSimplified } from './zh-table.ts';

export const HAN = /\p{Script=Han}/u;
const CJK_RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
export const isCjk = (c: string | undefined): boolean => !!c && CJK_RUN.test(c);

/** One spelling for things that mean the same: full-width → half-width, upper → lower case, traditional → simplified. */
export const normalize = (s: string): string => toSimplified(s.normalize('NFKC').toLowerCase());

/** For comparing questions: normalized, without punctuation and spaces. */
export const squash = (s: string): string => normalize(s).replace(/[^\p{L}\p{N}%.]+/gu, '').replace(/\.+$/, '');

/** Size close to what a tokenizer would count: one per Chinese character, about one per five Latin letters. */
export function units(s: string): number {
  let n = 0;
  for (const m of s.matchAll(/[A-Za-z]+|\d+|[^\sA-Za-z\d]/g)) n += /^[A-Za-z]/.test(m[0]) ? Math.ceil(m[0].length / 5) : /^\d/.test(m[0]) ? Math.ceil(m[0].length / 3) : 1;
  return n;
}

/** Cuts to at most `max` units, at a sentence or word boundary when one is near. */
export function clip(s: string, max: number): string {
  if (units(s) <= max) return s;
  let lo = 0, hi = s.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (units(s.slice(0, mid)) <= max) lo = mid; else hi = mid - 1; }
  const cut = s.slice(0, lo);
  const b = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('；'), cut.lastIndexOf('\n'), cut.lastIndexOf('. '));
  return b > lo * 0.6 ? cut.slice(0, b + 1) : cut;
}

// a full stop ends a sentence only when followed by space or a Chinese character: "v2.0", "points.xlsx" and "e.g. x" stay whole
const ABBR = /(?:\b(?:e\.g|i\.e|etc|vs|no|fig|approx|min|max|incl)|\b[A-Z])\.$/i;
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  let buf = '';
  const flush = () => { if (buf.trim()) out.push(buf.trim()); buf = ''; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!, next = text[i + 1];
    if (c === '\n') { flush(); continue; }
    buf += c;
    if ('。！？；!?;'.includes(c)) {
      while (i + 1 < text.length && '。！？!?”’」』）)"'.includes(text[i + 1]!)) buf += text[++i];
      flush();
    } else if (c === '.' && (next === undefined || /\s/.test(next)) && !ABBR.test(buf) && !/^\s*\d+\.$/.test(buf)) flush();
  }
  flush();
  return out;
}

/** Joins two pieces of running text: a space only between Latin words. */
export function joinText(a: string, b: string): string {
  if (!a) return b;
  if (!b) return a;
  const l = a[a.length - 1]!, r = b[0]!;
  if (l === '-' && /[a-z]-$/i.test(a) && /[a-z]/.test(r)) return a.slice(0, -1) + b;
  return /[A-Za-z0-9,.;:)%]/.test(l) && /[A-Za-z0-9(]/.test(r) ? `${a} ${b}` : a + b;
}

/** Tidies white space from office documents: no-break spaces, zero-width characters, runs of blanks. */
export const tidy = (s: string): string =>
  s.replace(/[\u200b-\u200f\u2028\u2029\u2060\ufeff\u00ad]/g, '').replace(/[\u00a0\u3000\t ]+/g, ' ').replace(/ *\r?\n */g, '\n').replace(/\n{2,}/g, '\n').trim();

export const bigramSet = (s: string): Set<string> => {
  const t = squash(s), out = new Set<string>();
  for (let i = 0; i + 1 < t.length; i++) out.add(t.slice(i, i + 2));
  if (t.length === 1) out.add(t);
  return out;
};
/** Share of the smaller text's character pairs that also occur in the other (1 = one contains the other). */
export function containment(a: string | Set<string>, b: string | Set<string>): number {
  const x = typeof a === 'string' ? bigramSet(a) : a, y = typeof b === 'string' ? bigramSet(b) : b;
  const [s, l] = x.size <= y.size ? [x, y] : [y, x];
  if (!s.size) return 0;
  let n = 0;
  for (const g of s) if (l.has(g)) n++;
  return n / s.size;
}
/** Dice coefficient over character pairs, 0–1. */
export function dice(a: string, b: string): number {
  const x = bigramSet(a), y = bigramSet(b);
  if (!x.size || !y.size) return 0;
  let n = 0;
  for (const g of x) if (y.has(g)) n++;
  return (2 * n) / (x.size + y.size);
}

const CN_DIGIT: Record<string, number> = { 零: 0, '〇': 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
/** 三十五 → 35, 两千 → 2000, 四十万 → 400000; null when it is not a number. */
export function cnNumber(s: string): number | null {
  if (!/^[零〇一二两三四五六七八九十百千万亿半点]+$/.test(s)) return null;
  if (s === '半') return 0.5;
  const [int, frac] = s.split('点') as [string, string | undefined];
  if (/[点半]/.test(int) || (frac !== undefined && !/^[零〇一二三四五六七八九]+$/.test(frac))) return null;
  // digits read one by one: 二零二六 → 2026
  if (int.length > 1 && [...int].every((c) => c in CN_DIGIT)) return Number([...int].map((c) => CN_DIGIT[c]).join(''));
  let total = 0, section = 0, digit = 0;
  for (const c of int) {
    if (c in CN_DIGIT) digit = CN_DIGIT[c]!;
    else if (c === '十') { section += (digit || 1) * 10; digit = 0; }
    else if (c === '百') { section += (digit || 1) * 100; digit = 0; }
    else if (c === '千') { section += (digit || 1) * 1000; digit = 0; }
    else if (c === '万') { total += (section + digit || 1) * 1e4; section = 0; digit = 0; }
    else if (c === '亿') { total = (total + section + digit || 1) * 1e8; section = 0; digit = 0; }
  }
  const n = total + section + digit;
  return frac === undefined ? n : Number(`${n}.${[...frac].map((c) => CN_DIGIT[c]).join('')}`);
}
