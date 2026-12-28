// How long a customer waits for an answer, and on what: loading the models, searching, asking for other wordings, the large model.
//
//   node tests/eval/latency.ts <knowledge.db of the app> [question …]
//
// Works on a copy of the file. Environment: SMARTPRESALES_MODELS, LLM_BASE_URL, LLM_API_KEY, LLM_MODEL. Takes about a minute.
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { createLlm } from '../../packages/core/src/llm/client.ts';
import type { LlmClient } from '../../packages/core/src/llm/types.ts';
import { QaFileSchema } from '../../packages/core/src/pack/schema.ts';
import { createAnswerer, createLocalModels, openKnowledgeBase } from '../../packages/core/src/rag/index.ts';

const [file, ...asked] = process.argv.slice(2);
if (!file || !existsSync(file)) { console.error('用法：node tests/eval/latency.ts <knowledge.db> [问题 …]'); process.exit(2); }
const root = join(import.meta.dirname, '../..'), env = process.env, dir = mkdtempSync(join(tmpdir(), 'sp-latency-'));
for (const x of ['', '-wal']) if (existsSync(file + x)) copyFileSync(file + x, join(dir, 'kb.db' + x));
const yaml = createRequire(join(root, 'packages/core/package.json'))('yaml') as { parse(text: string): unknown };
const qa = QaFileSchema.parse(yaml.parse(readFileSync(join(root, 'packs/smartmom/qa.yaml'), 'utf8')));

let t0 = 0, notes: string[] = [];
const since = () => `${((performance.now() - t0) / 1000).toFixed(1)}`;
async function timed<T>(name: string, f: () => Promise<T>): Promise<T> {
  const t = performance.now();
  try { return await f(); } finally { notes.push(`${name} ${Math.round(performance.now() - t)}`); }
}

const base = createLlm({ provider: 'relay', baseUrl: env.LLM_BASE_URL!, apiKey: env.LLM_API_KEY!, model: env.LLM_MODEL! });
const llm: LlmClient = {
  ...base, id: base.id,
  chat(messages, o = {}) {
    const t = performance.now(); let first = 0;
    const size = messages.reduce((n, m) => n + (typeof m.content === 'string' ? m.content.length : 0), 0);
    return base.chat(messages, { ...o, ...(o.onDelta ? { onDelta: (s: string) => { first ||= performance.now() - t; o.onDelta!(s); } } : {}) })
      .finally(() => notes.push(`模型(${size}字)${first ? ` 首字 ${Math.round(first)}` : ''} 共 ${Math.round(performance.now() - t)}`));
  },
};
const models = createLocalModels({ workerPath: join(root, 'packages/core/src/workers/embed-worker.ts'), embedDir: join(env.SMARTPRESALES_MODELS!, 'bge-small-zh-v1.5'), rerankDir: join(env.SMARTPRESALES_MODELS!, 'bge-reranker-base') });
const kb = openKnowledgeBase({ file: join(dir, 'kb.db'), log: (s: string) => console.log('  ', s) });
kb.setEmbedder({ ...models.embedder!, embed: (...a) => timed(`向量×${a[0].length}`, () => models.embedder!.embed(...a)) });
kb.setReranker({ ...models.reranker!, rerank: (...a) => timed(`重排×${a[1].length}`, () => models.reranker!.rerank(...a)) });
console.log('资料', JSON.stringify(kb.stats()));

const answerer = createAnswerer({ kb, llm });
const list = asked.length ? asked : ['设备数据能自动采集吗？', '首件检验没通过还能继续生产吗？', '工单可以拆分吗？', '能不能预测明天的股价？', '停机原因怎么统计？', '支持批次追溯吗？'];
for (const [i, q] of list.entries()) {
  t0 = performance.now(); notes = []; let said = '';
  const a = await answerer.ask(q, { qa, productName: '智能 MOM', onSentence: () => { said ||= since(); } });
  console.log(`${i ? '' : '（冷启动）'}${q}\n   ${a.kind} 第一句 ${said}s 总 ${since()}s ${JSON.stringify(a.ms)}\n   ${notes.join('；')}`);
}
kb.close(); models.close();
rmSync(dir, { recursive: true, force: true });
