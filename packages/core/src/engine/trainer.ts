// Hands-on training: the learner operates, the system says what to do, shows where when asked (or when they are stuck), and checks
// the result on the page. Any script works: a step without its own `train` block is turned into an exercise from its actions.
import type { BrowserDriver } from '../browser/types.ts';
import { allowedHosts } from '../pack/load.ts';
import { allSteps, toLocators, type Action, type Condition, type Pack, type Step, type Target } from '../pack/schema.ts';
import type { SpeechService } from '../speech/service.ts';
import { builtinVars, describe, fill, perform, type Vars } from './actions.ts';
import type { AudioOut, FlatStep, Playback } from './types.ts';

export interface Exercise { stepId: string; title: string; section: string; task: string; say: string; target?: Target; expect: Condition; hint?: string; must: boolean }
export interface ExerciseResult { stepId: string; title: string; ok: boolean; skipped: boolean; hints: number; shown: boolean; ms: number }
export interface TrainingState {
  phase: 'idle' | 'working' | 'passed' | 'finished';
  title: string; index: number; total: number;
  exercise: Exercise | null; hintLevel: 0 | 1 | 2;
  results: ExerciseResult[]; message: string;
}
export interface TrainingReport { packId: string; scriptId: string; title: string; learner: string; at: number; ms: number; results: ExerciseResult[]; passed: number; total: number }

const VERB: Record<string, string> = { click: '点击', type: '填写', select: '选择', press: '按键' };
const nameOf = (t: Target) => { const l = toLocators(t).find((x) => x.name || x.text || x.label || x.placeholder); return l ? `“${l.name || l.text || l.label || l.placeholder}”` : ''; };
/** The exercise for a step: its own, or one made from what the script does. Steps that only show something have none. */
export function exerciseOf(f: FlatStep): Exercise | null {
  const s = f.step, base = { stepId: s.id, title: s.title, section: f.section.title, say: s.say, must: !!s.must };
  if (s.train) return { ...base, task: s.train.task, target: s.train.target, expect: s.train.expect, hint: s.train.hint };
  const own = s.actions.filter((a) => VERB[a.do] && !a.optional), last = own[own.length - 1];
  const expect = s.check ?? (last?.do === 'type' ? { value: { target: last.target, equals: last.text } } : undefined);
  if (!last || !expect) return null;
  const said = own.map((a: any) => `${VERB[a.do]}${a.target ? nameOf(a.target) : ''}${a.do === 'type' ? `：${a.text}` : a.do === 'select' ? `：${a.option}` : a.do === 'press' ? ` ${a.keys}` : ''}`);
  // a place known only by its address in the page cannot be put into words
  const named = own.every((a: any) => !a.target || nameOf(a.target));
  return { ...base, task: named ? `${s.title}：${said.join('，然后')}` : `${s.title}：照演示的做一遍，不确定就看提示`, target: (own[0] as any).target, expect };
}

export interface TrainerDeps { browser: BrowserDriver; speech: SpeechService; audio: AudioOut; /** show where to click after this long without progress */ hintAfterMs?: number; voice: () => boolean; pollMs?: number }
export class Trainer {
  state: TrainingState = { phase: 'idle', title: '', index: 0, total: 0, exercise: null, hintLevel: 0, results: [], message: '' };
  private d: TrainerDeps; private cbs = new Set<(s: TrainingState) => void>();
  private ac = new AbortController(); private stepAc = new AbortController(); private pb: Playback | null = null;
  private skip = false; private shown = false; private hints = 0;
  constructor(d: TrainerDeps) { this.d = d; }
  onState(cb: (s: TrainingState) => void) { this.cbs.add(cb); return () => { this.cbs.delete(cb); }; }
  private set(p: Partial<TrainingState>) { this.state = { ...this.state, ...p }; for (const cb of this.cbs) cb(this.state); }

  async run(pack: Pack, scriptId: string, opts: { baseUrl: string; learner?: string; steps?: string[]; vars?: Vars }): Promise<TrainingReport> {
    this.stop();
    const script = pack.scripts.find((s) => s.id === scriptId);
    if (!script) throw new Error(`找不到脚本：${scriptId}`);
    const ac = this.ac = new AbortController(), vars = { ...builtinVars(), ...script.vars, ...opts.vars }, t0 = Date.now(), results: ExerciseResult[] = [];
    const todo = allSteps(script).map((f) => ({ f, ex: exerciseOf(f) })).filter((x) => !opts.steps?.length || opts.steps.includes(x.f.step.id));
    const total = todo.filter((x) => x.ex).length;
    if (!total) throw new Error('这个脚本里没有可以练习的步骤');
    const b = this.d.browser; b.allowHosts(allowedHosts(pack, opts.baseUrl));
    this.set({ phase: 'working', title: script.title, index: 0, total, results: [], message: '', exercise: null });
    let n = 0, section = '';
    for (const { f, ex } of todo) {
      if (ac.signal.aborted) break;
      const ctx = { browser: b, manifest: pack.manifest, baseUrl: opts.baseUrl, vars, llm: null, doneWrites: new Set<string>(), signal: ac.signal, gate: async () => {} };
      const prepare = async (as: Action[]) => { for (const a of as) await perform(ctx, f.step, -1, { ...a, optional: true }); };
      if (section !== f.section.id) {
        section = f.section.id; const e = f.section.enter;
        // no need to load the first page of a section when the step opens its own
        if (e?.url && !f.step.actions.some((a) => a.do === 'goto')) await prepare([{ do: 'goto', url: e.url }]);
        await prepare(e?.actions ?? []);
      }
      if (!ex) { await prepare(f.step.actions.filter((a) => !a.writes)); continue; }
      // opening the right page is the teacher's job, the operation is the learner's
      await prepare(f.step.actions.filter((a) => a.do === 'goto' || a.do === 'fetch' || a.do === 'closeDialogs'));
      const task = fill(ex.task, vars).text;
      this.stepAc = new AbortController(); this.skip = false; this.shown = false; this.hints = 0;
      this.set({ phase: 'working', index: n, exercise: { ...ex, task }, hintLevel: 0, message: '' });
      await b.card({ kind: 'task', title: `第 ${n + 1} 题，共 ${total} 题`, body: task }).catch(() => {});
      this.speak(`${task}。`, pack);
      const t = performance.now(), ok = await this.wait(JSON.parse(fill(JSON.stringify(ex.expect), vars).text), ac.signal);
      if (ac.signal.aborted) break;
      results.push({ stepId: ex.stepId, title: ex.title, ok, skipped: !ok, hints: this.hints, shown: this.shown, ms: Math.round(performance.now() - t) });
      await b.highlight(null).catch(() => {});
      this.set({ phase: 'passed', results: [...results], message: ok ? '做对了' : '已跳过' });
      if (ok) { await b.card({ kind: 'notice', title: '做对了' }).catch(() => {}); this.speak('做对了。', pack); }
      await new Promise((r) => setTimeout(r, ok ? 1400 : 200));
      n++;
    }
    this.pb?.stop(); await b.clearOverlay().catch(() => {});
    this.set({ phase: ac.signal.aborted ? 'idle' : 'finished', exercise: null });
    return { packId: pack.manifest.id, scriptId, title: script.title, learner: opts.learner ?? '', at: t0, ms: Date.now() - t0, results, passed: results.filter((r) => r.ok).length, total };
  }

  private speak(text: string, pack: Pack) {
    this.pb?.stop(); if (!this.d.voice()) return;
    const sig = this.stepAc.signal;
    void this.d.speech.clip({ text, pronunciations: pack.manifest.pronunciations, signal: sig }).then((c) => { if (!sig.aborted && !this.ac.signal.aborted) this.pb = this.d.audio.play(c, () => {}); }, () => { /* the task is on screen anyway */ });
  }
  private async wait(expect: Condition, signal: AbortSignal): Promise<boolean> {
    const start = performance.now(), after = this.d.hintAfterMs ?? 40000;
    while (!signal.aborted && !this.skip) {
      if ((await this.d.browser.check(expect, { timeout: 0 })).ok) { this.stepAc.abort(); return true; }
      if (!this.hints && performance.now() - start > after) await this.hint();
      await new Promise((r) => setTimeout(r, this.d.pollMs ?? 400));
    }
    this.stepAc.abort();
    return false;
  }
  /** First time: words. Second time: shows the place. */
  async hint() {
    const ex = this.state.exercise; if (!ex) return;
    this.hints++;
    if (this.state.hintLevel === 0 && ex.hint) { this.set({ hintLevel: 1, message: ex.hint }); await this.d.browser.card({ kind: 'task', title: '提示', body: `${ex.task}\n${ex.hint}` }).catch(() => {}); return; }
    this.shown = true;
    const found = ex.target ? await this.d.browser.highlight(ex.target, { caption: '在这里操作', style: 'spotlight' }).catch(() => false) : false;
    this.set({ hintLevel: 2, message: found ? '已在页面上圈出来' : `完成后应该看到：${describe(ex.expect)}` });
  }
  skipOne() { this.skip = true; }
  stop() { this.ac.abort(); this.stepAc.abort(); this.pb?.stop(); }
}
