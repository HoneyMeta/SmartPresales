// Product packs in the user's data folder. The ones shipped with the program are copied there once and then belong to the user.
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { scriptMinutes } from '@smartpresales/core/engine/author';
import { loadPack, PackError, saveQa, toYaml, type Issue } from '@smartpresales/core/pack/load';
import { allSteps, PackSchema, type Pack, type QaFile } from '@smartpresales/core/pack/schema';
import type { OwnAnswers } from '../shared/settings.ts';
import earlier from './earlier-answers.json' with { type: 'json' };
import { earlierChanges, mergeAnswers, noteChanges, shippedMarks, type Shipped } from './prepared-answers.ts';
import { addedFiles, newCopy, packMark, renewCopy, replaceCopy } from './pack-copy.ts';
import { forSite } from './site-pack.ts';
import { paths, type Store } from './store.ts';

export interface LoadedPack { pack: Pack; issues: Issue[] }
export interface PackSummary {
  id: string; name: string; version: string; desc: string; vendor: string; baseUrl: string; needsLogin: boolean; loginNote: string;
  /** came with the program */
  builtin: boolean;
  /** version that came with the program when it is newer than the user's copy */
  newer: string;
  scripts: { id: string; title: string; desc: string; audience: string; minutes: number; steps: number }[];
  checklists: { id: string; title: string; items: number }[];
  issues: Issue[]; error?: string;
}
const compare = (a: string, b: string) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0); return 0; };

const versionOf = (yaml: string) => /^version:\s*['"]?([\d.]+)/m.exec(yaml)?.[1] ?? '';

/** The first product is the one that is selected when the program starts for the first time. */
const SHIPPED = ['smartmom', 'smartldar'];

export class PackStore {
  private map = new Map<string, LoadedPack>(); private broken: { id: string; error: string }[] = []; private shippedVersions = new Map<string, string>();
  private store: Store; private shipped: string;
  attached: LoadedPack | null = null;
  browseOnly = false;
  private entries() {
    const entries = new Map(this.map);
    if (this.attached) entries.set(this.attached.pack.manifest.id, this.attached);
    return entries;
  }
  loginTemplate(id: string) {
    const pack = this.entries().get(id) ?? (id.startsWith('smartmom-') ? this.map.get('smartmom') : undefined);
    if (!pack?.pack.manifest.login) throw new Error('请先安装支持自动登录的站点产品包');
    return { login: pack.pack.manifest.login };
  }
  onChange: () => void = () => {};
  /** products this person may see; the others stay on the disk */
  allows: (id: string) => boolean = () => true;
  managedUrl: (id: string) => string | undefined = () => undefined;
  /** prepared answers of the edition the team sent last */
  teamAnswers: (id: string) => QaFile | undefined = () => undefined;
  private shippedAnswers = new Map<string, Shipped>(); private merged = new Map<string, { from: unknown[]; loaded: LoadedPack }>();
  /** @param shipped folder of the packs that come with the program */
  constructor(store: Store, shipped: string) { this.store = store; this.shipped = shipped; }

  async init() {
    await mkdir(paths.packs(), { recursive: true });
    for (const id of await readdir(this.shipped).catch(() => [] as string[])) {
      const src = join(this.shipped, id); if (!existsSync(join(src, 'pack.yaml'))) continue;
      this.shippedVersions.set(id, versionOf(await readFile(join(src, 'pack.yaml'), 'utf8')));
      const dest = join(paths.packs(), id), note = (mark: string) => this.store.update({ seeded: [...new Set([...this.store.settings.seeded, id])], packMarks: { ...this.store.settings.packMarks, [id]: mark } });
      if (this.store.settings.seeded.includes(id)) {
        const had = await readFile(join(dest, 'pack.yaml'), 'utf8').then(versionOf, () => '');    // nothing there: removed by the user
        if (had && compare(this.shippedVersions.get(id)!, had) > 0) await renewCopy(id, src, dest, this.store.settings.packMarks[id]).then((mark) => { if (mark) note(mark); }, () => { /* still the old one, and the settings offer the update */ });
        continue;
      }
      const fresh = !existsSync(dest); if (fresh) await cp(src, dest, { recursive: true });
      note(fresh ? await packMark(dest) : this.store.settings.packMarks[id] ?? '');
    }
    for (const id of this.shippedVersions.keys()) await loadPack(join(this.shipped, id)).then((p) => { this.shippedAnswers.set(id, shippedMarks([p.pack.qa], (earlier as Record<string, Shipped>)[id])); }, () => {});
    await this.reload();
  }
  async reload() {
    const map = new Map<string, LoadedPack>(), broken: { id: string; error: string }[] = [];
    for (const d of await readdir(paths.packs(), { withFileTypes: true })) {
      if (!d.isDirectory() || d.name.startsWith('.') || d.name.endsWith('.bak')) continue;
      try { const p = await loadPack(join(paths.packs(), d.name)); map.set(p.pack.manifest.id, p); }
      catch (e) { broken.push({ id: d.name, error: e instanceof PackError ? e.message : String((e as Error).message) }); }
    }
    this.map = new Map([...map].sort(([a], [b]) => SHIPPED.indexOf(a) - SHIPPED.indexOf(b)));    // the user's own ones come first
    this.broken = broken; this.onChange();
  }
  loaded(id: string): LoadedPack { const p = this.entries().get(id); if (!p) throw new Error(`没有这个产品包：${id}`); if (!this.allows(id)) throw new Error('你的账号没有开通这个产品');
    const x = this.withTeam(id, p);
    const site = this.managedUrl(id);
    return site ? { ...x, pack: forSite(x.pack, this.browseOnly, site) } : x;
  }
  /** A site's own pack has its own answers and never takes the common ones. */
  private withTeam(id: string, p: LoadedPack): LoadedPack {
    const team = this.attached?.pack.manifest.id === id ? undefined : this.teamAnswers(id); if (!team) return p;
    const own = this.store.settings.packs[id]?.ownAnswers, from = [p, team, own], known = this.merged.get(id);
    if (known && known.from.every((x, i) => x === from[i])) return known.loaded;
    const loaded = { ...p, pack: { ...p.pack, qa: mergeAnswers(p.pack.qa, team, this.changed(id, p.pack.qa)) } };
    this.merged.set(id, { from, loaded });
    return loaded;
  }
  /** What was changed by hand. Before 0.4 nobody noted that, so the first time it is worked out from the file. */
  private changed(id: string, local: QaFile): OwnAnswers {
    const shipped = this.shippedAnswers.get(id);
    return this.store.settings.packs[id]?.ownAnswers ?? (shipped ? earlierChanges(local, shipped) : { answers: local.answers.map((x) => x.id).filter((x) => /^qa-[0-9a-z]+$/.test(x)) });
  }
  /** Remembers what was changed by hand, so that the next edition from the team does not undo it. Call it before the saved file is loaded. */
  noteAnswers(id: string, after: QaFile) {
    const packs = this.store.settings.packs, own = this.changed(id, (this.entries().get(id) ?? this.loaded(id)).pack.qa);
    this.store.update({ packs: { ...packs, [id]: { ...packs[id], ownAnswers: noteChanges(this.get(id).qa, after, own) } } });
  }
  get(id: string): Pack { return this.loaded(id).pack; }
  has(id: string) { return this.map.has(id); }
  all() { return [...this.entries().keys()].filter(id => this.allows(id)).map(id => this.get(id)); }
  /** Also those this person does not see. */
  installed() { return [...this.map.values()].map((x) => x.pack); }
  baseUrl(id: string) { return this.managedUrl(id) || this.store.settings.packs[id]?.baseUrl || this.get(id).manifest.baseUrl; }
  summaries(): PackSummary[] {
    const v = this.shippedVersions;
    return [
      ...[...this.entries().keys()].filter(id => this.allows(id)).map(id => this.loaded(id)).map(({ pack: { manifest: m, scripts, checklists }, issues }): PackSummary => ({
        id: m.id, name: m.name, version: m.version, desc: m.desc, vendor: m.vendor, baseUrl: this.baseUrl(m.id), needsLogin: !!m.login, loginNote: m.login?.note ?? '', issues,
        builtin: v.has(m.id), newer: v.has(m.id) && compare(v.get(m.id)!, m.version) > 0 ? v.get(m.id)! : '',
        scripts: scripts.map((s) => ({ id: s.id, title: s.title, desc: s.desc, audience: s.audience, minutes: Math.max(1, Math.round(s.minutes ?? scriptMinutes(s))), steps: allSteps(s).length })),
        checklists: checklists.map((c) => ({ id: c.id, title: c.title, items: c.groups.reduce((n, g) => n + g.items.length, 0) })),
      })),
      ...this.broken.filter((b) => this.allows(b.id)).map((b): PackSummary => ({ id: b.id, name: b.id, version: '', desc: '', vendor: '', baseUrl: '', builtin: v.has(b.id), newer: '', needsLogin: false, loginNote: '', scripts: [], checklists: [], issues: [], error: b.error })),
    ];
  }
  /** Puts back the version that came with the program; the user's copy is kept next to it as .bak. */
  async restore(id: string) {
    if (!this.allows(id)) throw new Error('你的账号没有开通这个产品');
    const src = join(this.shipped, id), dest = join(paths.packs(), id); if (!existsSync(join(src, 'pack.yaml'))) throw new Error('程序里没有带这个产品包');
    await rm(dest + '.bak', { recursive: true, force: true }); if (existsSync(dest)) await cp(dest, dest + '.bak', { recursive: true });
    await rm(dest, { recursive: true, force: true }); await cp(src, dest, { recursive: true });
    const packs = this.store.settings.packs; if (packs[id]?.ownAnswers) this.store.update({ packs: { ...packs, [id]: { ...packs[id], ownAnswers: undefined } } });
    this.store.update({ packMarks: { ...this.store.settings.packMarks, [id]: await packMark(dest) } });
    await this.reload();
  }
  version(id: string) { return this.map.get(id)?.pack.manifest.version ?? ''; }
  shippedVersion(id: string) { return this.shippedVersions.get(id) ?? '0.0.0'; }
  /** Whether replacing it would lose something somebody did here. */
  async edited(id: string) { const dest = join(paths.packs(), id); return existsSync(dest) && (await packMark(dest)) !== this.store.settings.packMarks[id]; }
  /**
   * Puts in a downloaded edition. A copy that was changed here is replaced only when somebody agreed to it: the whole of it stays as a backup,
   * and scripts, documents and answers of their own move into the new one.
   */
  async place(id: string, src: string, replace: boolean) {
    if (!this.allows(id)) throw new Error('你的账号没有开通这个产品');
    const dest = join(paths.packs(), id); let mark = '', own: OwnAnswers = {};
    if (!existsSync(dest)) mark = await newCopy(src, dest);
    else {
      const renewed = await renewCopy(id, src, dest, this.store.settings.packMarks[id]);
      if (renewed) mark = renewed;
      else if (!replace) throw new Error('这个产品包在这台电脑上改过，没有替换');
      else {
        const mine = await loadPack(dest).then((p) => p.pack.qa, () => null);        // cannot be read: only the backup is made
        if (mine) own = this.changed(id, mine);
        await replaceCopy(src, dest, async (next) => {
          if (!mine) return;
          const carry = await addedFiles(dest, src, join(this.shipped, id));
          for (const f of carry) { await mkdir(dirname(join(next, f)), { recursive: true }); await cp(join(dest, f), join(next, f)); }
          // a script of their own may use something the new edition no longer has
          if (carry.length && !(await loadPack(next).then(() => true, () => false))) for (const f of carry) await rm(join(next, f), { force: true });
          await saveQa(next, mergeAnswers(mine, (await loadPack(next)).pack.qa, own));
        });
      }
    }
    const s = this.store.settings;
    // written down even when empty: worked out from the file later, everything the new edition brought would look changed by hand
    this.store.update({ seeded: [...new Set([...s.seeded, id])], packMarks: { ...s.packMarks, [id]: mark }, packs: { ...s.packs, [id]: { ...s.packs[id], ownAnswers: own } } });
    await this.reload();
  }
  async create(o: { id: string; name: string; baseUrl: string; desc?: string }) {
    if (!this.allows(o.id)) throw new Error('你的账号只开通了指定的产品，要新建产品包请找管理员');
    const m = PackSchema.safeParse({ ...o, version: '0.1.0' });
    if (!m.success) { const bad = (k: string) => m.error.issues.some((i) => i.path[0] === k); throw new Error(bad('id') ? '编号只能用小写字母、数字和短横线' : bad('baseUrl') ? '网址不对，要以 http:// 或 https:// 开头' : '请填写名称'); }
    const dir = join(paths.packs(), o.id); if (existsSync(dir)) throw new Error('这个编号已经用过了');
    for (const d of ['scripts', 'knowledge', 'assets', 'checklists']) await mkdir(join(dir, d), { recursive: true });
    await writeFile(join(dir, 'pack.yaml'), toYaml(m.data)); await this.reload();
  }
  async remove(id: string) { const dir = join(paths.packs(), id); if (!/^[\w-][\w.-]*$/.test(id) || !this.allows(id) || !existsSync(dir)) return; await rm(dir, { recursive: true, force: true });
    const s = this.store.settings, { [id]: _, ...packMarks } = s.packMarks;
    this.store.update({ packMarks, ...(s.packs[id]?.ownAnswers ? { packs: { ...s.packs, [id]: { ...s.packs[id], ownAnswers: undefined } } } : {}) });
    await this.reload();
  }
}
