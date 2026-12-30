// Settings kept in settings.json. Keys and passwords are never here: they live encrypted in secrets.bin (see main/store.ts) and the
// window only learns whether one is set.
import { defaultPlayerSettings, type PlayerSettings } from '@smartpresales/core/engine/player';
import { PRESETS, type ModelInfo } from '@smartpresales/core/llm/providers';

export interface ModelRef { provider: string; model: string }
export interface ProviderConfig { id: string; preset: string; name: string; enabled: boolean; baseUrl: string; models: ModelInfo[] }
export type VoiceChoice =
  | { kind: 'api'; provider: string; model: string; voice: string; speed: number }
  | { kind: 'local'; model: string; sid: number; speed: number }
  | { kind: 'system'; voice: string; speed: number };
/** Prepared answers changed on this computer: a new edition from the team leaves them alone. */
export interface OwnAnswers { answers?: string[]; answersGone?: string[]; topics?: string[]; topicsGone?: string[]; unknownReply?: boolean }
export interface PackLocal {
  /** address of the demo instance on this computer */
  baseUrl?: string;
  user?: string;
  /** puts the demo data back: a program with arguments, run in `cwd`; typed in by the user, never taken from a pack */
  reset?: { command: string; cwd: string };
  mcpUrl?: string;
  ownAnswers?: OwnAnswers;
}
export interface Hotkeys { pause: string; next: string; prev: string; stop: string; ask: string }
export interface Settings {
  version: 1;
  providers: ProviderConfig[];
  use: {
    /** answers questions while a customer is waiting */
    answer: ModelRef | null;
    /** writes scripts and summaries */
    write: ModelRef | null;
    /** reads scanned pages and finds moved elements */
    vision: ModelRef | null;
    /** decides during a meeting whether a customer's words need an answer; asked for every one of them, so a small free one. null: the team's, if it has one */
    judge: ModelRef | null;
    embed: ModelRef | 'local';
    rerank: ModelRef | 'local' | 'off';
  };
  voice: { script: VoiceChoice; answer: VoiceChoice; output: string };
  asr: ModelRef | 'local';
  microphone: string;
  player: PlayerSettings;
  browser: { mode: 'managed' | 'extension'; chromePath: string; width: number; height: number };
  packs: Record<string, PackLocal>;
  hotkeys: Hotkeys;
  remote: { enabled: boolean };
  /** floating control bar during a demo */
  showBar: boolean;
  /** where the bar was dragged to: left and bottom edge */
  barAt: { x: number; bottom: number } | null;
  /** keep our own windows out of screen sharing and recordings. Remote desktop programs that film the screen do not show them either, so whoever
   *  works through one would lose the controls: off unless asked for */
  hideWhileSharing: boolean;
  /** packs shipped with the program are copied once; after that they belong to the user */
  seeded: string[];
  /** what those copies looked like, to see later whether somebody has changed them */
  packMarks: Record<string, string>;
  /** newest list of downloadable demos that was read, and where */
  demos: { folder: string; serial: number };
  site: { url: string };
  /** look for a new version by itself. Downloading and installing always waits for a click */
  updates: { auto: boolean };
  /** the company's team server, when there is one */
  team: { url: string };
  welcomed: boolean;
  /** people of the team who have been through the first steps on this computer */
  greeted: string[];
}

const provider = (id: string, enabled = false): ProviderConfig => { const p = PRESETS.find((x) => x.id === id)!; return { id, preset: id, name: p.name, enabled, baseUrl: p.baseUrl, models: p.models }; };
export const defaults = (): Settings => ({
  version: 1,
  providers: PRESETS.filter((p) => p.id !== 'custom').map((p) => provider(p.id)),
  use: { answer: null, write: null, vision: null, judge: null, embed: 'local', rerank: 'local' },
  voice: { script: { kind: 'system', voice: '', speed: 1.1 }, answer: { kind: 'system', voice: '', speed: 1.1 }, output: '' },
  asr: 'local', microphone: '',
  player: { ...defaultPlayerSettings },
  browser: { mode: 'managed', chromePath: '', width: 1600, height: 900 },
  packs: {},
  hotkeys: { pause: 'Ctrl+Alt+Space', next: 'Ctrl+Alt+Right', prev: 'Ctrl+Alt+Left', stop: 'Ctrl+Alt+Escape', ask: 'Ctrl+Alt+Q' },
  remote: { enabled: false }, showBar: true, barAt: null,
  hideWhileSharing: false,
  seeded: [], packMarks: {}, demos: { folder: '', serial: 0 }, site: { url: '' }, updates: { auto: true }, team: { url: '' }, welcomed: false, greeted: [],
});

/** Settings from disk laid over the defaults, so new versions add fields without losing old ones. */
export function merge(saved: Partial<Settings> | null): Settings {
  const d = defaults(); if (!saved) return d;
  const s: Settings = { ...d, ...saved, use: { ...d.use, ...saved.use }, voice: { ...d.voice, ...saved.voice }, player: { ...d.player, ...saved.player }, browser: { ...d.browser, ...saved.browser }, updates: { ...d.updates, ...saved.updates }, hotkeys: { ...d.hotkeys, ...saved.hotkeys }, remote: { ...d.remote, ...saved.remote }, site: { ...d.site, ...saved.site }, team: { ...d.team, ...saved.team }, packs: saved.packs ?? {} };
  for (const p of d.providers) if (!s.providers.some((x) => x.id === p.id)) s.providers.push(p);
  // these cannot be asked which models they have: what a new version knows has to reach settings made before it
  s.providers = s.providers.map((p) => { const all = PRESETS.find((x) => x.id === p.preset)?.models ?? [], own = ['volcengine-speech', 'fish'].includes(p.preset) ? all : all.filter((m) => m.small); return own.every((m) => p.models.some((x) => x.id === m.id)) ? p : { ...p, models: [...own, ...p.models.filter((m) => !own.some((x) => x.id === m.id))] }; });
  return s;
}
/** Relays are opt-in destinations. Changing endpoints must not silently send the next question back to the first one. */
export function assignedModel(s: Settings, use: 'answer' | 'write' | 'vision') {
  return s.use[use] ?? (use === 'write' && !s.use.answer?.provider.startsWith('relay-') ? s.use.answer : null);
}
/** Direct providers retain their normal fallback order. */
export function standIns(s: Settings, usable: (provider: string) => boolean): ModelRef[] {
  if (s.use.answer?.provider.startsWith('relay-')) return [];
  const out: ModelRef[] = [], seen = new Set([s.use.answer?.provider]);
  for (const r of [s.use.write, s.use.vision, ...s.providers.map((p) => { const m = p.models.find((x) => x.kind === 'chat' && !x.small); return m ? { provider: p.id, model: m.id } : null; })])
    if (r && !r.provider.startsWith('relay-') && !seen.has(r.provider) && usable(r.provider)) { seen.add(r.provider); out.push(r); }
  return out;
}
export const sameRef = (a: ModelRef | string | null | undefined, b: ModelRef) => !!a && typeof a === 'object' && a.provider === b.provider && a.model === b.model;
