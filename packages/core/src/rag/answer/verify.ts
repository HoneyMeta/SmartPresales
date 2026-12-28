// Checks every sentence of a generated answer against the passages it cites before it is spoken: numbers, names and quoted terms must
// be there, and enough of the wording. A sentence that fails is dropped, so an invented detail never reaches the customer.
import { GLOSSARY } from '../glossary.ts';
import { clip, cnNumber, containment, HAN, normalize, splitSentences, squash, units } from '../text.ts';

export interface Passage {
  /** number the model cites */
  n: number;
  text: string;
  /** everything a statement may rely on: title, headings, text; normalized */
  norm: string;
}
export interface Checked {
  ok: boolean;
  /** speakable text without [n] */
  text: string;
  cited: number[];
  /** 0–1 share of the content words found in the cited passages */
  support: number;
  why?: string;
}
export interface CheckContext {
  passages: Passage[];
  /** question, product name, page on screen: words from here need no source */
  given: string;
  words: (text: string) => string[];
}

const CITE = /\[\s*(\d{1,2}(?:\s*[,，、]\s*\d{1,2})*)\s*\]|【\s*(\d{1,2})\s*】/g;
export const citations = (s: string): number[] => [...new Set([...s.matchAll(CITE)].flatMap((m) => (m[1] ?? m[2]!).split(/[,，、]/).map(Number)))];

const STEP = '\\s*(?:›|→|->|=>|»)\\s*', NAME = '[^›→»=，。；：、！？“”「」『』《》（）()\\n-]{1,24}?';
const MIDDLE = new RegExp(`(?:${STEP}${NAME})+(?=${STEP})`, 'g'), ANY_STEP = new RegExp(STEP, 'g'), MENU = /[›»]|(?:在|到|进入?|打开|点开?|选择?)[^，。；]{0,24}(?:→|->|=>)/;
/** "平台 › 流程与规则 › 超时记录" is "平台里的超时记录" to the ear, the way in between is shown next to the answer. "下达 → 投产 → 报工" is a list of steps. */
const spokenPath = (s: string): string => (MENU.test(s) ? s.replace(MIDDLE, '').replace(ANY_STEP, '里的') : s.replace(ANY_STEP, '、'));

/** Text for the voice: no citations, markdown, arrows or addresses. */
export function speakable(s: string): string {
  return s.replace(CITE, '').replace(/\[\[[^\]\n]{0,12}\]\]|\[[?？]\]/g, '').replace(/```[a-z]*|[*#`]{1,3}(?=\S)|(?<=\S)[*`]{1,3}|(?<![A-Za-z0-9_])_{1,3}(?=\S)|(?<=\S)_{1,3}(?![A-Za-z0-9_])/g, '').replace(/^\s*(?:[-•·]|\d{1,2}[.、）)])\s*(?=\S)/gm, '')
    // "在“/e/sd_price_rule”里设置": the address of a page means nothing to the ear
    .replace(/(在|到|进入|打开)\s*[“"「『]?\/[a-z][\w-]*(?:\/[\w-]+)+[”"」』]?\s*(?:这个)?(?:页面|页)?/gi, '$1对应的页面')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[（(]?https?:\/\/[^\s）)，。；]+[）)]?/g, '').replace(/[^\n。！？；]*(?:›|→|->|=>|»)[^\n。！？；]*/g, spokenPath).replace(/\s*\n\s*/g, '')
    .replace(/(?<=[\p{Script=Han}，。；：、！？”）]) +(?=\p{Script=Han})/gu, '').replace(/ +([，。；：、！？])/g, '$1').trim();
}

/** The customer hears a person, not somebody reading a file: "资料建议用…" becomes "建议用…". */
const direct = (s: string): string => s.replace(/(^|[，。；！？])(?:(?:根据|按照?|依据)资料(?:内容)?[，,]?|资料[里中上]?只?(?:显示|表明|说明|写明|提到|写着|列出的?|给出的?)[，,：:]?|资料[里中上](?!没|未|不)|资料(?=建议|推荐|要求|规定))/g, '$1')
  .replace(/(^|[，。；！？])资料(?=[里中上]?(?:没|未))/g, '$1我手头的资料');

/** 2,162 is one number; "3,120" in a list of short numbers is read the same way, which only ever allows less. */
const THOUSANDS = /(?<=(?<!\d)\d{1,3}(?:,\d{3})*),(?=\d{3}(?!\d))/g;
const NUM = /\d+(?:[.:]\d+)*/g;
const CN_NUM = /(?:百分之)?[零〇一二两三四五六七八九十百千万亿]+(?:点[零〇一二三四五六七八九]+)?/g;
/** Counting words after which a small number only counts what the sentence itself lists. */
const LISTING = /^\s*(种|类|步|点|项|方面|部分|块|层|件事|样|个(?!月|小时|工作日|字|人|用户|三角|行业|班))/;

/** Numbers a sentence states, as they would have to appear in the source. */
export function numbers(s: string): { value: string; loose: boolean }[] {
  const t = s.normalize('NFKC').replace(THOUSANDS, ''), out: { value: string; loose: boolean }[] = [];
  for (const m of t.matchAll(NUM)) {
    // digits inside names (S7, CNC1, OPC-10) are checked as part of the name
    if (/[A-Za-z_-]$/.test(t.slice(0, m.index)) || /^[A-Za-z]*\d*[A-Za-z]+\d/.test(t.slice(m.index))) continue;
    const after = t.slice(m.index + m[0].length);
    out.push({ value: /^\s*万/.test(after) ? String(Number(m[0]) * 1e4) : /^\s*千(?![瓦克米])/.test(after) ? String(Number(m[0]) * 1000) : m[0], loose: Number(m[0]) <= 10 && LISTING.test(after) });
  }
  for (const m of t.matchAll(CN_NUM)) {
    const raw = m[0].replace(/^百分之/, ''), v = cnNumber(raw), after = t.slice(m.index + m[0].length), before = t.slice(0, m.index);
    // 一 is mostly not a number (一起, 统一, 一键); words such as 十分, 万一, 四处, 三维 neither
    if (v === null || v <= 1 || /^[十百千万亿]$/.test(raw) || /[第周统唯万]$/.test(before) || /^(维|分(?!钟|之)|处(?!理)|角|方|者|边|面|开|单|脚|舍|周|线|级|次元|码)/.test(after)) continue;
    // digits right before belong to the same number: "40 万"
    if (/\d\s*$/.test(before)) continue;
    out.push({ value: String(v), loose: v <= 10 && LISTING.test(after) });
  }
  return out;
}
function numberSet(norm: string): Set<string> {
  const out = new Set<string>();
  const t = norm.replace(THOUSANDS, '');
  for (const m of t.matchAll(/\d+(?:[.:]\d+)*/g)) {
    out.add(m[0]); if (/\.0+$/.test(m[0])) out.add(m[0].replace(/\.0+$/, ''));
    const after = t.slice(m.index + m[0].length);
    if (/^\s*万/.test(after)) out.add(String(Number(m[0]) * 1e4));
    if (/^\s*千/.test(after)) out.add(String(Number(m[0]) * 1000));
  }
  for (const m of t.matchAll(CN_NUM)) { const v = cnNumber(m[0].replace(/^百分之/, '')); if (v !== null) out.add(String(v)); }
  return out;
}

const LATIN = /[a-z][a-z0-9]*(?:[-_./+][a-z0-9]+)*/g;
/** Names of the trade that explain a term already in the text rather than add a fact. */
const COMMON = new Set(['ai', 'app', 'pc', 'it', 'erp', 'mes', 'mom', 'excel', 'pdf', 'word', 'ok', 'ng', 'id', 'api', 'web', 'wifi', 'usb', 'gb', 'mb', 'kb', 'tb', 'ms', 'kw', 'kwh', 'qr', 'vs']);
const alike = (() => {
  let map: Map<string, string[]> | undefined;
  return (w: string): string[] => {
    if (!map) { map = new Map(); for (const g of GLOSSARY) for (const m of g) map.set(m, [...(map.get(m) ?? []), ...g.filter((x) => x !== m)]); }
    return map.get(w) ?? [];
  };
})();
const has = (norm: string, w: string): boolean => norm.includes(w) || alike(w).some((x) => (HAN.test(x) ? norm.includes(x) : new RegExp(`(?<![a-z])${x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(norm)));

/** "在价格策略里设置", "打开盘点页面": the name of a place in the software, which has to exist */
const PLACE = /(?:在|到|进入|进(?!入)|打开|点开|点(?!开))(?:系统|软件|后台|手机)?(?:里的|中的|里|中|的)?([\p{Script=Han}A-Za-z0-9]{3,14}?)(?:页面|菜单|界面|模块|(?<!集)(?:里|中|下面)(?:维护|设置|查看|配置|登记|新建|打开|看|建|改))/gu;

const mostlyLatin = (s: string): boolean => (s.match(/[a-z]/g)?.length ?? 0) > 3 * (s.match(/\p{Script=Han}/gu)?.length ?? 0);
/** "具体数字资料里没有写": says what is missing and cannot be wrong */
const ADMITS = /(没有|没|未|不)(?:在资料里|明确|具体|直接)?(写|提到|提及|说明|给出|列出|注明|查到|涉及|标明)/;

/** Words of somebody who is guessing. In a document they may be meant; from the model alone they announce a conclusion of its own.
 *  "不一定，列名相同就不用" at the start is an answer: it depends, and on what follows. */
const GUESS = /(?<!^\s*(?:这)?)不一定|不一定(?=\s*[。！]?\s*$)|也许|或许|大概|估计|想必|应该(?=是|会|能|可以)|可能(?=是|会|要)/g;

const UNSUPPORTED = '说法在资料里找不到依据';
/** Is this sentence supported by these passages? */
function supported(plain: string, ps: Passage[], cx: CheckContext): { ok: boolean; support: number; why?: string } {
  const src = ps.map((p) => p.norm).join('\n'), given = normalize(cx.given), s = normalize(plain);
  const nums = numberSet(`${src}\n${given}`);
  for (const n of numbers(plain)) if (!n.loose && !nums.has(n.value) && !nums.has(n.value.replace(/\.0+$/, ''))) return { ok: false, support: 0, why: `数字 ${n.value} 不在资料里` };
  for (const m of s.matchAll(LATIN)) {
    const w = m[0];
    if (w.length < 2 || COMMON.has(w) || has(src, w) || given.includes(w)) continue;
    // "opc-ua" and "OPC UA", "sqlite3" and "SQLite"
    const flat = w.replace(/[-_./+]/g, '');
    if (squash(src).includes(flat) || w.split(/[-_./+]/).every((x) => x.length < 2 || has(src, x) || given.includes(x))) continue;
    return { ok: false, support: 0, why: `“${w}”不在资料里` };
  }
  for (const m of plain.matchAll(GUESS)) if (!src.includes(m[0])) return { ok: false, support: 0, why: `“${m[0]}”是推测` };
  const flatSrc = squash(src) + squash(given);
  // a menu path "系统 › AI 功能" has been made speakable ("系统里的AI 功能") and may be split up in the source
  for (const m of plain.matchAll(/[“「『《]([^”」』》]{2,30})[”」』》]/g)) if (m[1]!.split('里的').some((x) => x && !flatSrc.includes(squash(x)) && containment(x, src) < 0.8)) return { ok: false, support: 0, why: `“${m[1]}”不在资料里` };
  // a name for a place has to be the real one, close is not enough: the customer will look for it
  for (const m of plain.matchAll(/(?:在|到|进入?|打开|点开?)[^，。；“「『]{0,6}[“「『]([^”」』]{2,20})[”」』](?=里|中|页|菜单|界面|模块|下|进行|设置|维护|查看|查|看|新建|登记)/g))
    if (m[1]!.split('里的').some((x) => x && !flatSrc.includes(squash(x)) && containment(x, src) < 0.95)) return { ok: false, support: 0, why: `资料里没有“${m[1]}”这个地方` };
  const foreign = mostlyLatin(src);
  if (!foreign) for (const m of s.matchAll(PLACE)) {
    // "点开可进入对应页面" names no place; in "通道可在异常类型里配置" the name begins after 在.
    const place = m[1]!.replace(/^.*(?:可以?在|进入|打开|点开)/, '').replace(/^(?:对应|相应|相关|有关|各自|这个|那个|该|此)的?/, '');
    if (place.length > 1 && containment(place, `${src}${given}`) < 0.85) return { ok: false, support: 0, why: `资料里没有“${place}”这个地方` };
  }
  const words = cx.words(plain).filter((w) => HAN.test(w) && !/^[零〇一二两三四五六七八九十百千万]+$/.test(w));
  if (!words.length) return { ok: true, support: 1 };
  const hit = words.filter((w) => has(src, w) || (w.length > 2 && [...w].some((_c, i) => i + 2 <= w.length && src.includes(w.slice(i, i + 2))))).length, known = words.filter((w) => given.includes(w) && !src.includes(w)).length;
  const support = Math.min(1, (hit + known * 0.5) / words.length);
  // the words of an English source cannot be compared; numbers and names were
  return foreign ? { ok: true, support: Math.max(support, 0.5) } : support >= 0.4 || (words.length <= 3 && support > 0.3) ? { ok: true, support } : { ok: false, support, why: UNSUPPORTED };
}

/** Checks one sentence with its citations. A wrong or missing number is corrected when another passage supports the sentence. */
export function check(sentence: string, cx: CheckContext): Checked {
  const text = direct(speakable(sentence)), plain = text;
  if (!/[\p{L}\p{N}]/u.test(plain)) return { ok: false, text, cited: [], support: 0, why: '空句' };
  if (ADMITS.test(plain) && !numbers(plain).length) return { ok: true, text, cited: [], support: 0.5 };
  const cited = citations(sentence).map((n) => cx.passages.find((p) => p.n === n)).filter((p): p is Passage => !!p);
  let why: string | undefined;
  if (cited.length) {
    const r = supported(plain, cited, cx);
    if (r.ok) return { ok: true, text, cited: cited.map((p) => p.n), support: r.support };
    why = r.why;
  }
  let best: { p: Passage[]; support: number } | null = null;
  // (never to an English passage, whose words cannot be compared: anything would fit)
  for (const p of cx.passages) { if (mostlyLatin(p.norm)) continue; const r = supported(plain, [p], cx); if (r.ok && r.support >= 0.5 && r.support > (best?.support ?? 0)) best = { p: [p], support: r.support }; }
  // two passages together, for sentences that sum up
  if (!best && cited.length) { const r = supported(plain, cx.passages, cx); if (r.ok && r.support >= 0.6) best = { p: cited, support: r.support * 0.8 }; }
  return best ? { ok: true, text, cited: best.p.map((p) => p.n), support: best.support } : { ok: false, text, cited: [], support: 0, why: why ?? '没有出处' };
}

/** Says what the software can do or must have. Such a sentence needs a source; "我点开一张给您看" does not. */
const CLAIM = /支持|(?<![功性智])能(?!源|耗)|可以|(?<!机)会(?!议|计|员|签)|自动|不用|不需要|无需|必须|只要|免费|保证|兼容|对接|最多|最少|至少|默认/;
const DENIES = /不支持|做不到|没法|不能|不可以|没有(?:这|该|此|对应|相应)[^，。；]{0,10}|还没有?(?:做|实现|开发)/g;
/**
 * For answers given while the page is shown (engine/live.ts). Passages with n = 0 are what the customer sees; they count together with
 * each document. Numbers, names, quotes and places are held to the same rules as in check(); wording is held to them only when the
 * sentence claims something.
 */
export function checkShown(sentence: string, cx: CheckContext): Checked {
  const text = direct(speakable(sentence)), fail = (why: string): Checked => ({ ok: false, text, cited: [], support: 0, why });
  if (!/[\p{L}\p{N}]/u.test(text)) return fail('空句');
  if (ADMITS.test(text) && !numbers(text).length) return { ok: true, text, cited: [], support: 0.5 };
  const all = squash(cx.passages.map((p) => p.norm).join('\n'));
  // "not supported" may only come from the documents: not having found something is no proof
  for (const m of text.matchAll(DENIES)) if (!all.includes(squash(m[0]).slice(0, 4))) return fail(`资料没有说“${m[0]}”`);
  const shown = cx.passages.filter((p) => !p.n), docs = cx.passages.filter((p) => p.n);
  let best: Checked | null = null, soft = false, why = '';
  for (const d of [null, ...docs]) {
    const r = supported(text, d ? [d, ...shown] : shown, cx);
    if (r.ok) { if (!best || r.support > best.support + 0.05) best = { ok: true, text, cited: d ? [d.n] : [], support: r.support }; }
    else if (r.why === UNSUPPORTED) soft = true; else why ||= r.why ?? '';
  }
  if (best) return best;
  return soft && !CLAIM.test(text) ? { ok: true, text, cited: [], support: 0.3 } : fail(soft ? UNSUPPORTED : why || '没有出处');
}

/** The sentence or row of a passage that says what the answer says, for showing next to it. */
export function bestQuote(passage: string, said: string, max = 120): string {
  let best = '', top = -1;
  for (const line of passage.split('\n')) for (const s of units(line) > max / 2 ? splitSentences(line) : [line]) {
    const t = s.trim();
    if (units(t) < 4) continue;
    const c = containment(t, said) * Math.min(1, units(t) / 12);
    if (c > top) { top = c; best = t; }
  }
  return clip(best || passage.trim(), max);
}
