// A pack that came with the program is copied once and then belongs to the user. As long as nobody has changed the copy, a newer edition
// of the program may put its own in the place of it; a changed copy stays, and the settings offer the update.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, readdir, readFile, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { replaceFile } from '@smartpresales/core/files';

/** Marks of editions that were copied before the program noted them itself. */
const EARLIER: Record<string, string[]> = { 'smartmom-prec': ['d812abd11e3236f2342428a161475ed9a633f1dc7e37b0ab94e4043913b086d0', 'ba78bdcdc83c338c3de5f5997361e54e351864fed67f8546583bf8a5ce7cdf9b'] };

async function filesIn(dir: string, at = ''): Promise<string[]> {
  const out: string[] = [];
  for (const f of await readdir(join(dir, at), { withFileTypes: true })) { const p = at ? `${at}/${f.name}` : f.name; if (f.isDirectory()) out.push(...await filesIn(dir, p)); else out.push(p); }
  return out;
}
// names with a dot in front are not read as packs
const beside = (dest: string, what: string) => join(dirname(dest), `.${basename(dest)}.${what}`);
/** The same for the same content, whatever the line ends. */
export async function packMark(dir: string): Promise<string> {
  const h = createHash('sha256');
  for (const f of (await filesIn(dir)).sort()) h.update(f).update('\0').update((await readFile(join(dir, f), 'latin1')).replaceAll('\r\n', '\n'), 'latin1').update('\0');
  return h.digest('hex');
}
/** Replaces a copy nobody has changed. Returns the mark of what is there now, or null when it was left alone. */
export async function renewCopy(id: string, src: string, dest: string, noted?: string): Promise<string | null> {
  const mine = await packMark(dest); if (mine !== noted && !EARLIER[id]?.includes(mine)) return null;
  const next = beside(dest, 'new'), old = beside(dest, 'old');
  for (const d of [next, old]) await rm(d, { recursive: true, force: true });
  await cp(src, next, { recursive: true });
  await replaceFile(dest, old);
  try { await replaceFile(next, dest); } catch (e) { await replaceFile(old, dest); throw e; }
  await rm(old, { recursive: true, force: true }).catch(() => {});
  return packMark(dest);
}
/** Puts a pack where there is none yet. */
export async function newCopy(src: string, dest: string): Promise<string> {
  const next = beside(dest, 'new'); await rm(next, { recursive: true, force: true });
  await cp(src, next, { recursive: true }); await replaceFile(next, dest);
  return packMark(dest);
}
/** What somebody added to a pack: files the new edition does not have and the program did not bring either. */
export async function addedFiles(mine: string, src: string, shipped: string): Promise<string[]> {
  const text = async (f: string) => (await readFile(f, 'latin1')).replaceAll('\r\n', '\n'), out: string[] = [];
  for (const f of await filesIn(mine)) {
    if (!/^(scripts|knowledge|assets|checklists)\//.test(f) || existsSync(join(src, f))) continue;
    if (!existsSync(join(shipped, f)) || (await text(join(shipped, f))) !== (await text(join(mine, f)))) out.push(f);
  }
  return out;
}
/** Replaces a copy that was changed here. It is kept whole beside the new one as `<id>.<time>.bak`. `fill` completes the new one before anything is moved. */
export async function replaceCopy(src: string, dest: string, fill: (next: string) => Promise<void>): Promise<void> {
  const next = beside(dest, 'new'), bak = `${dest}.${new Date().toISOString().replace(/\D/g, '')}.bak`;
  await rm(next, { recursive: true, force: true }); await cp(src, next, { recursive: true });
  try { await fill(next); await replaceFile(dest, bak); } catch (e) { await rm(next, { recursive: true, force: true }).catch(() => {}); throw e; }
  try { await replaceFile(next, dest); } catch (e) { await replaceFile(bak, dest); throw e; }
}
