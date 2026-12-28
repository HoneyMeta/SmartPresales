// PDF → blocks. A PDF only knows where glyphs are painted, so structure is rebuilt from geometry: ruled lines give tables, font size
// and the bookmark outline give headings, line ends and indents give paragraphs, repetition across pages gives headers and footers.
import type { Ocr } from '../types.ts';
import { joinText, squash, tidy, units } from '../text.ts';
import { pdfjsDir } from '../paths.ts';
import { inferHeadings, makeTable, numberedLevel, ParseError, type Block, type ParsedDoc, type TableBlock } from './model.ts';
import { ocrBlocks } from './ocr.ts';

interface Span { str: string; x: number; y: number; w: number; size: number; bold: boolean }
interface Line { spans: Span[]; text: string; x0: number; x1: number; y: number; size: number; bold: boolean }
interface Seg { a: number; b: number; at: number }
interface Grid { xs: number[]; ys: number[]; hs: Seg[]; vs: Seg[] }
interface Page { n: number; width: number; height: number; lines: Line[]; grids: Grid[]; spans: Span[]; images: boolean }

type Pdfjs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let lib: Promise<Pdfjs> | undefined;
const load = (): Promise<Pdfjs> => (lib ??= (async () => {
  // with the worker module in place pdf.js runs it in this thread instead of looking for a script file next to the bundle
  // @ts-expect-error the worker build has no typings
  (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker ??= await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  return import('pdfjs-dist/legacy/build/pdf.mjs');
})());

// ───────────── geometry ─────────────
type M = [number, number, number, number, number, number];
const mul = (a: M, b: M): M => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

/** Horizontal and vertical rules on the page: stroked lines, stroked boxes, and the hairline rectangles Word paints as borders. */
function rules(ops: { fnArray: number[]; argsArray: unknown[] }, OPS: Record<string, number>): { h: Seg[]; v: Seg[]; images: boolean } {
  const h: Seg[] = [], v: Seg[] = [];
  let m: M = [1, 0, 0, 1, 0, 0], images = false;
  const stack: M[] = [];
  const painted = new Set([OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const stroked = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    const w = Math.abs(x1 - x0), t = Math.abs(y1 - y0);
    if (t <= 2 && w > 6) h.push({ a: Math.min(x0, x1), b: Math.max(x0, x1), at: (y0 + y1) / 2 });
    else if (w <= 2 && t > 6) v.push({ a: Math.min(y0, y1), b: Math.max(y0, y1), at: (x0 + x1) / 2 });
  };
  ops.fnArray.forEach((fn, i) => {
    const args = ops.argsArray[i] as unknown[] | null;
    if (fn === OPS.save) stack.push(m);
    else if (fn === OPS.restore) m = stack.pop() ?? m;
    else if (fn === OPS.transform) m = mul(m, args as unknown as M);
    else if (fn === OPS.paintFormXObjectBegin) { stack.push(m); if (Array.isArray(args?.[0]) || ArrayBuffer.isView(args?.[0])) m = mul(m, Array.from(args![0] as ArrayLike<number>) as M); }
    else if (fn === OPS.paintFormXObjectEnd) m = stack.pop() ?? m;
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject || fn === OPS.paintImageXObjectRepeat) images = true;
    else if (fn === OPS.constructPath && args && painted.has(args[0] as number)) {
      const isStroke = stroked.has(args[0] as number);
      for (const path of (args[1] ?? []) as (ArrayLike<number> | null)[]) {
        if (!path || typeof path.length !== 'number') continue;
        // path data: 0 moveTo x y · 1 lineTo x y · 2 curve (6 numbers) · 3 quadratic (4) · 4 close
        let pts: [number, number][] = [];
        const end = () => {
          if (pts.length > 1) {
            const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
            const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
            if (x1 - x0 <= 2 || y1 - y0 <= 2) add(x0, y0, x1, y1);
            else if (isStroke) for (let k = 1; k < pts.length; k++) add(pts[k - 1]![0], pts[k - 1]![1], pts[k]![0], pts[k]![1]);
          }
          pts = [];
        };
        for (let k = 0; k < path.length;) {
          const op = path[k]!, p = (j: number): [number, number] => { const x = path[k + j]!, y = path[k + j + 1]!; return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; };
          if (op === 0) { end(); pts.push(p(1)); k += 3; }
          else if (op === 1) { pts.push(p(1)); k += 3; }
          else if (op === 2) { pts.push(p(5)); k += 7; }
          else if (op === 3) { pts.push(p(3)); k += 5; }
          else if (op === 4) { if (pts[0]) pts.push(pts[0]); k += 1; } else break;
        }
        end();
      }
    }
  });
  return { h, v, images };
}

const cluster = (v: number[], tol: number): number[] => {
  const out: number[][] = [];
  for (const x of [...v].sort((a, b) => a - b)) { const g = out[out.length - 1]; if (g && x - g[g.length - 1]! <= tol) g.push(x); else out.push([x]); }
  return out.map((g) => g.reduce((a, b) => a + b, 0) / g.length);
};

/** Groups touching rules; every group with at least two columns or rows of cells is a table. */
function grids(h: Seg[], v: Seg[]): Grid[] {
  const all = [...h.map((s) => ({ s, hor: true })), ...v.map((s) => ({ s, hor: false }))];
  if (h.length < 2 || v.length < 2 || all.length > 6000) return [];
  const T = 3, parent = all.map((_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]!; } return i; };
  all.forEach((p, i) => { for (let j = i + 1; j < all.length; j++) {
    const q = all[j]!;
    const touch = p.hor === q.hor
      ? Math.abs(p.s.at - q.s.at) <= T && p.s.a <= q.s.b + T && q.s.a <= p.s.b + T
      : p.s.at >= q.s.a - T && p.s.at <= q.s.b + T && q.s.at >= p.s.a - T && q.s.at <= p.s.b + T;
    if (touch) parent[find(i)] = find(j);
  } });
  const groups = new Map<number, typeof all>();
  all.forEach((p, i) => { const r = find(i); groups.set(r, [...(groups.get(r) ?? []), p]); });
  const out: Grid[] = [];
  for (const g of groups.values()) {
    const hs = g.filter((x) => x.hor).map((x) => x.s), vs = g.filter((x) => !x.hor).map((x) => x.s);
    const xs = cluster(vs.map((s) => s.at), T), ys = cluster(hs.map((s) => s.at), T).reverse();
    // a single framed box is a call-out, not a table
    if (xs.length >= 2 && ys.length >= 2 && (xs.length - 1) * (ys.length - 1) >= 2) out.push({ xs, ys, hs, vs });
  }
  return out;
}

const glue = (spans: Span[]): string => {
  let s = '', end = NaN;
  for (const p of spans) {
    const gap = p.x - end;
    s = s && gap > p.size * 0.25 && !/\s$/.test(s) && !/^\s/.test(p.str) ? `${s} ${p.str}` : s + p.str;
    end = p.x + p.w;
  }
  return tidyCjk(s);
};
/** Producers put blanks between Chinese and Latin runs, and sometimes between every Chinese character. */
const tidyCjk = (s: string): string => tidy(s).replace(/(?<=[\p{Script=Han}，。；：、（）]) (?=[\p{Script=Han}，。；：、（）])/gu, '');

function toLines(spans: Span[]): Line[] {
  const rows: Span[][] = [];
  for (const s of [...spans].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const row = rows.findLast((r) => Math.abs(r[0]!.y - s.y) <= Math.max(1.5, Math.min(r[0]!.size, s.size) * 0.45));
    if (row) row.push(s); else rows.push([s]);
  }
  return rows.map((r) => {
    r.sort((a, b) => a.x - b.x);
    const weight = new Map<number, number>();
    let bold = 0, n = 0;
    for (const s of r) { const k = Math.round(s.size * 2) / 2, l = s.str.trim().length; weight.set(k, (weight.get(k) ?? 0) + l); n += l; if (s.bold) bold += l; }
    return { spans: r, text: glue(r), x0: r[0]!.x, x1: Math.max(...r.map((s) => s.x + s.w)), y: r[0]!.y, size: [...weight].sort((a, b) => b[1] - a[1])[0]?.[0] ?? r[0]!.size, bold: bold > n * 0.8 };
  }).filter((l) => l.text);
}

function gridRows(g: Grid, spans: Span[]): string[][] {
  const R = g.ys.length - 1, C = g.xs.length - 1, T = 3;
  const id = (r: number, c: number) => r * C + c;
  const root = Array.from({ length: R * C }, (_, i) => i);
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i]!)));
  const covers = (segs: Seg[], at: number, mid: number) => segs.some((s) => Math.abs(s.at - at) <= T && s.a - T <= mid && s.b + T >= mid);
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
    const my = (g.ys[r]! + g.ys[r + 1]!) / 2, mx = (g.xs[c]! + g.xs[c + 1]!) / 2;
    // no rule between two neighbours: one merged cell
    if (c + 1 < C && !covers(g.vs, g.xs[c + 1]!, my)) root[find(id(r, c + 1))] = find(id(r, c));
    if (r + 1 < R && !covers(g.hs, g.ys[r + 1]!, mx)) root[find(id(r + 1, c))] = find(id(r, c));
  }
  const parts = new Map<number, Span[]>();
  for (const s of spans) {
    const cx = s.x + Math.min(s.w / 2, s.size), cy = s.y + s.size * 0.35;
    const c = g.xs.findLastIndex((x) => x <= cx + 1), r = g.ys.findLastIndex((y) => y >= cy);
    const k = find(id(Math.min(Math.max(r, 0), R - 1), Math.min(Math.max(c, 0), C - 1)));
    parts.set(k, [...(parts.get(k) ?? []), s]);
  }
  const txt = new Map([...parts].map(([k, s]) => {
    const lines = toLines(s), c = k % C;
    // an address or point code broken up by a narrow cell: every line runs to the edge and there is no blank anywhere
    const code = lines.length > 1 && lines.every((l, i) => !/[\s\p{Script=Han}]/u.test(l.text) && (i === lines.length - 1 || l.x1 - l.x0 > g.xs[c + 1]! - g.xs[c]! - l.size * 2.2)) && /[A-Za-z0-9][./_=:][A-Za-z0-9]/.test(lines.map((l) => l.text).join(''));
    return [k, code ? lines.map((l) => l.text).join('') : tidyCjk(lines.reduce((a, l) => joinText(a, l.text), ''))];
  }));
  return Array.from({ length: R }, (_, r) => Array.from({ length: C }, (_, c) => txt.get(find(id(r, c))) ?? ''));
}

/** Two text columns are read one after the other; full-width lines in between separate the bands. */
function columnOrder(lines: Line[]): { lines: Line[]; right: (l: Line) => number } {
  const x0 = Math.min(...lines.map((l) => l.x0)), x1 = Math.max(...lines.map((l) => l.x1)), W = x1 - x0;
  const plain = { lines, right: () => x1 };
  if (lines.length < 16) return plain;
  for (let f = 0.4; f <= 0.6; f += 0.02) {
    const g = x0 + W * f;
    const cross = lines.filter((l) => l.spans.some((s) => s.x < g - 2 && s.x + s.w > g + 2));
    if (cross.length > lines.length * 0.2) continue;
    const L = lines.filter((l) => l.x0 < g && !cross.includes(l)), rights = lines.filter((l) => l.x1 > g && !cross.includes(l));
    const fill = (ls: Line[], a: number, b: number) => ls.reduce((n, l) => n + l.spans.filter((s) => s.x >= a - 2 && s.x < b).reduce((k, s) => k + s.w, 0), 0) / Math.max(1, ls.length) / (b - a);
    if (L.length < 8 || rights.length < 8 || fill(L, x0, g) < 0.6 || fill(rights, g, x1) < 0.6) continue;
    const out: Line[] = [], side = new Map<Line, number>();
    let band: Line[] = [];
    const flush = () => {
      for (const right of [false, true]) for (const l of toLines(band.flatMap((b) => b.spans.filter((s) => s.x >= g - 2 === right)))) { side.set(l, right ? x1 : g); out.push(l); }
      band = [];
    };
    for (const l of lines) if (cross.includes(l)) { flush(); side.set(l, x1); out.push(l); } else band.push(l);
    flush();
    return { lines: out, right: (l) => side.get(l) ?? x1 };
  }
  return plain;
}

const cellsOf = (l: Line): { x: number; text: string }[] => {
  const out: Span[][] = [];
  let end = -Infinity;
  for (const s of l.spans) { if (!s.str.trim()) continue; if (s.x - end > Math.max(s.size * 1.6, 12)) out.push([s]); else out[out.length - 1]!.push(s); end = Math.max(end, s.x + s.w); }
  return out.map((c) => ({ x: c[0]!.x, text: glue(c) }));
};
/** Tables without rules: at least three consecutive lines whose pieces start at the same positions. */
function alignedTable(lines: Line[], from: number): { rows: string[][]; next: number } | null {
  let to = from;
  while (to < lines.length && (cellsOf(lines[to]!).length >= 2 || (to > from && to + 1 < lines.length && cellsOf(lines[to + 1]!).length >= 2 && cellsOf(lines[to - 1]!).length >= 2 && lines[to]!.x0 > lines[from]!.x0 + lines[from]!.size))) to++;
  if (to - from < 3) return null;
  const cs = lines.slice(from, to).map(cellsOf);
  const size = lines[from]!.size;
  const starts = cluster(cs.flat().map((c) => c.x), size * 0.8);
  const support = starts.filter((x) => cs.filter((r) => r.some((c) => Math.abs(c.x - x) <= size)).length >= Math.max(2, cs.length * 0.5));
  if (support.length < 2 || support.length > 14) return null;
  const rows: string[][] = [];
  for (const r of cs) {
    const row = support.map(() => '');
    for (const c of r) { const i = Math.max(0, support.findLastIndex((x) => x <= c.x + size)); row[i] = joinText(row[i]!, c.text); }
    // a line without its first column continues the row above
    if (!row[0] && rows.length) rows[rows.length - 1] = rows[rows.length - 1]!.map((a, i) => joinText(a, row[i]!)); else rows.push(row);
  }
  return rows.length >= 2 ? { rows, next: to } : null;
}

const MARK = /^\s*([•●■◆▪○◇►➤\-–—*]\s*\S|[（(]\s*[\d一二三四五六七八九十]{1,3}\s*[）)]|\d{1,2}\s*[、.．)）](?!\d)|[①-⑳]|[a-zA-Z][).]\s|□|第[一二三四五六七八九十\d]+[条章节步])/;
const PAGE_NO = /^[-–—\s]*(第?\s*\d{1,4}\s*页?(\s*[/／,，]?\s*共?\s*\d{1,4}\s*页?)?|page\s*\d+(\s*(of|\/)\s*\d+)?|[ivxlc]{1,6})[-–—\s]*$/i;
const garbled = (s: string): boolean => (s.match(/[\ue000-\uf8ff\ufffd\u0000-\u0008]/g)?.length ?? 0) > s.length * 0.3;

export async function parsePdf(buf: Uint8Array, ocr?: Ocr | null, signal?: AbortSignal): Promise<ParsedDoc> {
  const pdfjs = await load();
  const dir = pdfjsDir()?.replace(/\\/g, '/');
  const task = pdfjs.getDocument({
    data: new Uint8Array(buf), verbosity: 0, isEvalSupported: false, fontExtraProperties: true,
    ...(dir ? { cMapUrl: `${dir}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${dir}/standard_fonts/` } : {}),
  } as Parameters<Pdfjs['getDocument']>[0]);
  let pdf: Awaited<typeof task.promise>;
  try { pdf = await task.promise; } catch (e) {
    const n = (e as Error).name;
    throw new ParseError(n === 'PasswordException' ? '打不开：PDF 有打开密码，请去掉密码后再添加' : '打不开：文件不完整或不是 PDF');
  }
  const doc: ParsedDoc = { kind: 'pdf', blocks: [], warnings: [] };
  try {
    const OPS = pdfjs.OPS as unknown as Record<string, number>;
    const outline = new Map<string, number>();
    const walk = (items: { title: string; items?: unknown }[] | null | undefined, d: number) => { for (const it of items ?? []) { const k = squash(it.title); if (k && !outline.has(k)) outline.set(k, d); if (d < 5) walk(it.items as never, d + 1); } };
    walk(await pdf.getOutline().catch(() => null), 1);

    const pages: Page[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      signal?.throwIfAborted();
      const page = await pdf.getPage(n);
      const view = page.view as [number, number, number, number];
      const [tc, ops] = await Promise.all([page.getTextContent(), page.getOperatorList()]);
      const fonts = new Map<string, boolean>();
      const isBold = (f: string): boolean => {
        let b = fonts.get(f);
        if (b === undefined) {
          b = false;
          try { const o = page.commonObjs.get(f) as { name?: string; bold?: boolean; black?: boolean }; b = !!(o.bold || o.black || /bold|heavy|black|simhei|黑体/i.test(o.name ?? '')); } catch { /* font not resolved */ }
          fonts.set(f, b);
        }
        return b;
      };
      const spans: Span[] = [];
      for (const it of tc.items) {
        if (!('str' in it) || !it.str) continue;
        const t = it.transform as M;
        // slanted text is a watermark
        if (Math.abs(t[1]) > 0.1 * Math.abs(t[0]) && Math.abs(t[0]) > 0.1 * Math.abs(t[1])) continue;
        if (Math.abs(t[0]) < 1e-3 && Math.abs(t[1]) > 0) continue;
        const size = Math.hypot(t[2], t[3]) || it.height;
        if (!it.str.trim() && !spans.length) continue;
        spans.push({ str: it.str, x: t[4] - view[0], y: t[5] - view[1], w: it.width, size, bold: isBold(it.fontName) });
      }
      const r = rules(ops as never, OPS);
      const shift = (s: Seg, d: number, e: number): Seg => ({ a: s.a - d, b: s.b - d, at: s.at - e });
      const g = grids(r.h.map((s) => shift(s, view[0], view[1])), r.v.map((s) => shift(s, view[1], view[0])));
      pages.push({ n, width: view[2] - view[0], height: view[3] - view[1], spans, lines: toLines(spans.filter((s) => s.str.trim())), grids: g, images: r.images });
      page.cleanup();
    }

    // ── running headers, footers and page numbers
    const count = new Map<string, number>();
    const key = (l: Line) => squash(l.text).replace(/\d+/g, '#');
    const margin = (p: Page) => p.lines.filter((l, i) => (i < 3 && l.y > p.height * 0.86) || (i >= p.lines.length - 3 && l.y < p.height * 0.12));
    for (const p of pages) for (const k of new Set(margin(p).map(key))) count.set(k, (count.get(k) ?? 0) + 1);
    const repeated = Math.max(2, Math.min(3, Math.ceil(pages.length / 2)));
    for (const p of pages) {
      const drop = new Set(margin(p).filter((l) => PAGE_NO.test(l.text) || (pages.length > 1 && (count.get(key(l)) ?? 0) >= repeated)));
      if (!drop.size) continue;
      const gone = new Set([...drop].flatMap((l) => l.spans));
      p.lines = p.lines.filter((l) => !drop.has(l));
      p.spans = p.spans.filter((s) => !gone.has(s));
    }

    // ── body size: the size most characters are set in
    const weight = new Map<number, number>();
    for (const p of pages) for (const l of p.lines) weight.set(l.size, (weight.get(l.size) ?? 0) + l.text.length);
    const body = [...weight].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10;
    const isHeading = (l: Line): boolean => {
      if (units(l.text) > 60 || !/[\p{L}\p{N}]/u.test(l.text)) return false;
      if (outline.has(squash(l.text))) return true;
      if (/[。；，,;]$/.test(l.text) || /[.…·]{4,}\s*\d*$/.test(l.text)) return false;
      return l.size >= body * 1.15 || ((l.bold || l.size >= body * 1.05) && numberedLevel(l.text) > 0) || (l.bold && l.size >= body && units(l.text) <= 24 && !/[：:]$/.test(l.text));
    };
    const tiers = [...new Set(pages.flatMap((p) => p.lines.filter((l) => l.size >= body * 1.05 && isHeading(l)).map((l) => l.size)))].sort((a, b) => b - a);
    const level = (l: Line): number => {
      const o = outline.get(squash(l.text));
      if (o) return o;
      const t = tiers.findIndex((s) => l.size >= s * 0.97);
      return Math.min(6, t >= 0 ? t + 1 : tiers.length + Math.max(1, numberedLevel(l.text)));
    };

    // ── pages → blocks
    const scans: number[] = [];
    let open: { text: string; line: Line; right: number; locator: string } | null = null;
    const close = () => { if (open) { const t = open.text.trim(); if (t) doc.blocks.push({ type: MARK.test(t) ? 'list' : 'para', ...(MARK.test(t) ? { items: [t] } : { text: t }), locator: open.locator } as Block); } open = null; };
    let lastTable: { block: TableBlock; xs: number[]; raw: string[]; bottom: boolean } | null = null;

    for (const p of pages) {
      const locator = `第 ${p.n} 页`;
      const raw = p.lines.map((l) => l.text).join('');
      if (raw.length < 12 || garbled(raw)) {
        if (!p.images && raw.length < 12 && !raw) continue; // blank page
        if (p.images || garbled(raw)) {
          signal?.throwIfAborted();
          close();
          if (!ocr) { scans.push(p.n); if (!raw || garbled(raw)) continue; }
          else {
            const img = await render(pdf, p.n).catch((e: Error) => e);
            const r = img instanceof Error ? { blocks: [] as Block[], error: img.message } : await ocrBlocks(ocr, img, 'image/jpeg', signal);
            if (r.error) doc.warnings.push(`${locator}是扫描件，文字识别失败：${r.error}`);
            else if (!r.blocks.length && !raw) doc.warnings.push(`${locator}是扫描件，没有识别到文字`);
            doc.blocks.push(...r.blocks.map((b) => ({ ...b, locator })));
            if (r.blocks.length) continue;
          }
        }
      }
      type Item = { top: number; line?: Line; grid?: Grid; rows?: string[][] };
      const inGrid = new Set<Span>();
      const items: Item[] = [];
      for (const g of p.grids) {
        const inside = p.spans.filter((s) => { const cx = s.x + Math.min(s.w / 2, s.size), cy = s.y + s.size * 0.35; return s.str.trim() && !inGrid.has(s) && cx > g.xs[0]! - 2 && cx < g.xs[g.xs.length - 1]! + 2 && cy < g.ys[0]! + 2 && cy > g.ys[g.ys.length - 1]! - 2; });
        if (inside.length < 2) continue;
        const rows = gridRows(g, inside);
        const filled = rows.flat().filter(Boolean).length;
        // decoration around ordinary text: nearly everything in one cell
        if (filled < 2) continue;
        inside.forEach((s) => inGrid.add(s));
        items.push({ top: g.ys[0]!, grid: g, rows });
      }
      const rest = toLines(p.spans.filter((s) => s.str.trim() && !inGrid.has(s)));
      const col = rest.length ? columnOrder(rest) : { lines: rest, right: () => p.width };
      if (col.lines === rest) items.push(...rest.map((line) => ({ top: line.y, line })));
      const seq: Item[] = col.lines === rest ? items.sort((a, b) => b.top - a.top) : [...items.sort((a, b) => b.top - a.top), ...col.lines.map((line) => ({ top: line.y, line }))];
      const left = Math.min(...rest.map((l) => l.x0));
      let first = true;

      for (let i = 0; i < seq.length; i++) {
        const it = seq[i]!;
        let rows = it.rows, xs = it.grid?.xs;
        if (it.line && !isHeading(it.line)) {
          const run: Line[] = [];
          for (let k = i; k < seq.length && seq[k]!.line && !isHeading(seq[k]!.line!); k++) run.push(seq[k]!.line!);
          const t = alignedTable(run, 0);
          if (t) { rows = t.rows; xs = []; i += t.next - 1; }
        }
        if (rows) {
          close();
          // a table that runs over the page break: same columns, first thing on the next page
          if (first && lastTable?.bottom && xs && xs.length > 0 && xs.length === lastTable.xs.length && xs.every((x, k) => Math.abs(x - lastTable!.xs[k]!) < 8)) {
            if (rows[0]!.join('|') === lastTable.raw.join('|')) rows = rows.slice(1);
            const b = lastTable.block;
            for (const r of rows) {
              const prev = b.rows[b.rows.length - 1];
              // the row itself was cut by the page break: its first cell is empty, or goes on in the middle of a word
              const cut = r === rows[0] && prev?.[0] && r.some(Boolean) && (!r[0] || (/^[./_\-a-z]/.test(r[0]) && r.filter(Boolean).length <= r.length / 2));
              if (cut) b.rows[b.rows.length - 1] = prev.map((v, k) => (/^[./_]/.test(r[k] ?? '') ? v + r[k] : joinText(v, r[k] ?? ''))); else if (r.some(Boolean)) b.rows.push(r);
            }
          } else {
            const t = makeTable(rows);
            if (t) { doc.blocks.push({ ...t, locator }); lastTable = { block: doc.blocks[doc.blocks.length - 1] as TableBlock, xs: xs ?? [], raw: rows[0]!, bottom: false }; }
          }
          first = false;
          if (lastTable) lastTable.bottom = i === seq.length - 1;
          continue;
        }
        const l = it.line!;
        first = false;
        if (lastTable) lastTable.bottom = false;
        if (/[.…·]{5,}\s*\d+$/.test(l.text)) continue; // table of contents
        if (isHeading(l)) {
          close();
          const prev = doc.blocks[doc.blocks.length - 1], pl = seq[i - 1]?.line;
          const lv = level(l);
          // a heading that wraps onto a second line
          if (prev?.type === 'heading' && prev.level === lv && pl && isHeading(pl) && !outline.has(squash(l.text)) && !numberedLevel(l.text) && Math.abs(pl.size - l.size) < 0.6 && pl.y - l.y < l.size * 2) prev.text = joinText(prev.text, l.text);
          else doc.blocks.push({ type: 'heading', level: lv, text: l.text, locator });
          continue;
        }
        const right = col.right(l);
        const o = open as { text: string; line: Line; right: number; locator: string } | null;
        const indent = l.x0 > left + l.size * 1.2;
        // the line above is full when the first word of this one did not fit any more (long addresses leave a wide gap)
        const word = /^[!-~]+/.exec(l.text)?.[0].length ?? 0;
        const full = !!o && (o.line.x1 > o.right - l.size * 2.5 || (word > 4 && !/[。！？；：]$/.test(o.text) && o.line.x1 + word * l.size * 0.5 > o.right));
        const joins = o && !MARK.test(l.text) && Math.abs(o.line.size - l.size) < l.size * 0.12 && full && !(indent && l.x0 > o.line.x0 + l.size) && (o.locator !== locator || o.line.y - l.y < l.size * 3 || o.line.y < l.y);
        // list items wrap with a hanging indent
        const hang = o && MARK.test(o.text) && !MARK.test(l.text) && Math.abs(o.line.size - l.size) < l.size * 0.12 && full;
        if (o && (joins || hang)) { o.text = joinText(o.text, l.text); o.line = l; o.right = right; } else { close(); open = { text: l.text, line: l, right, locator }; }
      }
    }
    close();
    // neighbouring one-item lists belong together
    doc.blocks = doc.blocks.reduce<Block[]>((a, b) => { const p = a[a.length - 1]; if (b.type === 'list' && p?.type === 'list' && p.locator === b.locator) p.items.push(...b.items); else a.push(b); return a; }, []);
    if (scans.length) doc.warnings.push(`第 ${scans.join('、')} 页是扫描件，没有识别到文字（需要配置能看图的大模型）`);
    const info = (await pdf.getMetadata().catch(() => null))?.info as { Title?: string } | undefined;
    const t = tidy(info?.Title ?? '');
    if (t && !/^(microsoft|untitled|无标题|文档\s*\d*$)|\.(docx?|pptx?|xlsx?|indd|cdr)$/i.test(t) && !garbled(t)) doc.title = t;
    doc.blocks = inferHeadings(doc.blocks);
    return doc;
  } finally { await task.destroy().catch(() => {}); }
}

/** Page picture for OCR. pdf.js draws through @napi-rs/canvas, an optional package. */
async function render(pdf: { getPage(n: number): Promise<unknown>; canvasFactory: unknown }, n: number): Promise<Uint8Array> {
  const page = (await pdf.getPage(n)) as { getViewport(o: { scale: number }): { width: number; height: number }; render(o: unknown): { promise: Promise<void> }; cleanup(): void };
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(3, 1700 / Math.max(base.width, 1)) });
  const f = pdf.canvasFactory as { create(w: number, h: number): { canvas: { toBuffer?(mime: string, q?: number): Buffer }; context: unknown } } | undefined;
  let c;
  try { c = f?.create(Math.ceil(viewport.width), Math.ceil(viewport.height)); } catch { /* reported below */ }
  if (!c?.canvas.toBuffer) throw new Error('缺少把页面转成图片的组件（@napi-rs/canvas）');
  await page.render({ canvas: c.canvas, canvasContext: c.context, viewport }).promise;
  const out = c.canvas.toBuffer('image/jpeg', 85);
  page.cleanup();
  return out;
}
