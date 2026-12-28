// What can be decided about a customer's words without any model: small talk, echoes, and whether something is being asked at all.
import { containment, dice, normalize, squash } from '../rag/text.ts';

const ACK = /^(?:嗯+|啊+|哦+|噢+|呃+|额+|哎+|诶+|唉+|哈+|嘿+|喂+|对+|是+的?|的确|确实|好+[的吧啊嘞呀啦]*|行+吧?|可以[的吧了]*|没问题|没事|没什么问题|不客气|明白了?|了解了?|知道了?|清楚了?|懂了?|收到|谢+谢?|感谢|您|你|你们|大家|辛苦了?|那|就|先|这样吧?|这块|继续吧?|ok|okay|yes|哪里+|太?客气了?|了|吧|啦)+$/;
// about the call itself, never about the product
const CALL = /^.{0,8}(?:听得?|看得?|能不能听|能不能看|能听|能看)(?:不|得)?(?:见|到|清楚?|清)(?:我|你|您|吗|了|么|屏幕|画面|声音|说话|共享|投屏|的|不){1,8}$|^(?:请|麻烦|你们?|您)?(?:稍等|等一?下|等会儿?|等等)|(?:接|回)(?:个|一?下)?电话|(?:去|上)(?:个|一?下|趟)?(?:厕所|洗手间|卫生间)|休息(?:一?下|(?:几|\d+|五|十)分钟)|(?:声音|画面|屏幕共享)(?:有点|好像)?(?:卡|断|小|没)了?/;

/** Nothing in it that anybody would answer. Only what is certain: everything else is for the judge. */
export function smallTalk(text: string): boolean {
  const t = squash(text);
  if (t.length < 2 || !/[\p{L}]/u.test(t)) return true;
  return ACK.test(t) || (t.length <= 24 && CALL.test(t));
}

const ASKS = /[?？]|[吗么嘛呢]$|什么|怎么|怎样|咋|为啥|如何|多少|多久|多长|几个|几天|哪|谁|是不是|能不能|会不会|有没有|要不要|可不可以|行不行|用不用|对不对|能否|可否|是否|支持不支持|介绍|讲讲|讲一下|说说|看看|演示一?下/;
const NOT_ASKS = /没什么|什么都|什么也|不怎么|哪怕|谁都|无论|不管|怎么都|哪里哪里/g;
const WORRY = /担心|害怕|就怕|怕(?:的|就|是|到)|顾虑|吃过亏|头疼|头痛|麻烦|对不上|对不齐|不准|乱套|混了|混在|丢了|漏了|出过(?:事|问题)|不愿意|用不起来|扛不住|最怕/;
/** Sounds like a question or a worry. Good enough to look for an approved answer, not to call a paid model. */
export function asks(text: string): '' | 'question' | 'worry' {
  const t = normalize(text).replace(/[\s，,。.!！；;]+$/u, '');
  if (WORRY.test(t)) return 'worry';
  return ASKS.test(t.replace(NOT_ASKS, '')) ? 'question' : '';
}

/** The same words picked up a second time: by the other microphone, or from the loudspeaker while our own narration plays. */
export function isEcho(text: string, others: string[]): boolean {
  const t = squash(text);
  if (t.length < 4) return false;
  return others.some((o) => { const s = squash(o); return s.length >= 4 && (dice(t, s) >= 0.8 || (s.length > t.length && containment(t, s) >= (t.length >= 10 ? 0.8 : 0.95))); });
}

/** Another number, code or product name on either side, or a negation on one: not the same question however similar it reads. */
function differs(a: string, b: string): boolean {
  const tokens = (s: string) => new Set(normalize(s).match(/[a-z]+\d*|\d+(?:\.\d+)?/g) ?? []), x = tokens(a), y = tokens(b);
  if ([...x].some((w) => !y.has(w)) || [...y].some((w) => !x.has(w))) return true;
  const no = (s: string) => /不能|没有|没法|无法|不会|不了/.test(s.replace(/能不能|会不会|有没有/g, ''));
  return no(a) !== no(b);
}
export function sameQuestion(a: string, b: string): boolean {
  const x = squash(a), y = squash(b);
  return !!x && !!y && (x === y || (dice(x, y) >= 0.7 && !differs(a, b)));
}
