// Runs a worker file in its own process and calls functions in it. Native speech and embedding libraries each bring their own
// onnxruntime.dll and cannot share a process; a crash there also must not take the client down.
import { fork, type ChildProcess } from 'node:child_process';

export interface WorkerOptions {
  file: string;
  name: string;
  env?: Record<string, string>;
  /** stop the process after this long without calls, to give the memory back */
  idleMs?: number;
  log?: (line: string) => void;
}
type Reply = { id: number; ok: boolean; value?: unknown; error?: string };

export class WorkerClient {
  private p: ChildProcess | null = null;
  private seq = 0;
  private waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private idle: NodeJS.Timeout | undefined;
  private opts: WorkerOptions;
  constructor(opts: WorkerOptions) { this.opts = opts; }

  private start(): ChildProcess {
    if (this.p) return this.p;
    // under Electron, fork() runs its own binary as plain Node
    const p = fork(this.opts.file, [], { serialization: 'advanced', stdio: ['ignore', 'pipe', 'pipe', 'ipc'], execArgv: [], env: { ...process.env, ...this.opts.env } });
    p.on('message', (m) => {
      const r = m as Reply, w = this.waiting.get(r.id);
      if (!w) return;
      this.waiting.delete(r.id);
      if (r.ok) w.resolve(r.value); else w.reject(new Error(r.error));
      this.touch();
    });
    const tail: string[] = [];
    const out = (b: Buffer) => { for (const l of b.toString().split(/\r?\n/)) if (l.trim()) { tail.push(l); if (tail.length > 20) tail.shift(); this.opts.log?.(`[${this.opts.name}] ${l}`); } };
    p.stdout?.on('data', out); p.stderr?.on('data', out);
    const gone = (why: string) => {
      if (this.p !== p) return;
      this.p = null;
      const e = new Error(`${this.opts.name}意外退出（${why}）${tail.length ? '：' + tail.slice(-3).join(' ') : ''}`);
      for (const w of this.waiting.values()) w.reject(e);
      this.waiting.clear();
    };
    p.on('error', (e) => gone(e.message)); p.on('exit', (c, s) => gone(String(s ?? c)));
    return (this.p = p);
  }
  private touch() {
    clearTimeout(this.idle);
    if (this.opts.idleMs && !this.waiting.size) { this.idle = setTimeout(() => this.close(), this.opts.idleMs); this.idle.unref(); }
  }

  call<T>(op: string, args: unknown, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<T> {
    const p = this.start(), id = ++this.seq;
    clearTimeout(this.idle);
    return new Promise<T>((resolve, reject) => {
      const done = () => { clearTimeout(t); opts.signal?.removeEventListener('abort', onAbort); };
      const fail = (m: string) => { this.waiting.delete(id); done(); reject(new Error(m)); };
      const onAbort = () => fail('已取消');
      const t = setTimeout(() => fail(`${this.opts.name}没有响应`), opts.timeoutMs ?? 120000);
      this.waiting.set(id, { resolve: (v) => { done(); resolve(v); }, reject: (e) => { done(); reject(e); } });
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      p.send({ id, op, args }, (e) => { if (!e) return; if (this.p === p) { this.p = null; p.kill(); } fail(e.message); });
    });
  }
  close() { clearTimeout(this.idle); const p = this.p; this.p = null; p?.kill(); for (const w of this.waiting.values()) w.reject(new Error('已关闭')); this.waiting.clear(); }
}

/** Worker side: answers calls with the given functions, one at a time. */
export function serve(ops: Record<string, (args: any) => unknown>) {
  let chain = Promise.resolve();
  process.on('message', (m: { id: number; op: string; args: unknown }) => {
    chain = chain.then(async () => {
      let r: Reply;
      try {
        const f = ops[m.op];
        if (!f) throw new Error(`没有这个功能：${m.op}`);
        r = { id: m.id, ok: true, value: await f(m.args) };
      } catch (e) { r = { id: m.id, ok: false, error: (e as Error)?.message ?? String(e) }; }
      process.send?.(r);
    });
  });
  process.on('disconnect', () => process.exit(0));
}
