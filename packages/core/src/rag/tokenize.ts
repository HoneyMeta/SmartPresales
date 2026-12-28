// Turns text into search tokens. Two views of Chinese are indexed side by side: words (jieba, search mode) are precise, character
// pairs catch what segmentation cuts differently in question and document. SQLite sees tokens separated by blanks.
import { Jieba } from '@node-rs/jieba';
import { dict } from '@node-rs/jieba/dict.js';
import { GLOSSARY } from './glossary.ts';
import { normalize } from './text.ts';

const HAN_RUN = /\p{Script=Han}+/gu;
const LATIN = /[a-z]+[a-z0-9]*|\d+(?:\.\d+)*[a-z0-9]*/g;

/** Words that carry no topic. Kept short: a word missing here only costs a little ranking noise. */
const STOP = new Set([
  ...'的了吗呢吧啊呀哦嘛么是在和与及或就都也很还再又这那它他她我你您们个些把被让给对为以于其之等到从向往里中上下时会要能可想请用有没不无做去来看说讲问知道如果但而且则比较每各该此某另更最太只才刚正将已经过着地得一二两几样种次条件事儿边'.split(''),
  '什么', '怎么', '怎样', '如何', '哪里', '哪儿', '哪个', '哪些', '哪种', '多少', '多久', '几个', '为什么', '为何', '可以', '能够', '能不能', '可不可以', '是不是', '有没有', '要不要', '会不会', '是否', '怎么办', '怎么样',
  '你们', '我们', '他们', '咱们', '这个', '那个', '这些', '那些', '这里', '那里', '这样', '那样', '一个', '一下', '一些', '一般', '情况', '时候', '问题', '东西', '意思', '方面', '进行', '通过', '以及', '或者', '并且', '还是', '还有', '没有', '不能', '不会', '不是', '需要', '应该', '必须', '希望', '想要', '请问', '麻烦', '告诉', '介绍', '了解', '知道', '一下子', '目前', '现在', '然后', '因为', '所以', '如果', '的话', '就是', '比如', '例如', '包括', '相关', '具体', '这种', '那种', '出来', '起来', '下来', '过来', '里面', '上面', '下面', '之后', '之前', '以后', '以前', '自己', '别的', '其他', '大概', '到底', '究竟', '系统', '软件', '产品', '功能',
  'the', 'a', 'an', 'of', 'to', 'in', 'on', 'at', 'is', 'are', 'be', 'do', 'does', 'it', 'and', 'or', 'for', 'with', 'by', 'as', 'how', 'what', 'where', 'which', 'when', 'can', 'i', 'you', 'we', 'my', 'your', 'this', 'that', 'there', 'from',
]);
/** Question wording around the topic; removed before character pairs are formed so that "报工怎么弄" does not produce 工怎, 么弄. */
const FILLER = /(请问|你好|您好|麻烦|我想问一?下?|想了解一?下?|想知道|帮我|给我|讲讲|说说|介绍一?下?|能不能|可不可以|会不会|是不是|有没有|要不要|是否|怎么办|怎么样|怎么弄|怎么|怎样|如何|什么时候|什么|为什么|哪里|哪儿|在哪|哪个|哪些|哪种|多少|多久|几个|可以|能够|需要|应该|如果|的话|的时候|时候|你们|我们|咱们|他们|这个|那个|这些|那些|这里|那里|一下|一个|一些|或者|还是|以及|[的了吗呢吧啊呀嘛么是在和与及就都也还这那它把被让给对有没])/g;

const stem = (w: string): string => {
  if (w.length < 4 || /\d/.test(w)) return w;
  if (/ies$/.test(w)) return w.slice(0, -3) + 'y';
  if (/(ss|us|is)$/.test(w)) return w;
  if (/(x|ch|sh|ss)es$/.test(w)) return w.slice(0, -2);
  if (/s$/.test(w)) return w.slice(0, -1);
  if (w.length > 6 && /ing$/.test(w)) return w.slice(0, -3);
  if (w.length > 5 && /ed$/.test(w)) return w.slice(0, -2);
  return w;
};

/** Latin words, plus joined spellings: "OPC UA", "opc-ua" and "OPCUA" all share the token "opcua". */
function latin(raw: string, norm: string): { words: string[]; extra: string[] } {
  const words: string[] = [], extra: string[] = [];
  let prev: { t: string; end: number } | null = null;
  for (const m of norm.matchAll(LATIN)) {
    const t = m[0];
    words.push(stem(t));
    if (prev && m.index - prev.end === 1 && /[\s\-_./]/.test(norm[prev.end]!) && prev.t.length + t.length <= 12 && /[a-z]/.test(prev.t)) extra.push(stem(prev.t + t));
    prev = { t, end: m.index + t.length };
  }
  // SmartMOM is also found by "MOM"
  for (const m of raw.matchAll(/\b[A-Z]?[a-z0-9]+(?:[A-Z][A-Za-z0-9]*)+\b/g)) for (const p of m[0].match(/[A-Z]+(?![a-z])|[A-Z][a-z0-9]+|[a-z0-9]+/g) ?? []) if (p.length > 1) extra.push(stem(p.toLowerCase()));
  return { words, extra };
}

const pairs = (run: string): string[] => { const out: string[] = []; for (let i = 0; i + 1 < run.length; i++) out.push(run.slice(i, i + 2)); return out; };

// ───────────── sound-alikes ─────────────
// Questions arrive through speech recognition: 保工 for 报工, 首捡 for 首检. The Chinese collation order sorts characters by
// pronunciation, so characters that sound alike sit next to each other; that is all the pinyin knowledge needed here.
let order: Map<string, number> | undefined;
function soundRank(): Map<string, number> {
  if (!order) {
    const all: string[] = [];
    for (let c = 0x4e00; c <= 0x9fa5; c++) all.push(String.fromCharCode(c));
    all.sort(new Intl.Collator('zh-u-co-pinyin').compare);
    order = new Map(all.map((c, i) => [c, i]));
  }
  return order;
}
export function soundsAlike(a: string, b: string): boolean {
  if (a.length !== b.length || a === b) return false;
  const r = soundRank();
  let same = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) { same++; continue; }
    if (Math.abs((r.get(a[i]!) ?? -1e6) - (r.get(b[i]!) ?? 1e6)) > 45) return false;
  }
  return same > 0;
}
/** One letter added, dropped, changed or swapped. */
export function oneTypo(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const x = a.slice(i), y = b.slice(i);
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}

export interface QueryTokens {
  /** what the question is about: words with the product's synonyms as alternatives */
  concepts: { word: string; alts: string[] }[];
  pairs: string[];
  /** general vocabulary and English names */
  wide: string[];
}

let base: Jieba | undefined;

export class Tokenizer {
  private jieba: Jieba;
  private groups: string[][];
  private glossary: string[][];

  constructor(terms: string[] = [], synonyms: string[][] = []) {
    this.groups = synonyms.map((g) => [...new Set(g.map((x) => normalize(x).trim()).filter(Boolean))]).filter((g) => g.length > 1);
    this.glossary = GLOSSARY;
    const own = [...new Set([...terms.map((t) => normalize(t).trim()), ...this.groups.flat()])].filter((t) => /^\p{Script=Han}{2,12}$/u.test(t));
    if (own.length) {
      this.jieba = Jieba.withDict(dict);
      this.jieba.loadDict(Buffer.from(own.map((t) => `${t} 100000 n\n`).join('')));
    } else this.jieba = base ??= Jieba.withDict(dict);
  }

  private words(norm: string): string[] {
    const out: string[] = [];
    for (const m of norm.matchAll(HAN_RUN)) for (const w of this.jieba.cutForSearch(m[0], true)) if (w.trim()) out.push(w);
    return out;
  }

  /** Token strings for the index. */
  index(text: string): { words: string; pairs: string } {
    const norm = normalize(text), l = latin(text.normalize('NFKC'), norm);
    // joined spellings go to the end so that phrases such as "work order" stay adjacent
    return { words: [...this.words(norm), '|', ...l.words, '|', ...l.extra].join(' '), pairs: [...norm.matchAll(HAN_RUN)].flatMap((m) => pairs(m[0])).join(' ') };
  }

  query(text: string): QueryTokens {
    const norm = normalize(text), l = latin(text.normalize('NFKC'), norm);
    const own = [...new Set([...this.words(norm).filter((w) => !STOP.has(w)), ...[...l.words, ...l.extra].filter((w) => !STOP.has(w))])];
    const has = memberTest(norm, l.words);
    const concepts = own.map((word) => ({ word, alts: [] as string[] }));
    for (const g of this.groups) {
      const hit = g.filter(has);
      if (!hit.length) continue;
      const alts = g.filter((m) => !hit.includes(m)).map((m) => this.member(m)).filter(Boolean);
      // attach to the word that triggered the group, so that coverage counts either wording
      const target = concepts.find((c) => hit.some((h) => h.includes(c.word) || c.word.includes(h)));
      if (target) target.alts.push(...alts); else concepts.push({ word: hit[0]!, alts });
    }
    const wide = new Set<string>();
    for (const g of this.glossary) if (g.some(has)) for (const m of g) if (!has(m)) wide.add(this.member(m));
    const rest = norm.replace(FILLER, ' ');
    return { concepts, pairs: [...new Set([...rest.matchAll(HAN_RUN)].flatMap((m) => pairs(m[0])))], wide: [...wide].filter((w) => w && !own.includes(w)) };
  }

  /** A synonym as one search term; several words are a phrase, separated by blanks. */
  private member(m: string): string {
    const t = normalize(m);
    if (!/\p{Script=Han}/u.test(t)) return latin(t, t).words.join(' ');
    const w = this.words(t);
    return w.includes(t) ? t : w.join(' ');
  }

  /** Content words of a text, for overlap checks. */
  content(text: string): string[] {
    const norm = normalize(text);
    const w: string[] = [];
    for (const m of norm.matchAll(HAN_RUN)) for (const x of this.jieba.cut(m[0], true)) if (x.length > 1 && !STOP.has(x)) w.push(x);
    return [...new Set([...w, ...latin(text.normalize('NFKC'), norm).words.filter((x) => !STOP.has(x))])];
  }
}

function memberTest(norm: string, words: string[]): (m: string) => boolean {
  const set = ` ${words.join(' ')} `;
  return (m) => (/\p{Script=Han}/u.test(m) ? norm.includes(m) : set.includes(` ${m.split(/[\s-]+/).map(stem).join(' ')} `));
}
