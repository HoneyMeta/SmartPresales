// Screenshots and video frames of the demo tab.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Frame } from '../../src/browser/types.ts';
import { LIVE, Rig, type RigMode, sleep, START_MS, until } from './rig.ts';

const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8 && b.at(-2) === 0xff && b.at(-1) === 0xd9;

describe.runIf(LIVE).each<RigMode>(['managed', 'extension'])('pictures (%s)', (mode) => {
  const rig = new Rig(mode);
  let frames: Frame[] = [];
  const start = async (o: object = {}) => { frames = []; const t = Date.now(); await rig.bridge.startCapture((f) => frames.push(f), o); return Date.now() - t; };
  const moving = `(document.body.insertAdjacentHTML('beforeend', '<div id="ball" style="position:fixed;top:300px;width:200px;height:200px;background:#c33"></div>'), document.getElementById('ball').animate([{ left: '0' }, { left: '900px' }], { duration: 1000, iterations: Infinity }), 0)`;
  beforeAll(async () => { await rig.start(); }, START_MS);
  afterAll(async () => { await rig.close(); }, 60_000);
  afterEach(async () => { await rig.bridge.stopCapture(); });

  it('screenshot', async () => {
    await rig.open('/element.html');
    await rig.bridge.subtitle('截图里有字幕');
    const b = await rig.bridge.screenshot();
    expect(isJpeg(b)).toBe(true);
    expect(b.length).toBeGreaterThan(20_000);
    expect((await rig.bridge.screenshot({ quality: 20 })).length).toBeLessThan(b.length);
    await rig.bridge.clearOverlay();
  });
  it('a page that does not move gives its first frame at once', async () => {
    await rig.open('/simple.html');
    await sleep(500);
    for (let i = 0; i < 3; i++) {
      const ms = await start({ width: 1280, height: 720, quality: 70 });
      expect(ms).toBeLessThan(2500);
      expect(frames.length).toBeGreaterThan(0);
      expect(frames[0]!.t).toBe(0);
      expect(isJpeg(frames[0]!.data)).toBe(true);
      expect(frames[0]!.width).toBeLessThanOrEqual(1280);
      expect(frames[0]!.width).toBeGreaterThan(900);
      expect(frames[0]!.height).toBeLessThanOrEqual(720);
      await rig.bridge.stopCapture();
    }
  });
  it('a moving page gives a steady stream in the right order', async () => {
    await rig.open('/simple.html');
    await rig.eval(moving);
    await start({ width: 1280, height: 720 });
    await sleep(3000);
    await rig.bridge.stopCapture();
    const n = frames.length, end = frames.at(-1)!.t;
    console.log(`${mode}: ${n} frames in ${Math.round(end)} ms, ${Math.round(frames.reduce((s, f) => s + f.data.length, 0) / n / 1024)} KB each`);
    expect(n).toBeGreaterThan(20);
    expect(end).toBeGreaterThan(2000);
    expect(end).toBeLessThan(5000);
    for (let i = 1; i < n; i++) expect(frames[i]!.t).toBeGreaterThanOrEqual(frames[i - 1]!.t);
    expect(frames.every((f) => isJpeg(f.data))).toBe(true);
    await sleep(400);
    expect(frames.length, 'nothing after the end').toBe(n);
  });
  it('goes on across navigation, a new tab, and a worker restart', async () => {
    await rig.open('/misc.html');
    await start();
    const more = async (what: string) => { const n = frames.length; await rig.eval(`document.body.style.background = '#' + (Math.random() * 4096 | 0).toString(16).padStart(3, '0')`); await until(() => frames.length > n, 4000, `frames after ${what}`); };
    await rig.open('/spa.html');
    await more('navigation');
    await rig.open('/misc.html');
    expect(await rig.bridge.act({ do: 'click', target: { text: '新标签页打开' } }, { animate: false })).toMatchObject({ ok: true });
    await until(() => rig.bridge.status().tab?.title === '简单页面', 3000, 'the new tab');
    await more('a new tab');
    await rig.restartWorker();
    await sleep(500);
    await more('a restart');
    for (let i = 1; i < frames.length; i++) expect(frames[i]!.t).toBeGreaterThanOrEqual(frames[i - 1]!.t);
  });
  it('works beside actions and drawings', async () => {
    await rig.open('/element.html');
    await start();
    await rig.bridge.subtitle('录制的同时操作');
    expect(await rig.bridge.act({ do: 'click', target: { text: '新增工单' } })).toMatchObject({ ok: true });
    expect(await rig.bridge.act({ do: 'type', target: { placeholder: '请输入产品名称' }, text: '电机外壳' })).toMatchObject({ ok: true });
    expect(await rig.eval('window.app.form.name')).toBe('电机外壳');
    expect(isJpeg(await rig.bridge.screenshot())).toBe(true);
    expect(frames.length).toBeGreaterThan(10);
  });
});
