// Blocks → chunks. A chunk is what gets embedded, reranked and quoted, so it must stand on its own: it stays inside one section,
// carries the heading path, and never starts in the middle of a table row or list item.
import type { Block, ParsedDoc } from './parse/model.ts';
import { rowText } from './parse/model.ts';
import { clip, splitSentences, units } from './text.ts';

export interface Chunk {
  text: string;
  path: string[];
  /** headings that ended up inside the text because small sections were merged; indexed like the path */
  heads: string[];
  locator?: string;
  /** chunks with the same number belong to one section and can be read together */
  section: number;
  /** characters at the start repeated from the previous chunk */
  lead: number;
}
export interface ChunkOptions {
  /** aim, in units (about one Chinese character each) */
  target?: number;
  /** hard limit: path and text must fit into the 512 tokens an embedding model reads */
  max?: number;
  overlap?: number;
  /** sections below this size are merged with a neighbour */
  small?: number;
}

interface Piece { text: string; size: number; kind: 'text' | 'part'; /** goes before every chunk that starts with a later part */ repeat?: string; locator?: string }
interface Section { path: string[]; blocks: Block[]; locator?: string }

function sections(blocks: Block[]): Section[] {
  const out: Section[] = [];
  const stack: { level: number; text: string }[] = [];
  let cur: Section = { path: [], blocks: [] };
  blocks.forEach((b, i) => {
    if (b.type !== 'heading') { cur.blocks.push(b); cur.locator ??= b.locator; return; }
    if (cur.blocks.length) out.push(cur);
    while (stack.length && stack[stack.length - 1]!.level >= b.level) stack.pop();
    stack.push({ level: b.level, text: b.text });
    cur = { path: stack.map((s) => s.text), blocks: [], ...(b.locator ? { locator: b.locator } : {}) };
    const next = blocks[i + 1];
    // a heading with nothing below it still says something ("（4）仓储物料："); keep it as text of its parent
    if (!next || (next.type === 'heading' && next.level <= b.level)) { cur.path = cur.path.slice(0, -1); cur.blocks.push({ type: 'para', text: b.text, ...(b.locator ? { locator: b.locator } : {}) }); }
  });
  if (cur.blocks.length) out.push(cur);
  return out;
}

/** Cuts one long text at sentence ends; a sentence that is still too long is cut hard. */
function splitLong(text: string, max: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const s of splitSentences(text)) {
    if (cur && units(cur) + units(s) > max) { out.push(cur); cur = ''; }
    let rest = s;
    while (units(rest) > max) { const head = clip(rest, max); out.push(head); rest = rest.slice(head.length); }
    cur = cur ? (/[。！？；!?;]$/.test(cur) || /[\p{Script=Han}]$/u.test(cur) ? cur + rest : `${cur} ${rest}`) : rest;
  }
  if (cur) out.push(cur);
  return out;
}

function pieces(blocks: Block[], max: number): Piece[] {
  const out: Piece[] = [];
  const add = (text: string, kind: Piece['kind'], locator?: string, repeat?: string) => { if (text.trim()) out.push({ text, size: units(text), kind, ...(locator ? { locator } : {}), ...(repeat ? { repeat } : {}) }); };
  blocks.forEach((b, i) => {
    const prev = blocks[i - 1];
    // "包含以下内容：" belongs to what follows
    const intro = prev?.type === 'para' && /[:：]$/.test(prev.text) && units(prev.text) <= 60 ? prev.text : '';
    if (b.type === 'para') { if (units(b.text) <= max) add(b.text, 'text', b.locator); else for (const s of splitLong(b.text, Math.round(max * 0.45))) add(s, 'text', b.locator); }
    else if (b.type === 'list') for (const it of b.items) { const [h = '', ...t] = units(it) > max ? splitLong(it, max - 60) : [it]; add(h, 'part', b.locator, intro); for (const x of t) add(x, 'part', b.locator, clip(h.split('\n')[0]!, 40)); }
    else if (b.type === 'code') {
      let cur = '';
      for (const l of b.text.split('\n')) { if (cur && units(cur) + units(l) > max) { add(cur, 'part', b.locator, intro); cur = ''; } cur = cur ? `${cur}\n${l}` : l; }
      if (cur) for (const x of units(cur) > max ? splitLong(cur, max - 60) : [cur]) add(x, 'part', b.locator, intro);
    } else if (b.type === 'table') {
      if (b.caption) add(clip(b.caption, max), 'part', b.locator);
      const cap = clip(b.caption?.split('\n')[0] || intro, 60);
      for (const r of b.rows) {
        const t = rowText(b.header, r);
        if (units(t) <= max) { add(t, 'part', b.locator, cap); continue; }
        // a row with a whole paragraph in one cell: keep the row's name on every part
        const k = r.findIndex((c) => c.trim());
        const name = clip(rowText(b.header.slice(k, k + 1), r.slice(k, k + 1)), 40);
        const [h = '', ...rest] = splitLong(t, max - units(name) - 60);
        add(h, 'part', b.locator, cap);
        for (const x of rest) add(x, 'part', b.locator, name);
      }
    }
  });
  return out;
}

/** Last sentences of a chunk, at most `max` units. */
function tail(text: string, max: number): string {
  let out = '';
  for (const s of splitSentences(text.split('\n').pop()!).reverse()) { if (units(s) + units(out) > max) break; out = s + out; }
  return out;
}

export function chunkDoc(doc: Pick<ParsedDoc, 'blocks'>, o: ChunkOptions = {}): Chunk[] {
  const target = o.target ?? 360, max = o.max ?? 440, overlap = o.overlap ?? 60, small = o.small ?? 45;
  const out: Chunk[] = [];
  sections(doc.blocks).forEach((sec, section) => {
    let buf: Piece[] = [], size = 0, lead = '';
    const flush = () => {
      if (!buf.length) return;
      const text = (lead ? `${lead}\n` : '') + buf.map((p) => p.text).join('\n');
      const locator = buf[0]!.locator ?? sec.locator;
      out.push({ text, path: sec.path, heads: [], section, lead: lead ? lead.length + 1 : 0, ...(locator ? { locator } : {}) });
      buf = []; size = 0; lead = '';
    };
    const ps = pieces(sec.blocks, max);
    ps.forEach((p, i) => {
      const next = ps[i + 1];
      // an introduction is not left behind at the end of a chunk
      const intro = p.kind === 'text' && /[:：]$/.test(p.text) && next?.kind === 'part';
      if (buf.length && (size + p.size > target || (intro && size + p.size + next.size > target))) {
        const last = buf[buf.length - 1]!;
        flush();
        lead = p.kind === 'part' ? (p.repeat ?? '') : last.kind === 'text' ? tail(last.text, overlap) : '';
        size = units(lead);
      }
      buf.push(p); size += p.size;
    });
    // a last line or two are read together with what they belong to
    const prev = out[out.length - 1], own = size - units(lead);
    if (buf.length && prev?.section === section && own < 80 && units(prev.text) + own <= max) prev.text += `\n${buf.map((p) => p.text).join('\n')}`;
    else flush();
  });
  return mergeSmall(out, small, target);
}

/** "第 2 页" + "第 3 页" → "第 2-3 页"; null when the two places cannot be named together. */
function joinLocators(a?: string, b?: string): string | null | undefined {
  if (a === b) return a;
  const x = /^第 (\d+)(?:-(\d+))? 页$/.exec(a ?? ''), y = /^第 (\d+)(?:-(\d+))? 页$/.exec(b ?? '');
  return x && y ? `第 ${x[1]}-${y[2] ?? y[1]} 页` : null;
}

/** Very short sections say too little on their own to be found or understood; they join a neighbour under the same parent. */
function mergeSmall(chunks: Chunk[], small: number, target: number): Chunk[] {
  const out: Chunk[] = [];
  for (const c of chunks) {
    const p = out[out.length - 1];
    if (p && p.section !== c.section && c.lead === 0 && (units(p.text) < small || units(c.text) < small) && units(p.text) + units(c.text) <= target) {
      const parent = commonPath(p.path, c.path);
      // siblings, or a section and its sub-section; never across chapters
      // (a line or two before the first heading, such as a cover, go with whatever follows)
      const near = (parent.length >= Math.max(p.path.length, c.path.length) - 1 && (parent.length > 0 || Math.max(p.path.length, c.path.length) <= 1)) || (!p.path.length && units(p.text) < 40);
      const locator = joinLocators(p.locator, c.locator);
      if (near && locator !== null) {
        const label = (x: Chunk) => x.path.slice(parent.length).join(' › ');
        const text = (x: Chunk) => (label(x) ? `${label(x)}\n${x.text}` : x.text);
        out[out.length - 1] = { ...p, path: parent, heads: [...p.heads, ...p.path.slice(parent.length), ...c.path.slice(parent.length)], text: `${text(p)}\n${text(c)}`, ...(locator ? { locator } : {}) };
        continue;
      }
    }
    out.push({ ...c });
  }
  return out;
}
function commonPath(a: string[], b: string[]): string[] { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return a.slice(0, i); }

/**
 * Parts of about `size` units of a longer chunk, cut between lines or sentences. A chunk is large enough to answer from, but a
 * question usually concerns one row or sentence of it; the parts are embedded as well and are what the reranker reads.
 */
export function windows(text: string, size = 130): string[] {
  if (units(text) <= size * 1.4) return [];
  const out: string[] = [];
  let cur = '';
  for (const line of text.split('\n').flatMap((l) => (units(l) > size * 1.4 ? splitLong(l, size) : [l]))) {
    if (cur && units(cur) + units(line) > size * 1.2) { out.push(cur); cur = ''; }
    cur = cur ? `${cur}\n${line}` : line;
  }
  if (cur) { if (out.length && units(cur) < size * 0.3) out[out.length - 1] += `\n${cur}`; else out.push(cur); }
  return out.length > 1 ? out : [];
}

/** Removes the repeated start when chunks of a section are put back together. */
export const joinChunks = (cs: { text: string; lead: number }[]): string => cs.map((c, i) => (i ? c.text.slice(c.lead) : c.text)).join('\n');
