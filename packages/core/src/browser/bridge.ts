// Local WebSocket server that the Chrome extension connects to; implements BrowserDriver on top of it.
//
// Who may connect: only 127.0.0.1, only with the Origin of our extension (browsers set Origin themselves, web pages cannot fake it),
// and only with a loopback Host header (stops DNS rebinding). One Chrome is served at a time:
//   1. the demo window started by this client (it holds a token from the launcher) goes before the user's own Chrome;
//   2. the same Chrome connecting again replaces its old connection (its service worker was restarted);
//   3. a second Chrome is turned away while the first one answers, unless the user pressed "connect" in its popup.
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { type RawData, WebSocket, WebSocketServer } from 'ws';
import type { Action, Condition, Target } from '../pack/schema.ts';
import {
  APP_NAME, BASE_PORT, BIN_FRAME, BIN_RESULT, blockedMessage, type ByeReason, type CaptureOptions, type DesiredState, emptyState, EXTENSION_ID,
  hostAllowed, type Hello, type Method, type Methods, type Mode, normalizeHost, PING_MS, PORT_COUNT, PROBE_PATH, PROTOCOL, type ToClient, type ToExtension,
  unpackBinary, versionLess, WS_PATH,
} from './protocol.ts';
import type {
  ActResult, BrowserDriver, BrowserEvents, BrowserStatus, CheckResult, Found, Frame, OverlayCard, PageSnapshot, SubtitleStyle, TabInfo,
} from './types.ts';

export interface BridgeOptions {
  /** first port to try; 0 takes any free port (only the demo window can find the client then) */
  port?: number;
  extensionIds?: string[];
  minExtensionVersion?: string;
  /** a call made while the connection is briefly down waits this long for it to come back */
  graceMs?: number;
  log?: (line: string) => void;
}

/** Thrown by calls that have no result object to carry a code. */
export class BrowserError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.name = 'BrowserError'; this.code = code; }
}

export interface BrowserBridge extends BrowserDriver {
  start(): Promise<{ port: number }>;
  readonly port: number | null;
  /** handed to launchManagedChrome: lets the extension in the demo window find this client and prove where it came from */
  readonly managed: { port: number; token: string };
  /** resolves once a Chrome is connected (of the given kind) */
  waitConnected(opts?: { mode?: Mode; timeout?: number }): Promise<BrowserStatus>;
  /** the demo window was closed for good: the user's own Chrome may connect at once */
  managedEnded(): void;
  /** restarts the connected extension so that it loads new files from its folder */
  reloadExtension(): Promise<void>;
}

const OFFLINE = '浏览器没有连接';
const LOST = '浏览器连接断开了';
/** after the demo window drops out, the user's own Chrome is kept away for this long: the window is most likely coming back */
const MANAGED_HOLD_MS = 8000;

interface Pending { resolve: (v: unknown) => void; reject: (e: BrowserError) => void; timer: NodeJS.Timeout }

class Conn {
  readonly pending = new Map<number, Pending>();
  lastSeen = Date.now();
  readonly ws: WebSocket;
  readonly hello: Hello;
  readonly mode: Mode;
  constructor(ws: WebSocket, hello: Hello, mode: Mode) { this.ws = ws; this.hello = hello; this.mode = mode; }
  send(m: ToExtension) { if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }
  bye(reason: ByeReason) { this.send({ t: 'bye', reason }); this.ws.close(1000, reason); }
  failAll(code: string, message: string) {
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new BrowserError(code, message)); }
    this.pending.clear();
  }
  /** true when the other side still answers */
  async alive(ms: number): Promise<boolean> {
    if (this.ws.readyState !== WebSocket.OPEN) return false;
    const asked = Date.now();
    this.send({ t: 'ping' });
    while (Date.now() - asked < ms) {
      if (this.lastSeen >= asked && this.ws.readyState === WebSocket.OPEN) return true;
      await sleep(25);
    }
    return false;
  }
}

const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

class Bridge implements BrowserBridge {
  port: number | null = null;
  private readonly token = randomUUID();
  private readonly origins: Set<string>;
  private readonly minVersion: string;
  private readonly graceMs: number;
  private readonly firstPort: number;
  private readonly log: (line: string) => void;
  private server: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private conn: Conn | null = null;
  private tab: TabInfo | undefined;
  private outdated = false;
  private lostAt = 0;
  private managedLostAt = 0;
  private closed = false;
  private nextId = 1;
  private beat: NodeJS.Timeout | null = null;
  private readonly want: DesiredState = emptyState();
  private capture: { onFrame: (f: Frame) => void; t0: number; last: number; first: () => void } | null = null;
  private readonly listeners = new Map<keyof BrowserEvents, Set<(e: never) => void>>();

  constructor(o: BridgeOptions) {
    this.origins = new Set((o.extensionIds?.length ? o.extensionIds : [EXTENSION_ID]).map((id) => `chrome-extension://${id}`));
    this.minVersion = o.minExtensionVersion ?? '0.0.0';
    this.graceMs = o.graceMs ?? 4000;
    this.firstPort = o.port ?? BASE_PORT;
    this.log = o.log ?? (() => {});
  }

  // ───────────── server ─────────────
  async start(): Promise<{ port: number }> {
    if (this.port !== null) return { port: this.port };
    this.closed = false;
    const tries = this.firstPort === 0 ? [0] : Array.from({ length: PORT_COUNT }, (_, i) => this.firstPort + i);
    for (const p of tries) {
      const server = http.createServer((req, res) => this.probe(req, res));
      const ok = await new Promise<boolean>((resolve, reject) => {
        server.once('error', (e: NodeJS.ErrnoException) => (e.code === 'EADDRINUSE' || e.code === 'EACCES' ? resolve(false) : reject(e)));
        server.listen({ port: p, host: '127.0.0.1', exclusive: true }, () => resolve(true));
      });
      if (!ok) continue;
      server.removeAllListeners('error');
      server.on('error', (e) => this.log(`browser bridge: ${e.message}`));
      server.on('upgrade', (req, socket, head) => this.upgrade(req, socket, head));
      this.server = server;
      this.wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 64 * 1024 * 1024 });
      this.port = (server.address() as AddressInfo).port;
      this.beat = setInterval(() => this.heartbeat(), PING_MS);
      this.beat.unref();
      return { port: this.port };
    }
    throw new BrowserError('port', `端口 ${tries[0]}–${tries.at(-1)} 都被占用，浏览器控制没有启动。请关闭多开的 SmartPresales 后重试`);
  }

  private local(req: http.IncomingMessage): boolean {
    const from = req.socket.remoteAddress ?? '';
    return (from === '127.0.0.1' || from === '::ffff:127.0.0.1') && /^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(req.headers.host ?? '');
  }
  /** The extension looks for the client with a plain request first: Chrome slows down repeated failing WebSocket attempts, not fetches. */
  private probe(req: http.IncomingMessage, res: http.ServerResponse) {
    if (!this.local(req) || req.method !== 'GET' || req.url !== PROBE_PATH) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', connection: 'close' }).end(JSON.stringify({ app: APP_NAME, protocol: PROTOCOL }));
  }
  private upgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer) {
    socket.on('error', () => socket.destroy());
    const refuse = (why: string) => {
      this.log(`browser bridge: refused a connection (${why})`);
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    };
    if (!this.local(req)) return refuse('not local');
    if (req.url !== WS_PATH) return refuse('path');
    if (!this.origins.has(req.headers.origin ?? '')) return refuse(`origin ${String(req.headers.origin).slice(0, 100)}`);
    this.wss!.handleUpgrade(req, socket, head, (ws) => this.accept(ws));
  }

  private accept(ws: WebSocket) {
    ws.on('error', () => ws.terminate());
    const late = setTimeout(() => ws.terminate(), 10_000);
    ws.once('message', (raw, binary) => {
      clearTimeout(late);
      let hello: Hello | null = null;
      try { hello = binary ? null : JSON.parse(String(raw)) as Hello; } catch { /* handled below */ }
      if (hello?.t !== 'hello') { ws.terminate(); return; }
      void this.admit(ws, hello);
    });
    ws.once('close', () => clearTimeout(late));
  }

  private async admit(ws: WebSocket, hello: Hello) {
    const away = (reason: ByeReason) => { ws.send(JSON.stringify({ t: 'bye', reason } satisfies ToExtension)); ws.close(1000, reason); };
    if (this.closed) return away('closing');
    if (hello.protocol !== PROTOCOL) {
      this.outdated = hello.protocol < PROTOCOL;
      away('protocol');
      this.emitStatus();
      return;
    }
    if (hello.token && hello.token !== this.token) return away('token');
    const mode: Mode = hello.token ? 'managed' : 'extension';
    const cur = this.conn;
    if (!cur) {
      if (mode === 'extension' && this.managedLostAt && Date.now() - this.managedLostAt < MANAGED_HOLD_MS) return away('busy');
    } else if (cur.hello.instance !== hello.instance) {
      if (mode === 'extension' && cur.mode === 'managed') return away('busy');
      if (mode === cur.mode && mode === 'extension' && !hello.force && await cur.alive(1000)) return away('busy');
    }
    if (ws.readyState !== WebSocket.OPEN) return;
    // Another connection may have been taken while we waited for the old one to answer.
    if (this.conn && this.conn !== cur) return away('busy');
    this.adopt(new Conn(ws, hello, mode));
  }

  private adopt(c: Conn) {
    const old = this.conn;
    this.conn = c;
    if (old) {
      old.failAll('disconnected', LOST);
      if (old.hello.instance === c.hello.instance) old.ws.terminate(); else old.bye('replaced');
    }
    this.lostAt = 0;
    this.managedLostAt = 0;
    this.tab = c.hello.tab;
    this.outdated = versionLess(c.hello.version, this.minVersion);
    c.ws.on('message', (raw, binary) => this.receive(c, raw, binary));
    c.ws.on('close', () => this.lost(c));
    c.send({ t: 'welcome', protocol: PROTOCOL, app: APP_NAME, mode: c.mode, minVersion: this.minVersion, state: this.want });
    this.log(`browser bridge: connected (${c.mode}, extension ${c.hello.version}, Chrome ${c.hello.chrome})`);
    this.emitStatus();
  }
  private lost(c: Conn) {
    c.failAll('disconnected', LOST);
    if (this.conn !== c) return;
    this.conn = null;
    this.lostAt = Date.now();
    if (c.mode === 'managed') this.managedLostAt = Date.now();
    this.log('browser bridge: disconnected');
    this.emitStatus();
  }
  /** A half-open connection (the machine slept, Chrome hangs) is only noticed because nothing answers. */
  private heartbeat() {
    const c = this.conn;
    if (!c) return;
    if (Date.now() - c.lastSeen > PING_MS * 2 + 5000) { c.ws.terminate(); return; }
    c.send({ t: 'ping' });
  }

  private receive(c: Conn, raw: RawData, binary: boolean) {
    c.lastSeen = Date.now();
    if (binary) {
      const b = unpackBinary(raw as Buffer);
      if (!b) return;
      if (b.head.kind === BIN_RESULT) this.settle(c, b.head.id, (p) => p.resolve(new Uint8Array(b.data)));
      else if (b.head.kind === BIN_FRAME && this.conn === c) this.frame(b.head, b.data);
      return;
    }
    let m: ToClient;
    try { m = JSON.parse(String(raw)) as ToClient; } catch { return; }
    if (m.t === 'res') {
      const r = m;
      this.settle(c, r.id, (p) => (r.ok ? p.resolve(r.r) : p.reject(new BrowserError(r.e.code, r.e.message))));
    } else if (m.t === 'evt' && this.conn === c) {
      if (m.e === 'tab') { this.tab = m.d ?? undefined; this.emitStatus(); return; }
      this.emit(m.e, m.d as never);
    }
  }
  private settle(c: Conn, id: number, done: (p: Pending) => void) {
    const p = c.pending.get(id);
    if (!p) return;
    c.pending.delete(id);
    clearTimeout(p.timer);
    done(p);
  }

  // ───────────── calls ─────────────
  /** The connection, waiting a moment when it has only just dropped (service worker restart, extension reload). */
  private async connection(): Promise<Conn> {
    const until = this.lostAt + this.graceMs;
    while (!this.conn && !this.closed && this.lostAt && Date.now() < until) await sleep(30);
    if (!this.conn) throw new BrowserError('disconnected', OFFLINE);
    return this.conn;
  }
  private async call<K extends Method>(m: K, p: Methods[K][0], timeout = 10_000): Promise<Methods[K][1]> {
    const c = await this.connection();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { c.pending.delete(id); reject(new BrowserError('timeout', '浏览器没有响应')); }, timeout);
      c.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      c.send({ t: 'req', id, m, p });
    });
  }
  private async result(run: () => Promise<ActResult>): Promise<ActResult> {
    try { return await run(); } catch (e) {
      const err = e as BrowserError;
      return { ok: false, code: err.code ?? 'error', message: err.message };
    }
  }
  /** For things that only decorate the page: kept in `want` and drawn on reconnect, so a short gap must not stop the narration. */
  private async paint<K extends Method>(m: K, p: Methods[K][0]): Promise<void> {
    if (!this.conn) return;
    try { await this.call(m, p, 5000); } catch (e) {
      if ((e as BrowserError).code !== 'disconnected') this.log(`browser bridge: ${m}: ${(e as Error).message}`);
    }
  }

  status(): BrowserStatus {
    const c = this.conn;
    const s: BrowserStatus = { connected: !!c, mode: c?.mode ?? null };
    if (c) { s.extensionVersion = c.hello.version; s.chromeVersion = c.hello.chrome; if (this.tab) s.tab = this.tab; }
    if (this.outdated) s.outdated = true;
    return s;
  }
  allowHosts(hosts: string[]): void {
    this.want.hosts = [...new Set(hosts.map(normalizeHost).filter((h) => h !== null))];
    void this.paint('hosts', { hosts: this.want.hosts });
  }
  private blocked(url: string | undefined): ActResult | null {
    if (url === undefined) return null;
    let abs = url;
    try { abs = new URL(url, this.tab?.url).href; } catch { /* reported as it is */ }
    return hostAllowed(abs, this.want.hosts) ? null : { ok: false, code: 'blocked_host', message: blockedMessage(abs) };
  }

  tabs() { return this.call('tabs', {}); }
  async openTab(url: string) {
    const b = this.blocked(url);
    if (b) throw new BrowserError(b.code!, b.message!);
    return this.setTab(await this.call('openTab', { url }, 55_000));
  }
  async useTab(id: number) { return this.setTab(await this.call('useTab', { id }, 15_000)); }
  private setTab(t: TabInfo) { this.tab = t; this.emitStatus(); return t; }

  async navigate(url: string, opts: { timeout?: number } = {}) {
    const timeout = opts.timeout ?? 30_000;
    return this.blocked(url) ?? this.result(() => this.call('navigate', { url, timeout }, timeout + 5000));
  }
  find(target: Target, opts: { timeout?: number } = {}): Promise<Found | null> {
    const timeout = opts.timeout ?? 5000;
    return this.call('find', { target, timeout }, timeout + 10_000);
  }
  async act(action: Action, opts: { ref?: string; animate?: boolean } = {}): Promise<ActResult> {
    if (action.do === 'goto' || action.do === 'fetch') { const b = this.blocked(action.url); if (b) return b; }
    // The extension keeps the time itself and explains what went wrong; this limit only catches a browser that no longer answers.
    const limit = (action.timeout ?? (action.do === 'goto' ? 30_000 : 8000)) + (action.do === 'wait' ? action.ms ?? 0 : 0) + 25_000;
    return this.result(() => this.call('act', { action, ref: opts.ref, animate: opts.animate ?? true }, limit));
  }
  async check(cond: Condition, opts: { timeout?: number } = {}): Promise<CheckResult> {
    const timeout = opts.timeout ?? 5000;
    try { return await this.call('check', { cond, timeout }, timeout + 10_000); } catch (e) { return { ok: false, detail: (e as Error).message }; }
  }
  snapshot(opts: { maxChars?: number; visibleOnly?: boolean } = {}): Promise<PageSnapshot> { return this.call('snapshot', { maxChars: opts.maxChars ?? 12_000, ...(opts.visibleOnly ? { visibleOnly: true } : {}) }, opts.visibleOnly ? 3000 : 20_000); }
  screenshot(opts: { quality?: number } = {}): Promise<Uint8Array> { return this.call('screenshot', { quality: opts.quality ?? 80 }, 20_000); }

  async subtitle(text: string | null, style?: SubtitleStyle) {
    this.want.subtitle = text?.trim() ? { text: text.trim(), style } : null;
    await this.paint('subtitle', this.want.subtitle);
  }
  async highlight(target: Target | null, opts: { caption?: string; style?: 'ring' | 'spotlight' } = {}) {
    this.want.highlight = target === null ? null : { target, ...opts };
    try { return await this.call('highlight', this.want.highlight, 15_000); } catch { return false; }
  }
  async card(card: OverlayCard | null) { this.want.card = card; await this.paint('card', card); }
  async clearOverlay() {
    Object.assign(this.want, { subtitle: null, highlight: null, card: null });
    await this.paint('clearOverlay', {});
  }

  // ───────────── capture ─────────────
  async startCapture(onFrame: (f: Frame) => void, opts: CaptureOptions = {}) {
    if (this.capture) throw new BrowserError('error', '已经在录制画面');
    let first = () => {};
    const got = new Promise<void>((r) => { first = r; });
    this.capture = { onFrame, t0: Date.now(), last: -1, first };
    this.want.capture = opts;
    try {
      await this.call('startCapture', opts, 15_000);
      const late = await Promise.race([got.then(() => false), sleep(8000).then(() => true)]);
      if (late) throw new BrowserError('timeout', '没有收到画面');
    } catch (e) { await this.stopCapture(); throw e; }
  }
  private frame(h: { time: number; width: number; height: number }, data: Uint8Array) {
    const c = this.capture;
    if (!c) return;
    // Both processes run on the same clock. The first frame counts as the start so that a video never opens with a gap.
    const t = c.last < 0 ? 0 : Math.max(c.last, h.time - c.t0);
    const first = c.last < 0;
    c.last = t;
    try { c.onFrame({ data: new Uint8Array(data), t, width: h.width, height: h.height }); } catch (e) { this.log(`browser bridge: onFrame: ${(e as Error).message}`); }
    if (first) c.first();
  }
  async stopCapture() {
    if (!this.capture) return;
    await this.paint('stopCapture', {});
    this.capture = null;
    this.want.capture = null;
  }

  async startRecording() { this.want.recording = true; await this.call('recording', { on: true }); }
  async stopRecording() { this.want.recording = false; await this.paint('recording', { on: false }); }
  async cancel() { await this.paint('cancel', {}); }
  setPresenterKeys(on: boolean) { this.want.presenterKeys = on; void this.paint('presenterKeys', { on }); }

  // ───────────── the rest ─────────────
  get managed() {
    if (this.port === null) throw new BrowserError('error', '浏览器控制还没有启动');
    return { port: this.port, token: this.token };
  }
  managedEnded() { this.managedLostAt = 0; }
  async reloadExtension() { try { await this.call('reload', {}, 3000); } catch (e) { if ((e as BrowserError).code !== 'disconnected') throw e; } }
  async waitConnected(opts: { mode?: Mode; timeout?: number } = {}): Promise<BrowserStatus> {
    const until = Date.now() + (opts.timeout ?? 15_000);
    for (;;) {
      if (this.conn && (!opts.mode || this.conn.mode === opts.mode)) return this.status();
      if (this.closed) throw new BrowserError('disconnected', '浏览器控制已关闭');
      if (Date.now() > until) throw new BrowserError('timeout', '等不到浏览器连接。请确认 Chrome 已打开，并且装好了 SmartPresales 扩展');
      await sleep(40);
    }
  }

  on<K extends keyof BrowserEvents>(event: K, cb: BrowserEvents[K]): () => void {
    const set = this.listeners.get(event) ?? new Set();
    this.listeners.set(event, set);
    set.add(cb as (e: never) => void);
    return () => { set.delete(cb as (e: never) => void); };
  }
  private emit<K extends keyof BrowserEvents>(event: K, e: Parameters<BrowserEvents[K]>[0]) {
    for (const cb of [...(this.listeners.get(event) ?? [])]) {
      try { (cb as (e: unknown) => void)(e); } catch (err) { this.log(`browser bridge: listener for ${event}: ${(err as Error).message}`); }
    }
  }
  private emitStatus() { this.emit('status', this.status()); }

  async close() {
    if (this.closed) return;
    this.closed = true;
    const c = this.conn;
    if (c) {
      this.capture = null;
      Object.assign(this.want, emptyState());
      await Promise.race([this.call('release', {}, 1000).catch(() => {}), sleep(1000)]);
      c.bye('closing');
    }
    if (this.beat) clearInterval(this.beat);
    await sleep(c ? 50 : 0);
    for (const ws of this.wss?.clients ?? []) ws.terminate();
    this.wss?.close();
    const s = this.server;
    this.server = null;
    this.port = null;
    if (s) { s.closeAllConnections(); await new Promise<void>((r) => { s.close(() => r()); }); }
  }
}

export function createBrowserBridge(opts: BridgeOptions = {}): BrowserBridge { return new Bridge(opts); }
