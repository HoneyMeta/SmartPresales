// Sound comes out of the main window (Chromium decodes and plays); the engine here only follows the time it reports.
import type { WebContents } from 'electron';
import { clockPlayback } from '@smartpresales/core/engine/player';
import type { AudioOut, Playback } from '@smartpresales/core/engine/types';
import type { Clip } from '@smartpresales/core/speech/types';

export class WindowAudio implements AudioOut {
  private seq = 0;
  private live = new Map<number, { time: (ms: number) => void; end: () => void; seen: number }>();
  private target: () => WebContents | null; private log: (s: string) => void; private rate: () => number;
  /** Times are those of the clip, however fast it is played. */
  constructor(target: () => WebContents | null, log: (s: string) => void, rate: () => number) { this.target = target; this.log = log; this.rate = rate; }
  /** The speed was changed: also for what is being said right now. */
  pace() { const wc = this.target(); if (wc && !wc.isDestroyed()) for (const id of this.live.keys()) wc.send('audio', { op: 'rate', id, rate: this.rate() }); }

  play(clip: Clip, onTime: (ms: number) => void): Playback {
    const wc = this.target();
    if (!wc || wc.isDestroyed()) return clockPlayback(clip.ms, onTime, this.rate);
    const id = ++this.seq; let finish!: () => void, last = 0, paused = false, fallback: Playback | null = null;
    const done = new Promise<void>((r) => { finish = r; });
    const end = () => { clearInterval(watch); this.live.delete(id); finish(); };
    const entry = { time: (ms: number) => { last = ms; entry.seen = Date.now(); onTime(ms); }, end, seen: Date.now() };
    this.live.set(id, entry);
    wc.send('audio', { op: 'play', id, mime: clip.mime, data: clip.audio, rate: this.rate() });
    // a missing sound card or a hung window must not freeze the demo: go on by the clock
    const watch = setInterval(() => {
      if (paused || fallback || Date.now() - entry.seen < 4000) return;
      this.log('声音没有播放出来，改为按时间继续'); this.live.delete(id);
      if (!wc.isDestroyed()) wc.send('audio', { op: 'stop', id });
      fallback = clockPlayback(clip.ms, onTime, this.rate); fallback.resume(last); void fallback.done.then(end);
    }, 500);
    const tell = (op: string, ms?: number) => { if (!wc.isDestroyed()) wc.send('audio', { op, id, ms }); };
    return {
      done,
      pause: () => { paused = true; if (fallback) fallback.pause(); else tell('pause'); },
      resume: (ms) => { paused = false; entry.seen = Date.now(); if (fallback) fallback.resume(ms); else tell('resume', ms); },
      stop: () => { if (fallback) fallback.stop(); else tell('stop'); end(); },
    };
  }
  /** Reports from the window. */
  report(e: { id: number; ms?: number; ended?: boolean; error?: string }) {
    const x = this.live.get(e.id); if (!x) return;
    if (e.error) { this.log('播放出错：' + e.error); x.seen = 0; return; }
    if (e.ms !== undefined) x.time(e.ms);
    if (e.ended) x.end();
  }
}
