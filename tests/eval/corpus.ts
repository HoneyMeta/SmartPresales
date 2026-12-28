// The evaluation corpus: SmartMOM v2.0.4 as shipped (github.com/HoneyMeta/SmartMOM). Nothing is copied into this repository.
//   SMARTMOM_DIR  a clone of that tag
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { SourceInput } from '../../packages/core/src/rag/types.ts';

export const SMARTMOM_DIR = process.env.SMARTMOM_DIR ?? '../SmartMOM';

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));

export function corpus(root = SMARTMOM_DIR): SourceInput[] {
  if (!existsSync(join(root, 'README.md'))) throw new Error(`找不到 SmartMOM 仓库：${root}（用环境变量 SMARTMOM_DIR 指定）`);
  const out: SourceInput[] = [{ kind: 'file', path: join(root, 'README.md'), title: 'SmartMOM 说明' }];
  const docs = [...readdirSync(join(root, 'docs')).filter((f) => f.endsWith('.md')).map((f) => join(root, 'docs', f)), ...files(join(root, 'docs/实施模板')), ...files(join(root, 'docs/接入规范')).filter((f) => !f.endsWith('.py'))];
  for (const path of docs) out.push({ kind: 'file', path, title: relative(join(root, 'docs'), path).replace(/\\/g, '/') });

  // one short section per page, named by its address: that is all the file has
  const pages = JSON.parse(readFileSync(join(root, 'smartmom/present/pages.json'), 'utf8')) as Record<string, { do?: string; more?: string }>;
  out.push({ kind: 'text', id: 'pages', title: '页面说明', text: Object.entries(pages).map(([route, p]) => `## ${route}\n\n${p.do ?? ''}${p.more ? `\n\n要点：${p.more}` : ''}`).join('\n\n') });

  type Step = { title: string; route?: string; say?: string; points?: (string | { text: string })[] };
  const nar = JSON.parse(readFileSync(join(root, 'smartmom/present/narration.json'), 'utf8')) as { main: { title: string; chapters: { title: string; steps: Step[] }[] } };
  out.push({
    kind: 'text', id: 'narration', title: '主线讲解词',
    text: nar.main.chapters.map((c) => `## ${c.title}\n\n${c.steps.map((s) => `### ${s.title}\n\n${(s.say ?? '').replace(/这一页在 \{loc\}。|，在 \{loc\}|页面在 \{loc\}。/g, '')}\n\n${(s.points ?? []).map((p) => `- ${typeof p === 'string' ? p : p.text}`).join('\n')}`).join('\n\n')}`).join('\n\n'),
  });
  return out;
}
