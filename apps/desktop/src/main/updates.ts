// New versions of the program. It looks for them by itself, but nothing is downloaded or installed until somebody says so, and never while a
// demo or a meeting is on. The list of versions is signed: whoever got hold of the download address could still not hand out a program of
// their own, because the public key below is part of the copy that is already installed.
import { createPublicKey, verify } from 'node:crypto';
import type { UpdateView } from '../shared/events.ts';

/** tools/sign-release.mjs signs with the other half. */
const KEY = 'MCowBQYDK2VwAyEAj4jlWNp2zo4ybohGs5zpz7QaVznUzUaXAzt5WWniPkg=';
interface Item { url: string; sha512: string; size: number }
export interface Release {
  version: string; notes: string; signature: string;
  /** the installer */
  file: Item;
  /** the copy that needs no installation */
  zip?: Item;
}
export const signedText = (r: Release): string => ['smartpresales-update-1', r.version, ...[r.file, ...(r.zip ? [r.zip] : [])].flatMap((f) => [f.url, f.sha512, String(f.size)]), r.notes].join('\n');
export function genuine(r: Release, key = KEY): boolean {
  try { return verify(null, Buffer.from(signedText(r), 'utf8'), createPublicKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' }), Buffer.from(r.signature, 'base64')); } catch { return false; }
}
/** 0.10.0 comes after 0.9.1. Only plain versions are handed out; a test version gives way to the finished one. */
export function newer(a: string, b: string): boolean {
  const n = (s: string) => (/^\d+\.\d+\.\d+$/.test(s) ? s.split('.').map(Number) : null), x = n(a), y = n(b.replace(/-.*$/, ''));
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]!;
  return b.includes('-');
}

/** What electron-updater does for us; the tests bring their own. */
export interface Engine {
  /** what the server offers, whatever its version */
  look(): Promise<Release | null>;
  /** fetches the installer and checks it against the sha512 of the list; refuses when the list is no longer the one that was looked at */
  fetch(r: Release, progress: (done: number, total: number) => void): Promise<void>;
  /** hands over to the installer, which starts the program again */
  install(): void;
}
export interface UpdateDeps {
  /** null: this copy is not told about new versions */
  engine: Engine | null;
  version: string;
  /** address of the folder with the list */
  feed: string;
  /** put on this computer by the installer. A copy unpacked from the zip cannot replace itself */
  installed: boolean;
  /** a demo or a meeting is on */
  busy: () => boolean;
  automatic: () => boolean;
  /** closes everything tidily before the installer takes over */
  settle: () => Promise<void>;
  open: (url: string) => Promise<void>;
  changed: (v: UpdateView) => void;
  log: (s: string) => void;
  key?: string;
}
const HOUR = 3_600_000;

export class Updates {
  private d: UpdateDeps; private found: Release | null = null; private running: Promise<void> | null = null;
  private first: ReturnType<typeof setTimeout> | null = null; private timer: ReturnType<typeof setInterval> | null = null;
  view: UpdateView;

  constructor(d: UpdateDeps) {
    this.d = d;
    this.view = { phase: d.engine ? 'idle' : 'off', version: '', notes: '', bytes: 0, done: 0, manual: !d.installed, error: '', checkedAt: 0 };
  }
  private put(p: Partial<UpdateView>) { this.view = { ...this.view, ...p }; this.d.changed(this.view); }

  start() {
    if (!this.d.engine) return;
    const look = () => { if (this.d.automatic() && !this.d.busy()) void this.check(true); };
    this.first = setTimeout(look, 20_000); this.timer = setInterval(look, 6 * HOUR); this.first.unref?.(); this.timer.unref?.();
  }
  stop() { if (this.first) clearTimeout(this.first); if (this.timer) clearInterval(this.timer); }

  /** `quiet`: nobody asked, so nobody is told that the server could not be reached. */
  check(quiet = false): Promise<void> {
    const { engine } = this.d; if (!engine || ['downloading', 'ready'].includes(this.view.phase)) return Promise.resolve();
    return this.running ??= this.look(engine, quiet).finally(() => { this.running = null; });
  }
  private async look(engine: Engine, quiet: boolean) {
    const before = this.view.phase; if (!quiet) this.put({ phase: 'checking', error: '' });
    try {
      const r = await engine.look();
      if (!r || !newer(r.version, this.d.version)) { this.found = null; this.put({ phase: 'none', version: '', notes: '', error: '', checkedAt: Date.now() }); return; }
      if (!genuine(r, this.d.key)) { this.found = null; throw new Error('更新信息的签名不对，没有采用。请到发布页下载'); }
      this.found = r;
      this.put({ phase: 'available', version: r.version, notes: r.notes.slice(0, 4000), bytes: (this.d.installed ? r.file : r.zip ?? r.file).size, done: 0, error: '', checkedAt: Date.now() });
    } catch (e) {
      const m = (e as Error).message; this.d.log('检查更新：' + m.slice(0, 300));
      if (quiet) this.put({ phase: this.found && before === 'available' ? 'available' : 'idle' });
      else this.put({ phase: 'error', error: m.includes('签名') ? m : '连不上更新服务器，请检查网络后再试' });
    }
  }
  async get(): Promise<void> {
    const r = this.found, { engine } = this.d; if (!engine || !r || this.view.phase !== 'available') return;
    if (!this.d.installed) { await this.d.open(new URL((r.zip ?? r.file).url, this.d.feed.replace(/\/*$/, '/')).href); return; }
    this.put({ phase: 'downloading', done: 0, error: '' });
    let told = 0;
    try {
      await engine.fetch(r, (done, total) => { const t = Date.now(); if (t - told < 250) return; told = t; this.put({ done, bytes: total || r.file.size }); });
      this.put({ phase: 'ready', done: r.file.size, bytes: r.file.size });
    } catch (e) {
      this.d.log('下载更新：' + (e as Error).message.slice(0, 300));
      this.put({ phase: 'available', done: 0, bytes: r.file.size, error: '下载没有完成，请再试一次' });
    }
  }
  async install(): Promise<void> {
    if (this.view.phase !== 'ready' || !this.d.engine) throw new Error('更新还没有下载好');
    if (this.d.busy()) throw new Error('正在演示或开会，结束以后再更新');
    this.d.log(`更新到 ${this.view.version}`);
    await this.d.settle();
    this.d.engine.install();
  }
}
