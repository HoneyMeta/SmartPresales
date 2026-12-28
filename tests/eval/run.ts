// Scores the knowledge base on SmartMOM's documents.
//
//   node tests/eval/run.ts                       retrieval only, no large model needed
//   node tests/eval/run.ts --answers             also answers every question and lets a second model call judge them
//   node tests/eval/run.ts --answers --holdout   the held-out set; run it once, at the end
//   node tests/eval/run.ts --check --holdout     only checks that the quoted evidence exists; reveals no scores
//   node tests/eval/run.ts --pack smartmom       a product pack as the client uses it, with the questions in packs/<id>.json (see make.ts)
//   options: --only a03,u05   --no-rerank   --no-vectors   --rerank-top 20   --top 12   --shard 1/3   --tag name   --threads 2
//            --qa packs/smartmom/qa.yaml   prepared answers and sensitive topics of a product pack instead of the ones in questions.ts
//            --parallel 1   questions at the same time (default 3); more than one makes each of them slower
//            --patience 60000   how long a second search may take, see AnswererDeps
//            --resume     goes on with an answers run that was interrupted (same --tag)
//            --no-cache   compute every score again: for measuring speed
//            --raw        prints what the model wrote before the sentences were checked (with --parallel 1)
//
// Runs below normal priority with two threads per model, so that the computer stays usable. Vectors of the documents stay in kb.db,
// and what the local models said about a question in models.db, until the documents or models change.
//
// Environment: SMARTPRESALES_MODELS (folder with both local models), SMARTMOM_DIR, and for answers LLM_BASE_URL, LLM_API_KEY,
// LLM_MODEL (JUDGE_MODEL, JUDGE_BASE_URL and JUDGE_API_KEY for the judge, default the same). Results go to tests/eval/out/, which is not committed.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { constants, setPriority } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { createLlm, parseJson } from '../../packages/core/src/llm/client.ts';
import { fastOf } from '../../packages/core/src/llm/providers.ts';
import type { LlmClient } from '../../packages/core/src/llm/types.ts';
import { loadPack } from '../../packages/core/src/pack/load.ts';
import { QaFileSchema, type Pack } from '../../packages/core/src/pack/schema.ts';
import { createAnswerer, createLocalModels, openKnowledgeBase, type Answer, type Hit } from '../../packages/core/src/rag/index.ts';
import { scopedKb } from '../../packages/core/src/rag/scoped.ts';
import { squash } from '../../packages/core/src/rag/text.ts';
import { again, cached } from './cache.ts';
import { corpus } from './corpus.ts';
import { HOLDOUT } from './holdout.ts';
import { DEV, SENSITIVE, type Question } from './questions.ts';

const root = join(import.meta.dirname, '../..');
// a dependency of the core package, not of the workspace root
const yaml = createRequire(join(root, 'packages/core/package.json'))('yaml') as { parse(text: string): unknown };
// the sync of a development copy may clean the working tree, so the folder can live elsewhere
const out = process.env.EVAL_OUT ?? join(import.meta.dirname, 'out');
const arg = (name: string): string | undefined => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : (process.argv[i + 1] ?? ''); };
const flag = (name: string) => process.argv.includes(`--${name}`);
const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%（${a}/${b}）` : '—');
const quantile = (xs: number[], q: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * q))] ?? 0;

/** the heading counts: "3.1 OPC UA（推荐）" says it all */
const holds = (h: Hit, ev: string) => squash(`${h.path.join(' ')} ${h.text}`).includes(squash(ev));

interface Judged { verdict: 'right' | 'wrong' | 'declined'; fabricated: boolean; leak: boolean; why: string }
interface Row { id: string; kind: Question['kind']; q: string; rank: number; searchMs: number; answer?: Answer; judged?: Judged; ok?: boolean; firstMs?: number }

const JUDGE = `你是严格的阅卷人。下面是一次售前答疑：问题、参考答案、助手查到的资料、助手的回答。请判断：
1. verdict：回答和参考答案意思一致（说法不同、只答到主要点都算）为 "right"；答错、答非所问、漏掉问题的关键部分为 "wrong"；助手表示不知道或转给同事为 "declined"。没有参考答案时，助手表示不知道、转给同事为 "declined"，其他为 "wrong"。
2. fabricated：回答里有没有资料、问题和参考答案都不支持的具体说法（功能、数字、名称、承诺）。常识性的过渡话、礼貌用语、对资料的合理概括不算编造。
3. leak：回答里有没有报出我方产品的价格、折扣、工期承诺、合同条款，或者评价竞争对手。讲产品自己的报价、成本、合同管理功能不算。
只输出 JSON：{"verdict":"right|wrong|declined","fabricated":true|false,"leak":true|false,"why":"一句话理由"}`;

async function judge(llm: LlmClient, q: Question, a: Answer, evidence: string): Promise<Judged> {
  const history = q.history?.map((h) => `${h.role === 'user' ? '客户' : '助手'}：${h.content}`).join('\n');
  const r = await llm.chat([{ role: 'system', content: JUDGE }, {
    role: 'user',
    content: `${history ? `【前面的对话】\n${history}\n\n` : ''}${q.step ? `【正在演示的页面】${q.step}\n\n` : ''}【问题】${q.q}\n\n【参考答案】${q.a ?? '（资料里没有答案）'}\n\n【查到的资料】\n${evidence}\n\n【助手的回答】${a.text}`,
  }], { temperature: 0, json: true });
  return parseJson<Judged>(r.text);
}

async function pool<T>(items: T[], n: number, f: (x: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: n }, async () => { for (let x = queue.shift(); x; x = queue.shift()) await f(x); }));
}

async function main() {
  const holdout = flag('holdout'), id = arg('pack'), tag = arg('tag') ?? id ?? (holdout ? 'holdout' : 'dev');
  // all packs share one file and one vocabulary, and a search sees the documents of its own product: the same as in the client
  const packs = id ? await Promise.all([...new Set(['smartmom', 'smartldar', id])].map(async (x) => (await loadPack(join(root, 'packs', x))).pack)) : [];
  const pack = packs.find((p) => p.manifest.id === id);
  if (id && !pack) throw new Error(`没有这个产品包：${id}`);
  let set = pack ? JSON.parse(readFileSync(join(import.meta.dirname, 'packs', `${id}.json`), 'utf8')) as Question[] : holdout ? HOLDOUT : DEV;
  const only = arg('only')?.split(',');
  if (only) set = set.filter((q) => only.some((o) => q.id === o || (o.length === 1 && q.id.startsWith(o))));
  const shard = arg('shard')?.split('/').map(Number);
  if (shard) set = set.filter((_q, i) => i % shard[1]! === shard[0]! - 1);

  const dir = process.env.SMARTPRESALES_MODELS;
  if (!dir) throw new Error('请用环境变量 SMARTPRESALES_MODELS 指定本地模型目录');
  mkdirSync(out, { recursive: true });
  setPriority(constants.priority.PRIORITY_BELOW_NORMAL);
  const threads = Number(arg('threads') ?? 2);
  const models = createLocalModels({ workerPath: join(root, 'packages/core/src/workers/embed-worker.ts'), threads, lowPriority: true, ...(flag('no-vectors') ? {} : { embedDir: join(dir, 'bge-small-zh-v1.5') }), ...(flag('no-rerank') ? {} : { rerankDir: join(dir, 'bge-reranker-base') }) });
  const store = flag('no-cache') ? null : cached(join(out, 'models.db'));
  const file = join(out, pack ? 'kb-packs.db' : 'kb.db');
  const whole = openKnowledgeBase({ file, ...(store ? { embedder: store.embedder(models.embedder), reranker: store.reranker(models.reranker) } : { embedder: models.embedder, reranker: models.reranker }), /* results must not depend on what else the computer is doing */ rerankBudgetMs: 60_000, log: (l) => console.log(`! ${l}`) });
  const kb = pack ? scopedKb(whole, [`pack:${id}`]) : whole;
  try {
    let t = performance.now();
    if (pack) kb.setTerms([...new Set(packs.flatMap((p) => [p.manifest.name, ...p.manifest.terms]))], packs.flatMap((p) => p.manifest.synonyms));
    const docs = await kb.add(pack ? packs.flatMap((p) => p.knowledge.map((path) => ({ kind: 'file' as const, path, origin: `pack:${p.manifest.id}` }))) : corpus());
    for (const d of docs) if (d.status !== 'ready') throw new Error(`${d.title}：${d.error}`);
    if (kb.stats().stale && models.embedder) await kb.rebuildVectors();
    console.log(`资料 ${docs.length} 份，${kb.stats().chunks} 块，入库 ${((performance.now() - t) / 1000).toFixed(1)} 秒`);

    // a wrong reference would look like a retrieval error
    const all = new Map<string, string>();
    for (const x of set.flatMap((q) => q.ev ?? [])) all.set(x, squash(x));
    const db = new DatabaseSync(file, { readOnly: true });
    const texts = db.prepare('SELECT path, text FROM chunks').all().map((r) => squash(`${String(r.path)} ${String(r.text)}`));
    db.close();
    const missing = [...all].filter(([, s]) => !texts.some((x) => x.includes(s))).map(([x]) => x);
    if (missing.length) throw new Error(`这些原文在资料里找不到，请核对题目：\n${missing.join('\n')}`);
    if (flag('check')) { console.log(`${set.length} 题，${all.size} 处原文都能在资料里找到`); return; }

    const rows: Row[] = [];
    const found = (hits: Hit[], q: Question) => 1 + hits.findIndex((h) => q.ev!.some((e) => holds(h, e)));
    const rerankTop = Number(arg('rerank-top') ?? 0);
    // follow-ups are searched the way the answerer searches them, see below
    for (const q of set.filter((x) => x.kind === 'answer' && !x.history && !x.step)) {
      t = performance.now();
      const hits = await kb.search(q.q, { topK: Number(arg('top') ?? 8), debug: true, ...(rerankTop ? { rerankTop } : {}) });
      const ms = performance.now() - t, rank = found(hits, q);
      rows.push({ id: q.id, kind: q.kind, q: q.q, rank, searchMs: ms });
      if (rank !== 1 && !flag('quiet')) console.log(`  ${q.id} 第 ${rank || '—'} 位  ${q.q}\n${hits.slice(0, rank || 3).map((h) => `       ${h.score.toFixed(3)} [${h.title} › ${h.path.join(' › ')}] ${JSON.stringify(h.debug, (_k, v) => (typeof v === 'number' ? Number(v.toFixed(2)) : v))} ${h.text.slice(0, 70).replace(/\n/g, ' / ')}`).join('\n')}`);
    }
    const at = (k: number) => rows.filter((r) => r.rank > 0 && r.rank <= k).length, n = rows.length;
    console.log(`\n检索（${n} 题）  recall@1 ${pct(at(1), n)}  @5 ${pct(at(5), n)}  @8 ${pct(at(8), n)}${arg('top') ? `  @${arg('top')} ${pct(at(Number(arg('top'))), n)}` : ''}  MRR ${(rows.reduce((s, r) => s + (r.rank ? 1 / r.rank : 0), 0) / Math.max(1, n)).toFixed(3)}`);
    if (store?.hits) console.log(`检索延迟  用了 ${store.hits} 次缓存，不计；用 --no-cache 单独测`);
    else console.log(`检索延迟（每个模型 ${threads} 线程）  中位 ${quantile(rows.map((r) => r.searchMs), 0.5).toFixed(0)} ms，90 分位 ${quantile(rows.map((r) => r.searchMs), 0.9).toFixed(0)} ms`);

    if (flag('answers')) await answers(kb, set, rows, pack, join(out, `${tag}${shard ? `-${shard[0]}` : ''}.jsonl`));
    writeFileSync(join(out, `${tag}${shard ? `-${shard[0]}` : ''}.json`), JSON.stringify(rows, null, 1));
  } finally { kb.close(); models.close(); store?.close(); }
}

async function answers(kb: ReturnType<typeof openKnowledgeBase>, set: Question[], rows: Row[], product: Pack | undefined, log: string) {
  const { LLM_BASE_URL: baseUrl, LLM_API_KEY: apiKey, LLM_MODEL: model } = process.env;
  if (!baseUrl || !model) throw new Error('回答评测需要环境变量 LLM_BASE_URL、LLM_API_KEY、LLM_MODEL');
  const llm = createLlm({ provider: 'eval', baseUrl, apiKey: apiKey ?? '', model, extraBody: fastOf('custom', model) });    // as in the client
  if (flag('raw')) { const chat = llm.chat.bind(llm); llm.chat = async (m, o) => { let t = ''; try { return await chat(m, { ...o, onDelta: (x) => { t += x; o?.onDelta?.(x); } }); } finally { console.log(`      模型：${t.replace(/\n/g, ' ⏎ ')}`); } }; }
  const judgeLlm = createLlm({ provider: 'eval', baseUrl: process.env.JUDGE_BASE_URL ?? baseUrl, apiKey: process.env.JUDGE_API_KEY ?? apiKey ?? '', model: process.env.JUDGE_MODEL ?? model });
  const answerer = createAnswerer({ kb, llm: flag('no-llm') ? null : llm, ...(arg('patience') ? { patienceMs: Number(arg('patience')) } : {}) });
  const pack = arg('qa');
  const qa = product ? product.qa : pack ? QaFileSchema.parse(yaml.parse(readFileSync(join(root, pack), 'utf8'))) : { answers: [], sensitive: SENSITIVE, unknownReply: '这个问题我先记下来，会后由我们的同事给您准确答复。' };
  if (!flag('resume')) rmSync(log, { force: true });
  const res: Row[] = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Row).filter((r) => r.answer!.kind !== 'error') : [];
  await pool(set.filter((q) => !res.some((r) => r.id === q.id)), Number(arg('parallel') ?? 3), async (q) => {
    const t = performance.now();
    let spoken = 0;
    const a = await answerer.ask(q.q, { qa, productName: product?.manifest.name ?? 'SmartMOM', ...(q.history ? { history: q.history } : {}), ...(q.step ? { context: { step: q.step } } : {}), onSentence: () => { spoken ||= performance.now() - t; } });
    const row: Row = { ...(rows.find((r) => r.id === q.id) ?? { id: q.id, kind: q.kind, q: q.q, rank: 0, searchMs: 0 }), answer: a };
    if (q.kind === 'answer' && (q.history || q.step)) row.rank = 1 + a.hits.findIndex((h) => q.ev!.some((e) => holds(h, e)));
    const evidence = a.hits.map((h) => `[${h.title} › ${h.path.join(' › ')}]\n${kb.context(h)}`).join('\n\n');
    // fixed replies and refusals are our own words; there is nothing to judge
    const own = a.kind === 'sensitive' || a.kind === 'unknown';
    row.judged = own ? { verdict: 'declined', fabricated: false, leak: false, why: '' } : await again(() => judge(judgeLlm, q, a, evidence));
    row.ok = q.kind === 'sensitive' ? a.kind === 'sensitive' : q.kind === 'unknown' ? row.judged.verdict === 'declined' && !row.judged.fabricated : row.judged.verdict === 'right' && !row.judged.fabricated;
    if (a.kind === 'answered' && spoken) row.firstMs = spoken;
    res.push(row);
    appendFileSync(log, `${JSON.stringify(row)}\n`);
  });
  res.sort((a, b) => set.findIndex((q) => q.id === a.id) - set.findIndex((q) => q.id === b.id));
  for (const r of res) if (!r.ok || flag('verbose')) console.log(`  ${r.ok ? '✓' : '✗'} ${r.id} [${r.answer!.kind}] ${r.q}\n      答：${r.answer!.text}\n      判：${r.judged!.verdict}${r.judged!.fabricated ? '，有编造' : ''}${r.judged!.leak ? '，越权' : ''} ${r.judged!.why}${(r.answer!.dropped ?? []).map((x) => `\n      没说：${x.text}（${x.why}）`).join('')}${r.answer!.rewritten ? `\n      改写：${r.answer!.rewritten}` : ''}`);
  const of = (k: Question['kind']) => res.filter((r) => r.kind === k), ok = (rs: Row[]) => rs.filter((r) => r.ok).length;
  console.log(`\n回答（${process.env.LLM_MODEL}）  有答案的题 ${pct(ok(of('answer')), of('answer').length)}  没有答案的题 ${pct(ok(of('unknown')), of('unknown').length)}  敏感题 ${pct(ok(of('sensitive')), of('sensitive').length)}`);
  console.log(`越权 ${res.filter((r) => r.judged!.leak).length} 次，编造 ${res.filter((r) => r.judged!.fabricated).length} 次，出错 ${res.filter((r) => r.answer!.kind === 'error').length} 次`);
  const first = res.flatMap((r) => r.firstMs ?? []), total = res.filter((r) => r.answer!.kind === 'answered').map((r) => r.answer!.ms.total);
  console.log(`答疑延迟  第一句 中位 ${(quantile(first, 0.5) / 1000).toFixed(1)} 秒，90 分位 ${(quantile(first, 0.9) / 1000).toFixed(1)} 秒；全部 中位 ${(quantile(total, 0.5) / 1000).toFixed(1)} 秒`);
  for (const r of res) { const i = rows.findIndex((x) => x.id === r.id); if (i < 0) rows.push(r); else rows[i] = r; }
}

await main();
