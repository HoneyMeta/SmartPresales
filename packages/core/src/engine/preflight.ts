// Checks before a customer is in the room: is everything reachable, signed in and generated, and does every step still find its
// elements. The dry run performs the script quickly and silently; steps that change data are only looked at, not performed.
import type { ActResult, BrowserDriver } from '../browser/types.ts';
import { displayUrl, privateEntry, redactEntry, remoteSite, timed } from '../browser/network.ts';
import { allowedHosts, conditionTargets } from '../pack/load.ts';
import { allSteps, type Condition, type Pack, type PackManifest, type Step, type Target } from '../pack/schema.ts';
import type { SpeechService } from '../speech/service.ts';
import { builtinVars, fill, openPage, perform, type Vars } from './actions.ts';
import { narration } from './player.ts';

export interface CheckItem { id: string; title: string; status: 'ok' | 'warn' | 'fail' | 'running'; detail: string; /** what the client can do about it */ fix?: 'login' | 'browser' | 'voice' | 'provider' | 'knowledge' | 'address' }
/** A customer who waits longer than this for the first word thinks that something is broken. */
const SLOW_MODEL = 8000;
export interface PreflightDeps {
  browser: BrowserDriver; speech: SpeechService; pack: Pack; baseUrl: string;
  credentials?: { user: string; password: string; expectedOrigin?: string };
  /** resolves when the answer model works, with the time to its first word; null when none is set up */
  checkModel: (() => Promise<{ name: string; ms: number }>) | null;
  knowledge: () => { chunks: number; stale: number };
  hasAnswerVoice: () => Promise<string>;
  onItem?: (i: CheckItem) => void;
}

/** Opens the demo instance and signs in when it shows its sign-in page. */
export async function ensureLogin(browser: BrowserDriver, m: Pick<PackManifest, 'login'>, baseUrl: string, cred?: { user: string; password: string; expectedOrigin?: string }): Promise<{ ok: boolean; detail: string }> {
  const l = m.login, go = async (path: string) => { const r = await openPage(browser, new URL(path, baseUrl).href); return r.ok ? '' : r.message ?? '打不开页面'; };
  // the home page tells whether somebody is signed in; many login pages show the form either way
  const remote = remoteSite(baseUrl);
  let bad = await go(privateEntry(baseUrl) ? baseUrl : '/');
  if (bad) return { ok: false, detail: bad };
  if (!l) return { ok: true, detail: '这个产品不需要登录' };
  const form: Condition | null = l.user ? { visible: l.user } : null;
  await browser.check(form ? { any: [l.check, form] } : l.check, { timeout: remote ? 25_000 : 8000 });
  // with an expired session the home page shows for a moment before the login page replaces it
  if ((await browser.check(l.check, { timeout: 0 })).ok && !(form && (await browser.check(form, { timeout: 1000 })).ok)) return { ok: true, detail: '已登录' };
  if (l.url && !(form && (await browser.check(form, { timeout: 0 })).ok)) {
    bad = await go(l.url); if (bad) return { ok: false, detail: bad };
    if (remote && form) await browser.check({ any: [l.check, form] }, { timeout: 20_000 });
    if ((await browser.check(l.check, { timeout: form ? 0 : remote ? 20_000 : 5000 })).ok) return { ok: true, detail: '已登录' };
  }
  if (!l.user || !l.password || !l.submit || !cred?.password) return { ok: false, detail: '没有登录。请在 Chrome 里登录，或在产品包设置里填写演示账号' };
  const steps: (() => Promise<ActResult>)[] = [
    () => browser.act(timed({ do: 'type', target: l.user!, text: cred.user || l.defaultUser || '', clear: true }, baseUrl)),
    () => browser.act(timed({ do: 'type', target: l.password!, text: cred.password, clear: true }, baseUrl)),
    () => browser.act(timed({ do: 'click', target: l.submit!, writes: true }, baseUrl)),
  ];
  for (const [i, f] of steps.entries()) {
    if (cred.expectedOrigin) {
      const tab = browser.status().tab;
      const current = (await browser.tabs()).find(t => t.id === tab?.id);
      if (!current || !URL.canParse(current.url) || new URL(current.url).origin !== cred.expectedOrigin) {
        return { ok: false, detail: '登录页已离开授权站点，已停止填写账号' };
      }
    }
    const r = await f();
    if (!r.ok && i === 2 && (r.code === 'timeout' || r.code === 'unconfirmed')) break;
    if (!r.ok && cred.expectedOrigin) return { ok: false, detail: '自动登录失败，请检查网站账号或登录页面' };
    if (!r.ok) return { ok: false, detail: `自动登录失败：${redactEntry(r.message ?? r.code ?? '请检查登录页')}` };
  }
  const ok = (await browser.check(l.check, { timeout: remote ? 30_000 : 15000 })).ok;
  return { ok, detail: ok ? '已自动登录' : '账号或密码不对，或者登录后的页面和预期不同' };
}

export async function preflight(d: PreflightDeps, scriptId?: string): Promise<CheckItem[]> {
  const out: CheckItem[] = [], add = (i: CheckItem) => { const k = out.findIndex((x) => x.id === i.id); if (k < 0) out.push(i); else out[k] = i; d.onItem?.(i); };
  const run = async (id: string, title: string, f: () => Promise<Omit<CheckItem, 'id' | 'title'>>) => {
    add({ id, title, status: 'running', detail: '' });
    try { add({ id, title, ...(await f()) }); } catch (e) { add({ id, title, status: 'fail', detail: redactEntry((e as Error).message) }); }
  };
  const script = d.pack.scripts.find((s) => s.id === scriptId);

  await run('site', '演示地址', async () => {
    const t = performance.now();
    // Redeem a private entry only in the real browser, never during an HTTP reachability probe.
    const address = displayUrl(d.baseUrl);
    try { const r = await fetch(address, { signal: AbortSignal.timeout(remoteSite(address) ? 20_000 : 8000), redirect: 'manual' }); await r.body?.cancel(); const ms = Math.round(performance.now() - t); return r.status >= 500 ? { status: 'fail', detail: `${address} 返回 ${r.status}`, fix: 'address' } : { status: ms > 3000 ? 'warn' : 'ok', detail: `${address}，${ms} 毫秒` }; }
    catch { return { status: 'fail', detail: `打不开 ${address}，请检查软件是否已启动、地址是否正确`, fix: 'address' }; }
  });
  await run('browser', 'Chrome', async () => {
    const s = d.browser.status();
    if (!s.connected) return { status: 'fail', detail: '没有连接。请打开专用演示窗口，或在自己的 Chrome 里装好扩展', fix: 'browser' };
    return s.outdated ? { status: 'warn', detail: '扩展版本旧了，请更新', fix: 'browser' } : { status: 'ok', detail: `${s.mode === 'managed' ? '专用演示窗口' : '我的 Chrome'}${s.chromeVersion ? '，版本 ' + s.chromeVersion : ''}` };
  });
  const connected = d.browser.status().connected && out[0]?.status !== 'fail';
  if (connected) await run('login', '登录', async () => { d.browser.allowHosts(allowedHosts(d.pack, d.baseUrl)); const r = await ensureLogin(d.browser, d.pack.manifest, d.baseUrl, d.credentials); return r.ok ? { status: 'ok', detail: r.detail } : { status: 'fail', detail: r.detail, fix: 'login' }; });
  await Promise.all([
    run('voice', '讲解语音', async () => {
      if (!d.speech.engine) return { status: 'fail', detail: '还没有配置语音', fix: 'voice' };
      if (script) {
        const e = await d.speech.estimate(allSteps(script).map((s) => narration(s.step, script.readPoints)), d.pack.manifest.pronunciations);
        if (e.missing) return { status: 'warn', detail: `还有 ${e.missing} 步没有生成语音（约 ${e.missingChars} 字符）。建议提前生成，现场断网也能播`, fix: 'voice' };
        return { status: 'ok', detail: `${d.speech.engine.label}，${e.total} 步都已生成` };
      }
      return { status: 'ok', detail: d.speech.engine.label };
    }),
    run('answer-voice', '答疑语音', async () => ({ status: 'ok', detail: await d.hasAnswerVoice() })),
    run('model', '大模型', async () => {
      if (d.checkModel) { const { name, ms } = await d.checkModel(), detail = `${name}，${(ms / 1000).toFixed(1)} 秒开始回复`; return ms > SLOW_MODEL ? { status: 'warn', detail: `${detail}，太慢，客户提问后会冷场。可以换一个快一点的模型`, fix: 'provider' } : { status: 'ok', detail }; }
      return { status: 'warn', detail: '没有配置大模型：可以按脚本演示，但不能回答提问', fix: 'provider' };
    }).then(() => { const i = out.find((x) => x.id === 'model'); if (i?.status === 'fail') add({ ...i, fix: 'provider' }); }),
    run('knowledge', '知识库', async () => { const s = d.knowledge(); return !s.chunks ? { status: 'warn', detail: '知识库是空的，提问只能用固定口径回答', fix: 'knowledge' } : s.stale ? { status: 'warn', detail: `有 ${s.stale} 段内容要重建索引`, fix: 'knowledge' } : { status: 'ok', detail: `${s.chunks} 段内容` }; }),
  ]);
  return out;
}

export interface DryStep { id: string; title: string; ok: boolean; skipped?: string; problems: string[]; ms: number }
/** Goes through a script without voice and reports every element that is not where the script says. */
export async function dryRun(browser: BrowserDriver, pack: Pack, scriptId: string, opts: { baseUrl: string; /** called while the page still shows the step */ onStep?: (s: DryStep, i: number, n: number) => void | Promise<void>; signal?: AbortSignal; steps?: string[]; vars?: Vars }): Promise<DryStep[]> {
  const script = pack.scripts.find((s) => s.id === scriptId);
  if (!script) throw new Error(`找不到脚本：${scriptId}`);
  const list = allSteps(script), out: DryStep[] = [], signal = opts.signal ?? new AbortController().signal, vars: Vars = { ...builtinVars(), ...script.vars, ...opts.vars };
  browser.allowHosts(allowedHosts(pack, opts.baseUrl));
  const remote = remoteSite(opts.baseUrl);
  const ctx = { browser, manifest: pack.manifest, baseUrl: opts.baseUrl, vars, llm: null, doneWrites: new Set<string>(), signal, gate: async () => {}, animate: false };
  let section = '', url = '';
  for (const [i, f] of list.entries()) {
    if (signal.aborted) break;
    if (opts.steps && !opts.steps.includes(f.step.id)) continue;
    const s = f.step, t = performance.now(), problems: string[] = []; let skipped: string | undefined;
    if (section !== f.section.id) {
      section = f.section.id;
      if (f.section.enter?.url) { url = f.section.enter.url; await perform(ctx, s, -1, { do: 'goto', url }); }
      for (const a of f.section.enter?.actions ?? []) await perform(ctx, s, -1, a);
    }
    for (const [k, a] of s.actions.entries()) {
      if (a.do === 'wait' && a.ms) continue;                    // pauses are for the audience
      if (a.writes) {
        // look for the button, do not press it
        skipped = '会改数据的操作只检查、不执行';
        if ('target' in a && a.target && !(await browser.find(a.target, { timeout: a.timeout ?? (remote ? 15_000 : 4000) }))) problems.push(`找不到要操作的元素（第 ${k + 1} 个操作）`);
        break;                                                  // what follows depends on it
      }
      const r = await perform(ctx, s, k, a);
      if (!r.ok && !a.optional) { problems.push(`第 ${k + 1} 个操作（${a.do}）失败：${r.message ?? r.code}`); break; }
    }
    if (!skipped && !problems.length) {
      if (s.check) { const r = await browser.check(s.check, { timeout: remote ? 20_000 : 5000 }); if (!r.ok) problems.push(`页面和预期不同：${redactEntry(r.detail)}`); }
      for (const [k, p] of s.points.entries()) {
        if (p.click) await perform(ctx, s, -1, { do: 'click', target: p.click, optional: true });
        if (p.target && !(await browser.find(p.target, { timeout: 2500 }))) problems.push(`要点 ${k + 1} 找不到要圈出的位置：${p.text.slice(0, 24)}`);
      }
      if (s.train?.target && !(await browser.find(s.train.target, { timeout: 2000 }))) problems.push('带练要点的位置找不到');
    }
    const r: DryStep = { id: s.id, title: s.title, ok: !problems.length, ...(skipped ? { skipped } : {}), problems, ms: Math.round(performance.now() - t) };
    out.push(r); await opts.onStep?.(r, i, list.length);
  }
  await browser.clearOverlay().catch(() => {});
  return out;
}

/** Every distinct target of a step; used by the editor's "locate" button. */
export const stepTargets = (s: Step): Target[] => [...s.actions.flatMap((a) => ('target' in a && a.target ? [a.target] : [])), ...s.points.flatMap((p) => [p.target, p.click].filter((x): x is Target => !!x)), ...conditionTargets(s.check)];
export { fill };
