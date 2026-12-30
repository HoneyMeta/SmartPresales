// Reads, checks, saves, packs and unpacks product packs. A pack is a folder of data files; see schema.ts for the layout.
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize, relative, sep } from 'node:path';
import JSZip from 'jszip';
import { parse, stringify } from 'yaml';
import type { z } from 'zod';
import { replaceFile } from '../files.ts';
import { scriptMinutes } from '../engine/minutes.ts';
import { allSteps, ChecklistSchema, PackSchema, PagesFileSchema, QaFileSchema, ScriptSchema, toLocators, type Action, type Checklist, type Condition, type DemoScript, type Pack, type Target } from './schema.ts';

export interface Issue { file: string; at?: string; message: string; level: 'error' | 'warning' }
export class PackError extends Error {
  issues: Issue[];
  constructor(issues: Issue[]) { super(issues.map((i) => `${i.file}${i.at ? `（${i.at}）` : ''}：${i.message}`).join('\n')); this.name = 'PackError'; this.issues = issues; }
}
const exists = (f: string) => stat(f).then(() => true, () => false);
const DOC = /\.(md|markdown|txt|html?|docx|pdf|pptx|xlsx|csv|png|jpe?g|webp)$/i;

function readable(iss: any): string {
  switch (iss.code) {
    case 'invalid_type': return iss.input === undefined || /undefined/.test(iss.message) ? '缺少这一项' : `类型不对，应该是 ${iss.expected}`;
    case 'unrecognized_keys': return `不认识的字段：${iss.keys.join('、')}`;
    case 'invalid_union': return iss.note === 'No matching discriminator' ? '不认识的操作（do）' : '写法不对';
    case 'invalid_value': return `只能是：${(iss.values ?? []).join('、')}`;
    case 'too_small': return '不能为空';
    case 'invalid_format': return '格式不对';
    default: return iss.message;
  }
}
/** Parses one YAML file against a schema, with errors a person editing the file can follow. */
export function parseYaml<S extends z.ZodType>(schema: S, text: string, file: string): z.output<S> {
  let raw: unknown;
  try { raw = parse(text) ?? {}; } catch (e) { throw new PackError([{ file, message: `YAML 格式错误：${(e as Error).message.split('\n')[0]}`, level: 'error' }]); }
  const r = schema.safeParse(raw);
  if (r.success) return r.data;
  throw new PackError(r.error.issues.slice(0, 20).map((i) => {
    // name the step instead of giving an index
    const p = i.path as (string | number)[], o = raw as any;
    const sec = p[0] === 'sections' ? o?.sections?.[p[1] as number] : undefined, st = sec && p[2] === 'steps' ? sec.steps?.[p[3] as number] : undefined;
    const at = st ? `步骤 ${st.id ?? Number(p[3]) + 1} › ${p.slice(4).join('.')}` : p.join('.');
    return { file, at, message: readable(i), level: 'error' as const };
  }));
}

async function yamlDir<S extends z.ZodType>(dir: string, sub: string, schema: S, issues: Issue[]): Promise<z.output<S>[]> {
  const out: z.output<S>[] = [];
  for (const f of (await readdir(join(dir, sub)).catch(() => [] as string[])).filter((x) => /\.ya?ml$/i.test(x)).sort()) {
    try { out.push(parseYaml(schema, await readFile(join(dir, sub, f), 'utf8'), `${sub}/${f}`)); }
    catch (e) { if (e instanceof PackError) issues.push(...e.issues); else throw e; }
  }
  return out;
}

/** Loads a pack. Broken scripts are reported and left out; a broken pack.yaml throws. */
export async function loadPack(dir: string): Promise<{ pack: Pack; issues: Issue[] }> {
  const mf = join(dir, 'pack.yaml'), issues: Issue[] = [];
  if (!(await exists(mf))) throw new PackError([{ file: 'pack.yaml', message: '找不到 pack.yaml，这不是产品包目录', level: 'error' }]);
  const manifest = parseYaml(PackSchema, await readFile(mf, 'utf8'), 'pack.yaml');
  // shortest first: the order in which people want to try them
  const scripts = (await yamlDir(dir, 'scripts', ScriptSchema, issues)).sort((a, b) => scriptMinutes(a) - scriptMinutes(b)), checklists: Checklist[] = await yamlDir(dir, 'checklists', ChecklistSchema, issues);
  let qa = QaFileSchema.parse({});
  if (await exists(join(dir, 'qa.yaml'))) try { qa = parseYaml(QaFileSchema, await readFile(join(dir, 'qa.yaml'), 'utf8'), 'qa.yaml'); } catch (e) { if (e instanceof PackError) issues.push(...e.issues); else throw e; }
  let pages: Pack['pages'] = [];
  if (await exists(join(dir, 'pages.yaml'))) try { pages = parseYaml(PagesFileSchema, await readFile(join(dir, 'pages.yaml'), 'utf8'), 'pages.yaml'); } catch (e) { if (e instanceof PackError) issues.push(...e.issues); else throw e; }
  const kdir = join(dir, 'knowledge');
  const knowledge = (await readdir(kdir, { recursive: true, withFileTypes: true }).catch(() => [])).filter((d) => d.isFile() && DOC.test(d.name)).map((d) => join(d.parentPath, d.name)).sort();
  const pack: Pack = { dir, manifest, scripts, qa, checklists, pages, knowledge };
  issues.push(...await lintPack(pack));
  return { pack, issues };
}

const targetsOf = (a: Action): Target[] => ('target' in a && a.target ? [a.target] : []);
const FRAGILE = /:nth-child|:nth-of-type|(^|[\s>])(div|span|td|tr)\s*>\s*(div|span|td|tr)/;
/** A row counted inside a table that has a name of its own is meant that way: the lines of a form come in a fixed order. */
const NAMED_ROW = /^(\[data-test[^\]]*\]\s+tr[\w.-]*):nth-child\(\d+\)/;
/** Things that parse but will go wrong in front of a customer. */
export async function lintPack(pack: Pack): Promise<Issue[]> {
  const out: Issue[] = [], ids = new Set<string>(), hosts = allowedHosts(pack);
  const warn = (file: string, at: string, message: string, level: Issue['level'] = 'warning') => out.push({ file, at, message, level });
  for (const s of pack.scripts) {
    const file = `scripts/${s.id}.yaml`;
    if (ids.has(s.id)) warn(file, '', `脚本 id 重复：${s.id}`, 'error'); ids.add(s.id);
    for (const { step } of allSteps(s)) {
      const acts = [...step.actions];
      for (const a of acts) {
        if (a.do === 'goto' || a.do === 'fetch') { const h = hostOf(a.url, pack.manifest.baseUrl); if (h && !hostAllowed(h, hosts)) warn(file, step.id, `打开的地址不在允许的域名里：${h}`, 'error'); }
        for (const t of targetsOf(a)) for (const l of toLocators(t)) if (l.css && FRAGILE.test(l.css.replace(NAMED_ROW, '$1'))) warn(file, step.id, `定位方式容易失效：${l.css}`);
      }
      if (acts.some((a) => a.writes) && !step.check) warn(file, step.id, '这一步会改数据，但没有写 check，做完不会核对结果');
      if (step.fallbackImage && !(await exists(join(pack.dir, 'assets', step.fallbackImage)))) warn(file, step.id, `找不到兜底图片 assets/${step.fallbackImage}`);
      if (!step.say && !step.cue && step.timing !== 'before') warn(file, step.id, '这一步没有讲解词');
    }
  }
  for (const p of pack.pages) {
    for (const u of [p.url, p.lookup?.url ?? p.url]) { const h = hostOf(u, pack.manifest.baseUrl); if (h && !hostAllowed(h, hosts)) { warn('pages.yaml', p.title, `页面地址不在允许的域名里：${h}`, 'error'); break; } }
    for (const [, k] of p.url.matchAll(/\{(\w+)\}/g)) if (!p.lookup || !(k! in p.lookup.save)) warn('pages.yaml', p.title, `地址里的 {${k}} 没有来源，要在 lookup 的 save 里取`, 'error');
  }
  const all = new Map(pack.scripts.map((s) => [s.id, s]));
  for (const c of pack.checklists) for (const g of c.groups) for (const it of g.items) if (it.training) {
    const [sid, step] = it.training.split('#'), s = all.get(sid!);
    if (!s || (step && !allSteps(s).some((x) => x.step.id === step))) warn(`checklists/${c.id}.yaml`, it.id, `找不到带练内容：${it.training}`);
  }
  return out;
}

export function hostOf(url: string, base: string): string | null { try { return new URL(url.replace(/\{\w+\}/g, 'x'), base).host; } catch { return null; } }
export const allowedHosts = (pack: Pack, baseUrl = pack.manifest.baseUrl) => [...new Set([new URL(baseUrl).host, ...pack.manifest.hosts])];
/** "a.com" matches itself, "*.a.com" its subdomains. */
export const hostAllowed = (host: string, allowed: string[]) => allowed.some((h) => h === host || h === host.replace(/:\d+$/, '') || (h.startsWith('*.') && host.replace(/:\d+$/, '').endsWith(h.slice(1))));

/** YAML that stays pleasant to edit by hand: defaults left out, long text in block form. */
export function toYaml(o: unknown): string {
  const clean = (x: any): any => {
    if (Array.isArray(x)) return x.map(clean);
    if (!x || typeof x !== 'object') return x;
    return Object.fromEntries(Object.entries(x).filter(([k, v]) => v !== undefined && !(Array.isArray(v) && !v.length && ['actions', 'points', 'qa', 'answers', 'sensitive', 'hosts', 'terms', 'synonyms', 'pronunciations', 'tags'].includes(k)) && !(v === '' && k !== 'text' && k !== 'to') && !(k === 'timing' && v === 'with') && !(k === 'onFail' && v === 'fallback') && !(k === 'vars' && v && typeof v === 'object' && !Object.keys(v).length)).map(([k, v]) => [k, clean(v)]));
  };
  return stringify(clean(o), { lineWidth: 0, blockQuote: 'literal', defaultStringType: 'PLAIN', aliasDuplicateObjects: false });
}
async function writeSafe(file: string, text: string) { await mkdir(dirname(file), { recursive: true }); await writeFile(file + '.tmp', text, 'utf8'); await replaceFile(file + '.tmp', file); }

/** Saves a script after checking it; the file is named after its id. */
export async function saveScript(dir: string, script: unknown): Promise<DemoScript> {
  const s = parseYaml(ScriptSchema, stringify(script), `scripts/${(script as { id?: string })?.id ?? '?'}.yaml`);
  // the script may live in a file with another name
  for (const f of await readdir(join(dir, 'scripts')).catch(() => [] as string[])) {
    if (!/\.ya?ml$/i.test(f) || f === `${s.id}.yaml`) continue;
    try { if ((parse(await readFile(join(dir, 'scripts', f), 'utf8')) as any)?.id === s.id) { await writeSafe(join(dir, 'scripts', f), toYaml(s)); return s; } } catch { /* another broken file is not our problem */ }
  }
  await writeSafe(join(dir, 'scripts', `${s.id}.yaml`), toYaml(s));
  return s;
}
export async function deleteScript(dir: string, id: string) {
  for (const f of await readdir(join(dir, 'scripts')).catch(() => [] as string[])) if (/\.ya?ml$/i.test(f)) {
    const s = await readFile(join(dir, 'scripts', f), 'utf8').then((t) => parse(t) as any).catch(() => null);
    if (s?.id === id) await rm(join(dir, 'scripts', f));
  }
}
export async function saveManifest(dir: string, m: unknown) { const x = parseYaml(PackSchema, stringify(m), 'pack.yaml'); await writeSafe(join(dir, 'pack.yaml'), toYaml(x)); return x; }
export async function saveQa(dir: string, q: unknown) { const x = parseYaml(QaFileSchema, stringify(q), 'qa.yaml'); await writeSafe(join(dir, 'qa.yaml'), toYaml(x)); return x; }

// ───────────── .spack files ─────────────
/** File types a pack may contain. Anything that could run on the receiving computer is refused. */
const ALLOWED = /\.(ya?ml|md|markdown|txt|html?|docx|pdf|pptx|xlsx|csv|json|png|jpe?g|webp|gif)$/i;
const MAX_FILES = 5000, MAX_BYTES = 1024 * 1024 * 1024;

export async function exportPack(dir: string): Promise<Uint8Array> {
  await loadPack(dir);                                          // refuse to hand out a folder that does not load
  const zip = new JSZip();
  for (const d of await readdir(dir, { recursive: true, withFileTypes: true })) {
    const f = join(d.parentPath, d.name), rel = relative(dir, f).split(sep).join('/');
    if (d.isFile() && ALLOWED.test(d.name) && !rel.split('/').some((x) => x.startsWith('.'))) zip.file(rel, await readFile(f));
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** Unpacks into <packsDir>/<id>. An existing pack with the same id is kept as <id>.bak until the new one loads. */
export async function importPack(data: Uint8Array, packsDir: string): Promise<{ pack: Pack; issues: Issue[]; replaced: boolean }> {
  const zip = await JSZip.loadAsync(data).catch(() => { throw new PackError([{ file: '', message: '文件损坏，或者不是产品包', level: 'error' }]); });
  let files = Object.values(zip.files).filter((f) => !f.dir);
  const mf = files.filter((f) => basename(f.name) === 'pack.yaml').sort((a, b) => a.name.length - b.name.length)[0];
  if (!mf) throw new PackError([{ file: 'pack.yaml', message: '压缩包里没有 pack.yaml', level: 'error' }]);
  const root = mf.name.slice(0, -'pack.yaml'.length);           // zipped with or without a top folder
  files = files.filter((f) => f.name.startsWith(root));
  if (files.length > MAX_FILES) throw new PackError([{ file: '', message: '压缩包里的文件太多', level: 'error' }]);
  const manifest = parseYaml(PackSchema, await mf.async('string'), 'pack.yaml');
  const tmp = join(packsDir, `.import-${manifest.id}-${Date.now()}`), dest = join(packsDir, manifest.id), bak = dest + '.bak';
  let bytes = 0;
  try {
    for (const f of files) {
      const rel = normalize(f.name.slice(root.length));
      if (isAbsolute(rel) || rel.split(sep).includes('..') || /^[a-z]:/i.test(rel)) throw new PackError([{ file: f.name, message: '文件路径不安全', level: 'error' }]);
      if (!ALLOWED.test(rel) || basename(rel).startsWith('.')) continue;
      const b = await f.async('uint8array');
      if ((bytes += b.length) > MAX_BYTES) throw new PackError([{ file: '', message: '产品包太大', level: 'error' }]);
      await mkdir(dirname(join(tmp, rel)), { recursive: true });
      await writeFile(join(tmp, rel), b);
    }
    await loadPack(tmp);
    const replaced = await exists(dest);
    if (replaced) { await rm(bak, { recursive: true, force: true }); await replaceFile(dest, bak); }
    try { await replaceFile(tmp, dest); } catch (e) { if (replaced) await replaceFile(bak, dest); throw e; }
    if (replaced) await rm(bak, { recursive: true, force: true });
    return { ...(await loadPack(dest)), replaced };
  } finally { await rm(tmp, { recursive: true, force: true }); }
}

/** Every target a condition refers to, for the dry run. */
export function conditionTargets(c?: Condition): Target[] {
  if (!c) return [];
  return [c.visible, c.value?.target].filter((x): x is Target => !!x).concat(...(c.all ?? []).map(conditionTargets), ...(c.any ?? []).map(conditionTargets));
}
