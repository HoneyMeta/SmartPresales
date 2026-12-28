// Chat client for OpenAI-compatible endpoints (/chat/completions). One request path: always streamed, so the first token and
// partial text are available to every caller, with plain JSON replies accepted as well (some gateways ignore `stream`).
import { ApiError, type ChatMessage, type ChatOptions, type ChatResult, type LlmClient } from './types.ts';

export interface LlmConfig {
  /** provider id used in LlmClient.id */
  provider: string;
  baseUrl: string;
  /** one key, or several separated by commas: the next one is used when a key is rejected or out of quota */
  apiKey: string;
  model: string;
  vision?: boolean;
  headers?: Record<string, string>;
  /** extra body fields, e.g. { enable_thinking: false } */
  extraBody?: Record<string, unknown>;
  /** no first byte within this time → timeout */
  timeoutMs?: number;
  /** how often the same request is tried again after a short wait when the service is limited, broken or out of reach (2); 0 when another one stands by */
  retries?: number;
  fetchFn?: typeof fetch;
}

/** https://host/v1 from whatever the user pasted: trailing slashes and full endpoint paths are removed. A trailing # keeps it as is. */
export function normalizeBaseUrl(url: string): string {
  let u = url.trim();
  if (u.endsWith('#')) return u.slice(0, -1);
  u = u.replace(/\/+$/, '').replace(/\/(chat\/completions|embeddings|rerank|models|audio\/(speech|transcriptions))$/, '');
  if (/^https?:\/\/[^/]+$/.test(u)) u += '/v1';
  return u;
}

export const splitKeys = (k: string) => k.split(/[,\s，]+/).map((x) => x.trim()).filter(Boolean);
/** Removes anything that looks like a credential from text that may reach a log or the screen. */
export const redact = (s: string, keys: string[] = []) => {
  let out = s;
  for (const k of keys) if (k.length >= 6) out = out.split(k).join('***');
  return out.replace(/\b(sk|ak|hmk|Bearer)[-_ ][A-Za-z0-9._-]{8,}/g, '$1-***').replace(/:\/\/[^/@\s]+@/g, '://***@');
};

function reason(status: number, body: string): { code: string; text: string } {
  const b = body.toLowerCase();
  // relays report an empty account as 403: “no permission” would send people looking for the wrong thing
  if ((status === 401 || status === 403) && /insufficient[ _-]*(account[ _-]*)?(balance|quota|credit|fund)|arrears|余额|欠费/.test(b)) return { code: 'quota', text: '账户余额或额度不足' };
  if (status === 401 || status === 403) return { code: 'auth', text: 'API Key 无效或没有权限' };
  if (status === 402 || /insufficient|quota|balance|arrears|余额|欠费/.test(b)) return { code: 'quota', text: '账户余额或额度不足' };
  if (status === 429) return { code: 'rate_limit', text: '请求太频繁，被服务商限流' };
  if (status === 404) return { code: 'not_found', text: '地址或模型不存在，请检查接口地址和模型名' };
  if (status >= 500) return { code: 'server', text: '服务商暂时出错' };
  return { code: 'bad_request', text: '请求被拒绝' };
}
export async function toApiError(res: Response, keys: string[] = []): Promise<ApiError> {
  const body = await res.text().catch(() => '');
  let detail = body;
  try { const j = JSON.parse(body); detail = j?.error?.message ?? j?.message ?? j?.base_resp?.status_msg ?? body; } catch { /* not JSON */ }
  const r = reason(res.status, body);
  return new ApiError(r.code, `${r.text}（${res.status}）${detail ? '：' + redact(String(detail), keys).slice(0, 300) : ''}`, res.status);
}
export function netError(e: unknown, keys: string[] = []): ApiError {
  if (e instanceof ApiError) return e;
  const err = e as Error & { cause?: { code?: string; message?: string } };
  if (err?.name === 'AbortError') return new ApiError('cancelled', '已取消');
  if (err?.name === 'TimeoutError') return new ApiError('timeout', '连接超时');
  const why = err?.cause?.code || err?.cause?.message || err?.message || String(e);
  return new ApiError('network', `连接失败：${redact(String(why), keys)}`);
}

export function createLlm(cfg: LlmConfig): LlmClient {
  const url = normalizeBaseUrl(cfg.baseUrl) + '/chat/completions';
  const keys = splitKeys(cfg.apiKey);
  const f = cfg.fetchFn ?? fetch;
  let keyIndex = 0, plainBody = false;

  async function once(messages: ChatMessage[], opts: ChatOptions, key: string | undefined, extra: Record<string, unknown> | undefined): Promise<ChatResult> {
    const t0 = performance.now();
    const ctl = new AbortController();
    const onAbort = () => ctl.abort(opts.signal?.reason);
    if (opts.signal?.aborted) throw new ApiError('cancelled', '已取消');
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    let timer = setTimeout(() => ctl.abort(new DOMException('timeout', 'TimeoutError')), cfg.timeoutMs ?? 60000);
    try {
      const res = await f(url, {
        method: 'POST', signal: ctl.signal,
        headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}), ...cfg.headers },
        body: JSON.stringify({
          model: cfg.model, messages, stream: true,
          ...(opts.temperature === undefined ? {} : { temperature: opts.temperature }),
          ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {}),
          ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
          ...extra,
        }),
      });
      if (!res.ok) throw await toApiError(res, keys);
      let text = '', first = 0, usage: ChatResult['usage'], model = cfg.model;
      const take = (d: any) => {
        if (d?.error) throw new ApiError('server', redact(String(d.error.message ?? d.error), keys).slice(0, 300));
        if (d?.model) model = d.model;
        if (d?.usage) usage = { prompt: d.usage.prompt_tokens ?? 0, completion: d.usage.completion_tokens ?? 0 };
        const c = d?.choices?.[0];
        const piece = c?.delta?.content ?? c?.message?.content;
        if (typeof piece === 'string' && piece) { if (!first) first = performance.now(); text += piece; opts.onDelta?.(piece); }
      };
      if (!/event-stream/.test(res.headers.get('content-type') ?? '') || !res.body) {
        const raw = await res.text();
        if (/^\s*data:/.test(raw)) for (const l of raw.split('\n')) { const p = l.replace(/^data:\s*/, '').trim(); if (p.startsWith('{')) take(JSON.parse(p)); }
        else take(JSON.parse(raw));
      } else {
        const dec = new TextDecoder(); let buf = '';
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          clearTimeout(timer); timer = setTimeout(() => ctl.abort(new DOMException('timeout', 'TimeoutError')), cfg.timeoutMs ?? 60000);
          buf += dec.decode(chunk, { stream: true });
          let i: number;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
            if (!line.startsWith('data:')) continue;
            const p = line.slice(5).trim();
            if (p && p !== '[DONE]') take(JSON.parse(p));
          }
        }
        const rest = buf.trim().replace(/^data:\s*/, '');
        if (rest.startsWith('{')) take(JSON.parse(rest));
      }
      // reasoning models that inline their thinking
      text = text.replace(/^\s*<think>[\s\S]*?<\/think>\s*/, '');
      if (!text.trim()) throw new ApiError('server', '模型没有返回内容');
      const t1 = performance.now();
      return { text, model, usage, firstTokenMs: Math.round((first || t1) - t0), ms: Math.round(t1 - t0) };
    } catch (e) {
      if (opts.signal?.aborted) throw new ApiError('cancelled', '已取消');
      throw netError(e, keys);
    } finally {
      clearTimeout(timer); opts.signal?.removeEventListener('abort', onAbort);
    }
  }

  return {
    id: `${cfg.provider}/${cfg.model}`,
    vision: !!cfg.vision,
    async chat(messages, opts = {}) {
      let json = opts.json, extra = plainBody ? undefined : cfg.extraBody, streamed = false;
      const o: ChatOptions = { ...opts, onDelta: (t) => { streamed = true; opts.onDelta?.(t); } };
      for (let attempt = 0; ; attempt++) {
        try {
          return await once(messages, { ...o, json }, keys[keyIndex % Math.max(1, keys.length)], extra);
        } catch (e) {
          const err = e as ApiError;
          // never retry once text has gone out: the listener would hear it twice
          if (streamed || err.code === 'cancelled' || attempt >= 3) throw err;
          if (['auth', 'quota', 'rate_limit'].includes(err.code) && keys.length > 1 && attempt < keys.length - 1) { keyIndex++; continue; }
          if (extra && err.code === 'bad_request') { extra = undefined; plainBody = true; continue; }   // model without the vendor's extra switches
          if (json && err.code === 'bad_request') { json = false; continue; }          // endpoint without response_format
          if (['rate_limit', 'server', 'network'].includes(err.code) && attempt < (cfg.retries ?? 2)) { await new Promise((r) => setTimeout(r, 600 * 2 ** attempt)); continue; }
          throw err;
        }
      }
    },
  };
}

/** First JSON object in a model reply, tolerating code fences and text around it. */
export function parseJson<T = unknown>(text: string): T {
  const t = text.replace(/```(?:json)?/gi, '');
  const s = t.search(/[[{]/);
  if (s < 0) throw new Error('回复里没有 JSON');
  // try the longest slice first, then shorter ones ending at an earlier bracket
  for (let e = t.length; e > s;) {
    const end = Math.max(t.lastIndexOf('}', e - 1), t.lastIndexOf(']', e - 1));
    if (end <= s) break;
    try { return JSON.parse(t.slice(s, end + 1)) as T; } catch { e = end; }
  }
  throw new Error('回复里的 JSON 不完整');
}
