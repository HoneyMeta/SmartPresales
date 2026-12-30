// Demos that are fetched one at a time instead of coming with the program: a signed list, the packs themselves and recordings of the
// narration. tools/demos.mjs makes them, apps/desktop/src/main/demos.ts fetches them.
import { createHash, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import JSZip from 'jszip';
import { z } from 'zod';
import { replaceFile } from '../files.ts';

const PREFIX = 'smartpresales-demos-1\n';
const FileSchema = z.object({ file: z.string().regex(/^[\w-][\w.-]*$/), size: z.number().int().positive(), sha256: z.string().regex(/^[0-9a-f]{64}$/) });
export type DemoFile = z.output<typeof FileSchema>;
const plain = z.string().regex(/^\d+\.\d+\.\d+$/);
const DemoSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/), name: z.string(), desc: z.string().default(''), version: plain,
  /** oldest version of the program that can read the pack */
  app: plain,
  notes: z.string().default(''),
  scripts: z.array(z.object({ title: z.string(), minutes: z.number(), steps: z.number() })),
  /** packMark of the content: the same version never has two contents */
  mark: z.string(),
  pack: FileSchema,
  /** `lines`: how many recorded; `by`: whose voice, as shown to the user */
  voice: FileSchema.extend({ lines: z.number().int(), by: z.string() }).optional(),
});
export type DemoEntry = z.output<typeof DemoSchema>;
const CatalogSchema = z.object({
  /** addressMark of the folder it was made for: the list of one folder is worth nothing in another */
  folder: z.string(),
  /** goes up with every edition, so that an old list cannot be handed out again */
  serial: z.number().int().positive(),
  at: z.string(),
  demos: z.array(DemoSchema).max(500),
});
export type Catalog = z.output<typeof CatalogSchema>;

export const addressMark = (folder: string) => createHash('sha256').update(folder.replace(/\/+$/, '')).digest('hex');
/** The list is signed as the text it is sent as, so nothing in it can be left out of the signature. */
export function sealCatalog(c: Catalog, key: KeyObject): string {
  const list = JSON.stringify(CatalogSchema.parse(c));
  return JSON.stringify({ list, signature: sign(null, Buffer.from(PREFIX + list), key).toString('base64') });
}
/** @param key the public half, as base64 of its DER form */
export function openCatalog(text: string, folder: string, key: string): Catalog {
  let c: Catalog;
  try {
    const x = JSON.parse(text) as { list: string; signature: string };
    if (!verify(null, Buffer.from(PREFIX + x.list), createPublicKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' }), Buffer.from(x.signature, 'base64'))) throw new Error('signature');
    c = CatalogSchema.parse(JSON.parse(x.list));
  } catch { throw new Error('演示目录没有通过核对，没有使用'); }
  if (c.folder !== addressMark(folder)) throw new Error('演示目录不是给这个版本用的，没有使用');
  return c;
}

/** Which engine spoke the recordings: they are kept under the same keys as clips made on this computer, see SpeechService. */
export interface VoiceInfo { v: 1; id: string; signature: string; inlinePinyin?: boolean; by: string; lines: number; /** sha256 of the file it came in */ from?: string }
const CLIP = /^[0-9a-f]{40}\.(json|mp3)$/, MAX_CLIPS = 8000, MAX_BYTES = 600 * 1024 * 1024;

export async function packVoice(info: VoiceInfo, clips: { key: string; json: string; mp3: Uint8Array }[]): Promise<Uint8Array> {
  const zip = new JSZip(), date = new Date(0);                  // the same clips give the same file
  zip.file('voice.json', JSON.stringify(info), { date });
  for (const c of [...clips].sort((a, b) => (a.key < b.key ? -1 : 1))) { zip.file(`${c.key}.json`, c.json, { date }); zip.file(`${c.key}.mp3`, c.mp3, { date }); }
  return zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
}
/** Unpacks into `dir`; what was there before stays until everything new is complete. */
export async function unpackVoice(data: Uint8Array, dir: string, from?: string): Promise<VoiceInfo> {
  const zip = await JSZip.loadAsync(data).catch(() => { throw new Error('录音文件损坏'); }), files = Object.values(zip.files).filter((f) => !f.dir && CLIP.test(f.name));
  const info = JSON.parse((await zip.file('voice.json')?.async('string')) ?? 'null') as VoiceInfo | null;
  if (info?.v !== 1 || !info.id || typeof info.signature !== 'string') throw new Error('录音文件的格式不认识，请先更新客户端');
  if (files.length > MAX_CLIPS * 2) throw new Error('录音文件太大');
  // names with a dot in front are not read
  const next = join(dirname(dir), `.${basename(dir)}.new`), old = join(dirname(dir), `.${basename(dir)}.old`); let bytes = 0;
  for (const d of [next, old]) await rm(d, { recursive: true, force: true });
  await mkdir(next, { recursive: true });
  try {
    for (const f of files) { const b = await f.async('uint8array'); if ((bytes += b.length) > MAX_BYTES) throw new Error('录音文件太大'); await writeFile(join(next, f.name), b); }
    await writeFile(join(next, 'voice.json'), JSON.stringify({ ...info, from }));
    const had = existsSync(dir); if (had) await replaceFile(dir, old);
    try { await replaceFile(next, dir); } catch (e) { if (had) await replaceFile(old, dir); throw e; }
  } finally { for (const d of [next, old]) await rm(d, { recursive: true, force: true }).catch(() => {}); }
  return info;
}
export const readVoice = (dir: string): Promise<VoiceInfo | null> => readFile(join(dir, 'voice.json'), 'utf8').then((s) => { const x = JSON.parse(s) as VoiceInfo; return x.v === 1 ? x : null; }).catch(() => null);
