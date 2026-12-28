import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QaFile } from '@smartpresales/core/pack/schema';
import { loadPack } from '@smartpresales/core/pack/load';
import { openKnowledgeBase, type KnowledgeBase } from '@smartpresales/core/rag/index';
import { KnowledgeReleases, verifyExtra } from '../src/main/knowledge-releases.ts';
import earlier from '../src/main/earlier-answers.json' with { type: 'json' };
import { earlierChanges, mergeAnswers, noteChanges, shippedMarks } from '../src/main/prepared-answers.ts';
import type { WorkspaceClient } from '../src/main/workspace.ts';
import type { KnowledgeRelease } from '../src/shared/workspace.ts';

const sha = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const qa = (answers: Record<string, string>, sensitive: Record<string, string> = {}, unknownReply = '我记下来'): QaFile => ({
  answers: Object.entries(answers).map(([id, a]) => ({ id, q: [id + '怎么样'], a, tags: [] })),
  sensitive: Object.entries(sensitive).map(([topic, reply]) => ({ topic, keywords: [topic], reply })), unknownReply,
});
const said = (x: QaFile) => Object.fromEntries(x.answers.map((a) => [a.id, a.a]));

describe('团队下发的标准问答', () => {
  it('没有改过的跟团队走，自己改过、加过、删过的不被覆盖', () => {
    const shown = qa({ price: '旧', app: '旧', trial: '旧' }, { 价格: '找商务' });
    const saved = qa({ price: '旧', app: '我改的', 'qa-m1x2': '我加的' }, { 价格: '找商务' });
    const own = noteChanges(shown, saved);
    const merged = mergeAnswers(saved, qa({ price: '新', app: '新', trial: '新', fresh: '新加' }, { 价格: '新的说法' }), own);
    expect(said(merged)).toEqual({ price: '新', app: '我改的', fresh: '新加', 'qa-m1x2': '我加的' });
    expect(merged.sensitive[0]!.reply).toBe('新的说法');
  });
  it('删掉以后又加回来，或者改了几次，记录不会互相矛盾', () => {
    const a = noteChanges(qa({ x: '1' }), qa({})), b = noteChanges(qa({}), qa({ x: '2' }), a);
    expect(a).toMatchObject({ answers: [], answersGone: ['x'] });
    expect(b).toMatchObject({ answers: ['x'], answersGone: [] });
    expect(said(mergeAnswers(qa({ x: '2' }), qa({ x: '9' }), b))).toEqual({ x: '2' });
  });
  it('升级前就改过、没有留下记录的：和历次自带的比出来', () => {
    const first = qa({ price: '最早', app: '旧' }, { 价格: '找商务' }), second = qa({ price: '旧', app: '旧', late: '旧' }, { 价格: '找商务' });
    const known = shippedMarks([first, second]), team = qa({ price: '新', app: '新', late: '新' }, { 价格: '新的说法' }, '团队的');
    // an old wording is only old; a changed one, one added by hand and one taken out are somebody's decision
    expect(earlierChanges(first, known)).toEqual({ answers: [], answersGone: [], topics: [], topicsGone: [], unknownReply: false });
    const local = qa({ price: '以前改的', mine: '以前加的' }, { 价格: '以前改的' }, '以前改的'), own = earlierChanges(local, known);
    expect(own).toEqual({ answers: ['price', 'mine'], answersGone: ['app'], topics: ['价格'], topicsGone: [], unknownReply: true });
    const merged = mergeAnswers(local, team, own);
    expect(said(merged)).toEqual({ price: '以前改的', late: '新', mine: '以前加的' });
    expect(merged.unknownReply).toBe('以前改的'); expect(merged.sensitive[0]!.reply).toBe('以前改的');
    // what the program brings now is compared as well
    expect(earlierChanges(qa({ price: '现在', app: '旧' }), shippedMarks([qa({ price: '现在', app: '现在' })], known)).answers).toEqual([]);
  });
  it('存过一次以后，团队的答案进了本机文件，也不会被当成自己改的', () => {
    const known = shippedMarks([qa({ a: '旧', b: '旧' })]), local = qa({ a: '以前改的', b: '旧' }), before = earlierChanges(local, known);
    const shown = mergeAnswers(local, qa({ a: '新', b: '新' }), before), saved = { ...shown, answers: [...shown.answers, ...qa({ 'qa-1': '刚加的' }).answers] };
    const own = noteChanges(shown, saved, before);
    expect(own.answers).toEqual(['a', 'qa-1']);
    expect(said(mergeAnswers(saved, qa({ a: '更新', b: '更新' }), own))).toEqual({ a: '以前改的', b: '更新', 'qa-1': '刚加的' });
  });
  it('自带的每一条都有记录，升级时不会把旧答案当成自己改的', async () => {
    const packs = fileURLToPath(new URL('../../../packs', import.meta.url));
    for (const id of readdirSync(packs)) {
      const { pack } = await loadPack(join(packs, id));
      expect(earlierChanges(pack.qa, (earlier as Record<string, Parameters<typeof earlierChanges>[1]>)[id]!), id + '：运行 node tools/earlier-answers.mjs').toEqual({ answers: [], answersGone: [], topics: [], topicsGone: [], unknownReply: false });
    }
  });
  it('需要谨慎回答的话题只会多不会少，除非有人在本机删掉', () => {
    const local = qa({}, { 价格: '找商务', 合同: '找商务' }), team = qa({}, { 价格: '找商务' });
    expect(mergeAnswers(local, team).sensitive.map((s) => s.topic)).toEqual(['价格', '合同']);
    const own = noteChanges(local, qa({}, { 合同: '找商务' }));
    expect(mergeAnswers(qa({}, { 合同: '找商务' }), team, own).sensitive.map((s) => s.topic)).toEqual(['合同']);
  });
  it('团队后来撤掉的旧答案不再使用', () => {
    expect(said(mergeAnswers(qa({ old: '过时的说法', keep: '旧' }), qa({ keep: '新' })))).toEqual({ keep: '新' });
  });
});

describe('标准问答随资料下发', () => {
  const pack = 'smartmom', open: { kb: KnowledgeBase; dir: string }[] = [];
  afterEach(() => { for (const x of open.splice(0)) { x.kb.close(); rmSync(x.dir, { recursive: true, force: true }); } });
  const start = () => { const dir = mkdtempSync(join(tmpdir(), 'sp-extra-')), kb = openKnowledgeBase({ file: join(dir, 'test.db') }); open.push({ kb, dir }); return { dir, kb, feeds: () => new KnowledgeReleases(dir, 'https://team.example.test', kb) }; };
  const docs = (text: string) => { const c = { pack, version: '1.2.0', docs: [{ name: '委外.md', text }] }; return { ...c, hash: sha(c), publishedAt: 1 }; };
  const extra = (answers: Record<string, string>) => { const x = { qa: qa(answers), terms: ['工艺窗口'], synonyms: [['叫料', '线边配送']] }; return { extra: x, extraHash: sha({ pack, extra: x }) }; };
  const served = (r: KnowledgeRelease) => ({ knowledge: vi.fn(async (_p: string, _h: string, _x: string) => r), verify: () => {} });

  it('只改了问答时不重建资料索引，重启后仍然生效', async () => {
    const t = start(), feeds = t.feeds(), first = { ...docs('# 委外\n\n委外订单按供应商查询。'), ...extra({ app: '一' }) }, c = served(first);
    await feeds.check(c as unknown as WorkspaceClient, pack);
    expect(feeds.extra(pack)!.qa.answers[0]!.a).toBe('一');
    expect(feeds.status(pack, '', 0)).toMatchObject({ answers: 1, documents: 1 });
    const add = vi.spyOn(t.kb, 'add'), next = extra({ app: '二', new: '三' });
    c.knowledge.mockResolvedValueOnce({ pack, version: '1.2.0', hash: first.hash, publishedAt: 2, ...next });
    await feeds.check(c as unknown as WorkspaceClient, pack);
    expect(c.knowledge).toHaveBeenLastCalledWith(pack, first.hash, first.extraHash);
    expect(add).not.toHaveBeenCalled();
    expect(t.feeds().extra(pack)!.qa.answers.map((a) => a.a)).toEqual(['二', '三']);
  });
  it('传输损坏时整版不启用，内容要新程序才认识时只更新资料', async () => {
    const t = start(), feeds = t.feeds(), first = { ...docs('# 委外\n\n委外订单。'), ...extra({ app: '一' }) }, c = served(first), client = c as unknown as WorkspaceClient;
    await feeds.check(client, pack);
    c.knowledge.mockResolvedValueOnce({ ...docs('# 委外\n\n新资料。'), ...extra({ app: '二' }), extraHash: '0'.repeat(64) });
    await feeds.check(client, pack);
    expect(feeds.status(pack, '', 0)).toMatchObject({ hash: first.hash, error: expect.stringContaining('标准问答校验失败') });
    const later = { qa: { ...qa({ app: '三' }), layout: 'new' }, terms: [], synonyms: [] }, second = docs('# 委外\n\n新资料。');
    c.knowledge.mockResolvedValueOnce({ ...second, extra: later, extraHash: sha({ pack, extra: later }) });
    await feeds.check(client, pack);
    expect(feeds.status(pack, '', 0)).toMatchObject({ hash: second.hash, error: expect.stringContaining('升级程序') });
    expect(feeds.extra(pack)!.qa.answers[0]!.a).toBe('一');
  });
  it('旧服务端不带问答也能更新资料；本机文件损坏时退回产品包自带的，并重新下载', async () => {
    const t = start(), plain = served(docs('# 委外\n\n委外订单。')), feeds = t.feeds();
    await feeds.check(plain as unknown as WorkspaceClient, pack);
    expect(feeds.extra(pack)).toBeUndefined();
    const full = { ...docs('# 委外\n\n委外订单。'), ...extra({ app: '一' }) }, c = served(full);
    await feeds.check(c as unknown as WorkspaceClient, pack);
    const folder = join(t.dir, 'releases', readdirSync(join(t.dir, 'releases'))[0]!, pack);
    writeFileSync(join(folder, `extra-${full.extraHash}.json`), '{"qa":{}}');
    const again = t.feeds();
    expect(again.extra(pack)).toBeUndefined();
    await again.check(c as unknown as WorkspaceClient, pack);
    expect(c.knowledge).toHaveBeenLastCalledWith(pack, full.hash, '');
    expect(again.extra(pack)!.qa.answers[0]!.a).toBe('一');
  });
  it('编号重复的问答不接受', () => {
    const x = { qa: { ...qa({ a: '1' }), answers: [...qa({ a: '1' }).answers, ...qa({ a: '2' }).answers] }, terms: [], synonyms: [] };
    expect(verifyExtra({ extra: x, extraHash: sha({ pack, extra: x }) }, pack)).toBeNull();
  });
});
