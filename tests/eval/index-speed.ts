// How long the first indexing of a pack takes, and where the time goes:  node tests/eval/index-speed.ts [pack] [files]
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPack } from '../../packages/core/src/pack/load.ts';
import { openKnowledgeBase } from '../../packages/core/src/rag/index.ts';
import { createLocalModels } from '../../packages/core/src/rag/models/local.ts';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url))), [id = 'smartmom', n = '6'] = process.argv.slice(2);
const { pack } = await loadPack(join(root, 'packs', id)), files = pack.knowledge.slice(0, Number(n)), dir = mkdtempSync(join(tmpdir(), 'sp-index-'));
const models = createLocalModels({ embedDir: join(process.env.SMARTPRESALES_MODELS!, 'bge-small-zh-v1.5'), workerPath: join(root, 'packages/core/src/workers/embed-worker.ts') }), real = models.embedder!;
let inModel = 0, texts = 0, calls = 0, chars = 0;
const timed = { ...real, id: real.id, dim: real.dim, embed: async (t: string[], k: 'query' | 'passage', s?: AbortSignal) => { const at = performance.now(); try { return await real.embed(t, k, s); } finally { inModel += performance.now() - at; texts += t.length; chars += t.join('').length; calls++; } } };
for (const [name, embedder] of [['只建关键词索引', null], ['加上向量', timed]] as const) {
  const kb = openKnowledgeBase({ file: join(dir, `${name}.db`), embedder: embedder as never, reranker: null } as never), at = performance.now();
  await kb.add(files.map((path) => ({ kind: 'file', path, origin: `pack:${id}` }))); const s = kb.stats();
  console.log(`${name}：${files.length} 份，${s.chunks} 段，${((performance.now() - at) / 1000).toFixed(1)} 秒`); await kb.close();
}
console.log(`模型 ${(inModel / 1000).toFixed(1)} 秒，${calls} 批，${texts} 段，平均 ${Math.round(chars / texts)} 字，每秒 ${(texts / inModel * 1000).toFixed(1)} 段`);
await models.close?.(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); process.exit(0);
