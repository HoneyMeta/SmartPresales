// The same service answers in one second now and in six the next time, whatever the length of the prompt. For somebody who is waiting,
// the question is put twice and the one that begins first goes on.
import type { ChatMessage, ChatOptions, ChatResult, LlmClient } from './types.ts';

/** ms of silence after which one more goes out: now and then a service leaves the first two lying for 20 seconds. */
const LATE = 6000;
/** `after`: ms of silence before the second request goes out; 0 sends both at once. Only one of them is ever heard. */
export function race(llm: LlmClient, messages: ChatMessage[], o: ChatOptions, after: number, late = LATE): Promise<ChatResult> {
  return new Promise((resolve, reject) => {
    const tries: AbortController[] = []; let winner = -1, failed = 0; const timers: ReturnType<typeof setTimeout>[] = [], still = () => timers.forEach(clearTimeout);
    const stop = () => { still(); for (const c of tries) c.abort(); };
    const settle = () => { still(); o.signal?.removeEventListener('abort', stop); };
    const win = (i: number) => { if (winner >= 0) return; winner = i; still(); tries.forEach((c, j) => { if (j !== i) c.abort(); }); };
    const go = () => {
      const i = tries.length, ctl = new AbortController(); tries.push(ctl);
      llm.chat(messages, { ...o, signal: ctl.signal, onDelta: (t) => { win(i); if (winner === i) o.onDelta?.(t); } }).then(
        (r) => { win(i); if (winner === i) { settle(); resolve(r); } },
        (e: unknown) => { failed++; if (winner === i || (winner < 0 && (failed === tries.length || o.signal?.aborted))) { settle(); reject(e as Error); } });
    };
    if (o.signal?.aborted) { const c = new AbortController(); c.abort(); llm.chat(messages, { ...o, signal: c.signal }).then(resolve, reject); return; }
    o.signal?.addEventListener('abort', stop, { once: true });
    go(); if (after <= 0) go(); else timers.push(setTimeout(go, after)); timers.push(setTimeout(go, after + late));
  });
}
