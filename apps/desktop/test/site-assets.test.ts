import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { openKnowledgeBase } from '@smartpresales/core/rag/index';
import { makePack } from '../../../packages/core/test/engine/fake.ts';
import { KnowledgeReleases, verifyRelease } from '../src/main/knowledge-releases.ts';
import { packMark, renewCopy } from '../src/main/pack-copy.ts';
import { forSite } from '../src/main/site-pack.ts';
import type { WorkspaceClient } from '../src/main/workspace.ts';
import type { KnowledgeRelease } from '../src/shared/workspace.ts';

const pack = 'smartmom', team = 'https://team.example.test';
function release(text: string, ...paths: string[]): KnowledgeRelease {
  const r = { pack, version: '1.2.0', docs: paths.map(name => ({ name, text })) };
  return { ...r, hash: createHash('sha256').update(JSON.stringify(r)).digest('hex'), publishedAt: Date.now() };
}
describe('桌面端知识库版本', () => {
  it('拒绝错误产品、无效摘要和可能覆盖本机文件的文档名', () => {
    const ok = release('测试文档', '制造/外协.md');
    expect(verifyRelease(ok, pack)).toHaveLength(1);
    expect(() => verifyRelease(ok, 'other')).toThrow();
    expect(() => verifyRelease({ ...ok, docs: [{ name: '制造/外协.md', text: '已改动' }] }, pack)).toThrow('校验失败');
    for (const path of ['../a.md', '/a.md', 'a/../../b.md', 'a\\b.md', 'C:/a.md', 'a/con.md', 'a.md:payload.md', 'a.exe']) {
      expect(() => verifyRelease(release('内容', path), pack)).toThrow();
    }
    expect(() => verifyRelease(release('内容', 'A.md', 'a.md'), pack)).toThrow();
  });

  it('并发检查合并成一次，升级失败时仍能检索旧资料，重启和回退不会重复建档', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sp-release-'));
    const kb = openKnowledgeBase({ file: join(dir, 'test.db') });
    const first = release('# 采购外协\n\n委外订单可按供应商和物料查询。', '委外.md');
    const second = release('# 质量巡检\n\n巡检任务可以按产线和班组过滤。', '巡检.md');
    const knowledge = vi.fn(async (_id: string, _hash: string) => first);
    const client = { knowledge, verify: () => {} } as unknown as WorkspaceClient;
    try {
      const feeds = new KnowledgeReleases(dir, team, kb);
      await Promise.all([feeds.check(client, pack), feeds.check(client, pack)]);
      expect(knowledge).toHaveBeenCalledTimes(1);
      const old = feeds.origin(pack);
      expect(old).toContain(first.hash);
      knowledge.mockResolvedValueOnce({ ...second, hash: '1'.repeat(64) });
      await feeds.check(client, pack);
      expect(feeds.status(pack, '', 0).error).toContain('校验失败');
      expect(feeds.origin(pack)).toBe(old);
      expect((await kb.search('委外订单', { origin: [old] }))[0]?.text).toContain('供应商');
      knowledge.mockResolvedValueOnce(second);
      await feeds.check(client, pack);
      expect(knowledge).toHaveBeenLastCalledWith(pack, first.hash, '');
      expect(feeds.status(pack, '', 0).previous).toContain(first.hash.slice(0, 8));
      expect(feeds.status(pack, '', 0).error).toBeUndefined();
      const restart = new KnowledgeReleases(dir, team, kb);
      expect(restart.origin(pack)).toContain(second.hash);
      expect(kb.docs()).toHaveLength(1);
      await restart.check(client, pack);
      expect(restart.origin(pack)).toBe(old);
      expect(kb.docs()).toHaveLength(1);
      expect(new KnowledgeReleases(dir, 'https://other.example.test', kb).origin(pack)).toBe('pack:' + pack);
    } finally {
      kb.close(); rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('公网演示脚本', () => {
  it('只读站点只展示站内浏览讲解，所有客户站点都排除标记为写入的脚本', () => {
    const step = (action: object) => makePack([{ id: 'intro', title: '查看订单', actions: [action] }]);
    expect(forSite(step({ do: 'goto', url: '/orders' }), true).scripts).toHaveLength(1);
    for (const url of ['https://other.example.test', '//other.example.test', '/k/access']) {
      expect(forSite(step({ do: 'goto', url }), true).scripts).toHaveLength(0);
    }
    expect(forSite(step({ do: 'click', target: '#view' }), true).scripts).toHaveLength(0);
    expect(forSite(step({ do: 'click', target: '#save', writes: true }), false).scripts).toHaveLength(0);
    expect(forSite(step({ do: 'click', target: '#view' }), false).scripts).toHaveLength(1);
  });

  it('练习课只在产品包写明的示范站点出现，换一个站点或者站点只读时照样排除', () => {
    const pack = makePack([{ id: 'intro', title: '新建客户', actions: [{ do: 'click', target: '#save', writes: true }] }]);
    pack.scripts[0]!.practice = true;
    const shown = (own: string | undefined, site: string, dedicated = false) => forSite({ ...pack, manifest: { ...pack.manifest, practiceSite: own } }, dedicated, site).scripts.length;
    expect(shown('https://practice.example.test', 'https://practice.example.test/k/access')).toBe(1);
    expect(shown('https://practice.example.test', 'https://customer.example.test')).toBe(0);
    expect(shown('https://practice.example.test', 'https://practice.example.test', true)).toBe(0);
    expect(shown(undefined, 'https://practice.example.test')).toBe(0);
    pack.scripts[0]!.practice = undefined;
    expect(shown('https://practice.example.test', 'https://practice.example.test')).toBe(0);
  });
});

describe('随程序更新产品包', () => {
  const folder = (text: string) => { const d = mkdtempSync(join(tmpdir(), 'sp-pack-')); mkdirSync(join(d, 'demo/scripts'), { recursive: true }); writeFileSync(join(d, 'demo/pack.yaml'), text); writeFileSync(join(d, 'demo/scripts/a.yaml'), 'id: a\n'); return d; };
  it('没有动过的换成新的，动过的留着；换行符不同不算动过', async () => {
    const was = folder('version: 1.0.0\nname: 旧\n'), now = folder('version: 1.1.0\nname: 新\n'), mine = join(was, 'demo'), next = join(now, 'demo');
    try {
      const mark = await packMark(mine);
      writeFileSync(join(mine, 'pack.yaml'), 'version: 1.0.0\r\nname: 旧\r\n'); expect(await packMark(mine)).toBe(mark);
      writeFileSync(join(mine, 'scripts/a.yaml'), 'id: a\ntitle: 自己改的\n');
      expect(await renewCopy('demo', next, mine, mark)).toBeNull(); expect(readFileSync(join(mine, 'pack.yaml'), 'utf8')).toContain('旧');
      writeFileSync(join(mine, 'scripts/a.yaml'), 'id: a\n'); writeFileSync(join(next, 'scripts/b.yaml'), 'id: b\n');
      expect(await renewCopy('demo', next, mine)).toBeNull();
      expect(await renewCopy('demo', next, mine, mark)).toBe(await packMark(next)); expect(readdirSync(was)).toEqual(['demo']); expect(readdirSync(join(mine, 'scripts'))).toEqual(['a.yaml', 'b.yaml']);
    } finally { for (const d of [was, now]) rmSync(d, { recursive: true, force: true }); }
  });
});
