import { describe, expect, it } from 'vitest';
import { assignedModel, defaults, standIns } from '../src/shared/settings.ts';
import { assertBound, probeRelay, relayAddress, relayConfig, relayModels, relayPatch, relayTarget } from '../src/main/relay.ts';

const input = { baseUrl: 'https://relay.example', name: '演示中转站', model: 'deepseek-flash' };
const fake = 'unit-provider-credential';
const target = () => relayTarget({ ...input, key: fake }, () => '');

describe('演示实时问答中转站', () => {
  it('规范化地址，密钥只用于存入时的接口地址', () => {
    const t = target();
    expect(t.baseUrl).toBe(input.baseUrl + '/v1');
    expect(relayAddress('https://RELAY.EXAMPLE:443/v1/chat/completions/').id).toBe(t.id);
    const secret = (k: string) => k === 'provider:' + t.id ? fake : '';
    expect(relayTarget(input, secret).apiKey).toBe(fake);
    for (const url of ['https://relay2.example', 'https://relay.example/other/v1', 'https://relay.example:8443']) {
      expect(() => relayTarget({ ...input, baseUrl: url }, secret)).toThrow('填写 API Key');
      expect(() => assertBound({ ...t, baseUrl: url })).toThrow('地址已变更');
    }
    for (const url of ['file:///x', 'http://relay.example', 'https://u:p@relay.example', 'https://relay.example/v1?key=x', 'https://relay.example#']) expect(() => relayAddress(url)).toThrow();
    expect(relayAddress('http://localhost:9988/').baseUrl).toBe('http://localhost:9988/v1');
  });

  it('只更新问答用途，保留其余选择，不把密钥或视觉能力写入设置', () => {
    const s = defaults(), t = target(), saved = relayConfig(input, t);
    s.use.write = { provider: 'another', model: 'm' };
    const p = relayPatch(s, saved), next = relayPatch({ ...s, ...p }, { ...saved, model: 'second-model' });
    expect(next.providers.map(x => x.id).filter(id => id === t.id)).toHaveLength(1);
    expect(next.providers[0]?.models).toEqual([{ id: 'second-model', kind: 'chat' }, { id: input.model, kind: 'chat' }]);
    expect(next.use).toEqual({ ...s.use, answer: { provider: t.id, model: 'second-model' } });
    expect(JSON.stringify(p)).not.toContain(fake);
    for (const prop of ['model', 'name']) expect(() => relayConfig({ ...input, [prop]: fake }, t)).toThrow();
  });

  it('中转站不会代写脚本，也不会在用户切换后自动接收其他接口的请求', () => {
    const s = defaults(), t = target();
    Object.assign(s, relayPatch(s, relayConfig(input, t)));
    expect(assignedModel(s, 'write')).toBeNull();
    expect(assignedModel(s, 'vision')).toBeNull();
    expect(standIns(s, () => true)).toEqual([]);
    s.use.write = s.use.answer;
    expect(assignedModel(s, 'write')).toEqual(s.use.answer);
    s.use.answer = { provider: 'direct', model: 'example' };
    expect(standIns(s, () => true).some(x => x.provider === t.id)).toBe(false);
  });

  it('模型列表过滤非对话服务，测试确实发送流式对话，错误时拒绝保存', async () => {
    let requests = 0;
    const t = { ...target(), fetchFn: async (u: Parameters<typeof fetch>[0], init?: RequestInit) => {
      requests++;
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer ' + fake);
      if (String(u).endsWith('/v1/models')) return Response.json({ data: [{ id: 'embedding' }, { id: input.model }, { id: 'voice-tts' }] });
      expect(String(u)).toBe(input.baseUrl + '/v1/chat/completions');
      expect(JSON.parse(String(init?.body))).toMatchObject({ model: input.model, stream: true, thinking: { type: 'disabled' } });
      return Response.json({ choices: [{ message: { content: '收到' } }] });
    } };
    await expect(relayModels(t)).resolves.toEqual([input.model]);
    expect((await probeRelay(t, input.model)).ms).toBeGreaterThanOrEqual(0);
    expect(requests).toBe(2);
    t.fetchFn = async () => new Response('bad key', { status: 401 });
    await expect(probeRelay(t, input.model)).rejects.toThrow('API Key');
  });
});
