import { describe, expect, it } from 'vitest';
import { createLlm } from '../../src/llm/client.ts';
import { type Failures, type Switch, withBackups } from '../../src/llm/fallback.ts';
import { race } from '../../src/llm/race.ts';
import type { ChatMessage } from '../../src/llm/types.ts';

type Reply = () => Response | Promise<Response>;
const ASK: ChatMessage[] = [{ role: 'user', content: '你好' }];
const stream = (body: string | ReadableStream) => new Response(body, { headers: { 'content-type': 'text/event-stream' } });
const sse = (t: string) => stream(`data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\ndata: [DONE]\n\n`);
const fail = (status: number, body: object = { error: { message: 'x' } }): Reply => () => Response.json(body, { status });

/** Two services: what the first one replies is given, the second one works. */
function two(first: Reply, vision = true) {
  const asked: string[] = [], switches: Switch[] = [], failures: Failures = new Map(); let time = 0, reply = first;
  const make = (name: string, r: Reply, sees: boolean) => ({ name, key: name, llm: createLlm({ provider: name, model: 'm', baseUrl: 'https://x.test/v1', apiKey: 'k-123456', vision: sees, retries: 0, fetchFn: (async () => { asked.push(name); return r(); }) as unknown as typeof fetch }) });
  // made anew every time, as the program does
  const llm = () => withBackups([make('甲', () => reply(), true), make('乙', () => sse('乙答'), vision)], failures, (s) => switches.push(s), () => time);
  return { llm, asked, switches, later: (ms: number) => { time += ms; }, first: (r: Reply) => { reply = r; } };
}

describe('大模型出问题，换下一个', () => {
  it('余额用完：马上换，说清楚是余额，不说成 Key 不对', async () => {
    const t = two(fail(403, { code: 'INSUFFICIENT_BALANCE', message: 'Insufficient account balance' })), r = await t.llm().chat(ASK);
    expect(r.text).toBe('乙答'); expect(t.asked).toEqual(['甲', '乙']); expect(t.switches).toHaveLength(1);
    expect(t.switches[0]).toMatchObject({ from: '甲', to: '乙', code: 'quota', text: '大模型“甲”账户余额或额度用完了，请充值或换一个 Key。已自动换成“乙”继续回答' });
  });
  it.each([[401, 'auth'], [402, 'quota'], [403, 'auth'], [429, 'rate_limit'], [500, 'server'], [503, 'server']])('%i 也换', async (status, code) => {
    const t = two(fail(status)); expect((await t.llm().chat(ASK)).text).toBe('乙答'); expect(t.switches.map((s) => s.code)).toEqual([code]); expect(t.asked).toEqual(['甲', '乙']);
  });
  it('连不上也换', async () => {
    const t = two(() => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })));
    expect((await t.llm().chat(ASK)).text).toBe('乙答'); expect(t.switches[0]!.text).toContain('连接不上');
  });
  it('请求本身有问题不换：换谁都一样', async () => {
    const t = two(fail(400)); await expect(t.llm().chat(ASK)).rejects.toMatchObject({ code: 'bad_request' }); expect(t.asked).toEqual(['甲']); expect(t.switches).toEqual([]);
  });
  it('接下来的问题直接问第二个，过一阵再试第一个，好了就用回来', async () => {
    const t = two(fail(402)); await t.llm().chat(ASK); await t.llm().chat(ASK); expect(t.asked).toEqual(['甲', '乙', '乙']);
    t.later(130_000); await t.llm().chat(ASK); expect(t.asked.slice(3)).toEqual(['甲', '乙']); expect(t.switches).toHaveLength(1);    // the same trouble again is no news
    t.later(130_000); t.first(() => sse('甲答')); expect((await t.llm().chat(ASK)).text).toBe('甲答');
  });
  it('同时问两遍时，只提醒一次，答案只听到一份', async () => {
    const t = two(fail(402)); let heard = ''; await race(t.llm(), ASK, { onDelta: (x) => { heard += x; } }, 0); expect(heard).toBe('乙答'); expect(t.switches).toHaveLength(1);
  });
  it('已经说出口的不换人重说', async () => {
    const half = `data: ${JSON.stringify({ choices: [{ delta: { content: '甲说了半句' } }] })}\n\n`; let heard = '';
    const t = two(() => stream(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(half)); setTimeout(() => c.error(new Error('断了')), 10); } })));
    await expect(t.llm().chat(ASK, { onDelta: (x) => { heard += x; } })).rejects.toThrow(); expect(heard).toBe('甲说了半句'); expect(t.asked).toEqual(['甲']);
  });
  it('有图片时，不找看不了图的', async () => {
    const t = two(fail(402), false), picture: ChatMessage[] = [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:,' } }] }];
    await expect(t.llm().chat(picture)).rejects.toMatchObject({ code: 'quota' }); expect(t.asked).toEqual(['甲']);
  });
  it('第二个也卡住时，不回头找没钱的那个', async () => {
    let stuck = false; const asked: string[] = [], switches: Switch[] = [], failures: Failures = new Map(), bad = (code: string) => Object.assign(new Error(code), { code }), reply = { text: '好', model: 'm', firstTokenMs: 1, ms: 1 };
    const llm = withBackups([{ name: '甲', key: '甲', llm: { id: '甲', vision: false, chat: async () => { asked.push('甲'); throw bad('quota'); } } }, { name: '乙', key: '乙', llm: { id: '乙', vision: false, chat: async () => { asked.push('乙'); if (stuck) throw bad('timeout'); return reply; } } }], failures, (s) => switches.push(s));
    await llm.chat(ASK); stuck = true; await expect(llm.chat(ASK)).rejects.toMatchObject({ code: 'timeout' }); expect(asked).toEqual(['甲', '乙', '乙']); expect(switches).toHaveLength(1);
  });
  it('都不行，报最后一个的原因', async () => {
    const bad = (name: string, code: string) => ({ name, key: name, llm: { id: name, vision: false, chat: async () => { throw Object.assign(new Error(name + '坏了'), { code }); } } });
    await expect(withBackups([bad('甲', 'quota'), bad('乙', 'network')], new Map(), () => {}).chat(ASK)).rejects.toThrow('乙坏了');
  });
});
