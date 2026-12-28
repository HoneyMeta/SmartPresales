// The picture of a recording is filled to its edges whatever the shape of the window, what is drawn on the page and what is clicked are
// where they belong, and the page gets its own size back in every case.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Frame } from '../../src/browser/types.ts';
import { LIVE, Rig, type RigMode, SHOTS, sleep, START_MS, until } from './rig.ts';

const FILM = [1440, 810];
type Rgb = [number, number, number];
const near = (a: Rgb, b: Rgb) => a.every((v, i) => Math.abs(v - b[i]!) < 40);
const RED: Rgb = [208, 28, 28], WHITE: Rgb = [255, 255, 255];

// Windows that are neither 16:9 nor as large as the film; the last one on a display with 150 % zoom.
describe.runIf(LIVE).each<[RigMode, { width: number; height: number }, string[]]>([
  ['managed', { width: 1100, height: 900 }, []],
  ['extension', { width: 1100, height: 900 }, []],
  ['managed', { width: 1900, height: 800 }, ['--force-device-scale-factor=1.5']],
])('filling the picture (%s, %o, %s)', (mode, window, args) => {
  const rig = new Rig(mode, { size: window, args });
  const notes: string[] = [];
  let frames: Frame[] = [], own: number[] = [];
  /** what the page itself thinks */
  const size = () => rig.eval<number[]>('[innerWidth, innerHeight, devicePixelRatio]');
  const start = async (o: object = {}) => { frames = []; const t = Date.now(); await rig.bridge.startCapture((f) => frames.push(f), o); return Date.now() - t; };
  /** the colours at these places of a frame; the test page does the decoding */
  const look = <T>(f: Frame, js: string) => rig.eval<T>(`(async () => {
    const b = await createImageBitmap(await (await fetch('data:image/jpeg;base64,${Buffer.from(f.data).toString('base64')}')).blob());
    const g = new OffscreenCanvas(b.width, b.height).getContext('2d'); g.drawImage(b, 0, 0);
    const d = g.getImageData(0, 0, b.width, b.height).data, at = (x, y) => [...d.subarray((y * b.width + x) * 4, (y * b.width + x) * 4 + 3)];
    return (${js})(at, b.width, b.height); })()`);
  /** Is the red frame of the page at all four edges, and nothing but white inside of it? */
  const edges = async (f: Frame) => {
    const { out, inside } = await look<{ out: Rgb[]; inside: Rgb[] }>(f, `(at, w, h) => { const k = w / 1440, a = Math.round(4 * k), b = Math.round(30 * k), m = w >> 1, n = Math.round(h * 0.75);
      return { out: [at(a, a), at(w - 1 - a, a), at(a, h - 1 - a), at(w - 1 - a, h - 1 - a), at(m, a), at(m, h - 1 - a), at(a, n), at(w - 1 - a, n)], inside: [at(m, b), at(b, n), at(w - 1 - b, n), at(m, h - 1 - b)] }; }`);
    return { out: out.map((c) => near(c, RED)), inside: inside.map((c) => near(c, WHITE)) };
  };
  const whole = { out: Array(8).fill(true), inside: Array(4).fill(true) };
  const sizes = () => [...new Set(frames.map((f) => `${f.width}×${f.height}`))];
  const save = (f: Frame, name: string) => { fs.mkdirSync(SHOTS, { recursive: true }); fs.writeFileSync(path.join(SHOTS, `film-${mode}${args.length ? '-150' : ''}-${name}.jpg`), f.data); };

  beforeAll(async () => { await rig.start(); await rig.open('/film.html'); own = await size(); }, START_MS);
  afterAll(async () => { await rig.close(); console.log(`${mode} ${args.join()} own size ${own.join(' × ')} | ${notes.join(', ')}`); }, 60_000);
  afterEach(async () => { await rig.bridge.stopCapture(); });

  it.each([[1280, 720], [1920, 1080]])('%i × %i to the edges, from the first frame on', async (width, height) => {
    const ms = await start({ width, height, quality: 88 });
    expect(await size()).toEqual([...FILM, own[2]]);
    await sleep(1200);
    notes.push(`${height}p started in ${ms} ms, ${frames.length} frames`);
    expect(sizes()).toEqual([`${width}×${height}`]);
    expect(frames.length).toBeGreaterThan(5);
    expect(await edges(frames[0]!), 'first frame').toEqual(whole);
    expect(await edges(frames.at(-1)!), 'last frame').toEqual(whole);
    await rig.bridge.stopCapture();
    expect(await size()).toEqual(own);
  });
  it('a page that stands still also begins at once with a whole picture', async () => {
    await rig.eval(`document.getElementById('ball').style.animation = 'none', 0`);
    try {
      for (let i = 0; i < 3; i++) {
        const ms = await start({ width: 1280, height: 720 });
        notes.push(`still ${ms} ms`);
        expect(ms).toBeLessThan(3000);
        expect(sizes()).toEqual(['1280×720']);
        expect(await edges(frames[0]!)).toEqual(whole);
        await rig.bridge.stopCapture();
      }
    } finally { await rig.eval(`document.getElementById('ball').style.animation = '', 0`); }
  });
  it.each([[1280, 720], [1920, 1080]])('ring, cursor and click meet a button in the corner (%i × %i)', async (width, height) => {
    await start({ width, height });
    await rig.bridge.subtitle('点「报工」，登记这道工序的完工数量');
    expect(await rig.bridge.highlight({ css: '#corner' })).toBe(true);
    await sleep(700);
    const r = await rig.eval<{ x: number; y: number; right: number; bottom: number }>(`document.getElementById('corner').getBoundingClientRect().toJSON()`);
    expect([r.right, r.bottom]).toEqual([FILM[0]! - 60, FILM[1]! - 60]);
    const k = width / FILM[0]!;
    // Orange, and what comes of it where a thin line meets white, in the corner around the button.
    const ring = await look<number[]>(frames.at(-1)!, `(at, w, h) => { const orange = (c) => c[0] > 190 && c[0] - c[2] > 60 && c[1] - c[2] > 25; const [x0, y0, x1, y1] = [${[r.x - 30, r.y - 30, r.right + 30, r.bottom + 30].map((v) => Math.round(v * k)).join()}]; let l = w, t = h, r = 0, b = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { if (orange(at(x, y))) { l = Math.min(l, x); t = Math.min(t, y); r = Math.max(r, x); b = Math.max(b, y); } } return [l, t, r, b]; }`);
    // The ring goes round the button at a small, even distance.
    const gap = [r.x - ring[0]! / k, r.y - ring[1]! / k, ring[2]! / k - r.right, ring[3]! / k - r.bottom];
    notes.push(`ring at ${gap.map((g) => g.toFixed(1)).join(' ')}`);
    for (const g of gap) { expect(g).toBeGreaterThan(0); expect(g).toBeLessThan(14); }
    await rig.eval('window.clicks.length = 0');
    expect(await rig.bridge.act({ do: 'click', target: { css: '#corner' } })).toMatchObject({ ok: true });
    // In the demo window it is real input, which has to be sent to another place than the page thinks. Elsewhere it stays what it is
    // without a recording.
    expect(await rig.eval('window.clicks')).toEqual([['corner', mode === 'managed']]);
    await sleep(300);
    save(frames.at(-1)!, `${height}`);
    expect(await edges(frames.at(-1)!)).toEqual(whole);
    await rig.bridge.clearOverlay();
  });
  it('screenshots in between do not disturb the picture', async () => {
    await start({ width: 1280, height: 720 });
    for (let i = 0; i < 3; i++) { expect((await rig.bridge.screenshot()).length).toBeGreaterThan(5000); await sleep(150); }
    expect(sizes()).toEqual(['1280×720']);
    expect(await size()).toEqual([...FILM, own[2]]);
  });
  it('stays the same on another site, in a new tab and after a stop of the worker', async () => {
    await start({ width: 1280, height: 720 });
    const goesOn = async (what: string) => {
      const colour: Rgb = [40 + Math.floor(Math.random() * 200), 40 + Math.floor(Math.random() * 200), 40 + Math.floor(Math.random() * 200)];
      await rig.eval(`document.body.style.background = 'rgb(${colour.join()})', 0`);
      // a frame of this very page, not a late one of the page before
      await until(async () => near(await look<Rgb>(frames.at(-1)!, '(at, w, h) => at(w >> 1, Math.round(h * 0.7))'), colour), 5000, `frames after ${what}`);
      expect(sizes(), what).toEqual(['1280×720']);
      expect((await size()).slice(0, 2), what).toEqual(FILM);
    };
    await goesOn('the start');
    rig.bridge.allowHosts([rig.pages.host, rig.pages.otherHost, 'localhost']);
    const port = new URL(rig.pages.url).port;
    expect(await rig.bridge.navigate(`http://localhost:${port}/film.html`)).toMatchObject({ ok: true });
    await goesOn('another site');
    await rig.open('/misc.html');
    expect(await rig.bridge.act({ do: 'click', target: { text: '新标签页打开' } }, { animate: false })).toMatchObject({ ok: true });
    await until(() => rig.bridge.status().tab?.title === '简单页面', 3000, 'the new tab');
    await goesOn('a new tab');
    const { targetInfos } = await rig.chrome.cdp.send<{ targetInfos: { targetId: string; url: string }[] }>('Target.getTargets');
    const before = targetInfos.find((t) => t.url.endsWith('/misc.html'))!.targetId;
    await until(async () => (await rig.chrome.cdp.evaluate<number>(before, 'innerWidth')) === own[0], 3000, 'the size of the tab before');
    await rig.restartWorker();
    await goesOn('a stop of the worker');
    await rig.bridge.stopCapture();
    expect(await size()).toEqual(own);
    await rig.open('/film.html');
    expect(await size()).toEqual(own);
  });
  it('someone changes the size of the window meanwhile', async () => {
    const { windowId } = await rig.chrome.cdp.send<{ windowId: number }>('Browser.getWindowForTarget', { targetId: await rig.pageTarget() });
    const bounds = (width: number, height: number) => rig.chrome.cdp.send('Browser.setWindowBounds', { windowId, bounds: { width, height } });
    await start({ width: 1280, height: 720 });
    try {
      for (const [w, h] of [[1300, 700], [900, 1000]] as const) {
        await sleep(300);
        await bounds(w, h);
        const t = Date.now();
        await sleep(600);
        await until(() => frames.at(-1)!.t > frames[0]!.t + 1000 && Date.now() - t > 1000, 3000, 'more frames');
        expect(await edges(frames.at(-1)!), `${w} × ${h}`).toEqual(whole);
      }
      // While nothing moves there is hardly a frame that could tell of the new size.
      await rig.eval(`document.getElementById('ball').style.animation = 'none', 0`);
      await sleep(1800);
      await bounds(1000, 800);
      await sleep(1000);
      await bounds(900, 1000);
      await sleep(1000);
      const n = frames.length;
      await rig.eval(`document.getElementById('ball').style.animation = '', 0`);
      await until(() => frames.length > n + 3, 3000, 'frames of the moving page');
      expect(await edges(frames.at(-1)!), 'after standing still').toEqual(whole);
      expect(sizes()).toEqual(['1280×720']);
      await rig.bridge.stopCapture();
      // Back to the size that the window has now, not the one it had at the start.
      const [w, h] = await size();
      expect([w, h]).toEqual([900 - (window.width - own[0]!), 1000 - (window.height - own[1]!)]);
    } finally { await rig.bridge.stopCapture(); await bounds(window.width, window.height); }
    await until(async () => (await size()).join() === own.join(), 3000, 'the first size');
    await sleep(500); // the page knows its new size a little earlier than its picture has it
  });
  it('films the window as it is when asked to', async () => {
    await start({ width: 1280, height: 720, viewport: null });
    expect(await size()).toEqual(own);
    await sleep(500);
    expect(sizes()).toHaveLength(1);
    expect(Math.abs(frames[0]!.width / frames[0]!.height - own[0]! / own[1]!)).toBeLessThan(0.02);
    expect(frames[0]!.width).toBeLessThanOrEqual(1280);
    expect(frames[0]!.height).toBeLessThanOrEqual(720);
  });
  it('a page of another shape is neither stretched nor cut', async () => {
    await start({ width: 1280, height: 720, viewport: { width: 1000, height: 800 } });
    await sleep(500);
    expect((await size()).slice(0, 2)).toEqual([1000, 800]);
    expect(sizes()).toEqual(['900×720']);
  });

  const next = async () => { await rig.startBridge(); if (mode === 'managed') await rig.startChrome(); else await rig.bridge.waitConnected({ timeout: 5000 }); };
  it('gives the page its size back when the client goes away', async () => {
    await start();
    expect((await size()).slice(0, 2)).toEqual(FILM);
    const page = await rig.pageTarget(), t = Date.now();
    await rig.bridge.close();
    await until(async () => (await rig.chrome.cdp.evaluate<number>(page, 'innerWidth')) === own[0], 3000, 'the size of the window');
    notes.push(`client gone ${Date.now() - t} ms`);
    expect(await rig.chrome.cdp.evaluate(page, '[innerWidth, innerHeight, devicePixelRatio]')).toEqual(own);
    await next();
    await rig.open('/film.html?next'); // the tab of the client before is still there
  });
  it('also when the worker is stopped at the same moment', async () => {
    await start();
    expect((await size()).slice(0, 2)).toEqual(FILM);
    const page = await rig.pageTarget(), t = Date.now();
    // The client is gone first, without the worker hearing of it: a stopped worker has nobody to tell.
    const old = rig.bridge as unknown as { wss: { clients: Set<{ terminate(): void }>; close(): void }; server: { closeAllConnections(): void; close(cb: () => void): void } };
    const closed = new Promise<void>((r) => { old.server.close(() => r()); });
    await rig.killWorker();
    old.wss.close();
    for (const c of old.wss.clients) c.terminate();
    old.server.closeAllConnections();
    await closed;
    await until(async () => (await rig.chrome.cdp.evaluate<number>(page, 'innerWidth')) === own[0], 20_000, 'the size of the window');
    notes.push(`client and worker gone ${Date.now() - t} ms`);
    expect(await rig.chrome.cdp.evaluate(page, '[innerWidth, innerHeight, devicePixelRatio]')).toEqual(own);
    await rig.bridge.close().catch(() => {});
    await next();
    expect(await rig.bridge.act({ do: 'click', target: { css: '#corner' } }, { animate: false })).toMatchObject({ ok: true });
  }, 40_000);
});
