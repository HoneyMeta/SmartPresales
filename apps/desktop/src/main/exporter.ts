// A script as an MP4: plays it silently in the demo window while Chrome reports every repaint, notes when each piece of voice
// would have started, and lets a hidden window put pictures and sound together (H.264/AAC from the browser engine, no ffmpeg).
import { closeSync, openSync, readSync, writeSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BrowserWindow, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { noteTurns, withoutTurns, type Turn } from '@smartpresales/core/engine/film';
import { clockPlayback, DemoPlayer } from '@smartpresales/core/engine/player';
import type { AudioOut } from '@smartpresales/core/engine/types';
import type { Clip } from '@smartpresales/core/speech/types';
import type { EncoderJob, VideoHeight } from '../shared/encoder.ts';
import type { Runtime } from './runtime.ts';
import { packImage } from './runtime.ts';
import { dataDir } from './store.ts';
import { load, preload } from './windows.ts';

export interface VideoOptions { packId: string; scriptId: string; height: VideoHeight; /** drawn into the picture */ subtitles: boolean; /** also write an .srt next to the video */ srt: boolean; out: string }
export interface VideoResult { out: string; ms: number; width: number; height: number; chapters: { id: string; title: string; section: string; start: number }[]; cues: { start: number; end: number; text: string }[]; notes: string[]; problems: string[]; /** JPEG from the first step */ poster?: Uint8Array }

const LEAD = 700, TAIL = 1500, QUALITY = 94;
export async function exportVideo(rt: Runtime, o: VideoOptions): Promise<VideoResult> {
  await rt.prepareVoice(o.packId, o.scriptId);                 // everything on disk first: no waiting for a service while filming
  return rt.exclusive('导出视频', () => rt.tasks.run('export', '导出视频', async (t) => {
    const pack = await rt.ready(o.packId), dir = join(dataDir(), 'tmp', `export-${Date.now()}`), width = (o.height * 16) / 9;
    await mkdir(dir, { recursive: true });
    const fd = openSync(join(dir, 'frames.bin'), 'w+');
    try {
      const frames: { t: number; at: number; size: number }[] = [], clips: { at: number; clip: Clip }[] = [], marks: { at: number; id: string }[] = [], problems: string[] = [], turns: Turn[] = [];
      let bytes = 0, offset = Infinity;                       // local clock minus capture clock; delays only ever make it larger
      let before: Buffer | null = null;                       // a page that draws itself anew without any change costs no disk space
      const now = () => performance.now();
      const audio: AudioOut = { play: (clip, onTime) => { clips.push({ at: now(), clip }); return clockPlayback(clip.ms, onTime); } };
      const player = new DemoPlayer({ browser: noteTurns(rt.bridge, turns, now), speech: rt.speech, audio, answerer: null, llm: rt.llm('vision'), image: packImage, settings: () => ({ ...rt.settings.player, rate: 1, subtitles: o.subtitles, pauseOnUserInput: false, answerCard: false }) });
      const sections = new Map(pack.scripts.find((s) => s.id === o.scriptId)!.sections.flatMap((s) => s.steps.map((x) => [x.id, { title: x.title, section: s.title }] as const)));
      player.onEvent((e) => {
        if (e.type === 'step') { marks.push({ at: now(), id: e.id }); t.progress(marks.length - 1, sections.size * 2, `拍摄：${e.title}`); }
        if (e.type === 'notice' && e.level !== 'info') problems.push(e.text);
      });
      const stop = () => void player.stop(); t.signal.addEventListener('abort', stop, { once: true });
      try {
        await rt.bridge.startCapture((f) => { offset = Math.min(offset, now() - f.t); if (before?.equals(f.data)) return; before = Buffer.from(f.data); writeSync(fd, f.data, 0, f.data.length, bytes); frames.push({ t: f.t, at: bytes, size: f.data.length }); bytes += f.data.length; }, { width, height: o.height, quality: QUALITY });
        await player.start(pack, o.scriptId, { mode: 'silent', baseUrl: rt.packs.baseUrl(o.packId), opened: true });
        await player.finished();
        await new Promise((r) => setTimeout(r, TAIL));
      } finally { await rt.bridge.stopCapture().catch(() => {}); t.signal.removeEventListener('abort', stop); player.dispose(); }
      if (t.signal.aborted) throw new Error('已取消');
      if (!frames.length) throw new Error('没有拍到画面，请确认演示窗口没有最小化');
      if (!clips.length) throw new Error('这个脚本没有讲解词，导出没有意义');

      // one clock for everything, starting just before the first words
      const zero = clips[0]!.at - LEAD, last = clips[clips.length - 1]!, ms = Math.round(last.at + last.clip.ms + TAIL - zero), rel = (x: number) => Math.max(0, Math.round(x - zero));
      const shown = withoutTurns(frames.map((f) => ({ ...f, t: f.t + offset - zero })), turns.map((x) => ({ from: x.from - zero, to: x.to - zero }))), first = Math.max(0, shown.findLastIndex((f) => f.t <= 0)), used = shown.slice(first).filter((f) => f.t < ms);
      const job: EncoderJob = { width, height: o.height, fps: 25, ms, frames: used.map((f) => Math.max(0, f.t)), clips: clips.map((c) => ({ at: rel(c.at), ms: c.clip.ms })), title: pack.scripts.find((s) => s.id === o.scriptId)!.title };
      const read = (i: number) => { const f = used[i]!, b = new Uint8Array(f.size); readSync(fd, b, 0, f.size, f.at); return b; };
      const part = o.out + '.part', still = used.findLastIndex((f) => f.t <= rel(marks[1]?.at ?? zero + 6000) - 600);
      const notes = await encode(job, { frame: read, clip: (i) => clips[i]!.clip.audio, out: part, signal: t.signal, progress: (x) => t.progress(sections.size + x * sections.size, sections.size * 2, '合成视频') });
      await rm(o.out, { force: true }); await rename(part, o.out);
      const cues = clips.flatMap((c) => c.clip.cues.map((q) => ({ start: rel(c.at + q.start), end: rel(c.at + q.end), text: q.text })));
      if (o.srt) await writeFile(o.out.replace(/\.mp4$/i, '') + '.srt', '\ufeff' + srt(cues));
      return { out: o.out, ms, width, height: o.height, notes, problems: [...new Set(problems)], poster: read(Math.max(0, still)), cues, chapters: marks.map((m) => ({ id: m.id, ...sections.get(m.id)!, start: rel(m.at) })) };
    } finally { closeSync(fd); await rm(dir, { recursive: true, force: true }).catch(() => {}); }
  }));
}

const stamp = (ms: number, dot = ',') => { const p = (n: number, w = 2) => String(Math.floor(n)).padStart(w, '0'); return `${p(ms / 3600000)}:${p((ms / 60000) % 60)}:${p((ms / 1000) % 60)}${dot}${p(ms % 1000, 3)}`; };
export const srt = (cues: { start: number; end: number; text: string }[]) => cues.map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.text}\n`).join('\n');
export const vtt = (cues: { start: number; end: number; text: string }[]) => 'WEBVTT\n\n' + cues.map((c) => `${stamp(c.start, '.')} --> ${stamp(c.end, '.')}\n${c.text}\n`).join('\n');

/** Runs the encoder page in a hidden window of its own, so a long export neither blocks nor crashes the client. */
function encode(job: EncoderJob, src: { frame: (i: number) => Uint8Array; clip: (i: number) => Uint8Array; out: string; signal: AbortSignal; progress: (x: number) => void }): Promise<string[]> {
  const w = new BrowserWindow({ show: false, webPreferences: { preload: preload('encoder'), sandbox: true, contextIsolation: true, backgroundThrottling: false } }), id = w.webContents.id;
  const fd = openSync(src.out, 'w'), mine = (e: IpcMainInvokeEvent | IpcMainEvent) => { if (e.sender.id !== id) throw new Error('不是导出窗口'); };
  return new Promise<string[]>((resolve, reject) => {
    ipcMain.handle('enc:job', (e) => { mine(e); return job; });
    ipcMain.handle('enc:frame', (e, i: number) => { mine(e); return src.frame(i); });
    ipcMain.handle('enc:clip', (e, i: number) => { mine(e); return src.clip(i); });
    ipcMain.handle('enc:write', (e, d: Uint8Array, at: number) => { mine(e); writeSync(fd, d, 0, d.length, at); });
    const progress = (e: IpcMainEvent, x: number) => { mine(e); src.progress(x); };
    const finish = (e: IpcMainEvent, r: { ok: boolean; error?: string; notes: string[] }) => { mine(e); if (r.ok) resolve(r.notes); else reject(new Error(`合成视频失败：${r.error}`)); };
    ipcMain.on('enc:progress', progress); ipcMain.on('enc:finish', finish);
    w.webContents.on('render-process-gone', (_e, d) => reject(new Error(`合成视频的窗口退出了（${d.reason}）`)));
    src.signal.addEventListener('abort', () => reject(new Error('已取消')), { once: true });
    load(w, 'encoder').catch(reject);
  }).finally(() => {
    for (const c of ['enc:job', 'enc:frame', 'enc:clip', 'enc:write']) ipcMain.removeHandler(c);
    ipcMain.removeAllListeners('enc:progress'); ipcMain.removeAllListeners('enc:finish');
    closeSync(fd); if (!w.isDestroyed()) w.destroy();
  });
}
