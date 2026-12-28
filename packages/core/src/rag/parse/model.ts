// What every parser produces: a flat list of blocks in reading order. Chunking works on blocks only, so a heading in Word, a
// large line in a PDF and a slide title all behave the same.
import { units } from '../text.ts';

export type Block = { /** page, sheet or slide, shown to people: "第 3 页" */ locator?: string } & (
  | { type: 'heading'; level: number; text: string }
  | { type: 'para'; text: string }
  | { type: 'list'; items: string[] }
  | { type: 'table'; header: string[]; rows: string[][]; caption?: string }
  | { type: 'code'; text: string }
);
export type HeadingBlock = Extract<Block, { type: 'heading' }>;
export type TableBlock = Extract<Block, { type: 'table' }>;

export interface ParsedDoc {
  /** title found inside the document, if any */
  title?: string;
  /** docx | pdf | pptx | xlsx | csv | md | txt | html | image | web | text */
  kind: string;
  blocks: Block[];
  warnings: string[];
}

/** Error with a message for the user (Chinese, says what to do). */
export class ParseError extends Error {
  constructor(message: string) { super(message); this.name = 'ParseError'; }
}

export const blockText = (b: Block): string =>
  b.type === 'list' ? b.items.join('\n') : b.type === 'table' ? [b.caption ?? '', ...b.rows.map((r) => rowText(b.header, r))].filter(Boolean).join('\n') : b.text;

/** One table row as "列名：值；列名：值": every row then makes sense on its own, for search and for reading aloud. */
export function rowText(header: string[], row: string[]): string {
  const parts: string[] = [];
  row.forEach((v, i) => {
    const val = v.trim(), h = (header[i] ?? '').trim();
    if (!val) return;
    // a merged cell repeats its value in every column it covers
    if (i && val === row[i - 1]?.trim() && (h === (header[i - 1] ?? '').trim() || !h)) return;
    parts.push(h && h !== val ? `${h}：${val}` : val);
  });
  return parts.join('；');
}

/** Does the first row name the columns? Short, distinct, non-numeric texts do; a data row rarely looks like that. */
export function looksLikeHeader(row: string[]): boolean {
  const cells = row.map((c) => c.trim());
  const filled = cells.filter(Boolean);
  if (cells.length < 2 || filled.length < Math.max(2, Math.ceil(cells.length * 0.6))) return false;
  if (new Set(filled).size < filled.length) return false;
  // long texts, numbers and "名称：" style form labels are content
  return !filled.some((c) => units(c) > 24 || /^[-+]?[\d.,%]+$/.test(c) || /[。；:：]$/.test(c));
}

/** Builds a table block: decides about the header when none is marked, drops empty rows. */
export function makeTable(rows: string[][], header?: string[], caption?: string): TableBlock | null {
  const width = Math.max(0, header?.length ?? 0, ...rows.map((r) => r.length));
  const pad = (r: string[]) => Array.from({ length: width }, (_, i) => (r[i] ?? '').trim());
  let body = rows.map(pad).filter((r) => r.some(Boolean));
  let head = header ? pad(header) : undefined;
  if (!head && body.length > 1 && looksLikeHeader(body[0]!)) { head = body[0]; body = body.slice(1); }
  if (!body.length) {
    // a blank form still tells which fields it asks for
    if (!head?.some(Boolean)) return null;
    return { type: 'table', header: [], rows: [head.filter(Boolean)], ...(caption ? { caption } : {}) };
  }
  // columns that nobody filled in (forms, checklists) are named once instead of being lost
  const blank = head ? head.filter((h, i) => h && !body.some((r) => r[i])) : [];
  const cap = [caption, blank.length ? `待填写的列：${blank.join('、')}` : ''].filter(Boolean).join('\n');
  return { type: 'table', header: head ?? [], rows: body, ...(cap ? { caption: cap } : {}) };
}

const NUMBERED: [RegExp, number][] = [
  [/^第[一二三四五六七八九十百\d]+[章篇部]/, 1], [/^第[一二三四五六七八九十百\d]+节/, 2],
  [/^附录\s*[A-Z\d一二三四五六七八九十]/, 1],
  [/^[一二三四五六七八九十]{1,3}、/, 1], [/^[（(][一二三四五六七八九十]{1,3}[）)]/, 2],
  [/^\d{1,2}\.\d{1,2}\.\d{1,2}(\.\d{1,2})?[\s、.]?\s*[^\d.%]/, 3], [/^\d{1,2}\.\d{1,2}[\s、.]?\s*[^\d.%]/, 2], [/^\d{1,2}[、.．]\s*[^\d.%]/, 1],
];
/** Level from a heading number such as "三、" or "2.1", 0 when there is none. */
export function numberedLevel(s: string): number {
  if (units(s) > 40 || /[。；，,:：;]$/.test(s)) return 0;
  return NUMBERED.find(([re]) => re.test(s))?.[1] ?? 0;
}

/** Documents written without heading styles: numbered short lines become headings. */
export function inferHeadings(blocks: Block[]): Block[] {
  if (blocks.some((b) => b.type === 'heading')) return blocks;
  const level = blocks.map((b) => (b.type === 'para' && !b.text.includes('\n') ? numberedLevel(b.text) : 0));
  // "1、2、3、" directly after one another is a list, not a sequence of headings
  const ok = level.map((l, i) => l > 0 && level[i - 1] !== l && level[i + 1] !== l);
  if (ok.filter(Boolean).length < 2) return blocks;
  return blocks.map((b, i) => (ok[i] && b.type === 'para' ? { type: 'heading', level: level[i]!, text: b.text, ...(b.locator ? { locator: b.locator } : {}) } : b));
}

/** The only top-level heading, right at the start, is the document title and not a section of its own. */
export function titleFromHeading(doc: ParsedDoc): void {
  const first = doc.blocks.findIndex((b) => b.type === 'heading');
  if (doc.title || first < 0 || first > 2) return;
  const b = doc.blocks[first] as HeadingBlock;
  const top = doc.blocks.filter((x): x is HeadingBlock => x.type === 'heading' && x.level <= b.level);
  if (top.length === 1 && doc.blocks.length > 1) { doc.title = b.text; doc.blocks.splice(first, 1); }
}
