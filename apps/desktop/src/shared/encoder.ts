// Between the exporter (main process) and the hidden encoder window.
export interface EncoderJob {
  width: number; height: number; fps: number;
  /** length of the finished video in ms; every time below is relative to its start */
  ms: number;
  /** a frame stays on screen until the next one */
  frames: number[];
  clips: { at: number; ms: number }[];
  title: string;
}
export interface EncoderApi {
  job(): Promise<EncoderJob>;
  frame(i: number): Promise<Uint8Array>;
  clip(i: number): Promise<Uint8Array>;
  write(data: Uint8Array, position: number): Promise<void>;
  progress(share: number): void;
  /** `notes`: things the user should know, e.g. that this computer cannot write AAC sound */
  finish(r: { ok: boolean; error?: string; notes: string[] }): void;
}
