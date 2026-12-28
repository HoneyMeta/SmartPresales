// Long jobs with progress and a cancel button: downloads, indexing, voice generation, exports.
import type { TaskState } from '../shared/events.ts';

export interface TaskHandle { signal: AbortSignal; progress(done: number, total: number, detail?: string): void }
export class Tasks {
  private live = new Map<string, { ac: AbortController; state: TaskState }>();
  private emit: (t: TaskState) => void; private clean: (s: string) => string;
  constructor(emit: (t: TaskState) => void, clean: (s: string) => string) { this.emit = emit; this.clean = clean; }
  list() { return [...this.live.values()].map((x) => x.state); }
  busy(id: string) { return this.live.has(id); }
  cancel(id: string) { this.live.get(id)?.ac.abort(); }
  async run<T>(id: string, title: string, job: (t: TaskHandle) => Promise<T>): Promise<T> {
    if (this.live.has(id)) throw new Error(`“${title}”正在进行，请等它完成`);
    const ac = new AbortController(), x = { ac, state: { id, title, done: 0, total: 0, detail: '', state: 'running' } as TaskState };
    this.live.set(id, x); this.emit(x.state);
    let last = 0;
    const set = (p: Partial<TaskState>, force = false) => { x.state = { ...x.state, ...p }; const n = Date.now(); if (force || n - last > 100) { last = n; this.emit(x.state); } };
    try {
      const v = await job({ signal: ac.signal, progress: (done, total, detail) => set({ done, total, detail: detail ?? x.state.detail }, done === total) });
      this.live.delete(id); set({ state: ac.signal.aborted ? 'cancelled' : 'done' }, true);
      return v;
    } catch (e) {
      this.live.delete(id);
      set(ac.signal.aborted ? { state: 'cancelled' } : { state: 'error', error: this.clean((e as Error).message) }, true);
      if (ac.signal.aborted) throw new Error('已取消');
      throw e;
    }
  }
}
