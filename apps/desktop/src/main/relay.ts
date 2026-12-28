// A relay is an OpenAI-compatible text service. Bind its stored key to one canonical API root.
import { createHash } from 'node:crypto';
import { createLlm, normalizeBaseUrl, redact, splitKeys } from '@smartpresales/core/llm/client';
import { fastOf, listModels } from '@smartpresales/core/llm/providers';
import type { ProviderConfig, Settings } from '../shared/settings.ts';

export interface RelayInput { baseUrl: string; key?: string; name: string; model: string }
export function relayAddress(input: string) {
  const s = input.trim();
  if (!/^https?:\/\//i.test(s) || /[?#\\\s]/.test(s) || redact(s) !== s) throw new Error('请填写中转站的 HTTPS 接口地址，密钥请单独填写');
  let u: URL;
  try { u = new URL(s); } catch { throw new Error('中转站地址格式不对'); }
  if (u.username || u.password || u.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) throw new Error('请使用 HTTPS 地址，不要在地址里填写账号或密码');
  const baseUrl = normalizeBaseUrl(u.href);
  return { id: 'relay-' + createHash('sha256').update(baseUrl).digest('hex').slice(0, 24), baseUrl };
}

export function assertBound(p: Pick<ProviderConfig, 'id' | 'baseUrl'>) {
  if (p.id.startsWith('relay-') && relayAddress(p.baseUrl).id !== p.id) throw new Error('中转站地址已变更，请重新配置并测试');
}
export const directFetch: typeof fetch = (url, init) => fetch(url, { ...init, redirect: 'error' });

export function relayTarget(o: RelayInput, secret: (name: string) => string) {
  const { id, baseUrl } = relayAddress(o.baseUrl);
  const apiKey = o.key?.trim() || secret('provider:' + id);
  if (!apiKey) throw new Error('这个地址还没有密钥，请填写 API Key');
  if (splitKeys(apiKey).length !== 1 || !/^[\x21-\x7e]+$/.test(apiKey) || baseUrl.includes(apiKey)) throw new Error('请单独填写一个有效的 API Key');
  return { id, baseUrl, apiKey, preset: 'custom', fetchFn: directFetch };
}
type RelayTarget = ReturnType<typeof relayTarget>;

export async function relayModels(t: RelayTarget) {
  const list = await listModels(t);
  const ids = list.filter(m => m.kind === 'chat' && validId(m.id) && !m.id.includes(t.apiKey)).map(m => m.id);
  if (!ids.length) throw new Error('没有找到对话模型，可手动填写模型名后测试');
  return ids;
}
const validId = (id: string) => !!id && id.length <= 180 && !/[\s\x00-\x1f]/.test(id) && redact(id) === id;
export function relayConfig(o: RelayInput, t: RelayTarget) {
  const model = o.model.trim(), name = o.name.trim() || new URL(t.baseUrl).host;
  if (!validId(model) || model.includes(t.apiKey)) throw new Error('请填写一个有效的对话模型名');
  if (name.length > 60 || redact(name) !== name || name.includes(t.apiKey)) throw new Error('请检查中转站名称，密钥请单独填写');
  return { id: t.id, name, model, baseUrl: t.baseUrl };
}
export async function probeRelay(t: RelayTarget, model: string) {
  const llm = createLlm({ provider: t.id, model, baseUrl: t.baseUrl, apiKey: t.apiKey, fetchFn: t.fetchFn, timeoutMs: 15000, retries: 0, extraBody: fastOf('custom', model) });
  const r = await llm.chat([{ role: 'user', content: '连通性测试。请只回答“收到”。' }], { maxTokens: 48, temperature: 0, onDelta: () => {} });
  return { ms: r.ms, firstTokenMs: r.firstTokenMs };
}
export function relayPatch(s: Settings, relay: ReturnType<typeof relayConfig>) {
  const { id, name, baseUrl, model } = relay;
  const old = s.providers.find(p => p.id === id);
  const p: ProviderConfig = { id, name, baseUrl, preset: 'custom', enabled: true, models: [{ id: model, kind: 'chat' }, ...(old?.models ?? []).filter(m => m.id !== model)] };
  return { providers: [p, ...s.providers.filter(x => x.id !== id)], use: { ...s.use, answer: { provider: id, model } } };
}
