// Sound in and out: plays the clips the demo engine sends, and records questions from the microphone.
import { writeWav } from '@smartpresales/core/speech/audio';
import { ElMessage } from 'element-plus';
import { reactive } from 'vue';
import { api, bridge, on } from './api.ts';
import { app } from './state.ts';

// ───────────── out ─────────────
interface Live { el: HTMLAudioElement; url: string; timer: number }
const playing = new Map<number, Live>();
const sink = async (el: HTMLAudioElement) => { const id = app.settings?.voice.output; if (id) await el.setSinkId(id).catch(() => { /* device unplugged: the default one is better than silence */ }); };
function drop(id: number) { const x = playing.get(id); if (!x) return; playing.delete(id); clearInterval(x.timer); x.el.onerror = x.el.onended = null; x.el.pause(); x.el.src = ''; URL.revokeObjectURL(x.url); }
export function serveAudio() {
  bridge.onAudio((m) => {
    const x = playing.get(m.id);
    if (m.op === 'play') {
      const url = URL.createObjectURL(new Blob([m.data as Uint8Array<ArrayBuffer>], { type: m.mime })), el = new Audio(url), id = m.id;
      const l: Live = { el, url, timer: window.setInterval(() => { if (!el.paused) bridge.audio({ id, ms: el.currentTime * 1000 }); }, 50) };
      el.playbackRate = m.rate ?? 1; playing.set(id, l);          // the pitch stays
      el.onended = () => { drop(id); bridge.audio({ id, ended: true }); };
      el.onerror = () => { drop(id); bridge.audio({ id, error: el.error?.message || '无法播放' }); };
      void sink(el).then(() => { if (playing.has(id)) return el.play(); }).catch((e) => { if (playing.has(id)) { drop(id); bridge.audio({ id, error: (e as Error).message }); } });
    } else if (!x) return;
    else if (m.op === 'pause') x.el.pause();
    else if (m.op === 'rate') x.el.playbackRate = m.rate ?? 1;
    else if (m.op === 'resume') { if (m.ms !== undefined) x.el.currentTime = m.ms / 1000; void x.el.play().catch(() => {}); }
    else drop(m.id);
  });
}
let one: HTMLAudioElement | null = null;
/** Plays a sample, replacing the one before. */
export async function playSample(audio: Uint8Array, mime: string) {
  one?.pause(); const url = URL.createObjectURL(new Blob([audio as Uint8Array<ArrayBuffer>], { type: mime })), el = (one = new Audio(url)); el.playbackRate = app.settings.player.rate;
  el.onended = el.onpause = () => URL.revokeObjectURL(url); await sink(el); await el.play();
}

// ───────────── in ─────────────
export const mic = reactive({ phase: 'off' as 'off' | 'recording' | 'recognizing', level: 0 });
let session: { stop: (send: boolean) => void } | null = null;
const show = (phase: typeof mic.phase, level = 0) => { mic.phase = phase; mic.level = level; bridge.listening({ phase, level }); };

/** Listens until the speaker has finished (1.6 s of quiet), the button is pressed again, or 40 s have passed. */
async function record(signal?: AbortSignal): Promise<Uint8Array | null> {
  const id = app.settings.microphone;
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...(id ? { deviceId: { ideal: id } } : {}), echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  if (signal?.aborted) { stream.getTracks().forEach(t => t.stop()); return null; }
  const rec = new MediaRecorder(stream), chunks: Blob[] = [], ctx = new AudioContext(), an = ctx.createAnalyser(); an.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(an);
  const buf = new Float32Array(an.fftSize), started = performance.now(); let floor = 0.01, heard = 0, quiet = 0;
  show('recording');
  const send = await new Promise<boolean>((resolve) => {
    const end = (s: boolean) => { clearInterval(timer); session = null; rec.onstop = () => resolve(s); if (rec.state !== 'inactive') rec.stop(); else resolve(s); };
    session = { stop: end };
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.start(200);
    const timer = window.setInterval(() => {
      an.getFloatTimeDomainData(buf); let sum = 0; for (const v of buf) sum += v * v;
      const rms = Math.sqrt(sum / buf.length), t = performance.now() - started;
      if (t < 300) floor = Math.max(0.004, Math.min(0.03, rms * 1.6));       // the room before anyone speaks
      const loud = rms > Math.max(0.012, floor * 2);
      if (loud) { heard += 60; quiet = 0; } else quiet += 60;
      show('recording', Math.min(1, rms * 9));
      if (heard > 240 && quiet > 1600) end(true); else if (t > 40000) end(true); else if (heard <= 240 && t > 9000) end(false);
    }, 60);
  });
  stream.getTracks().forEach((x) => x.stop()); await ctx.close();
  if (!send || !chunks.length) return null;
  const off = new OfflineAudioContext(1, 1, 16000), a = await off.decodeAudioData(await new Blob(chunks, { type: rec.mimeType }).arrayBuffer());   // resampled to 16 kHz
  return writeWav({ rate: 16000, samples: Int16Array.from(a.getChannelData(0), (x) => Math.max(-32768, Math.min(32767, Math.round(x * 32767)))) });
}
/** Presses the microphone button: starts listening, or ends it and sends what was said. */
export async function listen(use: (wav: Uint8Array) => Promise<unknown> = (w) => api.askAudio(w), signal?: AbortSignal) {
  if (session) { session.stop(true); return; }
  if (mic.phase !== 'off') return;
  try {
    const wav = await record(signal);
    if (signal?.aborted) return;
    if (!wav) { show('off'); ElMessage.info({ message: '没有听到说话', grouping: true }); return; }
    show('recognizing'); await use(wav);
  } catch (e) { if (signal?.aborted) return; const m = (e as Error).message; ElMessage.error(/Permission|NotAllowed/i.test(m) ? '没有麦克风权限，请在 Windows 隐私设置里允许桌面应用使用麦克风' : /NotFound|not found/i.test(m) ? '没有找到麦克风' : m); }
  finally { show('off'); }
}
export const cancelListen = () => session?.stop(false);
export function serveMic() {
  let current: { id?: number; ac: AbortController } | undefined;
  on('listen', (e) => {
    if (e.cancel) {
      if (current && current.id === e.id) { current.ac.abort(); cancelListen(); }
    } else if (!e.on) session?.stop(true);
    else if (mic.phase === 'off' && !current) {
      const ac = new AbortController();
      current = { id:e.id, ac };
      void listen(w => api.askAudio(w, e.id), ac.signal).finally(() => {
        current = undefined;
        if (e.id !== undefined && !ac.signal.aborted) void api.finishListening(e.id).catch(() => {});
      });
    } else if (e.id !== undefined) void api.finishListening(e.id).catch(() => {});
  });
}
export const devices = async (kind: 'audiooutput' | 'audioinput') => {
  // names are hidden until the microphone has been used once
  let d = await navigator.mediaDevices.enumerateDevices(); if (!d.some((x) => x.kind === kind && x.label)) { await navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => s.getTracks().forEach((t) => t.stop()), () => {}); d = await navigator.mediaDevices.enumerateDevices(); }
  return d.filter((x) => x.kind === kind && x.deviceId && !['default', 'communications'].includes(x.deviceId)).map((x) => ({ id: x.deviceId, name: x.label || '未命名设备' }));
};
