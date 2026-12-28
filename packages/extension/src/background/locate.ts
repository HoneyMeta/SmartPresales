// Finding an element across all frames, and evaluating conditions.
import type { CheckResult } from '../../../core/src/browser/types.ts';
import { displayUrl, redactEntry } from '../../../core/src/browser/network.ts';
import { type Condition, type Leaf, type LeafReply, type QueryHit, type Target, toLocators } from '../shared/messages.ts';
import type { Demo } from './demo.ts';
import type { Frame, Frames } from './frames.ts';
import { Fail, sleep } from './state.ts';

/** Set when the client cancels; long waits look at it. */
export interface Signal { cancelled: boolean }
export const live = (s: Signal) => { if (s.cancelled) throw new Fail('cancelled', '已取消'); };

export interface Hit { f: Frame; hit: QueryHit }
/** A later entry of the target list is only a substitute: the first ones get this long to turn up while the page is still drawing. */
const SUBSTITUTE_MS = 400;

/** 按钮“报工”, for messages about something that was not found */
export function sayTarget(t: Target): string {
  const l = toLocators(t)[0]!;
  const what = l.name ?? l.text ?? l.label ?? l.placeholder ?? l.testid ?? l.css ?? l.xpath ?? l.role ?? '';
  const inside = l.within ? `（在“${l.within.name ?? l.within.text ?? l.within.testid ?? l.within.css ?? l.within.role}”里）` : '';
  return `“${what}”${inside}`;
}

export async function locate(frames: Frames, target: Target, timeout: number, sig: Signal): Promise<Hit> {
  const locs = toLocators(target);
  const until = Date.now() + timeout;
  let hidden = '', substitute = 0, first = true;
  for (;;) {
    live(sig);
    const list = frames.list();
    const wait = first ? 0 : Math.max(0, Math.min(list.length > 1 ? 150 : 400, until - Date.now()));
    first = false;
    const got = await Promise.all(list.map((f) => f.call('query', { locs, wait }, wait + 5000).then((r) => ({ f, r }), (e: Error) => { if (e instanceof Fail && e.code === 'timeout' && f.id === 0) throw e; return null; })));
    const found: Hit[] = [];
    for (const g of got) {
      if (!g) continue;
      if (g.r.error) throw new Fail('error', g.r.error);
      if (g.r.hit) found.push({ f: g.f, hit: g.r.hit });
      else if (g.r.hidden) hidden ||= g.r.hidden;
      // `within` named an iframe: only the frame inside it may answer.
      for (const d of g.r.frames ?? []) {
        const inner = frames.byKey(d.key);
        const r = await inner?.call('query', { locs: [d.loc], wait: 0 }).catch(() => null);
        if (inner && r?.hit) found.push({ f: inner, hit: { ...r.hit, index: d.index } });
      }
    }
    const best = found.sort((a, b) => a.hit.index - b.hit.index || Number(a.hit.covered) - Number(b.hit.covered) || a.f.id - b.f.id)[0];
    if (best) {
      if (best.hit.index === 0) return best;
      substitute ||= Date.now();
      if (Date.now() - substitute >= SUBSTITUTE_MS || Date.now() >= until) return best;
    } else substitute = 0;
    if (Date.now() >= until) throw hidden ? new Fail('not_visible', `${sayTarget(target)}在页面上但看不见`) : new Fail('not_found', `页面上找不到${sayTarget(target)}`);
    if (best || !list.length || list.length > 1) await sleep(50);
  }
}

// ───────────── conditions ─────────────
interface Node_ { leaves: Leaf[]; judge: (r: LeafReply[], url: string) => string[] }

/** Splits a condition into questions for the page, and a function that lists in Chinese what is not met. */
function compile(c: Condition): Node_ {
  const leaves: Leaf[] = [];
  const judges: ((r: LeafReply[], url: string) => string[])[] = [];
  const leaf = (l: Leaf, f: (r: LeafReply) => string | null) => { const i = leaves.push(l) - 1; judges.push((r) => { const x = r[i]!; const m = x.error ?? f(x); return m ? [m] : []; }); };
  const sub = (d: Condition) => {
    const n = compile(d), at = leaves.length;
    leaves.push(...n.leaves);
    return (r: LeafReply[], url: string) => n.judge(r.slice(at, at + n.leaves.length), url);
  };
  if (c.visible !== undefined) leaf({ k: 'visible', locs: toLocators(c.visible) }, (r) => (r.ok ? null : `没有看到${sayTarget(c.visible!)}`));
  if (c.hidden !== undefined) leaf({ k: 'visible', locs: toLocators(c.hidden) }, (r) => (r.ok ? `${sayTarget(c.hidden!)}还在页面上` : null));
  if (c.text !== undefined) leaf({ k: 'text', text: c.text }, (r) => (r.ok ? null : `页面上没有“${c.text}”`));
  if (c.url !== undefined) judges.push((_r, url) => (urlFits(url, c.url!) ? [] : [`当前地址是 ${displayUrl(url)}，不符合“${redactEntry(c.url!)}”`]));
  if (c.value) {
    const { target, equals, contains } = c.value;
    leaf({ k: 'value', locs: toLocators(target) }, (r) => {
      if (!r.ok || r.value === null || r.value === undefined) return `没有看到${sayTarget(target)}`;
      const v = r.value.trim();
      if (equals !== undefined && v !== equals.trim()) return `${sayTarget(target)}的值是“${v}”，应为“${equals}”`;
      if (contains !== undefined && !v.includes(contains.trim())) return `${sayTarget(target)}的值是“${v}”，里面没有“${contains}”`;
      return null;
    });
  }
  if (c.all) for (const d of c.all) judges.push(sub(d));
  if (c.any) {
    const subs = c.any.map(sub);
    judges.push((r, url) => { const m = subs.map((s) => s(r, url)); return !m.length || m.some((x) => !x.length) ? [] : [`以下条件一条也没满足：${m.map((x) => x.join('，')).join('；')}`]; });
  }
  if (c.not) { const s = sub(c.not); judges.push((r, url) => (s(r, url).length ? [] : [`不该出现的情况出现了：${sayCondition(c.not!)}`])); }
  return { leaves, judge: (r, url) => judges.flatMap((j) => j(r, url)) };
}
function urlFits(url: string, want: string): boolean {
  const re = /^\/(.+)\/([a-z]*)$/.exec(want);
  // "/orders/" is a path as well as a pattern; as a pattern it matches the same addresses.
  if (re) { try { return new RegExp(re[1]!, re[2]).test(url); } catch { /* a path after all */ } }
  return url.includes(want) || decodeURI_(url).includes(want);
}
const decodeURI_ = (u: string) => { try { return decodeURI(u); } catch { return u; } };
export function sayCondition(c: Condition): string {
  const out: string[] = [];
  if (c.visible !== undefined) out.push(`看到${sayTarget(c.visible)}`);
  if (c.hidden !== undefined) out.push(`看不到${sayTarget(c.hidden)}`);
  if (c.text !== undefined) out.push(`页面上有“${c.text}”`);
  if (c.url !== undefined) out.push(`地址符合“${c.url}”`);
  if (c.value) out.push(`${sayTarget(c.value.target)}的值${c.value.equals !== undefined ? `是“${c.value.equals}”` : `包含“${c.value.contains ?? ''}”`}`);
  if (c.all) out.push(...c.all.map(sayCondition));
  if (c.any) out.push(`（${c.any.map(sayCondition).join(' 或 ')}）`);
  if (c.not) out.push(`不满足：${sayCondition(c.not)}`);
  return out.join('，') || '（空条件）';
}

/** Questions whose `within` names an iframe are passed on to the frame inside it. */
async function inner(frames: Frames, leaves: Leaf[], replies: LeafReply[]): Promise<LeafReply[]> {
  return Promise.all(replies.map(async (r, i) => {
    const l = leaves[i]!;
    if (!r.frames || l.k === 'text') return r;
    for (const d of r.frames) {
      const got = await frames.byKey(d.key)?.call('leaves', { items: [{ k: l.k, locs: [d.loc] }] }, 5000).catch(() => null);
      if (got?.[0]?.ok) return got[0];
    }
    return { ok: false };
  }));
}

export async function check(frames: Frames, demo: Demo, cond: Condition, timeout: number, sig: Signal): Promise<CheckResult> {
  const { leaves, judge } = compile(cond);
  const until = Date.now() + timeout;
  for (;;) {
    live(sig);
    const tab = await demo.need();
    const list = frames.list();
    let wrong: string[] = ['页面还没有加载完'];
    // Without the top frame nothing can be said, least of all that something is hidden.
    if (frames.top?.parsed || (!leaves.length && tab.status === 'complete')) {
      const got = leaves.length ? await Promise.all(list.map((f) => f.call('leaves', { items: leaves }, 5000).then((r) => inner(frames, leaves, r), (e: Error) => (f.id === 0 ? e : null)))) : [];
      const failed = got.find((g) => g instanceof Error);
      if (failed) wrong = [failed.message];
      else {
        const replies = got.filter((g): g is LeafReply[] => Array.isArray(g));
        // Shown in any frame means shown; a locator error in one is the same in all.
        const merged = leaves.map((_, i) => replies.map((r) => r[i]!).find((x) => x.ok) ?? replies[0]?.[i] ?? { ok: false });
        wrong = judge(merged, tab.url ?? '');
      }
    }
    if (!wrong.length) return { ok: true, detail: `已满足：${sayCondition(cond)}` };
    const left = until - Date.now();
    if (left <= 0) return { ok: false, detail: wrong.join('；') };
    const top = frames.top;
    if (top) await top.call('changed', { ms: Math.min(120, left) }, 3000).catch(() => sleep(50)); else await sleep(50);
  }
}
