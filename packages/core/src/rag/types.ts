// Knowledge base contract. One SQLite file per knowledge base: documents, chunks, FTS5 index (Chinese word segmentation) and
// sqlite-vec vectors. Retrieval is hybrid (keyword + vector, fused, reranked); answers cite their sources or decline.
import type { ChatMessage, LlmClient } from '../llm/types.ts';
import type { QaFile } from '../pack/schema.ts';

export interface Embedder {
  /** changes when vectors are no longer comparable: "<provider>/<model>@<dim>" ("@auto" when the service decides the dimension) */
  readonly id: string;
  /** 0 until known (the first reply of an online model tells) */
  readonly dim: number;
  embed(texts: string[], kind: 'query' | 'passage', signal?: AbortSignal): Promise<Float32Array[]>;
}
export interface Reranker {
  readonly id: string;
  /** relevance 0–1 for each passage, same order */
  rerank(query: string, passages: string[], signal?: AbortSignal): Promise<number[]>;
}
/** Reads text out of images and scanned pages (a vision model). */
export interface Ocr { read(image: Uint8Array, mime: string, signal?: AbortSignal): Promise<string> }

export type SourceInput =
  | { kind: 'file'; path: string; title?: string; origin?: string }
  | { kind: 'text'; id: string; title: string; text: string; origin?: string; url?: string }
  | { kind: 'url'; url: string; /** also fetch linked pages under the same path */ depth?: number; maxPages?: number; origin?: string };

export interface DocInfo {
  id: string;
  title: string;
  kind: string;
  /** file path or URL */
  uri: string;
  /** e.g. "pack:smartmom" or "user" */
  origin: string;
  chunks: number;
  chars: number;
  status: 'pending' | 'indexing' | 'ready' | 'error';
  error?: string;
  /** things worth telling the user, e.g. "第 3 页是扫描件，没有识别到文字" */
  warnings: string[];
  updatedAt: number;
}

export interface Hit {
  chunkId: number;
  docId: string;
  title: string;
  uri: string;
  /** heading path: ["质量管理", "首件检验"] */
  path: string[];
  /** page number (PDF), sheet name (Excel) or slide number */
  locator?: string;
  text: string;
  /** the part of a long text that matches the question best */
  focus?: string;
  /** 0–1, order of relevance; not comparable between searches with and without reranking */
  score: number;
  /** contribution of each retriever, for the search test page */
  debug?: {
    keywordRank?: number; vectorRank?: number;
    /** found through general vocabulary, English names or sound-alikes */
    wideRank?: number;
    rrf?: number; rerank?: number;
    /** cosine similarity of question and chunk */
    cosine?: number;
    /** 0–1: share of the question's content words found in the chunk, rare words count more */
    coverage?: number;
  };
}

export interface IndexProgress { docId: string; title: string; stage: 'parse' | 'chunk' | 'embed' | 'store' | 'done' | 'error'; done: number; total: number; error?: string }

export interface SearchOptions {
  topK?: number;
  origin?: string[];
  rerank?: boolean;
  /** candidates given to the reranker (default 30); fewer is faster */
  rerankTop?: number;
  signal?: AbortSignal;
  debug?: boolean;
}

export interface KnowledgeBase {
  /** adds or refreshes documents; unchanged content (same hash) is skipped */
  add(sources: SourceInput[], onProgress?: (p: IndexProgress) => void, signal?: AbortSignal): Promise<DocInfo[]>;
  remove(docIds: string[]): Promise<void>;
  removeOrigin(origin: string): Promise<void>;
  docs(): DocInfo[];
  stats(): { docs: number; chunks: number; embedder: string | null; vectors: number; /** chunks without a vector for the current embedder */ stale: number };
  /** re-embeds everything, needed after changing the embedding model */
  rebuildVectors(onProgress?: (p: IndexProgress) => void, signal?: AbortSignal): Promise<void>;
  /** product vocabulary; rebuilds the keyword index when it changed */
  setTerms(terms: string[], synonyms: string[][]): void;
  /** models can be swapped while running; keyword search works in the meantime */
  setEmbedder(e: Embedder | null): void;
  setReranker(r: Reranker | null): void;
  setOcr(o: Ocr | null): void;
  /** never throws because of a model: without vectors or reranking it falls back to what is left */
  search(query: string, opts?: SearchOptions): Promise<Hit[]>;
  /** the hit with its neighbours from the same section, at most `max` characters: small pieces are found, larger ones are read */
  context(hit: Hit, max?: number): string;
  /** cosine similarity of a question to other questions; null without a working embedder */
  similarity(question: string, others: string[], signal?: AbortSignal): Promise<number[] | null>;
  /** 0–1, see Hit.debug.coverage */
  coverage(question: string, text: string): number;
  /** content words of a text, segmented with the product vocabulary */
  words(text: string): string[];
  close(): void;
}

export interface Answer {
  kind: 'fixed' | 'sensitive' | 'answered' | 'unknown' | 'error';
  /** plain spoken Chinese without markdown, ready for the voice */
  text: string;
  sources: { n: number; title: string; path: string[]; uri: string; locator?: string; quote: string }[];
  /** question after resolving "它" / "这个" from the conversation */
  rewritten?: string;
  hits: Hit[];
  /** 0–1, from retrieval scores and the citation check */
  confidence: number;
  ms: { rewrite: number; search: number; firstToken: number; total: number };
  /** what the model wrote but nobody heard, because the documents do not bear it out */
  dropped?: { text: string; why: string }[];
  error?: string;
}

export interface AskOptions {
  history?: ChatMessage[];
  /** what is on screen right now: script step title, narration and its prepared questions */
  context?: { page?: import('../browser/page-evidence.ts').PageEvidence; step?: string; say?: string; qa?: { q: string | string[]; a: string }[] };
  qa?: QaFile;
  productName?: string;
  /** full sentences as soon as they are final, so the voice can start early */
  onSentence?: (s: string) => void;
  signal?: AbortSignal;
  maxChars?: number;
  /** Somebody is waiting: leave out the second look at the passages, which takes seconds without a graphics card, and hand over a few more of them instead. For when a model reads them all anyway. */
  quick?: boolean;
}
/** What there is to say about a question, for somebody else to put into words. */
export interface Grounding {
  /** approved wording for this very question, or the fixed reply of a topic only people may answer: to be said as it is */
  answer?: Answer;
  /** the question on its own, "它" and "这个" resolved */
  query: string;
  passages: { n: number; title: string; path: string[]; uri: string; locator?: string; text: string }[];
  hits: Hit[];
  /** 0–1 */
  strength: number;
  words(text: string): string[];
}
export interface Answerer {
  ask(question: string, opts?: AskOptions): Promise<Answer>;
  /** the same decisions and the same search as ask(), without writing an answer */
  ground?(question: string, opts?: AskOptions): Promise<Grounding>;
}
export interface AnswererDeps {
  kb: KnowledgeBase;
  /** null: answers are quoted from the documents instead of written by a model */
  llm: LlmClient | null;
  /** used when a pack defines no sensitive topics; default DEFAULT_SENSITIVE, [] switches the check off */
  defaultSensitive?: QaFile['sensitive'];
  /** ms after the question until which a second search in other words may add evidence (default 8000); a shorter limit loses answers when the model service is slow */
  patienceMs?: number;
}
