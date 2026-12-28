// Performs script actions: find → bring into view → move the drawn cursor there → send the input → see what came of it.
//
// Input goes through the debugger (real mouse and keyboard events) where that is attached, and is made in the page otherwise. Both ways
// share everything up to the last step, so a script behaves the same in the demo window and in the user's own Chrome.
import { hostAllowed } from '../../../core/src/browser/protocol.ts';
import { displayUrl, redactEntry } from '../../../core/src/browser/network.ts';
import type { ActResult } from '../../../core/src/browser/types.ts';
import { parseKeys } from '../shared/keys.ts';
import type { Action, Condition, HighlightSpec, Point, Target } from '../shared/messages.ts';
import type { Debug } from './debug.ts';
import type { Demo } from './demo.ts';
import { type Frame, type Frames, Gone } from './frames.ts';
import { check, type Hit, live, locate, type Signal } from './locate.ts';
import { Fail, save, sleep, state } from './state.ts';

export const DEFAULT_TIMEOUT = 8000;
type Of<K extends Action['do']> = Extract<Action, { do: K }>;
interface Aimed { hit: Hit; at: Point; top: Point }

export class Actions {
  private readonly frames: Frames;
  private readonly debug: Debug;
  private readonly demo: Demo;
  private readonly highlighter: (h: HighlightSpec | null, hit?: Hit) => Promise<boolean>;
  /** one action at a time: two cursors cannot be in two places */
  private queue: Promise<unknown> = Promise.resolve();
  private readonly running = new Set<Signal>();

  constructor(frames: Frames, debug: Debug, demo: Demo, highlighter: (h: HighlightSpec | null, hit?: Hit) => Promise<boolean>) {
    this.frames = frames; this.debug = debug; this.demo = demo; this.highlighter = highlighter;
  }
  signal(): Signal & { done(): void } {
    const s: Signal = { cancelled: false };
    this.running.add(s);
    return Object.assign(s, { done: () => { this.running.delete(s); } });
  }
  cancel() {
    for (const s of this.running) s.cancelled = true;
    void this.frames.everywhere('cancelWaits', {}, 1000).catch(() => {});
  }

  act(action: Action, ref: string | undefined, animate: boolean): Promise<ActResult> {
    const sig = this.signal();
    const run = async (): Promise<ActResult> => {
      try {
        live(sig);
        const r = await this.guarded(action, ref, animate, sig);
        return !r.ok && action.optional && !action.writes ? { ...r, ok: true, message: `已忽略：${r.message ?? r.code ?? ''}` } : r;
      } catch (e) {
        const r: ActResult = { ok: false, code: e instanceof Fail ? (e.code === 'stale' ? 'not_found' : e.code) : e instanceof Gone ? 'timeout' : 'error', message: redactEntry((e as Error).message) };
        return action.optional && !action.writes && r.code !== 'cancelled' ? { ...r, ok: true, message: `已忽略：${r.message}` } : r;
      } finally { sig.done(); this.unfocus(); }
    };
    // Waiting and highlighting do not touch the page and may run beside a click.
    if (action.do === 'wait' || action.do === 'highlight' || action.do === 'unhighlight') return run();
    const p = this.queue.then(run);
    this.queue = p;
    return p;
  }

  private focusTimer: ReturnType<typeof setTimeout> | undefined;
  /** The subtitle moved out of the way of the element; a moment after the action it may go back. */
  private unfocus() {
    clearTimeout(this.focusTimer);
    this.focusTimer = setTimeout(() => { this.frames.top?.call('focusRect', { rect: null }).catch(() => {}); }, 1200);
  }

  private async guarded(a: Action, ref: string | undefined, animate: boolean, sig: Signal): Promise<ActResult> {
    const until = Date.now() + (a.timeout ?? (a.do === 'goto' ? 30_000 : DEFAULT_TIMEOUT));
    if (a.do !== 'goto') {
      const off = this.demo.outside(await this.demo.need());
      if (off) return off;
      if (a.do !== 'wait' && a.do !== 'unhighlight') { const e = await this.demo.ready(until, -1, undefined, sig); if (e) return e; }
    }
    for (const [cond, want] of [[a.if, true], [a.unless, false]] as const) if (cond && (await this.holds(cond, sig)) !== want) return { ok: true, desc: '条件不符，跳过' };
    if (a.do !== 'wait' && a.do !== 'highlight' && a.do !== 'unhighlight' && a.do !== 'fetch') { await this.demo.show(); this.demo.begin(); }

    switch (a.do) {
      case 'goto': return this.demo.navigate(a.url, Math.max(1, until - Date.now()), sig);
      case 'click': return this.leaving(until, sig, () => this.click(a, ref, until, animate, sig));
      case 'type': return this.leaving(until, sig, () => this.type(a, ref, until, animate, sig), !!a.enter);
      case 'select': return this.leaving(until, sig, () => this.select(a, ref, until, animate, sig));
      case 'press': return this.leaving(until, sig, () => this.press(a.keys, until, sig, undefined, a.writes));
      case 'hover': {
        const p = await this.aim(a.target, ref, until, animate, sig, false);
        await this.approach(p);
        return { ok: true, desc: p.hit.hit.desc };
      }
      case 'scroll': return this.scroll(a, ref, until, animate, sig);
      case 'highlight': {
        const hit = await this.find(a.target, ref, until, sig);
        const ok = await this.highlighter({ target: a.target, caption: a.caption, style: a.style }, hit);
        return ok ? { ok, desc: hit.hit.desc } : { ok, code: 'not_visible', message: '要高亮的内容现在看不见' };
      }
      case 'unhighlight': await this.highlighter(null); return { ok: true };
      case 'closeDialogs': return this.leaving(until, sig, () => this.closeDialogs(animate), false);
      case 'wait': {
        if (a.ms !== undefined) for (const end = Date.now() + a.ms; Date.now() < end;) { live(sig); await sleep(Math.min(100, end - Date.now())); }
        if (!a.for) return { ok: true };
        const r = await check(this.frames, this.demo, a.for, Math.max(0, (a.timeout ?? DEFAULT_TIMEOUT)), sig);
        return r.ok ? { ok: true, desc: r.detail } : { ok: false, code: 'timeout', message: `等了 ${Math.round((a.timeout ?? DEFAULT_TIMEOUT) / 100) / 10} 秒，${r.detail}` };
      }
      case 'fetch': return this.fetch(a, until, sig);
    }
  }
  /** One look, once the page has stopped changing: "if" means now, not eventually. */
  private async holds(c: Condition, sig: Signal): Promise<boolean> {
    await this.frames.top?.call('settled', { quiet: 120, max: 600 }, 2000).catch(() => {});
    return (await check(this.frames, this.demo, c, 0, sig)).ok;
  }
  /** For actions that may lead to another page: waits for it and makes sure the demo has not left the allowed hosts. */
  private async leaving(until: number, sig: Signal, run: () => Promise<ActResult>, redraw = true): Promise<ActResult> {
    const doc = this.frames.top?.doc, from = (await this.demo.need()).url;
    let r: ActResult;
    try { r = await run(); } catch (e) {
      // Leaving the page in the middle of a click is what the click was for.
      if (!(e instanceof Gone && e.going)) throw e;
      r = { ok: true };
    }
    const after = await this.demo.settle(doc, from, until, sig, redraw && r.ok);
    return r.ok && after ? { ...after, desc: r.desc } : r;
  }

  // ───────────── finding and aiming ─────────────
  async find(target: Target, ref: string | undefined, until: number, sig: Signal): Promise<Hit> {
    if (ref === undefined) return locate(this.frames, target, Math.max(0, until - Date.now()), sig);
    const f = this.frames.byRef(ref);
    const d = f && await f.call('describe', { ref });
    if (!f || !d) throw new Fail('not_found', '这个元素已经不在页面上');
    return { f, hit: { index: 0, ref, rect: d.rect, desc: d.desc, count: 1, covered: false } };
  }
  /** Finds the element, gets it ready and moves the drawn cursor onto it. */
  private async aim(target: Target, ref: string | undefined, until: number, animate: boolean, sig: Signal, enabled = true): Promise<Aimed> {
    let last: Fail = new Fail('not_found', '页面上找不到这个元素'), before = '';
    for (;;) {
      live(sig);
      const hit = await this.find(target, ref, until, sig);
      const sure = hit.hit.ref === before;
      before = hit.hit.ref;
      try { return await this.aimAt(hit, until, animate, sig, enabled, sure); } catch (e) {
        // Lists are drawn anew all the time; look again for as long as there is time.
        if (e instanceof Gone || (e instanceof Fail && e.code === 'stale' && ref === undefined)) last = new Fail('not_found', '元素一直在变化，没能操作到');
        else throw e instanceof Fail && e.code === 'stale' ? new Fail('not_found', '这个元素已经不在页面上') : e;
      }
      if (Date.now() >= until) throw last;
      await sleep(40);
    }
  }
  private async aimAt(hit: Hit, until: number, animate: boolean, sig: Signal, enabled: boolean, sure = false): Promise<Aimed> {
    const { f } = hit, { ref } = hit.hit;
    let why: Fail | null = null;
    for (;;) {
      live(sig);
      const left = Math.max(300, until - Date.now());
      const p = await f.call('prepare', { ref, timeout: left, enabled, animate, sure }, left + 5000);
      live(sig);
      if (!p.ok) throw new Fail(p.code!, p.message ?? '');
      let top = await this.frames.toTop(f, p, true);
      const canvas = this.frames.top;
      if (!canvas) throw new Gone(false);
      const rect = await this.frames.rectToTop(f, p.rect);
      clearTimeout(this.focusTimer);
      await canvas.call('focusRect', { rect });
      await canvas.call('cursor', { x: top.x, y: top.y, animate }, 5000);
      let at: Point = p;
      // The page may have moved on while the cursor was travelling.
      for (let i = 0; i < 3; i++) {
        const now = await f.call('aim', { ref });
        if (!now.ok) { if (now.code === 'stale') throw new Fail('stale', ''); why = new Fail(now.code!, now.message ?? ''); break; }
        why = null;
        const next = await this.frames.toTop(f, now, false);
        const off = Math.hypot(next.x - top.x, next.y - top.y);
        at = now;
        top = next;
        if (off < 2) break;
        await canvas.call('cursor', { x: next.x, y: next.y, animate: animate && off > 30 && i === 0 }, 5000);
      }
      if (!why && !top.clear) why = new Fail('covered', `${hit.hit.desc} 所在的内嵌页面被别的内容挡住了`);
      if (!why) { state.cursor = { x: top.x, y: top.y }; save(); return { hit, at, top }; }
      if (Date.now() >= until) throw why;
      await sleep(80);
    }
  }
  /**
   * Moves the pointer onto the element. That alone can change the page (a menu opened by the last hover closes, a row grows), so it looks
   * again where the element is now and follows it. True when the real mouse was moved.
   */
  private async approach(p: Aimed): Promise<boolean> {
    let real = this.real();
    for (let i = 0; i < 4; i++) {
      if (real) real = await this.withGuard(1500, async () => { if (i === 0) await this.debug.mouseMove(p.top.x - 3, p.top.y - 1); await this.debug.mouseMove(p.top.x, p.top.y); }).then(() => true, () => false);
      if (!real) await p.hit.f.call('hover', { ref: p.hit.hit.ref, ...p.at });
      const now = await p.hit.f.call('aim', { ref: p.hit.hit.ref });
      if (!now.ok) break;
      const next = await this.frames.toTop(p.hit.f, now, false);
      const off = Math.hypot(next.x - p.top.x, next.y - p.top.y);
      if (off < 2) break;
      p.at = now;
      p.top = next;
      await this.frames.top?.call('cursor', { x: next.x, y: next.y, animate: off > 30 }, 5000);
    }
    state.cursor = { x: p.top.x, y: p.top.y };
    return real;
  }
  private ripple(p: Point, count: number) { this.frames.top?.call('ripple', { ...p, count }).catch(() => {}); }

  /** While this runs, trusted events in the page are ours. */
  /** Real mouse and keyboard, in the demo window only: a recording in the user's own Chrome must not change how pages are worked with. */
  private real() { return this.demo.managed() && this.debug.on(state.tab); }
  private async withGuard<T>(ms: number, run: () => Promise<T>): Promise<T> {
    await this.frames.everywhere('guard', { ms }, 1000);
    try { return await run(); } finally { void this.frames.everywhere('guard', { ms: 0 }, 1000); }
  }

  // ───────────── click ─────────────
  private async clickAimed(p: Aimed, count: number, button: 'left' | 'right', sig: Signal, writes = false): Promise<void> {
    const { f, hit } = p.hit;
    if (this.real()) {
      await this.approach(p);
      const sent = await this.withGuard(20_000, async () => {
        live(sig);
        try {
          this.ripple(p.top, count);
          await this.debug.mouseClick(p.top.x, p.top.y, count, button);
        } catch (e) {
          // No answer after the press usually means that the click is still being worked on; pressing again would do it twice.
          return writes || (e instanceof Fail && e.code === 'timeout') ? 'unsure' : 'failed';
        }
        return 'sent';
      });
      if (sent === 'unsure') throw new Fail('timeout', '点击以后页面没有响应');
      if (sent === 'sent') {
        const l = await f.call('landed', { ref: hit.ref }, 3000).catch(() => ({ at: 'target' as const, desc: '' }));
        if (l.at === 'target') return;
        // The list was drawn anew under the pointer and the twin of our element got the click.
        if (l.at === 'elsewhere') { if (l.desc && hit.desc.startsWith(l.desc)) return; throw new Fail(writes ? 'unconfirmed' : 'covered', `点击 ${hit.desc} 时，页面变化，点到了 ${l.desc}`); }
        const others = await this.frames.everywhere('landed', { ref: hit.ref }, 1000);
        if (others.some((o) => o.r.at !== 'nowhere')) throw new Fail(writes ? 'unconfirmed' : 'covered', `点击 ${hit.desc} 时，点到了别的内容`);
      }
      if (writes) throw new Fail('unconfirmed', '未能确认点击结果');
      // The click arrived nowhere: the debugger was cut off. Make it in the page instead.
    } else { await this.approach(p); this.ripple(p.top, count); }
    live(sig);
    const r = await f.call('click', { ref: hit.ref, ...p.at, count, button }, 15_000);
    if (r.openTab) await this.demo.openLink(r.openTab);
  }
  private async click(a: Of<'click'>, ref: string | undefined, until: number, animate: boolean, sig: Signal): Promise<ActResult> {
    for (;;) {
      const p = await this.aim(a.target, ref, until, animate, sig);
      live(sig);
      try { await this.clickAimed(p, a.count ?? 1, a.button ?? 'left', sig, a.writes); return { ok: true, desc: p.hit.hit.desc }; }
      // Drawn anew when the pointer came onto it: nothing has been pressed yet, so it may be looked for again.
      catch (e) { if (!(e instanceof Fail && e.code === 'stale') || ref !== undefined || Date.now() >= until) throw e; }
      await sleep(40);
    }
  }

  // ───────────── type ─────────────
  private async type(a: Of<'type'>, ref: string | undefined, until: number, animate: boolean, sig: Signal): Promise<ActResult> {
    const p = await this.aim(a.target, ref, until, animate, sig);
    const { f, hit } = p.hit;
    await this.clickAimed(p, 1, 'left', sig, a.writes);
    await sleep(30);
    const e = await f.call('edit', { ref: hit.ref, clear: a.clear ?? false });
    if ('code' in e) return { ok: false, code: e.code === 'stale' ? 'not_found' : e.code, message: e.message };
    const before = await f.call('value', { ref: e.ref });
    const all = a.clear ? a.text : (before ?? '') + a.text;
    const want = e.max >= 0 ? all.slice(0, e.max) : all;
    // Long texts are typed faster; nobody wants to watch a paragraph appear letter by letter.
    const steps = a.text.match(/[\u3400-\u9fff]{1,2}|[\s\S]/gu) ?? [];
    const delay = animate ? Math.max(12, Math.min(70, 2200 / Math.max(1, steps.length))) : 0;
    let done = false;
    if (this.real() && !e.plain) {
      done = await this.withGuard(20_000, async () => {
        try {
          if (a.clear && before && !a.text) await this.debug.key(parseKeys('Backspace')[0]!);
          if (!animate) { if (a.text) await this.debug.insertText(a.text); } else {
            for (let i = 0; i < steps.length; i++) { live(sig); await this.debug.insertText(steps[i]!); if (i < steps.length - 1) await sleep(delay); }
          }
          return true;
        } catch (err) { if (err instanceof Fail && err.code === 'cancelled') throw err; return false; }
      });
      const now = await f.call('value', { ref: e.ref }).catch(() => null);
      // Nothing has arrived (another field took the focus, the page swallowed the keys): write it directly.
      if (done && now === before && want !== before) done = false;
      if (done) await f.call('commit', { ref: e.ref });
      else { await f.call('edit', { ref: hit.ref, clear: a.clear ?? false }); }
    }
    let value: string | null;
    if (!done) value = (await f.call('type', { ref: e.ref, text: a.text, clear: a.clear ?? false, delay }, 30_000)).value;
    else value = await f.call('value', { ref: e.ref }).catch(() => want);
    const plain = (s: string | null) => (s ?? '').replace(/[\s,，]/g, '');
    // Letters got lost on the way (the focus jumped). A value that merely looks different was formatted by the page and is fine.
    if (value !== null && a.text && plain(value) !== plain(want) && plain(want).startsWith(plain(value))) {
      value = (await f.call('setValue', { ref: e.ref, text: want })).value;
      if (!plain(value)) return { ok: false, code: 'error', message: `${hit.desc} 没有接受输入的内容` };
    }
    if (a.enter) { live(sig); await this.press('Enter', until, sig, f, a.writes); }
    return { ok: true, desc: hit.desc };
  }

  // ───────────── select ─────────────
  private async select(a: Of<'select'>, ref: string | undefined, until: number, animate: boolean, sig: Signal): Promise<ActResult> {
    const p = await this.aim(a.target, ref, until, animate, sig);
    const { f, hit } = p.hit;
    const s = await f.call('selectKind', { ref: hit.ref });
    const none = (options: string[] | undefined): ActResult => ({ ok: false, code: 'not_found', message: `${hit.desc} 里没有“${a.option}”${options?.length ? `，有：${options.join('、')}` : ''}` });
    if (s.kind === 'native') {
      // The list of a native select is drawn by the operating system: not in the picture, not in the recording. Set it directly.
      live(sig);
      this.ripple(p.top, 1);
      const r = await f.call('selectNative', { ref: s.ref, option: a.option });
      if (r.ok) return { ok: true, desc: hit.desc };
      return r.code === 'disabled' ? { ok: false, code: 'disabled', message: `选项“${a.option}”现在不能选` } : none(r.options);
    }
    await f.call('popups', { ref: s.ref });
    if (!s.open) await this.clickAimed(p, 1, 'left', sig, a.writes);
    // "A / B / C" walks through the levels of a cascader.
    const whole = await this.pick(f, s.ref, a.option, until, animate, sig, !!a.writes, / \/ |>/.test(a.option) ? 700 : undefined);
    let bad = whole;
    if (whole && / \/ |>/.test(a.option)) for (const part of a.option.split(/ \/ |>/)) { bad = await this.pick(f, s.ref, part.trim(), until, animate, sig, !!a.writes); if (bad) break; }
    if (bad) {
      await f.call('selectDone', { ref: s.ref }).catch(() => {});
      if (bad.code === 'disabled') return { ok: false, code: 'disabled', message: `选项“${a.option}”现在不能选` };
      return bad.code === 'no_popup' ? { ok: false, code: 'error', message: `点了 ${hit.desc}，但没有弹出选项` } : none(bad.options);
    }
    await f.call('selectDone', { ref: s.ref }).catch(() => {});
    return { ok: true, desc: hit.desc };
  }
  /** null when the option was clicked */
  private async pick(f: Frame, box: string, option: string, until: number, animate: boolean, sig: Signal, writes: boolean, limit?: number) {
    for (;;) {
      live(sig);
      const left = Math.max(400, limit ?? until - Date.now());
      const o = await f.call('selectOption', { ref: box, option, timeout: left }, left + 8000);
      live(sig);
      if (!o.ref) return o;
      try {
        const p = await this.aimAt({ f, hit: { index: 0, ref: o.ref, rect: { x: 0, y: 0, width: 0, height: 0 }, desc: `option "${o.desc}"`, count: 1, covered: false } }, until, animate, sig, true);
        live(sig);
        await this.clickAimed(p, 1, 'left', sig, writes);
        await sleep(60);
        return null;
      } catch (e) { if (!(e instanceof Fail && e.code === 'stale') || Date.now() >= until) throw e; }
    }
  }

  // ───────────── the others ─────────────
  private async press(keys: string, until: number, sig: Signal, in_?: Frame, writes = false): Promise<ActResult> {
    const strokes = parseKeys(keys);
    if (this.real()) {
      const ok = await this.withGuard(20_000, async () => { for (const k of strokes) { live(sig); await this.debug.key(k); await sleep(20); } return true; }).catch((e: Error) => { if (writes || (e instanceof Fail && (e.code === 'timeout' || e.code === 'cancelled'))) throw e; return false; });
      if (ok) return { ok: true, desc: keys };
    }
    let f = in_;
    if (!f) { const focus = await this.frames.everywhere('focus', {}, 1000); f = focus.find((x) => x.r === 'inside')?.f ?? this.frames.top ?? undefined; }
    if (!f) throw new Gone(false);
    live(sig);
    await f.call('press', { keys }, Math.max(3000, until - Date.now()));
    return { ok: true, desc: keys };
  }
  private async scroll(a: Of<'scroll'>, ref: string | undefined, until: number, animate: boolean, sig: Signal): Promise<ActResult> {
    if (a.target !== undefined || ref !== undefined) {
      const { f, hit } = await this.find(a.target ?? 'body', ref, until, sig);
      await f.call('scroll', { ref: hit.ref, to: a.to, by: a.by, animate }, 8000);
      if (f.id !== 0) await this.frames.toTop(f, { x: hit.rect.x, y: hit.rect.y }, true).catch(() => {});
      return { ok: true, desc: hit.desc };
    }
    const r = await this.frames.top?.call('scroll', { to: a.to, by: a.by, animate }, 8000);
    // A frameset-like page: the top document has nothing to scroll, the page inside has.
    if (r && !r.moved && !r.area) for (const f of this.frames.list().slice(1)) if ((await f.call('scroll', { to: a.to, by: a.by, animate }, 8000).catch(() => null))?.moved) break;
    return { ok: true };
  }
  private async closeDialogs(animate: boolean): Promise<ActResult> {
    let closed = 0;
    const left: string[] = [];
    for (const f of this.frames.list()) {
      const r = await f.call('closeDialogs', { animate }, 20_000).catch((e: Error) => { if (f.id === 0) throw e; return null; });
      if (r) { closed += r.closed; left.push(...r.left); }
    }
    return left.length ? { ok: false, code: 'error', message: `有弹窗没能关掉：${left.join('、')}`, desc: `关闭了 ${closed} 个` } : { ok: true, desc: closed ? `关闭了 ${closed} 个弹窗` : '没有打开的弹窗' };
  }
  private async fetch(a: Of<'fetch'>, until: number, sig: Signal): Promise<ActResult> {
    const t = await this.demo.need();
    const url = new URL(a.url, t.url).href;
    if (!hostAllowed(url, state.want.hosts)) return { ok: false, code: 'blocked_host', message: `不允许读取 ${new URL(url).host}，它不在产品包列出的网址里` };
    const top = this.frames.top;
    if (!top) throw new Gone(false);
    const timeout = Math.max(1000, until - Date.now());
    live(sig);
    const r = await top.call('fetch', { url, hosts: state.want.hosts, save: a.save, auth: a.auth, timeout }, timeout + 2000);
    live(sig);
    return 'code' in r ? { ok: false, code: r.code, message: redactEntry(r.message) } : { ok: true, vars: r.vars, desc: new URL(displayUrl(url)).pathname };
  }
}
