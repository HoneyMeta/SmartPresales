// Hidden page that turns the filmed frames and the voice clips into an MP4 with the browser's own encoders.
import { AudioBufferSource, canEncodeAudio, canEncodeVideo, CanvasSource, Mp4OutputFormat, Output, StreamTarget } from 'mediabunny';
import type { EncoderApi } from '../shared/encoder.ts';

const enc = (window as unknown as { encoder: EncoderApi }).encoder, notes: string[] = [];
const RATE = 48000, BLOCK = 10;                               // sound is mixed ten seconds at a time

async function run() {
  const job = await enc.job(), seconds = job.ms / 1000, total = Math.ceil(seconds * job.fps), vbr = job.height >= 1080 ? 4_500_000 : 2_500_000;
  const video = (await canEncodeVideo('avc', { width: job.width, height: job.height, bitrate: vbr })) ? 'avc' : (await canEncodeVideo('vp9', { width: job.width, height: job.height, bitrate: vbr })) ? 'vp9' : null;
  if (!video) throw new Error('这台电脑没有可用的视频编码器');
  if (video !== 'avc') notes.push('这台电脑不能编码 H.264，视频用了 VP9，微信和旧播放器可能打不开');
  const audio = (await canEncodeAudio('aac', { numberOfChannels: 1, sampleRate: RATE, bitrate: 128000 })) ? 'aac' : 'opus';
  if (audio !== 'aac') notes.push('这台电脑不能编码 AAC，声音用了 Opus，微信和旧播放器可能没有声音');

  const out = new Output({
    // the index goes to the front, so the video starts playing before it has been downloaded completely
    format: new Mp4OutputFormat({ fastStart: 'reserve' }),
    target: new StreamTarget(new WritableStream({ write: (c) => enc.write(c.data, c.position) }), { chunked: true, chunkSize: 4 * 2 ** 20 }),
  });
  const canvas = new OffscreenCanvas(job.width, job.height), g = canvas.getContext('2d', { alpha: false })!;
  const vs = new CanvasSource(canvas, { codec: video, bitrate: vbr, keyFrameInterval: 3 }), as = new AudioBufferSource({ codec: audio, bitrate: 128000 });
  out.addVideoTrack(vs, { frameRate: job.fps, maximumPacketCount: total + 10 });
  out.addAudioTrack(as, { maximumPacketCount: Math.ceil((seconds * RATE) / (audio === 'aac' ? 1024 : 960)) + 200 });
  out.setMetadataTags({ title: job.title });
  await out.start();

  // clips are decoded when the block they start in is mixed, and dropped once they have ended
  const ctx = new OfflineAudioContext(1, 1, RATE), live = new Map<number, Float32Array>(); let next = 0;
  const sound = async (from: number, to: number) => {
    const b = new AudioBuffer({ length: Math.round((to - from) * RATE), sampleRate: RATE, numberOfChannels: 1 }), d = b.getChannelData(0), start = Math.round(from * RATE);
    while (next < job.clips.length && job.clips[next]!.at / 1000 < to) { const i = next++, raw = await enc.clip(i); live.set(i, (await ctx.decodeAudioData(raw.slice().buffer as ArrayBuffer)).getChannelData(0)); }
    for (const [i, s] of live) {
      const at = Math.round((job.clips[i]!.at / 1000) * RATE) - start;
      for (let k = Math.max(0, -at), n = Math.min(s.length, d.length - at); k < n; k++) d[at + k] = Math.max(-1, Math.min(1, d[at + k]! + s[k]!));
      if (at + s.length <= d.length) live.delete(i);
    }
    await as.add(b);
  };

  let shown = -1, mixed = 0;
  for (let n = 0; n < total; n++) {
    const t = n / job.fps;
    // picture and sound have to be written side by side, or the file grows in memory
    while (mixed < seconds && mixed <= t) { const to = Math.min(seconds, mixed + BLOCK); await sound(mixed, to); mixed = to; }
    let k = shown; while (k + 1 < job.frames.length && job.frames[k + 1]! <= t * 1000 + 1) k++;
    if (k < 0) k = 0;
    if (k !== shown) {
      const img = await createImageBitmap(new Blob([(await enc.frame(k)) as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' })).catch(() => null);
      if (img) { const s = Math.min(job.width / img.width, job.height / img.height), w = img.width * s, h = img.height * s; if (w < job.width - 1 || h < job.height - 1) { g.fillStyle = '#f1f6f8'; g.fillRect(0, 0, job.width, job.height); } g.imageSmoothingQuality = 'high'; g.drawImage(img, (job.width - w) / 2, (job.height - h) / 2, w, h); img.close(); }
      shown = k;
    }
    await vs.add(t, 1 / job.fps);
    if (n % 50 === 0) enc.progress(n / total);
  }
  await out.finalize();
}
run().then(() => enc.finish({ ok: true, notes }), (e) => enc.finish({ ok: false, error: (e as Error)?.message ?? String(e), notes }));
