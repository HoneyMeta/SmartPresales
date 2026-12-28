// Turns what a customer says into matters that want an answer: waits for the end of a thought, drops small talk and echoes, looks for an
// approved answer to exactly these words, and otherwise asks a small model. It never writes an answer and never calls a paid model.
import { asks, isEcho, smallTalk } from './cues.ts';
import { JUDGE_TEXT, type Judge, type Verdict } from './judge.ts';

export interface Piece {
  id: string;
  /** already masked */
  text: string;
  /** the recorder cut it at its longest length, nobody paused */
  cut?: boolean;
}
export interface Need<P> {
  question: string;
  /** the customer's own words */
  quote: string;
  ids: string[];
  /** an approved answer to these very words */
  prepared?: P;
  /** false: no model was there to decide, only the wording suggests a question. Nothing paid may follow from it */
  judged: boolean;
  /** time spent deciding */
  ms: number;
}
export type ListenerPhase = 'idle' | 'judging' | 'waiting';
export interface ListenerDeps<P> {
  /** null: none is set up */
  judge(): Judge | null;
  lookup(text: string, signal: AbortSignal): Promise<P | null>;
  /** lines before these pieces, masked; empty when the meeting's context may not be used */
  prior(ids: string[]): string[];
  /** what our narration said lately: the loudspeaker plays it into the same recording */
  own(): string[];
  need(n: Need<P>): void;
  phase(p: ListenerPhase, note: string): void;
}

/** So many events per span, counted over a sliding window. */
export class Meter {
  private times: number[] = [];
  private rules: [count: number, ms: number][];
  private now: () => number;
  constructor(rules: [count: number, ms: number][], now: () => number = Date.now) { this.rules = rules; this.now = now; }
  take(): boolean {
    const t = this.now(), longest = Math.max(...this.rules.map((r) => r[1]));
    this.times = this.times.filter((x) => t - x < longest);
    if (this.rules.some(([n, ms]) => this.times.filter((x) => t - x < ms).length >= n)) return false;
    this.times.push(t);
    return true;
  }
}

/** ms to wait for the rest of half a sentence, and after a piece that was cut in the middle of speech */
export const REST = 1400, REST_CUT = 2500;
/** A voice without words after it, or words that never arrive, must not hold up what was said before. */
const LOST = 12_000;
/** The judge has to be quick or it is of no use. */
export const JUDGE_MS = 2500;
const SURE = 0.5;

export class Listener<P> {
  private d: ListenerDeps<P>;
  private parts: Piece[] = [];
  private speaking = false;
  /** pieces that are being turned into text */
  private coming = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private lost: ReturnType<typeof setTimeout> | undefined;
  private ac: AbortController | null = null;
  private meter = new Meter([[20, 60_000]]);
  private failures = 0;
  private restUntil = 0;
  constructor(d: ListenerDeps<P>) { this.d = d; }

  /** The customer starts to speak: whatever was being decided is out of date. */
  voice() { this.stop(); this.speaking = true; this.guard(); this.d.phase(this.parts.length ? 'waiting' : 'idle', this.note()); }
  /** A piece of speech has ended and is being turned into text; heard() follows. */
  recognizing() { this.stop(); this.speaking = false; this.coming++; this.guard(); }
  /** null: there were no words in it. `awaited`: recognizing() was called for it. */
  heard(p: Piece | null, awaited = true) {
    if (awaited) this.coming = Math.max(0, this.coming - 1);
    if (p && !smallTalk(p.text) && !isEcho(p.text, this.d.own())) this.parts.push(p);
    this.go();
  }
  /** Forgets everything that is under way. */
  clear() {
    this.stop(); clearTimeout(this.lost);
    this.parts = []; this.speaking = false; this.coming = 0;
    this.d.phase('idle', '');
  }

  private guard() { clearTimeout(this.lost); this.lost = setTimeout(() => { this.speaking = false; this.coming = 0; this.go(); }, LOST); }
  private stop() { clearTimeout(this.timer); this.ac?.abort(); this.ac = null; }
  private go() {
    if (this.speaking || this.coming) return;
    clearTimeout(this.lost); this.stop();
    if (!this.parts.length) { this.d.phase('idle', this.note()); return; }
    if (this.parts.at(-1)!.cut) this.wait(REST_CUT, () => void this.decide());
    else void this.decide();
  }
  private wait(ms: number, then: () => void) { this.d.phase('waiting', this.note()); this.timer = setTimeout(then, ms); }
  private settle(n?: Omit<Need<P>, 'ids'>) {
    const ids = this.parts.map((p) => p.id);
    this.parts = []; this.ac = null;
    this.d.phase('idle', this.note());
    if (n) this.d.need({ ...n, ids });
  }
  private note(): string { return this.restUntil > Date.now() ? '判断服务暂时不可用，先只提示标准答案' : ''; }

  private async decide() {
    this.stop();
    const ac = this.ac = new AbortController(), t0 = performance.now(), ms = () => Math.round(performance.now() - t0);
    const text = this.parts.map((p) => p.text).join('').slice(-JUDGE_TEXT), ids = this.parts.map((p) => p.id);
    this.d.phase('judging', this.note());
    const judge = this.restUntil > Date.now() ? null : this.d.judge();
    const verdict = judge && this.meter.take() ? this.ask(judge, text, ids, ac.signal) : Promise.resolve(null);
    // an approved answer to exactly this needs nobody's opinion, and is there in a moment
    let said = text, prepared = await this.d.lookup(said, ac.signal).catch(() => null);
    // Two questions in one breath: the last one may be a complete one by itself. Not after a condition ("without a network,"), which would be lost.
    const last = this.parts.at(-1)!.text, before = this.parts.at(-2)?.text;
    if (!prepared && !ac.signal.aborted && before && asks(before) === 'question' && asks(last) === 'question') { said = last; prepared = await this.d.lookup(said, ac.signal).catch(() => null); }
    if (ac.signal.aborted) return;
    if (prepared) { ac.abort(); this.settle({ question: said, quote: said, prepared, judged: true, ms: ms() }); return; }
    const v = await verdict;
    if (ac.signal.aborted) return;
    if (!v) { this.settle(asks(text) ? { question: text, quote: text, judged: false, ms: ms() } : undefined); return; }
    const need = { question: v.question || text, quote: v.quote, judged: true, ms: ms() };
    if (v.done) { this.settle(v.need && v.confidence >= SURE ? need : undefined); return; }
    // half a sentence: the rest may come. If it does not, people do leave questions hanging
    this.wait(REST, () => { this.settle(v.need || asks(text) === 'question' ? need : undefined); });
  }
  private async ask(judge: Judge, text: string, ids: string[], signal: AbortSignal): Promise<Verdict | null> {
    try {
      const v = await judge({ text, prior: this.d.prior(ids) }, AbortSignal.any([signal, AbortSignal.timeout(JUDGE_MS)]));
      this.failures = 0;
      return v;
    } catch {
      if (signal.aborted) return null;
      // a service that is down should not cost every question another two seconds
      if (++this.failures >= 3) { this.restUntil = Date.now() + 60_000; this.failures = 0; }
      return null;
    }
  }
}
