// Speech recognition over an OpenAI-compatible endpoint (/audio/transcriptions): OpenAI, SiliconFlow and most gateways.
import { netError, normalizeBaseUrl, splitKeys, toApiError } from '../llm/client.ts';
import { ApiError } from '../llm/types.ts';
import type { AsrEngine } from './types.ts';

export function openaiAsr(cfg: { provider: string; label: string; apiKey: string; baseUrl: string; model: string; fetchFn?: typeof fetch }): AsrEngine {
  const keys = splitKeys(cfg.apiKey), url = normalizeBaseUrl(cfg.baseUrl) + '/audio/transcriptions';
  return {
    id: `${cfg.provider}/${cfg.model}`, label: cfg.label,
    async transcribe(wav, opts = {}) {
      if (!keys.length) throw new ApiError('auth', '还没有填写 API Key');
      const t = AbortSignal.timeout(45000), signal = opts.signal ? AbortSignal.any([opts.signal, t]) : t;
      for (let i = 0; ; i++) {
        const form = new FormData();
        form.set('file', new Blob([wav as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }), 'question.wav');
        form.set('model', cfg.model); form.set('language', 'zh');
        // Whisper-style models take the terms as a hint; others ignore the field
        if (opts.terms?.length) form.set('prompt', opts.terms.slice(0, 40).join('、'));
        try {
          const res = await (cfg.fetchFn ?? fetch)(url, { method: 'POST', signal, headers: { authorization: `Bearer ${keys[i % keys.length]}` }, body: form });
          if (!res.ok) throw await toApiError(res, keys);
          const j: any = await res.json();
          return String(j.text ?? '').replace(/<\|[^|]*\|>/g, '').trim();
        } catch (e) {
          if (opts.signal?.aborted) throw new ApiError('cancelled', '已取消');
          const err = netError(e, keys);
          if (['auth', 'quota', 'rate_limit'].includes(err.code) && i < keys.length - 1) continue;
          throw err;
        }
      }
    },
  };
}
