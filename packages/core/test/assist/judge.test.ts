import { describe, expect, it, vi } from 'vitest';
import { judgeWith } from '../../src/assist/judge.js';
import type { LlmClient } from '../../src/llm/types.js';

const said = { text: '盘点能不能不停产', prior: [] };
const good = JSON.stringify({ done: true, need: true, question: '盘点能不能不停产？', quote: '盘点能不能不停产', confidence: 0.9 });
/** A model whose n-th request answers after so many ms, fails after so many ms, or never comes back. */
function model(...plan: { after: number; text?: string; fail?: string }[]) {
  const signals: AbortSignal[] = [];
  const chat = vi.fn((_m: unknown, o: { signal?: AbortSignal }) => new Promise((ok, no) => {
    const p = plan[signals.length]!; signals.push(o.signal!);
    const t = setTimeout(() => (p.fail ? no(new Error(p.fail)) : ok({ text: p.text ?? good })), p.after);
    o.signal!.addEventListener('abort', () => { clearTimeout(t); no(new Error('aborted')); });
  }));
  return { llm: { chat } as unknown as LlmClient, chat, signals };
}

describe('asking the judge', () => {
  it('asks once when the answer comes in time', async () => {
    const m = model({ after: 5 });
    expect((await judgeWith(m.llm, 40)(said)).need).toBe(true);
    await new Promise((r) => setTimeout(r, 60));
    expect(m.chat).toHaveBeenCalledTimes(1);
  });
  it('asks once more when nothing comes back, and drops the one that is stuck', async () => {
    const m = model({ after: 5000 }, { after: 5 }), from = Date.now();
    expect((await judgeWith(m.llm, 30)(said)).question).toBe('盘点能不能不停产？');
    expect(Date.now() - from).toBeLessThan(1000);
    expect(m.chat).toHaveBeenCalledTimes(2); expect(m.signals[0]!.aborted).toBe(true);
  });
  it('still takes the first answer when it is the second one that fails', async () => {
    const m = model({ after: 80 }, { after: 5, fail: '429' });
    expect((await judgeWith(m.llm, 20)(said)).need).toBe(true);
  });
  it('passes a refusal on at once and does not ask again', async () => {
    const m = model({ after: 5, fail: '402' });
    await expect(judgeWith(m.llm, 30)(said)).rejects.toThrow('402');
    await new Promise((r) => setTimeout(r, 50));
    expect(m.chat).toHaveBeenCalledTimes(1);
  });
  it('goes to the spare service at once when the first one refuses, and to it alone', async () => {
    const m = model({ after: 5, fail: '402' }), spare = model({ after: 5 });
    expect((await judgeWith(m.llm, 5000, spare.llm)(said)).need).toBe(true);
    expect(m.chat).toHaveBeenCalledTimes(1); expect(spare.chat).toHaveBeenCalledTimes(1);
    const stuck = model({ after: 5000 }), other = model({ after: 5 });
    expect((await judgeWith(stuck.llm, 20, other.llm)(said)).need).toBe(true); expect(stuck.signals[0]!.aborted).toBe(true);
    const both = model({ after: 5, fail: '402' }), too = model({ after: 5, fail: '429' });
    await expect(judgeWith(both.llm, 5000, too.llm)(said)).rejects.toThrow('429'); expect(too.chat).toHaveBeenCalledTimes(1);
  });
  it('leaves the spare service alone when the first one answers in time', async () => {
    const m = model({ after: 5 }), spare = model({ after: 5 });
    await judgeWith(m.llm, 30, spare.llm)(said); await new Promise((r) => setTimeout(r, 50));
    expect(spare.chat).not.toHaveBeenCalled();
  });
  it('stops everything when the caller gives up', async () => {
    const m = model({ after: 5000 }, { after: 5000 }), stop = new AbortController();
    const asked = judgeWith(m.llm, 20)(said, stop.signal);
    setTimeout(() => stop.abort(), 50);
    await expect(asked).rejects.toThrow('aborted');
    expect(m.signals.map((s) => s.aborted)).toEqual([true, true]);
  });
});
