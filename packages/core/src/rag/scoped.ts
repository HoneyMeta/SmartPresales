import type { Hit, KnowledgeBase, SearchOptions } from './types.ts';

/** In front of the titles of passages from the common manual. The model is told what it means, see meeting-answer.ts of the desktop program. */
export const COMMON = '通用产品资料：';
/** A page of the standard product may not exist on this site, and there are hundreds of them: only what is true of the product anywhere. */
const PAGES = /[\\/](?:页面手册|行业套件)[\\/]/;
const LESS = 0.8;

/** The knowledge base as seen by one product: searches only find documents of the given origins.
 *  @param common for a site with a pack of its own: the origin of the common manual, which fills in what that pack does not say */
export function scopedKb(kb: KnowledgeBase, origin: string[], common?: string): KnowledgeBase {
  const search = async (q: string, o: SearchOptions = {}): Promise<Hit[]> => {
    if (!common) return kb.search(q, { ...o, origin });
    const topK = o.topK ?? 8, [own, general] = await Promise.all([kb.search(q, { ...o, origin: origin.filter((x) => x !== common) }), kb.search(q, { ...o, topK: topK * 3, origin: [common] })]);
    const extra = general.filter((h) => !PAGES.test(h.uri)).map((h) => ({ ...h, title: COMMON + h.title, score: h.score * LESS }));
    return [...own, ...extra].sort((a, b) => b.score - a.score).slice(0, topK);
  };
  return new Proxy(kb, {
    get(t, k) {
      if (k === 'search') return search;
      const v: unknown = Reflect.get(t, k, t);
      return typeof v === 'function' ? (v.bind(t) as unknown) : v;
    },
  });
}
