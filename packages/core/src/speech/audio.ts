// WAV and MP3 helpers. No decoder: WAV is cut and joined as samples, MP3 only has its length read from the frame headers.
export interface Pcm { rate: number; /** mono */ samples: Int16Array }

export function readWav(b: Uint8Array): Pcm {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const tag = (o: number) => String.fromCharCode(b[o]!, b[o + 1]!, b[o + 2]!, b[o + 3]!);
  if (b.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('不是 WAV 音频');
  let rate = 0, ch = 1, bits = 16, fmt = 1, o = 12;
  while (o + 8 <= b.length) {
    const id = tag(o); let size = v.getUint32(o + 4, true);
    if (id === 'fmt ') { fmt = v.getUint16(o + 8, true); ch = v.getUint16(o + 10, true); rate = v.getUint32(o + 12, true); bits = v.getUint16(o + 22, true); }
    if (id === 'data') {
      size = Math.min(size, b.length - o - 8);                 // streamed WAVs carry 0xFFFFFFFF here
      const w = bits / 8, n = Math.floor(size / (w * ch)), out = new Int16Array(n);
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let c = 0; c < ch; c++) {
          const p = o + 8 + (i * ch + c) * w;
          s += bits === 16 ? v.getInt16(p, true) : bits === 32 ? (fmt === 3 ? v.getFloat32(p, true) * 32767 : v.getInt32(p, true) / 65536) : bits === 8 ? (b[p]! - 128) * 256 : v.getInt16(p + 1, true);
        }
        out[i] = Math.max(-32768, Math.min(32767, Math.round(s / ch)));
      }
      return { rate, samples: out };
    }
    o += 8 + size + (size & 1);
  }
  throw new Error('WAV 音频没有数据');
}

export function writeWav({ rate, samples }: Pcm): Uint8Array {
  const out = new Uint8Array(44 + samples.length * 2), v = new DataView(out.buffer);
  const put = (o: number, s: string) => { for (let i = 0; i < 4; i++) out[o + i] = s.charCodeAt(i); };
  put(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); put(8, 'WAVE'); put(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  put(36, 'data'); v.setUint32(40, samples.length * 2, true);
  out.set(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength), 44);
  return out;
}
export const floatToPcm = (f: Float32Array, rate: number): Pcm => ({ rate, samples: Int16Array.from(f, (x) => Math.max(-32768, Math.min(32767, Math.round(x * 32767)))) });
export const pcmMs = (p: Pcm) => Math.round((p.samples.length / p.rate) * 1000);

export function resample(p: Pcm, rate: number): Pcm {
  if (p.rate === rate) return p;
  const n = Math.round((p.samples.length * rate) / p.rate), out = new Int16Array(n), k = p.rate / rate;
  for (let i = 0; i < n; i++) {
    const x = i * k, a = Math.floor(x), t = x - a, s = p.samples[a] ?? 0;
    out[i] = Math.round(s * (1 - t) + (p.samples[a + 1] ?? s) * t);
  }
  return { rate, samples: out };
}

export function trimSilence(p: Pcm, keepMs = 40, level = 250): Pcm {
  const s = p.samples, keep = Math.round((keepMs / 1000) * p.rate);
  let a = 0, b = s.length;
  while (a < b && Math.abs(s[a]!) < level) a++;
  while (b > a && Math.abs(s[b - 1]!) < level) b--;
  return a >= b ? p : { rate: p.rate, samples: s.subarray(Math.max(0, a - keep), Math.min(s.length, b + keep)) };
}

/** Joins lines with a pause after each and returns where each line starts. Silence around every line is trimmed first. */
export function joinPcm(parts: Pcm[], pausesMs: number[]): { pcm: Pcm; starts: number[] } {
  const rate = parts[0]?.rate ?? 16000, starts: number[] = [], bufs: Int16Array[] = []; let n = 0;
  parts.forEach((raw, i) => {
    const p = trimSilence(resample(raw, rate)), gap = new Int16Array(Math.round(((pausesMs[i] ?? 0) / 1000) * rate));
    starts.push(Math.round((n / rate) * 1000));
    bufs.push(p.samples, gap); n += p.samples.length + gap.length;
  });
  const out = new Int16Array(n); let o = 0;
  for (const b of bufs) { out.set(b, o); o += b.length; }
  return { pcm: { rate, samples: out }, starts };
}

/** Moves estimated line starts to a pause close by, so subtitles change where the voice breathes. */
export function snapToPauses(p: Pcm, starts: number[], within = 700): number[] {
  const win = Math.round(p.rate / 100), n = Math.floor(p.samples.length / win), rms: number[] = [];
  let peak = 1;
  for (let i = 0; i < n; i++) {
    let e = 0;
    for (let j = 0; j < win; j++) { const x = p.samples[i * win + j]!; e += x * x; }
    const r = Math.sqrt(e / win); rms.push(r); if (r > peak) peak = r;
  }
  const quiet = rms.map((r) => r < peak * 0.03), gaps: { mid: number; len: number }[] = [];
  for (let i = 0; i < n;) {
    if (!quiet[i]) { i++; continue; }
    let j = i; while (j < n && quiet[j]) j++;
    if (j - i >= 8) gaps.push({ mid: ((i + j) / 2) * 10, len: (j - i) * 10 });
    i = j;
  }
  let last = 0;
  const score = (g: { mid: number; len: number }, t: number) => g.len - Math.abs(g.mid - t) / 4;   // long pauses beat near ones
  return starts.map((t, i) => {
    if (i === 0) return 0;
    const best = gaps.filter((g) => Math.abs(g.mid - t) <= within && g.mid > last).sort((a, b) => score(b, t) - score(a, t))[0];
    last = Math.round(best ? best.mid : Math.max(t, last));
    return last;
  });
}

const BR1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], BR2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SR: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
/** Length of an MP3 in ms, by walking its frames (constant and variable bit rate). 0 when it is not an MP3. */
export function mp3Ms(b: Uint8Array): number {
  let o = 0, ms = 0;
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) o = 10 + (((b[6]! & 127) << 21) | ((b[7]! & 127) << 14) | ((b[8]! & 127) << 7) | (b[9]! & 127));
  while (o + 4 <= b.length) {
    if (b[o] !== 0xff || (b[o + 1]! & 0xe0) !== 0xe0) { o++; continue; }
    const ver = (b[o + 1]! >> 3) & 3, layer = (b[o + 1]! >> 1) & 3, bi = b[o + 2]! >> 4, si = (b[o + 2]! >> 2) & 3, pad = (b[o + 2]! >> 1) & 1;
    if (ver === 1 || layer !== 1 || bi === 0 || bi === 15 || si === 3) { o++; continue; }
    const rate = SR[ver]![si]!, br = (ver === 3 ? BR1 : BR2)[bi]! * 1000, n = ver === 3 ? 1152 : 576;
    ms += (n / rate) * 1000; o += Math.floor(((n / 8) * br) / rate) + pad;
  }
  return Math.round(ms);
}
export const audioMs = (b: Uint8Array, mime: string) => (mime === 'audio/wav' ? pcmMs(readWav(b)) : mp3Ms(b));
