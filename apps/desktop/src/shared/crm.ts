// Customers of the team: their files, what was talked about, and what they asked. The team service decides who sees what.
import type { SessionReport } from '@smartpresales/core/engine/session';
import { followUps, roleName, timeCode, type MeetingRecord } from './meeting.ts';

export const CATEGORY = { theirs: '客户提供', ours: '我们发出', offer: '方案报价', minutes: '会议纪要', other: '其他' } as const;
export type Category = keyof typeof CATEGORY;
/** manage: looks after the customer, or is an administrator. use: was let in, may read, add and download. */
export type CrmAccess = 'manage' | 'use';
export interface CrmProfile { id?: string; name: string; industry: string; contact: string; notes: string }
export interface CrmCustomer extends CrmProfile {
  id: string; owner: string; ownerName: string; ownerGone: boolean; createdAt: number; updatedAt: number; archived: boolean; access: CrmAccess;
  trials: number; files: number; meetings: number; questions: number; /** nobody has worked on them yet */ pending: number;
}
export interface CrmFile { id: string; name: string; size: number; published: boolean; updatedAt: number; category: Category; note: string; by: string; /** may be changed and deleted */ mine: boolean }
export interface CrmVisit { id: string; kind: 'meeting' | 'demo'; title: string; startedAt: number; duration: number; savedAt: number; summary: string; transcript: boolean; by: string; mine: boolean }
export interface CrmTrial { id: string; name: string; site: string; expiresAt: number; username: string }
/** What everybody of the team may read. */
export interface Lesson { id: string; pack: string; topic: string; status: 'new' | 'ready' | 'skip'; std: string; answer: string; reviewedAt: number | null }
/** With what was really said, for those who work with the customer. */
export interface CrmQuestion extends Lesson {
  customerId?: string | null; customer?: string; question?: string; answered?: string; askedAt?: number; addedAt?: number; source?: string; by?: string; reviewedBy?: string;
  /** may write the answer for everybody */
  manage?: boolean;
  /** may change the words that were taken down */
  edit?: boolean;
}
export interface CrmDetail { customer: CrmCustomer; members: { id: string; name: string; disabled: boolean }[]; trials: CrmTrial[]; files: CrmFile[]; meetings: CrmVisit[]; questions: CrmQuestion[] }
export interface Asked { question: string; answered: string; pack: string; topic: string; askedAt?: number }
export interface NewQuestion extends Asked { customerId?: string; std?: string; answer?: string }
export interface Review { std: string; answer: string; pack: string; topic: string; status: Lesson['status'] }
export interface Visit { ref: string; kind: CrmVisit['kind']; title: string; startedAt: number; duration: number; summary: string; transcript?: string; questions: Asked[] }
/** A visit before it is saved: which questions go along is up to the person. */
export interface Draft extends Omit<Visit, 'questions'> { questions: (Asked & { picked: boolean })[]; pack: string; /** whose name the record already carries */ customer: string }

export const STATUS = { new: '待整理', ready: '大家可学', skip: '不收' } as const;

const ASKS = /[?？]|[吗呢]([，。！]|$)|怎么|怎样|如何|多少|多久|多长时间|什么|哪[个里些种]|能不能|会不会|可不可以|有没有|支不支持|是不是|是否|为什么|为啥/;
const bare = (s: string) => s.replace(/[\s\p{P}]/gu, '');
/** What the customer asked in a meeting, and what our side said to it. Ticked: those somebody asked for an answer to, or that were noticed. */
export function askedIn(m: Pick<MeetingRecord, 'turns' | 'advice' | 'started'>): Draft['questions'] {
  // our own words until the customer speaks again
  const reply = (at: number) => {
    let out = '';
    for (const t of m.turns) {
      if (t.at <= at || t.role === 'other') continue;
      if (t.role === 'customer') { if (out) break; continue; }
      out += (out && !/[。！？!?]$/.test(out) ? '，' : '') + t.text; if (out.length > 800) break;
    }
    return out.slice(0, 1000);
  };
  const out: Draft['questions'] = [], seen: string[] = [], add = (question: string, at: number, picked: boolean) => {
    const key = bare(question); if (key.length < 3 || seen.some((s) => s === key || (s.length > 7 && key.length > 7 && (s.includes(key) || key.includes(s))))) return;
    seen.push(key); out.push({ question: question.trim().slice(0, 2000), answered: reply(at), pack: '', topic: '', askedAt: m.started + at, picked });
  };
  const helped = m.advice.filter((a) => a.kind === 'answer');
  for (const a of helped) add(a.question, a.at, true);
  for (const t of m.turns) if (t.role === 'customer' && ASKS.test(t.text) && !helped.some((a) => t.at <= a.at && a.at - t.at < 40_000)) add(t.text, t.at, false);
  return out.sort((a, b) => a.askedAt! - b.askedAt!);
}
export function meetingDraft(m: MeetingRecord, pack = '', customer = ''): Draft {
  const said = [...m.advice].reverse().find((a) => a.kind === 'summary')?.text ?? '', open = followUps(m);
  return {
    ref: m.id, kind: 'meeting', title: m.title, startedAt: m.started, duration: Math.max(0, Math.round(m.duration)), pack, customer, questions: askedIn(m),
    summary: [said, open.length ? '会后跟进\n' + open.map((x) => `- ${x.question}（${x.why}）`).join('\n') : ''].filter(Boolean).join('\n\n').slice(0, 20_000),
    transcript: m.turns.map((t) => `${timeCode(t.at)}　${roleName(t)}　${t.text}`).join('\n').slice(0, 400_000) || undefined,
  };
}
export function demoDraft(r: SessionReport): Draft {
  const s = r.summary, part = (title: string, list?: string[]) => (list?.length ? [title + '\n' + list.map((x) => '- ' + x).join('\n')] : []);
  return {
    ref: r.meta.id, kind: 'demo', title: r.meta.title || '演示', startedAt: r.meta.at, duration: Math.max(0, Math.round(r.meta.ms)), pack: r.meta.packId, customer: r.meta.customer,
    summary: [s?.text ?? '', ...part('关注', s?.interests), ...part('顾虑', s?.concerns), ...part('下一步', s?.next), ...part('待跟进', r.followUps), r.meta.note ? '备注\n' + r.meta.note : ''].filter(Boolean).join('\n\n').slice(0, 20_000),
    questions: r.questions.map((q) => ({ question: q.question, answered: ['unknown', 'error'].includes(q.kind) ? '' : q.answer.slice(0, 5000), pack: r.meta.packId, topic: '', askedAt: r.meta.at + q.t, picked: true })),
  };
}
/** Only the words in question, for searching and for telling questions apart. */
export const matches = (q: CrmQuestion, words: string) => {
  const text = [q.std, q.answer, q.topic, q.question, q.answered, q.customer].filter(Boolean).join('\n').toLowerCase();
  return words.toLowerCase().split(/\s+/).filter(Boolean).every((w) => text.includes(w));
};
