// Connection to the desktop client: finds its port, keeps the WebSocket open, comes back after interruptions.
//
// Timing: right after a connection was lost (client restarted, service worker stopped) the ports are tried about once a second. When no
// client has been around for five minutes the worker goes to sleep and only looks again on the 30-second alarm, when the user switches
// or loads a tab, or opens the popup. In the demo window it never gives up.
//
// Identity: only the demo window has a `managed` entry in its storage, and the launcher can write it only after this worker has started.
// It may therefore come at any moment of the search. `turn` counts these changes, and whatever began in an earlier turn is given up.
import { APP_NAME, BASE_PORT, PORT_COUNT, PROBE_PATH, PROTOCOL, WS_PATH, type EventMessage, type Hello, type Method, type ToClient, type ToExtension } from '../../../core/src/browser/protocol.ts';
import type { PopupState } from '../shared/messages.ts';
import { Fail, managedConfig, save, sleep, state } from './state.ts';

const EAGER_MS = 5 * 60_000;
/** The client sends a ping every 10 s. */
const SILENCE_MS = 25_000;
/** How long a client that is busy with another Chrome is left alone. Other clients are still looked for. */
const BUSY_MS = 2000;
const PROBE_MS = 1500;
const PROBE_MAX_MS = 4000;

interface Handlers {
  hello(): Promise<Pick<Hello, 'tab'>>;
  welcome(m: Extract<ToExtension, { t: 'welcome' }>): Promise<void>;
  request(m: Method, p: unknown, id: number): Promise<unknown>;
  lost(): void;
}

export class Link {
  status: PopupState['link'] = 'searching';
  managed = false;
  private ws: WebSocket | null = null;
  private looking = false;
  private force = false;
  private heard = 0;
  private turn = 0;
  private limit = PROBE_MS;
  /** ports whose client did not want us, and until when to leave them alone */
  private readonly avoid = new Map<number, number>();
  /** old token or old version: ask again, but not every second */
  private patience = 0;
  private readonly h: Handlers;
  constructor(h: Handlers) { this.h = h; setInterval(() => this.watch(), 5000); }

  private readonly naps = new Set<() => void>();
  private wake() { for (const end of [...this.naps]) end(); }
  private nap(ms: number) {
    return new Promise<void>((resolve) => {
      const end = () => { clearTimeout(timer); this.naps.delete(end); resolve(); };
      const timer = setTimeout(end, ms);
      this.naps.add(end);
    });
  }

  get connected() { return this.status === 'connected'; }
  private watch() {
    if (this.ws && this.heard && Date.now() - this.heard > SILENCE_MS) this.ws.close();
    // In case the change of storage was not reported, which can happen while the worker is still starting.
    else if (this.connected && !this.managed) void managedConfig().then((c) => { if (c?.token && this.connected && !this.managed) this.restart(); });
  }

  /** Something happened that makes it worth looking for the client now. */
  async kick(force = false) {
    if (force) { this.force = true; this.patience = 0; this.avoid.clear(); this.wake(); state.off = false; save(); }
    if (state.off || this.looking || this.ws) return;
    this.looking = true;
    if (this.status !== 'busy') this.status = 'searching';
    try {
      const began = Date.now();
      for (;;) {
        if (state.off) return;
        if (this.patience) await this.nap(this.patience);
        const turn = this.turn;
        const cfg = await managedConfig();
        this.managed = !!cfg?.token;
        if (!cfg && await launching(Date.now() - began)) { await sleep(100); continue; }
        const found = await this.probe(cfg ? [cfg.port] : Array.from({ length: PORT_COUNT }, (_, i) => BASE_PORT + i));
        if (turn !== this.turn) continue;
        if (found && await this.open(found, turn, cfg?.token)) return;
        if (turn !== this.turn) continue;
        if (!found && !this.avoid.size) this.status = 'searching';
        if (!cfg && Date.now() - Math.max(state.lastConnected, force ? began : 0) > EAGER_MS && Date.now() - began > 4000) return;
        await sleep(400);
        // Any extension call restarts Chrome's 30-second countdown for this worker.
        await chrome.runtime.getPlatformInfo();
      }
    } finally { this.looking = false; }
  }

  /** Plain requests first: Chrome delays WebSocket attempts by up to 5 s once a number of them have failed. */
  private async probe(ports: number[]): Promise<number | null> {
    const now = Date.now();
    for (const [p, until] of this.avoid) if (now >= until) this.avoid.delete(p);
    // With several clients on one computer, the one we belonged to goes first.
    const own = ports.length > 1 && ports.includes(state.lastPort) && !this.avoid.has(state.lastPort) ? state.lastPort : 0;
    let slow = false;
    const ask = async (port: number) => {
      const wait = Math.max(own && port !== own ? 300 : 0, (this.avoid.get(port) ?? 0) - now);
      if (wait) await this.nap(wait);
      try {
        const r = await fetch(`http://127.0.0.1:${port}${PROBE_PATH}`, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(this.limit) });
        const j = await r.json() as { app?: string };
        if (j.app !== APP_NAME) throw new Error('someone else');
        return port;
      } catch (e) { slow ||= (e as Error).name === 'TimeoutError'; throw e; }
    };
    // Windows takes two seconds to report a closed local port, so the ports are asked together and the first answer counts.
    const found = await Promise.any(ports.map(ask)).catch(() => null);
    // On an overloaded computer an answer can take longer than the limit, and the same limit would fail again and again.
    this.limit = !found && slow ? Math.min(this.limit * 2, PROBE_MAX_MS) : PROBE_MS;
    return found;
  }

  private async open(port: number, turn: number, token?: string): Promise<boolean> {
    const { tab } = await this.h.hello();
    if (turn !== this.turn) return false;
    return new Promise<boolean>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}${WS_PATH}`);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      this.heard = Date.now();
      let welcome = false;
      const timer = setTimeout(() => ws.close(), 10_000);
      ws.onopen = () => {
        const hello: Hello = {
          t: 'hello', protocol: PROTOCOL, version: chrome.runtime.getManifest().version, chrome: /Chrome\/([\d.]+)/.exec(navigator.userAgent)?.[1] ?? '',
          instance: state.instance, token, force: this.force || undefined, tab,
        };
        ws.send(JSON.stringify(hello));
      };
      ws.onmessage = (e) => {
        this.heard = Date.now();
        let m: ToExtension;
        try { m = JSON.parse(e.data as string) as ToExtension; } catch { return; }
        if (m.t === 'ping') { ws.send('{"t":"pong"}'); return; }
        if (m.t === 'welcome') {
          clearTimeout(timer);
          welcome = true;
          this.force = false;
          this.patience = 0;
          this.avoid.clear();
          this.status = 'connected';
          state.lastPort = port;
          state.lastConnected = Date.now();
          save();
          void this.h.welcome(m);
          resolve(true);
        } else if (m.t === 'bye' && turn === this.turn) {
          const busy = m.reason === 'busy' || m.reason === 'replaced';
          this.status = busy ? 'busy' : m.reason === 'protocol' ? 'protocol' : 'searching';
          if (busy) this.avoid.set(port, Date.now() + BUSY_MS);
          this.patience = m.reason === 'protocol' ? 30_000 : m.reason === 'token' ? 4000 : 0;
        } else if (m.t === 'req') void this.answer(ws, m.id, m.m, m.p);
      };
      ws.onclose = () => {
        clearTimeout(timer);
        if (this.ws === ws) this.ws = null;
        const was = this.status;
        if (was === 'connected') this.status = 'searching';
        if (welcome) {
          state.lastConnected = Date.now();
          save();
          this.h.lost();
          // `looking` may still be true for a moment when the connection breaks right after it was made.
          setTimeout(() => { if (state.off) this.status = 'off'; else void this.kick(); }, 50);
        }
        resolve(false);
      };
    });
  }

  private async answer(ws: WebSocket, id: number, m: Method, p: unknown) {
    let out: ToClient;
    try {
      const r = await this.h.request(m, p, id);
      if (r === BINARY_SENT) return;
      out = { t: 'res', id, ok: true, r: r ?? null };
    } catch (e) { out = { t: 'res', id, ok: false, e: { code: e instanceof Fail ? e.code : 'error', message: (e as Error).message || String(e) } }; }
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(out));
  }

  emit(m: EventMessage) { if (this.connected && this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }
  binary(b: Uint8Array<ArrayBuffer>) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(b); }
  /** bytes waiting to be sent: the measure for dropping video frames */
  get backlog() { return this.ws?.bufferedAmount ?? 0; }

  disconnect() {
    state.off = true;
    save();
    this.status = 'off';
    this.ws?.close();
  }
  /** connect anew, because the launcher has just told us that this is the demo window and which client it belongs to */
  restart() {
    this.turn++;
    this.patience = 0;
    this.avoid.clear();
    this.wake();
    if (this.ws) this.ws.close(); else void this.kick();
  }
}
/**
 * The first page of a new demo window is ready.html, and the launcher is about to say which client it belongs to. Until then this worker
 * must not go to a client as if it were in the user's own Chrome: with two clients on the computer it could even be the wrong one.
 */
async function launching(waited: number): Promise<boolean> {
  if (waited > 30_000) return false;
  const tabs = await chrome.tabs.query({});
  const home = chrome.runtime.getURL('ready.html');
  if (tabs.some((t) => t.url === home || t.pendingUrl === home)) return true;
  // the moment before that page; short, because people may also have about:blank as their start page
  return waited < 5000 && tabs.length > 0 && tabs.every((t) => (t.pendingUrl || t.url) === 'about:blank');
}
/** returned by a handler that has answered with a binary frame itself */
export const BINARY_SENT = Symbol('binary');
