/** Private staff meetings are separate from demo records and their team upload queue. */
import type { CodeLook } from '@smartpresales/core/codemap/index';
export type Role = 'presenter' | 'customer' | 'colleague' | 'other';
export const roles: Record<Role,string> = { presenter: '我方主讲', customer: '客户', colleague: '我方同事', other: '其他参会人' };
export type Channel = 'mic' | 'system' | 'manual';
export type CaptureMode = 'text' | 'audio' | 'video';
export interface MeetingOptions {
  title: string; consent: boolean; mic: boolean; system: boolean; transcribe: boolean;
  mode: CaptureMode; sourceId: string; micRole: Role; systemRole: Role;
  /** the product it is about, when no customer is selected */
  pack?: string;
}
export interface Utterance { id: string; at: number; channel: Channel; role: Role; speaker: string; text: string }
export interface PromptOptions { context: boolean; page: boolean }
export interface Advice {
  question: string; text: string; at: number; sources: string[]; used: number; page?: string;
  from?: string; engine: 'local' | 'direct' | 'team'; kind: 'answer' | 'summary';
  /** approved wording, the fixed reply to a delicate topic, written by a model from the documents, or quoted from them */
  basis?: 'fixed' | 'sensitive' | 'model' | 'quote';
  /** offered without being asked for */
  auto?: boolean;
  /** what the program itself says, looked up when the documents say little. For our own people only */
  code?: CodeLook;
}
/** One question and what may be said to it. Only complete ones are kept with the meeting. */
export interface Card {
  id: string; at: number; auto: boolean; question: string; quote: string; turns: string[];
  /** offer: found, but the presenter has to ask for the answer */
  state: 'searching' | 'writing' | 'done' | 'offer';
  /** something approved to say while the rest is being written */
  lead: string; text: string; basis: NonNullable<Advice['basis']>; sources: string[]; page?: string; code?: CodeLook; note: string;
  ms?: { found: number; first: number; total: number };
}
export type CardAction = 'show' | 'pin' | 'close' | 'ignore' | 'stop' | 'again';
export interface AssistStatus {
  on: boolean;
  /** who decides whether a customer's words need an answer */
  judge: 'direct' | 'team' | 'none';
  phase: 'idle' | 'judging' | 'waiting'; note: string;
  cards: Card[]; shown: string; pinned: boolean;
  /** a newer card that waits behind the one being read */
  fresh: string;
}
/** Where the words go. Shown before it is switched on. */
export const assistNotice = (judge: string): string => judge
  ? `开启后，客户每说完一段话，去掉电话、密码等信息的文字会发给${judge}判断要不要帮忙；需要时再请问答模型写建议。录音不外发，建议只有你看得到。`
  : '还没有选判断用的小模型（设置 › 用途分配，有免费的）。开启后只在本机比对标准答案，不会发出客户的话；其他问题点“回答”再处理。';
/** So many pieces of speech waiting to be recognized is worth a word: what is shown is no longer what was just said. */
export const BEHIND = 3;
export function assistText(s: MeetingStatus, elapsed: number): string {
  const a = s.assist;
  if (s.behind >= BEHIND && !s.paused) return `识别慢了，还有 ${s.behind} 段没转成文字`;
  if (!a.on) return '自动辅助已关闭';
  if (s.paused) return '会议暂停中，暂时不听';
  if (a.note) return a.note;
  if (a.phase === 'judging') return '正在判断客户的话';
  if (a.phase === 'waiting') return '在听，等客户说完';
  if (!s.transcribe) return '没开实时转写，只看补录的发言';
  if (!s.lastCustomer && elapsed > 60_000) return '还没听到客户说话，请检查音源和说话人';
  return a.judge === 'none' ? '在听，只提示标准答案' : '在听';
}
export const basisName = (c: Pick<Card, 'basis' | 'state'>): string => c.state !== 'done' ? '' : { fixed: '标准答案', sensitive: '固定口径', model: '按资料整理', quote: '资料原文' }[c.basis];
/** What an answer rests on, for the tag of a card. */
export const groundsOf = (a: { sources: string[]; code?: CodeLook }): string => a.sources.length ? '' : a.code?.state === 'found' ? ' · 程序说明' : a.code?.state === 'next' ? ' · 新版本才有' : ' · 没有依据';
export const codeNote = (c: CodeLook): string => ({
  off: '', denied: '程序说明　你的账号没有这个站点的权限，没有查', timeout: '程序说明　这次没来得及查，可以点“重新回答”再试', none: '程序说明　查过了，也没有相关内容',
  next: `程序说明　只在还没上线的新版本（${c.next ?? ''}）里有`, found: `程序说明　${c.version ?? ''}，已审核`,
})[c.state];
/** Where a sentence comes from: for our own people. */
export const codePlace = (h: CodeLook['hits'][number]): string => [h.page ?? h.item, h.at].join(' · ');
export interface MeetingRecord {
  id: string; title: string; started: number; ended: number; duration: number; mode: CaptureMode;
  mediaBytes: number; turns: Utterance[]; advice: Advice[];
}
export type MeetingBrief = Omit<MeetingRecord,'turns'|'advice'> & { lines: number };
/** begin: somebody agreed, on the floating controls, to have the rest of this talk written down */
export type MeetingCommand = 'answer' | 'pause' | 'finish' | 'flush' | 'quit' | 'open' | 'begin';
export interface MeetingStatus {
  id: string; paused: boolean; started: number; pausedAt: number; pausedMs: number;
  transcribe: boolean; mode: CaptureMode; busy: boolean; context: boolean; page: boolean;
  /** pieces of speech not yet recognized */
  behind: number;
  lastCustomer: string; result: Advice | null; issue: string; assist: AssistStatus;
}
export interface MeetingQuestion extends PromptOptions { question?: string; quick?: boolean; summary?: boolean; turn?: string; /** write this card's answer anew */ card?: string }
export function timeCode(ms: number) {
  const n = Math.max(0, Math.floor(ms / 1000)), two = (v: number) => String(v).padStart(2, '0');
  return (n >= 3600 ? two(Math.floor(n / 3600)) + ':' : '') + two(Math.floor(n / 60) % 60) + ':' + two(n % 60);
}
export const durationOf = (s: MeetingStatus) => Math.max(0, (s.pausedAt || Date.now()) - s.started - s.pausedMs);
export const roleName = (t: Utterance) => roles[t.role] + (t.speaker ? ' · ' + t.speaker : '');
export function lastCustomer(turns: Utterance[]) {
  // An acknowledgement or the presenter's own answer should not become the next customer question.
  for (let i = turns.length - 1; i >= Math.max(0, turns.length - 16); i--) {
    const turn = turns[i]!;
    if (turn.role !== 'customer') continue;
    const text = turn.text.replace(/[\s，。！、,.!？?]/g, '');
    if (text.length > 1 && !/^(好[的啊吧]?|嗯+|是的|行|对[的对]*|明白了?|了解了?|没问题|可以了?|谢谢(您|你)?|知道了|收到|OK)$/i.test(text)) return turn;
  }
}
/** Hide credentials and direct identifiers before turning a transcript into model input. */
export function forModel(value: string) {
  return value.replace(/https?:\/\/\S+|\/k\/[^\s]+/ig,'[链接]')
    .replace(/(?:\b(?:sk-|Bearer\s+|ghp_|AKIA)[a-z0-9._~-]{6,}|[a-z\d_-]{32,})/ig,'[密钥]')
    .replace(/(?:密码|口令|验证码|密钥|令牌|密码是|password|token|api[-_ ]?key)\s*[:：=是]?\s*[^，。；\n]+/ig,'[敏感信息]')
    .replace(/[\w.+-]+@[\w.-]+\.\w+|(?<!\d)1[3-9]\d{9}(?!\d)|(?<!\d)\d{17}[\dX](?!\d)/gi,'[联系方式]')
    .replace(/[\u0000-\u001f<>]/g, ' ').trim();
}
export function meetingPrompt(turns: Utterance[], opts: MeetingQuestion) {
  const target = opts.turn ? turns.find(t => t.id === opts.turn) : opts.quick ? lastCustomer(turns) : undefined;
  if ((opts.turn || opts.quick) && !target) throw new Error('还没有可回答的客户发言，请核对说话人或手动补录');
  const q = opts.summary ? '整理会议要点、客户关切、待确认事项、下一步及明确的负责人。没有说过的内容请标为待确认。' : forModel(target?.text || opts.question || '').slice(0,1000);
  if (!q) throw new Error('请填写问题');
  const sequence = target ? turns.slice(0, turns.indexOf(target) + 1) : turns;
  const bytes = opts.summary ? 12000 : 2400, selected: string[] = [];
  if (opts.context || opts.summary) {
    let size = 0;
    for (const t of sequence.slice(opts.summary ? 0 : -16).reverse()) {
      const line = timeCode(t.at) + ' ' + roles[t.role] + '　' + forModel(t.text).slice(0,520);
      if (line.length + size > bytes) break;
      selected.unshift(line); size += line.length;
    }
  }
  return { question: q, prior: selected, from: target ? timeCode(target.at) + ' ' + roles[target.role] : '', partial: !!opts.summary && selected.length < turns.length };
}
/** What somebody of ours still has to answer after the visit: prices and dates, and what the documents do not say. */
export function followUps(m: Pick<MeetingRecord, 'advice'>): { at: number; question: string; why: string }[] {
  const out = new Map<string, { at: number; question: string; why: string }>();
  for (const a of m.advice) {
    if (a.kind !== 'answer') continue;
    const why = a.basis === 'sensitive' ? '要由商务或负责人答复' : a.code?.state === 'next' ? '新版本才有，核实上线安排再答复'
      : a.basis === 'model' && a.code?.state !== 'found' && !a.sources.some((s) => s !== a.page) ? '资料里没有依据，回去核实' : '';
    // asked again and answered from the documents: settled
    if (why) out.set(a.question, { at: a.at, question: a.question, why }); else out.delete(a.question);
  }
  return [...out.values()].sort((a, b) => a.at - b.at);
}
/** The transcript. What was suggested to our own side is only added for our own use. */
export function asMarkdown(m: MeetingRecord, internal = false) {
  const clean = (s: string) => s.replace(/[\r\n]+/g,' ').replace(/[\\*_\x60<>\[\]#]/g,'\\$&');
  const lines = ['# ' + clean(m.title), '', new Date(m.started).toLocaleString('zh-CN') + '　' + timeCode(m.duration), '', '## 会议转写', ''];
  for (const t of m.turns) lines.push('**' + timeCode(t.at) + '　' + clean(roleName(t)) + '**　' + clean(t.text), '');
  if (!internal) return lines.join('\n');
  const open = followUps(m);
  if (open.length) lines.push('## 会后跟进', '', ...open.map((x) => '- ' + timeCode(x.at) + '　' + clean(x.question) + '（' + x.why + '）'), '');
  if (m.advice.length) lines.push('## 内部参考 · AI 生成，未经参会人确认', '');
  for (const a of m.advice) lines.push('### ' + timeCode(a.at) + '　' + (a.kind === 'summary' ? '会议小结' : clean(a.question)), '', clean(a.text), '', ...(a.sources.length ? ['参考资料　' + clean(a.sources.join('、')), ''] : []),
    ...(a.code?.hits.length ? [clean(codeNote(a.code)), '', ...a.code.hits.map((h) => '- ' + clean(h.t) + '（' + clean(codePlace(h)) + '）'), ''] : []));
  return lines.join('\n');
}
