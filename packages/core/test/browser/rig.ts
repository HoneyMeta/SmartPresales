// Everything a live test needs: test pages, bridge, a real Chrome with the extension, and a second, independent look at the page
// through the DevTools pipe (so that the extension is never asked to judge itself).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { type Pages, startPages } from '../../../../tests/fixtures/pages/server.ts';
import { type BrowserBridge, createBrowserBridge } from '../../src/browser/bridge.ts';
import { launchManagedChrome, type ManagedChrome } from '../../src/browser/launcher.ts';
import { BASE_PORT } from '../../src/browser/protocol.ts';

export const LIVE = process.env.SP_LIVE === '1';
export const ROOT = path.resolve(import.meta.dirname, '../../../..');
export const EXTENSION_DIR = path.join(ROOT, 'packages/extension/dist');
const BASE = process.env.SP_TEST_DIR ?? path.join(os.tmpdir(), 'smartpresales');
/** screenshots for looking at */
export const SHOTS = path.join(BASE, 'shots');
/** Live test files wait for each other's Chrome, so the last one may have to be patient. */
export const START_MS = 30 * 60_000;
export const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

/** One Chrome at a time, also when vitest runs several files side by side: the test machine is short of memory. */
async function lock(): Promise<() => void> {
  const dir = path.join(BASE, 'chrome-test.lock');
  fs.mkdirSync(BASE, { recursive: true });
  for (;;) {
    try { fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'pid'), String(process.pid)); return () => fs.rmSync(dir, { recursive: true, force: true }); } catch { /* taken */ }
    try { process.kill(Number(fs.readFileSync(path.join(dir, 'pid'), 'utf8')), 0); } catch (e) {
      const young = (() => { try { return Date.now() - fs.statSync(dir).mtimeMs < 2000; } catch { return true; } })();
      if ((e as NodeJS.ErrnoException).code !== 'EPERM' && !young) fs.rmSync(dir, { recursive: true, force: true }); // its owner has died
    }
    await sleep(250);
  }
}
/** Chrome's helper processes let go of their files a little later than the main process ends. */
export async function remove(dir: string) {
  for (let i = 0; ; i++) { try { fs.rmSync(dir, { recursive: true, force: true }); return; } catch (e) { if (i > 100) throw e; await sleep(200); } }
}
/** Profiles of test runs that were killed. Their Chrome is gone already: it ends as soon as the process that started it does. */
async function sweep() {
  for (const name of fs.readdirSync(BASE)) {
    const pid = Number(/^chrome-test-(\d+)-/.exec(name)?.[1]);
    if (!pid || pid === process.pid) continue;
    try { process.kill(pid, 0); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ESRCH') await remove(path.join(BASE, name)).catch(() => {}); }
  }
}
let built = false;
export function build() { if (!built) execFileSync(process.execPath, [path.join(ROOT, 'packages/extension/build.mjs')], { stdio: 'pipe' }); built = true; }

/** "extension": as in the user's own Chrome */
export type RigMode = 'managed' | 'extension';
export class Rig {
  pages!: Pages;
  bridge!: BrowserBridge;
  chrome!: ManagedChrome;
  dir = path.join(BASE, `chrome-test-${process.pid}-${Math.random().toString(36).slice(2, 7)}`);
  readonly events: [string, unknown][] = [];
  readonly mode: RigMode;
  private unlock = () => {};
  private readonly headless: boolean;
  private readonly size: { width: number; height: number };
  /** the extension has to find the client by itself on the usual ports, which only one test on the computer can have at a time */
  private readonly search: boolean;
  private readonly args: string[];
  private port = 0;

  constructor(mode: RigMode = 'managed', o: { headless?: boolean; size?: { width: number; height: number }; search?: boolean; args?: string[] } = {}) { this.mode = mode; this.args = o.args ?? []; this.headless = o.headless ?? true; this.size = o.size ?? { width: 1440, height: 900 }; this.search = o.search ?? false; }

  async start() {
    this.pages = await startPages();
    if (this.search) await this.startBridge(); // waiting for the port must not keep the other tests from their turn
    this.unlock = await lock();
    try {
      await sweep();
      build(); // one at a time as well: several builds would write the same files
      if (!this.search) await this.startBridge();
      await this.startChrome();
      return this;
    } catch (e) { await this.close(); throw e; }
  }
  async startBridge() {
    for (;;) {
      this.bridge = createBrowserBridge({ log: process.env.SP_LOG ? console.log : undefined, port: this.search ? BASE_PORT : this.port });
      await this.bridge.start();
      if (!this.search) { this.port = this.bridge.port!; break; } // the same port again when the test restarts the client
      if (this.bridge.port === BASE_PORT) break;
      // Another client on this computer has the first port, and our extension would connect to that one.
      console.log(`port ${BASE_PORT} is taken by another client, waiting for it`);
      await this.bridge.close();
      await sleep(3000);
    }
    this.bridge.allowHosts([this.pages.host, this.pages.otherHost]);
    for (const k of ['status', 'navigated', 'hotkey', 'userInput', 'recorded', 'dialog'] as const) this.bridge.on(k, (e: unknown) => { this.events.push([k, e]); });
  }
  async startChrome() {
    this.chrome = await launchManagedChrome({ userDataDir: this.dir, extensionDir: EXTENSION_DIR, headless: this.headless, windowSize: this.size, args: this.args, bridge: this.mode === 'managed' ? this.bridge.managed : this.search ? undefined : { port: this.bridge.port! } });
    await this.bridge.waitConnected({ mode: this.mode, timeout: 20_000 });
  }
  async open(page: string) {
    const url = this.pages.url + page;
    const r = this.bridge.status().tab ? await this.bridge.navigate(url) : await this.bridge.openTab(url).then(() => ({ ok: true, message: '' }), (e: Error) => ({ ok: false, message: e.message }));
    if (!r.ok) throw new Error(`${page}: ${r.message}`);
  }
  async pageTarget(): Promise<string> {
    const url = this.bridge.status().tab?.url;
    const { targetInfos } = await this.chrome.cdp.send<{ targetInfos: { targetId: string; type: string; url: string }[] }>('Target.getTargets');
    const t = targetInfos.filter((x) => x.type === 'page');
    return (t.find((x) => x.url === url) ?? t.find((x) => x.url.startsWith('http')) ?? t[0]!).targetId;
  }
  /** runs in the page itself, past the extension */
  async eval<T>(expr: string): Promise<T> { return this.chrome.cdp.evaluate<T>(await this.pageTarget(), expr); }
  /** DevTools session of our own on the demo page: input sent here is what a person at the mouse would do */
  async person<T>(run: (send: (m: string, p?: object) => Promise<never>) => Promise<T>): Promise<T> {
    const { sessionId } = await this.chrome.cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId: await this.pageTarget(), flatten: true });
    try { return await run((m, p = {}) => this.chrome.cdp.send(m, p, { sessionId })); } finally { await this.chrome.cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {}); }
  }
  async personClick(x: number, y: number) {
    await this.person(async (send) => {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    });
  }
  /** clicks the middle of what the selector finds, with a real mouse event */
  async personClickOn(css: string, n = 0) {
    const [x, y] = await this.eval<[number, number]>(`(() => { const e = document.querySelectorAll(${JSON.stringify(css)})[${n}]; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await this.personClick(x, y);
  }
  async personKey(key: string, code: string, keyCode: number, modifiers = 0, text?: string) {
    await this.person(async (send) => {
      await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers, ...(text ? { text } : {}) });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers });
    });
  }
  async personType(text: string) { for (const c of text) await this.personKey(c, '', 0, 0, c); }
  async png(): Promise<Buffer> { return this.person(async (send) => Buffer.from((await send('Page.captureScreenshot', { format: 'png' }) as { data: string }).data, 'base64')); }
  async shot(name: string): Promise<Picture> {
    const b = await this.png();
    fs.mkdirSync(SHOTS, { recursive: true });
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), b);
    return decodePng(b);
  }
  async picture(): Promise<Picture> { return decodePng(await this.png()); }
  /** ends the extension's service worker the way Chrome does when it is idle */
  async killWorker() {
    const { targetInfos } = await this.chrome.cdp.send<{ targetInfos: { targetId: string; type: string; url: string }[] }>('Target.getTargets', { filter: [{}] });
    const sw = targetInfos.find((t) => t.type === 'service_worker' && t.url.includes(this.chrome.extensionId));
    if (!sw) throw new Error('no service worker');
    await this.chrome.cdp.send('Target.closeTarget', { targetId: sw.targetId });
  }
  /** the same, until the extension is back; returns how long it was away. Listens instead of looking: the gap can be very short. */
  async restartWorker(ms = 5000): Promise<number> {
    let lost = 0, back = 0;
    const off = this.bridge.on('status', (s) => { if (!s.connected) lost ||= Date.now(); else if (lost) back ||= Date.now(); });
    try {
      await this.killWorker();
      await until(() => lost > 0, 3000, 'the loss of the connection');
      await until(() => back > 0, ms, 'the way back');
      return back - lost;
    } finally { off(); }
  }
  async close() {
    try {
      await this.bridge?.close().catch(() => {});
      await this.chrome?.close().catch(() => {});
      await this.pages?.close().catch(() => {});
      // What cannot be removed yet (a virus scanner, a slow helper process) is left to the next run's sweep: no reason to fail a test.
      await remove(this.dir).catch((e: Error) => console.warn(`profile left behind: ${e.message}`));
    } finally { this.unlock(); }
  }
}
export async function until(test: () => boolean | Promise<boolean>, ms = 3000, what = 'condition'): Promise<number> {
  const t = Date.now();
  while (!(await test())) { if (Date.now() - t > ms) throw new Error(`timed out waiting for ${what}`); await sleep(25); }
  return Date.now() - t;
}

export interface Picture { width: number; height: number; at(x: number, y: number): [number, number, number]; /** share of pixels in the box that fulfil the test */ share(x: number, y: number, w: number, h: number, test: (r: number, g: number, b: number) => boolean): number }
/** 8-bit RGB or RGBA without interlacing, which is what Chrome writes. */
export function decodePng(b: Buffer): Picture {
  const width = b.readUInt32BE(16), height = b.readUInt32BE(20), n = b[25] === 6 ? 4 : 3;
  const parts: Buffer[] = [];
  for (let i = 8; i < b.length;) { const len = b.readUInt32BE(i); if (b.toString('latin1', i + 4, i + 8) === 'IDAT') parts.push(b.subarray(i + 8, i + 8 + len)); i += 12 + len; }
  const raw = zlib.inflateSync(Buffer.concat(parts)), row = width * n, px = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (row + 1)]!;
    for (let x = 0; x < row; x++) {
      const v = raw[y * (row + 1) + 1 + x]!, a = x >= n ? px[y * row + x - n]! : 0, up = y ? px[(y - 1) * row + x]! : 0, c = x >= n && y ? px[(y - 1) * row + x - n]! : 0;
      const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
      px[y * row + x] = v + (f === 1 ? a : f === 2 ? up : f === 3 ? (a + up) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? up : c) : 0);
    }
  }
  const at = (x: number, y: number): [number, number, number] => { const o = Math.round(y) * row + Math.round(x) * n; return [px[o]!, px[o + 1]!, px[o + 2]!]; };
  return { width, height, at, share(x, y, w, h, test) { let hit = 0, all = 0; for (let j = Math.max(0, Math.round(y)); j < Math.min(height, y + h); j++) for (let i = Math.max(0, Math.round(x)); i < Math.min(width, x + w); i++) { all++; if (test(...at(i, j))) hit++; } return all ? hit / all : 0; } };
}
