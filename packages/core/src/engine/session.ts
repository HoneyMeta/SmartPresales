// Record of a demo: every event as a line in a file while it runs, and a report for follow-up afterwards.
import { appendFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { LlmClient } from '../llm/types.ts';
import { parseJson } from '../llm/client.ts';
import type { DemoPlayer } from './player.ts';
import type { SessionEvent } from './types.ts';

export interface SessionMeta { id: string; at: number; title: string; packId: string; scriptId: string; mode: string; customer: string; ms: number; questions: number; unanswered: number; degraded: number; note: string }
type Q = Extract<SessionEvent, { type: 'question' }>;
export interface SessionReport {
  meta: SessionMeta;
  steps: { id: string; title: string; ms: number; degraded: boolean; skipped: boolean }[];
  questions: Q[];
  /** questions nobody could answer on the spot */
  followUps: string[];
  notices: { level: string; text: string }[];
  heals: { stepId: string; action: number; suggestion: unknown; desc: string }[];
  summary?: { interests: string[]; concerns: string[]; next: string[]; text: string };
}

export class SessionStore {
  private dir: string; private file = ''; private cur: SessionMeta | null = null; private ended = false; private chain: Promise<unknown> = Promise.resolve();
  constructor(dir: string) { this.dir = dir; }
  /** Records everything the player does until the returned function is called. `onSaved`: the demo is over, or something was asked afterwards. */
  attach(player: DemoPlayer, customer: () => string, onSaved?: (id: string) => void, onStart?: (id: string) => void) {
    return player.onEvent((e) => {
      if (e.type === 'start') {
        const d = new Date(e.at), p = (n: number) => String(n).padStart(2, '0');
        const id = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${e.scriptId}`;
        this.file = join(this.dir, id + '.jsonl');
        this.cur = { id, at: e.at, title: e.title, packId: e.packId, scriptId: e.scriptId, mode: e.mode, customer: customer(), ms: 0, questions: 0, unanswered: 0, degraded: 0, note: '' };
      }
      if (e.type === 'start') { this.ended = false; onStart?.(this.cur!.id); }
      const file = this.file, cur = this.cur;
      if (!cur) return;
      this.chain = this.chain.then(() => mkdir(this.dir, { recursive: true })).then(() => appendFile(file, JSON.stringify(e) + '\n')).catch(() => { /* a full disk must not stop the demo */ });
      if (e.type === 'question') { cur.questions++; if (['unknown', 'error'].includes(e.kind)) cur.unanswered++; }
      if (e.type === 'step-done' && e.degraded) cur.degraded++;
      if (!this.ended) cur.ms = e.t;                             // questions asked after the end belong to the record, the waiting in between does not
      const over = this.ended || e.type === 'end'; this.ended = over;
      // from the start on: a demo cut off by a power cut is a record too
      if (['start', 'step-done', 'question', 'end'].includes(e.type)) this.chain = this.chain.then(() => writeFile(join(this.dir, cur.id + '.json'), JSON.stringify(cur))).then(() => { if (over && e.type !== 'start') onSaved?.(cur.id); }).catch(() => {});
    });
  }
  flush() { return this.chain; }
  async list(): Promise<SessionMeta[]> {
    const out: SessionMeta[] = [];
    for (const f of await readdir(this.dir).catch(() => [] as string[])) if (/^[\w-]+\.json$/.test(f)) { const m = await readFile(join(this.dir, f), 'utf8').then((t) => JSON.parse(t) as SessionMeta).catch(() => null); if (m) out.push(m); }
    return out.sort((a, b) => b.at - a.at);
  }
  private path(id: string, ext: string) { if (!/^[\w-]+$/.test(id)) throw new Error('记录编号不对'); return join(this.dir, `${id}.${ext}`); }
  async update(id: string, p: Partial<Pick<SessionMeta, 'customer' | 'note'>>) {
    const f = this.path(id, 'json'); if (this.cur?.id === id) Object.assign(this.cur, p);      // it is written again with the next question
    const done = this.chain.then(async () => { const m = { ...JSON.parse(await readFile(f, 'utf8')), ...p } as SessionMeta; await writeFile(f, JSON.stringify(m)); return m; });
    this.chain = done.catch(() => {}); return done;
  }
  async remove(id: string) { for (const e of ['json', 'jsonl', 'summary.json']) await rm(this.path(id, e), { force: true }); }
  async report(id: string): Promise<SessionReport> {
    const meta = JSON.parse(await readFile(this.path(id, 'json'), 'utf8')) as SessionMeta;
    const ev = (await readFile(this.path(id, 'jsonl'), 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l) as SessionEvent);
    const titles = new Map(ev.flatMap((e) => (e.type === 'step' ? [[e.id, e.title] as const] : [])));
    const questions = ev.filter((e): e is Q => e.type === 'question');
    const summary = await readFile(this.path(id, 'summary.json'), 'utf8').then((t) => JSON.parse(t)).catch(() => undefined);
    return { meta, questions, summary,
      steps: ev.flatMap((e) => (e.type === 'step-done' ? [{ id: e.id, title: titles.get(e.id) ?? e.id, ms: e.ms, degraded: e.degraded, skipped: e.skipped }] : [])),
      followUps: questions.filter((q) => ['unknown', 'error', 'sensitive'].includes(q.kind)).map((q) => q.question),
      notices: ev.flatMap((e) => (e.type === 'notice' && e.level !== 'info' ? [{ level: e.level, text: e.text }] : [])),
      heals: ev.flatMap((e) => (e.type === 'heal' ? [{ stepId: e.stepId, action: e.action, suggestion: e.suggestion, desc: e.desc }] : [])) };
  }
  /** Interests, concerns and next steps, from the questions only: the record holds nothing else the customer said. */
  async summarize(id: string, llm: LlmClient): Promise<NonNullable<SessionReport['summary']>> {
    const r = await this.report(id);
    if (!r.questions.length) return { interests: [], concerns: [], next: [], text: '客户没有提问。' };
    const res = await llm.chat([
      { role: 'system', content: '根据演示时客户的提问，整理一份给销售的跟进要点。只依据给出的内容，不要推测客户没有说过的事。只输出 JSON：{"interests":["关注点"],"concerns":["顾虑"],"next":["建议的下一步"],"text":"两三句话的小结"}' },
      { role: 'user', content: `演示：${r.meta.title}\n看完的步骤：${r.steps.filter((s) => !s.skipped).map((s) => s.title).join('、').slice(0, 1500)}\n\n提问：\n${r.questions.map((q, i) => `${i + 1}. ${q.question}\n   当时的回答：${q.answer.slice(0, 200)}（${q.kind === 'answered' || q.kind === 'fixed' ? '已回答' : '没有答上来'}）`).join('\n')}` },
    ], { temperature: 0.2, maxTokens: 900, json: true });
    const j = parseJson<any>(res.text), list = (x: unknown) => (Array.isArray(x) ? x.map(String).slice(0, 8) : []);
    const s = { interests: list(j.interests), concerns: list(j.concerns), next: list(j.next), text: String(j.text ?? '') };
    await writeFile(this.path(id, 'summary.json'), JSON.stringify(s));
    return s;
  }
}

const min = (ms: number) => `${Math.floor(ms / 60000)} 分 ${Math.round((ms % 60000) / 1000)} 秒`;
export function reportMarkdown(r: SessionReport): string {
  const L: string[] = [], m = r.meta;
  L.push(`# 演示记录：${m.title}`, '', `- 时间：${new Date(m.at).toLocaleString('zh-CN', { hour12: false })}`, `- 客户：${m.customer || '未填写'}`, `- 时长：${min(m.ms)}`, `- 完成 ${r.steps.filter((s) => !s.skipped).length} 步，提问 ${m.questions} 个，待跟进 ${r.followUps.length} 个`);
  if (m.note) L.push(`- 备注：${m.note}`);
  if (r.summary) L.push('', '## 小结', '', r.summary.text, ...(r.summary.interests.length ? ['', '客户关注：', ...r.summary.interests.map((x) => `- ${x}`)] : []), ...(r.summary.concerns.length ? ['', '客户顾虑：', ...r.summary.concerns.map((x) => `- ${x}`)] : []), ...(r.summary.next.length ? ['', '下一步：', ...r.summary.next.map((x) => `- ${x}`)] : []));
  if (r.followUps.length) L.push('', '## 待跟进的问题', '', ...r.followUps.map((q) => `- [ ] ${q}`));
  if (r.questions.length) { L.push('', '## 问答记录'); r.questions.forEach((q, i) => { L.push('', `### ${i + 1}. ${q.question}`, '', q.answer || '（没有回答）'); if (q.sources.length) L.push('', `依据：${[...new Set(q.sources.map((s) => [s.title, ...s.path].join(' › ')))].join('；')}`); }); }
  const bad = r.steps.filter((s) => s.degraded);
  if (bad.length || r.heals.length) L.push('', '## 脚本要修的地方', '', ...bad.map((s) => `- “${s.title}”没有操作成功`), ...r.heals.map((h) => `- 步骤 ${h.stepId} 的第 ${h.action + 1} 个操作位置变了，现在是：${h.desc}`));
  return L.join('\n') + '\n';
}
