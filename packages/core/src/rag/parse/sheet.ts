// Excel and CSV. Every row becomes "列名：值；…", so a hit on one row is readable without the rest of the sheet.
import ExcelJS from 'exceljs';
import { tidy } from '../text.ts';
import { decodeText } from './encoding.ts';
import { looksLikeHeader, makeTable, ParseError, type Block, type ParsedDoc } from './model.ts';

const MAX_ROWS = 20_000;

const pad2 = (n: number) => String(n).padStart(2, '0');
function dateText(d: Date): string {
  // Excel dates have no time zone; exceljs reads them as UTC
  const day = `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  const time = `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
  return d.getUTCFullYear() < 1901 ? time : time === '00:00' ? day : `${day} ${time}`;
}
function cellText(c: ExcelJS.Cell): string {
  let v: unknown = c.value;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    const o = v as { result?: unknown; richText?: { text: string }[]; text?: unknown; error?: string };
    if (o.richText) v = o.richText.map((r) => r.text).join('');
    else if ('result' in o) v = o.result;
    else if ('text' in o) v = typeof o.text === 'object' && o.text ? ((o.text as { richText?: { text: string }[] }).richText ?? []).map((r) => r.text).join('') : o.text;
    else return ''; // formula without a cached result, or an error value
  }
  if (v === null || v === undefined || (typeof v === 'object' && !(v instanceof Date))) return '';
  if (v instanceof Date) return dateText(v);
  if (typeof v === 'number') return /%/.test(c.numFmt ?? '') ? `${Number((v * 100).toFixed(4))}%` : String(Number(v.toPrecision(12)));
  if (typeof v === 'boolean') return v ? '是' : '否';
  return tidy(String(v));
}

/** Rows above the column names are titles and notes; the names may take two rows ("计划 / 数量"). */
export function sheetBlocks(name: string, rows: string[][], locator: string, mergedInRow?: (r: number) => boolean): Block[] {
  const out: Block[] = [{ type: 'heading', level: 1, text: name, locator }];
  const width = Math.max(0, ...rows.map((r) => r.length));
  const filled = (r: string[]) => new Set(r.filter(Boolean)).size;
  const typical = Math.max(...rows.slice(0, 200).map(filled), 0);
  let h = -1;
  for (let i = 0; i < Math.min(rows.length - 1, 15); i++) if (filled(rows[i]!) >= Math.max(2, Math.ceil(typical * 0.6)) && looksLikeHeader([...new Set(rows[i]!.filter(Boolean))])) { h = i; break; }
  const notes = (h < 0 ? [] : rows.slice(0, h)).map((r) => [...new Set(r.filter(Boolean))].join('；')).filter(Boolean);
  if (notes.length) out.push({ type: 'para', text: notes.join('\n'), locator });
  let header = h >= 0 ? Array.from({ length: width }, (_, i) => rows[h]![i] ?? '') : undefined;
  let start = h + 1;
  const sub = rows[start];
  if (header && sub && mergedInRow?.(h) && rows.length > start + 1 && filled(sub) >= filled(header) && !sub.some((c) => /^[-+]?[\d.,%]+$/.test(c))) {
    header = header.map((a, i) => (sub[i] && sub[i] !== a ? (a ? `${a} / ${sub[i]}` : sub[i]!) : a));
    start++;
  }
  const body = rows.slice(Math.max(0, start));
  const t = header ? makeTable(body, header) : makeTable(body, Array.from({ length: width }, () => ''));
  if (t) out.push({ ...t, locator });
  return out.length > 1 ? out : [];
}

interface Sheet { name: string; rows: string[][]; /** number of each row in the file, from 1 */ source: number[]; cut: boolean; merged: (i: number) => boolean }
/** The visible sheets as they are, for those who know what the columns mean. */
export async function xlsxRows(buf: Uint8Array, signal?: AbortSignal): Promise<{ sheets: Sheet[]; hidden: string[] }> {
  if (buf[0] === 0xd0 && buf[1] === 0xcf) throw new ParseError('打不开：文件有密码保护，或者是旧版 .xls 格式。请去掉密码，用 Excel 另存为 .xlsx 后再添加');
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf as never); } catch { throw new ParseError('打不开：文件不完整或不是 .xlsx 格式'); }
  const sheets: Sheet[] = [], hidden: string[] = [];
  for (const ws of wb.worksheets) {
    signal?.throwIfAborted();
    // hidden sheets hold cost tables and drop-down lists more often than anything the customer should hear
    if (ws.state !== 'visible') { hidden.push(ws.name); continue; }
    const rows: string[][] = [], source: number[] = [];
    ws.eachRow({ includeEmpty: false }, (row, n) => {
      if (row.hidden || rows.length > MAX_ROWS) return;
      const r: string[] = [];
      row.eachCell({ includeEmpty: true }, (c, col) => { if (col <= 200) r[col - 1] = cellText(c); });
      for (let i = 0; i < r.length; i++) r[i] ??= '';
      if (r.some(Boolean)) { rows.push(r); source.push(n); }
    });
    if (!rows.length) continue;
    const cut = rows.length > MAX_ROWS; if (cut) rows.length = source.length = MAX_ROWS;
    const merged = (i: number) => { const r = ws.getRow(source[i]!); let m = false; r.eachCell({ includeEmpty: false }, (c) => { if (c.isMerged && c.master !== c && (c.master as unknown as { row: number }).row === (c as unknown as { row: number }).row) m = true; }); return m; };
    sheets.push({ name: ws.name, rows, source, cut, merged });
  }
  return { sheets, hidden };
}
export async function parseXlsx(buf: Uint8Array, signal?: AbortSignal): Promise<ParsedDoc> {
  const { sheets, hidden } = await xlsxRows(buf, signal), doc: ParsedDoc = { kind: 'xlsx', blocks: [], warnings: hidden.map((n) => `工作表“${n}”是隐藏的，没有收录`) };
  for (const s of sheets) {
    if (s.cut) doc.warnings.push(`工作表“${s.name}”行数太多，只收录了前 ${MAX_ROWS} 行`);
    doc.blocks.push(...sheetBlocks(s.name, s.rows, `工作表“${s.name}”`, s.merged));
  }
  return doc;
}

export function csvRows(buf: Uint8Array): string[][] {
  const text = decodeText(buf);
  const first = text.slice(0, 4000).split(/\r?\n/).slice(0, 5).join('\n');
  const sep = [',', '\t', ';', '|'].map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = [];
  let row: string[] = [], cur = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else quoted = false; } else cur += c; }
    else if (c === '"' && !cur.trim()) { quoted = true; cur = ''; }
    else if (c === sep) { row.push(tidy(cur)); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(tidy(cur)); cur = ''; if (row.some(Boolean)) rows.push(row); row = []; }
    else cur += c;
  }
  row.push(tidy(cur));
  if (row.some(Boolean)) rows.push(row);
  return rows;
}
export function parseCsv(buf: Uint8Array, name: string): ParsedDoc {
  const rows = csvRows(buf);
  const doc: ParsedDoc = { kind: 'csv', blocks: [], warnings: [] };
  if (rows.length > MAX_ROWS) { rows.length = MAX_ROWS; doc.warnings.push(`行数太多，只收录了前 ${MAX_ROWS} 行`); }
  // the sheet name would only repeat the file name
  doc.blocks = sheetBlocks(name, rows, '').filter((b) => b.type !== 'heading').map(({ locator: _l, ...b }) => b as Block);
  return doc;
}
