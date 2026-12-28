// Recording what a person does, playing it back, and noticing a person at the mouse and keyboard. The person's input comes from a
// second DevTools session, which the extension cannot tell from real input.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Action, Locator } from '../../src/pack/schema.ts';
import type { RecordedEvent } from '../../src/browser/types.ts';
import { LIVE, Rig, type RigMode, sleep, START_MS, until } from './rig.ts';

const CTRL_ALT = 3;
/** the way a client turns recorded events into script steps */
const toAction = (e: RecordedEvent): Action => {
  if (e.kind === 'navigate') return { do: 'goto', url: e.value! };
  if (e.kind === 'press') return { do: 'press', keys: e.value! };
  if (e.kind === 'type') return { do: 'type', target: e.target!, text: e.value ?? '', clear: true };
  if (e.kind === 'select') return { do: 'select', target: e.target!, option: e.value! };
  return { do: 'click', target: e.target! };
};

describe.runIf(LIVE).each<RigMode>(['managed', 'extension'])('recording and the person at the keyboard (%s)', (mode) => {
  const rig = new Rig(mode);
  let got: RecordedEvent[] = [];
  const of = <T>(k: string) => rig.events.filter(([e]) => e === k).map(([, d]) => d as T);
  const next = async (n: number) => { await until(() => got.length >= n, 5000, `step ${n}, so far ${JSON.stringify(got.map((e) => [e.kind, e.desc, e.value]))}`); return got[n - 1]!; };
  const field = async (css: string, text: string) => { await rig.personClickOn(css); await rig.personType(text); };
  const locs = (e: RecordedEvent) => e.target as Locator[];

  beforeAll(async () => { await rig.start(); rig.bridge.on('recorded', (e) => got.push(e)); }, START_MS);
  afterAll(async () => { await rig.close(); }, 60_000);
  beforeEach(() => { got = []; rig.events.length = 0; });

  it('records clicks, typing, passwords, selects and keys', async () => {
    await rig.open('/misc.html');
    await rig.bridge.startRecording();
    expect(await next(1)).toMatchObject({ kind: 'navigate', value: `${rig.pages.url}/misc.html` });
    await rig.personClickOn('button');
    const c = await next(2);
    expect(c).toMatchObject({ kind: 'click', desc: 'button "普通按钮"', url: `${rig.pages.url}/misc.html`, title: '杂项测试' });
    expect(locs(c)[0]).toEqual({ role: 'button', name: '普通按钮', exact: true });
    expect(c.image).toMatch(/^data:image\/jpeg;base64,/);
    expect(c.image!.length).toBeLessThan(80_000);
    await field('#ctl', 'abc');
    await rig.personType('def');
    await field('#pw', 'geheim');
    const t = await next(3);
    expect(t).toMatchObject({ kind: 'type', value: 'ABCDEF' }); // the page turns letters into capitals; what counts is the result
    expect(locs(t)).toContainEqual({ label: '受控', exact: true });
    await field('input[name=kw]', '电机');
    const p = await next(4);
    expect(p).toMatchObject({ kind: 'type', secret: true });
    expect(p.value).toBeUndefined();
    await rig.personKey('Enter', 'Enter', 13, 0, '\r');
    expect(await next(5)).toMatchObject({ kind: 'type', value: '电机' });
    expect(await next(6)).toMatchObject({ kind: 'press', value: 'Enter' });
    await rig.eval(`document.getElementById('nat').focus()`);
    await rig.personKey('ArrowDown', 'ArrowDown', 40);
    expect(await next(7)).toMatchObject({ kind: 'select', value: '香蕉', desc: expect.stringContaining('原生下拉') });
    await sleep(600);
    expect(got).toHaveLength(7);
    expect(JSON.stringify(got.map(({ image: _, ...e }) => e))).not.toContain('geheim');
    await rig.bridge.stopRecording();
    await rig.personClickOn('button');
    await sleep(600);
    expect(got).toHaveLength(7);
  });

  it('what was recorded on a business page plays back to the same result', async () => {
    await rig.open('/element.html');
    await rig.bridge.startRecording();
    await next(1);
    await field('input[placeholder="请输入工单号"]', 'WO-2026');
    // dropdown of the component library
    const openSelect = async (placeholder: string, option: string) => {
      const box = await rig.eval<[number, number]>(`(() => { const r = [...document.querySelectorAll('.el-select')].find((e) => e.textContent.includes(${JSON.stringify(placeholder)})).querySelector('.el-select__wrapper').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
      await rig.personClick(...box);
      await sleep(500);
      const at = await rig.eval<[number, number]>(`(() => { const o = [...document.querySelectorAll('.el-select-dropdown__item')].find((e) => e.textContent.trim() === ${JSON.stringify(option)} && e.getClientRects().length); const r = o.getBoundingClientRect(); return [r.x + 20, r.y + r.height / 2]; })()`);
      await rig.personClick(...at);
      await sleep(400);
    };
    await openSelect('请选择产线', '十一号线');
    await rig.personClickOn('.el-checkbox__inner');
    await rig.personClickOn('.el-switch__core');
    await rig.personClickOn('.el-date-editor input');
    await sleep(500);
    const day = await rig.eval<[number, number]>(`(() => { const r = [...document.querySelectorAll('.el-date-table td.available')].find((e) => e.textContent.trim() === '15').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await rig.personClick(...day);
    await sleep(400);
    // third row of the table
    await rig.personClickOn('.el-table__row:nth-child(3) button');
    await rig.personClickOn('[data-testid=new-order]');
    await sleep(500);
    await field('.el-dialog input[placeholder="请输入产品名称"]', '端盖');
    await openSelect('请选择目标产线', '包装线');
    await rig.personClickOn('.el-dialog__footer .el-button--primary');
    await sleep(500);
    await rig.bridge.stopRecording();
    await sleep(500);
    const state = () => rig.eval<string>(`JSON.stringify([window.app.q, window.app.form, window.app.dialog])`);
    const wanted = await state();
    expect(wanted).toContain('WO-2026');
    expect(wanted).toContain('十一号线');
    expect(wanted).toContain('包装线');
    const steps = got.map(toAction);
    console.log(got.map((e) => `${e.kind} ${e.desc ?? ''} ${e.value ?? ''} ← ${JSON.stringify(e.target ?? '')}`).join('\n'));
    expect(got.map((e) => e.kind)).toEqual(['navigate', 'type', 'select', 'click', 'click', 'type', 'click', 'click', 'type', 'select', 'click']);
    expect(locs(got[7]!)[0]).toEqual({ testid: 'new-order' });
    expect(JSON.stringify(got[6]!.target)).toContain('WO-1003');
    // no generated ids or state classes
    expect(JSON.stringify(got.map((e) => e.target))).not.toMatch(/el-id-|is-/);
    for (const a of steps) { const r = await rig.bridge.act(a, { animate: false }); expect(r, `${JSON.stringify(a)} → ${JSON.stringify(r)}`).toMatchObject({ ok: true }); }
    await sleep(300);
    expect(await state()).toBe(wanted);
    // each single locator leads to the element, not only the first
    await rig.open('/element.html');
    for (const e of got.filter((x) => x.target && x.kind !== 'navigate' && !/dialog/.test(JSON.stringify(x.target)) && !/产品名称|目标产线|确定/.test(x.desc ?? ''))) for (const l of locs(e)) expect(await rig.bridge.find(l, { timeout: 500 }), JSON.stringify(l)).toMatchObject({ desc: e.desc });
  }, 90_000);

  it('steps in frames say which frame when it matters, and links are not recorded twice', async () => {
    await rig.open('/frames.html');
    await rig.bridge.startRecording();
    await next(1);
    const f = await rig.eval<{ x: number; y: number }>(`(() => { const r = document.getElementById('cross').getBoundingClientRect(); return { x: r.x, y: r.y }; })()`);
    await rig.personClick(f.x + 45, f.y + 68);
    const e = await next(2);
    expect(e).toMatchObject({ kind: 'click', desc: 'button "内嵌按钮"' });
    expect(JSON.stringify(e.target)).toContain('within');
    await rig.eval('heard.length = 0');
    expect(await rig.bridge.act(toAction(e), { animate: false })).toMatchObject({ ok: true });
    await rig.bridge.stopRecording();
    await rig.open('/simple.html');
    got = [];
    await rig.bridge.startRecording();
    await next(1);
    await rig.personClickOn('a');
    expect(await next(2)).toMatchObject({ kind: 'click', desc: 'link "下一页"' });
    await sleep(900);
    expect(got).toHaveLength(2);
    await rig.bridge.stopRecording();
  });

  it('does not take its own actions for a person', async () => {
    await rig.open('/misc.html');
    await rig.bridge.startRecording();
    await next(1);
    await rig.bridge.act({ do: 'click', target: { text: '普通按钮' } });
    await rig.bridge.act({ do: 'type', target: { label: '受控' }, text: 'xyz' });
    await rig.bridge.act({ do: 'press', keys: 'Tab' });
    await rig.bridge.act({ do: 'select', target: { label: '原生下拉' }, option: '香蕉' });
    await sleep(700);
    expect(of('userInput')).toEqual([]);
    expect(got).toHaveLength(1);
    await rig.bridge.stopRecording();
  });
  it('reports a person who clicks or types', async () => {
    await rig.open('/misc.html');
    await rig.personClickOn('button');
    await until(() => of('userInput').length > 0, 1500, 'userInput');
    expect(of('userInput')[0]).toEqual({ kind: 'click' });
    await rig.personClickOn('#ctl');
    await rig.personType('a');
    await until(() => of<{ kind: string }>('userInput').some((e) => e.kind === 'type'), 1500, 'typing');
  });
  it('shortcuts and the keys of a presenter', async () => {
    await rig.open('/misc.html');
    await rig.personKey(' ', 'Space', 32, CTRL_ALT);
    await rig.personKey('ArrowRight', 'ArrowRight', 39, CTRL_ALT);
    await rig.personKey('ArrowLeft', 'ArrowLeft', 37, CTRL_ALT);
    await rig.personKey('Escape', 'Escape', 27, CTRL_ALT);
    await until(() => of('hotkey').length >= 4, 1500, 'four hotkeys');
    expect(of('hotkey')).toEqual([{ name: 'pause' }, { name: 'next' }, { name: 'prev' }, { name: 'stop' }]);
    expect(of('userInput')).toEqual([]);
    // PageDown belongs to the page until the client asks for it
    await rig.personKey('PageDown', 'PageDown', 34);
    await until(() => rig.eval<boolean>('scrollY > 100'), 2000, 'the page to scroll');
    expect(of('hotkey')).toHaveLength(4);
    rig.bridge.setPresenterKeys(true);
    await sleep(150);
    await rig.eval('scrollTo(0, 0)');
    await rig.personKey('PageDown', 'PageDown', 34);
    await rig.personKey('PageUp', 'PageUp', 33);
    await until(() => of('hotkey').length >= 6, 1500, 'presenter keys');
    expect(of('hotkey').slice(4)).toEqual([{ name: 'next' }, { name: 'prev' }]);
    expect(await rig.eval('scrollY')).toBe(0);
    // they stay on after a navigation
    await rig.open('/simple.html');
    await rig.personKey('PageDown', 'PageDown', 34);
    await until(() => of('hotkey').length >= 7, 1500, 'a key on the next page');
    rig.bridge.setPresenterKeys(false);
  });
});
