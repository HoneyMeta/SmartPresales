// The demo must not go on in front of a blank page or a "loading" cover, and must not hang on pages that never come to rest.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LIVE, Rig, type RigMode, START_MS } from './rig.ts';

describe.runIf(LIVE).each<RigMode>(['managed', 'extension'])('pages that take their time (%s)', (mode) => {
  const rig = new Rig(mode);
  const notes: string[] = [];
  beforeAll(async () => { await rig.start(); await rig.open('/simple.html'); }, START_MS);
  afterAll(async () => { await rig.close(); console.log(`${mode} | ${notes.join(', ')}`); }, 60_000);
  /** rows of the table and whether something says "loading", at the moment the call has returned */
  const seen = () => rig.eval<[number, boolean]>('window.seen()');
  const go = async (what: string, query: string) => {
    const t = Date.now();
    const r = await rig.bridge.navigate(`${rig.pages.url}/late.html?${query}`);
    const ms = Date.now() - t, now = await seen();
    notes.push(`${what} ${ms}`);
    expect(r, what).toMatchObject({ ok: true });
    return { ms, now };
  };

  it('waits until a blank page has drawn itself and its data is there', async () => {
    const { ms, now } = await go('mounts late', 'mount=1200&load=900');
    expect(now).toEqual([3, false]);
    expect(ms).toBeGreaterThan(2000);
    expect(ms).toBeLessThan(4500);
  });
  it('knows the usual signs of loading', async () => {
    for (const sign of ['mask', 'busy', 'skeleton', 'spin']) expect((await go(sign, `load=800&sign=${sign}`)).now, sign).toEqual([3, false]);
  });
  it('waits for the page that belongs into an empty main area', async () => {
    expect((await go('empty outlet', 'outlet=700&load=1000')).now).toEqual([3, false]);
  });
  it('goes on after four seconds, without calling it a failure', async () => {
    const { ms, now } = await go('never done', 'load=0');
    expect(now).toEqual([0, true]);
    expect(ms).toBeGreaterThan(3900);
    expect(ms).toBeLessThan(6000);
  });
  it('does not hang on pages that refresh themselves or never stop changing', async () => {
    // By itself the first load takes 300 ms. A mask comes back every 600 ms, for 400 ms.
    expect((await go('refreshes', 'load=300&refresh=600')).ms).toBeLessThan(3000);
    expect((await go('clock', 'load=300&clock=1')).ms).toBeLessThan(3200);
    expect((await go('both', 'load=300&refresh=600&clock=1')).ms).toBeLessThan(3500);
  });
  it('the same after a click: to another document, and to another page of the application', async () => {
    await rig.open('/simple.html');
    await rig.eval(`document.querySelector('a').href = '/late.html?mount=700&load=700'`);
    expect(await rig.bridge.act({ do: 'click', target: { text: '下一页' } })).toMatchObject({ ok: true });
    expect(await seen(), 'another document').toEqual([3, false]);
    expect(await rig.bridge.act({ do: 'click', target: { text: '报工记录' } })).toMatchObject({ ok: true });
    expect(await seen(), 'another route').toEqual([3, false]);
    expect(await rig.eval('document.querySelector(".el-table__row").textContent')).toContain('报工记录-1');
  });
  it('a click that leads nowhere is not held up by what the page is loading', async () => {
    await go('before the click', 'load=300');
    await rig.eval(`document.querySelector('b').onclick = () => { document.querySelector('main').setAttribute('aria-busy', 'true'); }`);
    const t = Date.now();
    expect(await rig.bridge.act({ do: 'click', target: { text: '车间看板' } }, { animate: false })).toMatchObject({ ok: true });
    expect(Date.now() - t).toBeLessThan(1500);
  });
  it('can cancel a navigation while the page is still loading its data', async () => {
    const pending = rig.bridge.navigate(`${rig.pages.url}/late.html?load=0&sign=skeleton`);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const start = Date.now();
    await rig.bridge.cancel();
    expect(await pending).toMatchObject({ ok: false, code: 'cancelled' });
    expect(Date.now() - start).toBeLessThan(2000);
  });
  it('a quick page is not made slow', async () => {
    const after: number[] = [];
    for (let i = 0; i < 7; i++) {
      expect(await rig.bridge.navigate(`${rig.pages.url}/${i % 2 ? 'simple' : 'simple2'}.html`)).toMatchObject({ ok: true });
      after.push(await rig.eval<number>(`Math.round(performance.now() - performance.getEntriesByType('navigation')[0].loadEventEnd)`));
    }
    after.sort((a, b) => a - b);
    notes.push(`quick page, after its load event ${after.join(' ')}`);
    // 120 ms without a change were always waited for.
    expect(after[3]).toBeLessThan(120 + 150);
  });
});
