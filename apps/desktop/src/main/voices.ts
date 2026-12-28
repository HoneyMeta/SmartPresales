// Builds speech engines from the settings. The first is the one chosen, the rest step in when it fails during a demo.
import { join } from 'node:path';
import { presetOf } from '@smartpresales/core/llm/providers';
import { installed, modelOf } from '@smartpresales/core/models/catalog';
import { openaiAsr } from '@smartpresales/core/speech/asr-api';
import { localAsr, localTts, SystemVoices } from '@smartpresales/core/speech/local';
import { dashscopeTts, fishTts, fishVoices, minimaxTts, minimaxVoices, openaiTts, volcTts } from '@smartpresales/core/speech/tts-api';
import type { AsrEngine, TtsEngine, Voice } from '@smartpresales/core/speech/types';
import { WorkerClient } from '@smartpresales/core/util/worker';
import type { VoiceChoice } from '../shared/settings.ts';
import { paths, type Store } from './store.ts';

export type VoiceSource = { kind: 'system' } | { kind: 'local'; model: string } | { kind: 'api'; provider: string };
export class Voices {
  readonly system = new SystemVoices();
  private tts: WorkerClient; private rec: WorkerClient; private store: Store;
  constructor(store: Store, workerFile: string, log: (s: string) => void) {
    this.store = store;
    // two processes: a question can be recognised while the next step is being spoken
    this.tts = new WorkerClient({ file: workerFile, name: '离线语音', idleMs: 600000, log });
    this.rec = new WorkerClient({ file: workerFile, name: '离线识别', idleMs: 600000, log });
  }
  engine(c: VoiceChoice): TtsEngine {
    if (c.kind === 'system') return this.system.engine({ voice: c.voice, speed: c.speed });
    if (c.kind === 'local') return localTts(this.tts, { dir: join(paths.models(), modelOf(c.model)?.dir ?? c.model), model: c.model, sid: c.sid, speed: c.speed });
    const p = this.store.settings.providers.find((x) => x.id === c.provider), preset = presetOf(p?.preset ?? 'custom');
    if (!p) throw new Error('语音服务已被删除，请重新选择');
    const cfg = { apiKey: this.store.secret('provider:' + p.id), baseUrl: p.baseUrl || preset.baseUrl, model: c.model, voice: c.voice, speed: c.speed };
    switch (preset.tts) {
      case 'minimax': return minimaxTts(cfg);
      case 'fish': return fishTts(cfg);
      case 'volcengine': return volcTts(cfg);
      case 'dashscope': return dashscopeTts(cfg);
      default: return openaiTts({ ...cfg, provider: p.id, label: p.name });
    }
  }
  /** Chosen voice first. The voice built into Windows needs no network and no key, so it is always there as a last resort. */
  engines(c: VoiceChoice): TtsEngine[] {
    const out: TtsEngine[] = [];
    try { out.push(this.engine(c)); } catch { /* deleted provider */ }
    if (c.kind !== 'system' && process.platform === 'win32') out.push(this.system.engine({ speed: 1.1 }));
    return out;
  }
  /** Meeting audio never follows the interactive microphone's online-ASR setting. */
  async localRecognition(): Promise<AsrEngine | null> {
    const m = modelOf('sense-voice')!;
    return await installed(paths.models(), m) ? localAsr(this.rec, { dir: join(paths.models(), m.dir), model: m.id }) : null;
  }
  async asr(): Promise<AsrEngine | null> {
    const a = this.store.settings.asr;
    if (a === 'local') return this.localRecognition();
    const p = this.store.settings.providers.find((x) => x.id === a.provider);
    return p ? openaiAsr({ provider: p.id, label: p.name, apiKey: this.store.secret('provider:' + p.id), baseUrl: p.baseUrl, model: a.model }) : null;
  }
  /** Voices to choose from. MiniMax reports its own, cloned ones included. */
  async list(s: VoiceSource): Promise<Voice[]> {
    if (s.kind === 'system') return (await this.system.voices()).sort((a, b) => Number(!!b.lang?.startsWith('zh')) - Number(!!a.lang?.startsWith('zh')));
    if (s.kind === 'local') return (modelOf(s.model)?.voices ?? []).map((v) => ({ id: String(v.id), name: v.name, gender: v.gender }));
    const p = this.store.settings.providers.find((x) => x.id === s.provider), preset = presetOf(p?.preset ?? 'custom'), key = this.store.secret('provider:' + s.provider);
    if (preset.tts === 'minimax' && key) { const all = await minimaxVoices({ apiKey: key, baseUrl: p!.baseUrl }).catch(() => []); if (all.length) return all; }
    // the ones we picked come first
    if (preset.tts === 'fish' && key) { const all = await fishVoices({ apiKey: key, baseUrl: p!.baseUrl }).catch(() => []), own = preset.voices ?? []; return [...own, ...all.filter((x) => !own.some((y) => y.id === x.id))]; }
    return preset.voices ?? [];
  }
  close() { this.tts.close(); this.rec.close(); this.system.close(); }
}
