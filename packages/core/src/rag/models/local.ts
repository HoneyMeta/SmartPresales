// Embedding and reranking models that run on this computer, in a worker process.
import { existsSync, readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { basename, join } from 'node:path';
import { ApiError } from '../../llm/types.ts';
import { WorkerClient } from '../../util/worker.ts';
import type { Embedder, Reranker } from '../types.ts';

export interface LocalModelOptions {
  /** the bundled (or .ts) embed-worker file */
  workerPath: string;
  /** folder with config.json, tokenizer.json, tokenizer_config.json and onnx/model_int8.onnx */
  embedDir?: string;
  rerankDir?: string;
  env?: Record<string, string>;
  /** CPU threads per model (default: a quarter of the logical processors, at most 4) */
  threads?: number;
  /** gives way to every other program, for bulk work such as evaluation (default false) */
  lowPriority?: boolean;
  /** the process ends after this long without work (default 10 minutes) and starts again when needed */
  idleMs?: number;
  log?: (line: string) => void;
}
export interface LocalModels {
  embedder: Embedder | null;
  reranker: Reranker | null;
  /** loads the models now instead of with the first question (takes a few seconds) */
  warmup(): Promise<void>;
  close(): void;
}

/** Is this folder a complete model? For the settings page and the download check. */
export const isModelDir = (dir: string): boolean =>
  ['config.json', 'tokenizer.json', 'tokenizer_config.json'].every((f) => existsSync(join(dir, f))) && ['model_int8.onnx', 'model_quantized.onnx', 'model.onnx'].some((f) => existsSync(join(dir, 'onnx', f)));

const config = (dir: string) => {
  if (!isModelDir(dir)) throw new Error(`模型文件不完整，请重新下载：${dir}`);
  return JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')) as { hidden_size?: number; max_position_embeddings?: number };
};
/** BGE v1.5 models expect an instruction in front of questions, never in front of passages. */
const instruction = (name: string): string => (/bge-(small|base|large)-zh/i.test(name) ? '为这个句子生成表示以用于检索相关文章：' : /bge-(small|base|large)-en/i.test(name) ? 'Represent this sentence for searching relevant passages: ' : '');

export function createLocalModels(o: LocalModelOptions): LocalModels {
  // the browser being demonstrated and the speech model need the computer as well
  const threads = Math.max(1, Math.floor(o.threads ?? Math.min(4, cpus().length / 4)));
  const worker = new WorkerClient({ file: o.workerPath, name: '本地检索模型', idleMs: o.idleMs ?? 600_000, env: { ...o.env, ...(o.lowPriority ? { SP_WORKER_LOW_PRIORITY: '1' } : {}) }, ...(o.log ? { log: o.log } : {}) });
  let closed = false;

  async function call<T>(op: string, args: object, signal?: AbortSignal, timeoutMs = 60_000): Promise<T> {
    for (let crashed = false, waited = 0; ;) {
      if (closed) throw new Error('本地检索模型已关闭');
      if (signal?.aborted) throw new ApiError('cancelled', '已取消');
      try { return await worker.call<T>(op, { ...args, threads }, { timeoutMs, ...(signal ? { signal } : {}) }); } catch (e) {
        if (signal?.aborted) throw new ApiError('cancelled', '已取消');
        const m = (e as Error).message;
        // a stuck process stays stuck: end it, the next call starts a new one
        if (/没有响应/.test(m)) { worker.close(); throw e; }
        // the process is gone but its exit has not been reported yet; until then a new call would go to the dead one again
        if (/EPIPE|channel closed/i.test(m) && waited < 100 && !closed) { if (!waited++) o.log?.('本地检索模型的进程已经退出，正在重新启动'); await new Promise((r) => setTimeout(r, 50)); continue; }
        // it crashed, perhaps because of another request: one fresh start
        if (/意外退出|已关闭/.test(m) && !crashed && !closed) { crashed = true; o.log?.(`${m}，正在重新启动`); continue; }
        throw e;
      }
    }
  }

  // The worker answers in order. Indexing sends one small batch at a time, so a question asked meanwhile waits for one batch only.
  let background: Promise<unknown> = Promise.resolve();

  let embedder: Embedder | null = null;
  if (o.embedDir) {
    const dir = o.embedDir, c = config(dir), name = basename(dir), dim = c.hidden_size ?? 512, prefix = instruction(name);
    const max = Math.min(512, c.max_position_embeddings ?? 512);
    const split = (flat: Float32Array) => Array.from({ length: flat.length / dim }, (_, i) => flat.slice(i * dim, (i + 1) * dim));
    embedder = {
      id: `local/${name}@${dim}`, dim,
      async embed(texts, kind, signal) {
        if (!texts.length) return [];
        const input = kind === 'query' ? texts.map((t) => prefix + t) : texts;
        if (kind === 'query') return split(await call<Float32Array>('embed', { dir, texts: input, dim, max }, signal));
        const out: Float32Array[] = [];
        for (let i = 0; i < input.length; i += 16) {
          const p = background.then(() => call<Float32Array>('embed', { dir, texts: input.slice(i, i + 16), dim, max }, signal, 120_000));
          background = p.catch(() => {});
          out.push(...split(await p));
        }
        return out;
      },
    };
  }
  let reranker: Reranker | null = null;
  // one at a time as well, so that the time limit of a request does not include waiting for others
  let ranking: Promise<unknown> = Promise.resolve();
  if (o.rerankDir) {
    const dir = o.rerankDir;
    config(dir);
    reranker = {
      id: `local/${basename(dir)}`,
      async rerank(query, passages, signal) {
        if (!passages.length) return [];
        const p = ranking.then(() => call<Float32Array>('rerank', { dir, query: query.slice(0, 400), passages, max: 512 }, signal));
        ranking = p.catch(() => {});
        return Array.from(await p);
      },
    };
  }
  return {
    embedder, reranker,
    async warmup() { await embedder?.embed(['你好'], 'query'); await reranker?.rerank('你好', ['你好']); },
    close() { closed = true; worker.close(); },
  };
}
