import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RecordedEvent } from '../../src/browser/types.ts';
import { applyHeal, condense, draftNarration, fromRecording } from '../../src/engine/author.ts';
import { dig, judge, progress } from '../../src/engine/checklist.ts';
import { defaultPlayerSettings, DemoPlayer } from '../../src/engine/player.ts';
import { dryRun, ensureLogin, preflight } from '../../src/engine/preflight.ts';
import { reportMarkdown, SessionStore } from '../../src/engine/session.ts';
import { exerciseOf, Trainer } from '../../src/engine/trainer.ts';
import type { LlmClient } from '../../src/llm/types.ts';
import { allSteps, ChecklistSchema } from '../../src/pack/schema.ts';
import { SpeechService } from '../../src/speech/service.ts';
import { FakeAudio, FakeBrowser, fakeVoice, makePack, until } from './fake.ts';

let dir: string, b: FakeBrowser; const speech = () => new SpeechService({ cacheDir: join(dir, 'v'), engines: () => [fakeVoice()] });
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sp-')); b = new FakeBrowser(); b.present.add('*'); }); afterEach(() => rmSync(dir, { recursive: true, force: true }));
const llm = (...replies: unknown[]): LlmClient & { asked: string[] } => { const asked: string[] = []; return { id: 'x', vision: false, asked, chat: async (m) => { asked.push(m.map((x) => x.content).join('\n')); const r = replies.length > 1 ? replies.shift() : replies[0]; return { text: typeof r === 'string' ? r : JSON.stringify(r), model: 'x', firstTokenMs: 1, ms: 1 }; } }; };

describe('试跑和自检', () => {
  it('列出找不到的元素；会改数据的只检查不点', async () => {
    b.present = new Set(['#ok', '#save']);
    const r = await dryRun(b, makePack([
      { id: 'a', title: '一', actions: [{ do: 'goto', url: '/a' }, { do: 'click', target: '#ok' }], points: [{ text: '圈不到的要点', target: '#no' }] },
      { id: 'b', title: '二', actions: [{ do: 'click', target: '#save', writes: true }, { do: 'click', target: '#after' }] },
      { id: 'c', title: '三', actions: [{ do: 'click', target: '#gone' }] },
    ]), 's', { baseUrl: 'http://demo.local' });
    expect(r.map((x) => x.ok)).toEqual([false, true, false]); expect(r[0]!.problems[0]).toContain('圈不到的要点'); expect(r[1]!.skipped).toContain('不执行'); expect(b.calls).not.toContain('click #save');
  });
  const login = { check: { visible: '#home' }, user: '#u', password: '#p', submit: '#go', defaultUser: 'admin' };
  it('自动登录：没账号就说清楚，登录成功要看到首页', async () => {
    const m = makePack([{ id: 'a', title: '一' }], { manifest: { login } }).manifest; b.present = new Set(['#u', '#p', '#go']);
    expect((await ensureLogin(b, m, 'http://demo.local')).detail).toContain('没有登录');
    expect((await ensureLogin(b, m, 'http://demo.local', { user: '', password: 'x' })).ok).toBe(false);
    const act = b.act.bind(b); b.act = async (a, o) => { const r = await act(a, o); if (a.do === 'click') b.present.add('#home'); return r; };
    expect(await ensureLogin(b, m, 'http://demo.local', { user: '', password: 'x' })).toEqual({ ok: true, detail: '已自动登录' });
    b.calls.length = 0; b.present = new Set(['#home']);
    expect(await ensureLogin(b, m, 'http://demo.local', { user: '', password: 'x' })).toEqual({ ok: true, detail: '已登录' }); expect(b.calls).toEqual(['navigate http://demo.local/']);
  });
  it('首页没有登录表单时才去登录页；登录过期、首页一闪而过时照样登录', async () => {
    const m = makePack([{ id: 'a', title: '一' }], { manifest: { login: { ...login, url: '/login' } } }).manifest; b.present = new Set();
    const act = b.act.bind(b), nav = b.navigate.bind(b); b.act = async (a, o) => { const r = await act(a, o); if (a.do === 'click') b.present.add('#home'); return r; };
    b.navigate = async (u) => { if (u.endsWith('/login')) b.present = new Set(['#u', '#p', '#go']); return nav(u); };
    expect((await ensureLogin(b, m, 'http://demo.local', { user: '', password: 'x' })).detail).toBe('已自动登录'); expect(b.calls.slice(0, 2)).toEqual(['navigate http://demo.local/', 'navigate http://demo.local/login']);
    b.calls.length = 0; b.present = new Set(['#home', '#u', '#p', '#go']);
    expect((await ensureLogin(b, m, 'http://demo.local', { user: '', password: 'x' })).detail).toBe('已自动登录'); expect(b.calls[1]).toContain('#u');
  });
  it('还没有演示标签页（刚打开窗口，或被人关掉）时自动新开一个', async () => {
    const m = makePack([{ id: 'a', title: '一' }]).manifest; b.hasTab = false;
    expect((await ensureLogin(b, m, 'http://demo.local')).ok).toBe(true); expect(b.calls).toEqual(['openTab http://demo.local/']);
    b.hasTab = false; b.openTab = async () => { throw Object.assign(new Error('这个地址不在允许的范围内'), { code: 'blocked_host' }); };
    expect(await ensureLogin(b, m, 'http://demo.local')).toEqual({ ok: false, detail: '这个地址不在允许的范围内' });
  });
  it('自检逐项给结果，每个问题都告诉怎么修', async () => {
    b.conn = false;
    const r = await preflight({ browser: b, speech: speech(), pack: makePack([{ id: 'a', title: '一', say: '还没有生成。' }]), baseUrl: 'http://127.0.0.1:9', checkModel: async () => { throw new Error('余额不足'); }, knowledge: () => ({ chunks: 0, stale: 0 }), hasAnswerVoice: async () => '系统语音' }, 's');
    expect(Object.fromEntries(r.map((i) => [i.id, `${i.status}/${i.fix ?? ''}`]))).toEqual({ site: 'fail/address', browser: 'fail/browser', voice: 'warn/voice', 'answer-voice': 'ok/', model: 'fail/provider', knowledge: 'warn/knowledge' });
  });
  it('大模型能用但太慢，要提醒', async () => {
    b.conn = false; const go = async (ms: number) => (await preflight({ browser: b, speech: speech(), pack: makePack([{ id: 'a', title: '一' }]), baseUrl: 'http://127.0.0.1:9', checkModel: async () => ({ name: '某服务 m1', ms }), knowledge: () => ({ chunks: 1, stale: 0 }), hasAnswerVoice: async () => '系统语音' })).find((i) => i.id === 'model')!;
    expect(await go(1200)).toEqual({ id: 'model', title: '大模型', status: 'ok', detail: '某服务 m1，1.2 秒开始回复' });
    expect(await go(15000)).toMatchObject({ status: 'warn', fix: 'provider', detail: expect.stringContaining('15.0 秒开始回复，太慢') });
  });
});

describe('带练', () => {
  const steps = [
    { id: 'show', title: '看一眼', say: '只看。', actions: [{ do: 'goto', url: '/a' }] },
    { id: 'do1', title: '报工', say: '报工。', train: { task: '给这张工单报工 5 件', target: '#btn', expect: { visible: '#done1' }, hint: '按钮在右上角' } },
    { id: 'do2', title: '新建', actions: [{ do: 'click', target: { role: 'button', name: '新建' }, writes: true }], check: { visible: '#done2' } },
  ];
  it('练习来自步骤自带的，或者从脚本操作推出来', () => { const f = allSteps(makePack(steps).scripts[0]!); expect(f.map((x) => exerciseOf(x)?.task ?? null)).toEqual([null, '给这张工单报工 5 件', '新建：点击“新建”']); });
  it('做对了自动下一题，提示先说话再圈位置，可以跳过，最后给成绩', async () => {
    b.present = new Set(['#btn']);
    const t = new Trainer({ browser: b, speech: speech(), audio: new FakeAudio(), voice: () => true, pollMs: 5 }), done = t.run(makePack(steps), 's', { baseUrl: 'http://demo.local', learner: '小王' });
    await until(() => t.state.exercise?.stepId === 'do1');
    await t.hint(); expect(t.state.message).toBe('按钮在右上角'); await t.hint(); expect(b.highlights).toContain('#btn');
    b.present.add('#done1'); await until(() => t.state.exercise?.stepId === 'do2'); expect(b.calls.some((c) => c.startsWith('click'))).toBe(false);
    t.skipOne(); const r = await done;
    expect(r.results.map((x) => [x.stepId, x.ok, x.hints, x.shown])).toEqual([['do1', true, 2, true], ['do2', false, 0, false]]); expect(r).toMatchObject({ passed: 1, total: 2, learner: '小王' });
  });
});

describe('会话记录', () => {
  it('演示完能看到问答、待跟进和要修的步骤', async () => {
    const store = new SessionStore(join(dir, 's')), p = new DemoPlayer({ browser: b, audio: new FakeAudio(), speech: speech(), llm: null, settings: () => ({ ...defaultPlayerSettings, gapMs: 1 }), answerer: { ask: async (q, o) => { const kind = q.includes('价') ? 'sensitive' as const : 'answered' as const; o?.onSentence?.('答。'); return { kind, text: '答。', sources: kind === 'answered' ? [{ n: 1, title: '手册', path: ['追溯'], uri: 'a', quote: 'q' }] : [], hits: [], confidence: 1, ms: { rewrite: 0, search: 0, firstToken: 0, total: 1 } }; } } });
    let saved = ''; store.attach(p, () => '某某公司', (id) => { saved = id; });
    b.present = new Set(['#ok']);
    await p.start(makePack([{ id: 'a', title: '第一步', say: '这是一句比较长的话，用来等提问。' }, { id: 'b', title: '第二步', say: '坏了。', actions: [{ do: 'click', target: '#gone' }] }]), 's');
    await until(() => p.state.subtitle !== ''); await p.ask('能追溯吗'); await p.ask('价格多少'); await p.resume(); await p.finished(); await store.flush();
    const r = await store.report(saved); expect(r.meta).toMatchObject({ customer: '某某公司', questions: 2, degraded: 1 }); expect(r.followUps).toEqual(['价格多少']);
    const s = await store.summarize(saved, llm({ interests: ['追溯'], concerns: ['价格'], next: ['报价'], text: '客户关心追溯。' })); expect(s.text).toBe('客户关心追溯。');
    const md = reportMarkdown(await store.report(saved)); for (const x of ['某某公司', '- [ ] 价格多少', '手册 › 追溯', '“第二步”没有操作成功', '客户关心追溯']) expect(md).toContain(x);
    // what is typed in after the end stays when the customer asks once more
    await store.update(saved, { customer: '某某集团', note: '下周回访' }); await p.ask('还能追溯吗'); await store.flush(); expect((await store.report(saved)).meta).toMatchObject({ customer: '某某集团', note: '下周回访', questions: 3 }); await p.stop();
    expect((await store.list()).map((m) => m.id)).toEqual([saved]); await expect(store.report('../x')).rejects.toThrow('编号不对'); await store.remove(saved); expect(await store.list()).toEqual([]);
  });
});

describe('演示被打断', () => {
  it('程序中途退出，已经讲过的部分仍有记录', async () => {
    const dir2 = join(dir, 's2'), store = new SessionStore(dir2), p = new DemoPlayer({ browser: b, audio: new FakeAudio(), speech: speech(), answerer: null, llm: null, settings: () => ({ ...defaultPlayerSettings, gapMs: 1 }) });
    let begun = '', saved = 0; store.attach(p, () => '某某公司', () => { saved++; }, (id) => { begun = id; });
    await p.start(makePack([{ id: 'a', title: '第一步', say: '一。' }, { id: 'b', title: '第二步', say: '这是一句比较长的话，讲到这里断电了。' }]), 's'); await until(() => p.state.step?.id === 'b'); p.pause(); await store.flush();   // held there, however busy the computer is
    // as the program finds it when it is started anew
    const r = await new SessionStore(dir2).report(begun); expect(saved).toBe(0); expect(r.meta.customer).toBe('某某公司'); expect(r.steps.map((s) => s.id)).toEqual(['a']); await p.stop(); await store.flush(); expect(saved).toBe(1);
  });
});

describe('写脚本', () => {
  const ev = (kind: RecordedEvent['kind'], at: number, o: Partial<RecordedEvent> = {}): RecordedEvent => ({ kind, at, url: 'http://demo.local/wo', title: '工单', ...o });
  it('录制的操作整理成步骤：点击引起的跳转不重复记，密码不留明文，会改数据的打上标记', () => {
    const s = fromRecording([
      ev('navigate', 0), ev('click', 3000, { target: { name: '新增' }, desc: 'button "新增"' }), ev('navigate', 3500, { url: 'http://demo.local/wo/new', title: '新建工单' }),
      ev('type', 5000, { target: '#qty', value: '1', url: 'http://demo.local/wo/new' }), ev('type', 5200, { target: '#qty', value: '100' }), ev('type', 5500, { target: '#pwd', secret: true }), ev('click', 7000, { target: { name: '保存' }, desc: 'button "保存"' }),
    ], { id: 'rec', title: '录的', baseUrl: 'http://demo.local' });
    const st = allSteps(s).map((x) => x.step); expect(st.map((x) => x.actions.map((a) => a.do))).toEqual([['goto'], ['click'], ['type', 'type', 'click']]);
    expect(st[2]!.title).toBe('保存'); expect(st[2]!.actions).toMatchObject([{ text: '100' }, { text: '{password}' }, { writes: true }]); expect(st[0]!.actions[0]).toEqual({ do: 'goto', url: '/wo' });
    expect(() => fromRecording([], { id: 'x', title: 'x', baseUrl: 'http://a' })).toThrow('没有录到操作');
  });
  it('录制时关掉弹窗不单独成一步，下一步开头自动关；名称很长的区域不算会改数据的按钮', () => {
    const s = fromRecording([
      ev('navigate', 0), ev('click', 3000, { target: { text: 'WO-1' }, desc: 'cell "WO-1 编辑 删除 下达 投产 报工 完工"' }), ev('click', 6000, { target: '.x', desc: 'button "关闭此对话框"' }),
      ev('type', 9000, { target: '#kw', value: 'SGH', desc: 'textbox "搜索编号"' }), ev('press', 9500, { value: 'Enter' }), ev('press', 12000, { value: 'Escape' }),
    ], { id: 'rec', title: '录的', baseUrl: 'http://demo.local' });
    const st = allSteps(s).map((x) => x.step); expect(st.map((x) => x.actions.map((a) => a.do))).toEqual([['goto'], ['click'], ['closeDialogs', 'type', 'press']]);
    expect(st[1]!.actions[0]).not.toHaveProperty('writes'); expect(st[2]!.title).toBe('搜索编号');
  });
  it('要改哪条记录不靠“第几行”找：记录不在了要报错，不能点到别的单据', () => {
    const row = (sn: string) => [{ text: sn, exact: true }, { css: 'td', within: { css: 'tr', nth: 0 } }];
    const s = fromRecording([
      ev('navigate', 0), ev('click', 3000, { target: row('WO-1'), desc: 'cell "WO-1"' }), ev('click', 6000, { target: [{ role: 'button', name: '删除' }, { css: 'button', nth: 2 }], desc: 'button "删除"' }),
      ev('navigate', 20000, { url: 'http://demo.local/part', title: '零件' }), ev('click', 23000, { target: row('P-1'), desc: 'cell "P-1"' }),
    ], { id: 'rec', title: '录的', baseUrl: 'http://demo.local' });
    const a = allSteps(s).flatMap((x) => x.step.actions).filter((x) => x.do === 'click') as any[];
    expect(a.map((x) => x.target.length)).toEqual([1, 1, 2]); expect(a[1]).toMatchObject({ writes: true, target: [{ role: 'button', name: '删除' }] });
  });
  const base = makePack([{ id: 'a', title: '一', say: '原一。', actions: [{ do: 'click', target: '#a' }] }, { id: 'b', title: '二', say: '原二。' }, { id: 'c', title: '三', say: '原三。' }]).scripts[0]!;
  it('起草讲解词只改文字，模型漏掉的步骤保持原样', async () => {
    const d = await draftNarration(base, llm({ steps: [{ id: 'a', title: '新名', say: '新一。' }, { id: 'zzz', say: '乱写' }] }), { product: 'P' }), st = allSteps(d).map((x) => x.step);
    expect(st.map((x) => x.say)).toEqual(['新一。', '原二。', '原三。']); expect(st[0]!.actions).toEqual(allSteps(base)[0]!.step.actions);
    await expect(draftNarration(base, llm('不是 JSON'), { product: 'P' })).rejects.toThrow('格式不对');
  });
  it('缩成短版：只用已有的步骤，编造的 id 丢掉', async () => {
    const d = await condense(base, llm({ steps: ['a', 'x9', 'c'] }, { steps: [{ id: 'a', say: '给老板讲。' }] }), { product: 'P', id: 'boss', title: '老板版', minutes: 2, audience: '老板' });
    expect(allSteps(d).map((x) => [x.step.id, x.step.say])).toEqual([['a', '给老板讲。'], ['c', '原三。']]); expect(d.id).toBe('boss');
  });
  it('采纳新位置：新的排前面，旧的留着', () => { expect((allSteps(applyHeal(base, 'a', 0, { role: 'button', name: '报工' }))[0]!.step.actions[0] as any).target).toEqual([{ role: 'button', name: '报工' }, '#a']); expect(() => applyHeal(base, 'b', 0, '#x')).toThrow(); });
});

describe('上线清单', () => {
  const c = ChecklistSchema.parse({ id: 'c', title: 'c', groups: [{ title: 'g', items: [{ id: '1', title: 'a' }, { id: '2', title: 'b' }, { id: '3', title: 'c' }] }] });
  it('进度不算“不适用”，过期的列出来', () => { expect(progress(c, { items: { 1: { status: 'done' }, 2: { status: 'na' }, 3: { status: 'todo', due: '2020-01-01' } } } as any)).toEqual({ total: 2, done: 1, percent: 50, overdue: ['3'] }); });
  it('取值和判断', () => { expect(dig({ items: [{ n: 3 }] }, 'items.0.n')).toBe(3); expect(dig(null, 'a.b')).toBeUndefined(); expect([judge(5, '>=', 5), judge([], 'exists'), judge('abc', 'contains', 'b'), judge('3', '==', 3), judge(0, 'exists')]).toEqual([true, false, true, true, false]); });
});
