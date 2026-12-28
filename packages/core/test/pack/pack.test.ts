import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { allowedHosts, exportPack, hostAllowed, importPack, loadPack, PackError, parseYaml, saveScript, toYaml } from '../../src/pack/load.ts';
import { ScriptSchema, allSteps } from '../../src/pack/schema.ts';
import { fromNarration, speakable, target } from '../../src/pack/smartmom.ts';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sp-pack-')); }); afterEach(() => rmSync(dir, { recursive: true, force: true }));
const MANIFEST = 'id: demo\nname: 演示产品\nversion: 1.0.0\nbaseUrl: http://demo.local:8900\nhosts: ["*.cdn.local"]\n';
const SCRIPT = `id: quick
title: 快速演示
sections:
  - id: a
    title: 第一章
    steps:
      - id: s1
        title: 打开工单
        say: 这是工单页面。
        actions:
          - { do: goto, url: /e/work_order }
          - { do: click, target: { role: button, name: 新增 } }
`;
const write = (files: Record<string, string>, root = join(dir, 'demo')) => { for (const [f, t] of Object.entries(files)) { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), t); } return root; };

describe('读取和校验', () => {
  it('读出脚本、口径、清单和资料', async () => {
    const d = write({ 'pack.yaml': MANIFEST, 'scripts/q.yaml': SCRIPT, 'qa.yaml': 'sensitive:\n  - { topic: 价格, keywords: [多少钱], reply: 会后给您报价 }\n', 'knowledge/a/手册.md': '# 手册', 'knowledge/run.exe': 'x', 'checklists/go.yaml': 'id: go\ntitle: 上线\ngroups:\n  - title: 数据\n    items:\n      - { id: i1, title: 导入物料, training: "quick#s9" }\n' });
    const { pack, issues } = await loadPack(d);
    expect(pack.scripts[0]!.sections[0]!.steps[0]!.timing).toBe('with'); expect(pack.qa.sensitive[0]!.reply).toBe('会后给您报价'); expect(pack.knowledge).toHaveLength(1);
    expect(issues.map((i) => i.message)).toEqual(['找不到带练内容：quick#s9']);
  });
  it('写错的脚本指出是哪一步、错在哪，其他脚本照常可用', async () => {
    const bad = SCRIPT.replace('id: quick', 'id: bad').replace('do: goto', 'do: gotoo').replace('say: 这是工单页面。', 'say: 好\n        sya: 多写的');
    const { pack, issues } = await loadPack(write({ 'pack.yaml': MANIFEST, 'scripts/bad.yaml': bad, 'scripts/ok.yaml': SCRIPT }));
    expect(pack.scripts.map((s) => s.id)).toEqual(['quick']);
    expect(issues.map((i) => `${i.file} ${i.at} ${i.message}`)).toEqual(expect.arrayContaining([expect.stringContaining('scripts/bad.yaml 步骤 s1 › actions.0'), expect.stringContaining('不认识的字段：sya')]));
  });
  it('提醒容易出错的写法：域名不在名单、会改数据没有核对、步骤重复', async () => {
    const s = SCRIPT.replace('url: /e/work_order', 'url: "https://evil.example/x"').replace('name: 新增 } }', 'name: 新增 }, writes: true }');
    const { issues } = await loadPack(write({ 'pack.yaml': MANIFEST, 'scripts/q.yaml': s }));
    expect(issues.some((i) => i.level === 'error' && i.message.includes('evil.example'))).toBe(true); expect(issues.some((i) => i.message.includes('没有写 check'))).toBe(true);
    expect(() => parseYaml(ScriptSchema, SCRIPT + SCRIPT.slice(SCRIPT.indexOf('      - id: s1')), 'x')).toThrow('步骤 id 重复');
  });
  it('没有 pack.yaml 直接说明', async () => { await expect(loadPack(dir)).rejects.toThrow('找不到 pack.yaml'); });
  it('域名名单', () => {
    const h = allowedHosts({ manifest: { baseUrl: 'http://demo.local:8900', hosts: ['*.cdn.local', 'b.com'] } } as any);
    expect(['demo.local:8900', 'x.cdn.local', 'b.com', 'b.com:8080'].map((x) => hostAllowed(x, h))).toEqual([true, true, true, true]);
    expect(['demo.local:9999', 'cdn.local', 'evilcdn.local', 'xb.com'].map((x) => hostAllowed(x, h))).toEqual([false, false, false, false]);
  });
});

describe('保存、导出、导入', () => {
  it('保存后读回来一样，默认值不写进文件，沿用原来的文件名', async () => {
    const d = write({ 'pack.yaml': MANIFEST, 'scripts/01-快速.yaml': SCRIPT }); const { pack } = await loadPack(d), s = structuredClone(pack.scripts[0]!);
    s.sections[0]!.steps[0]!.say = '第一行：带冒号\n第二行 # 井号'; await saveScript(d, s);
    const text = readFileSync(join(d, 'scripts/01-快速.yaml'), 'utf8'); expect(text).not.toContain('timing'); expect(text).toContain('say: |');
    expect((await loadPack(d)).pack.scripts).toEqual([s]);
    await expect(saveScript(d, { ...s, sections: [] })).rejects.toThrow(PackError); expect((await loadPack(d)).pack.scripts).toHaveLength(1);
  });
  it('导出再导入；升级时替换旧的，坏包不影响旧的', async () => {
    const d = write({ 'pack.yaml': MANIFEST, 'scripts/q.yaml': SCRIPT, 'knowledge/a.md': '# a', '.git/x.md': 'no' }), z = await exportPack(d), out = join(dir, 'packs');
    const r = await importPack(z, out); expect(r.replaced).toBe(false); expect(r.pack.scripts).toHaveLength(1); expect(r.pack.knowledge).toHaveLength(1);
    expect((await importPack(z, out)).replaced).toBe(true);
    const broken = new JSZip(); broken.file('pack.yaml', MANIFEST.replace('1.0.0', '不是版本')); await expect(importPack(await broken.generateAsync({ type: 'uint8array' }), out)).rejects.toThrow('version');
    expect((await loadPack(join(out, 'demo'))).pack.scripts).toHaveLength(1);
  });
  it('压缩包里往外写的路径和可执行文件都不要', async () => {
    const z = new JSZip(); z.file('top/pack.yaml', MANIFEST); z.file('top/scripts/q.yaml', SCRIPT); z.file('top/run.bat', 'del'); z.file('top/a.js', 'x');
    const { pack } = await importPack(await z.generateAsync({ type: 'uint8array' }), join(dir, 'packs')); expect(() => readFileSync(join(pack.dir, 'run.bat'))).toThrow(); expect(() => readFileSync(join(pack.dir, 'a.js'))).toThrow();
    const e = new JSZip(); e.file('pack.yaml', MANIFEST); e.file('../../evil.md', 'x', { createFolders: false }); const buf = await e.generateAsync({ type: 'uint8array' });
    await importPack(buf, join(dir, 'packs')).catch((x) => expect(x.message).toContain('不安全')); expect(() => readFileSync(join(dir, 'evil.md'))).toThrow();
  });
});

describe('从 SmartMOM 讲解词导入', () => {
  const n = { version: 1, main: { title: '主线', chapters: [
    { key: 'open', title: '开场', steps: [{ id: 'hello', title: '你好', route: '/', say: '各位好。', target: '[data-test=cockpit]', points: ['只有文字', { text: '搜索', target: ['[data-test=cmd-bar]', { tour: 'x' }] }] }, { id: 'same', title: '同一页', route: '/', say: '还在这一页。' }] },
    { key: 'wo', title: '生产', steps: [{ id: 'wo-1', title: '工单', route: '/e/work_order', say: '{label}', pick: { entity: 'work_order', where: [{ status: '生产中' }, {}], to: '/e/work_order?id={id}' }, points: [{ text: '详情', target: '.el-drawer', click: { sel: 'tr td', unless: '.el-drawer' } }] }] },
  ] } } as any;
  it('地址不变就不重新打开；定位、要点、点击都转过来', () => {
    const s = fromNarration(n), [a, b] = allSteps(s).map((x) => x.step);
    expect(a!.actions).toEqual([{ do: 'closeDialogs' }, { do: 'goto', url: '/' }]); expect(a!.check).toEqual({ visible: { testid: 'cockpit' } }); expect(a!.points[1]!.target).toEqual([{ testid: 'cmd-bar' }, { testid: 'data-tour=x' }]);
    expect(b!.actions).toEqual([{ do: 'closeDialogs' }]);
  });
  it('按条件找记录：排在前面的条件优先', () => {
    const st = allSteps(fromNarration(n))[2]!.step; expect(st.say).toBe('这一页');
    expect(st.actions.map((a: any) => a.url).filter(Boolean)).toEqual(['/e/work_order', '/api/e/work_order?size=1&page=1', `/api/e/work_order?size=1&page=1&f_status=${encodeURIComponent('生产中')}`, '/e/work_order?id={rec_wo_1_id}']);
    expect((st.actions.find((a) => a.do === 'fetch') as any).save).toEqual({ rec_wo_1_id: 'items.0.id' });
  });
  it('只取一部分步骤、换讲解词', () => { const s = fromNarration(n, { id: 'boss', title: '老板版', steps: ['hello', 'wo-1'], overrides: { hello: { say: '换过的。' } } }); expect(allSteps(s).map((x) => x.step.id)).toEqual(['hello', 'wo-1']); expect(allSteps(s)[0]!.step.say).toBe('换过的。'); expect(ScriptSchema.parse(s)).toEqual(s); });
  it('定位方式', () => { expect(target({ sel: '[data-test=a] .b' })).toEqual({ css: '[data-test=a] .b' }); expect(target(null)).toBeUndefined(); expect(toYaml({ a: 1, actions: [] })).toBe('a: 1\n'); });
  it('菜单位置占位连同那半句一起去掉', () => {
    expect(speakable('进到系统，点它可以换系统。用过的人一看就懂。这一页在 {loc}。')).toBe('进到系统，点它可以换系统。用过的人一看就懂。');
    expect(speakable('物料维护是最常用的一页，在 {loc}。')).toBe('物料维护是最常用的一页。');
    expect(speakable('从工单开始，页面在 {loc}。计划员点“添加”。')).toBe('从工单开始。计划员点“添加”。');
    expect(speakable('自动完工。这一页在 {loc}，只列已完工的工单。')).toBe('自动完工。这一页只列已完工的工单。');
    expect(speakable('按 Ctrl+K，搜页面名——都行（Ctrl+K）。')).toBe('按 Ctrl+K，搜页面名，都行。');
  });
});

describe('随客户端发布的产品包', () => {
  const root = fileURLToPath(new URL('../../../../packs', import.meta.url));
  it.each(readdirSync(root))('%s 能加载，没有错误和警告', async (id) => {
    const { pack, issues } = await loadPack(join(root, id));
    expect(issues).toEqual([]); expect(pack.scripts.length).toBeGreaterThan(0); expect(pack.knowledge.length).toBeGreaterThan(0);
    for (const s of pack.scripts) for (const { step } of allSteps(s)) { expect(step.say, `${s.id}/${step.id}`).toBeTruthy(); expect(step.say).not.toMatch(/\{\w+\}|在 [。，]/); }
  });
});
