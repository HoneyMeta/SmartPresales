// Offline voices: downloads through the real downloader, speaks a few lines, and listens back with SenseVoice.
//   node tests/voice/bench.ts melo-zh-en 0   |   node tests/voice/bench.ts kokoro-zh-en 3,20,60   |   node tests/voice/bench.ts system
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { downloadModel, installed, modelOf } from '../../packages/core/src/models/catalog.ts';
import { audioMs } from '../../packages/core/src/speech/audio.ts';
import { localAsr, localTts, SystemVoices } from '../../packages/core/src/speech/local.ts';
import { SpeechService } from '../../packages/core/src/speech/service.ts';
import { WorkerClient } from '../../packages/core/src/util/worker.ts';

const root = process.env.SMARTPRESALES_MODELS!, [id = 'melo-zh-en', sids = '0'] = process.argv.slice(2);
const LINES = ['各位好，今天给大家讲智能制造系统。', '它管的是工厂每天的运营：计划、生产、质量、仓库、设备，再到供应链和财务。', '点开一张工单，详情里的按钮就是定义里的动作。', '这批零件的不良率是百分之一点五，比上个月降了三成。', 'AI 助手可以直接回答您的问题，也能帮您填单子。'];
/** Share of characters the recogniser got wrong. */
const cer = (a: string, b: string) => { const c = (s: string) => [...s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')], x = c(a), y = c(b), d = Array.from({ length: y.length + 1 }, (_, i) => i); for (let i = 1; i <= x.length; i++) { let p = d[0]!; d[0] = i; for (let j = 1; j <= y.length; j++) { const t = d[j]!; d[j] = Math.min(d[j]! + 1, d[j - 1]! + 1, p + (x[i - 1] === y[j - 1] ? 0 : 1)); p = t; } } return d[y.length]! / x.length; };
const file = fileURLToPath(new URL('../../packages/core/src/workers/speech-worker.ts', import.meta.url));
const tw = new WorkerClient({ file, name: '语音' }), aw = new WorkerClient({ file, name: '识别' }), sys = new SystemVoices();
for (const mid of ['sense-voice', ...(id === 'system' ? [] : [id])]) {
  const m = modelOf(mid)!; let last = 0;
  if (!(await installed(root, m))) { const t = Date.now(); await downloadModel(root, m, { onProgress: (p) => { if (Date.now() - last > 15000) { last = Date.now(); console.log(`${mid} ${(p.done / p.total * 100).toFixed(0)}% ${(p.bytesPerSecond / 1e6).toFixed(1)} MB/s ${p.source}`); } } }); console.log(`${mid} 下载完成，${Math.round((Date.now() - t) / 1000)} 秒`); }
}
const asr = localAsr(aw, { dir: join(root, 'sense-voice'), model: 'sense-voice' });
const out = process.env.SP_OUT ?? 'tmp/voice'; mkdirSync(out, { recursive: true });
for (const sid of sids.split(',').map(Number)) {
  const e = id === 'system' ? sys.engine({ speed: 1.1 }) : localTts(tw, { dir: join(root, id), model: id, sid, speed: 1 });
  const s = new SpeechService({ cacheDir: join(out, `cache-${Date.now()}`), engines: () => [e] });
  await e.synth('预热。'); let made = 0, spent = 0, err = 0; const bad: string[] = [];
  for (const [i, l] of LINES.entries()) {
    const t = performance.now(), c = await s.clip({ text: l }); spent += performance.now() - t; made += audioMs(c.audio, c.mime);
    const heard = await asr.transcribe(c.audio), r = cer(l, heard); err += r; if (r > 0.1) bad.push(`${l} → ${heard}`);
    if (i < 2) writeFileSync(join(out, `${id}-${sid}-${i}.wav`), c.audio);
  }
  console.log(`${id} #${sid}：合成 1 秒声音用 ${(spent / made).toFixed(2)} 秒，字错率 ${(err / LINES.length * 100).toFixed(1)}%，语速 ${(LINES.join('').length / made * 1000).toFixed(1)} 字/秒${bad.length ? '\n   ' + bad.join('\n   ') : ''}`);
}
tw.close(); aw.close(); sys.close();
process.exit(0);
