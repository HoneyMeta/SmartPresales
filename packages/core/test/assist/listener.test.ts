import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asks, isEcho, sameQuestion, smallTalk } from '../../src/assist/cues.ts';
import { judgeMessages, readVerdict, type Judge, type Verdict } from '../../src/assist/judge.ts';
import { Listener, Meter, REST, REST_CUT, type Need } from '../../src/assist/listener.ts';
import { thinkFilter, withoutThinking } from '../../src/llm/think.ts';

describe('what needs no model to decide', () => {
  it('lets small talk and talk about the call pass', () => {
    for (const t of ['嗯好，谢谢', '嗯嗯', '对对对', '好的好的，没问题', '行吧', '可以的，那就先这样', '明白了，谢谢您', '听得到我说话吗', '你那边能看到屏幕吗？', '稍等一下，我接个电话', '好', '……'])
      expect(smallTalk(t), t).toBe(true);
  });
  it('keeps everything that may be a matter, however short', () => {
    for (const t of ['能不能看到损耗？', '那副产品呢', '听起来挺麻烦的', '好的，那批次混了怎么追', '我们最担心的是过期的原料还会被领走', '对，但是委外回来对不上', '能看到每一批的成本吗', '数据能不能导出'])
      expect(smallTalk(t), t).toBe(false);
  });
  it('recognizes questions without a question mark and worries that are not questions', () => {
    for (const t of ['扫码枪接上就一定能用吗', '回来损耗怎么算', '这个是不是要另外买', '你给我们介绍一下追溯']) expect(asks(t), t).toBe('question');
    for (const t of ['我们担心委外回来以后损耗对不上', '以前上过一套系统吃过亏', '车间的人不愿意用']) expect(asks(t), t).toBe('worry');
    for (const t of ['这个没什么', '我们一共两个车间', '行，先这样定']) expect(asks(t), t).toBe('');
  });
  it('hears our own narration in the recording', () => {
    const say = ['有客户投诉了，怎么查呢？输入成品批号，就能看到用了哪些原料、谁操作的。'];
    expect(isEcho('输入成品批号就能看到用了哪些原料', say)).toBe(true);
    expect(isEcho('有客户投诉了怎么查呢', say)).toBe(true);
    expect(isEcho('那原料换了供应商怎么查', say)).toBe(false);
    expect(isEcho('怎么查', say)).toBe(false);
  });
  it('takes two wordings for one question, but not two matters', () => {
    expect(sameQuestion('委外回来损耗怎么算？', '委外回来的损耗怎么算')).toBe(true);
    expect(sameQuestion('支持 ERP 对接吗', '支持 WMS 对接吗')).toBe(false);
    expect(sameQuestion('过期原料能领吗', '过期原料不能领吗')).toBe(false);
    expect(sameQuestion('保质期 30 天的怎么管', '保质期 60 天的怎么管')).toBe(false);
  });
});

describe('the judge', () => {
  const input = { text: '交给外厂，回来损耗怎么算', prior: ['客户：我们把其中一道工序'] };
  const raw = (o: object) => JSON.stringify({ done: true, need: true, question: '委外回来的损耗怎么算？', quote: '回来损耗怎么算', confidence: 0.9, ...o });
  it('sends only the words and the lines it was given', () => {
    const [, user] = judgeMessages(input);
    expect(user!.content).toBe('前文：\n客户：我们把其中一道工序\n客户刚说：交给外厂，回来损耗怎么算');
    expect(judgeMessages({ text: '嗯', prior: [] })[1]!.content).toBe('客户刚说：嗯');
  });
  it('accepts a verdict and replaces what the model made up', () => {
    expect(readVerdict(raw({}), input)).toEqual({ done: true, need: true, question: '委外回来的损耗怎么算？', quote: '回来损耗怎么算', confidence: 0.9 });
    expect(readVerdict('```json\n' + raw({}) + '\n```', input).need).toBe(true);
    expect(readVerdict(raw({ question: '损耗超过 5% 怎么算？' }), input).question).toBe(input.text);
    expect(readVerdict(raw({ question: 'SAP 里损耗怎么算？' }), input).question).toBe(input.text);
    expect(readVerdict(raw({ quote: '损耗率太高了' }), input).quote).toBe(input.text);
    expect(readVerdict(raw({ need: false }), input).question).toBe('');
    expect(readVerdict(raw({ confidence: '很高' }), input).confidence).toBe(0.5);
  });
  it('does not take prose or half a verdict for one', () => {
    for (const bad of ['需要帮忙', '{"need":true}', '{"need":"是","done":true}', '']) expect(() => readVerdict(bad, input), bad).toThrow();
  });
});

describe('thinking in a streamed reply', () => {
  it('never shows a piece of it, wherever the tags are cut', () => {
    const whole = '<think>客户问的是价格\n不能说</think>这个我请同事给您准确答复。', plain = '这个我请同事给您准确答复。';
    for (let n = 1; n <= 9; n++) {
      const f = thinkFilter(); let out = '';
      for (let i = 0; i < whole.length; i += n) { out += f.push(whole.slice(i, i + n)); expect(plain.startsWith(out), `${n}: ${out}`).toBe(true); }
      expect(out + f.end()).toBe(plain);
    }
    expect(withoutThinking('a < b，<b>粗体</b>')).toBe('a < b，<b>粗体</b>');
    expect(withoutThinking('先说结论<think>没有写完')).toBe('先说结论');
  });
});

describe('listening to a customer', () => {
  let needs: Need<string>[], judge: ReturnType<typeof vi.fn<Judge>>, prepared: Record<string, string>, own: string[], context: boolean, here: boolean, l: Listener<string>, n: number;
  const verdict = (o: Partial<Verdict> = {}): Verdict => ({ need: true, done: true, question: '', quote: '', confidence: 0.9, ...o });
  const piece = (text: string, cut = false) => ({ id: 'p' + ++n, text, cut });
  /** Speech that is recognized 200 ms after it ends. */
  const says = async (text: string, cut = false) => { l.voice(); await vi.advanceTimersByTimeAsync(800); l.recognizing(); await vi.advanceTimersByTimeAsync(200); l.heard(piece(text, cut)); await vi.advanceTimersByTimeAsync(0); };
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  beforeEach(() => {
    vi.useFakeTimers(); needs = []; prepared = {}; own = []; context = true; here = true; n = 0;
    judge = vi.fn<Judge>(async () => verdict());
    l = new Listener<string>({ judge: () => here ? judge : null, lookup: async (t) => prepared[t] ?? null, prior: () => context ? ['客户：前文'] : [], own: () => own, need: (x) => { needs.push(x); }, phase: () => {} });
  });
  afterEach(() => { l.clear(); vi.useRealTimers(); });

  it('ignores thanks and the questions in our own narration without asking anybody', async () => {
    own = ['有客户投诉了，怎么查呢？'];
    await says('嗯好，谢谢'); await says('有客户投诉了怎么查呢'); await pass(5000);
    expect(judge).not.toHaveBeenCalled(); expect(needs).toEqual([]);
  });
  it('puts half a sentence and its rest together and asks once', async () => {
    judge.mockImplementation(async (i) => i.text.includes('损耗') ? verdict({ question: '委外回来的损耗怎么算？' }) : verdict({ done: false, need: false }));
    await says('我们把其中一道工序'); await pass(700);
    expect(needs).toEqual([]);
    await says('交给外厂，回来损耗怎么算'); await pass(5000);
    expect(needs).toHaveLength(1);
    expect(needs[0]).toMatchObject({ question: '委外回来的损耗怎么算？', ids: ['p1', 'p2'], judged: true });
    expect(judge.mock.lastCall![0].text).toBe('我们把其中一道工序交给外厂，回来损耗怎么算');
  });
  it('drops a decision as soon as the customer goes on speaking', async () => {
    let signal: AbortSignal | undefined;
    judge.mockImplementationOnce((_i, s) => { signal = s; return new Promise((r) => setTimeout(() => r(verdict({ question: '第一问' })), 600)); });
    await says('能不能查到批次'); await pass(200);
    l.voice(); expect(signal!.aborted).toBe(true);
    await pass(1000); expect(needs).toEqual([]);
    l.recognizing(); l.heard(piece('还有保质期')); await pass(10);
    expect(needs).toHaveLength(1); expect(needs[0]!.quote || needs[0]!.question).toContain('能不能查到批次还有保质期');
  });
  it('waits for words that are still being recognized', async () => {
    l.voice(); l.recognizing(); l.voice(); l.recognizing();
    l.heard(piece('我们有三个车间')); await pass(100); expect(judge).not.toHaveBeenCalled();
    l.heard(piece('能分开管吗')); await pass(100); expect(judge).toHaveBeenCalledOnce();
  });
  it('does not take a cut at the longest length for a pause', async () => {
    await says('很长的一段话还没有说完', true); await pass(REST_CUT - 100); expect(judge).not.toHaveBeenCalled();
    await pass(200); expect(judge).toHaveBeenCalledOnce();
  });
  it('gives up waiting for the rest: a question counts, a fragment does not', async () => {
    judge.mockResolvedValue(verdict({ done: false, need: false }));
    await says('我们仓库这块'); await pass(REST + 100); expect(needs).toEqual([]);
    await says('那副产品呢'); await pass(REST + 100); expect(needs).toHaveLength(1);
  });
  it('shows an approved answer to these very words without a verdict', async () => {
    prepared['数据能不能导出'] = '能导出。'; judge.mockImplementation(() => new Promise(() => {}));
    await says('数据能不能导出');
    expect(needs[0]).toMatchObject({ prepared: '能导出。', judged: true });
  });
  it('of two questions in one breath the last may have an approved answer of its own, but a condition before it is not dropped', async () => {
    prepared['数据能不能导出'] = '能导出。'; judge.mockImplementation(() => new Promise(() => {}));
    await says('损耗怎么算'); await says('数据能不能导出'); expect(needs[0]).toMatchObject({ question: '数据能不能导出', prepared: '能导出。' }); expect(needs[0]!.ids).toHaveLength(2);
    needs.length = 0; await says('要是断了网'); await says('数据能不能导出'); expect(needs.filter((n) => n.prepared)).toHaveLength(0);
  });
  it('sends earlier lines only when the context may be used', async () => {
    await says('那副产品呢'); expect(judge.mock.lastCall![0].prior).toEqual(['客户：前文']);
    context = false; await says('那包材呢'); expect(judge.mock.lastCall![0].prior).toEqual([]);
  });
  it('without a judge only the wording counts, and nothing paid may follow', async () => {
    here = false;
    await says('我们担心委外回来以后损耗对不上'); await says('我们一共两个车间');
    expect(needs).toHaveLength(1); expect(needs[0]!.judged).toBe(false);
  });
  it('leaves a broken judge alone for a minute and comes back', async () => {
    judge.mockRejectedValue(new Error('429'));
    for (let i = 0; i < 5; i++) await says(`第${i}个问题怎么办`);
    expect(judge).toHaveBeenCalledTimes(3); expect(needs.every((x) => !x.judged)).toBe(true);
    judge.mockResolvedValue(verdict()); await pass(60_000); await says('现在好了吗，能查吗');
    expect(needs.at(-1)!.judged).toBe(true);
  });
  it('does not wait longer than it is worth for a slow judge', async () => {
    vi.useRealTimers();
    judge.mockImplementation((_i, s) => new Promise((_r, no) => s!.addEventListener('abort', () => no(new Error('timeout')))));
    const t = performance.now(); l.heard(piece('能不能对接 ERP'), false);
    await vi.waitFor(() => expect(needs).toHaveLength(1), 4000);
    expect(needs[0]!.judged).toBe(false); expect(performance.now() - t).toBeLessThan(3500);
  });
  it('forgets everything when it is switched off', async () => {
    judge.mockImplementation(() => new Promise((r) => setTimeout(() => r(verdict()), 300)));
    await says('能不能对接'); l.clear(); await pass(5000); expect(needs).toEqual([]);
  });
  it('recovers when a voice is never followed by words', async () => {
    judge.mockResolvedValue(verdict({ question: '能分开管吗？' }));
    l.voice(); l.recognizing(); l.voice(); l.heard(piece('能分开管吗')); await pass(1000); expect(needs).toEqual([]);
    await pass(12_000); expect(needs).toHaveLength(1);
  });
  it('counts over a sliding window', () => {
    let t = 0; const m = new Meter([[2, 100], [3, 1000]], () => t);
    expect([m.take(), m.take(), m.take()]).toEqual([true, true, false]);
    t = 150; expect([m.take(), m.take()]).toEqual([true, false]);
    t = 900; expect(m.take()).toBe(false);
    t = 1200; expect(m.take()).toBe(true);
  });
});
