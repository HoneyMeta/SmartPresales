// What the product's program says about itself, asked when the documents leave a question of the customer open. All of it is for our own
// people. It has an index of its own, which neither the demo's answers nor the customer's portal can reach, and it is used only after the
// team service has confirmed it for this account and this site since they were chosen.
import { createHash } from 'node:crypto';
import { codeDocs, codeLook, CodeMapSchema, type CodeHit, type CodeLook, type CodeMap } from '@smartpresales/core/codemap/index';
import { openKnowledgeBase, type KnowledgeBase } from '@smartpresales/core/rag/index';
import type { Embedder, Reranker } from '@smartpresales/core/rag/types';

/** Somebody is waiting for the answer that this may add to. */
const LIMIT = 1500;
/** After a failure, and to notice that it has been withdrawn or replaced. */
const RETRY = 60_000, AGAIN = 15 * 60_000;
interface Bound {
  site: string; id: string; map: CodeMap | null; facts: Map<string, CodeHit & { next: boolean }>; origin: string;
  denied: boolean; at: number; job: Promise<void> | null;
}
export interface CodeSource {
  file: string;
  /** the edition bound to a site; with the one that is here already only its number. Throws with the status when it is refused */
  ask(site: string, current: string): Promise<{ id: string; map?: unknown }>;
  log(s: string): void;
}

export class CodeMaps {
  private o: CodeSource;
  private kb: KnowledgeBase | null = null;
  private bound: Bound | null = null;
  private embedder: Embedder | null = null; private reranker: Reranker | null = null;
  private terms: [string[], string[][]] = [[], []];
  constructor(o: CodeSource) { this.o = o; }

  models(embedder: Embedder | null, reranker: Reranker | null) {
    this.embedder = embedder; this.reranker = reranker;
    this.kb?.setEmbedder(embedder); this.kb?.setReranker(reranker); this.catchUp();
  }
  setTerms(terms: string[], synonyms: string[][]) { this.terms = [terms, synonyms]; this.kb?.setTerms(terms, synonyms); }
  private catchUp() { const s = this.kb?.stats(); if (s?.stale && s.embedder) void this.kb!.rebuildVectors().catch(() => {}); }
  private open() {
    if (this.kb) return this.kb;
    this.kb = openKnowledgeBase({ file: this.o.file, embedder: this.embedder, reranker: this.reranker, log: this.o.log });
    this.kb.setTerms(...this.terms); this.catchUp();
    return this.kb;
  }

  /** A site has been chosen. `edition` is what the team service says it has; empty: none. */
  bind(site: string, edition: string | undefined) {
    if (!edition) { this.drop(); return; }
    if (this.bound?.site === site && this.bound.id === edition && !this.bound.denied) return;
    this.bound = { site, id: edition, map: null, facts: new Map(), origin: '', denied: false, at: 0, job: null };
    void this.confirm(this.bound);
  }
  /** Another account, another site, or signed out: nothing may be used until it is confirmed anew. */
  drop() { this.bound = null; }
  close() { this.drop(); this.kb?.close(); this.kb = null; }
  /** Until the last check is through. */
  async settled() { await this.bound?.job; }

  private confirm(b: Bound): Promise<void> { return b.job ??= this.check(b).finally(() => { b.at = Date.now(); b.job = null; }); }
  private async check(b: Bound) {
    try {
      const r = await this.o.ask(b.site, b.map ? b.id : '');
      if (this.bound !== b) return;
      if (r.map !== undefined) {
        if (createHash('sha256').update(JSON.stringify(r.map)).digest('hex') !== r.id) throw new Error('校验没有通过');
        const map = CodeMapSchema.parse(r.map);
        if (!map.approved) throw new Error('没有审核过');
        const kb = this.open(), origin = 'code:' + r.id, { sources, facts } = codeDocs(map, origin);
        // of this product only one edition is of use; sentences of an old one would take the places of these
        for (const x of new Set(kb.docs().map((d) => d.origin))) if (x !== origin) await kb.removeOrigin(x);
        await kb.add(sources);
        if (this.bound !== b) return;
        Object.assign(b, { id: r.id, map, facts, origin });
      }
      b.denied = false;
    } catch (e) {
      if (this.bound !== b) return;
      const status = (e as { status?: number }).status;
      if (status === 401 || status === 403 || status === 404) {
        b.denied = true; b.map = null; b.facts = new Map();
        const kb = this.open(); for (const x of new Set(kb.docs().map((d) => d.origin))) await kb.removeOrigin(x);
      }
      // the network may be gone in the middle of a visit: what was confirmed for it stays
      this.o.log('程序功能说明：' + (e as Error).message);
    }
  }

  async look(question: string, signal?: AbortSignal): Promise<CodeLook> {
    const b = this.bound; if (!b) return { state: 'off', hits: [] };
    if (!b.job && Date.now() - b.at > (b.map ? AGAIN : RETRY)) void this.confirm(b);
    if (b.denied) return { state: 'denied', hits: [] };
    const late: CodeLook = { state: 'timeout', hits: [] }, { map, facts, origin } = b;
    if (!map || !this.kb) return late;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const found = await Promise.race([
      this.kb.search(question, { origin: [origin], topK: 6, rerankTop: 10, debug: true, ...(signal ? { signal } : {}) }).catch(() => null),
      new Promise<null>((r) => { timer = setTimeout(() => r(null), LIMIT); }),
    ]);
    clearTimeout(timer);
    // chosen anew or withdrawn while it was searched
    if (this.bound !== b || b.map !== map) return { state: b.denied ? 'denied' : 'off', hits: [] };
    if (!found) return late;
    return codeLook(map, found.flatMap((hit) => { const fact = facts.get(hit.uri); return fact ? [{ hit, fact }] : []; }));
  }
}
