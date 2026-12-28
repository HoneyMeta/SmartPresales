// Local voices and speech recognition (sherpa-onnx), in their own process. See util/worker.ts for why.
import { createRequire } from 'node:module';
import { existsSync, readdirSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { serve } from '../util/worker.ts';

const load = createRequire(import.meta.url);   // not "require": the bundler declares that name itself
let lib: any;
const sherpa = () => (lib ??= load('sherpa-onnx-node'));
const threads = Number(process.env.SP_SPEECH_THREADS) || Math.max(2, Math.min(8, Math.floor(cpus().length / 2)));

/** First file in the folder that matches, so int8 and full models are both accepted. */
const pick = (dir: string, re: RegExp) => { const f = readdirSync(dir).filter((x) => re.test(x)).sort((a, b) => Number(/int8/.test(b)) - Number(/int8/.test(a)))[0]; return f ? join(dir, f) : ''; };
const opt = (dir: string, name: string) => (existsSync(join(dir, name)) ? join(dir, name) : '');
const rules = (dir: string) => readdirSync(dir).filter((x) => /\.fst$/.test(x)).map((x) => join(dir, x)).join(',');

const tts = new Map<string, any>(), asr = new Map<string, any>();
function voice(dir: string) {
  let t = tts.get(dir);
  if (t) return t;
  if (!existsSync(dir)) throw new Error('离线语音模型还没有下载');
  const model = pick(dir, /^(?!vocos|hifigan).*\.onnx$/), tokens = opt(dir, 'tokens.txt');
  if (!model || !tokens) throw new Error('离线语音模型文件不完整，请重新下载');
  const voices = opt(dir, 'voices.bin'), lexicon = readdirSync(dir).filter((x) => /^lexicon.*\.txt$/.test(x)).map((x) => join(dir, x)).join(',');
  const common = { model, tokens, lexicon, dataDir: opt(dir, 'espeak-ng-data'), dictDir: opt(dir, 'dict'), lengthScale: 1 };
  const kind = voices ? { kokoro: { ...common, voices } } : { vits: common };
  t = new (sherpa().OfflineTts)({ model: { ...kind, debug: false, numThreads: threads, provider: 'cpu' }, maxNumSentences: 1, ruleFsts: rules(dir) });
  tts.set(dir, t);
  return t;
}
function recognizer(dir: string) {
  let r = asr.get(dir);
  if (r) return r;
  const model = existsSync(dir) ? pick(dir, /^model.*\.onnx$/) : '', tokens = opt(dir, 'tokens.txt');
  if (!model || !tokens) throw new Error('离线识别模型还没有下载');
  r = new (sherpa().OfflineRecognizer)({ featConfig: { sampleRate: 16000, featureDim: 80 }, modelConfig: { senseVoice: { model, useInverseTextNormalization: 1, language: 'zh' }, tokens, numThreads: threads, provider: 'cpu', debug: 0 } });
  asr.set(dir, r);
  return r;
}

serve({
  tts({ dir, text, sid, speed }: { dir: string; text: string; sid: number; speed: number }) {
    const a = voice(dir).generate({ text, sid, speed, enableExternalBuffer: false });
    return { samples: a.samples as Float32Array, rate: a.sampleRate as number };
  },
  ttsInfo({ dir }: { dir: string }) { const t = voice(dir); return { speakers: t.numSpeakers as number, rate: t.sampleRate as number }; },
  asr({ dir, samples, rate }: { dir: string; samples: Float32Array; rate: number }) {
    const r = recognizer(dir), s = r.createStream();
    s.acceptWaveform({ sampleRate: rate, samples });
    r.decode(s);
    return { text: String(r.getResult(s).text ?? '').trim() };
  },
});
