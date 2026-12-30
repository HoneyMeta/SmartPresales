// Text → clip with subtitle times. Everything generated is kept on disk, so a script is paid for once and replays offline.
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { replaceFile } from '../files.ts';
import { audioMs, joinPcm, pcmMs, readWav, snapToPauses, writeWav } from './audio.ts';
import { alignCues, splitCues, toSpoken, type Pronunciation } from './text.ts';
import type { Clip, Cue, TtsEngine } from './types.ts';

/** Raise when the way clips are built changes, so old cache entries are not reused. */
const FORMAT = 1;

/** A folder with finished clips under the keys their engine gave them. The clips fit only as long as the words and how they are read are unchanged. */
export interface Recording { dir: string; id: string; signature: string; inlinePinyin?: boolean }
type Speaker = Pick<TtsEngine, 'id' | 'signature' | 'inlinePinyin'>;

/** The subtitle lines of a text, how they are read out, and the name the clip has on the disk. */
export function clipLines(e: Speaker, text: string, dict?: Pronunciation[]) {
  const display = splitCues(text), spoken = display.map((l) => toSpoken(l, dict, e.inlinePinyin) || l);
  return { display, spoken, key: createHash('sha256').update(JSON.stringify([FORMAT, e.id, e.signature, spoken])).digest('hex').slice(0, 40) };
}

export interface SpeechOptions {
  cacheDir: string;
  /** engine to use, then the ones to fall back to when it fails; read on every call so settings apply at once */
  engines: () => TtsEngine[];
  /** recordings that came with a demo, looked at before anything is generated. Read on every call */
  recordings?: () => Recording[];
  /** a clip fell back to another engine */
  onFallback?: (e: { from: TtsEngine; to: TtsEngine; error: Error }) => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}
export interface ClipRequest { text: string; pronunciations?: Pronunciation[]; signal?: AbortSignal; /** do not fall back: used when generating a script in advance, where a wrong voice would be kept */ strict?: boolean; /** somebody is waiting: ms after which the next voice takes over */ patience?: number }
interface Meta { v: number; engine: string; mime: Clip['mime']; ms: number; cues: Cue[]; text: string; chars?: number }

function abortable<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return p;
  p.catch(() => {});
  return new Promise((resolve, reject) => {
    const stop = () => reject(new Error('已取消'));
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** Lets calls through at the vendor's allowed rate and concurrency. */
class Gate {
  private active = 0;
  private recent: number[] = [];
  private queue: (() => void)[] = [];
  private limits: TtsEngine['limits']; private now: () => number; private sleep: (ms: number) => Promise<void>;
  constructor(limits: TtsEngine['limits'], now: () => number, sleep: (ms: number) => Promise<void>) { this.limits = limits; this.now = now; this.sleep = sleep; }
  async run<T>(f: () => Promise<T>): Promise<T> {
    if (this.active >= this.limits.concurrency) await new Promise<void>((r) => this.queue.push(r));
    this.active++;
    try {
      const rpm = this.limits.rpm;
      while (rpm) {
        const t = this.now(); this.recent = this.recent.filter((x) => t - x < 60000);
        if (this.recent.length < rpm) { this.recent.push(t); break; }
        await this.sleep(Math.min(1000, this.recent[0]! + 60000 - t + 20));
      }
      return await f();
    } finally { this.active--; this.queue.shift()?.(); }
  }
}

/** How long a voice that failed somebody who was waiting is left alone: the sentences after it are neither to wait again nor to come in turns of two voices. */
const REST = 60_000;
const within = <T>(p: Promise<T>, ms: number): Promise<T> => new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error(`等了 ${ms / 1000} 秒还没有声音`)), ms); p.then(resolve, reject).finally(() => clearTimeout(t)); });

export class SpeechService {
  private resting = new Map<string, { until: number; error: Error }>();
  private gates = new Map<string, Gate>();
  private inflight = new Map<string, Promise<Clip>>();
  private opts: SpeechOptions;
  constructor(opts: SpeechOptions) { this.opts = opts; }

  get engine(): TtsEngine | undefined { return this.opts.engines()[0]; }
  /** What is on disk already does not wake the engine up, and the first new sentence would pay for it. */
  async warm() { await this.engine?.warm?.(); }
  private file(key: string, ext: string) { return join(this.opts.cacheDir, key.slice(0, 2), `${key}.${ext}`); }
  private gate(e: TtsEngine) {
    let g = this.gates.get(e.id);
    if (!g) this.gates.set(e.id, (g = new Gate(e.limits, this.opts.now ?? Date.now, this.opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))));
    return g;
  }
  private async cached(key: string, display: string[], file = (ext: string) => this.file(key, ext)): Promise<Clip | null> {
    try {
      const m = JSON.parse(await readFile(file('json'), 'utf8')) as Meta;
      if (m.v !== FORMAT || m.cues.length !== display.length) return null;
      const audio = new Uint8Array(await readFile(file(m.mime === 'audio/wav' ? 'wav' : 'mp3')));
      // the same sounds can carry different subtitles (a pronunciation rule changed only what is read)
      return { key, audio, mime: m.mime, ms: m.ms, cues: m.cues.map((c, i) => ({ ...c, text: display[i]! })), engine: m.engine, cached: true };
    } catch { return null; }
  }

  /** The recording of exactly these words, if a demo brought one. */
  async recorded(text: string, dict?: Pronunciation[]): Promise<Clip | null> {
    for (const r of this.opts.recordings?.() ?? []) {
      const { display, key } = clipLines(r, text, dict), c = display.length ? await this.cached(key, display, (ext) => join(r.dir, `${key}.${ext}`)) : null;
      if (c) return c;
    }
    return null;
  }

  /** True when the clip is on disk already. */
  async has(text: string, dict?: Pronunciation[]): Promise<boolean> {
    if (await this.recorded(text, dict)) return true;
    const e = this.engine; return !!e && this.cachedBy(e, { text, pronunciations: dict });
  }
  private cachedBy(e: TtsEngine, r: ClipRequest) { return stat(this.file(clipLines(e, r.text, r.pronunciations).key, 'json')).then(() => true, () => false); }

  async clip(req: ClipRequest): Promise<Clip> {
    const ready = await this.recorded(req.text, req.pronunciations);
    if (ready) return ready;
    const engines = this.opts.engines();
    if (!engines.length) throw new Error('还没有配置语音');
    let first: Error | undefined; const now = this.opts.now ?? Date.now;
    for (const e of req.strict ? engines.slice(0, 1) : engines) {
      const wait = e === engines.at(-1) ? undefined : req.patience, rest = wait ? this.resting.get(e.id) : undefined;     // the last one is all there is
      try {
        if (rest && now() < rest.until && !(await this.cachedBy(e, req))) throw rest.error;
        const c = await (wait ? within(this.make(e, req), wait) : this.make(e, req));
        if (e === engines[0]) return c;
        this.opts.onFallback?.({ from: engines[0]!, to: e, error: first! });
        return { ...c, fallback: { from: engines[0]!.label, reason: first!.message } };
      } catch (err) {
        if (req.signal?.aborted) throw err;
        if (wait && err !== rest?.error) this.resting.set(e.id, { until: now() + REST, error: err as Error });
        first ??= err as Error;
      }
    }
    throw first ?? new Error('语音生成失败');
  }

  private async make(e: TtsEngine, req: ClipRequest): Promise<Clip> {
    const { display, spoken, key } = clipLines(e, req.text, req.pronunciations);
    if (!display.length) throw new Error('没有可以朗读的文字');
    const hit = await this.cached(key, display);
    if (hit) return hit;
    // Shared by everyone who wants this clip, so one caller giving up does not cancel it for the others.
    let job = this.inflight.get(key);
    if (!job) { job = this.synth(e, display, spoken, key).finally(() => this.inflight.delete(key)); this.inflight.set(key, job); }
    return abortable(job, req.signal);
  }

  private async synth(e: TtsEngine, display: string[], spoken: string[], key: string): Promise<Clip> {
    const gate = this.gate(e);
    let audio: Uint8Array, mime: Clip['mime'], ms: number, cues: Cue[], chars: number | undefined;
    if (e.mode === 'perCue') {
      const parts = [];
      for (const s of spoken) parts.push(readWav((await gate.run(() => e.synth(s))).audio));
      const { pcm, starts } = joinPcm(parts, display.map((d, i) => (i === display.length - 1 ? 0 : /[。！？!?…]$/.test(d) ? 320 : 140)));
      audio = writeWav(pcm); mime = 'audio/wav'; ms = pcmMs(pcm);
      cues = display.map((text, i) => ({ text, start: starts[i]!, end: starts[i + 1] ?? ms }));
    } else {
      const text = spoken.join('');
      if (text.length > e.limits.maxChars) throw new Error(`这一步的讲解词太长（${text.length} 字），请拆成几步`);
      const r = await gate.run(() => e.synth(text));
      audio = r.audio; mime = r.mime; chars = r.chars; ms = audioMs(audio, mime);
      if (!ms) throw new Error('语音服务返回的音频无法识别');
      cues = alignCues(display, spoken, ms, r.segments);
      if (!r.segments?.length && mime === 'audio/wav') {
        const starts = snapToPauses(readWav(audio), cues.map((c) => c.start));
        cues = cues.map((c, i) => ({ text: c.text, start: starts[i]!, end: starts[i + 1] ?? ms }));
      }
    }
    const meta: Meta = { v: FORMAT, engine: e.id, mime, ms, cues, text: display.join(''), chars };
    const f = this.file(key, mime === 'audio/wav' ? 'wav' : 'mp3');
    await mkdir(dirname(f), { recursive: true });
    // audio first, then the description: a clip without its .json does not exist
    await writeFile(f + '.tmp', audio); await replaceFile(f + '.tmp', f);
    await writeFile(this.file(key, 'json'), JSON.stringify(meta));
    return { key, audio, mime, ms, cues, engine: e.id, cached: false };
  }

  /** What generating these texts would cost: characters not on disk yet, a Chinese character counting as two as vendors bill it. */
  async estimate(texts: string[], dict?: Pronunciation[]): Promise<{ total: number; missing: number; missingChars: number; /** spoken by a recording */ recorded: number }> {
    let missing = 0, missingChars = 0, recorded = 0; const list = texts.filter((t) => t.trim());
    for (const t of list) if (await this.recorded(t, dict)) recorded++; else if (!(await this.has(t, dict))) { missing++; for (const c of t) missingChars += c.charCodeAt(0) < 0x2e80 ? 1 : 2; }
    return { total: list.length, missing, missingChars, recorded };
  }

  async size(): Promise<{ files: number; bytes: number }> {
    let files = 0, bytes = 0;
    for (const d of await readdir(this.opts.cacheDir, { recursive: true, withFileTypes: true }).catch(() => [])) if (d.isFile()) { files++; bytes += (await stat(join(d.parentPath, d.name))).size; }
    return { files, bytes };
  }
  /** Deletes generated audio, all of it or only what has not been used for a while. */
  async clear(olderThanDays = 0): Promise<void> {
    const limit = Date.now() - olderThanDays * 864e5;
    for (const d of await readdir(this.opts.cacheDir, { recursive: true, withFileTypes: true }).catch(() => [])) {
      if (!d.isFile() || !/\.(json|mp3|wav|tmp)$/.test(d.name)) continue;
      const f = join(d.parentPath, d.name);
      if (!olderThanDays || Math.max((await stat(f)).atimeMs, (await stat(f)).mtimeMs) < limit) await rm(f, { force: true });
    }
  }
}
