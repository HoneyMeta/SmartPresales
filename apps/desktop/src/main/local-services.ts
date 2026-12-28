// Optional, one-time workstation setup. The Windows installer can provision a named staff member
// without putting provider keys in the executable, application settings or command line.
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { safeStorage } from 'electron';
import { presetOf } from '@smartpresales/core/llm/providers';
import type { VoiceChoice } from '../shared/settings.ts';
import { relayConfig, relayPatch, relayTarget, type RelayInput } from './relay.ts';
import { dataDir, type Store } from './store.ts';
import type { Team } from './team.ts';

interface Provision {
  version: 1;
  team: string;
  userId: string;
  relay: RelayInput;
  speech?: { key: string; model: string; voice: string; speed: number };
}

/** Called after Team has selected the current user's secret namespace and verified them online. */
export function applyLocalServices(store: Store, v: ReturnType<Team['view']>, log: (s: string) => void) {
  if (v.phase !== 'in' || !v.online || !v.user || v.user.role === 'customer') return;
  const file = join(dataDir(), 'pending-services.bin');
  if (!existsSync(file)) return;
  try {
    const config: Provision = JSON.parse(safeStorage.decryptString(readFileSync(file)));
    if (config.version !== 1 || !config.userId || config.userId !== v.user.id || config.team !== v.url) return;
    const target = relayTarget(config.relay, () => ''), relay = relayConfig(config.relay, target);
    const s = store.settings, patch = relayPatch(s, relay), voice = { ...s.voice };
    if (s.use.answer && s.use.answer.provider !== relay.id) patch.use.answer = s.use.answer;
    const speech = config.speech;
    if (speech) {
      const id = 'volcengine-speech', builtin = presetOf(id);
      if (!speech.key || !builtin.models.some(x => x.id === speech.model) || !builtin.voices?.some(x => x.id === speech.voice)
          || !(speech.speed >= 0.5 && speech.speed <= 2)) throw new Error('语音配置有误');
      const p = patch.providers.find(x => x.id === id);
      if (!p || p.preset !== id || p.baseUrl !== builtin.baseUrl) throw new Error('语音接口已变更');
      const choice: VoiceChoice = { kind: 'api', provider: id, model: speech.model, voice: speech.voice, speed: speech.speed };
      if (voice.script.kind === 'system') voice.script = choice;
      if (voice.answer.kind === 'system') voice.answer = choice;
      patch.providers = patch.providers.map(x => x.id === id ? { ...x, enabled: true } : x);
      if (!store.secret('provider:' + id)) store.keepSecret('provider:' + id, speech.key);
    }
    if (!store.secret('provider:' + relay.id)) store.keepSecret('provider:' + relay.id, target.apiKey);
    store.update({ ...patch, voice });
    unlinkSync(file);
    log('当前账号的实时问答与语音服务已配置');
  } catch {
    // Never attach the envelope or an exception from JSON parsing to the log.
    log('本机服务配置未能导入，请在设置中检查中转站与语音');
  }
}
