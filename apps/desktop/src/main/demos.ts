// Demos that did not come with the program. The list is read when somebody opens the settings page, and nothing is downloaded before somebody
// asks for that one demo. The list is signed: whoever got hold of the download address could still not hand out a demo of their own.
import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fetchPart } from '@smartpresales/core/models/catalog';
import { addressMark, openCatalog, readVoice, unpackVoice, type Catalog, type DemoEntry } from '@smartpresales/core/pack/demos';
import { importPack, PackError } from '@smartpresales/core/pack/load';
import type { Recording } from '@smartpresales/core/speech/service';
import type { PackStore } from './packs.ts';
import type { TaskHandle } from './tasks.ts';

/** tools/demos.mjs signs with the other half. */
const KEY = 'MCowBQYDK2VwAyEAuB6CQzOVVSnZvW4uOsiWCseE/hiR4DyC8wE/zyH/erM=';
const LIST_MAX = 2 * 1024 * 1024;

export interface DemoView {
  id: string; name: string; desc: string; version: string; notes: string; scripts: DemoEntry['scripts'];
  /** new: not on this computer · have · update · program: needs a newer version of the program */
  state: 'new' | 'have' | 'update' | 'program';
  app: string;
  /** version on this computer, '' when there is none */
  had: string;
  /** changed on this computer: replacing it has to be agreed to */
  edited: boolean;
  bytes: number;
  voice: { bytes: number; by: string; state: 'none' | 'have' | 'old' } | null;
}
export interface DemoDeps {
  /** address of the folder with the list; '' = this program knows of none */
  folder: string;
  version: string;
  recordings: string; parts: string;
  packs: Pick<PackStore, 'version' | 'edited' | 'shippedVersion' | 'place'>;
  /** staff only, and only the products their account may see */
  allowed: (id: string) => boolean;
  /** a demo or a meeting is on */
  busy: () => boolean;
  seen: () => { folder: string; serial: number }; note: (s: { folder: string; serial: number }) => void;
  key?: string; fetch?: typeof fetch;
}
/** The demos lie beside the new versions of the program. */
export const demoFolder = (feed: string) => (/\/win\/?$/.test(feed) ? feed.replace(/win\/?$/, 'demos/v1') : '');
const after = (a: string, b: string) => { const x = a.split('.').map(Number), y = b.replace(/-.*$/, '').split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0); return false; };

export class Demos {
  private d: DemoDeps; private catalog: Catalog | null = null; private voices = new Map<string, Recording & { from: string }>();
  constructor(d: DemoDeps) { this.d = d; }

  async init() {
    for (const f of await readdir(this.d.recordings, { withFileTypes: true }).catch(() => [])) if (f.isDirectory() && !f.name.startsWith('.')) await this.load(f.name);
  }
  private async load(id: string) {
    const dir = join(this.d.recordings, id), v = await readVoice(dir);
    if (v) this.voices.set(id, { dir, id: v.id, signature: v.signature, inlinePinyin: v.inlinePinyin, from: v.from ?? '' }); else this.voices.delete(id);
  }
  /** Asked for before every sentence. */
  recordings = (): Recording[] => [...this.voices.values()];

  private async read(): Promise<Catalog> {
    const { folder } = this.d; let text: string;
    try {
      const res = await (this.d.fetch ?? fetch)(`${folder}/index.json`, { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
      if (res.status === 404) return this.catalog = { folder: addressMark(folder), serial: 1, at: '', demos: [] };
      if (!res.ok) throw new Error(`服务器返回 ${res.status}`);
      if (Number(res.headers.get('content-length')) > LIST_MAX || (text = await res.text()).length > LIST_MAX) throw new Error('目录太大');
    } catch (e) { const m = (e as Error).message; throw new Error(`演示目录读不到，请检查网络${/^(服务器|目录)/.test(m) ? `（${m}）` : ''}`); }
    const c = openCatalog(text, folder, this.d.key ?? KEY), seen = this.d.seen();
    if (seen.folder === c.folder && c.serial < seen.serial) throw new Error('读到的演示目录比上次的旧，没有使用，请过一会儿再试');
    if (seen.folder !== c.folder || seen.serial !== c.serial) this.d.note({ folder: c.folder, serial: c.serial });
    // what was left of downloads that nobody will go on with
    const wanted = new Set(c.demos.flatMap((e) => [e.pack, ...(e.voice ? [e.voice] : [])]).map((f) => `${f.sha256}.part`));
    for (const f of await readdir(this.d.parts).catch(() => [] as string[])) if (f.endsWith('.part') && !wanted.has(f)) await rm(join(this.d.parts, f), { force: true }).catch(() => {});
    return this.catalog = c;
  }
  /** null: this program knows of no list. */
  async list(): Promise<DemoView[] | null> {
    if (!this.d.folder) return null;
    const c = await this.read();
    return Promise.all(c.demos.filter((e) => this.d.allowed(e.id)).map(async (e): Promise<DemoView> => {
      const had = this.d.packs.version(e.id), rec = this.voices.get(e.id), old = !had || (after(e.version, had) && after(e.version, this.d.packs.shippedVersion(e.id)));
      return {
        id: e.id, name: e.name, desc: e.desc, version: e.version, notes: e.notes, scripts: e.scripts, app: e.app, had, bytes: e.pack.size,
        state: old && after(e.app, this.d.version) ? 'program' : !had ? 'new' : old ? 'update' : 'have', edited: old && (await this.d.packs.edited(e.id)),
        voice: e.voice ? { bytes: e.voice.size, by: e.voice.by, state: !rec ? 'none' : rec.from === e.voice.sha256 ? 'have' : 'old' } : null,
      };
    }));
  }
  name(id: string) { return this.catalog?.demos.find((e) => e.id === id)?.name ?? id; }
  private free(id: string) {
    if (!this.d.allowed(id)) throw new Error('你的账号没有开通这个演示');
    if (this.d.busy()) throw new Error('正在演示或开会，结束后再点一次下载，已经下好的部分不用重下');
  }
  /** @param o what is wanted; `replace`: somebody agreed that a copy changed here is replaced */
  async get(id: string, o: { pack?: boolean; voice?: boolean; replace?: boolean }, t: TaskHandle) {
    this.free(id);
    const e = (await this.read()).demos.find((x) => x.id === id); if (!e) throw new Error('目录里已经没有这个演示了');
    if (after(e.app, this.d.version)) throw new Error(`这个演示要 ${e.app} 以上的客户端才能用，请先更新客户端`);
    if (o.pack && !o.replace && (await this.d.packs.edited(id))) throw new Error('这个产品包在这台电脑上改过，没有替换');
    const files = [...(o.pack ? [e.pack] : []), ...(o.voice && e.voice ? [e.voice] : [])], total = files.reduce((n, f) => n + f.size, 0), part = (sha: string) => join(this.d.parts, `${sha}.part`);
    await mkdir(this.d.parts, { recursive: true });
    let before = 0;
    for (const f of files) {
      await fetchPart(this.d.fetch ?? fetch, `${this.d.folder}/${f.file}`, part(f.sha256), f, (n, speed) => t.progress(before + n, total, speed ? `${(speed / 1e6).toFixed(1)} MB/秒` : undefined), t.signal);
      before += f.size;
    }
    if (t.signal.aborted) return;
    this.free(id);                                                // a demo may have begun meanwhile, or somebody else signed in
    if (o.pack) {
      const tmp = join(this.d.parts, `.${id}-${Date.now()}`);
      try {
        const { pack } = await importPack(new Uint8Array(await readFile(part(e.pack.sha256))), tmp).catch((x) => { throw x instanceof PackError ? new Error('这个演示包读不了：' + x.message.slice(0, 200)) : x; });
        if (pack.manifest.id !== id || pack.manifest.version !== e.version) throw new Error('下载到的演示和目录对不上，没有使用');
        await this.d.packs.place(id, pack.dir, !!o.replace);
      } finally { await rm(tmp, { recursive: true, force: true }).catch(() => {}); }
    }
    if (o.voice && e.voice) { await unpackVoice(new Uint8Array(await readFile(part(e.voice.sha256))), join(this.d.recordings, id), e.voice.sha256); await this.load(id); }
    for (const f of files) await rm(part(f.sha256), { force: true }).catch(() => {});
  }
  /** From then on the narration is spoken by the voice chosen in the settings. */
  async drop(id: string) {
    const v = this.voices.get(id); if (!v) return;
    if (this.d.busy()) throw new Error('正在演示或开会，结束后再删');
    this.voices.delete(id); await rm(v.dir, { recursive: true, force: true });
  }
}
