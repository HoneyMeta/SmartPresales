// What the program says about itself, from the team service to what may be used in front of a customer: the five ways a look can end.
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CodeMapSchema, type CodeMap } from '@smartpresales/core/codemap/index';
import { openKnowledgeBase } from '@smartpresales/core/rag/index';
import type { Reranker } from '@smartpresales/core/rag/types';
import { fakeEmbedder, fakeReranker } from '../../../packages/core/test/rag/fake.ts';
import { CodeMaps } from '../src/main/code-maps.ts';

const map = (o: Partial<CodeMap> = {}): CodeMap => CodeMapSchema.parse({
  format: 1, pack: 'food', version: 'v2.1', commit: 'abcdef1', made: '2026-12-28', next: { name: '下一版', commit: 'abcdef2' }, approved: { by: '审核人', at: '2026-12-28' },
  items: [
    { id: 'food/issue.py', name: '委外退料', pages: [{ title: '委外退料', menu: '委外', url: '/issue', also: '退料' }], facts: [
      { t: '退料数量超过加工厂手里的数量，不能退料', kind: 'rule', at: 'food/issue.py:12' },
      { t: '把加工厂多出来的料退回仓库', kind: 'does', at: 'food/issue.py:30', api: 'POST /api/issue' }] },
    { id: 'food/sync.py', name: '对接', pages: [], facts: [{ t: '从金蝶取回委外订单', kind: 'does', at: 'food/sync.py:8', next: true }] },
  ], ...o,
});
const edition = (m: CodeMap) => createHash('sha256').update(JSON.stringify(m)).digest('hex');
const refused = (status: number) => Object.assign(new Error('没有找到或未获授权'), { status });
let dir: string, codes: CodeMaps, ask: ReturnType<typeof vi.fn<(site: string, current: string) => Promise<{ id: string; map?: unknown }>>>, now: CodeMap;
const file = () => join(dir, 'code.db');
const kept = () => { const kb = openKnowledgeBase({ file: file() }); try { return kb.docs().length; } finally { kb.close(); } };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sp-codes-')); now = map();
  ask = vi.fn(async (_site: string, current: string) => { const id = edition(now); return current === id ? { id } : { id, map: JSON.parse(JSON.stringify(now)) as unknown }; });
  codes = new CodeMaps({ file: file(), ask, log: () => {} }); codes.models(fakeEmbedder(), fakeReranker());
});
afterEach(() => { codes.close(); vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }); });

describe('what the program says about itself', () => {
  it('off: a site without it asks nobody and says nothing', async () => {
    codes.bind('a', undefined); await codes.settled();
    expect(await codes.look('退料数量超过加工厂手里的数量')).toEqual({ state: 'off', hits: [] });
    codes.bind('a', ''); expect((await codes.look('退料')).state).toBe('off'); expect(ask).not.toHaveBeenCalled();
  });
  it('found: names the version, the sentence and, for our own people, the place', async () => {
    codes.bind('a', edition(now)); await codes.settled();
    const l = await codes.look('退料数量超过加工厂手里的数量');
    expect(l).toMatchObject({ state: 'found', version: 'v2.1' });
    expect(l.hits[0]).toMatchObject({ t: '退料数量超过加工厂手里的数量，不能退料', kind: 'rule', at: 'food/issue.py:12', page: '委外 › 委外退料' });
  });
  it('none: a question it has nothing about stays unanswered', async () => {
    codes.bind('a', edition(now)); await codes.settled();
    expect(await codes.look('能不能用指纹打卡')).toMatchObject({ state: 'none', version: 'v2.1', hits: [] });
  });
  it('next: what only the coming version has is not passed off as being there', async () => {
    codes.bind('a', edition(now)); await codes.settled();
    expect(await codes.look('从金蝶取回委外订单')).toMatchObject({ state: 'next', next: '下一版', hits: [{ t: '从金蝶取回委外订单' }] });
  });
  it('denied: withdrawn from this account, it is gone from the computer too', async () => {
    codes.bind('a', edition(now)); await codes.settled(); expect((await codes.look('退料数量超过加工厂手里的数量')).state).toBe('found');
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.now() + 16 * 60_000);
    ask.mockRejectedValue(refused(404));
    await codes.look('退料'); await codes.settled();
    expect(await codes.look('退料数量超过加工厂手里的数量')).toEqual({ state: 'denied', hits: [] });
    codes.close(); expect(kept()).toBe(0);
  });
  it('timeout: not confirmed yet, or a search that takes too long, never holds up the answer', async () => {
    let give!: () => void; const normal = ask.getMockImplementation()!;
    ask.mockImplementationOnce(async (s, c) => { await new Promise<void>((r) => { give = r; }); return normal(s, c); });
    codes.bind('a', edition(now));
    expect((await codes.look('退料数量超过加工厂手里的数量')).state).toBe('timeout');
    give(); await codes.settled(); expect((await codes.look('退料数量超过加工厂手里的数量')).state).toBe('found');
    const stuck: Reranker = { id: 'fake/stuck', rerank: () => new Promise(() => {}) }; codes.models(fakeEmbedder(), stuck);
    const t = performance.now(); expect(await codes.look('退料数量超过加工厂手里的数量')).toEqual({ state: 'timeout', hits: [] });
    expect(performance.now() - t).toBeLessThan(2500);
  });
  it('stays usable when the network goes in the middle of a visit, and is tried again after a failure', async () => {
    ask.mockRejectedValueOnce(new Error('工作台连接失败'));
    codes.bind('a', edition(now)); await codes.settled(); expect((await codes.look('退料')).state).toBe('timeout'); expect(ask).toHaveBeenCalledOnce();
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.now() + 61_000);
    await codes.look('退料'); await codes.settled(); expect((await codes.look('退料数量超过加工厂手里的数量')).state).toBe('found');
    vi.setSystemTime(Date.now() + 16 * 60_000); ask.mockRejectedValue(new Error('工作台连接失败'));
    await codes.look('退料'); await codes.settled(); expect((await codes.look('退料数量超过加工厂手里的数量')).state).toBe('found');
  });
  it('takes nothing that was changed on the way or that nobody has approved', async () => {
    const id = edition(now);
    ask.mockResolvedValueOnce({ id, map: map({ version: 'v9' }) }); codes.bind('a', id); await codes.settled(); expect((await codes.look('退料')).state).toBe('timeout');
    const { approved: _none, ...raw } = now; const open = raw as CodeMap;
    ask.mockResolvedValueOnce({ id: edition(open), map: open }); codes.bind('b', edition(open)); await codes.settled(); expect((await codes.look('退料')).state).toBe('timeout');
  });
  it('a new edition replaces the old one, and another site or account starts from nothing', async () => {
    codes.bind('a', edition(now)); await codes.settled();
    now = map({ version: 'v2.2', next: undefined, items: [{ id: 'x', name: '委外退料', pages: [], tests: [], facts: [{ t: '退料要先由仓库确认', kind: 'rule', at: 'x:1' }] }] });
    codes.bind('a', edition(now)); await codes.settled();
    expect(await codes.look('退料要先由仓库确认')).toMatchObject({ state: 'found', version: 'v2.2', hits: [{ t: '退料要先由仓库确认' }] });
    codes.drop(); expect((await codes.look('退料要先由仓库确认')).state).toBe('off');
    codes.close(); expect(kept()).toBe(1);
  });
});
