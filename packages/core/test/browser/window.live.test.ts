// A demo window somebody minimized comes back the way it was: a maximized one must not end up small.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LIVE, Rig, sleep, START_MS, until } from './rig.ts';

describe.runIf(LIVE)('bringing back a minimized window', () => {
  const rig = new Rig('managed', { headless: false });
  type Shape = { windowState: string; width: number };
  const win = async () => await rig.chrome.cdp.send('Browser.getWindowForTarget', { targetId: await rig.pageTarget() }) as { windowId: number; bounds: Shape };
  const set = async (windowState: string) => { await rig.chrome.cdp.send('Browser.setWindowBounds', { windowId: (await win()).windowId, bounds: { windowState } }); await until(async () => (await win()).bounds.windowState === windowState, 5000, windowState); };
  beforeAll(async () => { await rig.start(); await rig.open('/misc.html'); }, START_MS);
  afterAll(() => rig.close());

  it.each(['maximized', 'normal'])('%s', async (was) => {
    await set(was); const { width } = (await win()).bounds;
    await set('minimized'); await sleep(300);
    await rig.bridge.act({ do: 'scroll', to: 'bottom' });
    await until(async () => (await win()).bounds.windowState !== 'minimized', 5000, 'the window is back');
    expect((await win()).bounds).toMatchObject({ windowState: was, width });
  }, 30_000);
});
