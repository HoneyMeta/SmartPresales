// Customer go-live projects: which checklist, where each item stands, who was trained. One JSON file.
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import ExcelJS from 'exceljs';
import { replaceFile } from '@smartpresales/core/files';
import { progress, type Project } from '@smartpresales/core/engine/checklist';
import type { TrainingReport } from '@smartpresales/core/engine/trainer';
import type { Checklist } from '@smartpresales/core/pack/schema';

export type TrainingRecord = TrainingReport & { projectId?: string; itemId?: string };
interface Data { projects: Project[]; training: TrainingRecord[] }
export class ProjectStore {
  private file: string; private data: Data | null = null; private chain: Promise<unknown> = Promise.resolve();
  constructor(file: string) { this.file = file; }
  private async load(): Promise<Data> {
    if (this.data) return this.data;
    if (!existsSync(this.file)) return (this.data = { projects: [], training: [] });
    try { return (this.data = JSON.parse(await readFile(this.file, 'utf8')) as Data); }
    catch { await rename(this.file, this.file + '.broken'); return (this.data = { projects: [], training: [] }); }
  }
  private save() {
    const text = JSON.stringify(this.data, null, 2);
    const p = this.chain.then(async () => { await mkdir(dirname(this.file), { recursive: true }); await writeFile(this.file + '.tmp', text); await replaceFile(this.file + '.tmp', this.file); });
    this.chain = p.catch(() => {});
    return p;
  }
  async list() { return (await this.load()).projects; }
  async get(id: string) { const p = (await this.load()).projects.find((x) => x.id === id); if (!p) throw new Error('项目不存在'); return p; }
  async put(p: Project) { const d = await this.load(), i = d.projects.findIndex((x) => x.id === p.id); if (i < 0) d.projects.unshift(p); else d.projects[i] = p; await this.save(); return p; }
  async remove(id: string) { const d = await this.load(); d.projects = d.projects.filter((x) => x.id !== id); await this.save(); }
  async training() { return (await this.load()).training; }
  async addTraining(r: TrainingRecord) {
    const d = await this.load(); d.training.unshift(r); d.training = d.training.slice(0, 500);
    const p = r.projectId && r.itemId ? d.projects.find((x) => x.id === r.projectId) : undefined;
    if (p) { const x = (p.items[r.itemId!] ??= { status: 'todo' }); (x.trained ??= []).unshift({ learner: r.learner, at: r.at, passed: r.passed, total: r.total }); if (x.status === 'todo') x.status = 'doing'; }
    await this.save();
  }
}

const STATUS = { todo: '未开始', doing: '进行中', done: '已完成', na: '不适用' } as const;
const fill = (argb: string) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } }) as const;
const line = { style: 'thin', color: { argb: 'FFDFE7EA' } } as const;
/** The checklist as a workbook for the customer: one sheet, one row per item. */
export async function checklistWorkbook(c: Checklist, p: Project): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook(), g = progress(c, p);
  const ws = wb.addWorksheet('上线清单', { views: [{ state: 'frozen', ySplit: 4 }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.columns = [16, 34, 46, 12, 12, 10, 30, 30].map((width) => ({ width }));
  ws.mergeCells('A1:H1'); ws.getCell('A1').value = `${p.customer || p.name} · ${c.title}`; ws.getCell('A1').font = { size: 16, bold: true, color: { argb: 'FF006E78' } };
  ws.mergeCells('A2:H2'); ws.getCell('A2').value = `完成 ${g.done}/${g.total}（${g.percent}%）${p.goLive ? `　计划上线 ${p.goLive}` : ''}　导出日期 ${new Date().toLocaleDateString('sv-SE')}`;
  const head = ws.getRow(4); head.values = ['阶段', '事项', '怎么做', '负责人', '计划日期', '状态', '系统核对', '备注'];
  head.eachCell((x) => { x.font = { bold: true, color: { argb: 'FFFFFFFF' } }; x.fill = fill('FF006E78'); });
  for (const grp of c.groups) for (const it of grp.items) {
    const s = p.items[it.id], note = [s?.note, ...(s?.trained ?? []).map((t) => `${t.learner || '学员'}练习 ${t.passed}/${t.total}`)].filter(Boolean).join('；');
    const r = ws.addRow([grp.title, it.title, it.how, s?.owner || it.owner, s?.due ?? '', STATUS[s?.status ?? 'todo'], s?.auto?.detail ?? '', note]);
    r.alignment = { vertical: 'top', wrapText: true };
    if (s?.status === 'done') r.getCell(6).fill = fill('FFE4F5ED'); else if (s?.status === 'doing') r.getCell(6).fill = fill('FFFDF0DC');
  }
  ws.eachRow((r, n) => { if (n >= 4) for (let i = 1; i <= 8; i++) r.getCell(i).border = { top: line, bottom: line, left: line, right: line }; });
  ws.autoFilter = 'A4:H4';
  return new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}
