// Publishing for the web edition: one video per script with chapters and subtitles, plus the product pack so the site
// can answer questions. Either a folder to copy to the server, or an upload with the site's administration token.
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { shell } from 'electron';
import { exportPack } from '@smartpresales/core/pack/load';
import type { DemoMeta, Lead } from '@smartpresales/core/site/types';
import type { VideoHeight } from '../shared/encoder.ts';
import { exportVideo } from './exporter.ts';
import type { Runtime } from './runtime.ts';
import { dataDir } from './store.ts';

export interface SiteOptions { packId: string; scriptIds: string[]; height: VideoHeight }
export interface SiteBuild { dir: string; demos: DemoMeta[]; reused: number; problems: string[] }

export async function buildSite(rt: Runtime, o: SiteOptions, show = true): Promise<SiteBuild> {
  const pack = rt.packs.get(o.packId), root = join(dataDir(), 'site'), dir = join(root, 'demos', o.packId), demos: DemoMeta[] = [], problems: string[] = []; let reused = 0;
  if (!o.scriptIds.length) throw new Error('请先选择要发布的脚本');
  await mkdir(dir, { recursive: true });
  for (const id of o.scriptIds) {
    const s = pack.scripts.find((x) => x.id === id); if (!s) throw new Error(`脚本不存在：${id}`);
    // filming takes as long as the demo, so an unchanged script is not filmed again
    const source = createHash('sha256').update(JSON.stringify([1, s, rt.settings.voice.script, o.height, pack.manifest.pronunciations])).digest('hex').slice(0, 24), file = join(dir, id);
    const old = await readFile(file + '.json', 'utf8').then((t) => JSON.parse(t) as DemoMeta, () => null);
    if (old?.source === source && existsSync(file + '.mp4')) { demos.push(old); reused++; continue; }
    const v = await exportVideo(rt, { packId: o.packId, scriptId: id, height: o.height, subtitles: false, srt: false, out: file + '.mp4' });
    problems.push(...v.problems.map((p) => `${s.title}：${p}`));
    const meta: DemoMeta = { packId: o.packId, scriptId: id, title: s.title, desc: s.desc, audience: s.audience, ms: v.ms, width: v.width, height: v.height, chapters: v.chapters, cues: v.cues, source, updatedAt: Date.now() };
    if (v.poster) await writeFile(file + '.jpg', v.poster);
    await writeFile(file + '.json', JSON.stringify(meta)); demos.push(meta);
  }
  await mkdir(join(root, 'packs'), { recursive: true });
  await writeFile(join(root, 'packs', `${o.packId}.spack`), await exportPack(pack.dir));
  if (show) await shell.openPath(root);
  return { dir: root, demos, reused, problems };
}

function site(rt: Runtime) {
  const url = rt.settings.site.url.trim().replace(/\/+$/, ''), token = rt.store.secret('site:token');
  if (!/^https?:\/\//.test(url)) throw new Error('请先填写网站地址'); if (!token) throw new Error('请先填写网站的管理口令');
  return async (method: string, path: string, body?: BodyInit, size?: number) => {
    const r = await fetch(url + path, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/octet-stream' } : {}), ...(size ? { 'content-length': String(size) } : {}) }, body, ...(body ? { duplex: 'half' } : {}) } as RequestInit).catch(() => { throw new Error(`连不上网站 ${url}`); });
    if (r.status === 401) throw new Error('管理口令不对'); if (!r.ok) throw new Error(`网站返回 ${r.status}：${(await r.text()).slice(0, 200)}`);
    return r;
  };
}
export async function uploadSite(rt: Runtime, o: SiteOptions): Promise<SiteBuild> {
  const send = site(rt); await send('GET', '/api/admin/ping');  // a wrong token is better found out before an hour of filming
  const b = await buildSite(rt, o, false);
  await rt.tasks.run('upload', '上传到网站', async (t) => {
    const files = [{ path: `/api/admin/packs/${o.packId}`, file: join(b.dir, 'packs', `${o.packId}.spack`) }, ...b.demos.flatMap((d) => ['mp4', 'jpg', 'json'].map((x) => ({ path: `/api/admin/demos/${o.packId}/${d.scriptId}.${x}`, file: join(b.dir, 'demos', o.packId, `${d.scriptId}.${x}`) })))].filter((f) => existsSync(f.file));
    for (const [i, f] of files.entries()) { if (t.signal.aborted) return; t.progress(i, files.length, f.path.split('/').pop()); await send('PUT', f.path, Readable.toWeb(createReadStream(f.file)) as unknown as BodyInit, (await stat(f.file)).size); }
    t.progress(files.length, files.length);
  });
  return b;
}
export async function siteLeads(rt: Runtime): Promise<Lead[]> { return (await (await site(rt)('GET', '/api/admin/leads')).json()) as Lead[]; }
export async function removeSiteLead(rt: Runtime, id: string) { await site(rt)('DELETE', `/api/admin/leads/${encodeURIComponent(id)}`); }
