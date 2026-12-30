// Plays a demo script: performs each step in the browser while talking, with subtitles and highlights in time with the voice;
// pauses for questions and carries on where it stopped. One loop owns the browser; everything else (console, hotkeys, phone,
// a person clicking in the page) only sets flags it looks at.
import type { BrowserDriver, SubtitleStyle } from '../browser/types.ts';
import { redactEntry, remoteSite } from '../browser/network.ts';
import type { LlmClient } from '../llm/types.ts';
import { allSteps, toLocators, type Action, type Condition, type DemoScript, type Locator, type Pack, type Step, type Target } from '../pack/schema.ts';
import { allowedHosts } from '../pack/load.ts';
import { bestQuote } from '../rag/answer/verify.ts';
import { splitSentences as sentencesOf } from '../rag/text.ts';
import type { Answer, Answerer } from '../rag/types.ts';
import { estimateMs, splitCues, splitSentences } from '../speech/text.ts';
import type { Clip, Cue } from '../speech/types.ts';
import type { SpeechService } from '../speech/service.ts';
import { builtinVars, done, fillTarget, openPage, perform, type PerformContext, type Vars } from './actions.ts';
import { refersToPage, type PageEvidence } from '../browser/page-evidence.ts';
import { placesFor, showAnswer, type LiveLine } from './live.ts';
import type { AudioOut, FlatStep, Mode, Notice, Playback, PlayerState, SessionEvent } from './types.ts';

export interface PlayerSettings {
  subtitles: boolean;
  subtitleStyle: SubtitleStyle;
  /** a person clicking or typing in the demo page pauses an automatic demo */
  pauseOnUserInput: boolean;
  /** carry on by itself after an answer; otherwise wait for the presenter */
  resumeAfterAnswer: boolean;
  /** pause between steps, ms */
  gapMs: number;
  /** show the question and the answer on the demo page */
  answerCard: boolean;
  /** how fast every voice is played; 1 = as it was made. Applied while playing: nothing has to be made again */
  rate: number;
  /** answer by operating the software and talking about what it shows, instead of only talking */
  liveAnswers: boolean;
}
export const defaultPlayerSettings: PlayerSettings = { subtitles: true, subtitleStyle: { size: 'medium', position: 'bottom' }, pauseOnUserInput: true, resumeAfterAnswer: false, gapMs: 500, rate: 1.2, answerCard: true, liveAnswers: true };

export interface PlayerDeps {
  browser: BrowserDriver;
  speech: SpeechService;
  /** voice for answers when it differs from the narration (a faster, cheaper one) */
  answerSpeech?: SpeechService;
  audio: AudioOut;
  /** null: questions get the fixed "will get back to you" reply */
  answerer: Answerer | null;
  /** used to find moved elements */
  llm: LlmClient | null;
  /** answers by showing; null: answers are only spoken */
  guide?: LlmClient | null;
  /** Private deployments: local menu highlights only. Neither recovery nor live Q&A may send page contents to a model. */
  documentsOnly?: boolean;
  /** The main process checks the active assignment, host and permitted labels. */
  readPage?: (q: string, signal: AbortSignal) => Promise<PageEvidence | undefined>;
  /** Presenter notes must not be spoken or inserted into the shared browser. */
  privateReplies?: boolean;
  settings: () => PlayerSettings;
  /** reads an image under the pack's assets/ as a data URL */
  image?: (packDir: string, name: string) => Promise<string>;
}
export interface StartOptions { mode?: Mode; from?: string; /** play only these sections */ sections?: string[]; /** address of the demo instance on this computer */ baseUrl?: string; vars?: Vars; /** the page in the demo tab has just been opened: a script that starts there does not load it a second time */ opened?: boolean }

const idle: PlayerState = { phase: 'idle', mode: 'auto', packId: '', scriptId: '', title: '', index: 0, total: 0, section: '', step: null, next: null, pointIndex: -1, subtitle: '', actionPending: false, degraded: false, startedAt: 0, remainingMs: 0, notice: null, qa: null, held: false };
class Interrupted extends Error {}

/** Said when an answer takes longer than a moment, so that the customer knows the question was heard. In turns, not always the same. */
export const FILLERS = ['嗯，我看一下啊。', '这个我查一下。', '稍等，我找给您看。'];
const FILLER_AFTER = 700;
/** How long the customer waits for the voice of an answer before the one built into the computer speaks. */
const PATIENCE = 3000;

/** Narration as spoken: the text, then the key points when the script reads them out. */
export const narration = (s: Step, readPoints = false) => [s.say, ...(readPoints ? s.points.map((p) => (/[。！？!?；;…]$/.test(p.text) ? p.text : p.text + '。')) : [])].filter(Boolean).join('\n');

/** Time a highlight needs to be seen, and time without one that nobody minds, in ms of the talk. */
const SEEN = 1800, BLANK = 700;
/** Where a page says what it is, when neither the step nor the pack names a place. */
const HEADINGS: Target = ['main h1', { role: 'heading', within: { role: 'main' } }, 'h1', { role: 'main' }];
const DIALOG: Locator = { css: '[role=dialog], [role=alertdialog]' };
/** The elements a condition wants to see. */
const wanted = (c?: Condition): Locator[] => (!c ? [] : [...(c.visible ? toLocators(c.visible) : []), ...(c.all ?? []).flatMap(wanted), ...(c.any ?? []).flatMap(wanted)]);
const rings = (a?: Action) => a?.do === 'highlight';
/** How many actions come before the first one that waits: for its sentence, or for the highlight before it to have been seen. */
const leading = (step: Step) => { const n = step.actions.findIndex((a, i) => a.at !== undefined || (rings(a) && rings(step.actions[i - 1]))); return n < 0 ? step.actions.length : n; };
/** When each timed action and key point is due, in ms from the start of the clip. */
export function timeline(step: Step, cues: Cue[], ms: number, readPoints = false): { at: number; action?: number; point?: number }[] {
  const out: { at: number; action?: number; point?: number }[] = [];
  const sentences = splitSentences(step.say), own = splitCues(step.say).length;
  const sentenceStart = (n: number) => cues[splitCues(sentences.slice(0, n).join('\n')).length]?.start ?? ms;
  // in the order they are written: nothing overtakes the action before it
  let after = 0;
  const first = leading(step);
  if (step.timing === 'with') {
    step.actions.slice(first).forEach((a, i) => {
      if (a.at !== undefined) after = Math.max(after, typeof a.at === 'string' ? (Math.min(100, parseInt(a.at)) / 100) * ms : sentenceStart(a.at));
      out.push({ at: after, action: first + i });
    });
    share(step, first, out, cues, ms, sentences.map((_, n) => sentenceStart(n)));
  }
  const n = step.points.length;
  if (readPoints) {
    let c = own;
    step.points.forEach((p, i) => { out.push({ at: cues[c]?.start ?? ms, point: i }); c += splitCues(p.text).length; });
  } else {
    // shared out over the talk, moved to the start of the nearest subtitle line
    const lead = Math.min(1500, ms * 0.12);
    for (let i = 0; i < n; i++) {
      const t = lead + ((ms - lead) * i) / n, near = cues.map((c) => c.start).filter((s) => Math.abs(s - t) < (ms / n) * 0.45).sort((a, b) => Math.abs(a - t) - Math.abs(b - t))[0];
      out.push({ at: near ?? t, point: i });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Several highlights for one sentence take turns while it is spoken: all at once, only the last would ever be seen. */
function share(step: Step, first: number, out: { at: number; action?: number }[], cues: Cue[], ms: number, starts: number[]) {
  for (let i = 0; i < out.length;) {
    const from = out[i]!.at, before = i === 0 && from === 0 && rings(step.actions[first - 1]) ? 1 : 0;       // one is there from the beginning
    let n = i; while (n < out.length && out[n]!.at === from && rings(step.actions[out[n]!.action!])) n++;
    const many = n - i + before; if (many < 2) { i = Math.max(n, i + 1); continue; }
    const next = out.slice(n).find((x) => x.at > from)?.at ?? ms, sentence = starts.find((s) => s > from + 1) ?? ms;
    const end = Math.max(sentence, Math.min(next, from + many * SEEN)), slot = (end - from) / many;
    for (let k = i; k < n; k++) {
      const t = from + slot * (k - i + before), near = cues.map((c) => c.start).filter((s) => s > from && s < end && Math.abs(s - t) < slot * 0.4).sort((a, b) => Math.abs(a - t) - Math.abs(b - t))[0];
      out[k]!.at = k === i && !before ? from : near ?? t;
    }
    // what was to follow the last of them still does, and not at once
    for (let k = n; k < out.length && out[k]!.at < end; k++) out[k]!.at = end;
    i = n;
  }
}

const changesPage = (a: Action) => !['highlight', 'unhighlight', 'wait', 'fetch'].includes(a.do);

const BUSY = '这一步还在操作，做完再点“下一步”';

export class DemoPlayer {
  state: PlayerState = { ...idle };
  private d: PlayerDeps;
  private pack: Pack | null = null;
  private script: DemoScript | null = null;
  private steps: FlatStep[] = [];
  private i = 0;
  private vars: Vars = {};
  private baseUrl = '';
  private doneWrites = new Set<string>();
  /** aborted to leave the current step: jump, stop */
  private stepAc = new AbortController();
  private jumpTo: number | null = null;
  private stopped = true;
  private loopDone: Promise<void> = Promise.resolve();
  private playback: Playback | null = null;
  private clip: Clip | null = null;
  private posMs = 0;
  private paused = false;
  private pausedUrl = '';
  /** the browser went away; `page` is what it showed until then */
  private lost = false; private page = '';
  private resumeWaiters: (() => void)[] = [];
  private goOn: (() => void) | null = null;
  private answerAc: AbortController | null = null;
  private questionSeq = 0;
  private typing = false;
  /** actions of this step that have been performed, for putting the page back after an interruption */
  private doneActions: { index: number; action: Action }[] = [];
  private opened = '';
  private known = new Map<string, number>();                  // real clip lengths by step
  private t0 = 0;
  private busyActing = 0;
  /** what is circled in this step, to be drawn again after an interruption; null: nothing */
  private ring: { target: Target; caption?: string; style?: 'ring' | 'spotlight' } | null = null;
  private ringRun = 0;
  private stateCbs = new Set<(s: PlayerState) => void>();
  private eventCbs = new Set<(e: SessionEvent) => void>();
  private off: (() => void)[] = [];

  constructor(deps: PlayerDeps) {
    this.d = deps;
    this.off.push(
      deps.browser.on('status', (s) => { if (!s.connected) this.lost = !this.stopped; else if (!this.lost && s.tab) this.page = s.tab.url; }),
      deps.browser.on('hotkey', (e) => { if (e.name === 'pause') this.toggle(); else if (e.name === 'next') this.next(); else if (e.name === 'prev') this.prev(); else void this.stopControl(); }),
      deps.browser.on('userInput', () => { if (this.state.phase === 'answering' && this.state.qa?.live && this.state.qa.busy && !this.held && this.d.settings().pauseOnUserInput) { this.hold(true); this.note('info', '检测到有人在操作页面，已暂停。点“继续”接着讲。'); return; } if (this.state.phase === 'running' && this.state.mode === 'auto' && this.d.settings().pauseOnUserInput) { this.pause('有人在操作页面'); this.note('info', '检测到有人在操作页面，已暂停。点“继续”会回到刚才的位置。'); } }),
    );
  }
  onState(cb: (s: PlayerState) => void) { this.stateCbs.add(cb); return () => { this.stateCbs.delete(cb); }; }
  onEvent(cb: (e: SessionEvent) => void) { this.eventCbs.add(cb); return () => { this.eventCbs.delete(cb); }; }
  dispose() { this.off.forEach((f) => f()); void this.stop(); }

  private show(p: Partial<PlayerState>) { this.state = { ...this.state, ...p }; for (const cb of this.stateCbs) cb(this.state); }
  /** From within the demo. What is still winding down after a stop has nothing to say any more. */
  private set(p: Partial<PlayerState>) { if (!this.closed) this.show(p); }
  private closed = true; private ending: Promise<void> = Promise.resolve();
  private log(e: any) { const x = { t: Math.round(performance.now() - this.t0), ...e } as SessionEvent; for (const cb of this.eventCbs) cb(x); }
  /** Something the presenter should know that happened outside of the player. Shown with the demo and kept in its record; nothing when there is none. */
  remark(level: Notice['level'], text: string) { if (this.pack) this.note(level, text); }
  private note(level: Notice['level'], message: string) { const stepId = this.state.step?.id, text = redactEntry(message); this.set({ notice: { level, text, stepId, at: Date.now() } }); this.log({ type: 'notice', level, text, stepId }); }
  get active() { return !this.stopped || this.state.phase === 'answering'; }

  // ───────────── control ─────────────
  async start(pack: Pack, scriptId: string, opts: StartOptions = {}): Promise<void> {
    const announced = this.stopped && this.state.phase === 'preparing';
    if (announced) await this.ending; else await this.stop();                      // announced beforehand: the console keeps showing it
    if (announced && this.withdrawn()) throw new Error('已取消');
    const script = pack.scripts.find((s) => s.id === scriptId);
    if (!script) throw new Error(`找不到脚本：${scriptId}`);
    const steps = allSteps(script).filter((s) => !opts.sections?.length || opts.sections.includes(s.section.id));
    if (!steps.length) throw new Error('没有可以演示的步骤');
    this.pack = pack; this.script = script; this.steps = steps;
    this.i = Math.max(0, steps.findIndex((s) => s.step.id === opts.from));
    this.baseUrl = opts.baseUrl || pack.manifest.baseUrl;
    this.vars = { ...builtinVars(), ...script.vars, ...opts.vars };
    this.doneWrites.clear(); this.known.clear(); this.history = []; this.stopped = false; this.closed = false; this.paused = false; this.lost = false; this.jumpTo = null; this.t0 = performance.now();
    this.opened = opts.opened ? this.d.browser.status().tab?.url ?? '' : '';
    this.d.browser.allowHosts(allowedHosts(pack, this.baseUrl));
    this.set({ ...idle, phase: 'preparing', mode: opts.mode ?? 'auto', packId: pack.manifest.id, scriptId, title: script.title, total: steps.length, startedAt: Date.now() });
    this.log({ type: 'start', packId: pack.manifest.id, scriptId, title: script.title, mode: this.state.mode, at: Date.now(), steps: steps.length });
    this.loopDone = this.loop().catch((e) => { if (this.closed) { this.log({ type: 'end', reason: 'stopped', covered: this.i }); return; } this.stopped = true; this.note('error', `演示中断：${(e as Error).message}`); this.set({ phase: 'error' }); this.log({ type: 'end', reason: 'error', covered: this.i }); });
  }
  /** Resolves when the script has ended, was stopped, or failed. */
  finished() { return this.loopDone; }

  /** The demo is being prepared: the browser starts, the product signs in. stop() in the meantime leaves the phase, which tells the caller. */
  announce(pack: Pack, scriptId: string) { this.show({ ...idle, phase: 'preparing', packId: pack.manifest.id, scriptId, title: pack.scripts.find((s) => s.id === scriptId)?.title ?? '' }); }
  withdraw() { if (this.stopped && this.state.phase === 'preparing') this.show({ ...idle }); }
  private withdrawn() { return this.state.phase !== 'preparing'; }

  /** Keep lifecycle stop() unconditional. A presenter first dismisses the question that is actually on screen. */
  async stopControl(expectedId?: number) {
    const current = this.state.interruption;
    // Delayed input from a floating window or a phone must not end the show or stop a newer answer.
    if (expectedId !== undefined && expectedId !== current?.id) return;
    if (current) return this.returnFromQuestion();
    return this.stop();
  }

  /** Focusing the question field is an automatic pause, unlike a deliberate pause before asking. */
  pauseForQuestion() {
    if (this.state.phase !== 'running' || this.state.mode !== 'auto' || this.paused) return;
    this.pause('输入提问'); this.typing = true;
  }

  private abortReply() {
    const ac = this.answerAc;
    this.answerAc = null;
    ac?.abort();
    this.answerPb = null;
    this.hold(false);
  }

  private beginQuestion(source: NonNullable<PlayerState['interruption']>['source']) {
    const before = this.state.interruption ? this.askedIn : this.typing ? 'running' : this.state.phase;
    const live = !this.stopped && before !== 'finished', after = this.stopped && before === 'finished' && !!this.pack;
    this.askedIn = before; this.typing = false;
    this.abortReply();
    const ac = this.answerAc = new AbortController();
    if (live && !this.paused && before !== 'waiting') this.pause('提问');
    if (live || after) {
      if (this.state.interruption) void this.d.browser.card(null).catch(() => {});
      this.set({ phase: 'answering', interruption: { id: ++this.questionSeq, source }, qa: null, notice: null });
    }
    return { ac, before, live, after };
  }

  /** The microphone and a private meeting prompt share the same return point, never the public answer card. */
  beginPrompt(source: 'meeting' | 'voice') {
    if (this.stopped && this.state.phase !== 'finished' || this.state.phase === 'preparing') return;
    const { ac } = this.beginQuestion(source);
    return { signal: ac.signal, id: this.state.interruption!.id };
  }

  finishPrompt(id: number, keep = false) {
    const x = this.state.interruption;
    if (!x || x.id !== id || x.source === 'answer' || this.state.phase !== 'answering') return;
    if (!keep) { void this.returnFromQuestion(); return; }
    this.hold(false);
    this.set({ phase: this.restingPhase() });
  }

  private restingPhase() {
    return this.askedIn === 'finished' ? 'finished' : this.askedIn === 'waiting' ? 'waiting' : 'paused';
  }

  private async returnFromQuestion(forceContinue = false) {
    const question = this.state.interruption;
    if (!question) return;
    const phase = this.restingPhase(), playing = this.askedIn === 'running';
    const showing = this.state.qa?.live, step = this.stepAc.signal;
    this.abortReply();
    this.set({ phase, interruption: undefined, qa: null, held: false, notice: null });
    // Cancel only the answer's live walk-through, never actions belonging to the underlying script.
    if (showing) void this.d.browser.cancel().catch(() => {});
    const stillHere = () => !step.aborted && this.questionSeq === question.id && this.state.phase === phase;
    if (phase === 'paused' && (playing || forceContinue)) {
      await this.resume();
      return;
    }
    await this.d.browser.card(null).catch(() => {});
    if (!stillHere()) return;
    await this.subtitle(phase === 'finished' ? null : this.state.subtitle || null);
    if (!stillHere() || phase === 'finished') return;
    if (showing && phase === 'paused') await this.restorePage(step);
    if (stillHere()) await this.d.browser.highlight(this.ring?.target ?? null, this.ring ?? undefined).catch(() => {});
  }

  /** Silent and gone at once, for whoever is watching. Resolves when the browser is done with what it was in the middle of as well. */
  stop(): Promise<void> {
    if (this.state.phase === 'idle') return this.ending;
    const playing = !this.stopped, preparing = this.stopped && this.state.phase === 'preparing';
    this.abortReply(); this.typing = false;
    this.stopped = true; if (playing) this.leaveStep();
    this.closed = true;
    const clear = () => this.d.browser.clearOverlay().catch(() => {});
    if (!preparing) this.ending = (async () => { await clear(); await this.loopDone; await this.answering; await clear(); })();   // the second one for what was drawn in between
    this.show({ ...idle });
    return this.ending;
  }
  /** Ends the current step at once. */
  private leaveStep() {
    this.typing = false; this.abortReply();
    this.stepAc.abort(); this.playback?.stop();
    if (this.busyActing) void this.d.browser.cancel().catch(() => {});
    this.paused = false; for (const r of this.resumeWaiters.splice(0)) r();
    this.goOn?.();
  }
  pause(why = '') {
    if (this.state.phase === 'answering') { this.hold(true); return; }
    if (this.stopped || this.paused || this.state.phase === 'waiting') return;
    this.paused = true; this.pausedUrl = this.d.browser.status().tab?.url ?? '';
    this.playback?.pause();
    this.set({ phase: 'paused' });
    this.log({ type: 'pause', why });
  }
  async resume() {
    if (this.state.phase === 'answering') return this.returnFromQuestion(true);
    if (this.stopped) return;
    if (!this.paused) return;
    this.typing = false; this.abortReply();
    // Closed and opened again, it shows an empty page: this step from its beginning. Not when it was only the connection.
    if (this.lost && this.state.mode !== 'assist' && this.d.browser.status().tab?.url !== this.page) { this.lost = false; this.set({ notice: null, qa: null, interruption: undefined }); this.go(this.i); return; }
    this.lost = false;
    this.set({ phase: this.state.mode === 'assist' ? 'waiting' : 'running', notice: null, qa: null, interruption: undefined });
    const signal = this.stepAc.signal;
    await this.d.browser.card(null).catch(() => {});
    if (signal.aborted || !this.paused || this.state.interruption) return;
    if (this.state.mode !== 'assist') await this.restorePage(signal);
    if (signal.aborted || !this.paused || this.state.interruption) return;
    // answering a question has taken it away, and so has leaving the page
    if (this.ring) await this.d.browser.highlight(this.ring.target, this.ring).catch(() => {});
    if (signal.aborted || !this.paused || this.state.interruption) return;
    this.paused = false;
    // say the interrupted line again from its beginning
    const cue = this.clip?.cues.filter((c) => c.start <= this.posMs).pop();
    this.playback?.resume(cue?.start);
    if (this.state.subtitle) await this.subtitle(this.state.subtitle);
    for (const r of this.resumeWaiters.splice(0)) r();
    this.log({ type: 'resume' });
  }
  /** Stops an answer where it is, voice and mouse, and lets it go on from there. */
  private hold(on: boolean) {
    if (on === this.held) return;
    this.held = on; this.set({ held: on });
    if (on) this.answerPb?.pause(); else { this.answerPb?.resume(); for (const r of this.holdWaiters.splice(0)) r(); }
    if (on) void this.d.browser.cancel().catch(() => {});
  }
  private held = false; private holdWaiters: (() => void)[] = []; private answerPb: Playback | null = null; private answering: Promise<unknown> = Promise.resolve();
  private async holdGate(signal: AbortSignal) { while (this.held && !signal.aborted) await new Promise<void>((r) => { this.holdWaiters.push(r); signal.addEventListener('abort', () => r(), { once: true }); }); }
  toggle() { if (this.state.phase === 'answering') this.hold(!this.held); else if (this.state.phase === 'waiting') this.next(); else if (this.paused) void this.resume(); else this.pause('手动暂停'); }

  next() {
    if (this.state.phase === 'answering' || (this.state.phase === 'waiting' && this.state.interruption)) { void this.returnFromQuestion(true); return; }
    if (this.stopped) return;
    if (this.state.phase === 'waiting' && this.goOn) { this.goOn(); return; }
    // a step of a practice script left half done leaves out a record that the steps after it need
    if (this.script?.practice && (this.busyActing || (this.state.mode === 'assist' && ['preparing', 'running'].includes(this.state.phase)))) { this.note('info', BUSY); return; }
    this.go(this.i + 1);
  }
  prev() { this.go(this.i - 1); }
  goto(stepId: string) { this.go(this.steps.findIndex((s) => s.step.id === stepId)); }
  private go(i: number) {
    if (this.stopped || i < 0) return;
    if (i >= this.steps.length) { this.jumpTo = this.steps.length; this.leaveStep(); return; }
    this.jumpTo = i;
    this.log({ type: 'jump', to: this.steps[i]!.step.id });
    this.leaveStep();
  }
  /** Highlights a key point of the current step by hand (assist mode). */
  async showPoint(k: number) {
    const p = this.steps[this.i]?.step.points[k];
    if (!p || this.stopped) return;
    this.set({ pointIndex: k });
    if (p.click) await this.d.browser.act({ do: 'click', target: p.click, optional: true });
    if (p.target) await this.circle(p.target, p.text); else { this.ringRun++; this.ring = null; await this.d.browser.highlight(null); }
  }

  // ───────────── the loop ─────────────
  private async loop() {
    let enter = true, covered = 0;
    void this.prefetch(this.i);
    while (!this.stopped && this.i < this.steps.length) {
      const f = this.steps[this.i]!, t = performance.now();
      this.stepAc = new AbortController(); this.doneActions = []; this.clip = null; this.posMs = 0; this.ring = null; this.ringRun++;
      const nx = this.steps[this.i + 1]?.step;
      this.set({
        index: this.i, section: f.section.title, pointIndex: -1, subtitle: '', degraded: false, actionPending: false, qa: null, interruption: undefined, notice: this.state.notice && Date.now() - this.state.notice.at < 8000 ? this.state.notice : null,
        step: { id: f.step.id, title: f.step.title, say: this.text(f.step.say), cue: f.step.cue, must: f.step.must, points: f.step.points.map((p) => p.text), qa: f.step.qa },
        next: nx ? { id: nx.id, title: nx.title, say: this.text(nx.say) } : null, remainingMs: this.remaining(this.i),
      });
      this.log({ type: 'step', id: f.step.id, title: f.step.title, index: this.i });
      let skipped = false;
      try {
        if (enter) await this.enterSection(f);
        await this.runStep(f.step);
        covered++;
      } catch (e) {
        if (!(e instanceof Interrupted) && !this.stepAc.signal.aborted) throw e;
        skipped = true;
      }
      this.log({ type: 'step-done', id: f.step.id, ms: Math.round(performance.now() - t), degraded: this.state.degraded, skipped });
      if (this.stopped) break;
      if (this.jumpTo !== null) { enter = this.jumpTo !== this.i + 1 || this.steps[this.jumpTo]?.section !== f.section; this.i = this.jumpTo; this.jumpTo = null; } else { enter = false; this.i++; }
      await this.d.browser.highlight(null).catch(() => {});
    }
    if (this.stopped) { this.log({ type: 'end', reason: 'stopped', covered }); return; }
    this.stopped = true;
    await this.d.browser.clearOverlay().catch(() => {});
    this.set({ phase: 'finished', subtitle: '', remainingMs: 0 });
    this.log({ type: 'end', reason: 'finished', covered });
  }

  private text(s: string) { return s.replace(/\{([A-Za-z_]\w*)\}/g, (m, k) => this.vars[k] ?? m); }
  private spoken(s: Step) { return this.text(narration(s, this.script!.readPoints)); }
  private remaining(from: number, said = 0) { const { rate, gapMs } = this.d.settings(); return this.steps.slice(from).reduce((n, f) => n + (this.known.get(f.step.id) ?? estimateMs(narration(f.step, this.script!.readPoints))) / rate + gapMs, -said / rate); }
  private async gate() { while (this.paused && !this.stepAc.signal.aborted) await new Promise<void>((r) => this.resumeWaiters.push(r)); }
  private ctx(): PerformContext {
    return { browser: this.d.browser, manifest: this.pack!.manifest, baseUrl: this.baseUrl, vars: this.vars, llm: this.d.documentsOnly ? null : this.d.llm, doneWrites: this.doneWrites, signal: this.stepAc.signal, gate: () => this.gate(),
      onHeal: (h, stepId, index) => { this.log({ type: 'heal', stepId, action: index, from: JSON.stringify((this.steps[this.i]!.step.actions[index] as any)?.target), suggestion: h.suggestion, desc: h.desc }); this.note('warn', `页面有变化，已自动找到新的位置：${h.desc}`); } };
  }
  private clipFor(step: Step, signal?: AbortSignal) {
    const text = this.spoken(step);
    return text.trim() ? this.d.speech.clip({ text, pronunciations: this.pack!.manifest.pronunciations, signal }) : Promise.resolve(null);
  }
  /** Generates voice a little ahead. Steps whose text still has variables to fill are left for later. */
  private async prefetch(from: number) {
    if (this.state.mode === 'assist') return;
    for (const f of this.steps.slice(from, from + 3)) {
      if (this.stopped) return;
      if (/\{[A-Za-z_]\w*\}/.test(this.spoken(f.step))) continue;
      await this.clipFor(f.step).then((c) => { if (c) this.known.set(f.step.id, c.ms); }, () => { /* tried again, with an error message, when the step plays */ });
    }
  }

  /** Puts the page into the state the section starts from: at the beginning and after a jump. */
  private async enterSection(f: FlatStep) {
    const e = f.section.enter, sig = this.stepAc.signal;
    // records looked up by earlier steps of the section are needed by later ones
    const lookups = this.steps.filter((x) => x.section === f.section && x.indexInSection < f.indexInSection);
    await this.act({ do: 'closeDialogs' } as Action, f.step, -1);
    // the step opens its own page: going through the section's first page would only flash
    const own = f.step.actions.some((a) => a.do === 'goto' && !a.if && !a.unless);
    if (e?.url && !own) await this.act({ do: 'goto', url: e.url }, f.step, -1);
    if (e && !own) for (const a of e.actions) await this.act(a, f.step, -1);
    for (const x of lookups) for (const a of x.step.actions) if (a.do === 'fetch') await perform(this.ctx(), x.step, -1, a);
    if (!own && f.indexInSection > 0) {
      // the page the previous steps of this section would have left open
      const last = lookups.flatMap((x) => x.step.actions).filter((a) => a.do === 'goto').pop();
      if (last) await this.act(last, f.step, -1);
    }
    if (sig.aborted) throw new Interrupted();
  }

  /** Circles something for as long as nothing else is. */
  private async circle(target: Target, caption?: string): Promise<boolean> {
    const my = ++this.ringRun, ok = await this.d.browser.highlight(target, { caption }).catch(() => false);
    if (ok && my === this.ringRun) this.ring = { target, caption };
    return ok;
  }
  /** People look for the place that is meant all the time somebody talks. Until the highlight the script has for it, that is what the step
   *  is about: the next thing it will circle, a dialog that has just opened, what the page has to show, what is operated next, or else the
   *  heading of the page. */
  private async frame(step: Step, from: number, sig: AbortSignal, o: { opened?: boolean; keep?: boolean } = {}) {
    const my = ++this.ringRun, b = this.d.browser, off = () => sig.aborted || my !== this.ringRun, sure = (a: Action) => !a.if && !a.unless;
    const rest = step.actions.slice(from), turn = rest.findIndex((a) => changesPage(a) && !['scroll', 'hover', 'closeDialogs'].includes(a.do)), here = turn < 0 ? rest : rest.slice(0, turn), next = rest[turn];
    const own = here.find((a): a is Extract<Action, { do: 'highlight' }> => a.do === 'highlight' && sure(a))?.target ?? (turn < 0 ? step.points.find((p) => p.target)?.target : undefined);
    const spots = [...(own ? toLocators(own) : []), ...(o.opened ? [DIALOG] : []), ...wanted(step.check), ...(next && 'target' in next && next.target ? toLocators(next.target) : [])];
    const targets = fillTarget(spots, this.vars) as Locator[] | null;
    const hit = targets?.length ? await b.find(targets, { timeout: o.keep ? 500 : 1200 }).catch(() => null) : null;
    // a click may have left what was circled where it is
    if (!hit && o.keep && this.ring && (await b.find(this.ring.target, { timeout: 0 }).catch(() => null))) return;
    await this.gate(); if (off()) return;
    for (const t of [hit && targets![hit.index], this.pack!.manifest.heading ?? HEADINGS]) {
      if (!t) continue;
      const ok = await b.highlight(t).catch(() => false); if (off()) return;
      if (ok) { this.ring = { target: t }; this.log({ type: 'action', stepId: step.id, do: 'highlight', ok: true, auto: true, ...(hit && targets![hit.index] === t ? { desc: hit.desc } : {}), ms: 0 }); return; }
    }
  }

  /** Performs one action and records it. Index −1: preparation, never counted as part of the step. */
  private async act(a: Action, step: Step, index: number): Promise<boolean> {
    this.busyActing++;
    try {
      const there = !!this.opened && a.do === 'goto' && !a.if && !a.unless && this.d.browser.status().tab?.url === this.opened && URL.canParse(a.url, this.baseUrl) && new URL(a.url, this.baseUrl).href === this.opened;
      if (a.do !== 'closeDialogs') this.opened = '';
      const ringing = a.do === 'highlight' || a.do === 'unhighlight', my = ringing ? ++this.ringRun : 0;
      const r: Awaited<ReturnType<typeof perform>> = there ? { ok: true, ms: 0 } : await perform(this.ctx(), step, index, a);
      if (this.stepAc.signal.aborted) throw new Interrupted();
      if (r.skipped) return true;
      if (r.ok) this.lost = false;
      if (a.do === 'highlight' ? done(r) && my === this.ringRun : a.do === 'unhighlight') this.ring = a.do === 'highlight' ? { target: fillTarget(a.target, this.vars) ?? a.target, caption: a.caption, style: a.style } : null;
      if (a.do === 'goto' && r.ok && !there) { this.ring = null; this.ringRun++; }
      this.log({ type: 'action', stepId: step.id, do: a.do, ok: r.ok, code: r.code, message: r.message, desc: r.desc, healed: r.healed, ms: r.ms });
      if (r.ok && index >= 0) this.doneActions.push({ index, action: a });
      if (!r.ok && r.code === 'unconfirmed') {
        const why = (r.message || '请先核对提交结果。') + '继续时会跳过本步剩余操作。';
        // Keep the page the presenter just inspected, including any manual correction.
        this.set({ degraded: true }); this.note('error', why); this.pause(why);
        await this.gate();
        this.stepAc.abort(); this.playback?.stop(); throw new Interrupted();
      }
      if (!r.ok && !a.optional && index >= 0) { await this.failed(step, a, r.message || r.code || '失败'); return false; }
      return r.ok;
    } finally { this.busyActing--; }
  }
  private async failed(step: Step, a: Action | null, why: string) {
    if (this.state.degraded) return;                            // one message per step is enough
    this.set({ degraded: true });
    const what = a ? `“${step.title}”没有操作成功：${why}` : `“${step.title}”操作后页面不对：${why}`;
    if (step.onFail === 'skip') { this.note('warn', `${what}，已跳过这一步`); this.stepAc.abort(); this.playback?.stop(); throw new Interrupted(); }
    if (step.onFail === 'stop') { this.note('error', `${what}。请手动处理后点“继续”`); this.pause(what); return; }
    this.note('warn', `${what}，继续讲解`);
    if (step.fallbackImage && this.d.image) {
      const image = await this.d.image(this.pack!.dir, step.fallbackImage).catch(() => '');
      if (image) await this.d.browser.card({ kind: 'image', title: step.title, image }).catch(() => {});
    }
  }

  private async runStep(step: Step) {
    const sig = this.stepAc.signal, assist = this.state.mode === 'assist';
    const lead = step.actions.map((action, index) => ({ action, index })).filter((x) => x.index < leading(step) || step.timing !== 'with' || assist || !this.spoken(step).trim());
    // the page is only as the check expects it once the actions tied to a sentence have run too
    const later = step.actions.filter((a) => changesPage(a) && !lead.some((x) => x.action === a));
    const doLead = async () => { for (const x of lead) if (!(await this.act(x.action, step, x.index)) && !x.action.optional) break; };
    const verify = async () => {
      if (!step.check || this.state.degraded) return;
      const remote = remoteSite(this.baseUrl), save = step.actions.some((x) => x.writes);
      this.busyActing++;
      try {
        const r = await this.d.browser.check(step.check, { timeout: save ? (remote ? 35_000 : 15_000) : (remote ? 25_000 : 10_000) });
        if (sig.aborted) throw new Interrupted();
        if (!r.ok) await this.failed(step, null, redactEntry(r.detail));
      } finally { this.busyActing--; }
    };
    if (assist) {
      this.set({ phase: 'running' });
      if (step.timing === 'after' && step.actions.length) { this.set({ phase: 'waiting', actionPending: true }); await this.waitGoOn(); this.set({ phase: 'running', actionPending: false }); }
      await doLead(); await verify();
      if (step.points.length) await this.showPoint(0);
      if (!this.ring) await this.frame(step, step.actions.length, sig);
      this.set({ phase: 'waiting', ...(this.state.notice?.text === BUSY ? { notice: null } : {}) });
      await this.waitGoOn();
      return;
    }

    if (step.timing === 'before') { await doLead(); await verify(); }
    const acting = step.timing !== 'with' ? Promise.resolve() : later.length ? doLead() : doLead().then(verify);
    acting.catch(() => {});                                     // awaited below; must not be reported as unhandled meanwhile
    let clip: Clip | null = null;
    // variables may come from this step's own lookups
    if (/\{[A-Za-z_]\w*\}/.test(this.spoken(step))) await acting;
    if (this.spoken(step).trim()) {
      try { clip = await this.clipFor(step, sig); }
      catch (e) { if (sig.aborted) throw new Interrupted(); this.note('error', `语音没有生成：${(e as Error).message}。这一步只显示字幕`); }
    }
    if (clip?.fallback) { const n = `${clip.fallback.from}不可用（${clip.fallback.reason}），已换成备用语音`; if (this.state.notice?.text !== n) this.note('warn', n); }
    void this.prefetch(this.i + 1);
    await this.gate();
    if (sig.aborted) throw new Interrupted();
    if (this.state.phase === 'preparing') this.set({ phase: 'running' });
    if (this.spoken(step).trim()) await this.talk(step, clip ?? this.silentClip(step), acting, sig, !clip, later.length ? verify : null);
    await acting;
    if (step.timing === 'after') { await doLead(); await verify(); }
    await this.gate();
    await this.d.browser.card(null).catch(() => {});
    await new Promise<void>((r) => { const t = setTimeout(r, this.d.settings().gapMs); sig.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true }); });
    if (sig.aborted) throw new Interrupted();
  }
  private waitGoOn() { return new Promise<void>((resolve, reject) => { this.goOn = () => { this.goOn = null; if (this.stepAc.signal.aborted) reject(new Interrupted()); else resolve(); }; }); }

  /** Subtitles without sound, when no voice could be generated. */
  private silentClip(step: Step): Clip {
    const lines = splitCues(this.spoken(step)); let t = 0;
    const cues = lines.map((text) => { const d = estimateMs(text) + 250; const c = { text, start: t, end: t + d }; t += d; return c; });
    return { key: '', audio: new Uint8Array(), mime: 'audio/wav', ms: t, cues, engine: 'none', cached: false };
  }
  private async subtitle(text: string | null) { if (this.d.settings().subtitles) await this.d.browser.subtitle(text, this.d.settings().subtitleStyle).catch(() => {}); }

  private async talk(step: Step, clip: Clip, acting: Promise<void>, sig: AbortSignal, silent: boolean, verify: (() => Promise<void>) | null) {
    this.clip = clip; this.known.set(step.id, clip.ms);
    const due = timeline(step, clip.cues, clip.ms, this.script!.readPoints);
    const last = due.filter((x) => x.action !== undefined && changesPage(step.actions[x.action]!)).pop();
    let shown = -1, chain: Promise<unknown> = acting, broken = false, drawing = 0, moving = 0, drawnAt = -Infinity;
    if (step.actions.slice(0, leading(step)).some(rings)) { drawing++; acting.then(() => { drawing--; drawnAt = this.posMs; }, () => {}); }
    const circles = (x: { action?: number; point?: number }) => (x.action !== undefined ? rings(step.actions[x.action]) : !!step.points[x.point!]!.target);
    /** The one before was late because its page was, and has hardly been seen yet. */
    const early = (ms: number) => {
      if (!due.length || !circles(due[0]!)) return false;
      const waiting = due.findIndex((x) => x.at > ms || !circles(x)), n = waiting < 0 ? due.length : waiting;
      return drawing > 0 || ms - drawnAt < Math.min(SEEN, (clip.ms - drawnAt) / (n + 1));
    };
    const soon = () => { const n = due.find(circles); return !!n && n.at - this.posMs < BLANK; };
    let quiet = step.actions.slice(0, leading(step)).some((a) => a.do === 'unhighlight');    // on purpose
    chain = chain.then(async () => { if (!sig.aborted && !this.ring && !quiet && !soon()) await this.frame(step, leading(step), sig); }); chain.catch(() => {});
    const onTime = (ms: number) => {
      if (sig.aborted || this.paused) return;
      this.posMs = ms;
      let k = clip.cues.findIndex((c) => ms < c.end); if (k < 0) k = clip.cues.length - 1;
      if (k !== shown) { shown = k; const text = clip.cues[k]!.text; this.set({ subtitle: text, remainingMs: this.remaining(this.i, ms) }); void this.subtitle(text); }
      while (due.length && due[0]!.at <= ms && (ms >= clip.ms || !early(ms))) {
        const x = due.shift()!, ring = circles(x), moves = x.action !== undefined && changesPage(step.actions[x.action]!); if (ring) drawing++; if (moves) moving++;
        // one after another, and never before the page this step opens is there
        chain = chain.then(async () => {
          if (sig.aborted) return;
          if (x.action !== undefined) {
            const a = step.actions[x.action]!;
            // what follows a failed click would act on the wrong page
            const acted = !broken && (await this.act(a, step, x.action)); if (!broken && !acted && !a.optional) broken = true;
            if (x === last) await verify?.();
            if (moves) moving--;
            if (a.do === 'unhighlight') quiet = true; else if (ring) quiet = false;
            // the page has changed under the ring, or there was nothing to put it around
            const bare = ring ? !this.ring : acted && ['goto', 'click', 'press', 'select'].includes(a.do);
            if (bare && !quiet && !moving && drawing <= (ring ? 1 : 0) && !soon() && !sig.aborted) await this.frame(step, x.action + 1, sig, { opened: a.do !== 'goto', keep: !!this.ring });
          }
          else if (this.state.degraded) this.set({ pointIndex: x.point! });
          else {
            const p = step.points[x.point!]!;
            this.set({ pointIndex: x.point! });
            if (p.click) await this.act({ do: 'click', target: p.click, optional: true }, step, -1);
            if (p.target && !(await this.circle(p.target, p.text)) && !this.ring) await this.frame(step, step.actions.length, sig);
          }
        }).finally(() => { if (ring) { drawing--; drawnAt = this.posMs; } });
        chain.catch(() => {});
      }
    };
    const pb = this.playback = silent || !clip.key ? clockPlayback(clip.ms, onTime, () => this.d.settings().rate) : this.d.audio.play(clip, onTime);
    if (this.paused) pb.pause();
    try {
      await pb.done;
      if (sig.aborted) throw new Interrupted();
      onTime(clip.ms);                                          // anything still due
      await chain;
    } finally { if (this.playback === pb) this.playback = null; }
    if (sig.aborted) throw new Interrupted();
    this.set({ subtitle: '' }); await this.subtitle(null);
  }

  /** After an interruption: back to the page and the state the demo was in. Operations that change data are not repeated. */
  private async restorePage(signal: AbortSignal) {
    const b = this.d.browser, step = this.steps[this.i]!.step, url = b.status().tab?.url ?? '';
    if (step.actions.some((a, i) => a.writes && this.doneWrites.has(`${step.id}#${i}?pending`))) return;
    const moved = !!this.pausedUrl && url !== this.pausedUrl;
    if (!moved && (!step.check || !this.doneActions.length || (await b.check(step.check, { timeout: 300 })).ok)) return;
    if (moved) { const r = await openPage(b, this.pausedUrl); if (!r.ok) { this.note('warn', `没能回到刚才的页面：${r.message ?? r.code}`); return; } }
    if (signal.aborted) return;
    for (const { action } of this.doneActions) {
      if (signal.aborted) return;
      if (action.writes || ['goto', 'fetch', 'wait', 'highlight', 'unhighlight'].includes(action.do)) continue;
      // the loop is stopped at its gate, so this must not wait at it
      const r = await perform({ ...this.ctx(), gate: async () => {}, llm: null }, step, -1, { ...action, optional: true });
      if (!r.ok) break;
    }
  }

  // ───────────── questions ─────────────
  /** Stops the talk and answers: by operating the software and talking about it, or, without a model for that, aloud with the sources on
   *  screen. Then waits (or carries on, by setting). Also works after the end, as long as the demo has not been put away. */
  ask(question: string, opts: { via?: string; speak?: boolean } = {}): Promise<Answer | null> {
    const q = question.trim(); if (!q) return Promise.resolve(null);
    const { ac, before, live, after } = this.beginQuestion('answer');
    const work = this.reply(q, opts, ac, before, live, after);
    // Some providers finish a network read or a voice clip after abort. Release the controls at once.
    const p = new Promise<Answer | null>((resolve, reject) => {
      const cancelled = () => resolve(null);
      ac.signal.addEventListener('abort', cancelled, { once: true });
      work.then(resolve, reject).finally(() => ac.signal.removeEventListener('abort', cancelled));
      if (ac.signal.aborted) cancelled();
    });
    this.answering = p.catch(() => {}); return p;
  }

  private async reply(q: string, opts: { via?: string; speak?: boolean }, ac: AbortController, before: PlayerState['phase'], live: boolean, after: boolean): Promise<Answer | null> {
    const privateReply = !!this.d.privateReplies, speak = !privateReply && (opts.speak ?? this.state.mode !== 'assist'), stage = live || after;
    const aboutPage = !!this.d.readPage && refersToPage(q);
    const step = this.steps[this.i]?.step, guide = this.d.documentsOnly ? null : this.d.guide, show = !aboutPage && stage && speak && this.state.mode === 'auto' && !!guide && !!this.d.answerer?.ground && this.d.settings().liveAnswers && this.d.browser.status().connected;
    this.set({ qa: { question: q, answer: '', kind: '', sources: [], busy: true, live: show } });
    const t = performance.now(), talk = this.talker(ac.signal, speak, stage);
    let a: Answer | null = null, shown: string[] = [], pointing: Promise<void> | undefined;
    try {
      if (show) ({ a, shown } = await this.demonstrate(q, guide!, talk, step, ac.signal));
      else if (!privateReply && this.d.documentsOnly && live && this.d.settings().liveAnswers && this.pack) {
        // Use only names already present in the approved page list. Never navigate, click, or read live records here.
        const titles = [...new Set(this.pack.pages.map(p => p.title).filter(title => title.length > 1 && q.includes(title)))];
        const menu = titles.filter(t => !titles.some(x => x !== t && x.includes(t)));
        if (menu.length === 1 && !ac.signal.aborted) {
          const name = menu[0]!, page = this.pack.pages.find(p => p.title === name)!;
          const url = page.url, group = page.where?.split(/[›>→/]/)[0]?.trim();
          // The menu can include a badge. Looking for it must never delay speech or text.
          const targets: Locator[] = [{ text: name, exact: true, nth: 0 }];
          if (url && /^\/[\w/-]+$/.test(url)) targets.push({ css: 'nav a[href="' + url + '"], aside a[href="' + url + '"]', nth: 0 });
          targets.push({ text: name, nth: 0 });
          // A compact navigation rail exposes just the parent button. Point to it without opening or changing the page.
          if (group && group !== name && /^[\p{L}\p{N} _-]{1,32}$/u.test(group))
            targets.push({ css: 'nav button[aria-label="' + group + '"], aside button[aria-label="' + group + '"]', nth: 0 });
          pointing = this.d.browser.highlight(targets, { caption: group && group !== name ? group + ' › ' + name : name })
            .then(ok => { if (ok && !ac.signal.aborted) this.log({ type: 'action', stepId: step?.id ?? '', do: 'point', ok, auto: true, desc: name, ms: Math.round(performance.now() - t) }); })
            .catch(() => {});
        }
      }
      if (ac.signal.aborted) return null;
      a ??= await this.tell(q, talk, step, ac.signal, live && !show && !privateReply, aboutPage);
    } catch (e) {
      const cancelled = ac.signal.aborted;
      a = { kind: 'error', text: cancelled ? this.state.qa?.answer ?? '' : '这个我手头没有准话，先记下来，请我们的同事给您准确答复。', sources: [], hits: [], confidence: 0, ms: { rewrite: 0, search: 0, firstToken: 0, total: Math.round(performance.now() - t) }, error: (e as Error).message };
      if (!cancelled) { talk.say(a.text); this.note('error', `答疑出错：${(e as Error).message}`); }
    }
    if (this.answerAc !== ac || ac.signal.aborted) return null;
    if (!privateReply && !this.d.privateReplies) {
      this.history.push({ role:'user',content:q }, { role:'assistant',content:a.text });
      this.history = this.history.slice(-8);
    }
    const names = [...new Set(a.sources.map((s) => [s.title, ...s.path.slice(-1)].filter(Boolean).join(' › ')))];
    if (!ac.signal.aborted) {
      this.set({ qa: { ...this.state.qa!, answer: a.text, kind: a.kind, sources: names, busy: speak } });
      if (!privateReply && !this.d.privateReplies && live && !show && this.d.settings().answerCard) void this.d.browser.card({ kind: 'answer', title: q, body: a.text, sources: names }).catch(() => {});
    }
    if (!privateReply && !this.d.privateReplies) this.log({ type: 'question', question: q, answer: a.text, kind: a.kind, confidence: a.confidence, ms: Math.round(performance.now() - t), stepId: step?.id, via: opts.via ?? 'console', sources: a.sources.map((s) => ({ title: s.title, uri: s.uri, path: s.path, quote: s.quote })), ...(shown.length ? { shown } : {}), ...(a.dropped?.length ? { dropped: a.dropped } : {}) });
    await Promise.all([talk.finish(), pointing]);
    if (this.answerAc !== ac) return a;                          // another question came in
    if (pointing && !this.stopped) {
      await this.d.browser.highlight(this.ring?.target ?? null, this.ring ?? undefined).catch(() => {});
      if (this.answerAc !== ac) return a;
    }
    if (after) await this.subtitle(null);
    else if (live && !this.stopped && this.jumpTo === null) await this.subtitle(!show && this.state.subtitle || null);
    if (this.answerAc !== ac || ac.signal.aborted) return null;
    this.answerAc = null; this.hold(false);
    const qa = this.state.qa && !(privateReply && !this.d.privateReplies) ? { ...this.state.qa, busy: false, now: '' } : null;
    if (stage) this.set({ phase: this.restingPhase(), qa, interruption: qa ? this.state.interruption : undefined });
    else this.set({ qa });
    if (live && !this.stopped && before === 'running' && this.d.settings().resumeAfterAnswer) await this.resume();
    return a;
  }
  hidePublicReply() {
    if (this.state.interruption?.source === 'answer') { void this.returnFromQuestion(); return; }
    if (this.state.qa) this.set({qa:null});
    if (this.d.browser.status().connected) void this.d.browser.card(null).catch(() => {});
  }
  private askedIn: PlayerState['phase'] = 'idle';

  /** What has been prepared in the narrator's voice is played in it; the rest in the voice that is quick. */
  private async voiceOf(text: string, signal: AbortSignal): Promise<Clip> {
    const pronunciations = this.pack?.manifest.pronunciations, quick = this.d.answerSpeech ?? this.d.speech;
    return (quick !== this.d.speech && (await this.d.speech.has(text, pronunciations)) ? this.d.speech : quick).clip({ text, pronunciations, signal, patience: PATIENCE });
  }
  /** Speaks one line after another. A line may come with an operation that happens while it is spoken. */
  private talker(signal: AbortSignal, speak: boolean, stage: boolean) {
    let chain: Promise<unknown> = Promise.resolve(), shown = '', any = false;
    const play = async (text: string, clip: Promise<Clip | null>) => {
      try {
        const c = await clip; await this.holdGate(signal);
        if (!c || signal.aborted) return;
        if (this.state.qa) this.set({ qa: { ...this.state.qa, now: text } });
        const pb = this.answerPb = this.d.audio.play(c, (ms) => { const cue = c.cues.find((x) => ms < x.end); if (!signal.aborted && cue && cue.text !== shown && stage) { shown = cue.text; void this.subtitle(shown); } });
        const cut = () => pb.stop(); signal.addEventListener('abort', cut, { once: true });
        if (this.held) pb.pause();
        await pb.done; signal.removeEventListener('abort', cut); if (this.answerPb === pb) this.answerPb = null;
      } catch (e) { if (!signal.aborted) this.note('warn', `答案没有念出来：${(e as Error).message}`); }
    };
    const line = (text: string, act?: () => Promise<boolean>, filler = false) => {
      if (signal.aborted) return { acted: Promise.resolve(false), done: Promise.resolve() };
      if (!filler) { any = true; if (text) this.set({ qa: { ...this.state.qa!, answer: this.state.qa!.answer + text } }); }
      // made while the line before is still being spoken
      const clip = speak && text ? this.voiceOf(text, signal) : Promise.resolve(null); clip.catch(() => {});
      let ready!: (ok: boolean) => void; const acted = new Promise<boolean>((r) => { ready = r; });
      const done = chain.then(async () => {
        await this.holdGate(signal);
        if (signal.aborted) { ready(false); return; }
        const doing = act ? act().catch(() => false) : Promise.resolve(true); void doing.then(ready);
        await play(text, clip); await doing;
      });
      chain = done.catch(() => {});
      return { acted, done: done.then(() => {}, () => {}) };
    };
    // Said when nothing has come after a moment, so that the customer knows the question was heard. Neither on the card nor in the record.
    const timer = speak ? setTimeout(() => { if (!any && !signal.aborted) line(FILLERS[this.fillers++ % FILLERS.length]!, undefined, true); }, FILLER_AFTER) : undefined;
    return { line, say: (s: string) => { clearTimeout(timer); line(s); }, quiet: () => clearTimeout(timer), finish: async () => { clearTimeout(timer); await chain; } };
  }

  /** Spoken answer from the documents. */
  private async tell(q: string, talk: ReturnType<DemoPlayer['talker']>, step: Step | undefined, signal: AbortSignal, live: boolean, aboutPage: boolean): Promise<Answer> {
    const page = aboutPage ? await this.d.readPage?.(q, signal) : undefined;
    if (signal.aborted) throw new Interrupted();
    if (live && !this.d.privateReplies && this.d.settings().answerCard) void this.d.browser.card({ kind: 'question', title: q }).catch(() => {});
    if (!this.d.answerer) {
      const text = this.pack?.qa.unknownReply ?? '这个我手头没有准话，先记下来，请我们的同事给您准确答复。'; talk.say(text);
      return { kind: 'unknown', text, sources: [], hits: [], confidence: 0, ms: { rewrite: 0, search: 0, firstToken: 0, total: 0 } };
    }
    return this.d.answerer.ask(q, { history: this.history, context: { step: step?.title, say: step?.say, qa: step?.qa, page }, qa: this.pack?.qa, productName: this.pack?.manifest.name, onSentence: talk.say, signal });
  }

  /** Answers on the page. `a` null: nothing could be shown or said that way, the documents have to do. */
  private async demonstrate(q: string, llm: LlmClient, talk: ReturnType<DemoPlayer['talker']>, step: Step | undefined, signal: AbortSignal): Promise<{ a: Answer | null; shown: string[] }> {
    const t = performance.now(), pack = this.pack!, shown: string[] = [];
    const clear = Promise.all([this.d.browser.card(null).catch(() => {}), this.d.browser.highlight(null).catch(() => {})]);
    const g = await this.d.answerer!.ground!(q, { quick: true, history: this.history, context: step ? { step: step.title, say: step.say, qa: step.qa } : undefined, qa: pack.qa, productName: pack.manifest.name, signal });
    if (signal.aborted) throw new Interrupted();
    const ms = { rewrite: 0, search: Math.round(performance.now() - t), firstToken: 0, total: 0 };
    if (g.answer) for (const s of sentencesOf(g.answer.text)) talk.say(s);
    // a price or a date is for people to give; there is nothing to show
    if (g.answer && g.answer.kind !== 'fixed') return { a: g.answer, shown };
    await clear;
    if (signal.aborted) throw new Interrupted();
    const places = placesFor(pack, g, g.answer ? `${q} ${g.answer.text}` : q);
    let r: Awaited<ReturnType<typeof showAnswer>>;
    try {
      r = await showAnswer({
        browser: this.d.browser, llm, baseUrl: this.baseUrl, apiAuth: pack.manifest.apiAuth, productName: pack.manifest.name, question: q, ground: g, places, history: this.history, signal,
        ...(step && !this.stopped ? { step: { title: step.title, say: step.say } } : {}), ...(g.answer ? { fixed: g.answer.text } : {}), heading: pack.manifest.heading ?? HEADINGS,
        onFrame: (desc) => { if (!signal.aborted) this.log({ type: 'action', stepId: step?.id ?? '', do: 'point', ok: true, auto: true, desc, ms: 0 }); },
        play: (l: LiveLine, act) => {
          const gated = async () => { await this.holdGate(signal); return signal.aborted ? false : act(); };
          if (g.answer) { const p = gated().catch(() => false); return { acted: p, done: p.then(() => {}) }; }    // the voice is busy with the approved words
          if (!ms.firstToken) ms.firstToken = Math.round(performance.now() - t);
          talk.quiet(); return talk.line(l.say, gated);
        },
        onAction: (l, x) => { if (signal.aborted) return; if (x.ok) shown.push(l.desc); this.log({ type: 'action', stepId: step?.id ?? '', do: l.do, ok: x.ok, code: x.code, message: x.message, desc: l.desc, ms: 0 }); },
      });
    } catch (e) { if (signal.aborted || !g.answer) throw e; return { a: g.answer, shown }; }     // the words are out; a missing picture is no error
    if (g.answer) return { a: g.answer, shown };
    const said = r.lines.filter((l) => l.say);
    if (!said.length) return { a: null, shown };
    const used = [...new Set(said.flatMap((l) => l.cited))], text = said.map((l) => l.say).join('');
    ms.total = Math.round(performance.now() - t);
    return { shown, a: { kind: 'answered', text, hits: g.hits, confidence: Math.round(100 * Math.min(1, 0.4 + 0.4 * g.strength + 0.2 * (said.length / (said.length + r.dropped.length)))) / 100, ms, ...(g.query !== q ? { rewritten: g.query } : {}), ...(r.dropped.length ? { dropped: r.dropped } : {}),
      sources: used.map((n, i) => { const p = g.passages.find((x) => x.n === n)!; return { n: i + 1, title: p.title, path: p.path, uri: p.uri, ...(p.locator ? { locator: p.locator } : {}), quote: bestQuote(p.text, said.filter((l) => l.cited.includes(n)).map((l) => l.say).join('')) }; }) } };
  }
  private history: { role: 'user' | 'assistant'; content: string }[] = [];
  private fillers = 0;
}

/** Keeps time like a player would, without sound: missing voice, export, dry run. */
export function clockPlayback(total: number, onTime: (ms: number) => void, rate: () => number = () => 1, tick = 50): Playback {
  let pos = 0, last = performance.now(), running = true, finish!: () => void;
  const done = new Promise<void>((r) => { finish = r; });
  const timer = setInterval(() => { const n = performance.now(); if (running) { pos += (n - last) * rate(); if (pos >= total) { clearInterval(timer); finish(); return; } onTime(pos); } last = n; }, tick);
  return { done, pause: () => { running = false; }, resume: (ms) => { if (ms !== undefined) pos = ms; last = performance.now(); running = true; }, stop: () => { clearInterval(timer); finish(); } };
}
export const silentAudio: AudioOut = { play: (c, onTime) => clockPlayback(c.ms, onTime) };
