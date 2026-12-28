// What the product's own program says it does and refuses, for questions the documents leave open. A map is taken from one commit
// of the product, read and approved by a person, and handed out by the team server to the staff of the sites
// it is bound to. It holds sentences and the place they come from, never source code. The sentences may go to a model; the places
// are for our own people only. It is searched in an index of its own, so that nothing said in front of a customer can come from it.
import { z } from 'zod';
import type { Hit, SourceInput } from '../rag/types.ts';
import { normalize } from '../rag/text.ts';

const line = (max: number) => z.string().trim().min(1).max(max), commit = z.string().regex(/^[\da-f]{7,40}$/);
export const CodeFactSchema = z.object({
  /** does: what an operation is for. rule: what the program says when it refuses */
  t: line(300), kind: z.enum(['does', 'rule']), at: line(200), api: line(200).optional(),
  /** only in the version that is not out yet */
  next: z.boolean().optional(),
});
export const CodeItemSchema = z.object({
  id: line(200), name: line(80),
  pages: z.array(z.object({ title: line(60), menu: z.string().max(120), url: line(200), also: z.string().max(400).default('') })).max(60),
  facts: z.array(CodeFactSchema).max(400), tests: z.array(line(200)).max(20).default([]),
});
export const CodeMapSchema = z.object({
  format: z.literal(1), pack: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/), version: line(60), commit, made: line(40),
  next: z.object({ name: line(60), commit }).optional(),
  approved: z.object({ by: line(40), at: line(40) }).optional(),
  items: z.array(CodeItemSchema).max(4000),
});
export type CodeFact = z.infer<typeof CodeFactSchema>;
export type CodeMap = z.infer<typeof CodeMapSchema>;

export interface CodeHit { t: string; kind: CodeFact['kind']; at: string; api?: string; /** the part of the program, and the page of the menu that has most to do with it */ item: string; page?: string }
/** off: this site has no map. denied, timeout: it could not be asked. next: only in a version that is not out. none: looked, nothing there. */
export type CodeState = 'off' | 'denied' | 'timeout' | 'none' | 'next' | 'found';
export interface CodeLook { state: CodeState; version?: string; commit?: string; next?: string; hits: CodeHit[] }

/** Pairs of neighbouring characters: enough to see which page of a module a sentence is about. */
const pairs = (s: string): Set<string> => { const out = new Set<string>(); for (const m of normalize(s).matchAll(/\p{Script=Han}+/gu)) for (let i = 0; i + 1 < m[0].length; i++) out.add(m[0].slice(i, i + 2)); return out; };

/** One document for every sentence, and what each of them stands for, by the address a hit comes back with. */
export function codeDocs(map: CodeMap, origin: string): { sources: SourceInput[]; facts: Map<string, CodeHit & { next: boolean }> } {
  const sources: SourceInput[] = [], facts = new Map<string, CodeHit & { next: boolean }>();
  for (const [i, item] of map.items.entries()) {
    const pages = item.pages.map((p) => ({ name: `${p.menu} › ${p.title}`, title: p.title, words: pairs(`${p.title} ${p.also}`) }));
    for (const [j, f] of item.facts.entries()) {
      const said = pairs(f.t), best = pages.map((p) => ({ p, n: [...p.words].filter((w) => said.has(w)).length })).sort((a, b) => b.n - a.n)[0], page = best && (best.n || pages.length === 1) ? best.p : undefined, id = `${origin}/${i}.${j}`;
      sources.push({ kind: 'text', id, title: page && page.title !== item.name ? `${item.name} · ${page.title}` : item.name, text: (f.kind === 'rule' ? '系统会拦下来，并提示：' : '') + f.t, origin });
      facts.set(`text:${id}`, { t: f.t, kind: f.kind, at: f.at, ...(f.api ? { api: f.api } : {}), item: item.name, ...(page ? { page: page.name } : {}), next: !!f.next });
    }
  }
  return { sources, facts };
}

/** Below this a sentence only has words in common with the question. Set with the questions in tests/eval/code.ts. */
export const ENOUGH = 0.5;
/** Without the model that compares, close in meaning has to do. Unrelated questions stay below 0.63. */
const NEAR = 0.66;
const score = (h: Hit) => h.debug?.rerank ?? ((h.debug?.cosine ?? 0) >= NEAR ? h.debug!.cosine! : 0);
/** What the search found, seen through the versions: something that only the coming one has must not pass for something that is there. */
export function codeLook(map: CodeMap, hits: { hit: Hit; fact: CodeHit & { next: boolean } }[], limit = 4): CodeLook {
  const from = { version: map.version, commit: map.commit, ...(map.next ? { next: map.next.name } : {}) };
  const good = hits.filter((x) => score(x.hit) >= ENOUGH).sort((a, b) => score(b.hit) - score(a.hit)), out = good.filter((x) => !x.fact.next), later = good.filter((x) => x.fact.next);
  const plain = (l: typeof good): CodeHit[] => l.slice(0, limit).map(({ fact: { next: _next, ...f } }) => f);
  if (later.length && (!out.length || score(later[0]!.hit) > score(out[0]!.hit) + 0.15)) return { state: 'next', ...from, hits: plain(later) };
  return out.length ? { state: 'found', ...from, hits: plain(out) } : { state: 'none', ...from, hits: [] };
}
