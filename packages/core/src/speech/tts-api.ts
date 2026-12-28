// Cloud voices. Each engine turns one text into audio plus whatever timing the vendor reports.
import { netError, normalizeBaseUrl, redact, splitKeys, toApiError } from '../llm/client.ts';
import { ApiError } from '../llm/types.ts';
import type { SynthResult, TimedText, TtsEngine, Voice } from './types.ts';

export interface TtsApiConfig {
  apiKey: string;
  baseUrl?: string;
  model: string;
  voice: string;
  /** 0.5–2 */
  speed?: number;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

/** Runs a request with the next key when one is rejected or out of quota. */
function withKeys(cfg: TtsApiConfig, run: (key: string, f: typeof fetch, signal: AbortSignal) => Promise<SynthResult>) {
  const keys = splitKeys(cfg.apiKey); let k = 0;
  return async (signal?: AbortSignal): Promise<SynthResult> => {
    if (!keys.length) throw new ApiError('auth', '还没有填写 API Key');
    for (let attempt = 0; ; attempt++) {
      const timeout = AbortSignal.timeout(cfg.timeoutMs ?? 60000);
      try {
        return await run(keys[k % keys.length]!, cfg.fetchFn ?? fetch, signal ? AbortSignal.any([signal, timeout]) : timeout);
      } catch (e) {
        if (signal?.aborted) throw new ApiError('cancelled', '已取消');
        const err = netError(e, keys);
        if (['auth', 'quota'].includes(err.code) && attempt < keys.length - 1) { k++; continue; }
        if (['rate_limit', 'server', 'network'].includes(err.code) && attempt < 2) {
          if (err.code === 'rate_limit') k++;
          await new Promise((r) => setTimeout(r, err.code === 'rate_limit' ? 3000 * (attempt + 1) : 600 * 2 ** attempt));
          continue;
        }
        throw err;
      }
    }
  };
}
const b64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));
const concat = (xs: Uint8Array[]) => new Uint8Array(Buffer.concat(xs));

/** Events of a text/event-stream reply, also accepting one JSON object per line. */
async function* jsonLines(res: Response): AsyncGenerator<any> {
  const dec = new TextDecoder(); let buf = '';
  const parse = (l: string) => { const t = l.trim().replace(/^data:\s*/, ''); return t.startsWith('{') ? JSON.parse(t) : undefined; };
  for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
    buf += dec.decode(c, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) { const j = parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (j) yield j; }
  }
  const j = parse(buf); if (j) yield j;
}

// ───────────── MiniMax ─────────────  https://platform.minimax.cn/docs/api-reference/speech-t2a-http
export const MINIMAX_URL = 'https://api.minimax.cn';
const MM: Record<number, [string, string]> = {
  1002: ['rate_limit', '请求太频繁，被 MiniMax 限流'], 1039: ['rate_limit', '请求太频繁，被 MiniMax 限流'], 1041: ['rate_limit', 'MiniMax 连接数超限'], 2045: ['rate_limit', '请求频率增长太快'],
  1004: ['auth', 'API Key 无效'], 2049: ['auth', 'API Key 无效'], 2057: ['auth', '这个 Key 不能调用该接口'],
  1008: ['quota', 'MiniMax 账户余额不足'], 2053: ['quota', 'MiniMax 积分不足'], 2056: ['quota', '套餐额度已用完'], 2067: ['quota', '套餐额度已用完'],
  1026: ['bad_request', '文本被内容审核拦下'], 1027: ['bad_request', '生成的语音被内容审核拦下'], 1042: ['bad_request', '文本里不可识别的字符太多'],
  2013: ['bad_request', '参数不正确'], 2042: ['bad_request', '没有权限使用这个音色'], 2043: ['bad_request', '这个模型不支持该音色'], 2054: ['bad_request', '音色不存在'],
  2022: ['not_found', '模型不存在或没有开通'], 2061: ['not_found', '当前套餐不支持这个模型'], 2068: ['not_found', '当前套餐不支持这个模型'], 2069: ['not_found', '模型已下线'],
  1000: ['server', 'MiniMax 暂时出错'], 1001: ['server', 'MiniMax 处理超时'], 1024: ['server', 'MiniMax 暂时出错'], 1033: ['server', 'MiniMax 暂时出错'], 2064: ['server', 'MiniMax 负载较高'], 2066: ['server', 'MiniMax 处理超时'],
};
const mmBase = (u?: string) => (u || MINIMAX_URL).trim().replace(/\/+$/, '').replace(/\/v1(\/.*)?$/, '');
function mmCheck(j: any, keys: string[]) {
  const c = Number(j?.base_resp?.status_code ?? 0);
  if (!c) return;
  const [code, text] = MM[c] ?? ['server', 'MiniMax 返回错误'];
  throw new ApiError(code, `${text}（${c}）${j.base_resp.status_msg ? '：' + redact(String(j.base_resp.status_msg), keys).slice(0, 200) : ''}`);
}

export function minimaxTts(cfg: TtsApiConfig): TtsEngine {
  const base = mmBase(cfg.baseUrl), speed = cfg.speed ?? 1, keys = splitKeys(cfg.apiKey);
  return {
    id: `minimax/${cfg.model}`, label: 'MiniMax', signature: `${cfg.model}|${cfg.voice}|${speed}`,
    mode: 'whole', inlinePinyin: true, limits: { concurrency: 3, rpm: 20, maxChars: 3000 },
    synth: (text, signal) => withKeys(cfg, async (key, f, sig) => {
      const res = await f(`${base}/v1/t2a_v2`, {
        method: 'POST', signal: sig, headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: cfg.model, text, stream: false, output_format: 'hex', language_boost: 'Chinese',
          voice_setting: { voice_id: cfg.voice, speed, vol: 1, pitch: 0 },
          audio_setting: { sample_rate: 32000, bitrate: 128000, format: 'mp3', channel: 1 },
          subtitle_enable: true, subtitle_type: 'word',
        }),
      });
      if (!res.ok) throw await toApiError(res, keys);
      const j: any = await res.json();
      mmCheck(j, keys);
      const hex = j?.data?.audio;
      if (!hex) throw new ApiError('server', 'MiniMax 没有返回音频');
      let segments: TimedText[] | undefined;
      if (j.data.subtitle_file) {
        // timing is a bonus: without it the lines are timed by length
        const subs: any = await f(j.data.subtitle_file, { signal: sig }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        const list = Array.isArray(subs) ? subs : subs?.subtitles;
        segments = list?.flatMap((s: any): TimedText[] => (s.timestamped_words?.length
          ? s.timestamped_words.map((w: any) => ({ text: w.word, start: w.time_begin, end: w.time_end, from: w.word_begin, to: w.word_end }))
          : [{ text: s.text, start: s.time_begin, end: s.time_end, from: s.text_begin, to: s.text_end }]));
      }
      return { audio: new Uint8Array(Buffer.from(hex, 'hex')), mime: 'audio/mpeg', segments, chars: j.extra_info?.usage_characters };
    })(signal),
  };
}

export async function minimaxVoices(cfg: Pick<TtsApiConfig, 'apiKey' | 'baseUrl' | 'fetchFn'>): Promise<Voice[]> {
  const keys = splitKeys(cfg.apiKey);
  try {
    const res = await (cfg.fetchFn ?? fetch)(`${mmBase(cfg.baseUrl)}/v1/get_voice`, {
      method: 'POST', signal: AbortSignal.timeout(20000), headers: { 'content-type': 'application/json', authorization: `Bearer ${keys[0] ?? ''}` }, body: JSON.stringify({ voice_type: 'all' }),
    });
    if (!res.ok) throw await toApiError(res, keys);
    const j: any = await res.json();
    mmCheck(j, keys);
    const row = (kind: string) => (v: any): Voice => ({ id: v.voice_id, name: v.voice_name || v.voice_id, note: [kind, v.description?.[0]].filter(Boolean).join('：') });
    return [...(j.voice_cloning ?? []).map(row('复刻音色')), ...(j.voice_generation ?? []).map(row('设计音色')), ...(j.system_voice ?? []).map(row(''))];
  } catch (e) { throw netError(e, keys); }
}

// ───────────── Fish Audio ─────────────  https://docs.fish.audio/api-reference/endpoint/openapi-v1/text-to-speech
export const FISH_URL = 'https://api.fish.audio';
/** The service bills a model name it does not know as the paid one, so a typing error in "…-free" would cost money unnoticed. */
const FISH_MODELS = /^(s3-pro(-free)?|s2\.1-pro(-free)?|s2-pro|drama-3)$/;
const fishBase = (u?: string) => (u || FISH_URL).trim().replace(/\/+$/, '').replace(/\/v1(\/.*)?$/, '');

export function fishTts(cfg: TtsApiConfig): TtsEngine {
  const speed = cfg.speed ?? 1, keys = splitKeys(cfg.apiKey), free = /-free$/.test(cfg.model);
  return {
    id: `fish/${cfg.model}`, label: free ? 'Fish Audio 免费语音' : 'Fish Audio', signature: `${cfg.model}|${cfg.voice}|${speed}`,
    // five at a time is the limit of an account that has not paid; one is left for a question
    mode: 'whole', slow: free, limits: { concurrency: 4, maxChars: 3000 },
    synth: (text, signal) => withKeys({ timeoutMs: 120_000, ...cfg }, async (key, f, sig) => {
      if (!FISH_MODELS.test(cfg.model)) throw new ApiError('not_found', `Fish Audio 没有“${cfg.model}”这个模型。填错名字会按付费模型收费，所以没有发送`);
      const res = await f(`${fishBase(cfg.baseUrl)}/v1/tts/stream/with-timestamp`, {
        method: 'POST', signal: sig, headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, model: cfg.model },
        body: JSON.stringify({ text, reference_id: cfg.voice, format: 'mp3', mp3_bitrate: 128, latency: 'normal', language: 'zh', prosody: { speed } }),
      });
      if (!res.ok) throw await toApiError(res, keys);
      const audio: Uint8Array[] = [], chunks = new Map<number, { at: number; words: { text: string; start: number; end: number }[] }>();
      for await (const j of jsonLines(res)) {
        if (j.audio_base64) audio.push(b64(j.audio_base64));
        // every event repeats the timing of its part so far: the last one counts
        if (j.alignment?.segments) chunks.set(Number(j.chunk_seq ?? 0), { at: Number(j.chunk_audio_offset_sec ?? 0), words: j.alignment.segments });
      }
      if (!audio.length) throw new ApiError('server', 'Fish Audio 没有返回音频');
      const segments = [...chunks].sort(([a], [b]) => a - b).flatMap(([, c]) => c.words.map((w): TimedText => ({ text: w.text, start: Math.round((c.at + w.start) * 1000), end: Math.round((c.at + w.end) * 1000) })));
      return { audio: concat(audio), mime: 'audio/mpeg', segments: segments.length ? segments : undefined };
    })(signal),
  };
}
/** Is the key good? Asking costs nothing. */
export async function fishCheck(cfg: Pick<TtsApiConfig, 'apiKey' | 'baseUrl' | 'fetchFn'>): Promise<void> {
  const res = await (cfg.fetchFn ?? fetch)(`${fishBase(cfg.baseUrl)}/apikey/self`, { signal: AbortSignal.timeout(20000), headers: { authorization: `Bearer ${cfg.apiKey}` } });
  if (!res.ok) throw await toApiError(res, [cfg.apiKey]);
  await res.body?.cancel();
}
/** Only voices Fish Audio holds the rights to. The public list is full of copies of actors and managers who never agreed to sell software. */
export async function fishVoices(cfg: Pick<TtsApiConfig, 'apiKey' | 'baseUrl' | 'fetchFn'>): Promise<Voice[]> {
  const keys = splitKeys(cfg.apiKey), f = cfg.fetchFn ?? fetch;
  const list = async (q: string): Promise<any[]> => {
    const res = await f(`${fishBase(cfg.baseUrl)}/model?${q}`, { signal: AbortSignal.timeout(20000), headers: { authorization: `Bearer ${keys[0] ?? ''}` } });
    if (!res.ok) throw await toApiError(res, keys);
    return ((await res.json()) as any).items ?? [];
  };
  try {
    const [own, all] = await Promise.all([list('self=true&page_size=50').catch(() => []), list('licensed=true&language=zh&page_size=100&sort_by=task_count')]);
    const row = (kind: string) => (x: any): Voice => ({ id: x._id, name: String(x.title ?? x._id), note: [kind, String(x.description ?? '').replace(/\s+/g, ' ').slice(0, 40)].filter(Boolean).join('：'), ...(x.tags?.includes('female') ? { gender: 'female' as const } : x.tags?.includes('male') ? { gender: 'male' as const } : {}) });
    const mine = own.map(row('我的音色')), known = new Set(mine.map((x) => x.id));
    return [...mine, ...all.filter((x) => x.licensed && !known.has(x._id)).map(row(''))];
  } catch (e) { throw netError(e, keys); }
}

// ───────────── 豆包（火山引擎）─────────────  https://www.volcengine.com/docs/6561/1598757
export const VOLC_URL = 'https://openspeech.bytedance.com/api/v3/tts/unidirectional/sse';
/** The key is the console's API Key, or "APP ID:Access Token" from the old console. The model is the resource id (seed-tts-2.0). */
export function volcTts(cfg: TtsApiConfig): TtsEngine {
  if (/3\.0/.test(cfg.model)) return volcTts3(cfg);
  const speed = cfg.speed ?? 1, keys = splitKeys(cfg.apiKey), v1 = /1\.0/.test(cfg.model);
  return {
    id: `volcengine/${cfg.model}`, label: '豆包语音', signature: `${cfg.model}|${cfg.voice}|${speed}`,
    mode: 'whole', limits: { concurrency: 2, rpm: 120, maxChars: 2000 },
    synth: (text, signal) => withKeys(cfg, async (key, f, sig) => {
      const [app, token] = key.includes(':') ? key.split(':') : [];
      const res = await f(cfg.baseUrl?.trim() || VOLC_URL, {
        method: 'POST', signal: sig,
        headers: { 'content-type': 'application/json', 'x-api-resource-id': cfg.model, 'x-api-request-id': crypto.randomUUID(), ...(token ? { 'x-api-app-id': app!, 'x-api-access-key': token } : { 'x-api-key': key }) },
        body: JSON.stringify({ user: { uid: 'smartpresales' }, req_params: { text, speaker: cfg.voice, audio_params: {
          format: 'mp3', sample_rate: 24000, bit_rate: 128000, speech_rate: Math.max(-50, Math.min(100, Math.round((speed - 1) * 100))), ...(v1 ? { enable_timestamp: true } : { enable_subtitle: true }) } } }),
      });
      if (!res.ok) throw await toApiError(res, keys);
      const audio: Uint8Array[] = [], segments: TimedText[] = [];
      for await (const j of jsonLines(res)) {
        const code = Number(j.code ?? 0), msg = String(j.message ?? '');
        if (code && code !== 20000000) throw new ApiError(/concurrency|quota/.test(msg) ? 'rate_limit' : /permission|access denied|speaker/.test(msg) ? 'auth' : code >= 55000000 ? 'server' : 'bad_request', `豆包语音返回错误（${code}）：${redact(msg, keys).slice(0, 200)}`);
        if (j.data) audio.push(b64(j.data));
        for (const w of j.sentence?.words ?? []) segments.push({ text: w.word, start: w.startTime * 1000, end: w.endTime * 1000 });
      }
      if (!audio.length) throw new ApiError('server', '豆包语音没有返回音频');
      return { audio: concat(audio), mime: 'audio/mpeg', segments: segments.length ? segments : undefined };
    })(signal),
  };
}

// Version 3 is an interface of its own: the voice is part of the address, the reply is one JSON object per line.
// https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-http-streaming
export const VOLC3_URL = 'https://voice.cn-beijing.volces.com/api/v3/text-to-speech';
/** At its own speed 1 it says 4.9 characters a second, the voices that scripts are recorded with say 4 (measured on the same sentences).
 *  Everything is played at one speed, so an answer would come out a quarter faster than the talk around it. */
const VOLC3_PACE = 0.82;
/** The times of the words are only sent once all the sound has been made: 1.8 s instead of 0.7 s for one sentence. Worth it for a script
 *  made in advance; in a line this short the subtitle hardly changes anyway. */
const VOLC3_TIMED = 60;
const V3: Record<string, [ApiError['code'], string]> = {
  insufficient_credits: ['quota', '豆包语音的额度用完了'], concurrent_limit_exceeded: ['rate_limit', '同时合成的句子太多'], rate_limit_exceeded: ['rate_limit', '请求太频繁'],
  voice_not_found: ['not_found', '没有这个音色'], invalid_voice_id: ['bad_request', '这个音色不能用在 3.0 上，请选名字带 3.0 的'], voice_access_denied: ['auth', '这个 Key 不能用这个音色'], model_access_denied: ['auth', '还没有开通豆包语音合成 3.0'],
};
const V3_TYPES: Record<string, ApiError['code']> = { authentication_error: 'auth', authorization_error: 'auth', payment_required: 'quota', rate_limit_error: 'rate_limit', not_found: 'not_found', internal_error: 'server' };
function volc3Error(e: any, keys: string[]): ApiError {
  const [code, text] = V3[e?.code] ?? [V3_TYPES[e?.type] ?? 'bad_request', '豆包语音返回错误'];
  return new ApiError(code, `${text}（${e?.code ?? '没有说明原因'}）${e?.message ? '：' + redact(String(e.message), keys).slice(0, 200) : ''}`);
}
function volcTts3(cfg: TtsApiConfig): TtsEngine {
  const speed = cfg.speed ?? 1, keys = splitKeys(cfg.apiKey), own = cfg.baseUrl?.trim().replace(/\/+$/, '') ?? '';
  const base = /text-to-speech/.test(own) ? own : VOLC3_URL;    // the service may be set up with the address of 2.0
  return {
    id: `volcengine/${cfg.model}`, label: '豆包语音', signature: `${cfg.model}|${cfg.voice}|${speed}|${VOLC3_PACE}`,
    mode: 'whole', limits: { concurrency: 4, rpm: 300, maxChars: 3000 },
    // the connection is there when the first answer comes; nothing is charged for this
    warm: async () => { await (cfg.fetchFn ?? fetch)(base, { method: 'HEAD', signal: AbortSignal.timeout(5000) }).catch(() => {}); },
    synth: (text, signal) => withKeys(cfg, async (key, f, sig) => {
      const res = await f(`${base}/${encodeURIComponent(cfg.voice)}/streaming`, {
        method: 'POST', signal: sig, headers: { 'content-type': 'application/json', 'x-api-key': key, 'x-request-id': crypto.randomUUID() },
        body: JSON.stringify({ text, model_id: cfg.model, ...(/\p{Script=Han}/u.test(text) ? { language_code: 'zh' } : {}), output_format: { format: 'mp3', sample_rate: 24000, bit_rate: 64000 },
          voice_settings: { speed: Math.round(Math.max(0.5, Math.min(2, speed * VOLC3_PACE)) * 100) / 100 }, ...(text.length > VOLC3_TIMED ? { enable_subtitle: true } : {}) }),
      });
      if (!res.ok) {
        const t = await res.text(); let e: any; try { e = JSON.parse(t).error; } catch { /* not from the service itself */ }
        throw e ? volc3Error(e, keys) : new ApiError(res.status >= 500 ? 'server' : 'bad_request', `豆包语音返回错误（${res.status}）`);
      }
      const audio: Uint8Array[] = [], segments: TimedText[] = [];
      for await (const j of jsonLines(res)) {
        if (j.event === 'error') throw volc3Error(j.error, keys);   // with status 200 as well
        if (j.event === 'audio' && j.audio) audio.push(b64(j.audio));
        if (j.event === 'alignment') for (const w of j.words ?? []) segments.push({ text: w.word, start: w.startTime * 1000, end: w.endTime * 1000 });
      }
      if (!audio.length) throw new ApiError('server', '豆包语音没有返回音频');
      return { audio: concat(audio), mime: 'audio/mpeg', segments: segments.length ? segments : undefined };
    })(signal),
  };
}

// ───────────── 阿里云百炼 ─────────────  https://help.aliyun.com/zh/model-studio/cosyvoice-tts-http-api
export const DASHSCOPE_URL = 'https://dashscope.aliyuncs.com';
export function dashscopeTts(cfg: TtsApiConfig): TtsEngine {
  const speed = cfg.speed ?? 1, keys = splitKeys(cfg.apiKey);
  const base = (cfg.baseUrl || DASHSCOPE_URL).trim().replace(/\/+$/, '').replace(/\/(compatible-mode|api)\/.*$/, '');
  return {
    id: `dashscope/${cfg.model}`, label: '阿里云百炼语音', signature: `${cfg.model}|${cfg.voice}|${speed}`,
    mode: 'whole', limits: { concurrency: 3, rpm: 180, maxChars: 2000 },
    synth: (text, signal) => withKeys(cfg, async (key, f, sig) => {
      const res = await f(`${base}/api/v1/services/audio/tts/SpeechSynthesizer`, {
        method: 'POST', signal: sig, headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'x-dashscope-sse': 'enable' },
        body: JSON.stringify({ model: cfg.model, input: { text, voice: cfg.voice, format: 'mp3', sample_rate: 24000, rate: speed, word_timestamp_enabled: true, language_hints: ['zh'] } }),
      });
      if (!res.ok) throw await toApiError(res, keys);
      const audio: Uint8Array[] = [], words = new Map<number, any[]>(); let chars: number | undefined;
      for await (const j of jsonLines(res)) {
        if (j.code) throw new ApiError(/Throttling/.test(j.code) ? 'rate_limit' : /Arrearage/.test(j.code) ? 'quota' : 'bad_request', `阿里云百炼返回错误（${j.code}）：${redact(String(j.message ?? ''), keys).slice(0, 200)}`);
        const o = j.output;
        if (o?.audio?.data) audio.push(b64(o.audio.data));
        if (o?.sentence?.words?.length) words.set(o.sentence.index ?? 0, o.sentence.words);          // later events repeat and extend the list
        if (j.usage?.characters) chars = j.usage.characters;
      }
      if (!audio.length) throw new ApiError('server', '阿里云百炼没有返回音频');
      const segments = [...words.entries()].sort((a, b) => a[0] - b[0]).flatMap(([, ws]) => ws.map((w): TimedText => ({ text: w.text, start: w.begin_time, end: w.end_time })));
      return { audio: concat(audio), mime: 'audio/mpeg', segments: segments.length ? segments : undefined, chars };
    })(signal),
  };
}

// ───────────── OpenAI 兼容（/audio/speech）─────────────
export function openaiTts(cfg: TtsApiConfig & { provider: string; label: string }): TtsEngine {
  const speed = cfg.speed ?? 1, keys = splitKeys(cfg.apiKey), url = normalizeBaseUrl(cfg.baseUrl ?? '') + '/audio/speech';
  return {
    id: `${cfg.provider}/${cfg.model}`, label: cfg.label, signature: `${cfg.model}|${cfg.voice}|${speed}`,
    // no timing in the reply: WAV lets the subtitle lines be moved onto the pauses
    mode: 'whole', limits: { concurrency: 2, rpm: 60, maxChars: 2000 },
    synth: (text, signal) => withKeys(cfg, async (key, f, sig) => {
      const res = await f(url, { method: 'POST', signal: sig, headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify({ model: cfg.model, voice: cfg.voice, input: text, speed, response_format: 'wav' }) });
      if (!res.ok) throw await toApiError(res, keys);
      const audio = new Uint8Array(await res.arrayBuffer());
      if (audio.length < 200) throw new ApiError('server', '语音服务没有返回音频');
      const wav = audio[0] === 0x52 && audio[1] === 0x49;       // "RI(FF)"; some gateways send MP3 whatever was asked
      return { audio, mime: wav ? 'audio/wav' : 'audio/mpeg' };
    })(signal),
  };
}
