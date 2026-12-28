// Stand-ins for the models, and small documents made by hand, so that these tests need neither downloads nor a network.
import JSZip from 'jszip';
import type { ChatMessage, ChatOptions, LlmClient } from '../../src/llm/types.ts';
import { ApiError } from '../../src/llm/types.ts';
import type { Embedder, Reranker } from '../../src/rag/types.ts';
import { bigramSet, squash } from '../../src/rag/text.ts';

const DIM = 256;
/** Texts that share character pairs get similar vectors: enough to stand in for meaning. */
export function fakeEmbedder(id = `fake/bigram@${DIM}`, over: Partial<{ fail: () => boolean; dim: number }> = {}): Embedder & { calls: { n: number; kind: string }[] } {
  const calls: { n: number; kind: string }[] = [], dim = over.dim ?? DIM;
  return {
    id, dim, calls,
    async embed(texts, kind) {
      calls.push({ n: texts.length, kind });
      if (over.fail?.()) throw new Error('连接失败');
      return texts.map((t) => {
        const v = new Float32Array(dim);
        for (const g of bigramSet(t)) { let h = 7; for (const c of g) h = (h * 31 + c.codePointAt(0)!) >>> 0; v[h % dim]! += 1; }
        const n = Math.hypot(...v) || 1;
        return v.map((x) => x / n);
      });
    },
  };
}
/** Share of the question's character pairs found in the passage. */
export function fakeReranker(over: Partial<{ fail: () => boolean }> = {}): Reranker & { calls: { query: string; passages: string[] }[] } {
  const calls: { query: string; passages: string[] }[] = [];
  return {
    id: 'fake/overlap', calls,
    async rerank(query, passages) {
      calls.push({ query, passages });
      if (over.fail?.()) throw new Error('重排接口 500');
      const q = bigramSet(query);
      return passages.map((p) => { const t = squash(p); return [...q].filter((g) => t.includes(g)).length / Math.max(1, q.size); });
    },
  };
}

export type Reply = string | Error | ((messages: ChatMessage[], o: ChatOptions) => string | Promise<string>);
export type FakeLlm = LlmClient & { log: { kind: string; user: string; system: string }[]; count(kind: string): number };
/** Replies by the kind of request (told by the system prompt); text arrives in small pieces like a real stream. */
export function fakeLlm(replies: Partial<Record<'answer' | 'rewrite' | 'rephrase' | 'confirm', Reply>>, vision = false): FakeLlm {
  const log: { kind: string; user: string; system: string }[] = [];
  const text = (m: ChatMessage | undefined) => (typeof m?.content === 'string' ? m.content : '');
  return {
    id: 'fake/llm', vision, log, count: (k) => log.filter((x) => x.kind === k).length,
    async chat(messages, o = {}) {
      const system = text(messages[0]), user = text(messages[messages.length - 1]);
      const kind = system.includes('改写成') ? 'rewrite' : system.includes('猜一猜手册') ? 'rephrase' : system.includes('属于哪一类') ? 'confirm' : 'answer';
      log.push({ kind, user, system });
      const r = replies[kind] ?? (kind === 'answer' ? '[[不知道]]' : kind === 'confirm' ? '{"type":"product"}' : '');
      if (r instanceof Error) throw r;
      const t = typeof r === 'function' ? await r(messages, o) : r;
      if (o.onDelta) for (let i = 0; i < t.length; i += 3) {
        if (o.signal?.aborted) throw new ApiError('cancelled', '已取消');
        o.onDelta(t.slice(i, i + 3));
        await null;
      }
      return { text: t, model: 'fake', firstTokenMs: 1, ms: 2 };
    },
  };
}

// ───────────── PDF ─────────────
export interface PdfText { x: number; y: number; text: string; size?: number; bold?: boolean }
export interface PdfPage {
  texts?: PdfText[];
  /** ruled lines: x1, y1, x2, y2 */
  lines?: [number, number, number, number][];
  /** a full-page picture */
  image?: boolean;
}
/** A4 pages with real text in a standard Chinese font (not embedded, like many office exports). y counts from the bottom. */
export function makePdf(pages: PdfPage[], o: { title?: string; password?: boolean } = {}): Uint8Array {
  const objs: string[] = [];
  const add = (s: string) => objs.push(s);
  const hex = (s: string) => [...s].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('');
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${10 + i * 2} 0 R`).join(' ')}] >>`);
  const font = (n: number, name: string) => {
    add(`<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /UniGB-UCS2-H /DescendantFonts [${n + 1} 0 R] >>`);
    add(`<< /Type /Font /Subtype /CIDFontType0 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> /DW 1000 /W [1 95 500] /FontDescriptor ${n + 2} 0 R >>`);
    add(`<< /Type /FontDescriptor /FontName /${name} /Flags 6 /FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 93 >>`);
  };
  font(3, 'STSong-Light');
  font(6, 'SimHei-Bold');
  add('<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>\nstream\n\u007f\nendstream');
  for (const [i, p] of pages.entries()) {
    const c = [
      ...(p.image ? ['q 595 0 0 842 0 0 cm /Im0 Do Q'] : []),
      ...(p.lines ?? []).map(([a, b, x, y]) => `${a} ${b} m ${x} ${y} l S`),
      ...(p.texts ?? []).map((t) => `BT /${t.bold ? 'F2' : 'F1'} ${t.size ?? 10.5} Tf 1 0 0 1 ${t.x} ${t.y} Tm <${hex(t.text)}> Tj ET`),
    ].join('\n');
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 6 0 R >> /XObject << /Im0 9 0 R >> >> /Contents ${11 + i * 2} 0 R >>`);
    add(`<< /Length ${c.length} >>\nstream\n${c}\nendstream`);
  }
  const extra: string[] = [];
  if (o.title) { add(`<< /Title <feff${hex(o.title)}> >>`); extra.push(`/Info ${objs.length} 0 R`); }
  if (o.password) {
    const h = 'ab'.repeat(32);
    add(`<< /Filter /Standard /V 1 /R 2 /Length 40 /P -4 /O <${h}> /U <${h}> >>`);
    extra.push(`/Encrypt ${objs.length} 0 R /ID [<${'11'.repeat(16)}> <${'11'.repeat(16)}>]`);
  }
  let out = '%PDF-1.4\n';
  const at: number[] = [];
  objs.forEach((b, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${b}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R ${extra.join(' ')} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
/** Running text set in lines of `width` characters, as a word processor would break it. */
export function setLines(text: string, x: number, top: number, width = 42, size = 10.5, gap = 18): PdfText[] {
  const out: PdfText[] = [];
  for (let i = 0; i < text.length; i += width) out.push({ x, y: top - (i / width) * gap, size, text: text.slice(i, i + width) });
  return out;
}

// ───────────── PowerPoint ─────────────
export interface Slide {
  title?: string;
  /** paragraphs with indent level */
  body?: [string, number][];
  table?: string[][];
  notes?: string;
  hidden?: boolean;
  picture?: Buffer;
}
export async function makePptx(slides: Slide[]): Promise<Uint8Array> {
  const zip = new JSZip();
  const office = 'http://schemas.openxmlformats.org';
  const ns = `xmlns:a="${office}/drawingml/2006/main" xmlns:r="${office}/officeDocument/2006/relationships" xmlns:p="${office}/presentationml/2006/main"`;
  const rel = (list: [string, string, string][]) => `<Relationships xmlns="${office}/package/2006/relationships">${list.map(([id, type, t]) => `<Relationship Id="${id}" Type="${office}/officeDocument/2006/relationships/${type}" Target="${t}"/>`).join('')}</Relationships>`;
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const para = (t: string, lvl = 0) => `<a:p><a:pPr lvl="${lvl}"/><a:r><a:t>${esc(t)}</a:t></a:r></a:p>`;
  const box = (type: string, y: number, body: string) => `<p:sp><p:nvSpPr><p:nvPr>${type ? `<p:ph type="${type}"/>` : ''}</p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="100" y="${y}"/></a:xfrm></p:spPr><p:txBody>${body}</p:txBody></p:sp>`;
  zip.file('ppt/presentation.xml', `<p:presentation ${ns}><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join('')}</p:sldIdLst></p:presentation>`);
  zip.file('ppt/_rels/presentation.xml.rels', rel(slides.map((_, i) => [`rId${i + 1}`, 'slide', `slides/slide${i + 1}.xml`])));
  slides.forEach((s, i) => {
    const row = (r: string[]) => `<a:tr>${r.map((c) => `<a:tc><a:txBody>${para(c)}</a:txBody></a:tc>`).join('')}</a:tr>`;
    const table = s.table ? `<p:graphicFrame><p:xfrm><a:off x="100" y="4000000"/></p:xfrm><a:graphic><a:graphicData><a:tbl>${s.table.map(row).join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>` : '';
    const pic = s.picture ? '<p:pic><p:blipFill><a:blip r:embed="rId9"/></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="9000000" cy="6000000"/></a:xfrm></p:spPr></p:pic>' : '';
    const body = s.body ? box('body', 2000000, s.body.map(([t, l]) => para(t, l)).join('')) : '';
    // the body stands before the title in the file: position decides, not order
    zip.file(`ppt/slides/slide${i + 1}.xml`, `<p:sld ${ns}${s.hidden ? ' show="0"' : ''}><p:cSld><p:spTree>${body}${s.title ? box('title', 200000, para(s.title)) : ''}${table}${pic}${box('sldNum', 6500000, para(String(i + 1)))}</p:spTree></p:cSld></p:sld>`);
    const list: [string, string, string][] = [];
    if (s.notes) { list.push(['rId8', 'notesSlide', `../notesSlides/notesSlide${i + 1}.xml`]); zip.file(`ppt/notesSlides/notesSlide${i + 1}.xml`, `<p:notes ${ns}><p:cSld><p:spTree>${box('body', 0, para(s.notes))}${box('sldNum', 0, para('9'))}</p:spTree></p:cSld></p:notes>`); }
    if (s.picture) { list.push(['rId9', 'image', `../media/image${i + 1}.png`]); zip.file(`ppt/media/image${i + 1}.png`, s.picture); }
    zip.file(`ppt/slides/_rels/slide${i + 1}.xml.rels`, rel(list));
  });
  return zip.generateAsync({ type: 'nodebuffer' });
}
