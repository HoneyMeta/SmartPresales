// Vendors the user can pick instead of typing addresses. Model names here are only a starting list: "拉取模型列表" reads the live one.
// Checked against each vendor's documentation in December 2026.
import { createLlm, netError, normalizeBaseUrl, splitKeys, toApiError } from './client.ts';
import { ApiError } from './types.ts';
import { fishCheck } from '../speech/tts-api.ts';
import type { Voice } from '../speech/types.ts';

export type ModelKind = 'chat' | 'embed' | 'rerank' | 'tts' | 'asr';
export interface ModelInfo {
  id: string; kind: ModelKind; name?: string; vision?: boolean; note?: string;
  /** good enough to sort sentences, not to answer a customer: never stands in for another model */
  small?: boolean;
}
export interface ProviderPreset {
  id: string;
  name: string;
  baseUrl: string;
  /** where to create a key */
  keyUrl?: string;
  docUrl?: string;
  /** runs on this computer, no key */
  local?: boolean;
  /** which request format speech uses; absent = this vendor has no speech */
  tts?: 'minimax' | 'fish' | 'volcengine' | 'dashscope' | 'openai';
  models: ModelInfo[];
  voices?: Voice[];
  /** extra request fields that switch off long thinking: answers are read aloud, so the first words must come quickly */
  fast?: Record<string, unknown>;
  hint?: string;
}

const chat = (id: string, vision = false, note?: string): ModelInfo => ({ id, kind: 'chat', vision, ...(note ? { note } : {}) });
const m = (kind: ModelKind, id: string, note?: string): ModelInfo => ({ id, kind, ...(note ? { note } : {}) });
const v = (id: string, name: string, gender: Voice['gender']): Voice => ({ id, name, gender, lang: 'zh-CN' });

export const PRESETS: ProviderPreset[] = [
  { id: 'minimax', name: 'MiniMax', baseUrl: 'https://api.minimax.cn/v1', keyUrl: 'https://platform.minimax.cn/user-center/basic-information/interface-key', docUrl: 'https://platform.minimax.cn/docs', tts: 'minimax',
    hint: '一个 Key 同时用于大模型和语音。语音需要先在开放平台充值。',
    models: [chat('MiniMax-M4', true), chat('MiniMax-M3.1-Flash', false, '速度快'), m('tts', 'speech-2.8-hd', '音质好，适合固定讲解'), m('tts', 'speech-2.8-turbo', '速度快、便宜，适合答疑')],
    voices: [v('Chinese (Mandarin)_Reliable_Executive', '沉稳高管', 'male'), v('Chinese (Mandarin)_News_Anchor', '新闻女声', 'female'), v('Chinese (Mandarin)_Gentleman', '温润男声', 'male'), v('Chinese (Mandarin)_Male_Announcer', '播报男声', 'male'),
      v('Chinese (Mandarin)_Sweet_Lady', '甜美女声', 'female'), v('Chinese (Mandarin)_Wise_Women', '阅历姐姐', 'female'), v('male-qn-jingying', '精英青年', 'male'), v('female-chengshu', '成熟女性', 'female')] },
  { id: 'fish', name: 'Fish Audio', baseUrl: 'https://api.fish.audio/v1', keyUrl: 'https://fish.audio/app/api-keys/', docUrl: 'https://docs.fish.audio/', tts: 'fish',
    hint: '只做语音。免费模型按它的条款只能用于测试和非商业用途，正式给客户讲请用付费模型。免费模型生成一句要十几秒，适合提前生成讲解词；现场答疑请另选出声快的声音。国内要开系统代理才连得上。',
    models: [m('tts', 's3-pro-free', '免费，出声慢，适合固定讲解'), m('tts', 's3-pro', '按量收费')],
    voices: [v('81610afd328c41408f9cbfa82c593676', '温暖知性男声', 'male'), v('b0d7d508768d47eb93240f36ef01871d', '知性女声', 'female'), v('8ccfe83d023e4778bbe5f7f4083bd460', '播音男声', 'male'), v('822da156d6474fca904d3f326a5b0794', '清亮女声', 'female'), v('6ac7a63da9f94b40a82656552aebfaf3', '沉静女声', 'female')] },
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', keyUrl: 'https://platform.deepseek.com/api_keys', docUrl: 'https://api-docs.deepseek.com/zh-cn/',
    models: [chat('deepseek-flash', true, '便宜、快，答疑够用'), chat('deepseek-v4-pro')], fast: { thinking: { type: 'disabled' } } },
  { id: 'dashscope', name: '阿里云百炼', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', keyUrl: 'https://bailian.console.aliyun.com/?tab=model#/api-key', docUrl: 'https://help.aliyun.com/zh/model-studio/', tts: 'dashscope',
    models: [chat('qwen3.8-flash', true, '便宜、快'), chat('qwen3.7-plus', true), chat('qwen4-max', true), m('embed', 'text-embedding-v4'), m('tts', 'cosyvoice-v3-flash'), m('tts', 'cosyvoice-v3-plus'), m('tts', 'qwen-audio-3.1-tts-flash'), m('tts', 'qwen-audio-3.1-tts-plus')],
    voices: [v('longanyang', '龙安洋（CosyVoice v3）', 'male'), v('longanhuan', '龙安欢（CosyVoice v3）', 'female'), v('longanhuan_v3.1', '龙安欢（Qwen-Audio 3.1）', 'female'), v('longanlingxin_v3.1', '龙安灵心（Qwen-Audio 3.1）', 'female'), v('xunanchuan_v3.1', '许南川（Qwen-Audio 3.1）', 'male'), v('anmingyuan_v3.1', '安明远（Qwen-Audio 3.1）', 'male')],
    fast: { enable_thinking: false } },
  { id: 'volcengine', name: '火山方舟（豆包）', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', keyUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey', docUrl: 'https://www.volcengine.com/docs/82379',
    models: [chat('doubao-seed-2-2-turbo-261215', true, '便宜、快'), chat('doubao-seed-2-1-lite-260915', true), chat('doubao-seed-2-1-pro-260915', true)], fast: { thinking: { type: 'disabled' } } },
  { id: 'volcengine-speech', name: '豆包语音', baseUrl: 'https://openspeech.bytedance.com/api/v3/tts/unidirectional/sse', keyUrl: 'https://console.volcengine.com/speech/new', docUrl: 'https://www.volcengine.com/docs/6561/1598757', tts: 'volcengine',
    hint: '和火山方舟不是同一个 Key。3.0 出声快，适合现场答疑，音色选名字带 3.0 的。旧版控制台（只有 2.0 和 1.0）请按“APP ID:Access Token”填写。',
    models: [m('tts', 'doubao-seed-tts-3.0', '出声快，适合现场答疑'), m('tts', 'seed-tts-2.0'), m('tts', 'seed-tts-1.0')],
    voices: [...['zhixingnv:知性女声', 'kefunvsheng:暖阳女声', 'liuchangnv:流畅女声', 'wenrouxiaoya:温柔小雅', 'wenroushunv:温柔淑女', 'tuanzi:团子', 'jietingkefu_wanjun:客服婉君', 'yingxiaokefu_xiaonan:营销小楠', 'huoliyingxiao_nv:活力小满',
      'm191:云舟:male', 'taocheng:小天:male', 'yangguangqingnian:阳光青年:male', 'ruyayichen:儒雅逸辰:male', 'shenyeboke:深夜播客:male'].map((x) => { const [id, name, g = 'female'] = x.split(':'); return v(`multi_${g}_${id}_v3_uranus_bigtts`, `${name} 3.0`, g as Voice['gender']); }),
      v('zh_male_m191_uranus_bigtts', '云舟', 'male'), v('zh_female_vv_uranus_bigtts', 'Vivi', 'female'), v('zh_female_xiaohe_uranus_bigtts', '小何', 'female'), v('zh_male_taocheng_uranus_bigtts', '小天', 'male'), v('zh_female_cancan_uranus_bigtts', '知性灿灿', 'female'), v('zh_male_ruyayichen_uranus_bigtts', '儒雅逸辰', 'male'), v('zh_male_jieshuoxiaoming_uranus_bigtts', '解说小明', 'male')] },
  { id: 'zhipu', name: '智谱', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', keyUrl: 'https://open.bigmodel.cn/usercenter/apikeys', docUrl: 'https://docs.bigmodel.cn/',
    models: [chat('glm-5.3-flash', true, '便宜、快'), chat('glm-5.4', true), { ...chat('glm-4-flash-250414', false, '免费，用来判断'), small: true }, { ...chat('glm-4.7-flash', false, '免费，忙的时候会被限流'), small: true }, m('embed', 'embedding-3')], fast: { thinking: { type: 'disabled' } } },
  { id: 'moonshot', name: 'Kimi', baseUrl: 'https://api.moonshot.cn/v1', keyUrl: 'https://platform.moonshot.cn/console/api-keys', docUrl: 'https://platform.moonshot.cn/docs', models: [chat('kimi-k3.1-pro', true)] },
  { id: 'siliconflow', name: '硅基流动', baseUrl: 'https://api.siliconflow.cn/v1', keyUrl: 'https://cloud.siliconflow.cn/account/ak', docUrl: 'https://docs.siliconflow.cn/', tts: 'openai',
    hint: '一个 Key 可以用大模型、向量、重排、语音合成和语音识别。',
    models: [{ ...chat('THUDM/GLM-4-9B-0414', false, '免费、快，用来判断'), small: true }, { ...chat('Qwen/Qwen3-8B', false, '免费，忙的时候要等很久'), small: true }, { ...chat('Qwen/Qwen3.5-4B', false, '免费，忙的时候要等很久'), small: true },
      m('embed', 'BAAI/bge-m3'), m('rerank', 'BAAI/bge-reranker-v2-m3'), m('tts', 'FunAudioLLM/CosyVoice2-0.5B'), m('asr', 'FunAudioLLM/SenseVoiceSmall')],
    voices: ['alex:沉稳男声:male', 'benjamin:低沉男声:male', 'charles:磁性男声:male', 'david:欢快男声:male', 'anna:沉稳女声:female', 'bella:激情女声:female', 'claire:温柔女声:female', 'diana:欢快女声:female'].map((x) => { const [id, name, g] = x.split(':'); return v(`FunAudioLLM/CosyVoice2-0.5B:${id}`, name!, g as Voice['gender']); }) },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', keyUrl: 'https://platform.openai.com/api-keys', docUrl: 'https://platform.openai.com/docs', tts: 'openai',
    models: [m('tts', 'gpt-4o-mini-tts'), m('asr', 'gpt-4o-mini-transcribe'), m('embed', 'text-embedding-3-small')], voices: [v('coral', 'coral', 'female'), v('sage', 'sage', 'female'), v('ash', 'ash', 'male')] },
  { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/settings/keys', docUrl: 'https://openrouter.ai/docs', models: [] },
  { id: 'ollama', name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', local: true, docUrl: 'https://ollama.com', models: [], hint: '在本机运行，不需要 Key。先在 Ollama 里下载模型，再点“拉取模型列表”。' },
  { id: 'lmstudio', name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1', local: true, docUrl: 'https://lmstudio.ai', models: [], hint: '在本机运行，不需要 Key。先在 LM Studio 里启动本地服务。' },
  { id: 'custom', name: '自定义（OpenAI 兼容）', baseUrl: '', tts: 'openai', models: [], hint: '任何兼容 OpenAI 接口的服务：中转站、公司内网模型、vLLM 等。' },
];
export const presetOf = (id: string) => PRESETS.find((p) => p.id === id) ?? PRESETS[PRESETS.length - 1]!;

/** The request fields that switch off long thinking. A gateway serves models of many vendors, so there the name of the model decides;
 *  one that refuses the field is asked again without it, see createLlm. */
export function fastOf(preset: string, model: string): Record<string, unknown> | undefined {
  const p = presetOf(preset); if (p.id !== 'custom') return p.fast;
  const s = model.toLowerCase();
  // Cloudflare Workers AI passes the switch on to the model's own template
  if (s.startsWith('@cf/')) return { chat_template_kwargs: { enable_thinking: false } };
  return /qwen/.test(s) ? { enable_thinking: false } : /deepseek|glm-|doubao|minimax-m/.test(s) ? { thinking: { type: 'disabled' } }
    // cannot be switched off there, only kept short: the first word after 2 s instead of 7 (measured with gpt-6.2-sol)
    : /^gpt-[5-9]/.test(s) ? { reasoning_effort: 'low' } : undefined;
}

/** What a model does, judged by its name; vendors' model lists do not say. */
export function guessModel(id: string): ModelInfo {
  const s = id.toLowerCase();
  const kind: ModelKind = /rerank/.test(s) ? 'rerank' : /embed|bge-|gte-|\be5-/.test(s) ? 'embed' : /whisper|asr|sensevoice|transcribe|paraformer/.test(s) ? 'asr' : /tts|cosyvoice|speech|voice/.test(s) ? 'tts' : 'chat';
  const vision = kind === 'chat' && /vl|vision|omni|4\.\dv|-v\b|gpt-[4-9]|claude|gemini|doubao-seed|qwen3\.[5-9]|qwen[4-9]|kimi-k[2-9]|deepseek-flash|glm-5\.[3-9]|llava|pixtral|internvl/.test(s);
  return { id, kind, ...(vision ? { vision } : {}) };
}
/** Models of other kinds (pictures, video, music …) that would only clutter the list. */
const NOISE = /image|seedream|seedance|video|wan\d|flux|stable-diffusion|dall-e|sora|music|moderation|realtime|seed3d|kolors|cogview|cogvideo|ocr/i;

export interface ApiTarget { preset: string; baseUrl: string; apiKey: string; fetchFn?: typeof fetch }

export async function listModels(t: ApiTarget): Promise<ModelInfo[]> {
  const p = presetOf(t.preset), keys = splitKeys(t.apiKey);
  if (['volcengine-speech', 'fish'].includes(p.id)) return p.models;
  try {
    const res = await (t.fetchFn ?? fetch)(normalizeBaseUrl(t.baseUrl || p.baseUrl) + '/models', { signal: AbortSignal.timeout(20000), headers: keys[0] ? { authorization: `Bearer ${keys[0]}` } : {} });
    if (!res.ok) throw await toApiError(res, keys);
    const j: any = await res.json(), ids: string[] = (j.data ?? j.models ?? []).map((x: any) => (typeof x === 'string' ? x : x.id ?? x.name)).filter(Boolean);
    const known = new Map(p.models.map((x) => [x.id, x]));
    // speech models are usually missing from /models, so the vendor's own are kept
    const out = [...new Set(ids)].filter((id) => !NOISE.test(id)).map((id) => known.get(id) ?? guessModel(id));
    for (const x of p.models) if (['tts', 'asr', 'rerank'].includes(x.kind) && !out.some((o) => o.id === x.id)) out.push(x);
    if (!out.length) throw new ApiError('not_found', '接口返回的模型列表是空的');
    return out.sort((a, b) => a.id.localeCompare(b.id));
  } catch (e) { throw netError(e, keys); }
}

export interface KeyCheck { /** last four characters, to tell several keys apart */ tail: string; ok: boolean; ms?: number; code?: string; message: string }
/** One tiny chat request per key. */
export async function checkKeys(t: ApiTarget, model: string): Promise<KeyCheck[]> {
  const keys = splitKeys(t.apiKey), p = presetOf(t.preset);
  return Promise.all((keys.length ? keys : ['']).map(async (k): Promise<KeyCheck> => {
    const tail = k.slice(-4);
    try {
      if (p.id === 'fish') { const at = performance.now(); await fishCheck({ apiKey: k, baseUrl: t.baseUrl || p.baseUrl, fetchFn: t.fetchFn }); return { tail, ok: true, ms: Math.round(performance.now() - at), message: 'Key 有效。声音请到“语音”里试听' }; }
      const llm = createLlm({ provider: p.id, baseUrl: t.baseUrl || p.baseUrl, apiKey: k, model, timeoutMs: 25000, extraBody: fastOf(p.id, model), fetchFn: t.fetchFn });
      const r = await llm.chat([{ role: 'user', content: '只回复两个字：你好' }], { maxTokens: 200 });
      return { tail, ok: true, ms: r.ms, message: `连接正常，${(r.firstTokenMs / 1000).toFixed(1)} 秒开始回复` };
    } catch (e) { const err = netError(e, keys); return { tail, ok: false, code: err.code, message: err.code === 'network' && p.id === 'fish' ? `${err.message}。Fish Audio 的服务器在国外，这台电脑要先打开系统代理` : err.message }; }
  }));
}
