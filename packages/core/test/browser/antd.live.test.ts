// Ant Design on React. The libraries are not part of this repository; to run this test, unpack them once into some folder:
//   npm pack react@18 react-dom@18 dayjs@1 antd@5   →   <folder>/react, <folder>/react-dom, <folder>/dayjs, <folder>/antd
// and set SP_FIXTURE_LIBS to that folder.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Action, Target } from '../../src/pack/schema.ts';
import type { RecordedEvent } from '../../src/browser/types.ts';
import { LIVE, Rig, type RigMode, sleep, START_MS, until } from './rig.ts';

describe.runIf(LIVE && !!process.env.SP_FIXTURE_LIBS).each<RigMode>(['managed', 'extension'])('Ant Design (%s)', (mode) => {
  const rig = new Rig(mode);
  const act = (a: Action) => rig.bridge.act(a, { animate: false });
  const ok = async (a: Action) => { const r = await act(a); expect(r, `${JSON.stringify(a)} → ${JSON.stringify(r)}`).toMatchObject({ ok: true }); return r; };
  const click = (target: Target) => ok({ do: 'click', target });
  const state = <T>(k: string) => rig.eval<T>(`JSON.parse(JSON.stringify(window.app[${JSON.stringify(k)}] ?? null))`);
  const last = () => rig.eval<string>(`document.getElementById('last').textContent`);
  beforeAll(async () => { await rig.start(); await rig.open('/antd.html'); }, START_MS);
  afterAll(async () => { await rig.close(); }, 60_000);

  it('controlled inputs keep what was typed, also when the page rewrites it', async () => {
    await ok({ do: 'type', target: { label: '说明' }, text: '受控 abc' });
    expect(await state('plain')).toBe('受控 abc');
    await ok({ do: 'type', target: { placeholder: '原生受控输入框' }, text: '重来', clear: true });
    expect(await state('plain')).toBe('重来');
    await ok({ do: 'type', target: { label: '编号' }, text: 'wo-12' });
    expect(await state('no')).toBe('WO-12');
    await ok({ do: 'type', target: { label: '数量' }, text: '25', clear: true });
    expect(await state('qty')).toBe(25);
  });
  it('selects: plain, similar names, disabled, virtual list, several, cascader', async () => {
    await ok({ do: 'select', target: { label: '产线' }, option: '一号线' });
    expect(await state('line')).toBe('一号线');
    await ok({ do: 'select', target: { label: '产线' }, option: '十一号线' });
    expect(await state('line')).toBe('十一号线');
    expect(await act({ do: 'select', target: { label: '产线' }, option: '停用线', timeout: 1500 })).toMatchObject({ ok: false, code: 'disabled' });
    await ok({ do: 'select', target: { label: '物料' }, option: '物料-0432' });
    expect(await state('item')).toBe('M432');
    await ok({ do: 'select', target: { label: '班组' }, option: '乙班' });
    await ok({ do: 'select', target: { label: '班组' }, option: '丙班' });
    expect(await state('teams')).toEqual(['乙班', '丙班']);
    await ok({ do: 'select', target: { label: '区域' }, option: '华东 / 南京' });
    expect(await state('area')).toEqual(['h', 'n']);
  }, 40_000);
  it('switch, checkbox, radio, date, tabs, row buttons', async () => {
    await click({ label: '加急' });
    await click({ role: 'checkbox', name: '只看我的' });
    await click({ role: 'radio', name: '试制' });
    expect([await state('on'), await state('mine'), await state('kind')]).toEqual([true, true, 'b']);
    await ok({ do: 'type', target: { label: '日期' }, text: '2026-03-05', enter: true });
    expect(await state<string>('date')).toMatch(/^2026-03-0[45]T/);
    await click({ role: 'button', name: '报工', within: { role: 'row', name: 'WO-1003' } });
    expect(await last()).toBe('报工 WO-1003');
    await click({ role: 'tab', name: '已完成' });
    expect(await rig.bridge.check({ text: '没有已完成的工单' })).toMatchObject({ ok: true });
  });
  it('records a row of the table by its number and by its place', async () => {
    await click({ role: 'tab', name: '进行中' });
    const got: RecordedEvent[] = [], off = rig.bridge.on('recorded', (e) => { if (e.kind === 'click') got.push(e); });
    await rig.bridge.startRecording();
    await rig.personClickOn('.ant-table-row button', 2);
    await until(() => got.length > 0, 5000, 'the button');
    await rig.personClickOn('.ant-table-row td:nth-child(2)', 1);
    await until(() => got.length > 1, 5000, 'the cell');
    await rig.bridge.stopRecording();
    off();
    const button = { role: 'button', name: '报工', exact: true };
    expect(got[0]!.target).toEqual([{ ...button, within: { role: 'row', name: 'WO-1003' } }, { ...button, within: { css: 'tr.ant-table-row', nth: 2 } }]);
    expect(got[1]!.target).toContainEqual({ css: 'td:nth-child(2)', within: { css: 'tr.ant-table-row', nth: 1 } });
    await ok({ do: 'click', target: got[0]!.target! });
    expect(await last()).toBe('报工 WO-1003');
  });
  it('closes modal, drawer and confirmation without confirming', async () => {
    const shown = () => rig.eval<number>(`[...document.querySelectorAll('.ant-modal-content, .ant-drawer-content')].filter((e) => e.checkVisibility()).length`);
    // Ant Design writes two-character buttons with a space: "新 增"
    for (const open of ['新增', '详情', '删除']) {
      await click({ role: 'button', name: open, exact: true });
      await sleep(400);
      expect(await shown(), open).toBe(1);
      await ok({ do: 'closeDialogs' });
      await sleep(500);
      expect(await shown(), open).toBe(0);
    }
    expect([await state('modal'), await state('drawer'), await last()]).toEqual([false, false, '报工 WO-1003']);
    await click({ role: 'button', name: '删除', exact: true });
    await click({ role: 'button', name: '确定', within: { role: 'dialog' } });
    await sleep(300);
    expect(await last()).toBe('删除了');
  });
});
