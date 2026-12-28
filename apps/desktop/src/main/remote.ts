// Phone as remote control and teleprompter: a small page served on the local network. Off by default. The address contains a random
// key that is new every time the program starts; without it every request gets 404.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { networkInterfaces } from 'node:os';
import type { PlayerState } from '@smartpresales/core/engine/types';
import page from './remote.html?raw';

export interface RemoteInfo { running: boolean; urls: string[]; clients: number; error: string }
export interface RemoteActions { state: () => PlayerState; do: (op: string, arg: string) => Promise<void> }
const OPS = new Set(['toggle', 'next', 'prev', 'stop', 'ask', 'point', 'goto']);

/** Addresses a phone can reach, real adapters first. */
function addresses(): string[] {
  const out: { ip: string; rank: number }[] = [];
  for (const [name, list] of Object.entries(networkInterfaces())) for (const a of list ?? []) {
    if (a.internal || a.family !== 'IPv4' || a.address.startsWith('169.254.')) continue;
    out.push({ ip: a.address, rank: (/vethernet|vmware|virtualbox|docker|wsl|tailscale|zerotier|vpn|tap|tun/i.test(name) ? 10 : 0) + (/wi-?fi|wlan|无线/i.test(name) ? 0 : 1) + (a.address.startsWith('192.168.') ? 0 : 1) });
  }
  return out.sort((a, b) => a.rank - b.rank).map((x) => x.ip);
}

export class Remote {
  private server: http.Server | null = null; private key = randomBytes(12).toString('base64url'); private clients = new Set<http.ServerResponse>(); private error = ''; private port = 0;
  private act: RemoteActions; private changed: () => void;
  constructor(act: RemoteActions, changed: () => void) { this.act = act; this.changed = changed; }
  info(): RemoteInfo { return { running: !!this.server, urls: this.server ? addresses().map((ip) => `http://${ip}:${this.port}/${this.key}/`) : [], clients: this.clients.size, error: this.error }; }

  async apply(on: boolean) {
    if (on === !!this.server) return;
    if (!on) { for (const c of this.clients) c.end(); this.clients.clear(); this.server?.close(); this.server = null; this.changed(); return; }
    const s = http.createServer((q, r) => void this.handle(q, r).catch(() => { if (!r.headersSent) r.writeHead(500); r.end(); }));
    this.error = '';
    for (const port of [47831, 47832, 47833, 0]) {
      const ok = await new Promise<boolean>((res) => { const bad = (e: Error) => { this.error = e.message; res(false); }; s.once('error', bad); s.listen(port, '0.0.0.0', () => { s.off('error', bad); res(true); }); });
      if (ok) { this.error = ''; this.port = (s.address() as { port: number }).port; this.server = s; break; }
    }
    this.changed();
  }
  private allowed(url: string) { const k = Buffer.from(url.split('/')[1] ?? ''), want = Buffer.from(this.key); return k.length === want.length && timingSafeEqual(k, want); }
  private async handle(q: http.IncomingMessage, r: http.ServerResponse) {
    const url = (q.url ?? '/').split('?')[0]!;
    // a name instead of an address would mean DNS rebinding
    if (!this.allowed(url) || !/^[\d.]+(:\d+)?$/.test(q.headers.host ?? '')) { r.writeHead(404); r.end(); return; }
    const path = url.slice(this.key.length + 1);
    r.setHeader('cache-control', 'no-store'); r.setHeader('referrer-policy', 'no-referrer');
    if (q.method === 'GET' && path === '/') { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'" }); r.end(page); return; }
    if (q.method === 'GET' && path === '/events') {
      if (this.clients.size >= 8) { r.writeHead(503); r.end(); return; }
      r.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', connection: 'keep-alive' });
      r.write(`data: ${JSON.stringify(this.act.state())}\n\n`); this.clients.add(r); this.changed();
      const beat = setInterval(() => r.write(': \n\n'), 15000);
      q.on('close', () => { clearInterval(beat); this.clients.delete(r); this.changed(); });
      return;
    }
    if (q.method === 'POST' && path === '/do' && /^application\/json/.test(q.headers['content-type'] ?? '')) {
      let body = ''; for await (const c of q) { body += c; if (body.length > 4000) { r.writeHead(413); r.end(); return; } }
      const { op, arg } = JSON.parse(body) as { op: string; arg?: string };
      if (!OPS.has(op)) { r.writeHead(400); r.end(); return; }
      try { await this.act.do(op, String(arg ?? '').slice(0, 500)); r.writeHead(204); r.end(); } catch (e) { r.writeHead(409, { 'content-type': 'text/plain; charset=utf-8' }); r.end((e as Error).message); }
      return;
    }
    r.writeHead(404); r.end();
  }
  push(s: PlayerState) { if (!this.clients.size) return; const d = `data: ${JSON.stringify(s)}\n\n`; for (const c of this.clients) c.write(d); }
}
