// Markdown → Word, for reports. Covers what our own reports use: headings, paragraphs, bullet and check lists, tables, bold.
import { AlignmentType, BorderStyle, Document, HeadingLevel, Packer, Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, WidthType } from 'docx';

const FONT = { ascii: 'Segoe UI', hAnsi: 'Segoe UI', eastAsia: '微软雅黑', cs: 'Segoe UI' };
const runs = (s: string, extra: object = {}) => s.split(/(\*\*.+?\*\*)/).filter(Boolean).map((p) => (/^\*\*.+\*\*$/.test(p) ? new TextRun({ text: p.slice(2, -2), bold: true, ...extra }) : new TextRun({ text: p, ...extra })));
const edge = { style: BorderStyle.SINGLE, size: 4, color: 'DFE7EA' }, borders = { top: edge, bottom: edge, left: edge, right: edge };
const row = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

export async function markdownDocx(md: string, o: { title?: string; footer?: string } = {}): Promise<Uint8Array> {
  const out: (Paragraph | Table)[] = [], lines = md.replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!; let m: RegExpExecArray | null;
    if (!l.trim()) continue;
    if ((m = /^(#{1,4}) (.+)/.exec(l))) { out.push(new Paragraph({ heading: [HeadingLevel.TITLE, HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][m[1]!.length - 1], children: runs(m[2]!) })); continue; }
    if (/^\|/.test(l) && /^\|[\s:|-]+\|?$/.test(lines[i + 1] ?? '')) {
      const rows = [row(l)]; for (i += 2; /^\|/.test(lines[i] ?? ''); i++) rows.push(row(lines[i]!)); i--;
      out.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: rows.map((r, k) => new TableRow({ tableHeader: k === 0, cantSplit: true, children: r.map((c) => new TableCell({ borders, margins: { top: 60, bottom: 60, left: 100, right: 100 }, ...(k ? {} : { shading: { type: ShadingType.CLEAR, fill: 'E3F1F2' } }), children: [new Paragraph({ children: runs(c, k ? {} : { bold: true }) })] })) })) }), new Paragraph({}));
      continue;
    }
    if ((m = /^\s*- \[( |x)\] (.+)/.exec(l))) { out.push(new Paragraph({ children: [new TextRun(m[1] === 'x' ? '☑ ' : '☐ '), ...runs(m[2]!)], spacing: { after: 60 } })); continue; }
    if ((m = /^\s*- (.+)/.exec(l))) { out.push(new Paragraph({ bullet: { level: 0 }, children: runs(m[1]!), spacing: { after: 60 } })); continue; }
    out.push(new Paragraph({ children: runs(l), spacing: { after: 120 } }));
  }
  const heading = (size: number, before: number) => ({ run: { font: FONT, size, bold: true, color: '006E78' }, paragraph: { spacing: { before, after: 100 }, keepNext: true } });
  const doc = new Document({
    title: o.title, creator: 'SmartPresales',
    styles: { default: { document: { run: { font: FONT, size: 21 }, paragraph: { spacing: { line: 340 } } }, title: { run: { font: FONT, size: 36, bold: true, color: '006E78' }, paragraph: { spacing: { after: 160 } } }, heading1: heading(28, 280), heading2: heading(24, 220), heading3: heading(22, 160) } },
    sections: [{ properties: { page: { margin: { top: 1100, bottom: 1100, left: 1200, right: 1200 } } }, children: [...out, ...(o.footer ? [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: o.footer, color: '6A7D83', size: 18 })] })] : [])] }],
  });
  return new Uint8Array(await Packer.toBuffer(doc));
}
