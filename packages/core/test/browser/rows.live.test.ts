// Recording a click on one record of many. Played back it has to find the same record again wherever it has gone, and the same place when
// the records are those of another day.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Locator } from '../../src/pack/schema.ts';
import type { RecordedEvent } from '../../src/browser/types.ts';
import { LIVE, Rig, type RigMode, sleep, START_MS, until } from './rig.ts';

type Pick = [where: string, what: string, no: string, index: number];
/** What a person clicks → what the page notices. The first table has numbers of its own; all the others share theirs. */
const CLICKS: [css: string, n: number, pick: Pick][] = [
  ['#ep .el-table__row td:nth-child(2)', 0, ['ep', '工单号', 'PL261223019', 0]],
  ['#ep .el-table__row td:nth-child(3)', 2, ['ep', '产品', 'PL261223021', 2]], // a name that comes twice
  ['#ep .el-table__row td:nth-child(4)', 1, ['ep', '数量', 'PL261223020', 1]],
  ['#ep .el-table__row td:nth-child(5) .el-tag', 3, ['ep', '状态', 'PL261223022', 3]],
  ['#ep .el-table__row td:nth-child(6) button', 7, ['ep', '编辑', 'PL261223021', 2]],
  ['#ep .el-table__row td:nth-child(6) button', 0, ['ep', '查看', 'PL261223019', 0]],
  ['#ep .el-table__row td:nth-child(6) svg', 4, ['ep', 'more', 'PL261223023', 4]],
  ['#v2 .el-table-v2__row-cell', 6, ['v2', 'row', 'WO261223021', 2]],
  ['#tree .el-tree-node__label', 3, ['tree', 'node', 'WO261223021', 2]],
  ['#old .el-table__body-wrapper td:nth-child(2)', 2, ['old', 'row', 'SO261223021', 2]],
  ['#old .el-table__fixed-right .edit', 2, ['old', '编辑', 'SO261223021', 2]],
  ['#antd .ant-table-row td:nth-child(1)', 2, ['antd', 'row', 'WO261223021', 2]],
  ['#antd .ant-table-row .view', 1, ['antd', '查看', 'WO261223020', 1]],
  ['#native tbody td:nth-child(3)', 1, ['native', 'row', 'WO261223020', 1]], // the only row with a class of its own
  ['#native tbody .edit', 5, ['native', '编辑', 'WO261223024', 5]],
  ['#first td:nth-child(1)', 0, ['first', 'row', 'WO261223019', 0]],
  ['#first .view', 3, ['first', '查看', 'WO261223022', 3]],
  ['#grid [role=gridcell]:nth-child(2)', 2, ['grid', 'row', 'WO261223021', 2]],
  ['#grid .edit', 0, ['grid', '编辑', 'WO261223019', 0]],
  ['#list .what', 2, ['list', 'row', 'WO261223021', 2]],
  ['#list .when', 4, ['list', 'row', 'WO261223023', 4]],
  ['#cards .no', 2, ['cards', 'row', 'WO261223021', 2]],
  ['#cards .view', 4, ['cards', '查看', 'WO261223023', 4]],
];

describe.runIf(LIVE).each<RigMode>(['managed', 'extension'])('one record of many (%s)', (mode) => {
  const rig = new Rig(mode, { size: { width: 1200, height: 860 } });
  const got: RecordedEvent[] = [];
  const picked = () => rig.eval<Pick[]>('window.picked.splice(0)');
  const locs = (i: number) => got[i]!.target as Locator[];
  beforeAll(async () => {
    await rig.start();
    rig.bridge.on('recorded', (e) => { if (e.kind !== 'navigate') got.push(e); });
    await rig.open('/rows.html');
    await sleep(300);
    await rig.bridge.startRecording();
    for (const [i, [css, n]] of CLICKS.entries()) {
      await rig.personClickOn(css, n);
      await until(() => got.length > i, 5000, `the step for ${css}`);
    }
    expect(await picked(), 'the clicks of the person').toEqual(CLICKS.map((c) => c[2]));
    await rig.bridge.stopRecording();
    if (mode === 'managed') console.log(got.map((e, i) => `${CLICKS[i]![0]} → ${e.desc}\n${locs(i).map((l) => `    ${JSON.stringify(l)}`).join('\n')}`).join('\n'));
  }, START_MS);
  afterAll(async () => { await rig.close(); }, 60_000);

  /** plays every step on its own and reports what the page noticed */
  const replay = async (query: string) => {
    await rig.open(`/rows.html${query}`);
    await sleep(300);
    const out: (Pick | string)[] = [];
    for (const e of got) {
      const r = await rig.bridge.act({ do: 'click', target: e.target! }, { animate: false });
      const p = await picked();
      out.push(p.length === 1 ? p[0]! : `${JSON.stringify(r)} ${JSON.stringify(p)}`);
    }
    return out;
  };

  it('names the record first and its place after that, never the whole table', () => {
    const row = (n: number) => ({ css: 'tr.el-table__row', nth: n, within: { testid: 'ent-table' } });
    expect(locs(0)).toEqual([
      { text: 'PL261223019', exact: true },
      { css: 'td:nth-child(2)', within: { role: 'row', name: 'PL261223019' } },
      { css: 'td:nth-child(2)', within: row(0) },
    ]);
    expect(got[0]!.desc).toBe('cell "PL261223019"');
    expect(locs(1)[0]).toEqual({ text: '电机外壳', exact: true, within: { role: 'row', name: 'PL261223021' } });
    expect(locs(1).at(-1)).toEqual({ css: 'td:nth-child(3)', within: row(2) });
    const edit = { role: 'button', name: '编辑', exact: true };
    expect(locs(4)).toEqual([{ ...edit, within: { role: 'row', name: 'PL261223021' } }, { ...edit, within: row(2) }]);
    expect(got[4]!.desc).toBe('button "编辑"');
    // the first row's button is not just "the" button
    expect(locs(5).every((l) => l.within)).toBe(true);
    for (const [i, e] of got.entries()) {
      expect(JSON.stringify(locs(i)[0]), e.desc).toContain(CLICKS[i]![2][2]);
      expect(JSON.stringify(locs(i).at(-1)), e.desc).toContain('"nth"');
      for (const l of locs(i)) expect(l.testid ?? '', e.desc).not.toMatch(/-table$/);
    }
    expect(JSON.stringify(got.map((e) => e.target))).not.toMatch(/current-row|hover-row|striped|selected|urgent|el-table_\d/);
  });
  it('the same page again: the same records', async () => { expect(await replay('')).toEqual(CLICKS.map((c) => c[2])); }, 60_000);
  it('another order: the same records in their new places', async () => {
    // the groups of the tree stay, their members have changed
    expect(await replay('?order=desc')).toEqual(CLICKS.map(([, , [where, what, no, i]]) => [where, what, no, 5 - i]));
  }, 60_000);
  it('the same records in another state', async () => { expect(await replay('?state=2')).toEqual(CLICKS.map((c) => c[2])); }, 60_000);
  it('the records of another day: the same places', async () => {
    expect(await replay('?batch=2')).toEqual(CLICKS.map(([, , [where, what, no, i]]) => [where, what, no.replace('1223', '1224'), i]));
  }, 90_000);
  it('marks count on small things only, and commands are not known by their place', async () => {
    await rig.open('/rows.html');
    await sleep(300);
    got.length = 0;
    await rig.bridge.startRecording();
    await rig.personClickOn('.tile b');
    await until(() => got.length > 0, 5000, 'the tile');
    expect(locs(0)[0]).toEqual({ testid: 'today-output' });
    await rig.personClickOn('.actions button', 1);
    await until(() => got.length > 1, 5000, 'the command');
    expect(locs(1)[0]).toEqual({ role: 'button', name: '删除工单', exact: true });
    expect(JSON.stringify(locs(1))).not.toMatch(/nth"|nth-child/);
    // Between the cells there is nothing; the table as a whole is no step.
    await rig.personClickOn('h3');
    await rig.bridge.stopRecording();
    expect(await picked()).toEqual([['tile', 'open', '', 0], ['actions', 'delete', '', 1]]);
  });
});
