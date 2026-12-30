// Models that run on this computer, and their download: several mirrors, resumed after an interruption, checked by SHA-256.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { once } from 'node:events';
import { replaceFile } from '../files.ts';
import { CATALOG } from './catalog-data.ts';

export interface ModelFile { path: string; size: number; sha256: string; urls: string[] }
export interface LocalModel {
  id: string; kind: 'embed' | 'rerank' | 'asr' | 'tts'; name: string; note: string; license: string;
  /** folder under the models directory */
  dir: string;
  files: ModelFile[];
  voices?: { id: number; name: string; gender: 'female' | 'male' }[];
  /** installed by the welcome page unless the user says no */
  recommended?: boolean;
}
export { CATALOG };
export const modelOf = (id: string) => CATALOG.find((m) => m.id === id);
export const sizeOf = (m: LocalModel) => m.files.reduce((n, f) => n + f.size, 0);

/** Complete = every file has its full size. The hash was checked when it was downloaded. */
export async function installed(root: string, m: LocalModel): Promise<boolean> {
  for (const f of m.files) if ((await stat(join(root, m.dir, f.path)).catch(() => null))?.size !== f.size) return false;
  return true;
}

async function hashOf(file: string) { const h = createHash('sha256'); for await (const c of createReadStream(file)) h.update(c as Buffer); return h.digest('hex'); }

export interface DownloadProgress { model: string; file: string; done: number; total: number; bytesPerSecond: number; source: string }
export async function downloadModel(root: string, m: LocalModel, opts: { onProgress?: (p: DownloadProgress) => void; signal?: AbortSignal; fetchFn?: typeof fetch } = {}): Promise<void> {
  const total = sizeOf(m), f = opts.fetchFn ?? fetch; let before = 0;
  for (const file of m.files) {
    const dest = join(root, m.dir, file.path), part = dest + '.part';
    if ((await stat(dest).catch(() => null))?.size === file.size) { before += file.size; continue; }
    await mkdir(dirname(dest), { recursive: true });
    let last: Error | undefined;
    // each mirror twice: a dropped connection picks up where it stopped
    for (const url of [...file.urls, ...file.urls]) {
      if (opts.signal?.aborted) throw new Error('已取消');
      try { await fetchPart(f, url, part, file, (n, speed) => opts.onProgress?.({ model: m.id, file: file.path, done: before + n, total, bytesPerSecond: speed, source: new URL(url).host }), opts.signal); last = undefined; break; }
      catch (e) { if (opts.signal?.aborted) throw new Error('已取消'); last = e as Error; }
    }
    if (last) throw new Error(`下载失败：${file.path}（${last.message}）`);
    await replaceFile(part, dest);
    before += file.size;
  }
  await writeFile(join(root, m.dir, 'model.json'), JSON.stringify({ id: m.id, name: m.name, license: m.license }, null, 2));
}

/** Fetches into `part`, going on where an earlier attempt stopped, and refuses what does not have the expected size and hash. */
export async function fetchPart(f: typeof fetch, url: string, part: string, file: { size: number; sha256: string }, progress: (n: number, speed: number) => void, signal?: AbortSignal) {
  let have = (await stat(part).catch(() => null))?.size ?? 0;
  if (have > file.size) { await rm(part); have = 0; }
  if (have < file.size) {
    const stall = new AbortController(); let timer = setTimeout(() => stall.abort(new Error('太久没有数据')), 30000);
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => stall.abort(new Error('太久没有数据')), 30000); };
    try {
      const res = await f(url, { headers: have ? { range: `bytes=${have}-` } : {}, signal: signal ? AbortSignal.any([signal, stall.signal]) : stall.signal });
      if (!res.ok) throw new Error(`服务器返回 ${res.status}`);
      if (have && res.status !== 206) have = 0;                 // this mirror cannot resume
      const out = createWriteStream(part, { flags: have ? 'a' : 'w' }); let n = have, mark = Date.now(), at = have, speed = 0;
      try {
        for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
          alive(); n += c.length;
          if (n > file.size) throw new Error('文件大小不对');
          if (!out.write(c)) await once(out, 'drain');
          const now = Date.now(); if (now - mark > 400) { speed = ((n - at) / (now - mark)) * 1000; mark = now; at = n; progress(n, speed); }
        }
      } finally { out.end(); await once(out, 'close'); }
      if (n !== file.size) throw new Error('连接中断');
    } finally { clearTimeout(timer); }
  }
  if ((await hashOf(part)) !== file.sha256) { await rm(part, { force: true }); throw new Error('校验不一致，已丢弃'); }
  progress(file.size, 0);
}

export async function removeModel(root: string, m: LocalModel) { if (existsSync(join(root, m.dir, 'model.json')) || (await installed(root, m))) await rm(join(root, m.dir), { recursive: true, force: true }); }
export const readModelNote = (root: string, m: LocalModel) => readFile(join(root, m.dir, 'model.json'), 'utf8').then(JSON.parse, () => null);
