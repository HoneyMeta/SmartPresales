// The text picture of a page that a language model works with.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LIVE, Rig, START_MS, until } from './rig.ts';

describe.runIf(LIVE)('snapshot', () => {
  const rig = new Rig('managed');
  const line = (tree: string, part: string) => tree.split('\n').find((l) => l.includes(part)) ?? '';
  const refOf = (l: string) => /\[ref=(e\d+)\]/.exec(l)?.[1];
  beforeAll(async () => { await rig.start(); }, START_MS);
  afterAll(async () => { await rig.close(); }, 60_000);

  it('describes a business page', async () => {
    await rig.open('/element.html');
    await until(() => rig.eval<boolean>('window.app.armed'), 4000);
    await rig.eval(`window.app.armed = false, Object.assign(window.app.q, { no: 'WO-77', line: '一号线', mine: true, rush: true, teams: ['甲班', '乙班'] })`);
    const s = await rig.bridge.snapshot();
    if (process.env.SP_LOG) console.log(s.tree);
    expect(s).toMatchObject({ url: `${rig.pages.url}/element.html`, title: '生产工单 - 测试系统', truncated: false });
    expect(s.viewport.width).toBeGreaterThan(1000);
    expect(s.text).toContain('WO-1001');
    const has = (part: string, ...more: string[]) => { const l = line(s.tree, part); expect(l, part).not.toBe(''); for (const m of more) expect(l).toContain(m); };
    has('button "新增工单"', '[ref=');
    has('button "审核"', '[disabled]');
    has('textbox "工单号"', 'WO-77');
    has('combobox "产线"', ': 一号线');
    has('combobox "班组"', ': 甲班、乙班');
    expect(line(s.tree, 'combobox "物料"')).not.toContain('请选择');
    has('checkbox "只看我的"', '[checked]');
    has('switch', '[checked]');
    has('radio "量产"', '[checked]');
    has('tab "进行中"', '[selected]');
    has('row: WO-1002 | 电机外壳 2 型 | 51');
    expect(s.tree).toMatch(/row: WO-1002 .+\n +- button "报工" \[ref=e\d+\]\n +- button "编辑"/);
    expect(s.tree).toMatch(/… 还有 \d+ 行/);
    expect(s.tree).not.toContain('WO-1040');
    expect(s.tree).toMatch(/\n {2,}- /);
  });
  it('shows a dialog, and its refs work', async () => {
    await rig.bridge.act({ do: 'click', target: { text: '新增工单' } }, { animate: false });
    const s = await rig.bridge.snapshot();
    const dialog = line(s.tree, 'dialog "新增工单"');
    expect(dialog).not.toBe('');
    const ref = refOf(line(s.tree.slice(s.tree.indexOf(dialog)), 'textbox "产品名称"'))!;
    expect(ref).toBeTruthy();
    expect(await rig.bridge.act({ do: 'type', target: { text: '不存在' }, text: '按 ref 填' }, { ref, animate: false })).toMatchObject({ ok: true });
    expect(await rig.eval('window.app.form.name')).toBe('按 ref 填');
  });
  it('never contains passwords', async () => {
    await rig.open('/misc.html');
    const s = await rig.bridge.snapshot();
    expect(JSON.stringify(s)).not.toContain('abc123');
    expect(line(s.tree, '"密码"')).toContain('已填写');
  });
  it('merges frames, same origin or not, and their refs work', async () => {
    await rig.open('/frames.html');
    let tree = '';
    await until(async () => { tree = (await rig.bridge.snapshot()).tree; return tree.split('内嵌按钮').length >= 3; }, 3000, 'both frames');
    const inner = tree.split('\n').filter((l) => l.includes('button "内嵌按钮"'));
    expect(inner.length).toBeGreaterThanOrEqual(2);
    expect(inner[1]).toMatch(/^ {2,}/);
    expect(await rig.bridge.act({ do: 'click', target: 'x' }, { ref: refOf(inner[1]!), animate: false })).toMatchObject({ ok: true });
    await until(() => rig.eval<boolean>('heard.some((d) => d.hello)'), 1000, 'the click in the frame');
  });
  it('sees into shadow roots', async () => {
    await rig.open('/shadow.html');
    expect((await rig.bridge.snapshot()).tree).toMatch(/button ".+" \[ref=/);
  });
  it('keeps to the limit and says that something is missing', async () => {
    await rig.open('/element.html');
    for (const maxChars of [600, 1500, 3000]) {
      const s = await rig.bridge.snapshot({ maxChars });
      expect(s.tree.length).toBeLessThanOrEqual(maxChars);
      if (maxChars < 1500) expect(s.truncated).toBe(true);
    }
  });
  it('an old ref is refused instead of hitting something else', async () => {
    const ref = refOf(line((await rig.bridge.snapshot()).tree, 'button "新增工单"'))!;
    await rig.open('/simple.html');
    expect(await rig.bridge.act({ do: 'click', target: 'x' }, { ref, animate: false })).toMatchObject({ ok: false, code: 'not_found' });
  });
});
