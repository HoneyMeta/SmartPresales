import { describe, expect, it } from 'vitest';
import { defaults, merge, type ProviderConfig, type Settings, standIns } from '../src/shared/settings.ts';

const relay = (id: string, model: string, enabled = true): ProviderConfig => ({ id, preset: 'custom', name: id, enabled, baseUrl: 'https://x.test/v1', models: [{ id: model + '-tts', kind: 'tts' }, { id: model, kind: 'chat' }] });
const make = (use: Partial<Settings['use']>): Settings => { const s = defaults(); return { ...s, providers: [...s.providers, relay('a', 'ma'), relay('b', 'mb'), relay('c', 'mc'), relay('d', 'md', false)], use: { ...s.use, ...use } }; };

describe('答疑的大模型出问题时找谁', () => {
  it('先是另有用途的那个，再按顺序找其他启用的；自己和没启用的不算', () => {
    const s = make({ answer: { provider: 'a', model: 'ma' }, vision: { provider: 'c', model: 'mc-vl' } });
    expect(standIns(s, (id) => !!s.providers.find((p) => p.id === id)?.enabled)).toEqual([{ provider: 'c', model: 'mc-vl' }, { provider: 'b', model: 'mb' }]);
  });
  it('只启用了一家就没有', () => {
    const s = make({ answer: { provider: 'a', model: 'ma' }, write: { provider: 'a', model: 'other' } }); expect(standIns(s, (id) => id === 'a')).toEqual([]);
  });
});
describe('旧设置', () => {
  it('更新以后能选到豆包 3.0，用户自己加的模型还在', () => {
    const old = defaults(); old.providers = old.providers.map((p) => (p.id === 'volcengine-speech' ? { ...p, enabled: true, models: [{ id: 'mine', kind: 'tts' }] } : p));
    const p = merge(old).providers.find((x) => x.id === 'volcengine-speech')!; expect(p.enabled).toBe(true); expect(p.models.map((m) => m.id)).toEqual(expect.arrayContaining(['doubao-seed-tts-3.0', 'mine']));
  });
});
