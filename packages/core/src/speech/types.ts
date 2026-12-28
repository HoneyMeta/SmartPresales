// Speech contract: text to speech with subtitle timing, and speech recognition.

/** One subtitle line. Times are ms from the start of the clip. */
export interface Cue { text: string; start: number; end: number }

export interface Clip {
  /** cache key; also the file name */
  key: string;
  audio: Uint8Array;
  mime: 'audio/mpeg' | 'audio/wav';
  ms: number;
  cues: Cue[];
  /** engine that produced it */
  engine: string;
  /** the configured engine failed and this one stepped in */
  fallback?: { from: string; reason: string };
  cached: boolean;
}

/** Timing reported by a vendor: a piece of the text sent, with its time range in ms. */
export interface TimedText { text: string; start: number; end: number; /** character offsets in the text sent, when the vendor reports them */ from?: number; to?: number }

export interface SynthResult {
  audio: Uint8Array;
  mime: 'audio/mpeg' | 'audio/wav';
  segments?: TimedText[];
  /** characters billed, when reported */
  chars?: number;
}

export interface TtsEngine {
  /** "minimax/speech-2.8-hd" */
  id: string;
  /** shown to the user */
  label: string;
  /** everything that changes the sound (voice, speed, pitch …); part of the cache key */
  signature: string;
  /** perCue: one call per subtitle line (free local engines, exact timing) · whole: one call for the whole text (paid APIs) */
  mode: 'perCue' | 'whole';
  /** understands inline pinyin such as (chong2)(xin1) */
  inlinePinyin?: boolean;
  /** takes many seconds for a sentence: fine for a script prepared in advance, too slow for somebody who is waiting */
  slow?: boolean;
  limits: { concurrency: number; rpm?: number; maxChars: number };
  synth(text: string, signal?: AbortSignal): Promise<SynthResult>;
  /** starts what the first sentence would have to wait for */
  warm?(): Promise<unknown>;
  close?(): void;
}

export interface Voice { id: string; name: string; note?: string; lang?: string; gender?: 'female' | 'male' }

export interface AsrEngine {
  id: string;
  label: string;
  /** 16 kHz mono WAV */
  transcribe(wav: Uint8Array, opts?: { signal?: AbortSignal; /** product terms, for engines that accept hints */ terms?: string[] }): Promise<string>;
  close?(): void;
}
