// Word and PowerPoint.
import JSZip from 'jszip';
import mammoth from 'mammoth';
import type { Ocr } from '../types.ts';
import { tidy, units } from '../text.ts';
import { child, findAll, parseXml, type XmlNode } from './encoding.ts';
import { parseHtmlFragment } from './html.ts';
import { inferHeadings, makeTable, ParseError, titleFromHeading, type Block, type ParsedDoc } from './model.ts';
import { ocrBlocks } from './ocr.ts';

async function openZip(buf: Uint8Array, what: string): Promise<JSZip> {
  // legacy binary files and password-protected ones share this signature
  if (buf[0] === 0xd0 && buf[1] === 0xcf) throw new ParseError(`打不开：文件有密码保护，或者是旧版格式。请去掉密码，用 Office 另存为${what}后再添加`);
  try { return await JSZip.loadAsync(buf); } catch { throw new ParseError(`打不开：文件不完整或不是${what}格式`); }
}

const STYLES = [
  "p[style-name='Title'] => h1.doc-title:fresh", "p[style-name='标题'] => h1.doc-title:fresh", "p[style-name='Subtitle'] => p:fresh",
  "p[style-name^='toc '] => !", "p[style-name^='TOC '] => !", "p[style-name^='目录'] => !",
  ...[1, 2, 3, 4, 5, 6].flatMap((n) => [`p[style-name='标题 ${n}'] => h${n}:fresh`, `p[style-name='heading ${n}'] => h${n}:fresh`]),
];

export async function parseDocx(buf: Uint8Array, ocr?: Ocr | null, signal?: AbortSignal): Promise<ParsedDoc> {
  const zip = await openZip(buf, ' .docx ');
  if (!zip.file('word/document.xml')) throw new ParseError('打不开：这不是 Word 文档');
  const doc: ParsedDoc = { kind: 'docx', blocks: [], warnings: [] };
  const images: { data: Buffer; mime: string }[] = [];
  const { value } = await mammoth.convertToHtml({ buffer: Buffer.from(buf) }, {
    styleMap: STYLES,
    convertImage: mammoth.images.imgElement(async (img) => {
      const data = Buffer.from(await img.readAsArrayBuffer());
      // icons and rules carry no text
      if (data.length > 15_000 && /png|jpe?g|webp|bmp/i.test(img.contentType)) images.push({ data, mime: img.contentType });
      return { src: '' };
    }),
  });
  const title = /<h1 class="doc-title">([\s\S]*?)<\/h1>/.exec(value);
  if (title) { const t = parseHtmlFragment(title[1]!)[0]; if (t && t.type === 'para') doc.title = t.text.replace(/\n/g, ' '); }
  doc.blocks = inferHeadings(parseHtmlFragment(value.replace(/<h1 class="doc-title">[\s\S]*?<\/h1>/g, '')));
  if (images.length) {
    const chars = doc.blocks.reduce((n, b) => n + JSON.stringify(b).length, 0);
    // a document made of screenshots or scans: the pictures are the content
    if (ocr && chars < images.length * 300) for (const [i, im] of images.slice(0, 40).entries()) {
      signal?.throwIfAborted();
      const r = await ocrBlocks(ocr, im.data, im.mime, signal);
      if (r.error) doc.warnings.push(`第 ${i + 1} 张图片没有识别成功：${r.error}`);
      doc.blocks.push(...r.blocks);
    } else doc.warnings.push(`文档里有 ${images.length} 张图片，图片中的文字没有收录`);
  }
  titleFromHeading(doc);
  return doc;
}

// ───────────── PowerPoint ─────────────
interface Shape { x: number; y: number; title: boolean; blocks: Block[] }

const dirname = (p: string) => p.slice(0, p.lastIndexOf('/'));
function resolve(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = dirname(base).split('/');
  for (const s of target.split('/')) if (s === '..') parts.pop(); else if (s !== '.') parts.push(s);
  return parts.join('/');
}
async function rels(zip: JSZip, part: string): Promise<Map<string, { type: string; target: string }>> {
  const f = zip.file(`${dirname(part)}/_rels/${part.slice(part.lastIndexOf('/') + 1)}.rels`);
  const out = new Map<string, { type: string; target: string }>();
  if (f) for (const r of findAll(parseXml(await f.async('string')), 'Relationship')) if (r.attrs.TargetMode !== 'External') out.set(r.attrs.Id ?? '', { type: (r.attrs.Type ?? '').split('/').pop()!, target: resolve(part, r.attrs.Target ?? '') });
  return out;
}

function paragraph(p: XmlNode): string {
  let s = '';
  for (const c of p.children) {
    if (c.name === 'a:r' || c.name === 'a:fld') s += findAll(c, 'a:t').flatMap((t) => t.children.map((x) => x.text)).join('');
    else if (c.name === 'a:br') s += '\n';
  }
  return tidy(s);
}
function bodyBlocks(tx: XmlNode | undefined): Block[] {
  if (!tx) return [];
  const paras = tx.children.filter((c) => c.name === 'a:p').map((p) => ({ text: paragraph(p), level: Number(child(p, 'a:pPr')?.attrs.lvl ?? 0) })).filter((p) => p.text);
  if (!paras.length) return [];
  if (paras.length === 1) return [{ type: 'para', text: paras[0]!.text }];
  // bullets and short lines alike: a text box with several paragraphs reads as a list
  return [{ type: 'list', items: paras.map((p) => (p.level ? `· ${p.text}` : p.text)) }];
}

export async function parsePptx(buf: Uint8Array, ocr?: Ocr | null, signal?: AbortSignal): Promise<ParsedDoc> {
  const zip = await openZip(buf, ' .pptx ');
  const pres = 'ppt/presentation.xml';
  if (!zip.file(pres)) throw new ParseError('打不开：这不是 PowerPoint 文件');
  const xml = async (p: string) => { const f = zip.file(p); return f ? parseXml(await f.async('string')) : undefined; };
  const doc: ParsedDoc = { kind: 'pptx', blocks: [], warnings: [] };
  const presRels = await rels(zip, pres);
  const order = findAll((await xml(pres))!, 'p:sldId').map((s) => presRels.get(s.attrs['r:id'] ?? '')?.target).filter((t): t is string => !!t);
  const pictureSlides: number[] = [], hiddenSlides: number[] = [];

  for (const [i, part] of order.entries()) {
    signal?.throwIfAborted();
    const root = await xml(part);
    if (!root) continue;
    // slides hidden by the author are not meant for the audience
    if (child(root, 'p:sld')?.attrs.show === '0') { hiddenSlides.push(i + 1); continue; }
    const locator = `第 ${i + 1} 页`;
    const link = await rels(zip, part);
    const shapes: Shape[] = [], pictures: { target: string; area: number }[] = [];
    const visit = async (n: XmlNode, dx: number, dy: number): Promise<void> => {
      for (const c of n.children) {
        const off = child(c, 'p:spPr', 'a:xfrm', 'a:off') ?? child(c, 'p:xfrm', 'a:off') ?? child(c, 'p:grpSpPr', 'a:xfrm', 'a:off');
        const x = dx + Number(off?.attrs.x ?? 0), y = dy + Number(off?.attrs.y ?? 0);
        if (c.name === 'p:sp') {
          const ph = child(c, 'p:nvSpPr', 'p:nvPr', 'p:ph');
          const type = ph?.attrs.type ?? '';
          if (/^(sldNum|dt|ftr|hdr)$/.test(type)) continue;
          const blocks = bodyBlocks(child(c, 'p:txBody'));
          if (blocks.length) shapes.push({ x, y, title: /^(title|ctrTitle)$/.test(type), blocks });
        } else if (c.name === 'p:graphicFrame') {
          const tbl = findAll(c, 'a:tbl')[0];
          if (tbl) {
            const rows = tbl.children.filter((r) => r.name === 'a:tr').map((r) => {
              const out: string[] = [];
              for (const tc of r.children.filter((k) => k.name === 'a:tc')) out.push(tc.attrs.hMerge ? (out[out.length - 1] ?? '') : tc.attrs.vMerge ? '\u0001' : (child(tc, 'a:txBody')?.children ?? []).filter((p) => p.name === 'a:p').map(paragraph).filter(Boolean).join('\n'));
              return out;
            });
            rows.forEach((r, k) => r.forEach((v, j) => { if (v === '\u0001') r[j] = rows[k - 1]?.[j] ?? ''; }));
            const t = makeTable(rows);
            if (t) shapes.push({ x, y, title: false, blocks: [t] });
          }
          // SmartArt keeps its text in a separate part
          const dm = findAll(c, 'dgm:relIds')[0]?.attrs['r:dm'];
          const data = dm ? await xml(link.get(dm)?.target ?? '') : undefined;
          if (data) {
            const items = findAll(data, 'dgm:pt').map((pt) => (child(pt, 'dgm:t')?.children ?? []).filter((p) => p.name === 'a:p').map(paragraph).filter(Boolean).join('\n')).filter(Boolean);
            if (items.length) shapes.push({ x, y, title: false, blocks: [{ type: 'list', items }] });
          }
          const ch = findAll(c, 'c:chart')[0]?.attrs['r:id'];
          const chart = ch ? await xml(link.get(ch)?.target ?? '') : undefined;
          if (chart) { const t = chartTable(chart); if (t) shapes.push({ x, y, title: false, blocks: [t] }); }
        } else if (c.name === 'p:pic') {
          const id = findAll(c, 'a:blip')[0]?.attrs['r:embed'];
          const ext = child(c, 'p:spPr', 'a:xfrm', 'a:ext');
          const target = id ? link.get(id)?.target : undefined;
          if (target && /\.(png|jpe?g|webp|bmp)$/i.test(target)) pictures.push({ target, area: Number(ext?.attrs.cx ?? 0) * Number(ext?.attrs.cy ?? 0) });
        } else if (c.name === 'p:grpSp') await visit(c, x - Number(child(c, 'p:grpSpPr', 'a:xfrm', 'a:chOff')?.attrs.x ?? 0), y - Number(child(c, 'p:grpSpPr', 'a:xfrm', 'a:chOff')?.attrs.y ?? 0));
        else if (c.name === 'mc:AlternateContent') { const ch = child(c, 'mc:Choice'); if (ch) await visit(ch, dx, dy); }
      }
    };
    const tree = child(root, 'p:sld', 'p:cSld', 'p:spTree');
    if (tree) await visit(tree, 0, 0);
    // rows of about 1 cm: left to right inside a row, rows from top to bottom
    shapes.sort((a, b) => Number(b.title) - Number(a.title) || Math.round(a.y / 360000) - Math.round(b.y / 360000) || a.x - b.x);
    let title = '';
    const head = shapes[0];
    if (head) {
      const t = head.blocks[0]!;
      const s = t.type === 'para' ? t.text : t.type === 'list' && head.title ? t.items.join(' ') : '';
      if (s && (head.title || units(s) <= 24)) { title = s.replace(/\n/g, ' '); shapes.shift(); }
    }
    const blocks = shapes.flatMap((s) => s.blocks);
    const chars = title.length + blocks.reduce((n, b) => n + JSON.stringify(b).length - 30, 0);
    const big = pictures.sort((a, b) => b.area - a.area)[0];
    if (big && chars < 40) {
      const data = await zip.file(big.target)?.async('nodebuffer');
      const mime = `image/${big.target.split('.').pop()!.toLowerCase().replace('jpg', 'jpeg')}`;
      if (ocr && data) {
        const r = await ocrBlocks(ocr, data, mime, signal);
        if (r.error) doc.warnings.push(`${locator}的图片没有识别成功：${r.error}`);
        blocks.push(...r.blocks);
      } else pictureSlides.push(i + 1);
    }
    const notesPart = [...link.values()].find((r) => r.type === 'notesSlide')?.target;
    const notes = notesPart ? await xml(notesPart) : undefined;
    if (notes) for (const sp of findAll(notes, 'p:sp')) {
      if (child(sp, 'p:nvSpPr', 'p:nvPr', 'p:ph')?.attrs.type !== 'body') continue;
      const t = (child(sp, 'p:txBody')?.children ?? []).filter((p) => p.name === 'a:p').map(paragraph).filter(Boolean).join('\n');
      if (t) blocks.push({ type: 'para', text: `备注：${t}` });
    }
    if (!title && !blocks.length) continue;
    doc.blocks.push({ type: 'heading', level: 1, text: title || locator, locator }, ...blocks.map((b) => ({ ...b, locator })));
  }
  if (hiddenSlides.length) doc.warnings.push(`第 ${hiddenSlides.join('、')} 页是隐藏的，没有收录`);
  if (pictureSlides.length) doc.warnings.push(`第 ${pictureSlides.join('、')} 页主要是图片，没有识别到文字（需要配置能看图的大模型）`);
  return doc;
}

/** Chart data as a table: categories down, series across. */
function chartTable(chart: XmlNode): Block | null {
  const texts = (n: XmlNode | undefined) => (n ? findAll(n, 'c:pt').map((p) => child(p, 'c:v')?.children.map((x) => x.text).join('') ?? '') : []);
  const series = findAll(chart, 'c:ser').slice(0, 12);
  if (!series.length) return null;
  const cats = texts(child(series[0], 'c:cat'));
  const title = tidy(findAll(chart, 'c:title')[0] ? findAll(findAll(chart, 'c:title')[0]!, 'a:t').flatMap((t) => t.children.map((x) => x.text)).join('') : '');
  if (!cats.length) return title ? { type: 'para', text: `图表：${title}` } : null;
  const cols = series.map((s, i) => ({ name: texts(child(s, 'c:tx'))[0] || `系列${i + 1}`, values: texts(child(s, 'c:val')) }));
  const num = (v: string | undefined) => (v && /^-?\d+\.\d{4,}$/.test(v) ? String(Number(Number(v).toFixed(3))) : v ?? '');
  return makeTable(cats.slice(0, 60).map((c, i) => [c, ...cols.map((s) => num(s.values[i]))]), ['类别', ...cols.map((s) => s.name)], `图表${title ? `：${title}` : ''}`);
}
