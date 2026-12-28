// Picks the parser by content first and file extension second: files are renamed and mislabelled all the time.
import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import type { Ocr } from '../types.ts';
import { decodeText } from './encoding.ts';
import { parseHtmlPage } from './html.ts';
import { parseMarkdown } from './markdown.ts';
import { inferHeadings, ParseError, type Block, type ParsedDoc } from './model.ts';
import { ocrBlocks } from './ocr.ts';
import { parseDocx, parsePptx } from './office.ts';
import { parsePdf } from './pdf.ts';
import { parseCsv, parseXlsx } from './sheet.ts';

export { ParseError, blockText, type Block, type ParsedDoc } from './model.ts';
export { createLlmOcr } from './ocr.ts';

const MAX_FILE = 200 * 1024 * 1024;
const OLD: Record<string, string> = { '.doc': '.docx', '.xls': '.xlsx', '.ppt': '.pptx', '.wps': '.docx', '.et': '.xlsx', '.dps': '.pptx' };
const IMAGE: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp' };
export const SUPPORTED_EXTENSIONS = ['.docx', '.pdf', '.pptx', '.xlsx', '.xlsm', '.csv', '.tsv', '.md', '.markdown', '.txt', '.html', '.htm', ...Object.keys(IMAGE)];

/** Plain text: blank lines separate paragraphs; without any, every line is one. */
export function parseText(text: string): ParsedDoc {
  const t = text.replace(/\r\n?/g, '\n');
  const parts = /\n\s*\n/.test(t) ? t.split(/\n\s*\n/) : t.split('\n');
  const blocks = parts.map((p): Block => ({ type: 'para', text: p.split('\n').map((l) => l.trim()).filter(Boolean).join('\n') })).filter((b) => b.type === 'para' && /[\p{L}\p{N}]/u.test(b.text));
  // a numbered line on top of its paragraph is a heading even without a blank line below it
  const split = blocks.flatMap((b): Block[] => {
    if (b.type !== 'para') return [b];
    const [first, ...rest] = b.text.split('\n');
    return rest.length && /^(第[一二三四五六七八九十\d]+[章节]|[一二三四五六七八九十]{1,3}、)/.test(first!) ? [{ type: 'para', text: first! }, { type: 'para', text: rest.join('\n') }] : [b];
  });
  return { kind: 'txt', blocks: inferHeadings(split), warnings: [] };
}

export interface ParseOptions { ocr?: Ocr | null; signal?: AbortSignal }

export async function parseBuffer(buf: Uint8Array, name: string, o: ParseOptions = {}): Promise<ParsedDoc> {
  const ext = extname(name).toLowerCase();
  if (!buf.length) throw new ParseError('文件是空的');
  const magic = Buffer.from(buf.subarray(0, 8)).toString('latin1');
  if (magic.startsWith('%PDF')) return parsePdf(buf, o.ocr, o.signal);
  if (IMAGE[ext]) {
    if (!o.ocr) throw new ParseError('图片里的文字要用能看图的大模型来识别，请先在设置里配置');
    const r = await ocrBlocks(o.ocr, buf, IMAGE[ext]!, o.signal);
    if (r.error) throw new ParseError(`图片识别失败：${r.error}`);
    return { kind: 'image', blocks: r.blocks, warnings: r.blocks.length ? [] : ['图片里没有识别到文字'] };
  }
  if (magic.startsWith('PK\u0003\u0004')) {
    const zip = Buffer.from(buf).toString('latin1');
    // the part names tell the real format, whatever the extension says
    if (zip.includes('word/document.xml')) return parseDocx(buf, o.ocr, o.signal);
    if (zip.includes('ppt/presentation.xml')) return parsePptx(buf, o.ocr, o.signal);
    if (zip.includes('xl/workbook.xml')) return parseXlsx(buf, o.signal);
    throw new ParseError('不支持压缩包，请解压后再添加里面的文件');
  }
  if (OLD[ext]) throw new ParseError(`不支持旧版 ${ext} 格式，请用 Office 或 WPS 另存为 ${OLD[ext]} 后再添加`);
  switch (ext) {
    case '.docx': return parseDocx(buf, o.ocr, o.signal);
    case '.pptx': return parsePptx(buf, o.ocr, o.signal);
    case '.xlsx': case '.xlsm': return parseXlsx(buf, o.signal);
    case '.pdf': return parsePdf(buf, o.ocr, o.signal);
    case '.csv': case '.tsv': return parseCsv(buf, basename(name, ext));
    case '.md': case '.markdown': return parseMarkdown(decodeText(buf));
    case '.html': case '.htm': {
      const cs = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(Buffer.from(buf.subarray(0, 2048)).toString('latin1'))?.[1];
      const { links: _links, ...doc } = parseHtmlPage(decodeText(buf, cs));
      return doc;
    }
  }
  // unknown extension: accept it when it is readable text
  const head = buf.subarray(0, 4000);
  const utf16 = (head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff);
  if (ext !== '.txt' && !utf16 && head.includes(0)) throw new ParseError(`不支持这种文件${ext ? `（${ext}）` : ''}`);
  return parseText(decodeText(buf));
}

export async function readSource(path: string): Promise<Uint8Array> {
  try {
    const s = await stat(path);
    if (s.isDirectory()) throw new ParseError('这是文件夹，请选择里面的文件');
    if (s.size > MAX_FILE) throw new ParseError(`文件太大（${Math.round(s.size / 1048576)} MB），上限 ${MAX_FILE / 1048576} MB`);
    return await readFile(path);
  } catch (e) {
    if (e instanceof ParseError) throw e;
    const code = (e as NodeJS.ErrnoException).code;
    throw new ParseError(code === 'ENOENT' ? '文件不存在，可能已被移动或删除' : code === 'EBUSY' || code === 'EPERM' || code === 'EACCES' ? '文件打不开：正被其他程序占用，或者没有读取权限' : `文件读取失败：${(e as Error).message}`);
  }
}
