// Runs the embedding and reranking models. Separate process: onnxruntime-node cannot share one with the speech libraries, and the
// memory (about 0.6 GB with both models) goes back to the system when the process ends.
// Bundle on its own with onnxruntime-node external.
import { existsSync, readFileSync } from 'node:fs';
import { constants, setPriority } from 'node:os';
import { join } from 'node:path';
import { Tokenizer } from '@huggingface/tokenizers';
import type { InferenceSession, Tensor } from 'onnxruntime-node';
import { serve } from '../util/worker.ts';

if (process.env.SP_WORKER_LOW_PRIORITY === '1') try { setPriority(constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* only a courtesy */ }

interface Model { session: InferenceSession; tokenizer: Tokenizer; tensor: typeof Tensor; pad: number }
const models = new Map<string, Promise<Model>>();

const json = (p: string) => JSON.parse(readFileSync(p, 'utf8')) as Record<string, any>;
function load(dir: string, threads: number): Promise<Model> {
  let m = models.get(dir);
  if (!m) {
    models.set(dir, (m = (async () => {
      const file = ['model_int8.onnx', 'model_quantized.onnx', 'model.onnx'].map((f) => join(dir, 'onnx', f)).find(existsSync);
      if (!file) throw new Error(`模型文件不完整：${dir}`);
      const ort = (await import('onnxruntime-node')) as typeof import('onnxruntime-node') & { default?: typeof import('onnxruntime-node') };
      const { InferenceSession: S, Tensor: T } = ort.default ?? ort;
      const session = await S.create(file, { intraOpNumThreads: threads, interOpNumThreads: 1, graphOptimizationLevel: 'all', logSeverityLevel: 3 });
      return { session, tokenizer: new Tokenizer(json(join(dir, 'tokenizer.json')), json(join(dir, 'tokenizer_config.json'))), tensor: T, pad: Number(json(join(dir, 'config.json')).pad_token_id ?? 0) };
    })()));
    // a failed load may be retried (file still being copied)
    m.catch(() => models.delete(dir));
  }
  return m;
}

/** Runs all inputs in batches of similar length: padding is wasted time. `take` reads the first output for each input. */
async function run(m: Model, inputs: number[][], take: (data: Float32Array, row: number, stride: number, index: number) => void): Promise<void> {
  const order = inputs.map((_, i) => i).sort((a, b) => inputs[a]!.length - inputs[b]!.length);
  for (let at = 0; at < order.length;) {
    let n = 0;
    while (at + n < order.length && n < 16 && inputs[order[at + n]!]!.length * (n + 1) <= 4096) n++;
    const batch = order.slice(at, at + Math.max(1, n));
    at += batch.length;
    const len = Math.max(...batch.map((i) => inputs[i]!.length)), size = batch.length * len;
    const ids = new BigInt64Array(size).fill(BigInt(m.pad)), mask = new BigInt64Array(size);
    batch.forEach((i, r) => inputs[i]!.forEach((t, k) => { ids[r * len + k] = BigInt(t); mask[r * len + k] = 1n; }));
    const dims = [batch.length, len];
    const feed: Record<string, Tensor> = { input_ids: new m.tensor('int64', ids, dims), attention_mask: new m.tensor('int64', mask, dims) };
    if (m.session.inputNames.includes('token_type_ids')) feed.token_type_ids = new m.tensor('int64', new BigInt64Array(size), dims);
    const res = await m.session.run(feed);
    const out = res[m.session.outputNames[0]!]!, data = out.data as Float32Array;
    batch.forEach((i, r) => take(data, r, data.length / batch.length, i));
    for (const t of Object.values(res)) t.dispose();
  }
}

serve({
  /** → one vector per text: first token ([CLS]) of the last layer, normalized, as BGE models are trained */
  async embed({ dir, texts, dim, threads, max }: { dir: string; texts: string[]; dim: number; threads: number; max: number }): Promise<Float32Array> {
    const m = await load(dir, threads);
    const out = new Float32Array(texts.length * dim);
    await run(m, texts.map((t) => m.tokenizer.encode(t, { truncation: true, max_length: max }).ids), (data, row, stride, i) => {
      const v = data.subarray(row * stride, row * stride + dim);
      let n = 0;
      for (const x of v) n += x * x;
      n = Math.sqrt(n) || 1;
      for (let k = 0; k < dim; k++) out[i * dim + k] = v[k]! / n;
    });
    return out;
  },
  /** → one score 0–1 per passage */
  async rerank({ dir, query, passages, threads, max }: { dir: string; query: string; passages: string[]; threads: number; max: number }): Promise<Float32Array> {
    const m = await load(dir, threads);
    const out = new Float32Array(passages.length);
    await run(m, passages.map((p) => m.tokenizer.encode(query, { text_pair: p, truncation: 'only_second', max_length: max }).ids), (data, row, stride, i) => { out[i] = 1 / (1 + Math.exp(-data[row * stride]!)); });
    return out;
  },
});
