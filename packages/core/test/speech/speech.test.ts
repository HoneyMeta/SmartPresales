import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { joinPcm, mp3Ms, readWav, resample, snapToPauses, writeWav, type Pcm } from '../../src/speech/audio.ts';
import { SpeechService } from '../../src/speech/service.ts';
import { alignCues, plain, splitCues, splitSentences, toSpoken, width } from '../../src/speech/text.ts';
import { dashscopeTts, fishTts, fishVoices, minimaxTts, minimaxVoices, openaiTts, volcTts } from '../../src/speech/tts-api.ts';
import type { TtsEngine } from '../../src/speech/types.ts';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sp-')); }); afterEach(() => rmSync(dir, { recursive: true, force: true }));
const tone = (ms: number, rate = 16000): Pcm => ({ rate, samples: Int16Array.from({ length: (ms * rate) / 1000 }, (_, i) => Math.round(8000 * Math.sin(i / 5))) });
const quiet = (ms: number, rate = 16000): Pcm => ({ rate, samples: new Int16Array((ms * rate) / 1000) });
/** MPEG-1 layer III, 128 kbit/s, 44.1 kHz: 417-byte frames of 26.12 ms */
const mp3 = (frames: number) => { const f = new Uint8Array(417); f.set([0xff, 0xfb, 0x90, 0x00]); const o = new Uint8Array(417 * frames); for (let i = 0; i < frames; i++) o.set(f, i * 417); return o; };

describe('切字幕', () => {
  it('按句切，引号跟着句子，数字里的点不算句号', () => {
    expect(splitSentences('他说：“好了。”然后走了。版本是 v2.0.4，占 3.5%！真的吗？！')).toEqual(['他说：“好了。”', '然后走了。', '版本是 v2.0.4，占 3.5%！', '真的吗？！']);
  });
  it('长句在逗号处断开，每行不超长，内容不丢', () => {
    const s = '它管的是工厂每天的运营：计划、生产、质量、仓库、设备，再到供应链和财务，同一个系统里还带着 AI 助手，点开就能用。';
    const c = splitCues(s);
    expect(c.join('')).toBe(s); expect(c.length).toBeGreaterThan(1); for (const l of c) expect(width(l)).toBeLessThanOrEqual(41);
  });
  it('没有逗号的长句也能断，不切开英文单词', () => {
    const c = splitCues('一二三四五六七八九十'.repeat(3) + 'SmartManufacturing' + '一二三四五六七八九十'.repeat(3));
    expect(c.length).toBeGreaterThan(1); expect(c.some((l) => l.includes('SmartManufacturing'))).toBe(true);
  });
});

describe('读音', () => {
  it('英文缩写整词替换，不碰别的单词；拼音只给支持的语音', () => {
    const d = [{ from: 'MES', to: 'M E S' }, { from: '重工', to: '(chong2)工' }, { from: 'BOM', to: '物料清单' }];
    expect(toSpoken('MES 和 MESSAGE、BOM，重工', d)).toBe('M E S 和 MESSAGE、物料清单，重工');
    expect(toSpoken('重工', d, true)).toBe('(chong2)工');
    expect(toSpoken('草稿 → 已下达，3~5 天 “好”')).toBe('草稿，已下达，3到5 天 好');
  });
  it('去掉模型回答里的格式', () => { expect(plain('**可以**。\n- 见[手册](http://x)\n1. `a`')).toBe('可以。\n见手册\na'); });
});

describe('字幕时间', () => {
  it('按服务商给的逐字时间对齐', () => {
    const text = '你好。再见。', seg = [...text].map((c, i) => ({ text: c, start: i * 100 + (i > 2 ? 500 : 0), end: i * 100 + 100 + (i > 2 ? 500 : 0), from: i, to: i + 1 }));
    expect(alignCues(['你好。', '再见。'], ['你好。', '再见。'], 1200, seg)).toEqual([{ text: '你好。', start: 0, end: 800 }, { text: '再见。', start: 800, end: 1200 }]);
  });
  it('服务商改写过文字也不会错位太多', () => {
    const c = alignCues(['共100个。', '完了。'], ['共100个。', '完了。'], 2000, [{ text: '共一百个', start: 0, end: 1000 }, { text: '。', start: 1000, end: 1100 }, { text: '完了。', start: 1300, end: 2000 }]);
    expect(c[1]!.start).toBe(1300);
  });
  it('没有时间信息时按长度分，再挪到停顿处', () => {
    const c = alignCues(['一二三四五。', '一二三四五。'], ['一二三四五。', '一二三四五。'], 3000); expect(c[1]!.start).toBeCloseTo(1500, -1);
    const p = joinPcm([tone(1000), tone(1500)], [400, 0]).pcm;
    const s = snapToPauses(p, [0, 1500])[1]!; expect(s).toBeGreaterThan(1000); expect(s).toBeLessThan(1450);
  });
});

describe('音频', () => {
  it('WAV 读写、重采样、拼接', () => {
    const w = readWav(writeWav(tone(500))); expect(w.rate).toBe(16000); expect(w.samples.length).toBe(8000);
    expect(resample(w, 8000).samples.length).toBe(4000);
    const long = { rate: 16000, samples: new Int16Array([...quiet(300).samples, ...tone(500).samples, ...quiet(300).samples]) };
    const j = joinPcm([long, tone(500)], [200, 0]); expect(j.starts[1]).toBeGreaterThan(700); expect(j.starts[1]).toBeLessThan(800);
  });
  it('MP3 时长', () => { expect(mp3Ms(mp3(100))).toBe(2612); expect(mp3Ms(new Uint8Array(100))).toBe(0); });
});

const eng = (o: Partial<TtsEngine> = {}, calls: string[] = []): TtsEngine => ({ id: 'e/1', label: 'E', signature: 's1', mode: 'perCue', limits: { concurrency: 2, maxChars: 1000 }, synth: async (t) => { calls.push(t); return { audio: writeWav(tone(300)), mime: 'audio/wav' }; }, ...o });
describe('语音服务', () => {
  it('同样的文字只生成一次；换音色、改读音会重新生成', async () => {
    const calls: string[] = []; let e = eng({}, calls);
    const s = new SpeechService({ cacheDir: dir, engines: () => [e] });
    const [a, b] = await Promise.all([s.clip({ text: '你好。再见。' }), s.clip({ text: '你好。再见。' })]);
    expect(calls).toEqual(['你好。', '再见。']); expect(a.cues.map((c) => c.text)).toEqual(['你好。', '再见。']); expect(b.ms).toBe(a.ms); expect(a.cues[1]!.start).toBeGreaterThan(300);
    const c = await s.clip({ text: '你好。再见。' }); expect(c.cached).toBe(true); expect(c.audio.length).toBe(a.audio.length); expect(await s.has('你好。再见。')).toBe(true);
    e = eng({ signature: 's2' }, calls); await s.clip({ text: '你好。再见。' }); expect(calls).toHaveLength(4);
    await s.clip({ text: '你好。再见。', pronunciations: [{ from: '再见', to: '拜拜' }] }); expect(calls).toContain('拜拜。');
    expect(readdirSync(dir, { recursive: true }).some((f) => String(f).endsWith('.tmp'))).toBe(false);
  });
  it('首选语音失败就换下一个，并说明原因；提前生成时不换', async () => {
    const bad = eng({ id: 'bad', label: '坏', synth: async () => { throw new Error('余额不足'); } }), seen: string[] = [];
    const s = new SpeechService({ cacheDir: dir, engines: () => [bad, eng()], onFallback: (x) => seen.push(x.to.id) });
    expect((await s.clip({ text: '好。' })).fallback).toEqual({ from: '坏', reason: '余额不足' }); expect(seen).toEqual(['e/1']);
    await expect(s.clip({ text: '好。', strict: true })).rejects.toThrow('余额不足');
  });
  it('有人等着时，首选语音慢了就换备用的，一分钟内不再等它；提前生成时照样等', async () => {
    let now = 0, wait = 150, asked = 0; const slow = eng({ id: 'slow', label: '慢', synth: async () => { asked++; await new Promise((r) => setTimeout(r, wait)); return { audio: writeWav(tone(200)), mime: 'audio/wav' }; } }), s = new SpeechService({ cacheDir: dir, engines: () => [slow, eng()], now: () => now });
    const c = await s.clip({ text: '第一句。', patience: 40 }); expect(c.fallback).toEqual({ from: '慢', reason: '等了 0.04 秒还没有声音' });
    expect((await s.clip({ text: '第二句。', patience: 40 })).engine).toBe('e/1'); expect(asked).toBe(1);
    await vi.waitFor(async () => expect((await s.clip({ text: '第一句。', patience: 40 })).engine).toBe('slow'), { timeout: 4000, interval: 50 });       // came in the end, and was kept
    expect((await s.clip({ text: '第三句。' })).engine).toBe('slow'); now = 61000; wait = 1; expect((await s.clip({ text: '第四句。', patience: 4000 })).engine).toBe('slow');
  });
  it('遵守每分钟次数限制', async () => {
    let now = 0; const slept: number[] = [];
    const s = new SpeechService({ cacheDir: dir, engines: () => [eng({ limits: { concurrency: 1, rpm: 2, maxChars: 99 } })], now: () => now, sleep: async (ms) => { slept.push(ms); now += ms; } });
    for (const t of ['一', '二', '三']) await s.clip({ text: t });
    expect(slept.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(59000);
  });
  it('一个人取消不影响别人；估算没生成的字数', async () => {
    const s = new SpeechService({ cacheDir: dir, engines: () => [eng({ synth: async () => { await new Promise((r) => setTimeout(r, 40)); return { audio: writeWav(tone(100)), mime: 'audio/wav' }; } })] });
    const ac = new AbortController(), a = s.clip({ text: '好的。', signal: ac.signal }), b = s.clip({ text: '好的。' }); ac.abort();
    await expect(a).rejects.toThrow('已取消'); expect((await b).ms).toBeGreaterThan(50);
    expect(await s.estimate(['好的。', '没有ab', ''])).toEqual({ recorded: 0, total: 2, missing: 1, missingChars: 6 });
  });
});

// Vendors are played by a function: the requests are checked against their documentation, the replies are their documented examples.
const reply = (body: unknown, type = 'application/json') => new Response(typeof body === 'string' ? body : JSON.stringify(body), { headers: { 'content-type': type } });
type Req = { url: string; headers: Record<string, string>; body: any };
const vendor = (f: (r: Req) => Response) => { const reqs: Req[] = []; return { reqs, fetchFn: (async (u: any, i: any = {}) => { const r = { url: String(u), headers: Object.fromEntries(Object.entries(i.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)])), body: i.body ? JSON.parse(i.body) : null }; reqs.push(r); return f(r); }) as typeof fetch }; };
const hex = Buffer.from(mp3(50)).toString('hex'), b64 = (a: Uint8Array) => Buffer.from(a).toString('base64');

describe('MiniMax', () => {
  const cfg = { apiKey: 'key-one-1111', model: 'speech-2.8-hd', voice: 'v1', speed: 1.1 };
  it('请求参数、逐字时间和计费字符数', async () => {
    const v = vendor((r) => (r.url.includes('/t2a_v2')
      ? reply({ data: { audio: hex, status: 2, subtitle_file: 'https://cdn/x.json' }, extra_info: { usage_characters: 12 }, base_resp: { status_code: 0 } })
      : reply([{ text: '你好。', text_begin: 0, text_end: 3, time_begin: 0, time_end: 600, timestamped_words: [{ word: '你', word_begin: 0, word_end: 1, time_begin: 0, time_end: 300 }, { word: '好。', word_begin: 1, word_end: 3, time_begin: 300, time_end: 600 }] }, { text: '再见。', text_begin: 3, text_end: 6, time_begin: 800, time_end: 1300 }])));
    const r = await minimaxTts({ ...cfg, fetchFn: v.fetchFn }).synth('你好。再见。');
    expect(v.reqs[0]!.url).toBe('https://api.minimax.cn/v1/t2a_v2'); expect(v.reqs[0]!.headers.authorization).toBe('Bearer key-one-1111');
    expect(v.reqs[0]!.body).toMatchObject({ model: 'speech-2.8-hd', text: '你好。再见。', stream: false, voice_setting: { voice_id: 'v1', speed: 1.1 }, audio_setting: { format: 'mp3' }, subtitle_enable: true, subtitle_type: 'word' });
    expect(r.segments).toHaveLength(3); expect(r.segments![2]).toEqual({ text: '再见。', start: 800, end: 1300, from: 3, to: 6 }); expect(r.chars).toBe(12); expect(mp3Ms(r.audio)).toBe(1306);
    // the subtitle file is on another host: it must not be given the key
    expect(v.reqs[1]!.headers.authorization).toBeUndefined();
    const s = new SpeechService({ cacheDir: dir, engines: () => [minimaxTts({ ...cfg, fetchFn: v.fetchFn })] });
    expect((await s.clip({ text: '你好。再见。' })).cues).toEqual([{ text: '你好。', start: 0, end: 800 }, { text: '再见。', start: 800, end: 1306 }]);
  });
  it('错误码翻译成能看懂的话；余额不足换下一个 Key；字幕取不到不影响声音', async () => {
    const err = (c: number) => vendor(() => reply({ base_resp: { status_code: c, status_msg: 'bad key-one-1111' } })).fetchFn;
    await expect(minimaxTts({ ...cfg, fetchFn: err(1004) }).synth('好')).rejects.toMatchObject({ code: 'auth' });
    await expect(minimaxTts({ ...cfg, fetchFn: err(2054) }).synth('好')).rejects.toThrow('音色不存在（2054）');
    await expect(minimaxTts({ ...cfg, fetchFn: err(2013) }).synth('好')).rejects.not.toThrow('key-one-1111');
    const v = vendor((r) => (r.url.includes('t2a') ? (r.headers.authorization!.endsWith('1111') ? reply({ base_resp: { status_code: 1008, status_msg: 'x' } }) : reply({ data: { audio: hex, subtitle_file: 'https://cdn/x' }, base_resp: { status_code: 0 } })) : new Response('', { status: 404 })));
    const r = await minimaxTts({ ...cfg, apiKey: 'key-one-1111, key-two-2222', fetchFn: v.fetchFn }).synth('好'); expect(r.audio.length).toBeGreaterThan(100); expect(r.segments).toBeUndefined();
  });
  it('音色列表', async () => {
    const v = vendor(() => reply({ system_voice: [{ voice_id: 'a', voice_name: '沉稳高管', description: ['沉稳'] }], voice_cloning: [{ voice_id: 'mine', description: [] }], base_resp: { status_code: 0 } }));
    expect(await minimaxVoices({ apiKey: 'k', fetchFn: v.fetchFn })).toEqual([{ id: 'mine', name: 'mine', note: '复刻音色' }, { id: 'a', name: '沉稳高管', note: '沉稳' }]); expect(v.reqs[0]!.url).toBe('https://api.minimax.cn/v1/get_voice');
  });
});

describe('Fish Audio', () => {
  const ev = (o: unknown) => `event: message\ndata: ${JSON.stringify(o)}\n\n`, w = (text: string, start: number, end: number) => ({ text, start, end });
  it('拼接音频；每段的时间取最后一份，加上这一段的起点', async () => {
    const v = vendor(() => reply(ev({ audio_base64: b64(mp3(10)), chunk_seq: 0, chunk_audio_offset_sec: 0, alignment: { segments: [w('你', 0, 0.1)] } }) + ev({ audio_base64: b64(mp3(10)), chunk_seq: 0, chunk_audio_offset_sec: 0, alignment: { segments: [w('你', 0, 0.2), w('好', 0.2, 0.5)] } }) + ev({ audio_base64: b64(mp3(10)), chunk_seq: 1, chunk_audio_offset_sec: 0.5, alignment: { segments: [w('呀', 0, 0.25)] } }), 'text/event-stream'));
    const e = fishTts({ apiKey: 'k1', model: 's3-pro-free', voice: 'vid', speed: 1.1, fetchFn: v.fetchFn }), r = await e.synth('你好呀');
    expect(r.segments).toEqual([{ text: '你', start: 0, end: 200 }, { text: '好', start: 200, end: 500 }, { text: '呀', start: 500, end: 750 }]); expect(mp3Ms(r.audio)).toBe(784); expect(e.slow).toBe(true);
    expect(v.reqs[0]!.url).toBe('https://api.fish.audio/v1/tts/stream/with-timestamp'); expect(v.reqs[0]!.headers).toMatchObject({ model: 's3-pro-free', authorization: 'Bearer k1' }); expect(v.reqs[0]!.body).toMatchObject({ reference_id: 'vid', prosody: { speed: 1.1 } });
  });
  it('模型名写错会按付费的收费，所以不发', async () => {
    const v = vendor(() => reply('')); await expect(fishTts({ apiKey: 'k', model: 's3-pro-fre', voice: 'v', fetchFn: v.fetchFn }).synth('好')).rejects.toThrow('没有发送'); expect(v.reqs).toHaveLength(0);
  });
  it('音色只列平台拿到授权的和自己的', async () => {
    const v = vendor((r) => reply({ items: r.url.includes('self=true') ? [{ _id: 'me', title: '我' }] : [{ _id: 'a', title: '讲解男声', licensed: true, tags: ['male'], description: '稳\n重' }, { _id: 'b', title: '某名人', licensed: false }] }));
    expect(await fishVoices({ apiKey: 'k', fetchFn: v.fetchFn })).toEqual([{ id: 'me', name: '我', note: '我的音色' }, { id: 'a', name: '讲解男声', note: '稳 重', gender: 'male' }]);
  });
});

describe('豆包、百炼、OpenAI 兼容', () => {
  it('豆包：拼接音频、字幕时间、两种鉴权', async () => {
    const body = `event: 352\ndata: ${JSON.stringify({ code: 0, message: '', data: b64(mp3(20)) })}\n\nevent: 351\ndata: ${JSON.stringify({ code: 0, data: null, sentence: { text: '你好', words: [{ word: '你', startTime: 0.1, endTime: 0.2 }, { word: '好', startTime: 0.2, endTime: 0.5 }] } })}\n\nevent: 352\ndata: ${JSON.stringify({ code: 0, data: b64(mp3(10)) })}\n\nevent: 152\ndata: ${JSON.stringify({ code: 20000000, message: 'OK', data: null })}\n\n`;
    const v = vendor(() => reply(body, 'text/event-stream'));
    const r = await volcTts({ apiKey: 'k1', model: 'seed-tts-2.0', voice: 'zh', speed: 1.2, fetchFn: v.fetchFn }).synth('你好');
    expect(mp3Ms(r.audio)).toBe(784); expect(r.segments).toEqual([{ text: '你', start: 100, end: 200 }, { text: '好', start: 200, end: 500 }]);
    expect(v.reqs[0]!.headers).toMatchObject({ 'x-api-key': 'k1', 'x-api-resource-id': 'seed-tts-2.0' }); expect(v.reqs[0]!.body.req_params.audio_params).toMatchObject({ speech_rate: 20, enable_subtitle: true });
    await volcTts({ apiKey: 'app:tok', model: 'seed-tts-1.0', voice: 'zh', fetchFn: v.fetchFn }).synth('你好'); expect(v.reqs[1]!.headers).toMatchObject({ 'x-api-app-id': 'app', 'x-api-access-key': 'tok' });
    await expect(volcTts({ apiKey: 'k', model: 'seed-tts-2.0', voice: 'zh', fetchFn: vendor(() => reply({ code: 45000000, message: 'speaker permission denied' })).fetchFn }).synth('x')).rejects.toMatchObject({ code: 'auth' });
  });
  it('豆包 3.0：音色在地址里，每行一个事件；短句不要字幕时间，长的才要', async () => {
    const line = (...e: object[]) => e.map((x) => JSON.stringify(x) + '\n').join(''), v = vendor(() => reply(line({ event: 'ready', session_id: 's' }, { event: 'audio', audio: b64(mp3(20)) }, { event: 'audio', audio: b64(mp3(10)) }, { event: 'alignment', text: '你好', words: [{ word: '你', startTime: 0.1, endTime: 0.2 }, { word: '好', startTime: 0.2, endTime: 0.5 }], phonemes: [] }, { event: 'final', is_final: true }), 'text/plain; charset=utf-8'));
    const e = volcTts({ apiKey: 'k1', baseUrl: 'https://openspeech.bytedance.com/api/v3/tts/unidirectional/sse', model: 'doubao-seed-tts-3.0', voice: 'multi_female_x', fetchFn: v.fetchFn }), r = await e.synth('你好');
    expect(mp3Ms(r.audio)).toBe(784); expect(r.segments).toEqual([{ text: '你', start: 100, end: 200 }, { text: '好', start: 200, end: 500 }]);
    expect(v.reqs[0]!.url).toBe('https://voice.cn-beijing.volces.com/api/v3/text-to-speech/multi_female_x/streaming'); expect(v.reqs[0]!.headers['x-api-key']).toBe('k1');
    expect(v.reqs[0]!.body).toMatchObject({ text: '你好', model_id: 'doubao-seed-tts-3.0', language_code: 'zh', voice_settings: { speed: 0.82 } }); expect(v.reqs[0]!.body.enable_subtitle).toBeUndefined();
    await e.synth('你好呀'.repeat(30)); expect(v.reqs[1]!.body.enable_subtitle).toBe(true); await e.warm!(); expect(v.reqs[2]!.body).toBeNull();
    const bad = (error: object, status = 200) => volcTts({ apiKey: 'k', model: 'doubao-seed-tts-3.0', voice: 'v', fetchFn: vendor(() => new Response(JSON.stringify({ event: 'error', error }) + '\n', { status, headers: { 'content-type': 'text/plain' } })).fetchFn }).synth('好');
    await expect(bad({ type: 'validation_error', code: 'invalid_voice_id', message: 'x' })).rejects.toMatchObject({ code: 'bad_request', message: expect.stringContaining('名字带 3.0') });
    await expect(bad({ type: 'payment_required', code: 'insufficient_credits', message: 'x' }, 402)).rejects.toMatchObject({ code: 'quota', message: expect.stringContaining('额度用完了') });
    await expect(bad({ type: 'authentication_error', code: 'invalid_api_key', message: 'k' }, 401)).rejects.toMatchObject({ code: 'auth' });
  });
  it('百炼：逐字时间会重复下发，只留最后一份', async () => {
    const ev = (o: unknown) => `event:result\ndata:${JSON.stringify(o)}\n\n`, w = (n: number) => ['你', '好'].slice(0, n).map((text, i) => ({ text, begin_index: i, end_index: i + 1, begin_time: i * 200, end_time: i * 200 + 200 }));
    const v = vendor(() => reply(ev({ output: { type: 'sentence-synthesis', audio: { data: b64(mp3(5)) }, sentence: { index: 0, words: w(1) } } }) + ev({ output: { audio: { data: b64(mp3(5)) }, sentence: { index: 0, words: w(2) } } }) + ev({ output: { finish_reason: 'stop', audio: { data: '', url: 'x' } }, usage: { characters: 4 } }), 'text/event-stream'));
    const r = await dashscopeTts({ apiKey: 'k', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'cosyvoice-v3-flash', voice: 'longanyang', fetchFn: v.fetchFn }).synth('你好');
    expect(v.reqs[0]!.url).toBe('https://dashscope.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer'); expect(v.reqs[0]!.headers['x-dashscope-sse']).toBe('enable');
    expect(r.segments).toEqual([{ text: '你', start: 0, end: 200 }, { text: '好', start: 200, end: 400 }]); expect(r.chars).toBe(4); expect(mp3Ms(r.audio)).toBe(261);
  });
  it('OpenAI 兼容：识别返回的是 WAV 还是 MP3', async () => {
    for (const [a, mime] of [[writeWav(tone(200)), 'audio/wav'], [mp3(20), 'audio/mpeg']] as const) {
      const v = vendor(() => new Response(a as Uint8Array<ArrayBuffer>)); const r = await openaiTts({ provider: 'x', label: 'X', apiKey: 'k', baseUrl: 'https://h/v1/audio/speech', model: 'm', voice: 'v', fetchFn: v.fetchFn }).synth('好');
      expect(r.mime).toBe(mime); expect(v.reqs[0]!.url).toBe('https://h/v1/audio/speech');
    }
  });
});
