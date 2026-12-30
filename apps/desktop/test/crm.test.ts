import ExcelJS from 'exceljs';
import type { SessionReport } from '@smartpresales/core/engine/session';
import { describe, expect, it } from 'vitest';
import { dateOf, questionSheet, readQuestions } from '../src/main/crm-table.ts';
import { askedIn, demoDraft, matches, meetingDraft } from '../src/shared/crm.ts';
import type { Advice, MeetingRecord, Role, Utterance } from '../src/shared/meeting.ts';

const turn = (at: number, role: Role, text: string): Utterance => ({ id: String(at), at: at * 1000, channel: 'system', role, speaker: '', text });
const advice = (at: number, question: string, more: Partial<Advice> = {}): Advice => ({ question, text: '建议这么说', at: at * 1000, sources: ['说明书'], used: 1, engine: 'team', kind: 'answer', basis: 'model', ...more });
const meeting = (turns: Utterance[], given: Advice[] = []): MeetingRecord => ({ id: '3f0c8a52-4a53-4c1e-9d6e-0f7a4d5b6c70', title: '首次交流', started: 1_700_000_000_000, ended: 0, duration: 1234.6, mode: 'text', mediaBytes: 0, turns, advice: given });
const options = { customers: [{ id: 'a', name: '样例食品有限公司' }, { id: 'b', name: '样例机械' }], packs: [{ id: 'smartmom', name: '蜂元智能 MOM' }] };
async function table(rows: (string | Date)[][], more: Partial<typeof options> & { only?: string } = {}) {
  const wb = new ExcelJS.Workbook(); wb.addWorksheet('清单').addRows(rows);
  return readQuestions(new Uint8Array(await wb.xlsx.writeBuffer() as ArrayBuffer), 'x.xlsx', { ...options, ...more });
}

describe('会后收问题', () => {
  it('先勾上帮过忙的，再列出像问题的话，附上我方当时说的', () => {
    const m = meeting([turn(1, 'presenter', '先看工单'), turn(10, 'customer', '这个批次怎么往前查'), turn(14, 'other', '嗯'), turn(16, 'presenter', '在追溯里输批号'), turn(20, 'colleague', '也能扫码'),
      turn(30, 'customer', '好的'), turn(40, 'customer', '那委外的损耗呢'), turn(44, 'customer', '我们家损耗挺大的'), turn(50, 'presenter', '回去确认一下'), turn(60, 'customer', '嗯嗯')], [advice(12, '批次怎么往前追溯？')]);
    expect(askedIn(m)).toEqual([
      { question: '批次怎么往前追溯？', answered: '在追溯里输批号，也能扫码', pack: '', topic: '', askedAt: m.started + 12_000, picked: true },
      { question: '那委外的损耗呢', answered: '回去确认一下', pack: '', topic: '', askedAt: m.started + 40_000, picked: false },
    ]);
  });
  it('同一个问题只列一次，没人回答的留空', () => {
    const m = meeting([turn(1, 'customer', '支持钉钉登录吗？'), turn(200, 'customer', '支持钉钉登录吗')], [advice(2, '支持钉钉登录吗'), advice(100, '支持钉钉登录吗？')]);
    expect(askedIn(m)).toHaveLength(1); expect(askedIn(m)[0]!.answered).toBe('');
  });
  it('纪要用最近一次小结加跟进事项，全文另放，不带 AI 建议', () => {
    const m = meeting([turn(1, 'customer', '多少钱'), turn(3, 'presenter', '商务同事答复您')], [advice(2, '多少钱', { basis: 'sensitive' }), advice(5, '', { kind: 'summary', text: '旧小结' }), advice(6, '', { kind: 'summary', text: '客户关注价格' })]);
    const d = meetingDraft(m, 'smartmom'); expect(d).toMatchObject({ ref: m.id, kind: 'meeting', duration: 1235, pack: 'smartmom', summary: '客户关注价格\n\n会后跟进\n- 多少钱（要由商务或负责人答复）' });
    expect(d.transcript).toBe('00:01　客户　多少钱\n00:03　我方主讲　商务同事答复您'); expect(JSON.stringify(d)).not.toContain('建议这么说');
    expect(meetingDraft(meeting([])).transcript).toBeUndefined();
  });
  it('演示记录把提问和当场的回答一起带上，没答上来的留空', () => {
    const r = { meta: { id: '20260201-1-main', at: 1000, title: '十分钟看懂', packId: 'smartmom', scriptId: 'main', mode: 'auto', customer: '样例机械', ms: 60_000.4, questions: 2, unanswered: 1, degraded: 0, note: '第二次来' },
      steps: [], notices: [], heals: [], followUps: ['多久上线'], summary: { interests: ['扫码'], concerns: [], next: [], text: '整体满意' },
      questions: [{ type: 'question', t: 5, question: '能扫码吗', answer: '能', kind: 'answered', ms: 1, via: 'console', sources: [] }, { type: 'question', t: 9, question: '多久上线', answer: '不清楚', kind: 'unknown', ms: 1, via: 'console', sources: [] }] } as unknown as SessionReport;
    expect(demoDraft(r)).toEqual({ ref: '20260201-1-main', kind: 'demo', title: '十分钟看懂', startedAt: 1000, duration: 60_000, pack: 'smartmom', customer: '样例机械', summary: '整体满意\n\n关注\n- 扫码\n\n待跟进\n- 多久上线\n\n备注\n第二次来',
      questions: [{ question: '能扫码吗', answered: '能', pack: 'smartmom', topic: '', askedAt: 1005, picked: true }, { question: '多久上线', answered: '', pack: 'smartmom', topic: '', askedAt: 1009, picked: true }] });
  });
  it('搜索按空格分词，每个词都要有', () => {
    const q = { id: '1', pack: '', topic: '委外', status: 'ready' as const, std: '委外损耗怎么核算', answer: '按 BOM 损耗率', reviewedAt: null };
    expect(matches(q, 'bom 委外')).toBe(true); expect(matches(q, '委外 报价')).toBe(false); expect(matches(q, ' ')).toBe(true);
  });
});

describe('从表格收问题', () => {
  it('按列名认，顺序和多余的列不要紧，标题行可以有', async () => {
    const r = await table([['2026 年客户问题汇总'], [], ['序号', '日期', '问题分类', '客户名称', '客户问题', '当时怎么答', '标准问法', '建议答法', '产品'],
      ['1', new Date(Date.UTC(2026, 0, 15)), '委外', '样例机械', '损耗怎么算', '回去确认', '委外损耗怎么核算', '按损耗率', '蜂元智能 MOM'], ['2', '2026/2/3', '', '样例食品', '能扫码吗', '', '', '', '别的产品']]);
    expect(r.skipped).toEqual([]);
    expect(r.items).toEqual([
      { row: 4, customerId: 'b', customer: '样例机械', question: '损耗怎么算', answered: '回去确认', std: '委外损耗怎么核算', answer: '按损耗率', topic: '委外', pack: 'smartmom', askedAt: new Date(2026, 0, 15, 12).getTime() },
      { row: 5, customerId: 'a', customer: '样例食品有限公司', question: '能扫码吗', answered: '', std: '', answer: '', topic: '', pack: '', askedAt: new Date(2026, 1, 3, 12).getTime() },
    ]);
  });
  it('用不了的行说明原因，不悄悄丢掉', async () => {
    const r = await table([['客户', '问题'], ['不认识的公司', '问题一'], ['样例', '问题二'], ['样例机械', ''], ['', '问题四'], ['样例机械', '长'.repeat(2001)]]);
    expect(r.items.map((x) => [x.row, x.question, x.customerId])).toEqual([[5, '问题四', undefined]]);
    expect(r.skipped.map((x) => x.row)).toEqual([2, 3, 4, 6]); expect(r.skipped.map((x) => x.why).join()).toMatch(/没有客户“不认识的公司”.*好几个客户.*没有写问题.*超过 2000 字/);
  });
  it('从某个客户里导入时都算这个客户的，写着别家的不收', async () => {
    const r = await table([['客户', '问题'], ['', '一'], ['样例机械', '二'], ['样例食品有限公司', '三']], { only: 'b' });
    expect(r.items.map((x) => [x.question, x.customerId])).toEqual([['一', 'b'], ['二', 'b']]); expect(r.skipped).toEqual([{ row: 4, why: '写的客户是“样例食品有限公司”，不是当前客户' }]);
  });
  it('只有一列也行；没有问题这一列时说清楚；下载的模板能直接读回来', async () => {
    expect((await table([['问题'], ['能导出吗']])).items).toHaveLength(1); await expect(table([['姓名', '电话'], ['a', 'b']])).rejects.toThrow('没有找到“问题”这一列');
    expect((await readQuestions(new TextEncoder().encode('问题,回答\r\n"能,导出吗",能\r\n'), 'x.CSV', options)).items).toMatchObject([{ row: 2, question: '能,导出吗', answered: '能' }]);
    expect((await readQuestions(await questionSheet(), 'x.xlsx', options)).items).toMatchObject([{ row: 2, topic: '委外', std: '委外加工的损耗怎么核算', askedAt: new Date(2026, 0, 15, 12).getTime() }]);
  });
  it('日期写错的不当真', () => { expect(dateOf('2026-02-30')).toBe(0); expect(dateOf('2099-01-01')).toBe(0); expect(dateOf('上周')).toBe(0); expect(dateOf('2025年12月1日')).toBe(new Date(2025, 11, 1, 12).getTime()); });
});
