// Embedding and reranking through online services.
import { netError, normalizeBaseUrl, splitKeys, toApiError } from '../../llm/client.ts';
import { ApiError } from '../../llm/types.ts';
import type { Embedder, Reranker } from '../types.ts';
import { clip } from '../text.ts';

export interface ApiModelConfig { provider: string; baseUrl: string; apiKey: string; model: string; timeoutMs?: number; fetchFn?: typeof fetch }

/** POST with retries for busy servers, and the next key when one is rejected or used up. */
function poster(cfg: ApiModelConfig) {
  const keys = splitKeys(cfg.apiKey), f = cfg.fetchFn ?? fetch;
  let k = 0;
  return async <T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted) throw new ApiError('cancelled', '已取消');
      const timeout = AbortSignal.timeout(cfg.timeoutMs ?? 30_000), key = keys[k % Math.max(1, keys.length)];
      try {
        const res = await f(url, { method: 'POST', signal: signal ? AbortSignal.any([signal, timeout]) : timeout, headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(body) });
        if (!res.ok) {
          const wait = Number(res.headers.get('retry-after'));
          const err = await toApiError(res, keys);
          if (['auth', 'quota', 'rate_limit'].includes(err.code) && keys.length > 1 && attempt < keys.length - 1) { k++; continue; }
          if ((err.code === 'rate_limit' || err.code === 'server') && attempt < 3) { await pause(wait > 0 && wait < 20 ? wait * 1000 : 800 * 2 ** attempt, signal); continue; }
          throw err;
        }
        return (await res.json()) as T;
      } catch (e) {
        if (signal?.aborted) throw new ApiError('cancelled', '已取消');
        const err = netError(e, keys);
        if (err.code === 'network' && attempt < 2) { await pause(600 * 2 ** attempt, signal); continue; }
        throw err;
      }
    }
  };
}
const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const stop = () => { clearTimeout(t); reject(new ApiError('cancelled', '已取消')); };
  const t = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
  signal?.addEventListener('abort', stop, { once: true });
});

/** OpenAI-compatible /embeddings. */
export function createApiEmbedder(cfg: ApiModelConfig & { dim?: number; batch?: number; /** longest text in units (about one Chinese character each) */ maxUnits?: number }): Embedder {
  const post = poster(cfg), url = `${normalizeBaseUrl(cfg.baseUrl)}/embeddings`;
  let batch = cfg.batch ?? 16, dim = cfg.dim ?? 0, limit = cfg.maxUnits ?? 2000, sendDim = !!cfg.dim;
  // Qwen and BGE document an instruction for the question side; other models take the plain question
  const prefix = /bge-(small|base|large)-zh/i.test(cfg.model) ? '为这个句子生成表示以用于检索相关文章：' : '';

  async function part(texts: string[], signal?: AbortSignal): Promise<Float32Array[]> {
    try {
      const r = await post<{ data?: { index?: number; embedding: number[] }[] }>(url, { model: cfg.model, input: texts.map((t) => clip(t, limit) || ' '), encoding_format: 'float', ...(sendDim ? { dimensions: dim } : {}) }, signal);
      if (r.data?.length !== texts.length) throw new ApiError('server', '向量接口返回的数量不对，请检查模型名是不是向量模型');
      const out: Float32Array[] = [];
      r.data.forEach((d, i) => { out[d.index ?? i] = Float32Array.from(d.embedding); });
      const n = out[0]!.length;
      if (cfg.dim && n !== cfg.dim) throw new ApiError('bad_request', `向量维度不一致：设置的是 ${cfg.dim}，接口返回 ${n}`);
      if (!cfg.dim && dim && n !== dim) throw new ApiError('server', `向量维度变了：之前是 ${dim}，现在是 ${n}`);
      dim = n;
      return out;
    } catch (e) {
      const err = e as ApiError;
      if (err.code !== 'bad_request') throw err;
      // the reasons a correct request is refused: unknown `dimensions`, too many texts, text too long
      if (sendDim && /dimension/i.test(err.message) && !/维度不一致/.test(err.message)) { sendDim = false; return part(texts, signal); }
      if (texts.length > 1) { batch = Math.max(1, Math.min(batch, texts.length >> 1)); const h = texts.length >> 1; return [...(await part(texts.slice(0, h), signal)), ...(await part(texts.slice(h), signal))]; }
      if (limit > 400 && /length|token|long|too large|超/i.test(err.message)) { limit = Math.round(limit / 2); return part(texts, signal); }
      throw err;
    }
  }
  return {
    id: `${cfg.provider}/${cfg.model}@${cfg.dim ?? 'auto'}`,
    get dim() { return dim; },
    async embed(texts, kind, signal) {
      const input = kind === 'query' && prefix ? texts.map((t) => prefix + t) : texts;
      const out: Float32Array[] = [];
      for (let i = 0; i < input.length;) { const n = batch; out.push(...(await part(input.slice(i, i + n), signal))); i += n; }
      return out;
    },
  };
}

type RerankItem = { index?: number; relevance_score?: number; score?: number };
/** /rerank as offered by Jina, Cohere, SiliconFlow, Voyage and TEI, and Alibaba Cloud's own request format. */
export function createApiReranker(cfg: ApiModelConfig): Reranker {
  const post = poster(cfg), raw = cfg.baseUrl.trim().replace(/#$/, '').replace(/\/+$/, '');
  const dashscope = /dashscope/i.test(raw) && !/compatible-api/.test(raw);
  // Alibaba Cloud's chat address does not serve reranking; its native path is used whichever address was entered
  const url = dashscope ? `${new URL(raw).origin}/api/v1/services/rerank/text-rerank/text-rerank` : /\/reranks?$/.test(raw) ? raw : `${normalizeBaseUrl(cfg.baseUrl)}/${/compatible-api/.test(raw) ? 'reranks' : 'rerank'}`;
  return {
    id: `${cfg.provider}/${cfg.model}`,
    async rerank(query, passages, signal) {
      if (!passages.length) return [];
      const docs = passages.map((p) => clip(p, 1500) || ' ');
      const r = await post<{ results?: RerankItem[]; data?: RerankItem[]; output?: { results?: RerankItem[] } } | RerankItem[]>(url,
        dashscope ? { model: cfg.model, input: { query, documents: docs }, parameters: { return_documents: false, top_n: docs.length } } : { model: cfg.model, query, documents: docs, top_n: docs.length, return_documents: false }, signal);
      const items = Array.isArray(r) ? r : (r.results ?? r.output?.results ?? r.data);
      if (!items?.length) throw new ApiError('server', '重排接口没有返回结果，请检查模型名是不是重排模型');
      const out = passages.map(() => 0);
      const scores = items.map((x) => x.relevance_score ?? x.score ?? 0);
      // some services return raw logits
      const logits = scores.some((s) => s < 0 || s > 1);
      items.forEach((x, i) => { const k = x.index ?? i; if (k in out) out[k] = logits ? 1 / (1 + Math.exp(-scores[i]!)) : scores[i]!; });
      return out;
    },
  };
}
