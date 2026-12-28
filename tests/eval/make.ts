// Writes a test set for a product pack: takes passages at random, so that nobody picks the easy ones, and has a model ask what a
// customer would ask about each. Read the result before using it: the evidence is checked here, the sense of a question is not.
//
//   node tests/eval/make.ts smartmom 40 [--seed 7] [--out file.json]
//
// Environment: LLM_BASE_URL, LLM_API_KEY, MAKE_MODEL (default LLM_MODEL). Use another model than the one that answers later.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { createLlm, parseJson } from '../../packages/core/src/llm/client.ts';
import { loadPack } from '../../packages/core/src/pack/load.ts';
import { openKnowledgeBase } from '../../packages/core/src/rag/index.ts';
import { squash } from '../../packages/core/src/rag/text.ts';
import type { Question } from './questions.ts';

const root = join(import.meta.dirname, '../..');
const { values: o, positionals: [id, want = '40'] } = parseArgs({ allowPositionals: true, options: { seed: { type: 'string', default: '1' }, out: { type: 'string' } } });
if (!id) throw new Error('要写产品包的编号，例如 smartmom');
const { pack } = await loadPack(join(root, 'packs', id)), folder = process.env.EVAL_OUT ?? join(import.meta.dirname, 'out'), file = o.out ?? join(folder, `${id}-questions.json`);
mkdirSync(folder, { recursive: true }); mkdirSync(dirname(file), { recursive: true });
let seed = Number(o.seed) * 7919;
const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };

const db = join(folder, `make-${id}-${process.pid}.db`), kb = openKnowledgeBase({ file: db });
await kb.add(pack.knowledge.map((path) => ({ kind: 'file' as const, path, origin: `pack:${id}` }))); kb.close();
const read = new DatabaseSync(db, { readOnly: true });
const all = (read.prepare('SELECT c.text, c.path, d.title FROM chunks c JOIN docs d ON d.id = c.doc_id').all() as { text: string; path: string; title: string }[]).filter((c) => c.text.length >= 60); read.close();
for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [all[i], all[j]] = [all[j]!, all[i]!]; }

const llm = createLlm({ provider: 'eval', baseUrl: process.env.LLM_BASE_URL!, apiKey: process.env.LLM_API_KEY ?? '', model: process.env.MAKE_MODEL ?? process.env.LLM_MODEL! });
const system = `你在给“${pack.manifest.name}”（${pack.manifest.desc}）的答疑系统出考题。给你产品资料里的一段话，请写一个客户看演示时可能会问、并且这段话能回答的问题。
要求：
- 像客户当面说话：口语、简短，用客户自己的说法，尽量不照抄资料里的词；不提“资料”“文档”，不提页面路径。
- 问题单独拿出来也看得懂，而且问得足够具体，换一段别的资料一般答不了。
- ev 从这段话里原样抄一小段（8 到 30 个字，不跨行），它就是答案的依据。
- a 是一句话的参考答案，只写这段话里有的。
- 这段话如果是目录、代码、版本记录，或者客户不会关心，只输出 {"skip":true}。
只输出 JSON：{"q":"…","ev":"…","a":"…"}`;
const out: (Question & { from: string })[] = []; let n = 0, skipped = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  while (out.length < Number(want) && n < all.length) {
    const c = all[n++]!;
    try {
      const r = parseJson<{ skip?: boolean; q?: string; ev?: string; a?: string }>((await llm.chat([{ role: 'system', content: system }, { role: 'user', content: `出处：${c.title} › ${(JSON.parse(c.path) as string[]).join(' › ')}\n\n${c.text}` }], { temperature: 0.7, json: true })).text);
      if (r.skip || !r.q || !r.ev || !r.a || squash(r.ev).length < 6 || !squash(c.text).includes(squash(r.ev))) { skipped++; continue; }
      if (out.length < Number(want)) out.push({ id: '', kind: 'answer', reworded: true, q: r.q, ev: [r.ev], a: r.a, from: `${c.title} › ${(JSON.parse(c.path) as string[]).join(' › ')}` });
    } catch (e) { skipped++; console.log('  没写成：', (e as Error).message.slice(0, 120)); }
  }
}));
out.forEach((q, i) => { q.id = `${id.replace('smart', '')[0]}${String(i + 1).padStart(2, '0')}`; });
writeFileSync(file, JSON.stringify(out, null, 1)); console.log(`${id}：${all.length} 段里抽了 ${n} 段，写了 ${out.length} 题，跳过 ${skipped} 段 → ${file}`);
