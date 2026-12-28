// Automatic help in a staff meeting, from the customer's words to the card, with a fake recognizer, judge, knowledge base and model.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Judge, Verdict } from '@smartpresales/core/assist/judge';
import type { CodeLook } from '@smartpresales/core/codemap/index';
import type { ChatMessage, ChatOptions } from '@smartpresales/core/llm/types';
import type { Runtime } from '../src/main/runtime.ts';
import { MeetingDesk } from '../src/main/meeting.ts';
import type { TeamView } from '../src/shared/events.ts';
import { asMarkdown, assistText, codeNote, followUps, groundsOf, type MeetingOptions, type MeetingStatus, type Utterance } from '../src/shared/meeting.ts';

const opts: MeetingOptions = { consent: true, title: '第二次会议', mode: 'text', mic: true, system: true, transcribe: true, micRole: 'presenter', systemRole: 'customer', sourceId: '' };
const wav = new Uint8Array(3000); wav.set([82, 73, 70, 70]);
const PRIVATE = '电话 13900001234';
type Gate = { say(t: string): void; end(): void; fail(): void; signal: AbortSignal; prompt: string };
let fake: { selected: unknown; soloPack: string };
let look: ReturnType<typeof vi.fn<(q: string) => Promise<CodeLook>>>;
let desk: MeetingDesk, id: string, root: string, heard: string, judge: ReturnType<typeof vi.fn<Judge>>, asked: Gate[], page: ReturnType<typeof vi.fn>, view: TeamView, selected: Record<string, unknown>, player: { phase: string; step?: { say: string } }, noJudge: boolean, broken: number, emitted: ReturnType<typeof vi.fn>;
const verdict = (o: Partial<Verdict> = {}): Verdict => ({ need: true, done: true, question: '', quote: '', confidence: 0.9, ...o });
const state = () => desk.status() as MeetingStatus, cards = () => state().assist.cards, shown = () => cards().find((c) => c.id === state().assist.shown);
const settle = () => new Promise((r) => setTimeout(r, 15));
async function says(text: string, channel: 'system' | 'mic' = 'system') { heard = text; if (channel === 'system') desk.voice(id, 'system'); await desk.speech(id, channel, 0, wav); await settle(); }

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'sp-assist-')); asked = []; noJudge = false; broken = 0; heard = '';
  view = { url: 'https://team.test', phase: 'in', online: true, user: { id: 'staff', role: 'member', mfaBound: true } } as unknown as TeamView;
  selected = { customerId: 'food', siteId: 'a', pack: 'food', browseOnly: false }; player = { phase: 'idle' };
  judge = vi.fn<Judge>(async () => verdict());
  page = vi.fn(async () => ({ title: '当前页面 · 委外单', text: '列表「委外单」' }));
  emitted = vi.fn(); look = vi.fn(async () => ({ state: 'off' as const, hits: [] }));
  const chat = (m: ChatMessage[], o: ChatOptions = {}) => new Promise((ok, no) => {
    let text = '';
    asked.push({ signal: o.signal!, prompt: m.map((x) => x.content).join('\n'), say: (t) => { text += t; o.onDelta?.(t); }, end: () => ok({ text }), fail: () => no(new Error('服务断开')) });
  });
  const ground = async (q: string) => broken-- > 0 ? { answer: { kind: 'error', text: '', sources: [], error: '向量出错' }, passages: [] } : q === '数据能不能导出' ? { answer: { kind: 'fixed', text: '能导出成 Excel。', sources: [{ title: '标准答案' }] }, passages: [] }
    : q.includes('多少钱') ? { answer: { kind: 'sensitive', text: '报价请同事给您。', sources: [] }, passages: [] }
      : { strength: q.includes('退料') ? 0.4 : 0.9, passages: q.includes('防错') ? [] : [...(q.includes('损耗') ? [{ uri: 'qa:loss', title: '标准答案', text: '问：委外损耗怎么算\n答：委外回来按合格数入库，差额记成损耗。超过比例会提醒。' }] : []), { uri: 'doc', title: '委外说明', text: '委外收货登记合格数和损耗数。' }] };
  const rt = {
    warm: vi.fn(), selected: selected as Record<string, unknown> | null, soloPack: '', get meetingPack() { return this.selected?.pack ?? this.soloPack; }, team: { view: () => view }, emit: emitted, store: { clean: (x: string) => x }, player: { state: player }, currentPage: page,
    productOf: () => ({ manifest: { id: 'food', name: '示范' }, qa: {} }), packs: { allows: () => true, get: () => ({ manifest: { terms: [] } }) },
    answererFor: () => ({ ground, ask: async () => ({ kind: 'answered', text: '资料原文', sources: [] }) }),
    answerModel: () => ({ id: 'team/answer', chat }), judge: () => noJudge ? null : { by: 'team', name: '团队', judge }, findJudge: async () => {},
    codes: { look }, voices: { localRecognition: async () => ({ transcribe: async () => heard }) },
  };
  fake = rt; desk = new MeetingDesk(rt as unknown as Runtime, root);
  id = (await desk.start(opts, { context: false, page: false })).id;
});
afterEach(() => { desk.invalidate(); rmSync(root, { recursive: true, force: true }); });

describe('automatic help', () => {
  it('is off in every new meeting, and then nothing leaves the computer', async () => {
    await says('委外回来损耗怎么算');
    expect(judge).not.toHaveBeenCalled(); expect(asked).toHaveLength(0); expect(cards()).toEqual([]);
    expect(assistText(state(), 0)).toBe('自动辅助已关闭');
  });
  it('works for somebody without a team, with the product they picked', async () => {
    desk.invalidate(); view = { url: '', phase: 'none', online: false, user: null } as unknown as TeamView; fake.selected = null;
    id = (await desk.start({ ...opts, pack: 'food' }, { context: true, page: false })).id; expect(fake.soloPack).toBe('food');
    await desk.setAssist(id, true); judge.mockResolvedValue(verdict());
    await says('委外回来损耗怎么算'); asked[0]!.say('记成损耗。'); asked[0]!.end(); await settle();
    expect(shown()).toMatchObject({ state: 'done', text: '记成损耗。', sources: ['标准答案', '委外说明'] });
    view = { ...view, phase: 'out' } as TeamView; expect(() => desk.view(id)).toThrow('仅对已验证的管理员和员工开放');
  });
  it('writes an answer piece by piece: approved words first, then the model’s, and keeps only the whole', async () => {
    await desk.setAssist(id, true);
    judge.mockResolvedValue(verdict({ question: '委外回来的损耗怎么算？', quote: '回来损耗怎么算' }));
    await says('交给外厂，回来损耗怎么算');
    expect(shown()).toMatchObject({ state: 'searching', question: '委外回来的损耗怎么算？', lead: '委外回来按合格数入库，差额记成损耗。超过比例会提醒。' });
    asked[0]!.say('<thi'); asked[0]!.say('nk>先想想</think>委外收货时'); expect(shown()).toMatchObject({ state: 'writing', text: '委外收货时' });
    expect(desk.view(id).advice).toHaveLength(0);
    asked[0]!.say('登记合格数，差额就是损耗。'); asked[0]!.end(); await settle();
    expect(shown()).toMatchObject({ state: 'done', basis: 'model', auto: true, text: '委外收货时登记合格数，差额就是损耗。', sources: ['标准答案', '委外说明'] });
    expect(desk.view(id).advice).toHaveLength(1); expect(desk.view(id).advice[0]).toMatchObject({ auto: true, basis: 'model' });
    expect(state().busy).toBe(false);
  });
  it('asks the program only when the documents say little, and keeps the places to our own people', async () => {
    await desk.setAssist(id, true); judge.mockResolvedValue(verdict());
    look.mockResolvedValue({ state: 'found', version: 'v2.1', commit: 'abcdef1', hits: [{ t: '超过加工厂手里的数量，不能退料', kind: 'rule', at: 'food/issue.py:12', api: 'POST /api/issue', item: '委外退料', page: '委外 › 委外退料' }] });
    await says('委外回来损耗怎么算'); expect(look).not.toHaveBeenCalled(); asked[0]!.say('记成损耗。'); asked[0]!.end(); await settle();
    await says('退料退多了系统会拦吗'); expect(look).toHaveBeenCalledOnce();
    expect(asked[1]!.prompt).toContain('委外 › 委外退料：系统会拦下来，并提示：超过加工厂手里的数量，不能退料'); expect(asked[1]!.prompt).not.toMatch(/issue\.py|api\/issue|abcdef1/);
    asked[1]!.say('会拦。'); asked[1]!.end(); await settle();
    // nothing in the documents, but the program answers it: settled
    await says('防错装置坏了还能报工吗'); asked[2]!.say('不能，系统会拦。'); asked[2]!.end(); await settle();
    expect(cards().at(-1)).toMatchObject({ sources: [], note: '', code: { state: 'found', version: 'v2.1' } }); expect(groundsOf(cards().at(-1)!)).toBe(' · 程序说明');
    const m = desk.view(id); expect(followUps(m)).toEqual([]);
    expect(asMarkdown(m)).not.toMatch(/issue\.py|程序说明/); expect(asMarkdown(m, true)).toMatch(/程序说明[\s\S]*food\/issue\.py:12/);
  });
  it('says what only the coming version has, and what could not be looked up', async () => {
    await desk.setAssist(id, true); judge.mockResolvedValue(verdict());
    look.mockResolvedValue({ state: 'next', version: 'v2.1', next: '下一版', hits: [{ t: '从金蝶取回委外订单', kind: 'does', at: 'food/sync.py:8', item: '对接' }] });
    await says('防错装置能不能同步过来'); expect(asked[0]!.prompt).toMatch(/新版本才有[\s\S]*从金蝶取回委外订单/); expect(asked[0]!.prompt).toContain('第一句就说明目前版本没有');
    asked[0]!.say('目前没有，新版本在做。'); asked[0]!.end(); await settle();
    expect(shown()).toMatchObject({ note: expect.stringContaining('别说成现在就能用') }); expect(followUps(desk.view(id))).toMatchObject([{ why: expect.stringContaining('新版本') }]);
    for (const [i, s] of (['denied', 'timeout', 'none'] as const).entries()) {
      look.mockResolvedValue({ state: s, hits: [] }); await says(['防错装置坏了怎么办', '那防错要停产吗', '防错怎么点检'][i]!);
      expect(asked[i + 1]!.prompt).not.toMatch(/"程序说明"|新版本才有/); asked[i + 1]!.say('待核实。'); asked[i + 1]!.end(); await settle();
      const c = cards().at(-1)!; expect(c.code).toMatchObject({ state: s }); expect(codeNote(c.code!)).toMatch(/^程序说明/); expect(groundsOf(c)).toBe(' · 没有依据');
    }
  });
  it('never answers without the documents when the search itself broke off', async () => {
    await desk.setAssist(id, true); judge.mockResolvedValue(verdict());
    // the look for approved wording fails too, then the first look for the answer; the second one works
    broken = 2; await says('委外回来损耗怎么算');
    expect(asked).toHaveLength(1); expect(asked[0]!.prompt).toContain('委外说明'); asked[0]!.end(); await settle();
    broken = 9; await says('委外发料怎么退回来');
    expect(asked).toHaveLength(1); desk.pick(id, 'show', cards().at(-1)!.id); expect(shown()).toMatchObject({ state: 'offer', note: expect.stringContaining('没有查成') });
  });
  it('answers approved questions at once and delicate ones with the fixed words, without a paid model', async () => {
    await desk.setAssist(id, true);
    judge.mockImplementation(() => new Promise(() => {}));
    await says('数据能不能导出'); expect(shown()).toMatchObject({ state: 'done', basis: 'fixed', text: '能导出成 Excel。' });
    judge.mockResolvedValue(verdict({ question: '这套多少钱？' }));
    await says('这套多少钱'); desk.pick(id, 'show', cards().at(-1)!.id);
    expect(shown()).toMatchObject({ state: 'done', basis: 'sensitive', text: '报价请同事给您。' });
    expect(asked).toHaveLength(0);
  });
  it('ignores our side, thanks, and the narration that the loudspeaker plays', async () => {
    await desk.setAssist(id, true);
    Object.assign(player, { phase: 'running', step: { say: '客户投诉了，怎么查是哪一批呢？输入批号就行。' } });
    await says('这个批次怎么查呢', 'mic'); await says('嗯好，谢谢'); await says('怎么查是哪一批呢');
    expect(judge).not.toHaveBeenCalled(); expect(cards()).toEqual([]);
  });
  it('masks what it sends and leaves earlier words out while the context is off', async () => {
    await desk.setAssist(id, true);
    await says('我们有个秘密配方，' + PRIVATE, 'mic');
    await says('这个配方能保密吗，' + PRIVATE);
    expect(JSON.stringify(judge.mock.calls)).not.toMatch(/秘密配方|13900001234/); expect(judge.mock.lastCall![0].prior).toEqual([]);
    expect(asked[0]!.prompt).not.toMatch(/秘密配方|13900001234/); expect(page).not.toHaveBeenCalled();
    desk.setPrefs(id, { context: true, page: true });
    expect(asked[0]!.signal.aborted).toBe(true); expect(cards()).toEqual([]);
    await says('那权限呢');
    expect(judge.mock.lastCall![0].prior.join()).toMatch(/秘密配方/); expect(asked[1]!.prompt).toMatch(/委外单/); expect(page).toHaveBeenCalledOnce();
  });
  it('a new matter goes before an unfinished one, which stays to be answered later; a late piece never comes back', async () => {
    await desk.setAssist(id, true);
    await says('委外怎么管'); asked[0]!.say('先建委外单'); await says('那盘点呢，要停产吗');
    expect(asked[0]!.signal.aborted).toBe(true);
    asked[0]!.say('，再收货'); asked[0]!.end(); asked[1]!.say('不用停产。'); asked[1]!.end(); await settle();
    expect(cards()).toMatchObject([{ state: 'offer', text: '', note: expect.stringContaining('还没答完') }, { state: 'done', text: '不用停产。' }]);
    expect(shown()!.text).toBe('不用停产。'); expect(desk.view(id).advice).toHaveLength(1);
    // the presenter goes back to it: one card for one question
    const later = desk.pick(id, 'again', cards()[0]!.id); await vi.waitFor(() => expect(asked).toHaveLength(3));
    asked[2]!.say('先建委外单，再收货。'); asked[2]!.end(); await later; await settle();
    expect(cards().map((c) => c.text)).toEqual(['不用停产。', '先建委外单，再收货。']); expect(desk.view(id).advice).toHaveLength(2);
  });
  it('answering anew does not cost the card when it fails or is stopped', async () => {
    await desk.setAssist(id, true);
    await says('委外怎么管'); await says('那盘点呢，要停产吗'); asked[1]!.say('不用停产。'); asked[1]!.end(); await settle();
    const [left, done] = cards().map((c) => c.id);
    const one = desk.pick(id, 'again', left); await vi.waitFor(() => expect(asked).toHaveLength(3)); expect(shown()!.id).not.toBe(left);
    asked[2]!.fail(); await expect(one).rejects.toThrow();
    expect(shown()).toMatchObject({ id: left, state: 'offer' }); expect(cards()).toHaveLength(2); expect(state().issue).not.toBe('');
    const two = desk.pick(id, 'again', done); void two.catch(() => {}); await vi.waitFor(() => expect(asked).toHaveLength(4)); asked[3]!.say('换个说法');
    await desk.pick(id, 'stop'); asked[3]!.end(); await expect(two).rejects.toThrow();
    expect(shown()).toMatchObject({ id: done, state: 'done', text: '不用停产。' }); expect(cards()).toHaveLength(2);
  });
  it('the customer comes back to a question that was left: it is answered, not listed twice', async () => {
    await desk.setAssist(id, true);
    await says('委外怎么管'); await says('那盘点呢，要停产吗'); await says('委外怎么管？');
    expect(asked).toHaveLength(3); asked[2]!.say('建委外单。'); asked[2]!.end(); await settle();
    expect(cards()).toMatchObject([{ state: 'offer', question: expect.stringContaining('盘点') }, { state: 'done', text: '建委外单。' }]);
  });
  it('what waited and was overtaken by yet another question is not lost either', async () => {
    await desk.setAssist(id, true);
    await says('委外怎么管'); desk.pick(id, 'pin'); await says('那盘点呢，要停产吗'); await says('能不能对接金蝶');
    expect(asked).toHaveLength(1); expect(cards()).toMatchObject([{ state: 'searching' }, { state: 'offer', question: expect.stringContaining('盘点') }]);
    asked[0]!.say('建委外单。'); asked[0]!.end(); await settle();
    expect(asked).toHaveLength(2); expect(cards()).toHaveLength(3); expect(shown()!.text).toBe('建委外单。');
  });
  it('does not answer the same question twice', async () => {
    await desk.setAssist(id, true);
    await says('委外怎么管'); asked[0]!.say('建委外单。'); asked[0]!.end(); await settle();
    await says('委外怎么管？');
    expect(asked).toHaveLength(1); expect(shown()).toMatchObject({ text: '建委外单。', note: '刚才答过' });
  });
  it('does not turn away what is being read, and keeps what is pinned', async () => {
    await desk.setAssist(id, true);
    await says('委外怎么管'); asked[0]!.say('建委外单。'); asked[0]!.end(); await settle();
    const first = shown()!.id;
    await says('那盘点呢，要停产吗');
    expect(state().assist).toMatchObject({ shown: first, fresh: cards()[1]!.id });
    desk.pick(id, 'show', cards()[1]!.id); expect(state().assist.fresh).toBe('');
    desk.pick(id, 'pin'); asked[1]!.say('不用。');
    // it is pinned while being written, so it is written to its end and the next one waits
    await says('能不能对接金蝶'); expect(asked[1]!.signal.aborted).toBe(false); expect(asked).toHaveLength(2);
    asked[1]!.end(); await settle(); expect(asked).toHaveLength(3);
    expect(shown()!.text).toBe('不用。'); expect(state().assist).toMatchObject({ pinned: true, fresh: cards()[2]!.id });
  });
  it('the presenter’s own question goes first; the customer’s waits', async () => {
    await desk.setAssist(id, true);
    await says('委外怎么管'); const mine = desk.answer(id, { context: false, page: false, question: '保质期怎么管' });
    await vi.waitFor(() => expect(asked).toHaveLength(2)); expect(asked[0]!.signal.aborted).toBe(true);
    await says('那盘点呢，要停产吗'); expect(asked).toHaveLength(2);
    asked[1]!.say('按批次管。'); asked[1]!.end(); expect((await mine).text).toBe('按批次管。'); await settle();
    expect(asked).toHaveLength(3); expect(cards()).toMatchObject([{ auto: true, state: 'offer', text: '' }, { auto: false, text: '按批次管。' }, { auto: true, state: 'searching' }]);
  });
  it('asking for the sentence that is being answered joins it instead of paying twice', async () => {
    await desk.setAssist(id, true);
    await says('委外怎么管'); const quick = desk.answer(id, { context: false, page: false, quick: true }); await settle();
    asked[0]!.say('建委外单。'); asked[0]!.end();
    expect((await quick).text).toBe('建委外单。'); expect(asked).toHaveLength(1); expect(desk.view(id).advice).toHaveLength(1);
  });
  it.each(['off', 'pause', 'finish', 'delete', 'role', 'signout', 'switch'])('stops at once: %s', async (how) => {
    await desk.setAssist(id, true); await says('委外怎么管'); asked[0]!.say('先建');
    const turn = desk.view(id).turns[0]!;
    if (how === 'off') await desk.setAssist(id, false);
    if (how === 'pause') desk.pause(id, true);
    if (how === 'finish') await desk.finish(id);
    if (how === 'delete') desk.correct(id, turn.id, null);
    if (how === 'role') desk.correct(id, turn.id, { ...turn, role: 'colleague' });
    if (how === 'signout') { view.phase = 'out'; desk.checkAccess(); view.phase = 'in'; }
    if (how === 'switch') { selected.customerId = 'other'; desk.checkAccess(); selected.customerId = 'food'; }
    expect(asked[0]!.signal.aborted).toBe(true);
    asked[0]!.say('委外单'); asked[0]!.end(); await settle();
    expect(desk.view(id).advice).toHaveLength(0);
    if (desk.active) expect(cards()).toEqual([]);
    expect(desk.active).toBe(!['finish', 'signout', 'switch'].includes(how));
  });
  it('a line that turns out to be the customer’s is a question like any other', async () => {
    await desk.setAssist(id, true); await says('委外怎么管', 'mic');
    const t = desk.view(id).turns[0] as Utterance; desk.correct(id, t.id, { ...t, role: 'customer' }); await settle();
    expect(asked).toHaveLength(1);
  });
  it('one click puts a wrongly heard speaker right, and takes the suggestion away', async () => {
    await desk.setAssist(id, true); await says('委外怎么管'); asked[0]!.say('先建');
    desk.notCustomer(id); await settle();
    expect(desk.view(id).turns[0]).toMatchObject({ role: desk.view(id).turns[0]!.channel === 'system' ? 'colleague' : 'presenter', text: '委外怎么管' });
    expect(asked[0]!.signal.aborted).toBe(true); expect(cards()).toEqual([]); expect(state().lastCustomer).toBe('');
    desk.notCustomer(id);       // nothing left to put right
  });
  it('says when recognizing falls behind, also while the help is off', () => {
    desk.behind(id, 4); expect(assistText(state(), 0)).toBe('识别慢了，还有 4 段没转成文字');
    desk.behind(id, 0); expect(assistText(state(), 0)).toBe('自动辅助已关闭'); desk.behind(id, NaN); expect(state().behind).toBe(0);
  });
  it('without a judge it offers approved wording and leaves the paid model to a click', async () => {
    noJudge = true; await desk.setAssist(id, true); expect(assistText(state(), 0)).toMatch(/标准答案/);
    await says('我们担心委外回来损耗对不上');
    expect(asked).toHaveLength(0); expect(shown()).toMatchObject({ state: 'offer', lead: expect.stringContaining('差额记成损耗') });
    const again = desk.pick(id, 'again'); await vi.waitFor(() => expect(asked).toHaveLength(1));
    asked[0]!.say('能对上。'); asked[0]!.end(); await again; expect(shown()).toMatchObject({ state: 'done', text: '能对上。' }); expect(cards()).toHaveLength(1);
  });
  it('limits what it spends on its own account and says so', async () => {
    await desk.setAssist(id, true);
    for (const q of ['委外怎么管', '盘点要停产吗', '保质期怎么算', '能不能对接金蝶', '设备坏了怎么报修', '权限怎么分', '审厂要看什么记录']) { await says(q); asked.at(-1)!.say('好。'); asked.at(-1)!.end(); await settle(); }
    expect(asked).toHaveLength(6); expect(cards().at(-1)).toMatchObject({ state: 'offer', note: expect.stringContaining('上限') });
  });
  it('a broken connection leaves a question to try again, not half an answer', async () => {
    await desk.setAssist(id, true); await says('委外怎么管'); asked[0]!.say('先建'); asked[0]!.fail(); await settle();
    expect(shown()).toMatchObject({ state: 'offer', text: '' }); expect(desk.view(id).advice).toHaveLength(0); expect(desk.active).toBe(true);
  });
  it('what is not needed stays away', async () => {
    await desk.setAssist(id, true); await says('委外怎么管'); desk.pick(id, 'ignore'); expect(asked[0]!.signal.aborted).toBe(true); expect(cards()).toEqual([]);
    await says('委外怎么管'); expect(asked).toHaveLength(1);
  });
  it('stops an answer without touching the meeting', async () => {
    await desk.setAssist(id, true); await says('委外怎么管'); await desk.pick(id, 'stop');
    expect(asked[0]!.signal.aborted).toBe(true); expect(desk.active).toBe(true); expect(state()).toMatchObject({ paused: false, assist: { on: true } });
    const mine = desk.answer(id, { context: false, page: false, question: '保质期' }).catch((e: Error) => e.message); await vi.waitFor(() => expect(asked).toHaveLength(2));
    await desk.pick(id, 'stop'); asked[1]!.end(); expect(await mine).toMatch(/取消|未获得/); expect(state().busy).toBe(false);
  });
  it('is for staff only', async () => {
    view.user!.role = 'customer';
    await expect(desk.setAssist(id, true)).rejects.toThrow(/仅对/); expect(() => desk.voice(id, 'system')).toThrow(/仅对/); await expect(desk.pick(id, 'show')).rejects.toThrow(/仅对/);
    view.user!.role = 'member';
  });
  it('tells the windows a dozen times a second, not for every piece', async () => {
    await desk.setAssist(id, true); await says('委外怎么管'); emitted.mockClear();
    for (let i = 0; i < 200; i++) asked[0]!.say('字');
    expect(emitted).not.toHaveBeenCalled(); await new Promise((r) => setTimeout(r, 120)); expect(emitted).toHaveBeenCalledOnce();
  });
  it('a transcript for the customer contains nothing of it', async () => {
    await desk.setAssist(id, true); await says('委外怎么管'); asked[0]!.say('内部口径。'); asked[0]!.end(); await settle();
    const m = await desk.finish(id);
    expect(asMarkdown(m)).toContain('委外怎么管'); expect(asMarkdown(m)).not.toMatch(/内部|口径|委外说明/); expect(asMarkdown(m, true)).toMatch(/内部口径[\s\S]*委外说明/);
  });
});
