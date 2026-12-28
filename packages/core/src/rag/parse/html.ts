// HTML → blocks, used for .html files, web pages and Word documents (mammoth turns .docx into HTML first).
import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { tidy } from '../text.ts';
import { makeTable, type Block, type ParsedDoc } from './model.ts';

/** The few DOM members used here; core has no DOM typings. */
interface El {
  nodeType: number; nodeName: string; textContent: string | null; childNodes: Iterable<El>; children: Iterable<El>;
  getAttribute(n: string): string | null; hasAttribute(n: string): boolean; querySelector(s: string): El | null; querySelectorAll(s: string): Iterable<El>;
  remove(): void; cloneNode(deep: boolean): El;
}
interface Doc extends El { title: string; body: El; documentElement: El }

const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'IFRAME', 'NAV', 'FORM', 'BUTTON', 'SELECT', 'INPUT', 'TEXTAREA', 'CANVAS', 'VIDEO', 'AUDIO', 'OBJECT', 'HEAD', 'LINK', 'META']);
const BLOCKS = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER', 'FOOTER', 'ASIDE', 'UL', 'OL', 'TABLE', 'PRE', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'DL', 'DETAILS', 'SUMMARY', 'FIGURE', 'FIGCAPTION', 'HR', 'ADDRESS', 'BODY', 'FIELDSET']);

// text a visitor cannot see is not content, and is a favourite place for instructions aimed at language models
const hidden = (e: El): boolean =>
  e.hasAttribute('hidden') || e.getAttribute('aria-hidden') === 'true' || /display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(px|pt|em)?\s*(;|$)|opacity\s*:\s*0\s*(;|$)/i.test(e.getAttribute('style') ?? '');

function text(n: El): string {
  if (n.nodeType === 3) return (n.textContent ?? '').replace(/\s+/g, ' ');
  if (n.nodeType !== 1) return '';
  const name = n.nodeName.toUpperCase();
  if (SKIP.has(name) || hidden(n)) return '';
  if (name === 'BR') return '\n';
  if (name === 'IMG') return /\p{Script=Han}{4}/u.test(n.getAttribute('alt') ?? '') ? n.getAttribute('alt')! : '';
  let s = '';
  for (const c of n.childNodes) s += text(c);
  return BLOCKS.has(name) || name === 'LI' || name === 'TR' ? `\n${s}\n` : s;
}

function table(e: El): Block | null {
  const grid: string[][] = [];
  const spans: Map<number, { left: number; value: string }> = new Map();
  let header: string[] | undefined;
  let r = 0;
  for (const tr of e.querySelectorAll('tr')) {
    const row: string[] = [];
    let col = 0;
    const take = () => { for (let s = spans.get(col); s && s.left > 0; s = spans.get(col)) { row[col++] = s.value; s.left--; } };
    let heads = 0, n = 0;
    for (const td of tr.children) {
      const name = td.nodeName.toUpperCase();
      if (name !== 'TD' && name !== 'TH') continue;
      take();
      n++; if (name === 'TH') heads++;
      const v = tidy(text(td));
      const cs = Math.min(50, Math.max(1, Number(td.getAttribute('colspan')) || 1)), rs = Math.min(2000, Math.max(1, Number(td.getAttribute('rowspan')) || 1));
      for (let k = 0; k < cs; k++) { if (rs > 1) spans.set(col, { left: rs - 1, value: v }); row[col++] = v; }
    }
    take();
    if (r === 0 && n > 1 && heads === n) header = row; else grid.push(row);
    r++;
  }
  // one-cell tables are boxes drawn around text
  if (!header && grid.every((x) => x.length <= 1)) { const t = grid.map((x) => x[0] ?? '').filter(Boolean).join('\n'); return t ? { type: 'para', text: t } : null; }
  return makeTable(grid, header, tidy(e.querySelector('caption')?.textContent ?? '') || undefined);
}

function list(e: El, depth: number, items: string[]): void {
  let n = 0;
  const ordered = e.nodeName.toUpperCase() === 'OL';
  for (const li of e.children) {
    const name = li.nodeName.toUpperCase();
    if (name === 'UL' || name === 'OL') { list(li, depth + 1, items); continue; }
    if (name !== 'LI' || hidden(li)) continue;
    n++;
    let own = '';
    const nested: El[] = [];
    for (const c of li.childNodes) if (/^(UL|OL)$/i.test(c.nodeName)) nested.push(c); else own += text(c);
    const t = tidy(own);
    if (t) items.push(`${depth ? '· ' : ''}${ordered ? `${n}. ` : ''}${t}`);
    for (const c of nested) list(c, depth + 1, items);
  }
}

/** Walks a DOM subtree in reading order. */
export function domToBlocks(root: El): Block[] {
  const out: Block[] = [];
  let buf = '';
  const flush = () => { const t = tidy(buf); buf = ''; if (/[\p{L}\p{N}]/u.test(t)) out.push({ type: 'para', text: t }); };
  const walk = (n: El) => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) { buf += text(c); continue; }
      if (c.nodeType !== 1) continue;
      const name = c.nodeName.toUpperCase();
      if (SKIP.has(name) || hidden(c)) continue;
      if (/^H[1-6]$/.test(name)) { flush(); const t = tidy(text(c)).replace(/\n/g, ' '); if (t) out.push({ type: 'heading', level: Number(name[1]), text: t }); }
      else if (name === 'TABLE') { flush(); const t = table(c); if (t) out.push(t); }
      else if (name === 'UL' || name === 'OL') { flush(); const items: string[] = []; list(c, 0, items); if (items.length) out.push({ type: 'list', items }); }
      else if (name === 'PRE') { flush(); const t = (c.textContent ?? '').replace(/\s+$/, ''); if (t.trim()) out.push({ type: 'code', text: t }); }
      else if (BLOCKS.has(name) || name === 'DT' || name === 'DD') { flush(); walk(c); flush(); }
      else if ([...c.children].some((x) => BLOCKS.has(x.nodeName.toUpperCase()))) { flush(); walk(c); flush(); }
      else buf += text(c);
    }
  };
  walk(root);
  flush();
  return out;
}

export function parseHtmlFragment(html: string): Block[] {
  const { document } = parseHTML(`<!DOCTYPE html><html><body>${html}</body></html>`) as unknown as { document: Doc };
  return domToBlocks(document.body);
}

const size = (b: Block[]): number => b.reduce((n, x) => n + (x.type === 'table' ? x.rows.flat().join('').length : x.type === 'list' ? x.items.join('').length : x.text.length), 0);

export interface HtmlPage extends ParsedDoc { links: string[] }
/** Whole page: Readability picks the article; when it throws most of the page away (landing pages, docs), the full body is used. */
export function parseHtmlPage(html: string, kind: 'html' | 'web' = 'html'): HtmlPage {
  const src = /<html[\s>]/i.test(html) ? html : `<!DOCTYPE html><html><head></head><body>${html}</body></html>`;
  const { document } = parseHTML(src) as unknown as { document: Doc };
  const page: HtmlPage = { kind, blocks: [], warnings: [], links: [] };
  for (const a of document.querySelectorAll('a[href]')) page.links.push(a.getAttribute('href')!);
  const title = tidy(document.querySelector('title')?.textContent ?? '').replace(/\n/g, ' ');
  if (title) page.title = title;
  if (!document.body) return page;
  for (const e of [...document.querySelectorAll('nav, footer, script, style, noscript, template')]) e.remove();
  const full = domToBlocks(document.body);
  let article: Block[] = [];
  try {
    const r = new Readability(document.cloneNode(true) as never, { charThreshold: 200 }).parse();
    if (r?.content) article = parseHtmlFragment(r.content);
    if (!page.title && r?.title) page.title = r.title;
  } catch { /* unusual markup: the full body is good enough */ }
  page.blocks = size(article) >= size(full) * 0.6 ? article : full;
  // the page heading is dropped by Readability; keep it so that chunks know their topic
  const h1 = full.find((b) => b.type === 'heading' && b.level === 1);
  if (h1 && !page.blocks.some((b) => b.type === 'heading' && b.level === 1)) page.blocks.unshift(h1);
  return page;
}
