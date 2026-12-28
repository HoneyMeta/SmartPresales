// The company's team server, when there is one: who may use this copy, which products they see, and where demo records go.
// Without an address the program works for one person and none of this happens.
//
// What it is and what it is not: the program is open source and runs on somebody's own computer, so this keeps honest people in order. What must
// not leave the company is kept on the server, not guarded here.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { replaceFileSync } from '@smartpresales/core/files';
import type { SessionReport } from '@smartpresales/core/engine/session';
import type { TeamUser, TeamView } from '../shared/events.ts';

const MINUTE = 60_000, DAY = 86_400_000;
/** Without an answer from the server for this long, somebody has to connect once: a disabled account must not live on by staying offline. */
export const GRACE = 7 * DAY;
const KEEP = 1000;

interface Saved { /** the server that gave the token: no other one ever sees it */ url: string; token: string; expiresAt: number; user: TeamUser; packs: string[] | null; mustChange: boolean; team: string; verifiedAt: number; /** the latest time this computer has shown */ seenAt?: number }
interface Reply { token: string; expiresAt: number; user: TeamUser & { packs: string[] | null; mustChange: boolean }; team: { name: string } }
interface Entry { id: string; user: string; sent: boolean; /** still going on */ live?: boolean; /** why the server did not take it */ failed?: string }
export interface TeamDeps {
  /** address built into this copy; '' lets everybody choose */
  fixed: string;
  /** A managed installation stays tied to the first server even after logging out. */
  pinned?: boolean;
  url: () => string; setUrl: (url: string) => void;
  /** encrypted storage */
  read: () => string; write: (value: string) => void;
  queueFile: string; report: (id: string) => Promise<SessionReport>;
  /** a demo is on: nobody is thrown out in front of a customer */
  busy: () => boolean;
  /** somebody signed in or out ('' = nobody) */
  person: (id: string) => void;
  /** no team any more: this person's keys stay on the computer */
  left: (id: string) => void;
  changed: () => void;
  device: string; client: string; log: (s: string) => void; now?: () => number;
}

/** The server understood and said no. Everything else that goes wrong counts as "not reached". */
export class TeamRefusal extends Error {
  readonly status: number; readonly code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

const LOCAL = /^(localhost|127(\.\d+){3}|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|\[::1\]|[\w-]+)$/i;
/** What people type becomes an address. Passwords do not travel unencrypted over the internet. */
export function teamUrl(text: string): string {
  const s = text.trim(); if (!s) throw new Error('请填写团队地址');
  const typed = /^https?:\/\//i.test(s), host = s.split(/[/:]/)[0]!; let u: URL;
  try { u = new URL(typed ? s : `${LOCAL.test(host) ? 'http' : 'https'}://${s}`); } catch { throw new Error('团队地址不对，应该像 https://team.example.com'); }
  if (u.protocol === 'http:' && !LOCAL.test(u.hostname)) throw new Error('团队地址要以 https:// 开头，不然密码会明文传输');
  return u.origin + u.pathname.replace(/\/+(index\.html)?$/, '');
}

/** Questions and answers, not where the documents lie on this computer nor what they say. */
const slim = (r: SessionReport) => ({
  ...r, questions: r.questions.map(({ dropped: _, ...q }) => ({ ...q, sources: q.sources.map((s) => ({ title: s.title, path: s.path })) })),
  heals: r.heals.map(({ stepId, action, desc }) => ({ stepId, action, desc })),
});
const saved = (url: string, r: Reply, verifiedAt: number): Saved => {
  const { id, username, name, role, mfaBound, validUntil, packs, mustChange } = r.user;
  if (role !== 'customer' && (!mfaBound || !['admin', 'member'].includes(role))) throw new Error('团队服务器尚未启用动态验证，请联系管理员');
  if (role === 'customer' && (!validUntil || validUntil <= verifiedAt)) throw new Error('试用已到期，请联系负责人');
  return { url, token: r.token, expiresAt: r.expiresAt, user: { id, username, name, role, mfaBound, validUntil }, packs, mustChange, team: r.team.name, verifiedAt, seenAt: verifiedAt };
};
const rights = (s: Saved) => JSON.stringify([s.user, s.packs, s.mustChange]);

export type MfaPrompt = { qr?: string; secret?: string; label?: string; serverTime?: number };
export class Team {
  private pending: { url: string; challenge: string } | null = null;
  private d: TeamDeps; private s: Saved | null = null; private queue: Entry[] = []; private reason = ''; private online = true;
  private timer: ReturnType<typeof setInterval> | null = null; private checking: Promise<void> | null = null; private sending: Promise<void> | null = null; private again = false;

  constructor(d: TeamDeps) {
    this.d = d;
    try {
      if (this.url) {
        const s = JSON.parse(d.read() || 'null') as Saved | null;
        if (s?.url === this.url && (s.user.role === 'customer' || s.user.mfaBound === true)) {
          this.s = s;
          if (s.user.role === 'customer') this.online = false;
        }
      }
    } catch { /* signed out, then */ }
    try { if (existsSync(d.queueFile)) this.queue = (JSON.parse(readFileSync(d.queueFile, 'utf8')) as Entry[]).map(({ id, user, sent }) => ({ id, user, sent })); /* cut off or not taken last time: tried again */ } catch { d.log('记录上传清单损坏，重新开始'); }
    if (this.s) d.person(this.s.user.role === 'customer' ? '' : this.s.user.id);
  }
  private now() { return (this.d.now ?? Date.now)(); }
  get url() { return this.d.fixed || this.d.url(); }

  // ───────────── state ─────────────
  view(): TeamView {
    const s = this.s, now = this.now(), seen = s ? s.seenAt ?? s.verifiedAt : 0, age = s ? Math.max(now, seen) - s.verifiedAt : 0;
    // a clock turned back must not buy more time; a demo that is on is finished first
    const denied = s?.user.role === 'customer' && (!this.online || Math.max(now, seen) >= Math.min(s.expiresAt, s.user.validUntil ?? 0) || now < seen - DAY || age > 10 * MINUTE);
    const phase = !this.url ? 'none' : !s ? 'out' : denied ? 'offline' : s.mustChange ? 'password' : (age > GRACE || now < seen - DAY) && !this.d.busy() ? 'offline' : 'in';
    return { phase, url: this.url, fixed: !!this.d.fixed || !!(this.d.pinned && this.url), team: s?.team ?? '', user: s?.user ?? null, packs: s?.packs ?? null, reason: this.reason, verifiedAt: s?.verifiedAt ?? 0, online: this.online, waiting: this.waiting().length, failed: this.mine().filter((q) => q.failed).length };
  }
  /** The program may be used. */
  get open() { const p = this.view().phase; return p === 'none' || p === 'in'; }
  /** May this product be seen? */
  allows(pack: string) { return this.open && !this.customer && (!this.s?.packs || this.s.packs.includes(pack)); }
  get limited() { return !!this.s?.packs; }
  get customer() { return this.s?.user.role === 'customer'; }
  /** Only the main process may use this. Never send the token to either renderer. */
  authorization() {
    if (!this.s || !this.open || this.s.url !== this.url) throw new Error('请先联网登录');
    return { base: this.url + '/api/workspace', id: this.s.user.id, role: this.s.user.role, token: this.s.token };
  }

  start() { this.timer = setInterval(() => void this.check(), 5 * MINUTE); this.timer.unref?.(); return this.check(); }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  private put(s: Saved | null, reason = '') {
    const before = this.s?.user.id ?? '', after = s?.user.id ?? ''; this.s = s; this.reason = reason;
    this.d.write(s ? JSON.stringify(s) : ''); if (after !== before) this.d.person(this.customer ? '' : after);
    this.d.changed();
  }

  // ───────────── talking to the server ─────────────
  private async call<T>(method: string, path: string, o: { body?: unknown; token?: string; url?: string; ms?: number } = {}): Promise<T> {
    const headers = { accept: 'application/json', ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), ...(o.body === undefined ? {} : { 'content-type': 'application/json' }) };
    let r: Response, text: string;
    try {
      r = await fetch(`${o.url ?? this.url}/api/${path}`, { method, headers, redirect: 'error', signal: AbortSignal.timeout(o.ms ?? 15_000), ...(o.body === undefined ? {} : { body: JSON.stringify(o.body) }) });
      text = await r.text();
    } catch (e) { this.d.log(`团队服务器：${(e as Error).message}`); throw new Error('连不上团队服务器，请检查网络和团队地址'); }
    let j: { code?: unknown; error?: unknown } | null = null; try { j = JSON.parse(text); } catch { /* a gateway's error page, or a hotel's sign-in page */ }
    if (r.ok && j && typeof j === 'object') {
      // The phone clock, not the desktop clock, drives the 30-second verification code.
      // Show the server clock as a reference without asking anyone to disclose their code.
      if (path === 'login' && 'mfa' in j && j.mfa && typeof j.mfa === 'object') {
        const serverTime = Date.parse(r.headers.get('date') ?? '');
        if (Number.isFinite(serverTime)) Object.assign(j.mfa, {serverTime});
      }
      return j as T;
    }
    if (!r.ok && typeof j?.code === 'string') throw new TeamRefusal(r.status, j.code, String(j.error ?? '团队服务器拒绝了这次操作'));
    throw new Error(`团队服务器没有正常回应（${r.status}），请确认团队地址`);
  }

  async login(o: { url?: string; username: string; password: string }) {
    if (this.s) throw new Error('请先退出当前账号');
    this.pending = null;
    if (!o.username.trim() || !o.password) throw new Error('请填写账号和密码');
    const url = this.view().fixed ? this.url : teamUrl(o.url || this.url);
    const r = await this.call<Reply | { mfa: MfaPrompt & { challenge: string } }>('POST', 'login', { url, body: { username: o.username.trim(), password: o.password, device: this.d.device, client: this.d.client } });
    if ('mfa' in r && r.mfa?.challenge) {
      const { challenge, qr, secret, label, serverTime } = r.mfa;
      this.pending = { url, challenge };
      return { qr, secret, ...(label ? {label} : {}), ...(serverTime ? {serverTime} : {}) };
    }
    if (!('user' in r) || r.user?.role !== 'customer') throw new Error('请先升级团队服务器并启用动态验证');
    this.accept(url, r); return null;
  }
  async mfa(code: string) {
    const p = this.pending;
    if (!p || this.s) throw new Error('请重新输入账号和密码');
    if (!/^\d{6}$/.test(code)) throw new Error('请填写 6 位动态验证码');
    const r = await this.call<Reply>('POST', 'mfa', { url: p.url, body: { challenge: p.challenge, code } });
    if (this.pending !== p) throw new Error('登录已取消');
    this.accept(p.url, r);
  }
  private accept(url: string, r: Reply) {
    if (typeof r.token !== 'string' || !r.user?.id || !r.team) throw new Error('这个地址不是团队服务器，请检查团队地址');
    if (this.s) throw new Error('请先退出当前账号');
    this.pending = null;
    const verified = saved(url, r, this.now());
    if (!this.d.fixed && url !== this.d.url()) this.d.setUrl(url);
    this.online = true; this.put(verified); void this.flush();
  }
  async password(old: string, next: string) {
    const s = this.s; if (!s) throw new Error('请先登录');
    const r = await this.call<{ token: string; expiresAt: number }>('POST', 'password', { token: s.token, body: { old, next } }).catch((e: Error) => { this.refused(e); throw e; });
    if (this.s?.token !== s.token) throw new Error('账号已变更');
    this.put({ ...s, token: r.token, expiresAt: r.expiresAt, mustChange: false, verifiedAt: this.now() }); void this.flush();
  }
  async logout() {
    this.pending = null;
    const s = this.s; if (!s) return; if (this.d.busy()) throw new Error('正在演示，请先结束演示');
    // without a connection the token stays valid on the server until it runs out or an administrator ends it
    await this.call('POST', 'logout', { token: s.token, body: {}, ms: 4000 }).catch(() => {});
    this.put(null);
  }
  /** Back to using the program without a team. */
  async leave() {
    if (this.view().fixed || this.customer) throw new Error('这个版本由公司统一配置，不能退出团队');
    const id = this.s?.user.id; await this.logout(); if (id) this.d.left(id);
    this.d.setUrl(''); this.reason = ''; this.d.changed();
  }

  /** Asks whether the account still stands and what it may see. */
  check(): Promise<void> {
    return (this.checking ??= this.ask().finally(() => { this.checking = null; }));
  }
  private async ask() {
    const s = this.s; if (!s || !this.url) return;
    if (this.now() > (s.seenAt ?? s.verifiedAt)) { s.seenAt = this.now(); this.d.write(JSON.stringify(s)); }
    try {
      const r = await this.call<Omit<Reply, 'token'>>('GET', 'me', { token: s.token }); if (this.s !== s) return;
      this.online = true; const next = saved(s.url, { ...r, token: s.token }, this.now());
      if (rights(next) !== rights(s) && this.d.busy()) return;       // products must not disappear in the middle of a demo; settle() asks again
      this.put(next); if (this.open) void this.flush();
    } catch (e) { if (this.s === s && !this.refused(e as Error)) { this.online = false; this.d.changed(); } }
  }
  /** True: the server no longer accepts this sign-in. */
  private refused(e: Error) {
    if (!(e instanceof TeamRefusal) || (e.status !== 401 && e.code !== 'expired')) return false;
    if (!this.d.busy()) { this.d.log(`已退出登录：${e.message}`); this.put(null, e.message); }      // otherwise settle() comes back to it
    return true;
  }
  /** After a demo: what had to wait for its end. */
  settle() { if (this.s) void this.check(); }

  // ───────────── demo records ─────────────
  private mine() { const u = this.s?.user.id; return u ? this.queue.filter((q) => q.user === u) : []; }
  private waiting() { return this.mine().filter((q) => !q.sent && !q.live && !q.failed); }
  private keep() {
    // the oldest that have been sent go first, those still waiting never
    for (let i = 0; this.queue.length > KEEP && i < this.queue.length;) if (this.queue[i]!.sent) this.queue.splice(i, 1); else i++;
    try { mkdirSync(dirname(this.d.queueFile), { recursive: true }); writeFileSync(this.d.queueFile + '.tmp', JSON.stringify(this.queue)); replaceFileSync(this.d.queueFile + '.tmp', this.d.queueFile); }
    catch (e) { this.d.log(`记录上传清单写不进去：${(e as Error).message}`); }
  }
  /** A demo began. It belongs to whoever is signed in now, however it ends. */
  begin(id: string) { const u = this.s?.user.id; if (u) { this.queue.push({ id, user: u, sent: false, live: true }); this.keep(); } }
  /** A demo ended, or there was one more question. */
  record(id: string) {
    const u = this.queue.find((q) => q.id === id)?.user ?? this.s?.user.id; if (!u) return;
    this.queue = [...this.queue.filter((q) => q.id !== id || q.user !== u), { id, user: u, sent: false }];
    this.keep(); this.d.changed(); void this.flush();
  }
  /** A record was edited. Those from before there was a team stay on this computer. */
  edited(id: string) { if (this.queue.some((q) => q.id === id && q.user === this.s?.user.id)) this.record(id); }

  flush(): Promise<void> {
    if (this.sending) { this.again = true; return this.sending; }
    return (this.sending = (async () => {
      do { this.again = false; for (const q of this.waiting()) if (!(await this.send(q))) return; } while (this.again);
    })().finally(() => { this.sending = null; this.d.changed(); }));
  }
  /** Asked for by hand: also those the server did not take. */
  async retry() { for (const q of this.mine()) delete q.failed; await this.check(); await this.flush(); }
  /** False: stop for now, the rest would fail the same way. The next check, ten minutes later at most, goes on. */
  private async send(q: Entry): Promise<boolean> {
    const s = this.s; if (!s || !this.open || s.user.id !== q.user) return false;
    let report: SessionReport;
    try { report = await this.d.report(q.id); } catch { this.queue = this.queue.filter((x) => x !== q); this.keep(); return true; }      // deleted on this computer
    try { await this.call('POST', 'records', { token: s.token, body: { id: q.id, report: slim(report) }, ms: 60_000 }); }
    catch (e) {
      const no = e instanceof TeamRefusal ? e.status : 0;
      if (no === 401 || no === 403) { this.refused(e as Error); return false; }
      // Is it the server, or this one record: too big for a gateway, or taken for an attack by a firewall? The second kind must not hold up the rest.
      if (no === 429 || !(no === 400 || no === 413 || (await this.call('GET', 'me', { token: s.token }).then(() => true, () => false)))) return false;
      this.d.log(`演示记录 ${q.id} 没有传上：${(e as Error).message}`); q.failed = (e as Error).message; this.keep(); return true;
    }
    q.sent = true; this.keep(); return true;      // edited meanwhile: a new entry stands in the queue
  }
}
