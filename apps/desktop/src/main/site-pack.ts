import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { loadPack } from '@smartpresales/core/pack/load';
import type { DemoScript, Pack } from '@smartpresales/core/pack/schema';
import type { Assignment } from './workspace.ts';
import type { LoadedPack } from './packs.ts';

// Private resources live outside the redistributable client. Only mount the folder named for the authorized site.
export async function sitePack(root: string, a: Assignment): Promise<{ loaded: LoadedPack; film?: string } | null> {
  const config = join(root, 'site-packs.json');
  if (!existsSync(config)) return null;
  const paths = JSON.parse(await readFile(config, 'utf8')) as Record<string, { directory: string; film?: string }>;
  const hit = paths[a.siteId];
  if (!hit || !isAbsolute(hit.directory)) return null;
  const loaded = await loadPack(hit.directory);
  if (loaded.pack.manifest.id !== a.pack) throw new Error('当前站点的专属产品包编号不符');
  const film = hit.film && isAbsolute(hit.film) && /\.mp4$/i.test(hit.film) && existsSync(hit.film) ? hit.film : undefined;
  return { loaded, film };
}

function browseOnly(script: DemoScript) {
  const safe = (a: DemoScript['sections'][number]['steps'][number]['actions'][number]) =>
    !a.writes && (['wait', 'highlight', 'unhighlight', 'scroll'].includes(a.do) ||
      (a.do === 'goto' && /^\/(?![\\/]|k\/)/i.test(a.url)));
  return script.sections.every(s => !s.enter?.url?.match(/^(?!\/(?![\\/]|k\/))/i) && (s.enter?.actions ?? []).every(safe) &&
    s.steps.every(t => t.actions.every(safe) && !t.points.some(p => p.click)));
}

/** Scripts that change data are not offered on a customer's site. The exception is a script written for practice, at the one address its
 *  pack names for that. */
export function forSite(pack: Pack, dedicated: boolean, site = ''): Pack {
  const own = pack.manifest.practiceSite, practice = !!own && !!site && new URL(own).origin === new URL(site).origin;
  const scripts = pack.scripts.filter(s => dedicated ? browseOnly(s) : (practice && s.practice) || s.sections.every(section =>
    !section.enter?.actions?.some(a => a.writes) && section.steps.every(t => !t.actions.some(a => a.writes))));
  return { ...pack, scripts, manifest: { ...pack.manifest, hosts: [], reset: undefined, mcp: undefined } };
}
