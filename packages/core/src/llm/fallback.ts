// Nobody can top up an account in front of a customer. When the service that answers is out of money, limited or out of reach, the next one that
// has been set up takes over at once, and whoever is presenting is told why.
import type { ApiError, ChatMessage, LlmClient } from './types.ts';

/** ms a service that failed is left alone, by reason: otherwise every question would begin with the same failure. What is not here is no reason
 *  to ask somebody else: a request that was refused would be refused there too, or was called off. */
const REST: Record<string, number> = { auth: 120_000, quota: 120_000, rate_limit: 60_000, server: 60_000, network: 60_000, timeout: 60_000 };
/** The same trouble with the same service is reported once in this time. */
const TOLD = 600_000;
const WHY: Record<string, string> = {
  quota: '账户余额或额度用完了，请充值或换一个 Key', auth: 'API Key 无效或没有权限，请检查 Key', rate_limit: '请求太频繁，被服务商限流了', server: '服务商暂时出错', network: '连接不上，请检查网络和接口地址', timeout: '一直没有回应',
};

export interface Backup { llm: LlmClient; /** as people know it: the service and the model */ name: string; /** what it is remembered by; changes with the key, so a new key is tried at once */ key: string }
export interface Switch { from: string; to: string; code: string; /** the whole story for the presenter */ text: string; error: Error }
/** Kept by the caller: a client is made anew for every question. */
export type Failures = Map<string, { until: number; code: string; told: number }>;

/** The first of the list does the work, the others stand by. Once somebody has heard the beginning of an answer it is not started again elsewhere. */
export function withBackups(list: Backup[], failures: Failures, onSwitch: (s: Switch) => void, now: () => number = Date.now): LlmClient {
  const first = list[0]!, resting = (b: Backup) => (failures.get(b.key)?.until ?? 0) > now();
  return {
    id: first.llm.id, vision: first.llm.vision,
    async chat(messages: ChatMessage[], opts = {}) {
      const pictures = messages.some((m) => typeof m.content !== 'string' && m.content.some((c) => c.type === 'image_url')), fit = list.filter((b) => b === first || !pictures || b.llm.vision);
      // one that failed a moment ago may be back; one without money or with a wrong key is not
      const tried = [...fit.filter((b) => !resting(b)), ...fit.filter((b) => resting(b) && !['auth', 'quota'].includes(failures.get(b.key)!.code))], order = tried.length ? tried : fit;
      for (let i = 0; ; i++) {
        const b = order[i]!, next = order[i + 1]; let heard = false;
        try { return await b.llm.chat(messages, { ...opts, onDelta: (t) => { heard = true; opts.onDelta?.(t); } }); } catch (e) {
          const code = (e as ApiError).code, rest = REST[code];
          if (!rest || heard || !next || opts.signal?.aborted) throw e;
          const t = now(), was = failures.get(b.key), known = was?.code === code && t - was.told < TOLD;
          failures.set(b.key, { until: t + rest, code, told: known ? was.told : t });
          if (!known) onSwitch({ from: b.name, to: next.name, code, error: e as Error, text: `大模型“${b.name}”${WHY[code]}。已自动换成“${next.name}”继续回答` });
        }
      }
    },
  };
}
