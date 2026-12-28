import { describe, expect, it } from 'vitest';
import { race } from '../../src/llm/race.ts';
import type { LlmClient } from '../../src/llm/types.ts';

/** The n-th request starts to answer after `waits[n]` ms; a negative number fails after that time. */
function slow(...waits: number[]) {
  const seen: { aborted: boolean }[] = [];
  const llm: LlmClient = { id: 'x/m', vision: false, chat: (_m, o) => new Promise((resolve, reject) => {
    const n = seen.length, me = { aborted: false }, w = waits[n]!; seen.push(me);
    const t = setTimeout(() => { if (w < 0) { reject(new Error(`断线${n}`)); return; } o?.onDelta?.(`甲${n}`); setTimeout(() => { if (me.aborted) return; o?.onDelta?.('乙'); resolve({ text: `甲${n}乙`, model: 'm', firstTokenMs: w, ms: w }); }, 10); }, Math.abs(w));
    o?.signal?.addEventListener('abort', () => { me.aborted = true; clearTimeout(t); reject(new Error('已取消')); });
  }) };
  return { llm, seen };
}
const run = async (after: number, waits: number[], signal?: AbortSignal, late?: number) => { const { llm, seen } = slow(...waits); let heard = ''; const r = await race(llm, [], { onDelta: (t) => { heard += t; }, ...(signal ? { signal } : {}) }, after, late).then((x) => x.text, (e: Error) => e.message); return { r, heard, seen }; };

describe('同时问两遍，谁先回用谁', () => {
  it('第二份先回：只听到它的，另一份取消', async () => { const x = await run(0, [120, 20]); expect(x.r).toBe('甲1乙'); expect(x.heard).toBe('甲1乙'); expect(x.seen.map((s) => s.aborted)).toEqual([true, false]); });
  it('回得快就不发第二份', async () => { const x = await run(60, [10, 10]); expect(x.r).toBe('甲0乙'); expect(x.seen).toHaveLength(1); });
  it('等久了才发第二份', async () => { const x = await run(30, [200, 20]); expect(x.r).toBe('甲1乙'); expect(x.seen).toHaveLength(2); });
  it('一份断线，用另一份；都断了才报错', async () => { expect((await run(0, [-5, 30])).r).toBe('甲1乙'); expect((await run(0, [-5, -20])).r).toBe('断线1'); expect((await run(500, [-5])).r).toBe('断线0'); });
  it('两份都卡住，再补一份', async () => { const x = await run(0, [400, 400, 10], undefined, 40); expect(x.r).toBe('甲2乙'); expect(x.seen.map((s) => s.aborted)).toEqual([true, true, false]); });
  it('取消时两份都停', async () => { const ac = new AbortController(); setTimeout(() => ac.abort(), 20); const x = await run(0, [200, 200], ac.signal); expect(x.r).toBe('已取消'); expect(x.heard).toBe(''); expect(x.seen.every((s) => s.aborted)).toBe(true); });
});
