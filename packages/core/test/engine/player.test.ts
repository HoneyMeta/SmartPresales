import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clockPlayback, defaultPlayerSettings, DemoPlayer, FILLERS, timeline, type PlayerSettings } from '../../src/engine/player.ts';
import type { SessionEvent } from '../../src/engine/types.ts';
import type { Answerer } from '../../src/rag/types.ts';
import type { LlmClient } from '../../src/llm/types.ts';
import { StepSchema } from '../../src/pack/schema.ts';
import { SpeechService } from '../../src/speech/service.ts';
import { writeWav } from '../../src/speech/audio.ts';
import { FakeAudio, FakeBrowser, fakeVoice, makePack, until } from './fake.ts';

let dir: string, b: FakeBrowser, audio: FakeAudio, voice: ReturnType<typeof fakeVoice>, events: SessionEvent[], settings: PlayerSettings;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sp-')); b = new FakeBrowser(); b.present.add('*'); audio = new FakeAudio(); voice = fakeVoice(); events = []; settings = { ...defaultPlayerSettings, gapMs: 1 }; });
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const make = (o: { answerer?: Answerer; llm?: LlmClient; speech?: SpeechService } = {}) => {
  const p = new DemoPlayer({ browser: b, audio, speech: o.speech ?? new SpeechService({ cacheDir: dir, engines: () => [voice] }), answerer: o.answerer ?? null, llm: o.llm ?? null, settings: () => settings });
  p.onEvent((e) => events.push(e)); return p;
};
const kinds = (t: SessionEvent['type']) => events.filter((e) => e.type === t) as any[];
const answerer = (text = '可以的。', delay = 5): Answerer => ({ ask: async (_q, o) => { await new Promise((r) => setTimeout(r, delay)); if (o?.signal?.aborted) throw new Error('已取消'); o?.onSentence?.(text); return { kind: 'answered', text, sources: [{ n: 1, title: '手册', path: ['质量'], uri: 'a.md', quote: 'q' }], hits: [], confidence: 0.9, ms: { rewrite: 0, search: 0, firstToken: 0, total: delay } }; } });

describe('自动演示', () => {
  it('播放速度：时间按片段自己的算，走得快；演示中途改也马上变', async () => {
    let rate = 2, last = 0; const t = performance.now(), pb = clockPlayback(600, (ms) => { last = ms; if (ms > 300) rate = 4; }, () => rate, 5); await pb.done; const took = performance.now() - t;
    expect(last).toBeGreaterThan(500); expect(took).toBeGreaterThan(200); expect(took).toBeLessThan(560);   // 600 at normal speed
  });
  it('按顺序操作、讲解、显示字幕，结束后清掉画面', async () => {
    const p = make();
    await p.start(makePack([
      { id: 'a', title: '一', say: '这是第一步。讲两句话。', actions: [{ do: 'goto', url: '/one' }, { do: 'click', target: '#x' }] },
      { id: 'b', title: '二', say: '这是第二步。', actions: [{ do: 'click', target: '#y' }] },
    ]), 's');
    await p.finished();
    expect(p.state.phase).toBe('finished');
    expect(b.calls.filter((c) => !c.startsWith('closeDialogs'))).toEqual(['goto http://demo.local/one', 'click #x', 'click #y', 'clear']);
    expect(b.subtitles.filter(Boolean)).toEqual(['这是第一步。', '讲两句话。', '这是第二步。']);
    expect(kinds('step-done').map((e) => [e.id, e.degraded, e.skipped])).toEqual([['a', false, false], ['b', false, false]]);
    expect(kinds('end')[0].reason).toBe('finished');
  });

  it('刚打开的页面不再打开一遍；换过页、没说刚打开过，都照常打开', async () => {
    const pk = (first: string) => makePack([{ id: 'a', title: '一', say: '这是第一步。', actions: [{ do: 'goto', url: first }, { do: 'click', target: '#x' }, { do: 'goto', url: '/' }] }]);
    const run = async (first: string, opened?: boolean) => { await b.openTab('http://demo.local/'); b.calls = []; const p = make(); await p.start(pk(first), 's', { opened }); await p.finished(); return b.calls.filter((c) => /^(goto|click)/.test(c)); };
    expect(await run('/', true)).toEqual(['click #x', 'goto http://demo.local/']);
    expect(await run('/one', true)).toEqual(['goto http://demo.local/one', 'click #x', 'goto http://demo.local/']);
    expect(await run('/')).toEqual(['goto http://demo.local/', 'click #x', 'goto http://demo.local/']);
  });

  it('timing 决定先操作还是先讲', async () => {
    const p = make(); const order: string[] = [];
    const act = b.act.bind(b); b.act = async (a, o) => { if (a.do === 'click') order.push('click'); return act(a, o); };
    const play = audio.play.bind(audio); audio.play = (c, t) => { order.push('talk'); return play(c, t); };
    await p.start(makePack([{ id: 'a', title: '一', say: '先讲后做。', timing: 'after', actions: [{ do: 'click', target: '#x' }] }, { id: 'b', title: '二', say: '先做后讲。', timing: 'before', actions: [{ do: 'click', target: '#x' }] }]), 's');
    await p.finished();
    expect(order).toEqual(['talk', 'click', 'click', 'talk']);
  });

  it('页面检查等按句执行的操作也做完：第二句才点开的内容不会误报', async () => {
    const p = make(); b.present = new Set(['#row']);
    const act = b.act.bind(b), check = b.check.bind(b), order: string[] = [];
    b.act = async (a, o) => { const r = await act(a, o); if (a.do === 'click') { order.push('click'); b.present.add('#detail'); } return r; };
    b.check = async (c) => { order.push('check'); return check(c); };
    await p.start(makePack([{ id: 'a', title: '一', say: '先看列表。再点开一条。', actions: [{ do: 'goto', url: '/one' }, { do: 'click', target: '#row', at: 1 }, { do: 'highlight', target: '#detail', at: 1, optional: true }], check: { visible: '#detail' } }]), 's');
    await p.finished();
    expect(order).toEqual(['click', 'check']); expect(kinds('step-done')[0].degraded).toBe(false);
  });
  it('操作按书写顺序执行：没标时间的跟在前一个后面，前一个失败就不往下做', async () => {
    const actions = [{ do: 'goto', url: '/one' }, { do: 'click', target: '#add', at: 1 }, { do: 'type', target: '#name', text: 'x' }, { do: 'click', target: '#save' }] as const;
    const p = make(); await p.start(makePack([{ id: 'a', title: '一', say: '第一句话。第二句话。', actions: [...actions] }]), 's'); await p.finished();
    expect(b.calls.filter((c) => /^(goto|click|type)/.test(c))).toEqual(['goto http://demo.local/one', 'click #add', 'type #name', 'click #save']);
    b.calls = []; b.present = new Set(['#name', '#save']); const q = make(); await q.start(makePack([{ id: 'a', title: '一', say: '第一句话。第二句话。', actions: [...actions] }]), 's'); await q.finished();
    expect(b.calls.filter((c) => /^(goto|click|type)/.test(c))).toEqual(['goto http://demo.local/one', 'click #add']);
  });
  it('没有讲解词的步骤，按句执行的操作照样执行', async () => {
    const p = make();
    await p.start(makePack([{ id: 'a', title: '一', actions: [{ do: 'click', target: '#x', at: 1 }] }]), 's');
    await p.finished(); expect(b.calls).toContain('click #x');
  });

  it('要点依次圈出来，页面没到位之前不圈', async () => {
    const p = make(); b.actDelay = 20;
    await p.start(makePack([{ id: 'a', title: '一', say: '第一句话。第二句话。第三句话。', actions: [{ do: 'goto', url: '/one' }], points: [{ text: 'p1', target: '#1' }, { text: 'p2', target: '#2' }, { text: 'p3' }] }]), 's');
    await p.finished();
    expect(b.highlights.filter(Boolean)).toEqual(['#1', '#2']);
    expect(p.state.pointIndex).toBe(2);
  });

  it('选择器找不到时继续讲，标记这一步；onFail: skip 直接跳到下一步', async () => {
    b.present = new Set(['#ok']);
    const p = make();
    await p.start(makePack([
      { id: 'a', title: '一', say: '这一步操作会失败。', actions: [{ do: 'click', target: '#gone' }, { do: 'click', target: '#ok' }] },
      { id: 'b', title: '二', say: '这一步失败后跳过，后面这句话很长很长很长不会全部念完的。', onFail: 'skip', actions: [{ do: 'click', target: '#gone' }] },
      { id: 'c', title: '三', say: '正常。', actions: [{ do: 'click', target: '#ok' }] },
    ]), 's');
    await p.finished();
    expect(kinds('step-done').map((e) => [e.id, e.degraded, e.skipped])).toEqual([['a', true, false], ['b', true, true], ['c', false, false]]);
    expect(kinds('notice').map((e) => e.text)[0]).toContain('“一”没有操作成功');
    // what follows a failed action depends on it, so it is not tried
    expect(b.calls.filter((c) => c === 'click #ok')).toHaveLength(1);
  });

  it('读到的数据可以用在后面的地址和讲解词里，没取到就不打开残缺的地址', async () => {
    const p = make();
    await p.start(makePack([
      { id: 'a', title: '一', say: '工单编号是{wo}。', actions: [{ do: 'fetch', url: '/api/x', save: { wo: 'items.0.id' } }, { do: 'goto', url: '/e/work_order?id={wo}' }] },
      { id: 'b', title: '二', say: '没有取到。', actions: [{ do: 'goto', url: '/x?id={none}', optional: true }] },
    ]), 's');
    await p.finished();
    expect(b.calls).toContain('goto http://demo.local/e/work_order?id=42');
    expect(voice.said).toContain('工单编号是42。');
    expect(b.calls.some((c) => c.includes('none'))).toBe(false);
  });

  it('语音坏了用备用语音，都坏了只显示字幕，不会停下来', async () => {
    const bad = fakeVoice({ id: 'bad/v', synth: async () => { throw new Error('余额不足'); } });
    let p = make({ speech: new SpeechService({ cacheDir: dir, engines: () => [bad, voice] }) });
    await p.start(makePack([{ id: 'a', title: '一', say: '换备用语音。' }]), 's'); await p.finished();
    expect(kinds('notice')[0].text).toContain('余额不足');
    expect(voice.said).toEqual(['换备用语音。']);
    b.subtitles = [];
    p = make({ speech: new SpeechService({ cacheDir: dir, engines: () => [bad] }) });
    await p.start(makePack([{ id: 'a', title: '一', say: '好。' }]), 's'); await p.finished();
    expect(p.state.phase).toBe('finished'); expect(b.subtitles).toContain('好。');
  });
});

describe('暂停、跳转、续讲', () => {
  const long = '这是一句用来测试暂停的很长的话。后面还有第二句话。最后是第三句话。';
  it('暂停后从被打断的那句重新讲', async () => {
    const p = make();
    await p.start(makePack([{ id: 'a', title: '一', say: long }]), 's');
    await until(() => p.state.subtitle === '后面还有第二句话。');
    p.pause(); const n = b.subtitles.length;
    await new Promise((r) => setTimeout(r, 60));
    expect(p.state.phase).toBe('paused'); expect(b.subtitles.length).toBe(n);
    await p.resume(); await p.finished();
    expect(audio.played[0]!.from[0]).toBeGreaterThan(100);
    expect(b.subtitles.filter((s) => s === '后面还有第二句话。').length).toBeGreaterThan(1);
  });

  it('续讲时页面被人点走了会回去，会改数据的操作不重做', async () => {
    const p = make();
    await p.start(makePack([{ id: 'a', title: '一', say: long, actions: [{ do: 'goto', url: '/one' }, { do: 'click', target: '#tab' }, { do: 'click', target: '#save', writes: true }], check: { visible: '#ok' } }]), 's');
    await until(() => b.calls.includes('click #save') && p.state.subtitle !== '');
    p.pause(); b.url = 'http://demo.local/elsewhere'; b.calls = [];
    await p.resume();
    expect(b.calls).toEqual(['navigate http://demo.local/one', 'click #tab']);
    p.pause(); b.hasTab = false; b.calls = [];                   // the page was closed altogether
    await p.resume();
    expect(b.calls).toEqual(['openTab http://demo.local/one', 'click #tab']);
    await p.finished();
  });

  it('浏览器被关掉再打开，从这一步开头接着讲；只是断了一下连接就从停下的地方接着讲', async () => {
    const p = make();
    await p.start(makePack([{ id: 'a', title: '一', say: long, actions: [{ do: 'goto', url: '/one' }, { do: 'click', target: '#tab' }, { do: 'click', target: '#save', writes: true }] }, { id: 'b', title: '二', say: long }]), 's');
    await until(() => b.calls.includes('click #save') && p.state.subtitle !== ''); b.emit('status', b.status());
    b.conn = false; b.emit('status', b.status()); p.pause(); b.conn = true; b.emit('status', b.status()); b.calls = []; await p.resume(); expect(b.calls).toEqual([]);
    b.conn = false; b.emit('status', b.status()); p.pause(); b.conn = true; b.url = 'about:blank'; b.emit('status', b.status()); b.calls = []; await p.resume();
    await until(() => b.calls.includes('click #tab')); expect(b.calls.find((c) => c.startsWith('goto') || c.startsWith('navigate'))).toContain('/one'); expect(b.calls).not.toContain('click #save'); expect(p.state.step?.id).toBe('a');
    await p.finished();
  });

  it('回到做过的步骤，会改数据的操作不再执行', async () => {
    const p = make();
    await p.start(makePack([{ id: 'a', title: '一', say: '保存一次。', timing: 'before', actions: [{ do: 'click', target: '#save', writes: true }] }, { id: 'b', title: '二', say: long }]), 's');
    await until(() => p.state.step?.id === 'b' && p.state.subtitle !== '');
    p.prev(); await until(() => p.state.step?.id === 'a' && p.state.subtitle !== '');
    await p.finished();
    expect(b.calls.filter((c) => c === 'click #save')).toHaveLength(1);
  });

  it('下一步、指定步骤、停止都立刻生效', async () => {
    const p = make();
    await p.start(makePack([{ id: 'a', title: '一', say: long }, { id: 'b', title: '二', say: long }, { id: 'c', title: '三', say: long }]), 's');
    await until(() => p.state.subtitle !== ''); p.next();
    await until(() => p.state.step?.id === 'b' && p.state.subtitle !== ''); p.goto('c');
    await until(() => p.state.step?.id === 'c' && p.state.subtitle !== '');
    const t = performance.now(); await p.stop();
    expect(performance.now() - t).toBeLessThan(800);
    expect(p.state.phase).toBe('idle'); expect(kinds('end')[0].reason).toBe('stopped');
    expect(kinds('step-done').map((e) => e.skipped)).toEqual([true, true, true]);
  });

  it('有人动了页面就暂停；快捷键能控制', async () => {
    const p = make();
    await p.start(makePack([{ id: 'a', title: '一', say: long }, { id: 'b', title: '二', say: long }]), 's');
    await until(() => p.state.subtitle !== '');
    b.emit('userInput', { kind: 'click' }); expect(p.state.phase).toBe('paused');
    b.emit('hotkey', { name: 'pause' }); await until(() => p.state.phase === 'running');
    b.emit('hotkey', { name: 'next' }); await until(() => p.state.step?.id === 'b');
    await p.stop();
  });

  it('从中间开始会先进到那一章的页面，并补上前面查过的数据', async () => {
    const p = make();
    await p.start(makePack([
      { id: 'a', title: '一', say: '一。', actions: [{ do: 'fetch', url: '/api/x', save: { wo: 'id' } }, { do: 'goto', url: '/wo?id={wo}' }] },
      { id: 'b', title: '二', say: '二。', actions: [{ do: 'click', target: '#detail' }] },
    ], { section: { enter: { url: '/home' } } }), 's', { from: 'b' });
    await p.finished();
    expect(b.calls.filter((c) => /goto|click|fetch/.test(c))).toEqual(['goto http://demo.local/home', 'fetch http://demo.local/api/x', 'goto http://demo.local/wo?id=42', 'click #detail']);
  });
});

describe('提问', () => {
  it('隐蔽时读当前页并在本机回答，不发网页卡片、不朗读、不写入团队演示日志', async () => {
    let hidden = true;
    const seen: string[] = [], ask = answerer('这是内部参考。');
    const p = new DemoPlayer({ browser:b, audio, speech:new SpeechService({cacheDir:dir,engines:()=>[voice]}),
      answerer:ask, llm:null, settings:()=>settings, get privateReplies(){return hidden;},
      readPage:async q=>{seen.push(q);return {title:'当前页面 · 工艺卡',text:'左侧导航「工艺卡」',focus:'工艺卡',limited:true};} });
    p.onEvent(e=>events.push(e));
    await p.start(makePack([{id:'a',title:'一',say:'演示讲解中的一句话。这一句用于等待提问。'}]),'s');
    await until(()=>!!p.state.subtitle);
    await p.ask('当前页面的工艺卡是什么');
    expect(seen).toEqual(['当前页面的工艺卡是什么']);
    expect(p.state.qa?.answer).toBe('这是内部参考。');
    expect(b.cards.filter(Boolean)).toEqual([]);
    expect(voice.said).not.toContain('这是内部参考。');
    expect(kinds('question')).toHaveLength(0);
    hidden=false; p.hidePublicReply();
    expect(p.state.qa).toBeNull();
    await p.stop();
  });
  it('私有演示只用本机菜单定位和资料答疑，不把页面传给模型，答完恢复高亮', async () => {
    let read = 0, guide = 0;
    b.snapshot = async () => { read++; throw new Error('no live page in prompts'); };
    const llm: LlmClient = { id: 'test', vision: false, chat: async () => { guide++; throw new Error('no guide'); } };
    const a = answerer('可查看领料申请。');
    a.ground = async () => { throw new Error('no live planning'); };
    const p = new DemoPlayer({ browser: b, audio, speech: new SpeechService({ cacheDir: dir, engines: () => [voice] }), answerer: a, llm, guide: llm, documentsOnly: true, settings: () => ({ ...settings, liveAnswers: true }) });
    const pack = makePack([{ id: 'a', title: '首页', say: '这是一句用来测试现场讲解的长句。接着看下一步。', actions: [{ do: 'highlight', target: '#table' }] }], { pages: [{ url: '/requests', title: '领料申请' }] });
    await p.start(pack, 's'); await until(() => p.state.subtitle !== '' && b.calls.includes('highlight #table'));
    const initial = read;
    const reply = await p.ask('左边的领料申请是什么');
    expect(reply?.kind).toBe('answered'); expect(read).toBe(initial); expect(guide).toBe(0);
    expect(b.highlights.slice(-2)).toEqual(['领料申请', '#table']);
    expect(p.state.phase).toBe('paused'); await p.resume(); await p.stop();
  });
  it('停下来回答，念答案、显示出处，然后等人点继续', async () => {
    const p = make({ answerer: answerer('可以按批次追溯。') });
    await p.start(makePack([{ id: 'a', title: '一', say: '这是一句用来测试提问的很长的话。后面还有第二句话。' }]), 's');
    await until(() => p.state.subtitle !== '');
    const a = await p.ask('能追溯吗');
    expect(a?.kind).toBe('answered'); expect(p.state.phase).toBe('paused');
    expect(voice.said).toContain('可以按批次追溯。');
    expect(p.state.qa).toMatchObject({ answer: '可以按批次追溯。', sources: ['手册 › 质量'], busy: false });
    expect(b.cards).toEqual(['question:能追溯吗', 'answer:能追溯吗']);
    await p.resume(); await p.finished();
    expect(kinds('question')[0]).toMatchObject({ question: '能追溯吗', kind: 'answered', stepId: 'a' });
    expect(p.state.phase).toBe('finished');
  });
  it('设置了自动继续就自己接着讲；答到一半点继续会打断', async () => {
    settings.resumeAfterAnswer = true;
    const p = make({ answerer: answerer('答案。') });
    await p.start(makePack([{ id: 'a', title: '一', say: '这是一句用来测试提问的很长的话。后面还有第二句话。' }]), 's');
    await until(() => p.state.subtitle !== ''); await p.ask('问'); expect(p.state.phase).toBe('running'); await p.finished();
    settings.resumeAfterAnswer = false;
    const q = make({ answerer: answerer('这是一个特别特别长的答案'.repeat(20) + '。') });
    await q.start(makePack([{ id: 'a', title: '一', say: '这是一句用来测试提问的很长的话。后面还有第二句话。' }]), 's');
    await until(() => q.state.subtitle !== ''); const asked = q.ask('问'); await until(() => q.state.phase === 'answering' && q.state.qa!.answer !== '');
    await q.resume(); await asked; await until(() => q.state.phase === 'running'); await q.finished();
  });
  it('一秒没有答案就先应一句；应的话不进答案和记录，答得快就不说', async () => {
    const p = make({ answerer: answerer('可以拆分。', 1150) });
    await p.start(makePack([{ id: 'a', title: '一', say: '这是一句用来测试提问的很长的话。' }]), 's');
    await until(() => p.state.subtitle !== ''); await p.ask('工单能拆分吗');
    expect(voice.said.slice(-2)).toEqual([FILLERS[0], '可以拆分。']);
    expect(p.state.qa!.answer).toBe('可以拆分。'); expect(kinds('question')[0]).toMatchObject({ answer: '可以拆分。' });
    await p.stop();
  });
  it('没有配置大模型时说固定的话，不会报错', async () => {
    const p = make();
    await p.start(makePack([{ id: 'a', title: '一', say: '这是一句用来测试提问的很长的话。' }]), 's');
    await until(() => p.state.subtitle !== '');
    expect((await p.ask('多少钱'))?.text).toContain('记下来');
    await p.stop();
  });
});

describe('演示中的停止键', () => {
  const line = '这是一句很长的讲解。' + '这是被客户打断的那一句'.repeat(20) + '。';
  const run = async (asker: Answerer = answerer()) => {
    const p = make({ answerer: asker });
    await p.start(makePack([{ id:'a', title:'原步骤', say:line }, { id:'b', title:'下一步', say:'不应跳过。' }]), 's');
    await until(() => p.state.subtitle.includes('客户'));
    return p;
  };

  it('输入框自动暂停，停止朗读后从本句继续，再点才结束演示', async () => {
    const p = await run(answerer('回答内容'.repeat(120) + '。'));
    p.pauseForQuestion();
    const q = p.ask('一个问题'); await until(() => !!p.state.qa?.now);
    const id = p.state.interruption!.id;
    p.pause(); expect(p.state.held).toBe(true);
    await p.stopControl(id); await q;
    expect(p.state).toMatchObject({phase:'running', index:0, qa:null, held:false});
    expect(b.cards.at(-1)).toBe(null); expect(audio.played[0]!.from.at(-1)).toBeGreaterThan(0);
    expect(kinds('end')).toHaveLength(0);
    await p.stopControl(id); expect(p.active).toBe(true); // delayed second event for the old button
    await p.stopControl(); expect(p.state.phase).toBe('idle');
    expect(kinds('end')).toHaveLength(1);
  });

  it('慢模型不响应中止时也能立刻返回，迟到的文本不能在下一次提问中出现', async () => {
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    const p = await run({ ask: async (q,o) => {
      if (q === '慢问题') { await wait; o?.onSentence?.('不许再念。'); return answerer('迟到。').ask(q); }
      return answerer('新回答。').ask(q, o);
    } });
    const slow = p.ask('慢问题'); const oldId = p.state.interruption!.id;
    await p.stopControl(oldId);
    expect(await slow).toBeNull(); expect(p.state.phase).toBe('running');
    const fresh = p.ask('新问题');
    await p.stopControl(oldId); expect(p.state.phase).toBe('answering');
    release(); await fresh;
    expect(p.state.qa?.answer).toBe('新回答。'); expect(voice.said).not.toContain('不许再念。');
    expect(kinds('question').map(x => x.question)).toEqual(['新问题']);
    await p.stopControl(); expect(p.state.phase).toBe('running'); expect(p.state.qa).toBeNull(); await p.stop();
  });

  it('手动暂停后提问，快捷键先收起已经读完的答案，保留暂停', async () => {
    const p = await run(); p.pause('手动暂停'); p.pauseForQuestion();
    await p.ask('问完等我'); expect(p.state.qa?.busy).toBe(false);
    b.emit('hotkey', { name:'stop' }); await until(() => b.cards.at(-1) === null);
    expect(p.state).toMatchObject({phase:'paused',index:0,qa:null});
    expect(audio.played[0]!.from).toHaveLength(0);
    b.emit('hotkey', { name:'stop' }); await p.finished(); expect(p.state.phase).toBe('idle');
  });

  it('陪讲提问后不跳过等待中的手动操作', async () => {
    const p = make({answerer:answerer()});
    await p.start(makePack([{ id:'a',title:'手动',say:'听我讲。',timing:'after',actions:[{do:'click',target:'#tab'}]}]), 's', {mode:'assist'});
    await until(() => p.state.actionPending);
    await p.ask('如何操作'); await p.stopControl();
    expect(p.state).toMatchObject({phase:'waiting',actionPending:true,index:0,qa:null});
    expect(b.calls).not.toContain('click #tab'); p.next(); await until(() => b.calls.includes('click #tab')); await p.stop();
  });

  it('语音识别和会议私答都可以单独取消，过期的回调不影响演示', async () => {
    const p = await run();
    const first = p.beginPrompt('voice')!;
    expect(first.signal.aborted).toBe(false); await p.stopControl(first.id);
    expect(first.signal.aborted).toBe(true); expect(p.state.phase).toBe('running');
    const second = p.beginPrompt('meeting')!; p.finishPrompt(first.id);
    expect(p.state.phase).toBe('answering'); expect(p.state.qa).toBeNull();
    p.finishPrompt(second.id, true); expect(p.state.phase).toBe('paused');
    await p.stopControl(second.id); expect(second.signal.aborted).toBe(true);
    expect(p.state.phase).toBe('running'); expect(kinds('question')).toHaveLength(0); await p.stop();
  });

  it('已经讲完时只收起追问，硬停止仍可直接关闭', async () => {
    const p = make({answerer:answerer('答案。',70)});
    await p.start(makePack([{id:'a',title:'最后一步',say:'完。'}]), 's'); await p.finished();
    const q = p.ask('再问一下'); await p.stopControl(); await q;
    expect(p.state.phase).toBe('finished'); expect(p.state.qa).toBeNull();
    const q2 = p.ask('再问'); await p.stop(); await q2;
    expect(p.state.phase).toBe('idle'); expect(kinds('end')).toHaveLength(1);
  });
});

describe('陪讲', () => {
  it('只操作不出声，点一下走一步；先讲后做的步骤第一下是操作', async () => {
    const p = make();
    await p.start(makePack([{ id: 'a', title: '一', say: '人来讲。', actions: [{ do: 'click', target: '#1' }], points: [{ text: 'p', target: '#p' }] }, { id: 'b', title: '二', say: '先讲。', timing: 'after', actions: [{ do: 'click', target: '#2' }] }]), 's', { mode: 'assist' });
    await until(() => p.state.phase === 'waiting'); expect(b.calls).toContain('click #1'); expect(b.highlights).toContain('#p');
    p.next(); await until(() => p.state.step?.id === 'b' && p.state.phase === 'waiting');
    expect(p.state.actionPending).toBe(true); expect(b.calls).not.toContain('click #2');
    p.next(); await until(() => p.state.phase === 'waiting' && !p.state.actionPending); expect(b.calls).toContain('click #2');
    p.next(); await p.finished();
    expect(audio.played).toHaveLength(0); expect(p.state.phase).toBe('finished');
  });
  it('练习课没操作完时点“下一步”不会跳过，普通脚本照旧', async () => {
    const steps = [{ id: 'a', title: '新建', say: '人来讲。', actions: [{ do: 'click', target: '#1', writes: true }] }, { id: 'b', title: '二', say: '第二步。', actions: [{ do: 'click', target: '#2' }] }];
    for (const practice of [true, undefined]) {
      b.calls = []; b.actDelay = 40; const p = make(), pack = makePack(steps); pack.scripts[0]!.practice = practice;
      await p.start(pack, 's', { mode: 'assist' }); await until(() => p.state.phase === 'running' && p.state.step?.id === 'a'); p.next();
      if (practice) { expect(p.state.notice?.text).toContain('还在操作'); await until(() => p.state.phase === 'waiting'); expect(p.state.notice).toBeNull(); expect(p.state.step?.id).toBe('a'); expect(b.calls).toContain('click #1'); p.next(); }
      await until(() => p.state.step?.id === 'b' && p.state.phase === 'waiting'); await p.stop();
    }
    b.actDelay = 1;
  });
});

describe('元素位置变了', () => {
  const llm = (ref: string | null): LlmClient => ({ id: 'x', vision: false, chat: async () => ({ text: JSON.stringify({ ref, role: 'button', name: '报工', sure: 0.9 }), model: 'x', firstTokenMs: 1, ms: 1 }) });
  const pack = (writes = false) => makePack([{ id: 'a', title: '报工', say: '点一下报工。', actions: [{ do: 'click', target: '#old', ...(writes ? { writes: true } : {}) }] }]);
  beforeEach(() => { b.present = new Set(); b.tree = '- button "报工" [ref=e7]\n- link "首页" [ref=e8]'; });
  it('让模型在页面里找，找到就用，并记下建议', async () => {
    const p = make({ llm: llm('e7') }); await p.start(pack(), 's'); await p.finished();
    expect(b.calls).toContain('click #old ref=e7'); expect(kinds('step-done')[0].degraded).toBe(false);
    expect(kinds('heal')[0]).toMatchObject({ stepId: 'a', action: 0, suggestion: { role: 'button', name: '报工' } });
  });
  it('模型编了一个不存在的元素、或者说不确定，都不点', async () => {
    for (const r of ['e99', null]) { b.calls = []; const p = make({ llm: llm(r) }); await p.start(pack(), 's'); await p.finished(); expect(b.calls.some((c) => c.includes('ref='))).toBe(false); }
  });
  it('会改数据的操作不让模型找', async () => {
    const p = make({ llm: llm('e7') }); await p.start(pack(true), 's'); await p.finished();
    expect(b.calls.some((c) => c.includes('ref='))).toBe(false); expect(kinds('step-done')[0].degraded).toBe(true);
  });
});

it('填写后确认超时会暂停供核对，继续时不重提、不点后续按钮', async () => {
  b.fail.set('click #save', { ok: false, code: 'timeout' });
  const p = make();
  await p.start(makePack([{ id: 'submit', title: '提交', timing: 'before', say: '核对提交结果。', actions: [
    { do: 'click', target: '#save', writes: true }, { do: 'click', target: '#next' },
  ] }]), 's');
  await until(() => p.state.phase === 'paused');
  expect(p.state.notice?.text).toContain('核对');
  b.url = 'http://demo.local/inspected';
  await p.resume(); await p.finished();
  expect(b.calls.filter((c) => c.startsWith('click'))).toEqual(['click #save']);
  expect(b.url).toBe('http://demo.local/inspected');
});

describe('讲的时候一直有框', () => {
  const say = '第一句话说得长一些，先讲讲来龙去脉，前后因果都交代清楚。第二句话也不短，接着往下讲讲这一页。第三句话。', play = async (step: any, manifest = {}) => { const p = make(); await p.start(makePack([{ id: 'a', title: '一', say, ...step }], { manifest }), 's'); await p.finished(); return b.highlights.filter(Boolean); };
  const seen = () => events.filter((e) => e.type === 'action' && e.do === 'highlight').map((e: any) => `${e.desc}${e.auto ? '（自动）' : ''}`), DIALOG = '[role=dialog], [role=alertdialog]';
  beforeEach(() => { b.present = new Set(['#table', '#btn', '#head', '#ok']); voice = fakeVoice({ synth: async (t) => ({ audio: writeWav({ rate: 8000, samples: new Int16Array(t.length * 400).fill(900) }), mime: 'audio/wav' }) }); });
  it('高亮排在后面几句的，开头先圈上要讲的那一处；什么都没写的圈检查里的内容，再没有就圈页面标题', async () => {
    await play({ actions: [{ do: 'goto', url: '/one' }, { do: 'highlight', target: '#table', at: 2 }] }); expect(seen()).toEqual(['#table（自动）', '#table']);
    events = []; await play({ actions: [{ do: 'goto', url: '/one' }], check: { any: [{ visible: '#gone' }, { visible: '#ok' }] } }); expect(seen()).toEqual(['#ok（自动）']);
    events = []; b.highlights = []; expect(await play({ actions: [{ do: 'goto', url: '/one' }] }, { heading: '#head' })).toEqual(['#head']);
  });
  it('高亮马上就到就不多此一举；特意取消的不补', async () => {
    await play({ actions: [{ do: 'goto', url: '/one' }, { do: 'highlight', target: '#table' }] }); expect(seen()).toEqual(['#table']);
    b.highlights = []; expect(await play({ actions: [{ do: 'goto', url: '/one' }, { do: 'unhighlight' }] }, { heading: '#head' })).toEqual([]);
  });
  it('点开以后圈弹窗；要圈的找不到，圈页面标题', async () => {
    const act = b.act.bind(b); b.act = async (a, o) => { const r = await act(a, o); if (a.do === 'click') { b.present.delete('#btn'); b.present.add(DIALOG); } return r; };
    await play({ actions: [{ do: 'goto', url: '/one' }, { do: 'click', target: '#btn', at: 1 }] }, { heading: '#head' }); expect(seen()).toEqual(['#btn（自动）', `${DIALOG}（自动）`]);
    b.act = act; b.highlights = []; b.fail.set('highlight #gone', { ok: true, message: '已忽略：找不到元素' });
    expect(await play({ actions: [{ do: 'goto', url: '/one' }, { do: 'highlight', target: '#gone', optional: true }] }, { heading: '#head' })).toEqual(['#head']);
  });
  it('一句话里有几处，轮流圈；页面来得晚，也不会一闪而过', async () => {
    const at: [string, number][] = [], act = b.act.bind(b); b.act = async (a, o) => { if (a.do === 'goto') await new Promise((r) => setTimeout(r, 700)); if (a.do === 'highlight') at.push([a.target as string, performance.now()]); return act(a, o); };
    await play({ actions: [{ do: 'goto', url: '/one' }, { do: 'highlight', target: '#table', at: 0 }, { do: 'highlight', target: '#btn', at: 0 }, { do: 'highlight', target: '#ok', at: 1 }] });
    expect(at.map((x) => x[0])).toEqual(['#table', '#btn', '#ok']); expect(at[1]![1] - at[0]![1]).toBeGreaterThan(300); expect(at[2]![1] - at[1]![1]).toBeGreaterThan(300);
  });
  it('暂停、提问回来，框还在', async () => {
    const p = make({ answerer: answerer('可以。') }); await p.start(makePack([{ id: 'a', title: '一', say, actions: [{ do: 'goto', url: '/one' }, { do: 'highlight', target: '#table' }] }]), 's');
    await until(() => b.calls.includes('highlight #table') && p.state.subtitle !== ''); await p.ask('能拆分吗'); b.highlights = []; await p.resume(); expect(b.highlights).toEqual(['#table']); await p.stop();
  });
  it('陪讲时也圈', async () => { const p = make(); await p.start(makePack([{ id: 'a', title: '一', say: '人来讲。', actions: [{ do: 'goto', url: '/one' }], check: { visible: '#ok' } }]), 's', { mode: 'assist' }); await until(() => p.state.phase === 'waiting'); expect(seen()).toEqual(['#ok（自动）']); await p.stop(); });
});

describe('时间安排', () => {
  const cues = [{ text: '第一句。', start: 0, end: 1000 }, { text: '第二句。', start: 1000, end: 3000 }, { text: '第三句。', start: 3000, end: 4000 }];
  it('操作可以对准第几句或百分比，没标的跟在前一个后面', () => {
    const s = StepSchema.parse({ id: 'a', title: 'a', say: '第一句。第二句。第三句。', actions: [{ do: 'click', target: '#a', at: 1 }, { do: 'click', target: '#b', at: '90%' }, { do: 'click', target: '#c' }] });
    expect(timeline(s, cues, 4000)).toEqual([{ at: 1000, action: 0 }, { at: 3600, action: 1 }, { at: 3600, action: 2 }]);
  });
  it('对准同一句的几处高亮平分这一句；句子太短就多占一点，后面的操作等它们看完；尽量落在字幕换行的地方', () => {
    const cues = [{ text: '第一句。', start: 0, end: 4000 }, { text: '第二句。', start: 4000, end: 12000 }, { text: '第三句。', start: 12000, end: 14000 }];
    const hl = (t: string, at?: number) => ({ do: 'highlight', target: t, ...(at === undefined ? {} : { at }) }), of = (...actions: any[]) => timeline(StepSchema.parse({ id: 'a', title: 'a', say: '第一句。第二句。第三句。', actions }), cues, 14000);
    expect(of(hl('#a', 1), hl('#b', 1))).toEqual([{ at: 4000, action: 0 }, { at: 8000, action: 1 }]);
    expect(of(hl('#a', 0), hl('#b', 0), hl('#c', 0), { do: 'click', target: '#d' }, hl('#e', 2))).toEqual([{ at: 0, action: 0 }, { at: 1800, action: 1 }, { at: 4000, action: 2 }, { at: 5400, action: 3 }, { at: 12000, action: 4 }]);
    // without a time: the first with the page, the others one after another
    expect(of({ do: 'goto', url: '/' }, hl('#a'), hl('#b'))).toEqual([{ at: 2000, action: 2 }]);
  });
  it('念出要点时，每个要点对准它自己的那句', () => {
    const s = StepSchema.parse({ id: 'a', title: 'a', say: '第一句。', points: [{ text: '第二句' }, { text: '第三句' }] });
    expect(timeline(s, cues, 4000, true)).toEqual([{ at: 1000, point: 0 }, { at: 3000, point: 1 }]);
  });
});
