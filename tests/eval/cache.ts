// Remembers what the local models returned, so that repeating an evaluation after a change of prompts costs no computing time.
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Embedder, Reranker } from '../../packages/core/src/rag/index.ts';

const key = (...parts: string[]): string => createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 40);

/** Three tries: a service that does not answer in time says nothing about the quality that is being measured. */
export async function again<T>(f: () => Promise<T>): Promise<T> {
  for (let n = 1; ; n++) try { return await f(); } catch (e) { if (n === 3) throw e; await new Promise((r) => setTimeout(r, 3000 * n)); }
}

export function cached(file: string) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 10000; CREATE TABLE IF NOT EXISTS results(key TEXT PRIMARY KEY, value BLOB NOT NULL) WITHOUT ROWID');
  const get = db.prepare('SELECT value FROM results WHERE key = ?'), put = db.prepare('INSERT OR REPLACE INTO results(key, value) VALUES(?, ?)');
  /** Asks the model only for what is not known yet. */
  async function through(keys: string[], ask: (missing: number[]) => Promise<Float32Array[]>): Promise<Float32Array[]> {
    const known = keys.map((k) => get.get(k)?.value as Uint8Array | undefined), missing = keys.flatMap((_k, i) => (known[i] ? [] : [i]));
    store.hits += keys.length - missing.length;
    // in small steps: on a busy computer a large request may run into its time limit, and what is done stays done
    for (let at = 0; at < missing.length; at += 8) {
      const some = missing.slice(at, at + 8), fresh = await again(() => ask(some));
      some.forEach((i, n) => { known[i] = new Uint8Array(fresh[n]!.slice().buffer); put.run(keys[i]!, known[i]); });
    }
    return known.map((b) => new Float32Array(b!.slice().buffer));
  }
  const store = {
    hits: 0,
    embedder: (e: Embedder | null): Embedder | null => e && {
      get id() { return e.id; }, get dim() { return e.dim; },
      embed: (texts, kind, signal) => through(texts.map((t) => key(e.id, kind, t)), (m) => e.embed(m.map((i) => texts[i]!), kind, signal)),
    },
    reranker: (r: Reranker | null): Reranker | null => r && {
      get id() { return r.id; },
      rerank: async (q, passages, signal) => (await through(passages.map((p) => key(r.id, q, p)), async (m) => (await r.rerank(q, m.map((i) => passages[i]!), signal)).map((x) => Float32Array.of(x)))).map((x) => x[0]!),
    },
    close: () => db.close(),
  };
  return store;
}
