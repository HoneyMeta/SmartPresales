// Remembers every wording of the prepared answers that ever came with the program, so that after an update the program can tell what
// somebody changed on their own computer from what is merely old. Part of `pnpm run dist`; marks only, and none is ever dropped.
//
//   node tools/earlier-answers.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { shippedMarks } from '../apps/desktop/src/main/prepared-answers.ts';
import { QaFileSchema } from '../packages/core/src/pack/schema.ts';

const root = fileURLToPath(new URL('..', import.meta.url)), file = join(root, 'apps/desktop/src/main/earlier-answers.json');
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] });
const known = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}, out = {};
for (const id of readdirSync(join(root, 'packs')).sort()) {
  const path = `packs/${id}/qa.yaml`; if (!existsSync(join(root, path))) continue;
  // oldest first; a copy of the source without its history adds the present one to what is known
  let commits = []; try { commits = git('log', '--reverse', '--format=%h', '--', path).split('\n').filter(Boolean); } catch { /* no history here */ }
  const texts = new Set(commits.map((c) => { try { return git('show', `${c}:${path}`); } catch { return ''; } })); texts.add(readFileSync(join(root, path), 'utf8'));
  const editions = [...texts].flatMap((t) => { const r = QaFileSchema.safeParse(parse(t) ?? {}); return t && r.success ? [r.data] : []; });
  out[id] = shippedMarks(editions, known[id]);
  console.log(`${id}：${editions.length} 版，${Object.keys(out[id].answers).length} 条`);
}
writeFileSync(file, JSON.stringify({ ...known, ...out }, null, 1) + '\n');
