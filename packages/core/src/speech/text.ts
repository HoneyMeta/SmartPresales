// Text side of speech: subtitle lines, words the voice reads wrongly, and mapping vendor timing onto our own lines.
import type { Cue, TimedText } from './types.ts';

const END = /[。！？!?；;…\n]/, SOFT = /[，,、：:]/, CLOSE = /[”’"'）)】》」』\]]/;
/** Width of a string in full-width characters: two Latin letters take about the room of one Chinese character. */
export const width = (s: string) => { let w = 0; for (const c of s) w += c.charCodeAt(0) < 0x2e80 ? 0.55 : 1; return w; };

/** Whole sentences, closing quotes kept with the sentence they end. "3.5" and "v2.0" are not sentence ends. */
export function splitSentences(text: string): string[] {
  const out: string[] = []; let cur = '';
  const chars = [...text.replace(/\r/g, '')];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    cur += c === '\n' ? '' : c;
    const latinStop = c === '.' && /[a-z)]/i.test(chars[i - 1] ?? '') && /\s/.test(chars[i + 1] ?? ' ');
    if (!END.test(c) && !latinStop) continue;
    while (i + 1 < chars.length && chars[i + 1] !== '\n' && (CLOSE.test(chars[i + 1]!) || END.test(chars[i + 1]!))) cur += chars[++i];
    if (cur.trim()) out.push(cur.trim());
    cur = '';
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Subtitle lines: one sentence each, long sentences broken at commas into pieces of similar length. */
export function splitCues(text: string, max = 30): string[] {
  const lines: string[] = [];
  for (const s of splitSentences(text)) {
    if (width(s) <= max) { lines.push(s); continue; }
    const parts: string[] = []; let cur = '';
    const chars = [...s];
    chars.forEach((c, i) => {
      cur += c;
      const inNumber = /[,:]/.test(c) && /\d/.test(chars[i - 1] ?? '') && /\d/.test(chars[i + 1] ?? '');
      if (SOFT.test(c) && !inNumber) { parts.push(cur); cur = ''; }
    });
    if (cur) parts.push(cur);
    const target = width(s) / Math.ceil(width(s) / max);
    let line = '';
    for (const p of parts) {
      if (line && (width(line) + width(p) > max || width(line) >= target * 0.9)) { lines.push(line.trim()); line = ''; }
      line += p;
      while (width(line) > max * 1.35) {                       // no comma to break at
        const cs = [...line]; let w = 0, k = 0;
        while (k < cs.length && w < max) w += width(cs[k++]!);
        while (k > 1 && /[A-Za-z0-9]/.test(cs[k - 1]!) && /[A-Za-z0-9]/.test(cs[k] ?? '')) k--;
        lines.push(cs.slice(0, k).join('').trim()); line = cs.slice(k).join('');
      }
    }
    if (line.trim()) {
      const last = lines[lines.length - 1];
      if (width(line) < 5 && last && !/[。！？!?；;…]$/.test(last) && width(last + line) <= max * 1.35) lines[lines.length - 1] = last + line.trim();
      else lines.push(line.trim());
    }
  }
  return lines.filter((l) => /[\p{L}\p{N}]/u.test(l));
}

export interface Pronunciation { from: string; to: string }
const PINYIN = /\([a-z]+[1-5]\)/i;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** What the voice is given for a subtitle line. Latin terms only match whole words, so MES does not touch MESSAGE. */
export function toSpoken(text: string, dict: Pronunciation[] = [], inlinePinyin = false): string {
  const rules = dict.filter((d) => d.from && (inlinePinyin || !PINYIN.test(d.to))).sort((a, b) => b.from.length - a.from.length);
  let out = text;
  if (rules.length) {
    const re = new RegExp(rules.map((d) => `${/^[A-Za-z0-9]/.test(d.from) ? '(?<![A-Za-z0-9])' : ''}${esc(d.from)}${/[A-Za-z0-9]$/.test(d.from) ? '(?![A-Za-z0-9])' : ''}`).join('|'), 'g');
    const map = new Map(rules.map((d) => [d.from, d.to]));
    out = out.replace(re, (m) => map.get(m) ?? m);
  }
  return out
    .replace(/\s*(→|->|=>|›)\s*/g, '，').replace(/[“”"「」『』*`#]/g, '')
    .replace(/(\d)\s*[~～]\s*(\d)/g, '$1到$2').replace(/&/g, '和').replace(/…+|\.{3,}/g, '，').trim();
}

/** Rough reading time in ms, for estimates before any audio exists (about 4.3 characters a second). */
export const estimateMs = (text: string, speed = 1) => {
  let w = 0;
  for (const c of text) w += /[\u3400-\u9fff]/.test(c) ? 1 : /[A-Za-z]/.test(c) ? 0.42 : /\d/.test(c) ? 0.9 : /[。！？!?；;\n]/.test(c) ? 1.7 : /[，,、：:]/.test(c) ? 0.9 : 0;
  return Math.round((w / 4.3) * 1000 / speed);
};

/**
 * Times for our subtitle lines. `spoken[i]` is what the voice was given for line i; the text sent was spoken.join('').
 * With vendor segments the character → time map is piecewise linear through every segment boundary; without them time is shared
 * out by estimated reading time.
 */
export function alignCues(display: string[], spoken: string[], totalMs: number, segments?: TimedText[]): Cue[] {
  if (!display.length) return [];
  const bounds: number[] = [0];                               // character offset where line i starts, in the text sent
  spoken.forEach((s, i) => bounds.push(bounds[i]! + s.length));
  const sent = bounds[bounds.length - 1]!;
  const segs = (segments ?? []).filter((s) => s.text && s.end > s.start);
  let raw: number[];
  if (segs.length) {
    // The vendor may normalise the text (numbers, symbols), so so lines are looked up in the vendor's version of the text when the lengths differ.
    const own = segs.every((s) => s.from !== undefined && s.to !== undefined);
    let pos = 0;
    const pts = segs.map((s) => { const from = own ? s.from! : pos, to = own ? s.to! : pos + s.text.length; pos = to; return { from, to, start: s.start, end: s.end }; });
    const span = pts[pts.length - 1]!.to || 1, theirs = segs.map((s) => s.text).join(''), same = theirs === spoken.join('') || (own && Math.abs(span - sent) <= 1);
    let from = 0;
    raw = bounds.slice(0, -1).map((b, i) => {
      let ch = b;
      if (!same) {
        // "100" may have become "一百": look for the first characters of the line near where they should be
        const guess = (b * span) / sent, reach = 8 + span * 0.15, head = spoken[i]!.slice(0, 3);
        ch = guess;
        for (let n = own ? 0 : head.length; n >= 2; n--) {
          let best = -1;
          for (let at = theirs.indexOf(head.slice(0, n), from); at >= 0; at = theirs.indexOf(head.slice(0, n), at + 1)) if (Math.abs(at - guess) <= reach && (best < 0 || Math.abs(at - guess) < Math.abs(best - guess))) best = at;
          if (best >= 0) { ch = best; from = best + 1; break; }
        }
      }
      // the segment the line starts in; a line starting at a boundary begins with the later segment, after the pause
      const p = pts.find((x) => ch < x.to - 0.01) ?? pts[pts.length - 1]!;
      return ch <= p.from || p.to <= p.from ? p.start : p.start + ((ch - p.from) / (p.to - p.from)) * (p.end - p.start);
    });
  } else {
    const ws = spoken.map((s) => estimateMs(s) || 1), sum = ws.reduce((a, b) => a + b, 0);
    let acc = 0; raw = ws.map((w) => { const t = (acc / sum) * totalMs; acc += w; return t; });
  }
  const starts = raw.map((t) => Math.max(0, Math.min(totalMs, Math.round(t))));
  starts[0] = 0;
  for (let i = 1; i < starts.length; i++) starts[i] = Math.max(starts[i]!, starts[i - 1]!);
  return display.map((text, i) => ({ text, start: starts[i]!, end: starts[i + 1] ?? totalMs }));
}

/** Plain text for the voice from a model reply: markdown, links and list markers removed. */
export const plain = (s: string) => s
  .replace(/```[\s\S]*?```/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+[.、)])\s+/gm, '').replace(/[*_`>|]/g, '').replace(/\n{2,}/g, '\n').trim();
