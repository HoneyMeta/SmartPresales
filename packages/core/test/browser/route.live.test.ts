// Going to another page of a single-page application must not load the application anew, and must end up where a reload would.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LIVE, Rig, type RigMode, START_MS } from './rig.ts';

describe.runIf(LIVE).each<RigMode>(['managed', 'extension'])('pages of an application with a router (%s)', (mode) => {
  const rig = new Rig(mode);
  beforeAll(async () => { await rig.start(); await rig.open('/simple.html'); }, START_MS);
  afterAll(async () => { await rig.close(); }, 60_000);
  const look = () => rig.eval<{ born: number; h1: string[]; rows: number; path: string; top: number }>(`({ born: window.born ?? 0, h1: [...document.querySelectorAll('h1')].map((e) => e.textContent), rows: document.querySelectorAll('main p').length, path: location.pathname + location.search, top: document.querySelector('main')?.scrollTop ?? 0 })`);
  const go = async (path: string) => { expect(await rig.bridge.navigate(rig.pages.url + path), path).toMatchObject({ ok: true }); return look(); };
  let first: Awaited<ReturnType<typeof look>>;
  beforeEach(async () => { await go('/simple.html'); first = await go('/app/orders'); expect(first).toMatchObject({ h1: ['工单'], rows: 3 }); });

  it('stays in the application, waits for the page and its data, and starts at the top', async () => {
    await rig.eval(`document.querySelector('main').scrollTop = 500`);
    expect(await go('/app/reports')).toEqual({ born: first.born, h1: ['报表'], rows: 3, path: '/app/reports', top: 0 });
    expect(rig.bridge.status().tab?.url).toBe(`${rig.pages.url}/app/reports`);
    expect(await rig.bridge.act({ do: 'click', target: { text: '打开窗口' } })).toMatchObject({ ok: true });
    // a window that belongs to the page goes with it
    expect(await go('/app/orders')).toMatchObject({ born: first.born, h1: ['工单'], path: '/app/orders' });
  });
  it('loads what the application does not know, and the same page with other parameters', async () => {
    expect((await go('/app/other')).born).toBe(0);
    first = await go('/app/orders');
    const unknown = await go('/app/nowhere'); expect(unknown).toMatchObject({ h1: ['找不到'] }); expect(unknown.born).not.toBe(first.born);
    first = await go('/app/orders');
    const query = await go('/app/orders?state=open'); expect(query).toMatchObject({ h1: ['工单'], path: '/app/orders?state=open' }); expect(query.born).not.toBe(first.born);
  });
  it('loads when the application refuses, or cannot get the page', async () => {
    const closed = await go('/app/closed'); expect(closed).toMatchObject({ h1: ['工单'], path: '/app/orders' });
    first = await look();
    await go('/app/broken'); expect((await look()).born).not.toBe(first.born);
  });
  it('loads when something of the page before stays in front', async () => {
    await rig.eval(`{ const d = document.createElement('div'); d.setAttribute('role', 'alertdialog'); d.textContent = '还没有保存'; d.style = 'position:fixed;inset:100px;background:#fcc'; document.body.append(d); }`);
    const r = await go('/app/reports'); expect(r).toMatchObject({ h1: ['报表'], rows: 3 }); expect(r.born).not.toBe(first.born);
    expect(await rig.eval(`document.querySelectorAll('[role=alertdialog]').length`)).toBe(0);
  });
});
