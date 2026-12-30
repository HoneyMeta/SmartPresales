// Between the exporter (main process) and the hidden encoder window.
/** Heights a video can have. Texts are drawn at that size, not enlarged: on a 4K screen a 1080p video shown full screen looks soft. */
export type VideoHeight = 720 | 1080 | 1440 | 2160;
/** Bits a second at most. Pages stand still most of the time, so the files stay far below that; what it buys is a clean picture right after a page change. */
export const videoBitrate = (height: number) => (height > 1440 ? 45_000_000 : height > 1080 ? 24_000_000 : height > 720 ? 14_000_000 : 7_000_000);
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
