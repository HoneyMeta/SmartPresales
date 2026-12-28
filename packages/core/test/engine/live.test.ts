import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BACKSTAGE, LATER, findRow, findText, mayClick, objects, placesFor, plain, seen, spotsFor } from '../../src/engine/live.ts';
import { defaultPlayerSettings, DemoPlayer, type PlayerSettings } from '../../src/engine/player.ts';
import { stiff } from '../../src/engine/style.ts';
import type { SessionEvent } from '../../src/engine/types.ts';
import type { ChatMessage, LlmClient } from '../../src/llm/types.ts';
import { checkShown, type Passage } from '../../src/rag/answer/verify.ts';
import { normalize } from '../../src/rag/text.ts';
import type { Answerer, Grounding } from '../../src/rag/types.ts';
import { SpeechService } from '../../src/speech/service.ts';
import { FakeAudio, FakeBrowser, fakeVoice, makePack, until } from './fake.ts';

const words = (t: string) => t.match(/[\p{Script=Han}]{2}|[A-Za-z0-9]+/gu) ?? [];
const passage = (text: string, title = '设备接入') => ({ n: 1, title, path: [], uri: 'x.md', text });
const ground = (o: Partial<Grounding> = {}): Grounding => ({ query: '老设备怎么办', passages: [passage('没有接口的老设备可以先人工报工，以后再接入采集。')], hits: [], strength: 0.8, words, ...o });

let dir: string, b: FakeBrowser, audio: FakeAudio, voice: ReturnType<typeof fakeVoice>, events: SessionEvent[], settings: PlayerSettings, prompts: string[];
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sp-')); b = new FakeBrowser(); b.present.add('*'); audio = new FakeAudio(); voice = fakeVoice(); events = []; prompts = []; settings = { ...defaultPlayerSettings, gapMs: 1 }; });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A model that writes the given lines, one list for each time it is asked, a piece at a time. The same prompt again is the second request of the race. */
const guide = (...turns: object[][]): LlmClient => {
  let n = -1, before = '';
  return { id: 'fake/m', vision: false, chat: async (m: ChatMessage[], o) => {
    const p = String(m[1]!.content); if (p !== before) { before = p; n++; prompts.push(p); } const text = (turns[n] ?? [{ end: true }]).map((x) => JSON.stringify(x)).join('\n');
    for (let i = 0; i < text.length; i += 9) { if (o?.signal?.aborted) throw new Error('已取消'); o?.onDelta?.(text.slice(i, i + 9)); if (i % 45 === 0) await new Promise((r) => setTimeout(r, 0)); }
    return { text, model: 'm', firstTokenMs: 1, ms: 1 };
  } };
};
const answerer = (g: Grounding, spoken = '资料里的回答。'): Answerer => ({ ground: async () => g, ask: async (_q, o) => { o?.onSentence?.(spoken); return { kind: 'answered', text: spoken, sources: [], hits: [], confidence: 1, ms: { rewrite: 0, search: 0, firstToken: 0, total: 0 } }; } });
const pack = () => makePack([{ id: 'a', title: '首页', say: '这是第一步，讲得长一点，好在中间提问。再来一句，还没有讲完呢。', actions: [{ do: 'goto', url: '/' }] }, { id: 'b', title: '收尾', say: '讲完了。' }], { pages: [{ url: '/machines', title: '设备监控', where: '设备联网', desc: '看每台设备的状态，老设备可以人工报工' }, { url: '/orders', title: '工单', where: '生产', desc: '查看工单进度' }] });
const make = (llm: LlmClient, g = ground()) => { const p = new DemoPlayer({ browser: b, audio, speech: new SpeechService({ cacheDir: dir, engines: () => [voice] }), answerer: answerer(g), llm: null, guide: llm, settings: () => settings }); p.onEvent((e) => events.push(e)); return p; };
const talking = async (p: DemoPlayer) => { await p.start(pack(), 's'); await until(() => p.state.phase === 'running' && p.state.subtitle !== ''); };
const asked = () => events.find((e) => e.type === 'question') as Extract<SessionEvent, { type: 'question' }>;

describe('边操作边讲', () => {
  it('打开页面、看到新画面再接着圈和讲，最后停在那里等着', async () => {
    const p = make(guide([{ say: '这个有专门的页面，我打开看看。', do: 'open', to: 'P1' }, { say: '以后再接入采集。', do: 'stay' }, { say: '这句不该出现。', do: 'stay' }], [{ say: '没有接口的老设备可以先人工报工。', do: 'point', to: 'e7' }, { end: true }]));
    await talking(p); b.tree = '- button "查看" [ref=e7]';
    const a = await p.ask('我们的老设备没有接口怎么办');
    expect(b.calls.filter((c) => /machines|ref=/.test(c))).toEqual(['goto http://demo.local/machines', 'highlight 查看 ref=e7']);
    expect(a!.text).toBe('这个有专门的页面，我打开看看。以后再接入采集。没有接口的老设备可以先人工报工。'); expect(a!.sources.map((s) => s.title)).toEqual(['设备接入']);
    expect(voice.said).toEqual(expect.arrayContaining(['这个有专门的页面，我打开看看。', '没有接口的老设备可以先人工报工。'])); expect(voice.said.join()).not.toContain('不该出现');
    expect(prompts[0]).toContain('P1 设备监控（设备联网）'); expect(prompts[1]).toContain('【已经讲过】'); expect(b.cards.filter(Boolean)).toEqual([]);
    expect(p.state.phase).toBe('paused'); expect(asked().shown).toEqual(['打开 设备监控', '圈出 查看']);
    await p.resume(); await p.finished(); expect(p.state.phase).toBe('finished');
  });
  it('页面还没打开，不说画面上有什么', async () => {
    for (const say of ['您看这一行，老设备可以先人工报工。', '老设备可以报 385 次工。']) {
      const p = make(guide([{ say: '这个有专门的页面，我打开看看。', do: 'open', to: 'P1' }, { say, do: 'stay' }], [{ say: '老设备可以先人工报工。', do: 'stay' }, { end: true }])); await talking(p);
      expect((await p.ask('老设备怎么办'))!.text).toBe('这个有专门的页面，我打开看看。老设备可以先人工报工。'); await p.stop(); prompts = [];
    }
  });
  it('会改数据的按钮不点，告诉模型换一种做法；页面上没有的元素也不点', async () => {
    const p = make(guide([{ say: '我看看这一页。', do: 'open', to: 'P2' }], [{ do: 'click', to: 'e1' }], [{ do: 'click', to: 'e9' }], [{ say: '点开这一张。', do: 'click', to: 'row:WO-7' }]));
    await talking(p); b.tree = '- button "审核下达" [ref=e1]\n- row: WO-7 | 齿轮';
    await p.ask('工单怎么看'); const acts = b.calls.filter((c) => c.startsWith('click'));
    expect(acts).toEqual(['click WO-7']); expect(prompts[2]).toContain('“审核下达”可能会改数据'); expect(prompts[3]).toContain('页面上没有 e9'); await p.stop();
  });
  it('说了“点进去看”却点不了：这句不念，换个办法把问题答完，不会说到一半就没了', async () => {
    const p = make(guide([{ say: '我点进去给您看。', do: 'click', to: 'row:不存在的单号' }, { say: '点开以后就能看到。', do: 'stay' }], [{ say: '老设备可以先人工报工。', do: 'stay' }, { end: true }]));
    await talking(p); const a = await p.ask('老设备怎么办');
    expect(a!.text).toBe('老设备可以先人工报工。'); expect(voice.said.join()).not.toMatch(/点进去|点开以后/); expect(prompts[1]).toContain('表格里没有“不存在的单号”'); expect(prompts[1]).toContain('开始。');
    // over and over: it is not asked for ever
    prompts = []; const q = make(guide(...Array.from({ length: 12 }, () => [{ say: '我点进去。', do: 'click', to: 'e99' }]))); await talking(q); expect((await q.ask('老设备怎么办'))!.text).toBe('资料里的回答。'); expect(prompts.length).toBeLessThanOrEqual(3); await p.stop(); await q.stop();
  });
  it('点了但没有成功，模型看得到原因', async () => {
    const p = make(guide([{ say: '我打开看看。', do: 'click', to: 'row:WO-7' }], [{ say: '老设备可以先人工报工。', do: 'stay' }, { end: true }])); await talking(p); b.tree = '- row: WO-7 | 齿轮'; b.present.clear();
    await p.ask('老设备怎么办'); expect(prompts[1]).toContain('没有成功'); await p.stop();
  });
  it('要先指定一条记录才有内容的页面，先查一条再打开', async () => {
    const pk = makePack([{ id: 'a', title: '首页', say: '这是第一步，讲得长一点，好在中间提问。再来一句，还没有讲完呢。', actions: [{ do: 'goto', url: '/' }] }], { pages: [{ url: '/trace?sn={sn}', title: '质量追溯', desc: '查零件用的哪批料', lookup: { url: '/api/part?size=1', save: { sn: 'items.0.sn' } } }] });
    const p = make(guide([{ say: '我打开一个零件给您看', do: 'open', to: 'P1' }], [{ end: true }])); await p.start(pk, 's'); await until(() => p.state.phase === 'running' && p.state.subtitle !== '');
    const a = await p.ask('这个零件用的哪批料'); expect(b.calls.filter((c) => /part|trace/.test(c))).toEqual(['fetch http://demo.local/api/part?size=1', 'goto http://demo.local/trace?sn=42']); expect(a!.text).toBe('我打开一个零件给您看。'); await p.stop();
  });
  it('打开页面只管讲、没有圈的，自动圈出讲的那一处；模型自己圈了就听它的', async () => {
    const auto = () => events.filter((e) => e.type === 'action' && e.auto && e.do === 'point').map((e: any) => e.desc);
    const p = make(guide([{ say: '这个有专门的页面，我打开看看。', do: 'open', to: 'P1' }, { say: '以后再接入采集。', do: 'stay' }], [{ say: '没有接口的老设备可以先人工报工。', do: 'stay' }, { end: true }])); await talking(p); b.tree = '- heading "设备监控" [level=1]\n- table\n  - row: CNC-1 | 运行'; b.highlights = [];
    await p.ask('我们的老设备没有接口怎么办'); expect(auto()).toEqual(['圈出 表格']); expect(b.highlights).toEqual([null, '.el-table']); expect(asked().shown).toEqual(['打开 设备监控']); await p.stop();
    events = []; const q = make(guide([{ say: '老设备可以先人工报工。', do: 'point', to: 'row:CNC-1' }, { end: true }])); await talking(q); await q.ask('老设备怎么办'); expect(auto()).toEqual([]); await q.stop();
  });
  it('资料和画面上都没有的数字不念', async () => {
    const p = make(guide([{ say: '老设备可以先人工报工。', do: 'stay' }, { say: '一共能接 300 种设备。', do: 'stay' }, { say: '不支持扫码报工。', do: 'stay' }, { end: true }]));
    await talking(p); const a = await p.ask('老设备怎么办'); expect(a!.text).toBe('老设备可以先人工报工。'); expect(a!.dropped!.map((x) => x.why)).toEqual(['数字 300 不在资料里', '资料没有说“不支持”']); await p.stop();
  });
  it('大半句子没有依据、没念出来时，告诉模型哪几句，让它把问题答完；已经讲够了就不再问', async () => {
    const p = make(guide([{ say: '老设备可以先人工报工。', do: 'stay' }, { say: '一共能接 300 种设备。', do: 'stay' }, { end: true }], [{ say: '以后再接入采集。', do: 'stay' }, { end: true }]));
    await talking(p); expect((await p.ask('老设备怎么办'))!.text).toBe('老设备可以先人工报工。以后再接入采集。'); expect(prompts[1]).toContain('“一共能接 300 种设备。”（数字 300 不在资料里）'); expect(asked().dropped).toHaveLength(1); await p.stop();
    prompts = []; const q = make(guide([{ say: '老设备可以先人工报工。', do: 'stay' }, { say: '以后再接入采集。', do: 'stay' }, { say: '没有接口也行。', do: 'stay' }, { say: '一共能接 300 种设备。', do: 'stay' }, { end: true }]));
    await talking(q); await q.ask('老设备怎么办'); expect(prompts).toHaveLength(1); await q.stop();
  });
  it('点菜单换页：有这一页就直接打开，没有就说清楚该怎么换；不会说成“会改数据”', async () => {
    const p = make(guide([{ say: '老设备可以先人工报工。', do: 'click', to: 'e1' }], [{ say: '我打开台账。', do: 'click', to: 'e2' }], [{ end: true }])); await talking(p); b.tree = '- button "设备监控" [ref=e1]\n- button "设备联网" [ref=e2]\n- text: 状态说明';
    await p.ask('我们的老设备没有接口怎么办'); expect(b.calls).toContain('goto http://demo.local/machines'); expect(prompts[2]).toContain('“设备联网”不能点。要换页面只能用 open，可以去：P1 设备监控'); await p.stop();
  });
  it('讲了一句就没声了，提醒它接着讲，只提醒一次；自己说讲完了就算完', async () => {
    const p = make(guide([{ say: '老设备可以先人工报工。', do: 'point', to: '状态说明' }], [{ say: '以后再接入采集。', do: 'stay' }], [{ say: '不该问到这里。' }])); await talking(p); b.tree = '- text: 状态说明';
    expect((await p.ask('老设备怎么办'))!.text).toBe('老设备可以先人工报工。以后再接入采集。'); expect(b.calls).toContain('highlight 状态说明'); expect(prompts).toHaveLength(2); expect(prompts[1]).toContain('还没有答完'); await p.stop();
  });
  it('没圈上之类的事不说给客户听', async () => {
    const p = make(guide([{ say: '刚才圈设备没圈上，这回直接滚过去。', do: 'stay' }, { say: '老设备可以先人工报工。', do: 'point', to: '工单 | WO-2026-7' }, { say: '以后再接入采集。', do: 'stay' }, { say: '没有接口也行。', do: 'stay' }, { end: true }])); await talking(p); b.tree = '- text: 工单 WO-2026-7';
    expect((await p.ask('老设备怎么办'))!.text).toBe('老设备可以先人工报工。以后再接入采集。没有接口也行。'); expect(b.calls).toContain('highlight WO-2026-7'); await p.stop();
  });
  it('只拦说操作本身的话，正常讲产品的不拦', () => {
    for (const t of ['刚才圈设备没圈上，这回直接滚到1加工中心那张卡。', '没点到，我换个地方。', '这回直接滚过去看。', '刚才那一页没打开。', '【资料】里写着可以。', '见资料编号3。']) expect(BACKSTAGE.test(t), t).toBe(true);
    for (const t of ['每张工单都有自己的编号。', '密封点编号贴在牌子上。', '刚才点开的那张工单，跟这批是同一炉料。', '没有接口也能报工。', '阀门没打开就不用测。', '漏报的点会标红。', '刚才讲的是投料，这里看发货。', '没有选供应商也能先收货。']) expect(BACKSTAGE.test(t), t).toBe(false);
  });
  it('“等页面打开再说”不念，页面照样打开；“资料说明”这样的开头去掉，只讲内容', async () => {
    for (const t of ['产量报表的具体内容，等页面打开后我再给您说明。', '看板页面打开后，我再说明能看到哪些产量数据。', '页面出来以后再给您讲。', '稍后我给您介绍。', '曲线是否可见，我再核对页面。', '具体调整规则这里没有展开。']) expect(LATER.test(t), t).toBe(true);
    for (const t of ['首检合格了才能报工。', '审批通过以后再投产。', '快到期的单独列出来提醒。', '看到红色就是超限。', '点开一张单子，能看到谁批的。', '打开配方能看到每一版改了什么。', '恢复以后自动补写。', '仓管员再核对一遍数量。', '点开以后能看到历史曲线。']) expect(LATER.test(t), t).toBe(false);
    expect(plain('资料说明，老设备可以先人工报工。')).toBe('老设备可以先人工报工。'); expect(plain('根据资料显示：可以先报工。')).toBe('可以先报工。'); expect(plain('资料齐了才能放行。')).toBe('资料齐了才能放行。'); expect(plain('客户资料里写着信用额度。')).toBe('客户资料里写着信用额度。');
    const p = make(guide([{ say: '页面打开后，我再给您说明老设备。', do: 'open', to: 'P1' }], [{ say: '资料说明，老设备可以先人工报工。', do: 'stay' }, { say: '以后再接入采集。', do: 'stay' }, { say: '没有接口也行。', do: 'stay' }, { end: true }])); await talking(p);
    const text = (await p.ask('老设备没有接口怎么办'))!.text; expect(text).toBe('老设备可以先人工报工。以后再接入采集。没有接口也行。'); expect(b.calls).toContain('goto http://demo.local/machines'); await p.stop();
  });
  it('什么都没法演示时，照资料回答；没有配置大模型时也是', async () => {
    const p = make(guide([{ none: true }])); await talking(p); expect((await p.ask('食堂在哪'))!.text).toBe('资料里的回答。'); await p.stop();
    settings.liveAnswers = false; const q = make(guide([{ say: '不会用到。' }])); await talking(q); expect((await q.ask('怎么报工'))!.text).toBe('资料里的回答。'); expect(b.cards).toContain('answer:怎么报工'); await q.stop();
  });
  it('定好的回答一字不改，同时打开相关的页面；价格只说固定答复，不操作', async () => {
    const fixed = (kind: 'fixed' | 'sensitive', text: string) => ground({ passages: [], answer: { kind, text, sources: [], hits: [], confidence: 1, ms: { rewrite: 0, search: 0, firstToken: 0, total: 0 } } });
    const p = make(guide([{ say: '自己加的话。', do: 'open', to: 'P1' }], [{ end: true }]), fixed('fixed', '可以先人工报工，设备以后再接。')); await talking(p);
    expect((await p.ask('老设备没有接口怎么办'))!.text).toBe('可以先人工报工，设备以后再接。'); expect(b.calls).toContain('goto http://demo.local/machines'); expect(voice.said.join()).not.toContain('自己加'); await p.stop();
    b.calls = []; const q = make(guide([{ do: 'open', to: 'P1' }]), fixed('sensitive', '价格请商务同事报给您。')); await talking(q); expect((await q.ask('多少钱'))!.kind).toBe('sensitive'); expect(b.calls.join()).not.toContain('machines'); await q.stop();
  });
});

describe('随时能停', () => {
  const long = [{ say: '老设备可以先人工报工，这句话说得长一点好让人来得及按暂停。', do: 'stay' }, { say: '以后再接入采集。', do: 'stay' }, { end: true }];
  it('回答到一半暂停，声音停住；继续后把剩下的讲完', async () => {
    const p = make(guide(long)); await talking(p); const done = p.ask('老设备怎么办'); await until(() => !!p.state.qa?.now);
    p.toggle(); expect(p.state).toMatchObject({ phase: 'answering', held: true }); const n = audio.played.length; await new Promise((r) => setTimeout(r, 500)); expect(audio.played.length).toBe(n); expect(p.state.qa!.busy).toBe(true);
    p.toggle(); expect(p.state.held).toBe(false); expect((await done)!.text).toContain('以后再接入'); expect(p.state.phase).toBe('paused'); await p.stop();
  });
  it('回答到一半停止，马上回到没有演示的状态', async () => {
    const p = make(guide(long)); await talking(p); const done = p.ask('老设备怎么办'); await until(() => !!p.state.qa?.now); p.toggle();
    const t = performance.now(); await p.stop(); expect(performance.now() - t).toBeLessThan(400); await done; expect(p.state.phase).toBe('idle'); expect(p.active).toBe(false);
  });
  it('浏览器还没忙完也马上收起；接着再开始，上一场的收尾不会影响新的一场', async () => {
    const p = make(guide(long)); await talking(p); let free!: () => void; const slow = new Promise<void>((r) => { free = r; }), clear = b.clearOverlay.bind(b); b.clearOverlay = async () => { await slow; await clear(); };
    const done = p.ask('老设备怎么办'); await until(() => !!p.state.qa?.now); const stopped = p.stop(); expect(p.state).toMatchObject({ phase: 'idle', qa: null, subtitle: '' });
    p.announce(pack(), 's'); const again = p.start(pack(), 's'); await new Promise((r) => setTimeout(r, 60)); expect(p.state).toMatchObject({ phase: 'preparing', qa: null }); expect(events.filter((e) => e.type === 'start')).toHaveLength(1);
    free(); await Promise.all([stopped, again, done]); await until(() => p.state.phase === 'running'); expect(events.filter((e) => e.type === 'start')).toHaveLength(2); expect(p.state.qa).toBeNull(); await p.stop();
  });
  it('有人碰了页面，回答也先停下', async () => {
    const p = make(guide(long)); await talking(p); void p.ask('老设备怎么办'); await until(() => !!p.state.qa?.now); b.emit('userInput', { kind: 'click' }); expect(p.state.held).toBe(true); await p.stop();
  });
  it('讲完以后还能接着问，问完仍是讲完的状态；收起来才算结束', async () => {
    const p = make(guide([{ say: '我打开给您看。', do: 'open', to: 'P1' }])); await talking(p); await p.finished(); expect(p.state.phase).toBe('finished');
    await p.ask('老设备怎么办'); expect(b.calls).toContain('goto http://demo.local/machines'); expect(p.state.phase).toBe('finished'); await p.stop(); expect(p.state.phase).toBe('idle');
  });
  it('还在准备时就能取消', async () => { const p = make(guide()); p.announce(pack(), 's'); expect(p.state).toMatchObject({ phase: 'preparing', title: '脚本' }); await p.stop(); expect(p.state.phase).toBe('idle'); });
});

describe('规则', () => {
  it('哪些能点', () => {
    const can = (l: string) => mayClick(seen(l + ' [ref=e1]', 'e1')!);
    for (const l of ['- tab "工序"', '- link "WO-2026-001"', '- button "查看详情"', '- button "筛选"', '- button "关闭"', '- clickable "数控车床 1 号"']) expect(can(l), l).toBe(true);
    for (const l of ['- button "保存"', '- button "新增"', '- button "关闭工单"', '- link "删除"', '- switch "启用"', '- button', '- button "查看并审核"', '- menuitem "提交"', '- textbox "数量"']) expect(can(l), l).toBe(false);
    expect(mayClick(seen('- tab "历史" [disabled] [ref=e1]', 'e1')!)).toBe(false); expect(seen('- tab "历史" [ref=e12]', 'e1')).toBeNull();
  });
  it('找表格里的一行：空格、标点不一样，或者写了两格的内容，也认得', () => {
    const t = '- row: 单号 | 产品\n- row [selected]: WO-2026-001 | 法兰 盘 A型 | 进行中\n- row: WO-2026-002 | 法兰盘 B 型 | 已完成…';
    expect(findRow(t, 'WO-2026-002')!.cell).toBe('WO-2026-002'); expect(findRow(t, '法兰盘A型')!.cell).toBe('法兰 盘 A型'); expect(findRow(t, 'WO-2026-002 | 法兰盘 B 型')!.cell).toBe('WO-2026-002');
    expect(findRow(t, 'WO-2026-002 已完成')!.cell).toBe('WO-2026-002'); expect(findRow(t, 'WO-2026-003')).toBeNull(); expect(findRow(t, '——')).toBeNull();
  });
  it('直接写页面上的文字也找得到；太短的、没有的不算', () => {
    const t = '- heading "维修记录" [ref=e1]\n- text: 复测合格后自动关闭，维修完成\n- button "登记维修记录" [ref=e2]';
    expect(findText(t, '复测合格后 自动关闭')).toEqual({}); expect(findText(t, '维修记录')).toEqual({ ref: 'e1' }); expect(findText(t, 'text: 复测合格后')).toEqual({}); expect(findText(t, '标题 维修记录')).toEqual({ ref: 'e1' }); expect(findText(t, '延迟')).toBeNull(); expect(findText(t, '，')).toBeNull();
  });
  it('一句话讲的是页面上哪一处：点到名的，再是表格，再是标题', () => {
    const tree = '- heading "复盘任务" [level=2]\n- tab "差异阈值" [ref=e3]\n- button "查看" [ref=e4]\n- table\n  - row: A | B', of = (say: string) => spotsFor(tree, say, 'h1').map((s) => s.desc);
    expect(of('超过差异阈值就自动复盘。')).toEqual(['差异阈值', '表格', '页面标题']); expect(of('点“查看”就行。')[0]).toBe('查看'); expect(of('看这一页。')).toEqual(['表格', '页面标题']); expect(spotsFor('- text: 无', '看看。')).toEqual([]);
  });
  it('从模型输出里取 JSON，不管外面包了什么', () => { const r = objects('```json\n[{"say":"有 {括号} 和 \\"引号\\"","do":"stay"},\n{"end":true}, {"sa'); expect(r.found).toEqual([{ say: '有 {括号} 和 "引号"', do: 'stay' }, { end: true }]); expect(r.rest).toBe(', {"sa'); });
  it('资料里点名的页面排在前面，带变量的地址不给', () => {
    const pk = makePack([{ id: 'x', title: '看一张工单', say: '工单。', actions: [{ do: 'goto', url: '/order/{id}' }] }], { pages: [{ url: '/a', title: '换班交接' }, { url: '/b', title: '任务派工', desc: '把任务派给人' }, { url: '/c', title: '首页' }] });
    expect(placesFor(pk, ground({ query: '活儿怎么分', passages: [passage('菜单位置：制造执行系统 › 生产工单管理 › 任务派工。在这里按计划派给人员。')] }), '活儿怎么分').map((p) => [p.id, p.url])).toEqual([['P1', '/b']]);
  });
  it('说正在做什么不用出处，说能不能就要', () => {
    const ps: Passage[] = [{ n: 1, text: '', norm: normalize('报工可以用手机扫码完成') }, { n: 0, text: '', norm: normalize('工单 WO-7 数量 500 齿轮') }], ok = (s: string) => checkShown(s, { passages: ps, given: '怎么报工', words }).ok;
    expect(ok('我点开一张给您看看。')).toBe(true); expect(ok('这张工单做 500 个齿轮。')).toBe(true); expect(ok('可以用手机扫码报工。')).toBe(true);
    // the way a page writes them: 2,162 and 146.0
    const page: Passage[] = [{ n: 0, text: '', norm: normalize('今日浇注 2,162 件 | 产值 1,234,567 | 现存 146.0') }], seenOk = (s: string) => checkShown(s, { passages: page, given: '今天的产量', words }).ok;
    expect(['今天浇注 2,162 件。', '今天浇注 2162 件。', '产值 1,234,567。', '现存 146。'].map(seenOk)).toEqual([true, true, true, true]); expect(['今天浇注 162 件。', '今天浇注 2,163 件。'].map(seenOk)).toEqual([false, false]);
    expect(ok('可以用指纹打卡考勤。')).toBe(false); expect(ok('这张做 800 个。')).toBe(false); expect(ok('不支持离线使用。')).toBe(false);
  });
  it('认得出宣传腔', () => { expect(stiff('一站式平台，助力企业数字化转型。')).toEqual(['宣传册用词']); expect(stiff('您看这台，黄的，在待机。')).toEqual([]); });
});
