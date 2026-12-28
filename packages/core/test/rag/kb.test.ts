import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openKnowledgeBase, type OpenOptions } from '../../src/rag/kb.ts';
import { setVecExtensionPath } from '../../src/rag/paths.ts';
import type { IndexProgress, KnowledgeBase, SourceInput } from '../../src/rag/types.ts';
import { fakeEmbedder, fakeReranker, makePdf } from './fake.ts';

let dir = '', open: KnowledgeBase[] = [];
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sp-kb-')); open = []; });
afterEach(() => { for (const k of open) k.close(); setVecExtensionPath(undefined); rmSync(dir, { recursive: true, force: true }); });
const kb = (o: Partial<OpenOptions> = {}) => { const k = openKnowledgeBase({ file: join(dir, 'kb.db'), ...o }); open.push(k); return k; };
const file = (name: string, text: string | Uint8Array): SourceInput => { const path = join(dir, name); writeFileSync(path, text); return { kind: 'file', path }; };
const text = (id: string, t: string, origin?: string): SourceInput => ({ kind: 'text', id, title: id, text: t, ...(origin ? { origin } : {}) });

const MES = `# 生产手册

## 报工

操作工用手机扫工位码报工，填合格数和不良数。报工以后工单进度马上更新。

## 首件检验

换型后第一件要送检，首件合格才放行批量生产。

## 设备点检

每天开机前按点检表检查油位、气压和安全门，发现异常生成维修工单。
`;
const WMS = `# 仓库手册

## 收货

采购到货先扫送货单，再打印批次标签，合格后上架。

## 盘点

仓库每月盘点一次，差异超过千分之五要复盘。
`;

describe('入库', () => {
  it('读文件、分块、按关键词检索，命中带出处', async () => {
    const k = kb();
    const docs = await k.add([file('生产手册.md', MES), file('仓库手册.md', WMS)]);
    expect(docs.map((d) => [d.status, d.title, d.kind, d.origin])).toEqual([['ready', '生产手册', 'md', 'user'], ['ready', '仓库手册', 'md', 'user']]);
    const [h] = await k.search('仓库多久盘点');
    expect(h).toMatchObject({ title: '仓库手册', uri: join(dir, '仓库手册.md') });
    expect(h!.text).toContain('每月盘点一次');
    expect(k.stats()).toMatchObject({ docs: 2, embedder: null });
  });
  it('内容没变就跳过，变了只重算变化的块', async () => {
    const e = fakeEmbedder(), k = kb({ embedder: e }), big = (s: string) => `# 手册\n\n## 甲\n\n${'甲节说明设备联网的做法。'.repeat(12)}\n\n## 乙\n\n${s.repeat(12)}`;
    const [a] = await k.add([file('a.md', big('乙节说明排产的做法。'))]);
    const n = e.calls.length;
    utimesSync(join(dir, 'a.md'), new Date(), new Date());
    const stages: string[] = [];
    await k.add([{ kind: 'file', path: join(dir, 'a.md') }], (p) => stages.push(p.stage));
    expect(e.calls).toHaveLength(n);
    expect(stages).toEqual(['parse', 'done']);
    const [b] = await k.add([file('a.md', big('乙节改成了质量追溯。'))]);
    expect(b!.id).toBe(a!.id);
    expect(e.calls).toHaveLength(n + 1);
    // only the changed section went to the model (its whole text and its parts)
    expect(e.calls[n]!.n).toBeLessThan(e.calls[0]!.n);
    expect((await k.search('排产的做法')).some((h) => h.text.includes('排产'))).toBe(false);
    expect((await k.search('质量追溯'))[0]!.text).toContain('质量追溯');
    expect(k.stats().stale).toBe(0);
  });
  it('一个文件失败不影响其他文件，错误说得清', async () => {
    const k = kb(), seen: IndexProgress[] = [];
    const docs = await k.add([file('坏.pdf', '%PDF-1.7 xx'), { kind: 'file', path: join(dir, '没有.docx') }, file('好.md', WMS), file('空白.pdf', makePdf([{ image: true }]))], (p) => seen.push(p));
    expect(docs.map((d) => d.status)).toEqual(['error', 'error', 'ready', 'error']);
    expect(docs[0]!.error).toContain('文件不完整');
    expect(docs[1]!.error).toContain('文件不存在');
    expect(docs[3]!.error).toContain('扫描件');
    expect(seen.filter((p) => p.stage === 'error')).toHaveLength(3);
    expect(await k.search('盘点')).not.toHaveLength(0);
    // the list keeps the failed ones so that the user can see why
    expect(k.docs()).toHaveLength(4);
  });
  it('重新读取失败时保留上次的内容', async () => {
    const k = kb();
    await k.add([file('a.md', WMS)]);
    rmSync(join(dir, 'a.md'));
    const [d] = await k.add([{ kind: 'file', path: join(dir, 'a.md') }]);
    expect(d).toMatchObject({ status: 'error' });
    expect(d!.error).toContain('仍在使用上次成功读取的内容');
    expect((await k.search('盘点'))[0]!.text).toContain('盘点');
  });
  it('中途失败或取消不留半截', async () => {
    const k = kb();
    await k.add([text('a', WMS)]);
    const before = k.stats();
    const stop = new AbortController();
    await expect(k.add([text('b', MES)], (p) => { if (p.stage === 'chunk') stop.abort(); }, stop.signal)).rejects.toMatchObject({ code: 'cancelled' });
    expect(k.stats()).toEqual(before);
    expect(k.docs().map((d) => d.id)).toHaveLength(1);
  });
  it('上次运行中断留下的状态，重新打开时恢复', async () => {
    let k = kb();
    await k.add([text('a', WMS), text('b', MES)]);
    k.close();
    const db = new DatabaseSync(join(dir, 'kb.db'));
    db.exec("UPDATE docs SET status = 'indexing' WHERE title = 'a'; INSERT INTO docs(id, title, kind, uri, origin, status, updated_at) VALUES('x', 'c', '', 'c', 'user', 'indexing', 0)");
    db.close();
    k = kb();
    expect(k.docs().map((d) => [d.title, d.status])).toEqual([['a', 'ready'], ['b', 'ready'], ['c', 'error']]);
    expect(k.docs()[2]!.error).toContain('重新添加');
  });
  it('按来源删除和限定检索范围', async () => {
    const k = kb({ embedder: fakeEmbedder() });
    await k.add([text('a', WMS, 'pack:x'), text('b', WMS.replace('每月', '每周'), 'user')]);
    expect((await k.search('多久盘点一次', { origin: ['user'] })).every((h) => h.title === 'b')).toBe(true);
    await k.removeOrigin('pack:x');
    expect(k.docs().map((d) => d.title)).toEqual(['b']);
    expect((await k.search('多久盘点一次')).every((h) => h.title === 'b')).toBe(true);
    expect(k.stats().vectors).toBe(k.stats().chunks);
  });
  it('limiting a search to one product does not make it slow', async () => {
    const k = kb(), parts = ['报工', '首件检验', '设备点检', '采购收货', '批次标签', '安全库存', '维修工单', '不良原因', '工艺路线', '交期预警', '条码追溯', '夜班交接'];
    const line = (n: number) => `${parts[n % 12]}和${parts[(n * 5 + 3) % 12]}每班登记一次，编号 ${n}，由班组长确认${parts[(n * 7 + 1) % 12]}。`;
    await k.add(Array.from({ length: 4 }, (_, d) => text(`手册${d}`, Array.from({ length: 300 }, (_, i) => `## ${parts[i % 12]} ${d}-${i}\n\n${Array.from({ length: 12 }, (_, n) => line(d * 5000 + i * 13 + n)).join('')}`).join('\n\n'), 'pack:a')));
    expect(k.stats().chunks).toBeGreaterThan(1000);
    const q = `${parts.join('、')}这些都要怎么登记，由谁确认？`; await k.search(q, { origin: ['pack:a'], rerank: false });
    let ms = Infinity; for (let i = 0; i < 3; i++) { const t = performance.now(); expect((await k.search(q, { origin: ['pack:a'], rerank: false })).length).toBeGreaterThan(0); ms = Math.min(ms, performance.now() - t); }
    expect(ms).toBeLessThan(1500);   // about 20 ms on a desk computer, half a second on a busy build machine; it was several seconds when the search ran once for each passage
  });
  it('文件损坏或由新版本创建时说清楚', () => {
    writeFileSync(join(dir, 'bad.db'), 'x'.repeat(5000));
    expect(() => kb({ file: join(dir, 'bad.db') })).toThrow('已损坏');
    const db = new DatabaseSync(join(dir, 'new.db')); db.exec('PRAGMA user_version = 99'); db.close();
    expect(() => kb({ file: join(dir, 'new.db') })).toThrow('更新版本');
  });
});

describe('检索', () => {
  it('同义词、产品词汇、听错的字、繁体都能命中', async () => {
    const k = kb({ terms: ['工位码'], synonyms: [['报工', '完工汇报']] });
    await k.add([text('mes', MES), text('wms', WMS)]);
    const top = async (q: string) => (await k.search(q))[0]?.text ?? '';
    expect(await top('完工汇报在哪里做')).toContain('扫工位码报工');
    expect(await top('首捡没过能不能生产')).toContain('首件合格才放行');
    expect(await top('倉庫盤點')).toContain('每月盘点');
  });
  it('词汇改了会重建关键词索引，重新打开后仍然有效', async () => {
    let k = kb();
    await k.add([text('mes', MES)]);
    k.setTerms(['工位码'], [['交活', '报工']]);
    expect((await k.search('怎么交活'))[0]!.text).toContain('报工');
    k.close();
    k = kb();
    expect((await k.search('怎么交活'))[0]!.text).toContain('报工');
  });
  it('关键词、向量、重排一起用，debug 给出各路名次', async () => {
    const r = fakeReranker(), k = kb({ embedder: fakeEmbedder(), reranker: r });
    await k.add([text('mes', MES), text('wms', WMS)]);
    const hits = await k.search('首件不合格能生产吗', { debug: true, topK: 3 });
    expect(hits[0]!.text).toContain('首件合格才放行');
    expect(hits[0]!.debug).toMatchObject({ keywordRank: 1, vectorRank: 1 });
    expect(hits[0]!.debug!.rerank).toBeGreaterThan(0);
    expect(hits[0]!.debug!.coverage).toBeGreaterThan(0);
    expect(hits.map((h) => h.score)).toEqual([...hits.map((h) => h.score)].sort((a, b) => b - a));
    // the reranker sees the title as well, not only the text
    expect(r.calls[0]!.passages[0]).toMatch(/^(mes|wms)\n/);
    expect((await k.search('首件', { topK: 1 })).length).toBe(1);
    expect((await k.search('首件'))[0]!.debug).toBeUndefined();
  });
  it('模型出错自动降级，并停一会儿再试', async () => {
    let down = true; const log: string[] = [];
    const e = fakeEmbedder(undefined, { fail: () => down }), r = fakeReranker({ fail: () => down });
    const k = kb({ embedder: e, reranker: r, log: (l) => log.push(l) });
    const [d] = await k.add([text('wms', WMS)]);
    expect(d).toMatchObject({ status: 'ready' });
    expect(d!.warnings.join()).toContain('只能按关键词检索');
    expect((await k.search('盘点差异'))[0]!.text).toContain('复盘');
    expect((await k.search('收货标签'))[0]!.text).toContain('批次标签');
    expect(log.filter((l) => l.includes('自动降级'))).toHaveLength(2);
    expect(r.calls).toHaveLength(1);
    down = false;
    k.setEmbedder(e); k.setReranker(r);
    expect(k.stats().stale).toBeGreaterThan(0);
    await k.rebuildVectors();
    expect(k.stats()).toMatchObject({ stale: 0 });
    expect(k.docs()[0]!.warnings).toEqual([]);
    expect((await k.search('盘点差异', { debug: true }))[0]!.debug!.vectorRank).toBeDefined();
  });
  it('换向量模型：旧向量标记为过期，重建前关键词照常可用，重建可以中断后继续', async () => {
    const k = kb({ embedder: fakeEmbedder('m/a@256') });
    await k.add([text('mes', MES), text('wms', WMS)]);
    const next = fakeEmbedder('m/b@64', { dim: 64 });
    k.setEmbedder(next);
    expect(k.stats()).toMatchObject({ embedder: 'm/b@64', vectors: 0, stale: k.stats().chunks });
    const [h] = await k.search('盘点差异', { debug: true });
    expect(h!.text).toContain('复盘');
    expect(h!.debug!.vectorRank).toBeUndefined();
    const stop = new AbortController();
    await expect(k.rebuildVectors((p) => { if (p.stage === 'done') stop.abort(); }, stop.signal)).rejects.toMatchObject({ code: 'cancelled' });
    const half = k.stats().vectors;
    expect(half).toBeGreaterThan(0); expect(k.stats().stale).toBeGreaterThan(0);
    next.calls.length = 0;
    await k.rebuildVectors();
    expect(k.stats().stale).toBe(0);
    expect(next.calls).toHaveLength(1);
    expect((await k.search('盘点差异', { debug: true }))[0]!.debug!.vectorRank).toBeDefined();
  });
  it('扩展库加载不了时用 JS 计算距离，结果相同', async () => {
    const a = kb({ embedder: fakeEmbedder() });
    await a.add([text('mes', MES), text('wms', WMS)]);
    const order = (await a.search('开机前检查什么', { debug: true })).map((h) => [h.chunkId, h.debug!.vectorRank]);
    a.close();
    setVecExtensionPath(join(dir, 'missing.dll'));
    const log: string[] = [], b = kb({ embedder: fakeEmbedder(), log: (l) => log.push(l) });
    expect(log.join()).toContain('向量扩展没有加载成功');
    expect((await b.search('开机前检查什么', { debug: true })).map((h) => [h.chunkId, h.debug!.vectorRank])).toEqual(order);
  });
  it('同一内容的 Word 和 PDF 只出现一次', async () => {
    const k = kb({ embedder: fakeEmbedder(), reranker: fakeReranker() });
    await k.add([text('手册 A', WMS), text('手册 B', WMS), text('mes', MES)]);
    const hits = await k.search('盘点差异超过多少要复盘');
    expect(hits.filter((h) => h.text.includes('千分之五'))).toHaveLength(1);
  });
  it('context 补进同一节的前后文', async () => {
    const steps = Array.from({ length: 30 }, (_, i) => `${i + 1}. 第 ${i + 1} 步操作说明，完成后在系统里打勾确认并通知下一个岗位的同事。`);
    const k = kb();
    await k.add([text('sop', `# SOP\n\n## 换型步骤\n\n${steps.join('\n')}\n\n## 附则\n\n${'附则内容写在这里，由实施顾问解释。'.repeat(6)}`)]);
    const [h] = await k.search('第 15 步操作');
    const cx = k.context(h!, 900);
    expect(cx.length).toBeGreaterThan(h!.text.length);
    expect(cx).toContain(h!.text.split('\n').pop());
    expect(cx).not.toContain('附则内容');
    expect(new Set(cx.split('\n')).size).toBe(cx.split('\n').length);
  });
  it('空问题、标点、FTS 语法字符都不报错', async () => {
    const k = kb({ embedder: fakeEmbedder() });
    await k.add([text('wms', WMS)]);
    for (const q of ['', '   ', '？？', '"盘点" OR (NOT *', "'; DROP TABLE docs; --", 'NEAR(', '^盘点:']) await expect(k.search(q)).resolves.toBeInstanceOf(Array);
    expect(k.docs()).toHaveLength(1);
  });
  it('备好的问法有几百条，几个问题同时比对、同时检索，结果和一个一个问时相同，备好的只算一遍', async () => {
    const e = fakeEmbedder(), k = kb({ embedder: e }), prepared = Array.from({ length: 330 }, (_, i) => `第${i}种问法：库存怎么盘点${i}`);
    await k.add([text('wms', WMS)]);
    const asked = Array.from({ length: 12 }, (_, i) => `库存怎么盘点${i}`), alone = await kb({ embedder: fakeEmbedder() }).similarity(asked[3]!, prepared);
    e.calls.length = 0;
    // the same question twice as well: once for the approved wording, once for the answer
    const out = await Promise.all([...asked, asked[3]!].flatMap((q) => [k.similarity(q, prepared), k.search(q).then(() => null)]));
    expect(out.filter((x) => x?.length === prepared.length)).toHaveLength(13);
    expect(out[6]).toEqual(alone); expect(out[24]).toEqual(alone);
    expect(e.calls.filter((c) => c.kind === 'passage' && c.n > 1).map((c) => c.n)).toEqual([prepared.length]);
  });
  it('没有资料、取消', async () => {
    const k = kb({ embedder: fakeEmbedder(), reranker: fakeReranker() });
    expect(await k.search('盘点')).toEqual([]);
    await expect(k.search('盘点', { signal: AbortSignal.abort() })).rejects.toMatchObject({ code: 'cancelled' });
    k.close();
    await expect(k.search('盘点')).rejects.toThrow('已关闭');
  });
});
