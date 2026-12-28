// Performs scripted actions with the rules that make a live demo survivable: variables, one retry, a model that may only look for
// a moved element, and never repeating an operation that changes data.
import type { ActResult, BrowserDriver, Found } from '../browser/types.ts';
import { redactEntry, remoteSite, timed } from '../browser/network.ts';
import { ApiError, type LlmClient } from '../llm/types.ts';
import { parseJson } from '../llm/client.ts';
import { toLocators, type Action, type Condition, type PackManifest, type Step, type Target } from '../pack/schema.ts';

export type Vars = Record<string, string>;
export const builtinVars = (d = new Date()): Vars => {
  const p = (n: number) => String(n).padStart(2, '0'), day = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  return { today: day, now: `${day} ${p(d.getHours())}:${p(d.getMinutes())}`, time: `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`, year: String(d.getFullYear()) };
};
/** {name} replaced where known. Unknown names are returned so an address with a hole in it is never opened. */
export function fill(s: string, vars: Vars): { text: string; missing: string[] } {
  const missing: string[] = [];
  const text = s.replace(/\{([A-Za-z_]\w*)\}/g, (m, k: string) => { if (vars[k] === undefined) { missing.push(k); return m; } return vars[k]!; });
  return { text, missing };
}
function fillDeep<T>(x: T, vars: Vars, missing: string[]): T {
  if (typeof x === 'string') { const r = fill(x, vars); missing.push(...r.missing); return r.text as T; }
  if (Array.isArray(x)) return x.map((y) => fillDeep(y, vars, missing)) as T;
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === 'save' ? v : fillDeep(v, vars, missing)])) as T;
  return x;
}

/** A target with its variables filled in; null when one is not known. */
export const fillTarget = <T extends Target>(t: T, vars: Vars): T | null => { const missing: string[] = [], r = fillDeep(t, vars, missing); return missing.length ? null : r; };
/** An optional action that failed counts as done for the script. This tells whether it really was. */
export const done = (r: ActResult) => r.ok && !r.message?.startsWith('已忽略');

export interface Healed { ref: string; desc: string; /** locator to put into the script */ suggestion: Target }
/**
 * Asks a model where a moved element is now. It may only point at an element that is on the page; what to do with it stays as
 * scripted. Returns null when unsure.
 */
export async function findWithModel(browser: BrowserDriver, llm: LlmClient, step: Pick<Step, 'title' | 'say'>, action: Action & { target?: Target }, signal?: AbortSignal): Promise<Healed | null> {
  const page = await browser.snapshot({ maxChars: 14000 });
  const snap = { title: redactEntry(page.title), tree: redactEntry(page.tree) };
  const want = redactEntry(toLocators(action.target!).map((l) => JSON.stringify(l)).join(' 或 '));
  const r = await llm.chat([
    { role: 'system', content: '你在帮一个网页演示程序找元素。脚本里写的定位方式失效了，你要在页面结构里找出它原来指的是哪个元素。只能从带 [ref=eN] 的元素里选；拿不准就回答 null，不要猜。只输出 JSON：{"ref":"e12"或null,"role":"元素角色","name":"元素上显示的文字","sure":0到1}' },
    { role: 'user', content: `这一步：${step.title}\n讲解词：${step.say.slice(0, 200)}\n要做的操作：${({ click: '点击', type: '输入文字', select: '选择下拉项', hover: '鼠标移上去', highlight: '圈出来讲解', scroll: '滚动到它' } as Record<string, string>)[action.do] ?? action.do}\n原来的定位方式：${want}\n\n页面：${snap.title}\n${snap.tree}` },
  ], { temperature: 0, maxTokens: 300, json: true, signal });
  const j = parseJson<{ ref: string | null; role?: string; name?: string; sure?: number }>(r.text);
  const ref = j.ref && String(j.ref).replace(/^\[?ref=|\]$/g, '');
  if (!ref || (j.sure ?? 0) < 0.6) return null;
  const line = snap.tree.split('\n').find((l) => l.includes(`[ref=${ref}]`));
  if (!line) return null;                                       // made up
  const name = j.name?.trim();
  return { ref, desc: line.trim().slice(0, 120), suggestion: name ? { ...(j.role ? { role: j.role } : {}), name } : { text: line.replace(/\[.*?\]/g, '').trim().slice(0, 40) } };
}

export interface PerformContext {
  browser: BrowserDriver;
  manifest: PackManifest;
  baseUrl: string;
  vars: Vars;
  llm: LlmClient | null;
  /** operations that changed data and must not run again in this session, as "<step>#<index>" */
  doneWrites: Set<string>;
  signal: AbortSignal;
  /** waits while the demo is paused */
  gate: () => Promise<void>;
  onHeal?: (h: Healed, stepId: string, index: number) => void;
  animate?: boolean;
}
export interface Performed extends ActResult { skipped?: 'condition' | 'done-before'; healed?: boolean; ms: number }

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((r) => { const t = setTimeout(done, ms); function done() { clearTimeout(t); signal?.removeEventListener('abort', done); r(); } signal?.addEventListener('abort', done, { once: true }); });
/** Waits for the browser to come back after the extension's service worker or the network hiccuped. */
async function reconnected(b: BrowserDriver, ms: number, signal: AbortSignal) {
  for (let t = 0; t < ms && !signal.aborted; t += 200) { if (b.status().connected) return true; await sleep(Math.min(200, ms - t), signal); }
  return !signal.aborted && b.status().connected;
}

/** Use only the script's own expected result, never an arbitrary change to the DOM.
 * An assertion already true before a write is not evidence that this save succeeded. */
function expectedAfter(step: Step, index: number, vars: Vars): Condition | undefined {
  if (index < 0) return;
  const rest = step.actions.slice(index + 1);
  const next = rest.find((a) => !['highlight', 'unhighlight', 'scroll'].includes(a.do));
  const expected = next?.do === 'wait' && !next.optional && next.for ? next.for : !next ? step.check : undefined;
  if (!expected) return;
  const missing: string[] = [], result = fillDeep(expected, vars, missing);
  return missing.length ? undefined : result;
}

function presentable<T extends ActResult>(r: T): T {
  return { ...r, ...(r.desc && { desc: redactEntry(r.desc) }), ...(r.message && { message: redactEntry(r.message) }) };
}

export async function perform(ctx: PerformContext, step: Step, index: number, raw: Action): Promise<Performed> {
  const t0 = performance.now(), end = (r: ActResult & Partial<Performed>): Performed => ({ ...presentable(r), ms: Math.round(performance.now() - t0) });
  await ctx.gate();
  if (ctx.signal.aborted) return end({ ok: false, code: 'cancelled' });
  const id = `${step.id}#${index}`;
  if (raw.writes && ctx.doneWrites.has(id)) return end({ ok: true, skipped: 'done-before' });
  const pending = id + '?pending';
  const unconfirmed = () => end({ ok: false, code: 'unconfirmed', message: '提交结果还不能确认，已停止重复操作。请先核对页面或单据状态。' });
  if (raw.writes && ctx.doneWrites.has(pending)) return unconfirmed();

  const missing: string[] = [];
  let action = fillDeep(raw, ctx.vars, missing);
  if (missing.length) return end({ ok: false, code: 'missing_var', message: `没有取到 ${[...new Set(missing)].join('、')}` });
  if (action.if && !(await ctx.browser.check(action.if, { timeout: 0 })).ok) return end({ ok: true, skipped: 'condition' });
  if (action.unless && (await ctx.browser.check(action.unless, { timeout: 0 })).ok) return end({ ok: true, skipped: 'condition' });
  if (action.do === 'goto' || action.do === 'fetch') action = { ...action, url: new URL(action.url, ctx.baseUrl).href };
  action = timed(action, ctx.baseUrl);
  // the others wait behind it, and a ring that comes late is around the wrong thing
  if (action.do === 'highlight' && action.optional) action = { timeout: 4000, ...action };
  // later steps need the record this looks up: a slow server gets more time than a button does
  if (action.do === 'fetch') action = { timeout: 15_000, ...action, ...(ctx.manifest.apiAuth ? { auth: ctx.manifest.apiAuth } : {}) };

  const act = (ref?: string) => ctx.browser.act(action, { animate: ctx.animate ?? true, ...(ref ? { ref } : {}) });
  const proof = raw.writes ? expectedAfter(step, index, ctx.vars) : undefined;
  const fresh = proof && !(await ctx.browser.check(proof, { timeout: 0 })).ok;
  if (ctx.signal.aborted) return end({ ok: false, code: 'cancelled' });
  if (raw.writes) {
    // A pause, seek or second trigger may have overlapped the asynchronous checks above.
    if (ctx.doneWrites.has(id)) return end({ ok: true, skipped: 'done-before' });
    if (ctx.doneWrites.has(pending)) return unconfirmed();
    ctx.doneWrites.add(pending);
  }
  const deadline = raw.timeout === undefined ? Infinity : performance.now() + raw.timeout;
  const remaining = (max: number) => Math.min(max, Math.max(0, Math.floor(deadline - performance.now())));
  let r = await act(), healed = false;
  if (!r.ok && r.code === 'disconnected' && (!action.writes || (proof && fresh)) && (await reconnected(ctx.browser, remaining(15000), ctx.signal))) {
    // whether a data-changing click went through before the connection broke is unknown: do not click twice
    if (!action.writes && remaining(1)) r = await act();
  }
  if (raw.writes) {
    if (['timeout', 'error', 'disconnected', 'cancelled', 'page_error', 'unconfirmed'].includes(r.code ?? '')) {
      if (ctx.signal.aborted) return end({ ok: false, code: 'cancelled' });
      const timeout = remaining(remoteSite(ctx.baseUrl) ? 12_000 : 3000);
      if (!proof || !fresh || !ctx.browser.status().connected || !(await ctx.browser.check(proof, { timeout })).ok) return unconfirmed();
      r = { ok: true, desc: '页面已显示预期结果，未重复提交' };
    }
    ctx.doneWrites.delete(pending);
  }
  if (!r.ok && r.code === 'covered' && !ctx.signal.aborted && !action.writes) {
    await ctx.browser.act({ do: 'closeDialogs' });
    if (ctx.signal.aborted) return end({ ok: false, code: 'cancelled' });
    r = await act();
  }
  if (!r.ok && ['not_found', 'not_visible', 'timeout'].includes(r.code ?? '') && 'target' in action && action.target && !action.writes && !action.optional && ctx.llm && !ctx.signal.aborted) {
    try {
      const h = await findWithModel(ctx.browser, ctx.llm, step, action, AbortSignal.any([ctx.signal, AbortSignal.timeout(12000)]));
      if (h && !ctx.signal.aborted) { r = await act(h.ref); healed = r.ok; if (r.ok) ctx.onHeal?.(h, step.id, index); }
    } catch (e) { if (!(e instanceof ApiError) && !(e instanceof Error)) throw e; /* the model is a bonus; the original failure is reported */ }
  }
  if (r.ok) { if (raw.writes && done(r)) ctx.doneWrites.add(id); if (r.vars) Object.assign(ctx.vars, r.vars); }
  return end({ ...r, healed });
}

/** Text of a condition for messages. */
export const describe = (c: Condition): string => [c.visible && '页面上出现指定内容', c.hidden && '指定内容消失', c.text && `出现文字“${c.text}”`, c.url && `地址包含“${c.url}”`, c.value && '输入框的值正确', c.all?.map(describe).join('，并且'), c.any?.map(describe).join('，或者'), c.not && `不满足：${describe(c.not)}`].filter(Boolean).join('，');
export type { Found };

/** Goes to a page, in a new demo tab when there is none yet or the previous one was closed. */
export async function openPage(browser: BrowserDriver, url: string): Promise<ActResult> {
  const r = await browser.navigate(url, remoteSite(url) ? { timeout: 45_000 } : undefined);
  if (r.ok || r.code !== 'no_tab') return presentable(r);
  try { await browser.openTab(url); return { ok: true }; } catch (e) { return { ok: false, code: (e as { code?: string }).code ?? 'error', message: redactEntry((e as Error).message) }; }
}
