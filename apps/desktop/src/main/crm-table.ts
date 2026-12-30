// Questions people already keep in a table: which column is what is read from the names of the columns, and every row that cannot be used is said, with the reason.
import ExcelJS from 'exceljs';
import { csvRows, xlsxRows } from '@smartpresales/core/rag/parse/sheet';
import type { NewQuestion } from '../shared/crm.ts';

type Field = 'question' | 'answered' | 'std' | 'answer' | 'pack' | 'topic' | 'customer' | 'askedAt';
// the first that fits: neither "标准问法" nor "问题分类" is the question itself
const COLUMNS: [Field, RegExp][] = [
  ['std', /^标准(问法|问题|提问)/], ['answer', /^(建议|标准|推荐|参考)(答法|回答|答案|答复)/], ['answered', /怎么(答|回)|^(当时|现场|我方|实际)?(的)?(回答|答复|回复|答案)/], ['askedAt', /时间|日期/],
  ['topic', /主题|分类|类别|模块|类型/], ['question', /问题|问法|原话|提问|疑问|^问$/], ['customer', /客户|公司|企业/], ['pack', /产品|系统/],
];
const LIMIT: Partial<Record<Field, number>> = { question: 2000, answered: 5000, std: 500, answer: 5000, topic: 30 };
/** `row`: as Excel numbers them. */
export interface TableResult { items: (NewQuestion & { row: number; customer: string })[]; skipped: { row: number; why: string }[] }
export interface TableOptions { customers: { id: string; name: string }[]; /** all rows belong to this one */ only?: string; packs: { id: string; name: string }[] }

export async function readQuestions(data: Uint8Array, name: string, o: TableOptions): Promise<TableResult> {
  const sheets = /\.csv$/i.test(name) ? [csvRows(data)].map((rows) => ({ rows, source: rows.map((_, i) => i + 1) })) : (await xlsxRows(data)).sheets, out: TableResult = { items: [], skipped: [] };
  let known = false;
  for (const s of sheets) {
    let at = new Map<Field, number>(), head = -1;
    // a title or a note may stand above the names of the columns
    for (let i = 0; i < Math.min(15, s.rows.length) && head < 0; i++) { at = columnsOf(s.rows[i]!); if (at.has('question')) head = i; }
    if (head < 0) continue;
    known = true;
    s.rows.slice(head + 1).forEach((r, i) => {
      const cell = (f: Field) => (at.has(f) ? (r[at.get(f)!] ?? '').trim() : ''), row = s.source[head + 1 + i]!, skip = (why: string) => { out.skipped.push({ row, why }); };
      const question = cell('question'), company = cell('customer');
      if (!question) { if (r.some((x) => x.trim())) skip('没有写问题'); return; }
      const long = (Object.keys(LIMIT) as Field[]).find((f) => cell(f).length > LIMIT[f]!); if (long) { skip(`${{ question: '问题', answered: '当时的回答', std: '标准问法', answer: '建议答法', topic: '主题' }[long as 'question']}超过 ${LIMIT[long]} 字`); return; }
      const found = company ? o.customers.filter((c) => c.name === company) : [], near = company && !found.length ? o.customers.filter((c) => c.name.includes(company) || company.includes(c.name)) : [], hit = found.length === 1 ? found[0] : near.length === 1 ? near[0] : undefined;
      if (company && o.only && hit?.id !== o.only) { skip(`写的客户是“${company}”，不是当前客户`); return; }
      if (company && !hit) { skip(found.length + near.length > 1 ? `有好几个客户叫“${company}”` : `没有客户“${company}”，或者你没有权限`); return; }
      const product = cell('pack'), when = dateOf(cell('askedAt')), customerId = o.only ?? hit?.id;
      out.items.push({
        row, question, answered: cell('answered'), std: at.get('std') === at.get('question') ? question.slice(0, 500) : cell('std'), answer: cell('answer'), topic: cell('topic').replace(/\s+/g, ' '),
        pack: product ? o.packs.find((p) => p.id === product || p.name === product || p.name.includes(product))?.id ?? '' : '', customer: hit?.name ?? '',
        ...(customerId ? { customerId } : {}), ...(when ? { askedAt: when } : {}),
      });
    });
  }
  if (!known) throw new Error('表格里没有找到“问题”这一列。可以先下载模板，照着填');
  if (!out.items.length && !out.skipped.length) throw new Error('表格里没有内容');
  return out;
}
function columnsOf(row: string[]) {
  const at = new Map<Field, number>();
  // names of columns are short; the sentence "请把问题写在下面" is none
  row.forEach((h, i) => { const name = h.replace(/[\s*＊:：]|[（(].*?[)）]/g, ''), f = name.length < 9 ? COLUMNS.find(([f, re]) => !at.has(f) && re.test(name)) : undefined; if (f) at.set(f[0], i); });
  if (!at.has('question') && at.has('std')) at.set('question', at.get('std')!);
  return at;
}
/** Noon of the day: the hour is not what somebody meant who wrote a date. */
export function dateOf(s: string): number {
  const m = /^(20\d\d)\D{1,2}(\d{1,2})\D{1,2}(\d{1,2})(?!\d)/.exec(s.trim()); if (!m) return 0;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])], t = new Date(y, mo - 1, d, 12);
  return t.getMonth() === mo - 1 && t.getDate() === d && t.getTime() < Date.now() + 86_400_000 ? t.getTime() : 0;
}

export async function questionSheet(): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('客户问题', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [['客户问题', 44], ['当时怎么答', 44], ['客户', 24], ['产品', 18], ['主题', 14], ['日期', 13], ['标准问法', 34], ['建议答法', 44]].map(([header, width]) => ({ header: header as string, width: width as number }));
  ws.addRow(['我们委外回来的损耗怎么算', '说回去确认后答复', '', '', '委外', '2026-01-15', '委外加工的损耗怎么核算', '']);
  ws.getRow(1).eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF006E78' } }; });
  ws.eachRow((r) => { r.alignment = { vertical: 'top', wrapText: true }; });
  const notes = wb.addWorksheet('说明'); notes.getColumn(1).width = 90;
  for (const t of ['第一张表的第 2 行是例子，填的时候删掉。', '只有“客户问题”必填，其他列可以空着，也可以删掉。', '“客户”要写客户工作台里的客户名称。从某个客户的档案里导入时不用填。', '“标准问法”和“建议答法”整理好以后全体员工都能看到，不要写客户名称、联系人和报价。导入后仍要负责人核对。']) notes.addRow([t]);
  return new Uint8Array(await wb.xlsx.writeBuffer() as ArrayBuffer);
}
