// Writing scripts: from a recording of someone using the software, with narration drafted by a model, or as a shorter version of an
// existing script for another audience. Drafts are always for a person to check; nothing here runs during a demo.
import type { RecordedEvent } from '../browser/types.ts';
import { publicRecording } from '../browser/network.ts';
import type { ChatMessage, LlmClient } from '../llm/types.ts';
import { parseJson } from '../llm/client.ts';
import { allSteps, ScriptSchema, type Action, type DemoScript, type Locator, type Step, type Target } from '../pack/schema.ts';
import type { KnowledgeBase } from '../rag/types.ts';
import { SPEECH_STYLE } from './style.ts';

const relUrl = (url: string, base: string) => { try { const u = new URL(url), b = new URL(base); return u.host === b.host ? u.pathname + u.search + u.hash : url; } catch { return url; } };
/** Address without record numbers, to tell pages apart. */
const pageOf = (url: string) => url.replace(/[?#].*$/, '').replace(/\d{2,}/g, 'N');
const DATA_CHANGE = /保存|提交|确定|确认|删除|新建|新增|添加|下达|投产|报工|完工|审核|审批|发布|生成|入库|出库|过账|作废|导入|save|submit|delete|create|confirm|approve/i;
const CLOSE = /^(关闭|关闭此对话框|×|close|close this dialog)$/i;

const byPosition = (l: string | Locator): boolean => typeof l !== 'string' && (l.nth !== undefined || (!!l.within && byPosition(l.within)));

/** Groups raw operations into steps: opening a page is one, so that it can be seen before anything happens on it; a click ends one;
 *  typing and choosing belong to the click after them. Closing a dialog is no step: the next one begins with it. */
export function fromRecording(events: RecordedEvent[], opts: { id: string; title: string; baseUrl: string }): DemoScript {
  type Draft = { title: string; actions: Action[]; url: string };
  const steps: Draft[] = []; let cur: Draft | null = null, lastClick = -1e9, closing = false;
  const open = (title: string, url: string) => { cur = { title, actions: closing ? [{ do: 'closeDialogs' }] : [], url }; closing = false; steps.push(cur); return cur; };
  for (const original of events) {
    const e = publicRecording(original);
    if (e.kind === 'navigate') {
      const last: Draft | undefined = steps[steps.length - 1];
      if (e.at - lastClick < 2500 && last) { cur = null; last.url = e.url; continue; }     // the click did this
      if (last && last.actions.length === 1 && last.actions[0]!.do === 'goto' && pageOf(last.url) === pageOf(e.url)) { last.actions[0] = { do: 'goto', url: relUrl(e.url, opts.baseUrl) }; last.url = e.url; continue; }
      closing = false; open(e.title || '打开页面', e.url).actions.push({ do: 'goto', url: relUrl(e.url, opts.baseUrl) }); cur = null;
      continue;
    }
    if (!e.target && e.kind !== 'press') continue;
    const name = e.desc?.match(/"(.+?)"/)?.[1] ?? '';
    if ((e.kind === 'click' && CLOSE.test(name)) || (e.kind === 'press' && e.value === 'Escape')) { closing = true; cur = null; lastClick = e.at; continue; }
    const s: Draft = cur ?? open(name || e.title, e.url);
    if (e.kind === 'type') {
      const prev = s.actions[s.actions.length - 1], a: Action = { do: 'type', target: e.target!, text: e.secret ? '{password}' : e.value ?? '', clear: true };
      if (prev?.do === 'type' && JSON.stringify(prev.target) === JSON.stringify(e.target)) s.actions[s.actions.length - 1] = a; else s.actions.push(a);
    } else if (e.kind === 'select') s.actions.push({ do: 'select', target: e.target!, option: e.value ?? '' });
    else if (e.kind === 'press') s.actions.push({ do: 'press', keys: e.value ?? 'Enter' });
    else {
      s.actions.push({ do: 'click', target: e.target!, ...(name.length <= 12 && DATA_CHANGE.test(name) ? { writes: true } : {}) });
      if (name && s.actions.length > 1) s.title = name;
      cur = null; lastClick = e.at;
    }
  }
  const used = steps.filter((s) => s.actions.length);
  if (!used.length) throw new Error('没有录到操作');
  // Changing data, and choosing the record to change, must not fall back to "the third row": when the record is gone, that is another one.
  let choosing = false;
  for (const a of used.flatMap((s) => s.actions).reverse()) {
    if ('writes' in a && a.writes) choosing = true; else if (a.do === 'goto') choosing = false;
    if (!choosing || !('target' in a) || !Array.isArray(a.target)) continue;
    const sure = a.target.filter((l) => !byPosition(l)); if (sure.length) a.target = sure;
  }
  return ScriptSchema.parse({ id: opts.id, title: opts.title, sections: [{ id: 'main', title: opts.title, enter: { url: relUrl(used[0]!.url, opts.baseUrl), actions: [{ do: 'closeDialogs' }] }, steps: used.map((s, i) => ({ id: `s${String(i + 1).padStart(2, '0')}`, title: s.title.slice(0, 40), say: '', timing: 'with', actions: s.actions })) }] });
}

const STYLE = `写讲解词的要求：
- 每步 2 到 4 句，一句话不超过 30 个字；
- 只讲画面上正在发生的事和给出的资料里有的内容，不编数字、不编客户案例、不承诺价格和工期；
- 上一步和这一步要接得上，别每一步都重新开场；
- 不念括号、箭头、网址和字段英文名。
${SPEECH_STYLE}`;
const actionText = (a: Action) => { const t = (x?: Target) => (x ? (Array.isArray(x) ? x : [x]).map((l) => (typeof l === 'string' ? l : l.name || l.text || l.label || l.testid || l.css)).filter(Boolean)[0] : ''); return a.do === 'goto' ? `打开 ${a.url}` : a.do === 'click' ? `点击 ${t(a.target)}` : a.do === 'type' ? `在 ${t(a.target)} 输入 ${a.text}` : a.do === 'select' ? `在 ${t(a.target)} 选择 ${a.option}` : a.do === 'press' ? `按 ${a.keys}` : ''; };

async function ask<T>(llm: LlmClient, messages: ChatMessage[], signal?: AbortSignal, maxTokens = 4000): Promise<T> {
  for (let i = 0; ; i++) {
    const r = await llm.chat(messages, { temperature: 0.4, maxTokens, json: true, signal });
    try { return parseJson<T>(r.text); } catch (e) { if (i) throw new Error('模型返回的内容格式不对，请重试或换一个模型'); }
  }
}
export interface DraftOptions { product: string; audience?: string; kb?: KnowledgeBase | null; onProgress?: (done: number, total: number) => void; signal?: AbortSignal; /** only steps without narration */ onlyEmpty?: boolean }

/** Drafts titles and narration. Steps are sent in order with their neighbours so the talk hangs together. */
export async function draftNarration(script: DemoScript, llm: LlmClient, opts: DraftOptions): Promise<DemoScript> {
  const out = structuredClone(script), list = allSteps(out).filter((f) => !opts.onlyEmpty || !f.step.say), size = 8;
  let before = '';
  for (let i = 0; i < list.length; i += size) {
    const part = list.slice(i, i + size), q = part.map((f) => f.step.title).join(' ');
    const facts = opts.kb ? (await opts.kb.search(q, { topK: 6 })).map((h, k) => `[${k + 1}] ${h.path.join(' › ')}\n${h.text.slice(0, 500)}`).join('\n\n') : '';
    const r = await ask<{ steps: { id: string; title?: string; say: string }[] }>(llm, [
      { role: 'system', content: `你在为软件产品“${opts.product}”写演示讲解词。${opts.audience ? `听众：${opts.audience}。` : ''}\n${STYLE}\n只输出 JSON：{"steps":[{"id":"原来的 id","title":"不超过 12 个字的步骤名","say":"讲解词"}]}` },
      { role: 'user', content: `${before ? `上一步讲到：${before}\n\n` : ''}步骤：\n${part.map((f) => `- id=${f.step.id}；章节：${f.section.title}；现在的名称：${f.step.title}；操作：${f.step.actions.map(actionText).filter(Boolean).join('，') || '只讲解'}`).join('\n')}${facts ? `\n\n产品资料（只能用这里有的事实）：\n${facts}` : '\n\n没有产品资料，只描述看得见的操作。'}` },
    ], opts.signal);
    const got = new Map((r.steps ?? []).map((s) => [String(s.id), s]));
    for (const f of part) { const s = got.get(f.step.id); if (!s?.say) continue; f.step.say = String(s.say).trim(); if (s.title) f.step.title = String(s.title).slice(0, 24); before = f.step.say; }
    opts.onProgress?.(Math.min(list.length, i + size), list.length);
  }
  return ScriptSchema.parse(out);
}

/** A shorter script for one kind of listener, made of steps of an existing one: operations stay as tested, only the words change. */
export async function condense(script: DemoScript, llm: LlmClient, opts: DraftOptions & { id: string; title: string; minutes: number; focus?: string }): Promise<DemoScript> {
  const all = allSteps(script), byId = new Map(all.map((f) => [f.step.id, f]));
  const plan = await ask<{ steps: string[] }>(llm, [
    { role: 'system', content: `你是软件产品“${opts.product}”的售前。从现有演示步骤里挑出适合这次听众的，保持能讲通的先后顺序。只能用给出的 id。只输出 JSON：{"steps":["id"]}` },
    { role: 'user', content: `听众：${opts.audience || '没有说明'}\n重点：${opts.focus || '没有说明'}\n时长：${opts.minutes} 分钟（一步大约 25 到 35 秒，所以选 ${Math.round(opts.minutes * 1.8)} 到 ${Math.round(opts.minutes * 2.4)} 步）\n\n现有步骤：\n${all.map((f) => `${f.step.id}｜${f.section.title}｜${f.step.title}｜${f.step.say.slice(0, 60)}`).join('\n')}` },
  ], opts.signal, 2000);
  const ids = [...new Set(plan.steps ?? [])].filter((id) => byId.has(id));
  if (ids.length < 2) throw new Error('模型没有挑出可用的步骤，请重试或换一个模型');
  const per = Math.max(12, (opts.minutes * 60) / ids.length);
  const sections: DemoScript['sections'] = [];
  for (const id of ids) { const f = byId.get(id)!, last = sections[sections.length - 1]; const step = structuredClone(f.step); if (last?.id === f.section.id) last.steps.push(step); else sections.push({ ...structuredClone(f.section), id: sections.some((s) => s.id === f.section.id) ? `${f.section.id}-${sections.length + 1}` : f.section.id, steps: [step] }); }
  const base = ScriptSchema.parse({ id: opts.id, title: opts.title, audience: opts.audience ?? '', desc: opts.focus ?? '', minutes: opts.minutes, vars: script.vars, sections });
  const flat = allSteps(base), size = 8; let before = '';
  for (let i = 0; i < flat.length; i += size) {
    const part = flat.slice(i, i + size);
    const r = await ask<{ steps: { id: string; say: string }[] }>(llm, [
      { role: 'system', content: `你在把软件产品“${opts.product}”的讲解词改成适合新听众的版本。听众：${opts.audience || '没有说明'}。重点：${opts.focus || '没有说明'}。\n${STYLE}\n事实只能来自原来的讲解词。每步约 ${Math.round(per * 4.3)} 个字。只输出 JSON：{"steps":[{"id":"","say":""}]}` },
      { role: 'user', content: `${i === 0 ? '这是开场，第一步先用一句话说清楚今天看什么。\n' : `上一步讲到：${before}\n`}${i + size >= flat.length ? '最后一步要有一句收尾。\n' : ''}\n${part.map((f) => `id=${f.step.id}；${f.section.title} › ${f.step.title}\n原讲解词：${f.step.say}\n要点：${f.step.points.map((p) => p.text).join('；')}`).join('\n\n')}` },
    ], opts.signal);
    const got = new Map((r.steps ?? []).map((s) => [String(s.id), String(s.say ?? '').trim()]));
    for (const f of part) { const say = got.get(f.step.id); if (say) f.step.say = say; before = f.step.say; }
    opts.onProgress?.(Math.min(flat.length, i + size), flat.length);
  }
  return ScriptSchema.parse(base);
}

export { scriptMinutes } from './minutes.ts';

/** Puts a found locator in front of the old ones, so the script tries the new place first and still knows the old one. */
export function applyHeal(script: DemoScript, stepId: string, actionIndex: number, suggestion: Target): DemoScript {
  const out = structuredClone(script), a = allSteps(out).find((f) => f.step.id === stepId)?.step.actions[actionIndex] as (Action & { target?: Target }) | undefined;
  if (!a?.target) throw new Error('脚本已经改过，找不到这个操作');
  a.target = [...(Array.isArray(suggestion) ? suggestion : [suggestion]), ...(Array.isArray(a.target) ? a.target : [a.target])];
  return ScriptSchema.parse(out);
}
export type { Step };
