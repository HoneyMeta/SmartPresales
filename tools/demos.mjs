// Makes the folder the program downloads demos from: the packs, recordings of their narration, and the signed list. It goes on from the list
// that is online now, so a demo that is not named again stays as it is. Files are never overwritten: every name carries the hash of its content.
//   node tools/demos.mjs <out folder> <address of the online folder> <private key file> <pack folder>... [options]
//     --voice <folder>    finished clips (the layout of tts-cache) with a voice.json beside them: {"id","signature","inlinePinyin","by"}
//     --notes <file>      {"<pack id>": "what is new"}
//     --app <version>     oldest version of the program that can read the packs (0.7.0)
//     --drop <pack id>    take a demo off the list; may be repeated
//     --first             there is no list online yet
// Upload what it names, index.json last. index.json must not be cached.
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';

const { values: o, positionals: [out, address, keyFile, ...folders] } = parseArgs({ allowPositionals: true, options: { voice: { type: 'string' }, notes: { type: 'string' }, app: { type: 'string', default: '0.7.0' }, drop: { type: 'string', multiple: true, default: [] }, first: { type: 'boolean', default: false } } });
if (!out || !address || !keyFile || !(folders.length || o.drop.length)) throw new Error('用法见文件开头');
const core = (p) => import(new URL(`../packages/core/src/${p}.ts`, import.meta.url).href);
const { addressMark, openCatalog, packVoice, sealCatalog } = await core('pack/demos'), { exportPack, loadPack } = await core('pack/load'), { clipLines } = await core('speech/service'), { narrated, spokenTexts } = await core('engine/spoken'), { scriptMinutes } = await core('engine/minutes'), { allSteps } = await core('pack/schema');
const { packMark } = await import(new URL('../apps/desktop/src/main/pack-copy.ts', import.meta.url).href);
const key = createPrivateKey(readFileSync(keyFile)), pub = createPublicKey(key).export({ format: 'der', type: 'spki' }).toString('base64'), notes = o.notes ? JSON.parse(readFileSync(o.notes, 'utf8')) : {};

let before = { serial: 0, demos: [] };
if (!o.first) {
  const res = await fetch(`${address}/index.json`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`读不到现在线上的目录（${res.status}）。确实还没有目录时加 --first`);
  before = openCatalog(await res.text(), address, pub);
}
mkdirSync(out, { recursive: true });
const made = [], put = (name, ext, data) => {
  const sha256 = createHash('sha256').update(data).digest('hex'), file = `${name}-${sha256.slice(0, 10)}.${ext}`;
  if (!existsSync(join(out, file))) writeFileSync(join(out, file), data);
  made.push(file); return { file, size: data.length, sha256 };
};
const clips = new Map(), speaker = o.voice ? JSON.parse(readFileSync(join(o.voice, 'voice.json'), 'utf8')) : null;
if (o.voice) for (const f of readdirSync(o.voice, { recursive: true })) if (/^[0-9a-f]{40}\.json$/.test(basename(f))) clips.set(basename(f, '.json'), join(o.voice, f));

const demos = new Map(before.demos.filter((d) => !o.drop.includes(d.id)).map((d) => [d.id, d]));
for (const dir of folders) {
  const { pack, issues } = await loadPack(dir), m = pack.manifest, was = demos.get(m.id), mark = await packMark(dir);
  const bad = issues.filter((i) => i.level === 'error'); if (bad.length) throw new Error(`${m.id} 有错：${bad[0].file} ${bad[0].message}`);
  if (was?.version === m.version && was.mark !== mark) throw new Error(`${m.id} ${m.version} 已经发过，内容却不一样了：先把版本号加上去`);
  const same = was?.version === m.version;
  const d = {
    id: m.id, name: m.name, desc: m.desc, version: m.version, app: same ? was.app : o.app, notes: notes[m.id] ?? (same ? was.notes : ''), mark,
    scripts: pack.scripts.map((s) => ({ title: s.title, minutes: Math.max(1, Math.round(s.minutes ?? scriptMinutes(s))), steps: allSteps(s).length })),
    pack: same ? was.pack : put(`${m.id}-${m.version}`, 'spack', await exportPack(dir)),
  };
  // two voices taking turns would sound odd: a recording is handed out only when it covers every step
  if (speaker) {
    const need = new Set(pack.scripts.flatMap(narrated)), all = new Set(pack.scripts.flatMap((s) => spokenTexts(pack, s))), found = new Map(), missing = [];
    for (const t of all) { const k = clipLines(speaker, t, m.pronunciations).key, f = clips.get(k); if (f && existsSync(f.replace(/json$/, 'mp3'))) found.set(k, f); else if (need.has(t)) missing.push(t); }
    if (missing.length) console.log(`${m.id}：录音缺 ${missing.length}/${need.size} 段，这次不带录音。比如“${missing[0].slice(0, 30)}”`);
    else d.voice = { ...put(`${m.id}-voice`, 'zip', await packVoice({ v: 1, ...speaker, lines: found.size }, [...found].map(([k, f]) => ({ key: k, json: readFileSync(f, 'utf8'), mp3: readFileSync(f.replace(/json$/, 'mp3')) })))), lines: found.size, by: speaker.by };
  } else if (same && was.voice) d.voice = was.voice;
  demos.set(m.id, d);
  console.log(`${m.id} ${m.version}：${d.scripts.length} 个脚本，${(d.pack.size / 1e6).toFixed(2)} MB${d.voice ? `，录音 ${d.voice.lines} 段 ${(d.voice.size / 1e6).toFixed(1)} MB` : ''}`);
}
const catalog = { folder: addressMark(address), serial: before.serial + 1, at: new Date().toISOString(), demos: [...demos.values()] }, text = sealCatalog(catalog, key);
openCatalog(text, address, pub);
writeFileSync(join(out, 'index.json'), text);
console.log(`第 ${catalog.serial} 版目录，共 ${demos.size} 个演示。要上传：\n${[...made, 'index.json'].join('\n')}`);
