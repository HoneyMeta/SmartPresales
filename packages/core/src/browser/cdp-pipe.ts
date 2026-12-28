// Minimal Chrome DevTools Protocol client over --remote-debugging-pipe: JSON messages separated by NUL on two inherited pipes.
// A pipe instead of a port because Chrome only allows Extensions.loadUnpacked there, and because no other program can reach it.
import type { Readable, Writable } from 'node:stream';

interface Reply { id?: number; method?: string; params?: unknown; sessionId?: string; result?: unknown; error?: { message: string } }

export class CdpPipe {
  private readonly out: Writable;
  private nextId = 1;
  private readonly waiting = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private readonly handlers = new Set<(method: string, params: never, sessionId?: string) => void>();
  private chunks: Buffer[] = [];
  closed = false;

  constructor(out: Writable, input: Readable) {
    this.out = out;
    out.on('error', () => this.end());
    input.on('error', () => this.end());
    input.on('close', () => this.end());
    input.on('data', (d: Buffer) => this.feed(d));
  }

  private feed(d: Buffer) {
    let from = 0;
    for (let at = d.indexOf(0, from); at >= 0; at = d.indexOf(0, from)) {
      this.chunks.push(d.subarray(from, at));
      const text = Buffer.concat(this.chunks).toString('utf8');
      this.chunks = [];
      from = at + 1;
      try { this.dispatch(JSON.parse(text) as Reply); } catch { /* not for us */ }
    }
    if (from < d.length) this.chunks.push(d.subarray(from));
  }
  private dispatch(m: Reply) {
    if (m.id !== undefined) {
      const w = this.waiting.get(m.id);
      if (!w) return;
      this.waiting.delete(m.id);
      clearTimeout(w.timer);
      if (m.error) w.reject(new Error(m.error.message)); else w.resolve(m.result as never);
    } else if (m.method) for (const h of [...this.handlers]) h(m.method, m.params as never, m.sessionId);
  }

  send<T = Record<string, unknown>>(method: string, params: object = {}, opts: { sessionId?: string; timeout?: number } = {}): Promise<T> {
    if (this.closed) return Promise.reject(new Error('Chrome 已关闭'));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error(`Chrome 没有响应（${method}）`)); }, opts.timeout ?? 15_000);
      this.waiting.set(id, { resolve: resolve as (v: never) => void, reject, timer });
      this.out.write(JSON.stringify({ id, method, params, sessionId: opts.sessionId }) + '\0');
    });
  }
  on(h: (method: string, params: never, sessionId?: string) => void): () => void { this.handlers.add(h); return () => { this.handlers.delete(h); }; }

  /** Runs an expression in a target (page or service worker) and returns its JSON value. */
  async evaluate<T>(targetId: string, expression: string): Promise<T> {
    const { sessionId } = await this.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
    try {
      const r = await this.send<{ result: { value?: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>(
        'Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, { sessionId });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value as T;
    } finally {
      // An attached service worker is never stopped by Chrome, so always let go of it.
      await this.send('Target.detachFromTarget', { sessionId }).catch(() => {});
    }
  }

  end() {
    if (this.closed) return;
    this.closed = true;
    for (const w of this.waiting.values()) { clearTimeout(w.timer); w.reject(new Error('Chrome 已关闭')); }
    this.waiting.clear();
  }
}
