// The bridge against a stand-in for the extension: who may connect, which connection wins, what happens to calls when it breaks.
import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { BrowserError, type BrowserBridge, type BridgeOptions, createBrowserBridge } from '../../src/browser/bridge.ts';
import { BIN_FRAME, BIN_RESULT, EXTENSION_ID, type Hello, packBinary, PROTOCOL } from '../../src/browser/protocol.ts';
import type { BrowserStatus, Frame } from '../../src/browser/types.ts';

const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
const open: { close(): unknown }[] = [];
afterEach(async () => { for (const x of open.splice(0).reverse()) await x.close(); });

async function bridge(o: BridgeOptions = {}): Promise<BrowserBridge> {
  const b = createBrowserBridge({ port: 0, graceMs: 200, ...o });
  await b.start();
  open.push(b);
  return b;
}
type Req = { id: number; m: string; p: Record<string, unknown> };
class Fake {
  readonly got: { t: string; [k: string]: unknown }[] = [];
  /** answers to requests; undefined keeps the caller waiting */
  answer: (r: Req) => unknown = () => null;
  closed: string | null = null;
  readonly ws: WebSocket;
  constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw)) as { t: string } & Req;
      this.got.push(m);
      if (m.t === 'ping') this.send({ t: 'pong' });
      if (m.t !== 'req') return;
      const r = this.answer(m);
      if (r instanceof Uint8Array) ws.send(r); else if (r !== undefined) this.send({ t: 'res', id: m.id, ok: true, r });
    });
    ws.on('close', (_c, reason) => { this.closed = String(reason) || 'closed'; });
  }
  send(m: object) { this.ws.send(JSON.stringify(m)); }
  async welcome() { for (let i = 0; i < 80 && !this.closed; i++) { const w = this.got.find((m) => m.t === 'welcome'); if (w) return w; await sleep(20); } return null; }
  close() { this.ws.terminate(); }
}
async function connect(b: BrowserBridge, hello: Partial<Hello> = {}, headers: Record<string, string> = {}): Promise<Fake> {
  const ws = new WebSocket(`ws://127.0.0.1:${b.port}/smartpresales/ws`, { headers: { origin: `chrome-extension://${EXTENSION_ID}`, ...headers } });
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  const f = new Fake(ws);
  open.push(f);
  f.send({ t: 'hello', protocol: PROTOCOL, version: '0.1.0', chrome: '148.0.0.0', instance: 'a', ...hello });
  return f;
}

describe('who may connect', () => {
  it('takes the extension and nobody else', async () => {
    const b = await bridge();
    await expect(connect(b, {}, { origin: 'https://evil.example' })).rejects.toThrow('403');
    await expect(connect(b, {}, { origin: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' })).rejects.toThrow('403');
    await expect(connect(b, {}, { origin: '' })).rejects.toThrow('403');
    await expect(connect(b, {}, { host: 'evil.example' })).rejects.toThrow('403');
    expect(b.status()).toEqual({ connected: false, mode: null });
    expect(await (await connect(b)).welcome()).toMatchObject({ mode: 'extension', protocol: PROTOCOL });
    expect(b.status()).toMatchObject({ connected: true, mode: 'extension', extensionVersion: '0.1.0', chromeVersion: '148.0.0.0' });
  });
  it('listens on the loopback address only and answers the probe without details', async () => {
    const b = await bridge();
    const get = (path: string, host = `127.0.0.1:${b.port}`) => new Promise<{ status: number; body: string; cors: unknown }>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: b.port!, path, headers: { host } }, (r) => { let s = ''; r.on('data', (d) => { s += d; }); r.on('end', () => resolve({ status: r.statusCode!, body: s, cors: r.headers['access-control-allow-origin'] })); }).on('error', reject);
    });
    expect(await get('/smartpresales')).toEqual({ status: 200, body: `{"app":"SmartPresales","protocol":${PROTOCOL}}`, cors: undefined });
    expect(await get('/smartpresales', 'evil.example')).toMatchObject({ status: 404 });
    expect(await get('/')).toMatchObject({ status: 404 });
  });
  it('uses the next port when the first is taken', async () => {
    const a = await bridge({ port: 47931 });
    const b = await bridge({ port: 47931 });
    expect([a.port, b.port]).toEqual([47931, 47932]);
  });
  it('turns away another protocol and reports the extension as outdated', async () => {
    const b = await bridge();
    const f = await connect(b, { protocol: PROTOCOL - 1 });
    expect(await f.welcome()).toBeNull();
    expect(f.closed).toBe('protocol');
    expect(b.status()).toEqual({ connected: false, mode: null, outdated: true });
  });
  it('marks an old extension but works with it', async () => {
    const b = await bridge({ minExtensionVersion: '0.2.0' });
    await (await connect(b)).welcome();
    expect(b.status()).toMatchObject({ connected: true, outdated: true });
  });
});

describe('one connection at a time', () => {
  it('the same Chrome replaces its old connection', async () => {
    const b = await bridge();
    const one = await connect(b);
    await one.welcome();
    const two = await connect(b);
    expect(await two.welcome()).toBeTruthy();
    await sleep(30);
    expect(one.closed).toBeTruthy();
  });
  it('a second Chrome is turned away while the first answers, unless the user insists', async () => {
    const b = await bridge();
    const one = await connect(b, { instance: 'a' });
    await one.welcome();
    const two = await connect(b, { instance: 'b' });
    expect(await two.welcome()).toBeNull();
    expect(two.closed).toBe('busy');
    const three = await connect(b, { instance: 'b', force: true });
    expect(await three.welcome()).toBeTruthy();
    await sleep(30);
    expect(one.closed).toBe('replaced');
  });
  it('a first Chrome that no longer answers gives way', async () => {
    const b = await bridge();
    const one = await connect(b, { instance: 'a' });
    await one.welcome();
    one.ws.pause();
    expect(await (await connect(b, { instance: 'b' })).welcome()).toBeTruthy();
  });
  it('the demo window goes first and keeps its place for a moment', async () => {
    const b = await bridge();
    const own = await connect(b, { instance: 'a' });
    await own.welcome();
    const demo = await connect(b, { instance: 'd', token: b.managed.token });
    expect(await demo.welcome()).toMatchObject({ mode: 'managed' });
    await sleep(30);
    expect(own.closed).toBe('replaced');
    expect((await connect(b, { instance: 'a', force: true }).then(async (f) => { await f.welcome(); return f; })).closed).toBe('busy');
    demo.close();
    await sleep(50);
    const early = await connect(b, { instance: 'a' });
    await early.welcome();
    expect(early.closed).toBe('busy');
    b.managedEnded();
    expect(await (await connect(b, { instance: 'a' })).welcome()).toMatchObject({ mode: 'extension' });
  });
  it('refuses the token of an earlier run', async () => {
    const f = await connect(await bridge(), { token: 'old' });
    await f.welcome();
    expect(f.closed).toBe('token');
  });
});

describe('calls', () => {
  it('fail at once when the connection breaks', async () => {
    const b = await bridge({ graceMs: 0 });
    const f = await connect(b);
    await f.welcome();
    f.answer = () => undefined;
    b.allowHosts(['a.com']);
    const act = b.act({ do: 'press', keys: 'a' });
    const find = b.find('#x').catch((e: BrowserError) => e.code);
    const check = b.check({ text: 'x' });
    await sleep(50);
    const t = Date.now();
    f.close();
    expect(await act).toMatchObject({ ok: false, code: 'disconnected' });
    expect(await find).toBe('disconnected');
    expect(await check).toMatchObject({ ok: false });
    expect(Date.now() - t).toBeLessThan(1500);
    expect(await b.act({ do: 'press', keys: 'a' })).toMatchObject({ ok: false, code: 'disconnected' });
    await b.subtitle('继续'); // decoration never throws
  });
  it('wait for a connection that comes right back', async () => {
    const b = await bridge({ graceMs: 2000 });
    const first = await connect(b);
    await first.welcome();
    first.close();
    for (let i = 0; i < 50 && b.status().connected; i++) await sleep(10);
    const p = b.tabs();
    await sleep(200);
    const f = await connect(b);
    f.answer = (r) => (r.m === 'tabs' ? [{ id: 1, url: 'http://a.com/', title: 'A', active: true }] : null);
    expect(await p).toHaveLength(1);
  });
  it('keeps what belongs on the page and sends it again', async () => {
    const b = await bridge();
    b.allowHosts(['https://A.com/x', '*.b.com', 'a.com', '不行 的']);
    await b.subtitle('  你好 ', { size: 'large', position: 'top' });
    b.setPresenterKeys(true);
    expect(await (await connect(b)).welcome()).toMatchObject({ state: { hosts: ['a.com', '*.b.com'], subtitle: { text: '你好', style: { size: 'large', position: 'top' } }, presenterKeys: true, highlight: null } });
  });
  it('refuses other hosts without asking the extension', async () => {
    const b = await bridge();
    const f = await connect(b);
    await f.welcome();
    b.allowHosts(['a.com']);
    expect(await b.navigate('https://b.com/')).toMatchObject({ ok: false, code: 'blocked_host' });
    expect(await b.act({ do: 'goto', url: 'javascript:alert(1)' })).toMatchObject({ ok: false, code: 'blocked_host' });
    expect(await b.act({ do: 'fetch', url: 'https://b.com/api', save: {} })).toMatchObject({ ok: false, code: 'blocked_host' });
    await expect(b.openTab('ftp://a.com/')).rejects.toMatchObject({ code: 'blocked_host' });
    await sleep(100);
    expect(f.got.filter((m) => m.t === 'req').map((m) => m.m)).toEqual(['hosts']);
  });
  it('pass results, errors, events and pictures through', async () => {
    const b = await bridge();
    const f = await connect(b);
    await f.welcome();
    b.allowHosts(['a.com']);
    const seen: BrowserStatus[] = [];
    b.on('status', (s) => { seen.push(s); });
    f.send({ t: 'evt', e: 'tab', d: { id: 3, url: 'http://a.com/x', title: 'T', active: true } });
    await sleep(30);
    expect(b.status().tab).toMatchObject({ id: 3 });
    expect(seen).toHaveLength(1);
    const keys: string[] = [];
    const off = b.on('hotkey', (e) => { keys.push(e.name); });
    f.send({ t: 'evt', e: 'hotkey', d: { name: 'pause' } });
    await sleep(30);
    off();
    f.send({ t: 'evt', e: 'hotkey', d: { name: 'stop' } });
    await sleep(30);
    expect(keys).toEqual(['pause']);
    const jpeg = new Uint8Array([1, 2, 3]);
    f.answer = (r) => (r.m === 'screenshot' ? packBinary({ kind: BIN_RESULT, id: r.id, width: 4, height: 2, time: 0 }, jpeg) : null);
    expect([...await b.screenshot()]).toEqual([1, 2, 3]);
    f.answer = (r) => { f.send({ t: 'res', id: r.id, ok: false, e: { code: 'no_tab', message: '没有标签页' } }); return undefined; };
    await expect(b.snapshot()).rejects.toMatchObject({ code: 'no_tab', message: '没有标签页' });
  });
  it('video starts at zero, runs forward, and survives a reconnect', async () => {
    const b = await bridge({ graceMs: 1000 });
    const f = await connect(b);
    await f.welcome();
    const frames: Frame[] = [];
    const pic = (time: number) => packBinary({ kind: BIN_FRAME, id: 0, width: 1280, height: 720, time }, new Uint8Array([9]));
    f.answer = (r) => { if (r.m === 'startCapture') f.ws.send(pic(Date.now())); return null; };
    await b.startCapture((x) => { frames.push(x); }, { width: 1280, height: 720 });
    await expect(b.startCapture(() => {})).rejects.toThrow('已经在录制');
    f.ws.send(pic(Date.now() + 40));
    f.ws.send(pic(Date.now() - 5000));
    await sleep(40);
    f.close();
    const g = await connect(b);
    expect(await g.welcome()).toMatchObject({ state: { capture: { width: 1280, height: 720 } } });
    g.ws.send(pic(Date.now() + 100));
    await sleep(40);
    expect(frames[0]).toMatchObject({ t: 0, width: 1280, height: 720 });
    expect(frames).toHaveLength(4);
    for (let i = 1; i < 4; i++) expect(frames[i]!.t).toBeGreaterThanOrEqual(frames[i - 1]!.t);
    await b.stopCapture();
  });
  it('close says goodbye and frees the port', async () => {
    const b = await bridge();
    const f = await connect(b);
    await f.welcome();
    const port = b.port!;
    await b.close();
    await sleep(30);
    expect(f.got.map((m) => m.m ?? m.t)).toEqual(expect.arrayContaining(['release', 'bye']));
    await new Promise<void>((resolve, reject) => { const s = http.createServer(); s.once('error', reject); s.listen(port, '127.0.0.1', () => s.close(() => resolve())); });
  });
});
