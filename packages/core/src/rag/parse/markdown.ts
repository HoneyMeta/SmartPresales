// Markdown → blocks. Written for the documents people actually have: GitHub READMEs with HTML in them, exported wikis, notes.
import { tidy } from '../text.ts';
import { decodeEntities } from './encoding.ts';
import { makeTable, titleFromHeading, type Block, type ParsedDoc } from './model.ts';

// picture descriptions are kept when they say something ("设备实时监控与 OEE"), badge labels are not
const alt = (a: string): string => (/\p{Script=Han}{4}/u.test(a) ? a : '');

/** Inline markup → plain text. Code spans keep their content, links keep the address when it is a web address. */
export function inline(s: string): string {
  const code: string[] = [];
  const t = s
    .replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_m, _t, c: string) => `\u0000${code.push(c.trim()) - 1}\u0000`)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<img\b[^>]*?\balt\s*=\s*"([^"]*)"[^>]*>/gi, (_m, a: string) => alt(a))
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(https?:[^>\s]+)>/g, '$1')
    .replace(/<\/?[a-z][^<>]*>/gi, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, a: string) => alt(a))
    .replace(/\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^)]*["'])?\s*\)/g, (_m, a: string, u: string) => (/^https?:/i.test(u) && a.trim() && !a.includes(u) ? `${a}（${u}）` : a || u))
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(?<![\w*])\*(?=[^\s*])([^*]*?[^\s*])\*(?![\w*])/g, '$1')
    .replace(/(?<![\w_])_(?=[^\s_])([^_]*?[^\s_])_(?![\w_])/g, '$1')
    .replace(/~~([\s\S]*?)~~/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!|~>])/g, '$1');
  return tidy(decodeEntities(t).replace(/\u0000(\d+)\u0000/g, (_m, i: string) => code[Number(i)] ?? ''));
}

/** Splits a table row at pipes that are neither escaped nor inside a code span. */
function cells(line: string): string[] {
  const out: string[] = [];
  let cur = '', tick = false;
  const t = line.trim().replace(/^\|/, '').replace(/\|\s*$/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (c === '\\' && t[i + 1] === '|') { cur += '|'; i++; continue; }
    if (c === '`') tick = !tick;
    if (c === '|' && !tick) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out.map((c) => inline(c.trim()));
}

/** A row of links ("文档 · 下载 · 联系我们") or badges is navigation. */
function linkBar(raw: string): boolean {
  const links = raw.match(/!?\[[^\]]*\]\([^)]*\)|<a\b[\s\S]*?<\/a>/gi)?.length ?? 0;
  return links >= 3 && !/[\p{L}\p{N}]/u.test(raw.replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)|!?\[[^\]]*\]\([^)]*\)|<a\b[\s\S]*?<\/a>|<[^>]+>|&\w+;/gi, ''));
}
/** "**结论先行**" alone in a paragraph is how many authors write a small heading. */
const BOLD_LINE = /^(?:\*\*|__)([^*_]{2,60}?)(?:\*\*|__)\s*$/;
const LIST = /^(\s*)([-*+•]|\d{1,3}[.)])\s+(\S.*)$/;
const DELIM = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const FENCE = /^(\s*)(`{3,}|~{3,})/;
/** Soft line breaks: no space between Chinese characters, one between words. */
const soft = (a: string, b: string): string => (/[\p{Script=Han}，。；：、）]$/u.test(a) ? a + b : `${a} ${b}`);

export function parseMarkdown(src: string): ParsedDoc {
  const doc: ParsedDoc = { kind: 'md', blocks: [], warnings: [] };
  let text = src.replace(/\r\n?/g, '\n');
  const fm = /^---\n([\s\S]*?)\n---\s*(\n|$)/.exec(text);
  if (fm) {
    const t = /^title:\s*["']?(.+?)["']?\s*$/m.exec(fm[1]!);
    if (t) doc.title = t[1]!;
    text = text.slice(fm[0].length);
  }
  text = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '');
  const lines = text.split('\n');
  const push = (b: Block) => doc.blocks.push(b);
  let para: string[] = [];
  let level = 0;
  const flush = () => {
    const raw = para.join('\n').trim(), bold = BOLD_LINE.exec(raw);
    if (linkBar(raw)) { para = []; return; }
    if (bold && !/[。；，:：]$/.test(bold[1]!)) { para = []; push({ type: 'heading', level: Math.min(6, level + 1), text: inline(bold[1]!) }); return; }
    const hard = para.map((l) => (/<br\s*\/?>\s*$/i.test(l) || / {2,}$/.test(l) ? `${l.trim()}<br>` : l.trim())).reduce((a, b) => (a ? (a.endsWith('<br>') ? a + b : soft(a, b)) : b), '');
    para = [];
    const t = inline(hard);
    if (!/[\p{L}\p{N}]/u.test(t)) return;
    // the caption of a picture stands on its own: it neither introduces nor continues the text around it
    const picture = /<img\b|!\[/i.test(raw) && !/[\p{L}\p{N}]/u.test(raw.replace(/!\[[^\]]*\]\([^)]*\)|<[^>]+>/g, ''));
    push(picture ? { type: 'list', items: [t] } : { type: 'para', text: t });
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const close = new RegExp(`^\\s*${fence[2]![0] === '`' ? '`' : '~'}{${fence[2]!.length},}\\s*$`);
      const body: string[] = [];
      for (i++; i < lines.length && !close.test(lines[i]!); i++) body.push(lines[i]!.slice(Math.min(fence[1]!.length, /^\s*/.exec(lines[i]!)![0].length)));
      if (body.join('').trim()) push({ type: 'code', text: body.join('\n').trimEnd() });
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    const h = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line) ?? /^\s*<h([1-6])\b[^>]*>(.*?)<\/h\1>\s*$/i.exec(line);
    if (h) {
      flush();
      const t = inline(h[2]!);
      if (t) push({ type: 'heading', level: (level = /^\d$/.test(h[1]!) ? Number(h[1]) : h[1]!.length), text: t });
      continue;
    }
    if (para.length && /^\s*(=+|-{2,})\s*$/.test(line)) {
      const t = inline(para.join(' '));
      para = [];
      if (t) push({ type: 'heading', level: (level = line.trim()[0] === '=' ? 1 : 2), text: t });
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); continue; }
    if (line.includes('|') && DELIM.test(lines[i + 1] ?? '')) {
      flush();
      const header = cells(line), rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i]!.trim() && lines[i]!.includes('|'); i++) rows.push(cells(lines[i]!));
      i--;
      const t = makeTable(rows, header);
      if (t) push(t);
      continue;
    }
    if (LIST.test(line)) {
      flush();
      const items: string[] = [];
      let cur: string[] = [], base = -1;
      const done = () => { const t = inline(cur.join('\n')); if (t) items.push(t); cur = []; };
      for (; i < lines.length; i++) {
        const l = lines[i]!;
        const m = LIST.exec(l);
        if (m) {
          done();
          const ind = m[1]!.replace(/\t/g, '    ').length;
          if (base < 0) base = ind;
          cur = [`${ind > base + 1 ? '· ' : ''}${/^\d/.test(m[2]!) ? `${m[2]!.replace(')', '.')} ` : ''}${m[3]!}`];
          continue;
        }
        if (!l.trim()) {
          // a blank line ends the list unless what follows is another item or belongs to this one
          const nx = lines[i + 1];
          if (nx !== undefined && (LIST.test(nx) || /^\s{2,}\S/.test(nx))) continue;
          break;
        }
        if (/^\s{0,1}(#{1,6}\s|```|~~~|\|)/.test(l)) { i--; break; }
        const f = FENCE.exec(l);
        if (f) {
          for (i++; i < lines.length && !lines[i]!.trim().startsWith(f[2]!); i++) if (lines[i]!.trim()) cur.push(`\`${lines[i]!.trim().replace(/`/g, "'")}\``);
          continue;
        }
        if (/^\s+\|.*\|\s*$/.test(l)) { if (!DELIM.test(l)) cur.push(cells(l).filter(Boolean).join('，')); continue; }
        const prev = cur[cur.length - 1];
        if (prev && !/^`.*`$/.test(prev) && !/，/.test(prev.slice(-1))) cur[cur.length - 1] = soft(prev, l.trim());
        else cur.push(l.trim());
      }
      done();
      if (items.length) push({ type: 'list', items });
      continue;
    }
    para.push(line.replace(/^\s{0,3}(>\s?)+/, ''));
  }
  flush();
  titleFromHeading(doc);
  return doc;
}
