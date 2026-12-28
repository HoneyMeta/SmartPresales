import { describe, expect, it } from 'vitest';
import { checkKeys, fastOf, listModels } from '../../src/llm/providers.ts';

describe('关掉长思考', () => {
  it('官方服务商用自己的开关', () => { expect(fastOf('deepseek', 'deepseek-flash')).toEqual({ thinking: { type: 'disabled' } }); expect(fastOf('dashscope', 'qwen3.8-flash')).toEqual({ enable_thinking: false }); expect(fastOf('openai', 'x')).toBeUndefined(); });
  it('中转站按模型名判断，不认识的不加', () => {
    for (const m of ['deepseek-flash', 'glm-5.3-flash', 'minimax-m4', 'MiniMax-M4']) expect(fastOf('custom', m)).toEqual({ thinking: { type: 'disabled' } });
    expect(fastOf('custom', 'qwen3.8-flash')).toEqual({ enable_thinking: false }); expect(fastOf('custom', 'kimi-k3.2-flash')).toBeUndefined(); expect(fastOf('custom', 'gpt-6.2-sol')).toEqual({ reasoning_effort: 'low' });
  });
  it('中转站拒绝这个开关时，去掉再问一次', async () => {
    const bodies: any[] = [];
    const fetchFn = (async (_u: any, i: any) => { const b = JSON.parse(i.body); bodies.push(b); return b.thinking ? new Response('{"error":{"message":"invalid"}}', { status: 400 }) : Response.json({ choices: [{ message: { content: '你好' } }] }); }) as typeof fetch;
    const [r] = await checkKeys({ preset: 'custom', baseUrl: 'https://x.test/v1', apiKey: 'k-123456', fetchFn }, 'deepseek-flash');
    expect(r).toMatchObject({ ok: true }); expect(bodies.map((b) => !!b.thinking)).toEqual([true, false]);
  });
});

describe('只做语音的服务商', () => {
  it('Fish Audio：检测 Key 不合成声音，不花钱；模型列表用内置的', async () => {
    const urls: string[] = [], fetchFn = (async (u: any, i: any) => { urls.push(`${i.method ?? 'GET'} ${u}`); return i.headers.authorization === 'Bearer good-1234' ? Response.json({ ok: 1 }) : Response.json({ message: 'Invalid api key' }, { status: 401 }); }) as typeof fetch;
    const r = await checkKeys({ preset: 'fish', baseUrl: '', apiKey: 'good-1234,bad-5678', fetchFn }, 's3-pro-free');
    expect(r.map((x) => [x.tail, x.ok])).toEqual([['1234', true], ['5678', false]]); expect(new Set(urls)).toEqual(new Set(['GET https://api.fish.audio/apikey/self']));
    expect((await listModels({ preset: 'fish', baseUrl: '', apiKey: 'k', fetchFn })).map((m) => m.id)).toEqual(['s3-pro-free', 's3-pro']); expect(urls).toHaveLength(2);
  });
});
