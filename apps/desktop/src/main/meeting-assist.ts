// What the presenter sees next to the demo: a short stack of questions with what may be said to them. Cards come from the listener, when
// automatic help is on, or from the presenter's own question. Rules: a question of the presenter goes first, a new matter goes before an
// unfinished one, which stays as a question with a button, what is pinned stays, and half an answer is never kept.
import { randomUUID } from 'node:crypto';
import { sameQuestion } from '@smartpresales/core/assist/cues';
import type { Judge } from '@smartpresales/core/assist/judge';
import { Listener, Meter, type Need, type Piece } from '@smartpresales/core/assist/listener';
import type { Answer } from '@smartpresales/core/rag/types';
import type { AssistStatus, Card, CardAction } from '../shared/meeting.ts';
import { Held, type Job, type Written } from './meeting-answer.ts';

export interface AssistHost {
  judge(): Judge | null;
  approved(text: string, signal: AbortSignal): Promise<Answer | null>;
  prior(ids: string[]): string[];
  own(): string[];
  /** time in the meeting */
  at(): number;
  /** the presenter's own question is being answered */
  busy(): boolean;
  write(card: Card, o: Pick<Job, 'signal' | 'show' | 'paid' | 'pageMs'>): Promise<Written>;
  /** a complete answer goes into the meeting's record */
  keep(card: Card, w: Written): void;
  /** the state has changed; `soon`: many of these will follow, so a few may be put together */
  changed(soon?: boolean): void;
}
const NOT_YET = '只在还没上线的新版本里有，别说成现在就能用', LATER = '后面又有新问题，这条还没答完。点“回答”接着答';
const CARDS = 8, FORGET = 10 * 60_000;
const none = (): AssistStatus => ({ on: false, judge: 'none', phase: 'idle', note: '', cards: [], shown: '', pinned: false, fresh: '' });
/** Time somebody needs to say it aloud. */
const reading = (text: string) => Math.min(25_000, Math.max(8000, text.length * 170));

export class Assist {
  readonly state = none();
  private host: AssistHost;
  private listener: Listener<Answer>;
  private run: { card: Card; ac: AbortController; done: Promise<Written | null> } | null = null;
  private queued: Need<Answer> | null = null;
  /** the card that is being answered anew: it comes back when nothing comes of that */
  private spare: Card | null = null;
  private ignored: { question: string; until: number }[] = [];
  private paid = new Meter([[6, 60_000], [60, 3_600_000]]);
  constructor(host: AssistHost) {
    this.host = host;
    this.listener = new Listener<Answer>({
      judge: () => host.judge(), lookup: (t, s) => host.approved(t, s), prior: (ids) => host.prior(ids), own: () => host.own(),
      need: (n) => this.need(n),
      phase: (phase, note) => { if (this.state.phase === phase && this.state.note === note) return; this.state.phase = phase; this.state.note = note; host.changed(); },
    });
  }

  // ───────────── hearing ─────────────
  voice() { if (this.state.on) this.listener.voice(); }
  recognizing() { if (this.state.on) this.listener.recognizing(); }
  heard(p: Piece | null, awaited = true) { if (this.state.on) this.listener.heard(p, awaited); }

  switch(on: boolean, judge: AssistStatus['judge']) {
    this.state.judge = judge;
    if (on === this.state.on) { this.host.changed(); return; }
    this.state.on = on;
    if (!on) { this.halt(); if (!this.state.pinned) this.state.shown = ''; }
    this.host.changed();
  }
  /** Stops listening to what was said so far and whatever is being written on its own account. Finished cards stay. */
  halt() { this.queued = null; this.listener.clear(); this.cancel(); }
  /** What was written under other permissions goes, except what the presenter holds on to. */
  reset() { this.halt(); this.spare = null; this.state.fresh = ''; this.state.cards = this.state.cards.filter((c) => this.state.pinned && c.id === this.state.shown); if (!this.state.cards.length) this.show(''); this.host.changed(); }
  /** The words it answers have been corrected or deleted. */
  forget(turn: string) {
    this.halt(); if (this.spare?.turns.includes(turn)) this.spare = null;
    for (const c of this.state.cards.filter((x) => x.turns.includes(turn))) this.drop(c);
    this.host.changed();
  }

  // ───────────── cards ─────────────
  private card(o: Partial<Card> & Pick<Card, 'question'>): Card {
    const c: Card = { id: randomUUID(), at: this.host.at(), auto: true, quote: '', turns: [], state: 'searching', lead: '', text: '', basis: 'model', sources: [], note: '', ...o };
    this.state.cards.push(c);
    while (this.state.cards.length > CARDS) { const old = this.state.cards.find((x) => x.id !== this.state.shown && x !== c); if (!old) break; this.drop(old); }
    return c;
  }
  private drop(c: Card) { this.state.cards = this.state.cards.filter((x) => x !== c); if (this.state.fresh === c.id) this.state.fresh = ''; if (this.state.shown === c.id) this.show(''); }
  private show(id: string) { if (this.state.shown !== id) this.state.pinned = false; this.state.shown = id; if (this.state.fresh === id || !id) this.state.fresh = ''; }
  /** until when the card in front is being read */
  private until = 0;
  /** Puts it in front, unless that would turn away what the presenter holds on to or is just saying. */
  private offer(c: Card) {
    const front = this.state.cards.find((x) => x.id === this.state.shown);
    if (front && front !== c && (this.state.pinned || (front.state === 'done' && Date.now() < this.until))) this.state.fresh = c.id; else this.show(c.id);
  }
  /** Stops what is being written. When something else came in between, the question stays with a button to answer it; what was half written does not. */
  private cancel(keep = false) {
    const run = this.run; this.run = null; if (!run) return;
    run.ac.abort();
    if (keep) Object.assign(run.card, { state: 'offer', text: '', note: LATER } satisfies Partial<Card>); else this.drop(run.card);
  }
  /** Only one matter waits its turn. The one it takes the place of stays with a button, out of the way. */
  private wait(n: Need<Answer> | null) {
    const old = this.queued; this.queued = n;
    if (old && !(n && sameQuestion(old.question, n.question))) this.card({ question: old.question, quote: old.quote, turns: [...old.ids], state: 'offer', note: LATER });
  }
  /** The question is taken up again: the card that only offered to answer it goes. */
  private retake(question: string, turns: string[] = []) { for (const c of this.state.cards.filter((x) => x.state === 'offer' && (sameQuestion(x.question, question) || x.turns.some((t) => turns.includes(t))))) this.drop(c); }

  private need(n: Need<Answer>) {
    if (!this.state.on) return;
    const t = Date.now(), same = (q: string) => sameQuestion(q, n.question);
    this.ignored = this.ignored.filter((x) => x.until > t);
    if (this.ignored.some((x) => same(x.question))) return;
    // the presenter comes first, and an answer that is held on to is written to its end
    if (this.host.busy() || (this.run && this.state.pinned && this.state.shown === this.run.card.id)) { this.wait(n); this.host.changed(); return; }
    if (this.run && (same(this.run.card.question) || same(this.run.card.quote))) { this.run.card.turns.push(...n.ids); return; }
    const old = this.state.cards.find((c) => c.state === 'done' && same(c.question));
    if (old) { old.turns.push(...n.ids); old.note = '刚才答过'; this.offer(old); this.host.changed(); return; }
    this.cancel(true); this.retake(n.question);
    const c = this.card({ question: n.question, quote: n.quote, turns: [...n.ids] });
    this.offer(c);
    if (n.prepared) {
      const a = n.prepared;
      this.finish(c, { text: a.text, engine: 'local', basis: 'fixed', lead: '', sources: a.sources.map((s) => s.title), ms: { found: n.ms, first: n.ms, total: n.ms } });
      return;
    }
    void this.answer(c, n.judged ? () => this.paid.take() : () => false, n.judged ? '自动回答次数到了上限，点“回答”继续' : '');
  }
  private async answer(c: Card, paid: () => boolean, why: string) {
    let end!: (w: Written | null) => void, written: Written | null = null;
    const ac = new AbortController(), run = this.run = { card: c, ac, done: new Promise<Written | null>((r) => { end = r; }) };
    this.host.changed();
    try {
      const w = await this.host.write(c, { signal: ac.signal, paid, pageMs: 900, show: (u) => { if (this.run === run) this.update(c, u); } });
      if (this.run === run) { this.finish(c, w); written = w; }
    } catch (e) {
      if (this.run !== run) return;
      c.text = '';
      if (e instanceof Held) { c.state = 'offer'; c.lead = e.lead; c.sources = e.sources; c.note = why; }
      else { c.state = 'offer'; c.note = '没有答成，点“回答”再试。' + String((e as Error).message).slice(0, 60); }
    } finally {
      if (this.run === run) { this.run = null; this.host.changed(); }
      end(written);
      if (!this.run) this.next();
    }
  }
  /** A matter that had to wait. */
  next() { const n = this.queued; this.queued = null; if (n) this.need(n); }

  private update(c: Card, u: { text?: string; lead?: string }) {
    if (u.lead) c.lead = u.lead;
    if (u.text) { c.text = u.text; c.state = 'writing'; }
    this.host.changed(true);
  }
  private finish(c: Card, w: Written, keep = true) {
    Object.assign(c, { text: w.text, lead: w.basis === 'model' ? w.lead : '', basis: w.basis, sources: w.sources, page: w.page, code: w.code, state: 'done', note: w.code?.state === 'next' ? NOT_YET : '', ms: w.ms } satisfies Partial<Card>);
    if (this.state.shown === c.id) this.until = Date.now() + reading(w.text);
    if (keep) this.host.keep(c, w);
    this.host.changed();
  }

  // ───────────── the presenter's own question ─────────────
  /** The same matter is being answered already: no reason to ask twice. */
  joined(turn: string | undefined) {
    const run = this.run; if (!run || !turn || !run.card.turns.includes(turn)) return null;
    this.show(run.card.id); this.host.changed();
    return run;
  }
  manual(question: string, quote: string, turns: string[], instead?: Card) {
    this.cancel(true); this.wait(null); this.listener.clear();
    if (instead) this.drop(instead);
    this.retake(question, turns);
    const c = this.card({ question, quote, turns: [...turns], auto: false });
    this.show(c.id); this.spare = instead ?? null;
    const back = () => { const old = this.spare; this.spare = null; return old === instead ? old : null; };
    return {
      card: c,
      show: (u: { text?: string; lead?: string }) => this.update(c, u),
      done: (w: Written) => { back(); this.finish(c, w, false); },
      drop: () => {
        const at = this.state.cards.indexOf(c), front = this.state.shown === c.id, old = back(); this.drop(c);
        if (old && at >= 0) { this.state.cards.splice(at, 0, old); if (front) this.show(old.id); }
        this.host.changed();
      },
    };
  }

  pick(action: CardAction, id = this.state.shown) {
    const c = this.state.cards.find((x) => x.id === id);
    if (!c) return;
    if (action === 'show') this.show(c.id);
    else if (action === 'pin') { if (this.state.shown !== c.id) this.show(c.id); this.state.pinned = !this.state.pinned; if (!this.state.pinned && this.state.fresh) this.show(this.state.fresh); }
    else if (action === 'close') this.show('');
    else if (action === 'ignore') { this.spare = null; this.ignored.push({ question: c.question, until: Date.now() + FORGET }); if (this.run?.card === c) this.cancel(); else this.drop(c); }
    else if (action === 'stop' && this.run?.card === c) this.cancel();
    this.host.changed();
  }
}
