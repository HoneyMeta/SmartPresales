// Staff-only controller. The renderer owns media tracks. Only this process selects a scope,
// persists WebM parts, runs local ASR and decides which text may accompany a question.
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Runtime } from './runtime.ts';
import { MeetingStore, staffScope } from './meeting-store.ts';
import { approved, writeAnswer, type Written } from './meeting-answer.ts';
import { Assist } from './meeting-assist.ts';
import { durationOf, forModel, lastCustomer, meetingPrompt, roles, timeCode, type Advice, type CardAction, type Channel, type MeetingOptions, type MeetingQuestion, type MeetingRecord, type MeetingStatus, type PromptOptions, type Role, type Utterance } from '../shared/meeting.ts';

export interface RunningMeeting {
  store: MeetingStore; record: MeetingRecord; options: MeetingOptions; state: MeetingStatus;
  pending: Promise<void>; abort: AbortController | null; writable: boolean;
  assist: Assist;
  /** what our narration said lately */
  spoken: string[];
  timer?: ReturnType<typeof setTimeout>;
}
const validRole = (role: Role) => Object.hasOwn(roles, role);
const plain = (text: string, limit: number) => typeof text === 'string' ? text.replace(/[\r\n\0]+/g,' ').trim().slice(0,limit) : '';

export class MeetingDesk {
  private live: RunningMeeting | null = null;
  private permit: { id: string; expires: number; system: boolean; screen: string } | null = null;
  private rt: Runtime;
  private root: string;
  constructor(rt: Runtime, root: string) { this.rt = rt; this.root = root; }
  get active() { return !!this.live; }
  get scope() {
    const a = this.rt.selected;
    return staffScope(this.rt.team.view(), a?.customerId, a?.siteId);
  }
  store() { return new MeetingStore(join(this.root, 'meetings'), this.scope); }
  require(id?: string) {
    const live = this.live;
    if (!live || live.store.scope !== this.scope || (id !== undefined && live.record.id !== id)) throw new Error('当前账号没有这场进行中的会议');
    return live;
  }
  status() { this.store(); return this.live ? this.require().state : null; }
  checkAccess() {
    if (!this.live) return;
    try { this.require(); } catch { this.invalidate(); }
  }
  invalidate() {
    const live = this.live;
    this.permit = null;
    this.live = null;
    if (!live) return;
    live.abort?.abort(); live.assist.halt(); clearTimeout(live.timer);
    live.record.duration = durationOf(live.state);
    live.record.ended = Date.now();
    void live.pending.catch(() => {}).then(() => live.store.persist(live.record)).catch(() => {});
    this.rt.emit('meeting', null);
  }
  private emit(live: RunningMeeting) {
    clearTimeout(live.timer); live.timer = undefined;
    if (this.live === live) this.rt.emit('meeting', live.state);
  }
  /** While an answer is being written many small pieces arrive: the windows are told about twelve times a second. */
  private soon(live: RunningMeeting) { live.timer ??= setTimeout(() => this.emit(live), 80); }
  private save(live: RunningMeeting) {
    live.record.duration = durationOf(live.state);
    live.store.persist(live.record);
    live.state.lastCustomer = lastCustomer(live.record.turns)?.text.slice(0,160) ?? '';
    this.emit(live);
  }
  async start(o: MeetingOptions, prefs: PromptOptions) {
    const store = this.store();
    if (this.live) throw new Error('请先结束当前会议');
    if (!this.rt.selected) this.rt.soloPack = o.pack ?? '';
    if (o.consent !== true) throw new Error('请先征得参会者同意');
    if (!['text','audio','video'].includes(o.mode) || !validRole(o.micRole) || !validRole(o.systemRole)
        || [o.transcribe,o.mic,o.system].some(x => typeof x !== 'boolean')) throw new Error('会议设置有误');
    if (o.mode === 'video' && (this.rt.selected?.browseOnly || !/^(screen|window):\d+:\d+$/.test(o.sourceId))) throw new Error('请选择允许录制的窗口或屏幕');
    if (o.mode === 'text' && !o.transcribe && (o.mic || o.system)) throw new Error('手动记录无需采集音源');
    if (o.transcribe && !o.mic && !o.system) throw new Error('请选择转写音源');
    if (o.mode === 'audio' && !o.mic && !o.system) throw new Error('请选择录音音源');
    if (o.transcribe && !(await this.rt.voices.localRecognition())) throw new Error('请先下载本地语音识别模型，或关闭实时转写后使用手动记录');
    if (store.scope !== this.scope || this.live) throw new Error('会议状态已变化，请重试');
    const record = store.create(plain(o.title,90), o.mode);
    const state: MeetingStatus = { id: record.id, started: record.started, paused: false, pausedAt: 0, pausedMs: 0,
      transcribe: o.transcribe, mode: o.mode, busy: false, page: prefs.page === true, context: prefs.context === true, behind: 0, lastCustomer: '', result: null, issue: '', assist: null! };
    const live: RunningMeeting = this.live = { store, record, options: o, state, pending: Promise.resolve(), abort: null, writable: true, assist: null!, spoken: [] };
    live.assist = this.assistant(live); state.assist = live.assist.state;
    if (o.system || o.mode === 'video') this.permit = { id: record.id, expires: Date.now() + 25000, system: o.system, screen: o.mode === 'video' ? o.sourceId : '' };
    this.emit(live);
    // so that the first question of the customer does not wait for the models
    const pack = this.rt.meetingPack; if (pack && this.rt.packs.allows(pack)) this.rt.warm(pack, false);
    return state;
  }
  canCapture() {
    try { return Boolean(this.permit && this.permit.expires > Date.now() && this.require(this.permit.id)); }
    catch { return false; }
  }
  claimCapture() {
    if (!this.canCapture()) return null;
    const grant = this.permit; this.permit = null; return grant;
  }
  setPrefs(id: string, p: PromptOptions) {
    const live = this.require(id);
    live.state.context = p.context === true; live.state.page = p.page === true;
    // Do not publish a pending answer generated with broader permissions.
    live.abort?.abort(); live.state.result = null; live.state.issue = '';
    live.assist.reset();
    this.emit(live);
  }
  // ───────────── automatic help ─────────────
  private assistant(live: RunningMeeting): Assist {
    const { record, state, store } = live;
    const still = () => { if (this.live !== live || this.scope !== store.scope) throw new Error('已取消'); };
    return new Assist({
      judge: () => this.rt.judge()?.judge ?? null,
      approved: (text, signal) => approved(this.rt, text, signal),
      // not one earlier word goes along while the meeting's context is switched off
      prior: (ids) => !state.context ? [] : record.turns.filter((t) => !ids.includes(t.id)).slice(-3).map((t) => (t.role === 'customer' ? '客户' : roles[t.role]) + '：' + forModel(t.text).slice(-160)),
      own: () => this.narration(live),
      at: () => durationOf(state), busy: () => state.busy,
      write: (card, o) => {
        still();
        const last = record.turns.findLast((t) => card.turns.includes(t.id)), until = last ? record.turns.slice(0, record.turns.indexOf(last) + 1) : record.turns;
        const p = meetingPrompt(until, { question: card.question, context: state.context, page: state.page });
        return writeAnswer(this.rt, { question: p.question, quote: card.quote, from: '客户', prior: p.prior, page: state.page, still, ...o });
      },
      keep: (card, w) => {
        if (this.live !== live) return;
        record.advice.push(this.advice(w, { at: card.at, question: card.question, kind: 'answer', auto: card.auto, from: card.auto ? timeCode(card.at) + ' 自动辅助' : undefined, used: w.engine === 'local' || !state.context ? 0 : Math.min(16, record.turns.length) }));
        live.store.persist(record);
      },
      changed: (soon) => { if (soon) this.soon(live); else this.emit(live); },
    });
  }
  private advice(w: Written, o: Pick<Advice, 'at' | 'question' | 'kind' | 'used'> & Partial<Advice>): Advice { return { ...o, text: w.text, sources: w.sources, page: w.page, engine: w.engine, basis: w.basis, ...(w.code ? { code: w.code } : {}) }; }
  private narration(live: RunningMeeting): string[] {
    const s = this.rt.player?.state, now = s && s.phase !== 'idle' ? [s.step?.say, s.qa?.answer, s.qa?.now] : [];
    for (const t of now) if (t && !live.spoken.includes(t)) live.spoken.push(t);
    return live.spoken = live.spoken.slice(-6);
  }
  /** Off until somebody switches it on, for this meeting only. */
  async setAssist(id: string, on: boolean) {
    const live = this.require(id);
    if (on) await this.rt.findJudge();
    this.require(id);
    live.assist.switch(on === true, on ? this.rt.judge()?.by ?? 'none' : 'none');
  }
  /** The recorder hears somebody begin to speak. */
  voice(id: string, channel: Exclude<Channel, 'manual'>) {
    const live = this.require(id);
    if (!live.state.paused && this.roleOf(live, channel) === 'customer') live.assist.voice();
  }
  private roleOf(live: RunningMeeting, channel: Exclude<Channel, 'manual'>): Role { return channel === 'mic' ? live.options.micRole : live.options.systemRole; }
  async pick(id: string, action: CardAction, card?: string) {
    const live = this.require(id);
    if (action === 'stop' && live.state.busy) { live.abort?.abort(); live.abort = null; live.state.busy = false; this.emit(live); return; }
    if (action !== 'again') { live.assist.pick(action, card); return; }
    const c = live.assist.state.cards.find((x) => x.id === (card ?? live.assist.state.shown));
    if (c) await this.answer(id, { context: live.state.context, page: live.state.page, question: c.question, card: c.id });
  }
  pause(id: string, paused: boolean) {
    const live = this.require(id), s = live.state;
    if (paused !== s.paused) {
      if (paused) s.pausedAt = Date.now();
      else { s.pausedMs += Date.now() - s.pausedAt; s.pausedAt = 0; }
      s.paused = paused; if (paused) live.assist.halt(); this.save(live);
    }
  }
  async part(id: string, bytes: Uint8Array) {
    const live = this.require(id);
    if (!live.writable || live.record.mode === 'text') throw new Error('没有开启会议录制');
    const write = live.pending.then(async () => {
      if (!live.writable) throw new Error('录制已停止');
      await live.store.append(id, bytes, !live.record.mediaBytes);
      live.record.mediaBytes += bytes.byteLength;
    });
    live.pending = write.catch(() => { live.writable = false; });
    await write;
  }
  async finish(id: string, failed = false) {
    const live = this.require(id);
    live.abort?.abort(); live.assist.halt(); this.permit = null; await live.pending;
    this.require(id);
    live.writable = false;
    const record = live.record;
    record.ended = Date.now();
    record.duration = durationOf(live.state);
    if (failed && !record.mediaBytes && !record.turns.length && !record.advice.length) live.store.remove(id);
    else live.store.persist(record);
    this.live = null;
    this.rt.emit('meeting', null);
    return record;
  }
  view(id: string) {
    return this.live?.record.id === id ? this.require(id).record : this.store().open(id);
  }
  delete(id: string) {
    if (this.live?.record.id === id) throw new Error('请先结束会议');
    this.store().remove(id);
  }
  async speech(id: string, channel: Exclude<Channel,'manual'>, at: number, wav: Uint8Array, cut = false) {
    const live = this.require(id);
    if ((channel !== 'mic' && channel !== 'system') || !live.options[channel] || !live.options.transcribe) throw new Error('没有启用这个音源');
    if (!(wav instanceof Uint8Array) || wav.length < 44 || wav.length > 480044 || String.fromCharCode(...wav.slice(0,4)) !== 'RIFF') throw new Error('请使用短音频');
    const role = this.roleOf(live, channel), listening = role === 'customer' && !live.state.paused;
    if (listening) live.assist.recognizing();
    this.narration(live);
    let turn: Utterance | null = null;
    try {
      const recognizer = await this.rt.voices.localRecognition();
      if (!recognizer) throw new Error('本地语音识别模型不可用');
      const pack = this.rt.meetingPack;
      const terms = pack && this.rt.packs.allows(pack) ? this.rt.packs.get(pack).manifest.terms : [];
      const text = (await recognizer.transcribe(wav, { terms })).trim();
      this.require(id);
      if (/[\p{L}\p{N}]/u.test(text)) turn = this.insert(live, { role, text, speaker: '' }, channel, at);
      return turn;
    } finally {
      if (listening && this.live === live && !live.state.paused) live.assist.heard(turn && { id: turn.id, text: forModel(turn.text), cut });
    }
  }
  add(id: string, line: Pick<Utterance,'role'|'speaker'|'text'>) {
    const live = this.require(id), turn = this.insert(live, line, 'manual');
    if (turn.role === 'customer') live.assist.heard({ id: turn.id, text: forModel(turn.text) }, false);
    return turn;
  }
  private insert(live: RunningMeeting, line: Pick<Utterance,'role'|'speaker'|'text'>, channel: Channel, at?: number): Utterance {
    const text = plain(line.text, 1500);
    if (!validRole(line.role) || !text) throw new Error('请填写发言和角色');
    const end = durationOf(live.state), stamp = at !== undefined && Number.isFinite(at) ? Math.max(0, Math.min(at, end)) : end;
    const entry = { id: randomUUID(), at: Math.floor(stamp), role: line.role, speaker: plain(line.speaker,24), channel, text };
    live.record.turns.push(entry); live.record.turns.sort((a,b) => a.at - b.at);
    this.save(live);
    return entry;
  }
  behind(id: string, count: number) {
    const live = this.require(id), n = Number.isFinite(count) ? Math.max(0, Math.min(99, Math.round(count))) : 0;
    if (n !== live.state.behind) { live.state.behind = n; this.emit(live); }
  }
  /** The recorder took one of us for the customer. Said with one click on the floating controls; the suggestion goes with it. */
  notCustomer(id: string) {
    const turn = lastCustomer(this.require(id).record.turns);
    if (turn) this.correct(id, turn.id, { ...turn, role: turn.channel === 'system' ? 'colleague' : 'presenter' });
  }
  correct(id: string, turnId: string, line: Pick<Utterance,'role'|'speaker'|'text'> | null) {
    const record = this.view(id), i = record.turns.findIndex(t => t.id === turnId);
    if (i < 0) throw new Error('没有这条发言');
    if (!line) record.turns.splice(i,1);
    else {
      if (!validRole(line.role) || !plain(line.text,1500)) throw new Error('请填写发言和角色');
      Object.assign(record.turns[i]!, { role: line.role, speaker: plain(line.speaker,24), text: plain(line.text,1500) });
    }
    if (this.live?.record.id === id) {
      const live = this.live, turn = line && record.turns[i]!;
      live.abort?.abort(); live.state.result = null; live.assist.forget(turnId); this.save(live);
      // a line that turns out to be the customer's, just now, is a question like any other
      if (turn && turn.role === 'customer' && durationOf(live.state) - turn.at < 45_000 && !live.state.paused) live.assist.heard({ id: turn.id, text: forModel(turn.text) }, false);
    }
    else this.store().persist(record);
    return record;
  }
  dismiss(result: Advice) {
    const live = this.live;
    if (live && live.state.result === result) { live.state.result = null; this.emit(live); }
  }
  async answer(id: string, options: MeetingQuestion, parent?: AbortSignal) {
    const store = this.store();
    const live = id && this.live?.record.id === id ? this.require(id) : null;
    if (this.live && !live) throw new Error('请先结束当前会议');
    if (!live && id && !options.summary) throw new Error('请选择进行中的会议');
    if (live?.state.busy) throw new Error('上一条提问正在处理');
    const record = id ? this.view(id) : null;
    if (options.summary && !record?.turns.length) throw new Error('还没有可供整理的发言');
    const prefs = { ...options, context: live?.state.context ?? false, page: !!(live?.state.page ?? options.page) };
    // the very sentence is being answered already: wait for that instead of paying twice
    const same = live && !parent ? live.assist.joined(options.turn ?? (options.quick ? lastCustomer(live.record.turns)?.id : undefined)) : null;
    if (live && same) {
      const w = await same.done;
      if (w && this.live === live) { live.state.result = this.advice(w, { at: same.card.at, question: same.card.question, kind: 'answer', used: 0 }); this.emit(live); return live.state.result; }
      this.require(id);
    }
    const ac = new AbortController(), signal = ac.signal;
    const cancel = () => {
      ac.abort();
      if (live?.abort === ac) { live.abort = null; live.state.busy = false; this.emit(live); }
    };
    if (parent?.aborted) throw new Error('已取消');
    parent?.addEventListener('abort', cancel, { once:true });
    const still = () => {
      if (signal.aborted || this.scope !== store.scope || (live && this.live !== live)) throw new Error('已取消');
    };
    if (live) {
      live.abort = ac; live.state.busy = true; live.state.issue = ''; live.state.result = null;
      this.emit(live);
    }
    let card: ReturnType<Assist['manual']> | undefined;
    try {
      const prompt = meetingPrompt(record?.turns ?? [], prefs), target = options.turn ?? (options.quick ? lastCustomer(record?.turns ?? [])?.id : undefined);
      const again = options.card ? live?.assist.state.cards.find((c) => c.id === options.card) : undefined;
      if (live && !options.summary) card = live.assist.manual(prompt.question, again?.quote ?? (target ? prompt.question : ''), again?.turns ?? (target ? [target] : []), again);
      const w = await writeAnswer(this.rt, { ...prompt, summary: options.summary, page: prefs.page, still, signal, show: card?.show });
      still();
      const result = this.advice(w, { at: live ? durationOf(live.state) : record?.duration ?? 0, question: prompt.question, kind: options.summary ? 'summary' : 'answer',
        used: w.engine === 'local' ? 0 : prompt.prior.length, from: prompt.from });
      if (record) {
        // A deleted or corrected archived record must never be restored by a delayed response.
        if (!live) {
          const latest = store.open(id);
          if (JSON.stringify(latest.turns) !== JSON.stringify(record.turns)) throw new Error('记录已调整，请重新生成');
          latest.advice.push(result); store.persist(latest);
        } else { record.advice.push(result); live.state.result = result; card?.done(w); this.save(live); }
      }
      return result;
    } catch (err) {
      if (live && !signal.aborted) live.state.issue = this.rt.store.clean((err as Error).message).slice(0,160);
      card?.drop();
      throw err;
    } finally {
      parent?.removeEventListener('abort', cancel);
      if (live?.abort === ac) { live.abort = null; live.state.busy = false; this.emit(live); live.assist.next(); }
    }
  }
}
