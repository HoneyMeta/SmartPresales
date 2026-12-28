// The knowledge base: one SQLite file with documents, chunks, an FTS5 keyword index and vectors.
//
// Vectors live in an ordinary table and sqlite-vec computes the distances: 20,000 chunks take about 30 ms, vectors of an old model
// can stay next to new ones, and a file opened on a machine where the library cannot be loaded still works (distances in JS).
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { basename, dirname, extname } from 'node:path';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import { ApiError } from '../llm/types.ts';
import { chunkDoc, joinChunks, windows, type Chunk } from './chunk.ts';
import { ParseError, parseBuffer, parseText, readSource, type ParsedDoc } from './parse/index.ts';
import { parseMarkdown } from './parse/markdown.ts';
import { fetchPages } from './parse/web.ts';
import { vecExtensionPath } from './paths.ts';
import { bigramSet, clip, containment, normalize, units } from './text.ts';
import { oneTypo, soundsAlike, Tokenizer, type QueryTokens } from './tokenize.ts';
import type { DocInfo, Embedder, Hit, IndexProgress, KnowledgeBase, Ocr, Reranker, SearchOptions, SourceInput } from './types.ts';

export interface OpenOptions {
  /** path of the .db file, or ":memory:" */
  file: string;
  embedder?: Embedder | null;
  reranker?: Reranker | null;
  ocr?: Ocr | null;
  /** product vocabulary; remembered in the file, so later openings may leave it out */
  terms?: string[];
  synonyms?: string[][];
  /** time a search may spend on reranking, ms (default 3000): on a slow or busy computer fewer candidates are looked at */
  rerankBudgetMs?: number;
  /** degraded operation and other things worth a log line (Chinese, no secrets) */
  log?: (line: string) => void;
}

const SCHEMA_VERSION = 1;
/** Part of every document's hash: raising it re-reads documents after parsing or chunking got better. */
const PARSER_VERSION = '1';
// Ranking constants, tuned on tests/eval (a flat optimum: the neighbouring values give nearly the same result).
/** small, because the first few places of each retriever mean much more than places 20 to 40 */
const RRF_K = 10;
const WEIGHT = { keyword: 1, vector: 1.5, wide: 0.5, heading: 0.6 };
/** weight of the fused rank next to the reranker's judgement (as log-odds, where 0.02 against 0.2 is a real difference) */
const RRF_SHARE = 3;
/** the best few of every retriever are always reranked, even when no other retriever found them */
const QUOTA = 5;
/** candidates that are reranked even on a slow computer: 20 find as much as 30 on tests/eval, 12 lose every twelfth answer */
const MIN_RERANK = 20;
/** places at the end of the list for the first hit of a retriever that the reranker rated low; it is weak across languages */
const SLOTS = 2;
/** bm25 column weights: heading words, heading pairs, body words, body pairs */
const BM25 = '2.0, 0.8, 1.0, 0.4';

const MIGRATIONS: string[] = [
  `CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
   CREATE TABLE docs(id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL, uri TEXT NOT NULL, origin TEXT NOT NULL, hash TEXT NOT NULL DEFAULT '',
     chars INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, error TEXT, warnings TEXT NOT NULL DEFAULT '[]', updated_at INTEGER NOT NULL);
   CREATE INDEX docs_origin ON docs(origin);
   CREATE TABLE chunks(id INTEGER PRIMARY KEY AUTOINCREMENT, doc_id TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE, seq INTEGER NOT NULL,
     section INTEGER NOT NULL, lead INTEGER NOT NULL, path TEXT NOT NULL, heads TEXT NOT NULL, locator TEXT, text TEXT NOT NULL, hash TEXT NOT NULL);
   CREATE INDEX chunks_doc ON chunks(doc_id, seq);
   CREATE INDEX chunks_hash ON chunks(hash);
   CREATE TABLE vectors(chunk_id INTEGER NOT NULL REFERENCES chunks(id) ON DELETE CASCADE, embedder TEXT NOT NULL, part INTEGER NOT NULL, vec BLOB NOT NULL, PRIMARY KEY(chunk_id, embedder, part)) WITHOUT ROWID;
   CREATE VIRTUAL TABLE fts USING fts5(hw, hp, w, p, content='', contentless_delete=1, tokenize="unicode61 remove_diacritics 0 tokenchars '.'");
   CREATE VIRTUAL TABLE fts_vocab USING fts5vocab(fts, 'col');`,
];

const sha = (...parts: (string | Uint8Array)[]): string => { const h = createHash('sha256'); for (const p of parts) h.update(p).update('\0'); return h.digest('hex'); };
const toBlob = (v: Float32Array): Uint8Array => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
const toFloats = (b: Uint8Array): Float32Array => (b.byteOffset % 4 ? new Float32Array(b.slice().buffer) : new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4));
export function cosine(a: Float32Array, b: Float32Array): number {
  let d = 0, x = 0, y = 0;
  for (let i = 0; i < a.length; i++) { d += a[i]! * b[i]!; x += a[i]! * a[i]!; y += b[i]! * b[i]!; }
  return x && y ? d / Math.sqrt(x * y) : 0;
}
const withoutUrls = (s: string): string => s.replace(/（?https?:\/\/[^\s）)]+）?/g, ' ');
const quote = (t: string): string => `"${t.replace(/"/g, '""')}"`;
const cancelled = () => new ApiError('cancelled', '已取消');

/** A model that hangs must not hang the answer. */
function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what}超过 ${Math.round(ms / 1000)} 秒没有返回`)), ms);
    p.then(resolve, reject).finally(() => clearTimeout(t));
  });
}

interface ChunkRow { id: number; doc_id: string; seq: number; section: number; lead: number; path: string; locator: string | null; text: string; title: string; uri: string }
interface Candidate { id: number; rrf: number; keywordRank?: number; vectorRank?: number; wideRank?: number; latinRank?: number; headingRank?: number }
interface Item { id: string; uri: string; title?: string; origin: string; bytes?: () => Promise<Uint8Array>; name: string; parsed?: ParsedDoc; error?: string }

export function openKnowledgeBase(o: OpenOptions): KnowledgeBase {
  return new SqliteKnowledgeBase(o);
}

class SqliteKnowledgeBase implements KnowledgeBase {
  private db: DatabaseSync;
  private embedder: Embedder | null;
  private reranker: Reranker | null;
  private ocr: Ocr | null;
  private log: (line: string) => void;
  private tok!: Tokenizer;
  private vec = false;
  private closed = false;
  private queue: Promise<unknown> = Promise.resolve();
  private statements = new Map<string, StatementSync>();
  private vocab: { words: string[]; df: Map<string, number>; chunks: number } | null = null;
  private queryVectors = new Map<string, Float32Array>();
  /** prepared questions, which are compared with every question that is asked */
  private preparedVectors = new Map<string, Float32Array>();
  private preparing: Promise<unknown> = Promise.resolve();
  /** a model that just failed is left alone for a moment, so that every question does not wait for its timeout */
  private paused = new Map<string, number>();
  private budget: number;
  /** ms the reranker needs per passage, learned from the last calls */
  private pace = 0;

  constructor(o: OpenOptions) {
    this.embedder = o.embedder ?? null;
    this.reranker = o.reranker ?? null;
    this.ocr = o.ocr ?? null;
    this.log = o.log ?? (() => {});
    this.budget = o.rerankBudgetMs ?? 3000;
    if (o.file !== ':memory:') mkdirSync(dirname(o.file), { recursive: true });
    this.db = new DatabaseSync(o.file, { allowExtension: true, enableForeignKeyConstraints: true });
    try {
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA cache_size = -32000;');
      this.migrate();
    } catch (e) {
      this.db.close();
      const m = (e as Error).message;
      throw new Error(/not a database|malformed/.test(m) ? '知识库文件已损坏，请删除后重新导入资料' : /locked|busy/.test(m) ? '知识库正被另一个程序占用' : m);
    }
    try {
      this.db.enableLoadExtension(true);
      this.db.loadExtension(vecExtensionPath());
      this.vec = true;
    } catch (e) { this.log(`向量扩展没有加载成功，改用较慢的计算方式：${(e as Error).message}`); } finally { this.db.enableLoadExtension(false); }

    // the last run ended in the middle of a document: its old content, if any, is intact because writing is one transaction
    this.db.exec(`UPDATE docs SET status = 'ready' WHERE status IN ('pending','indexing') AND EXISTS(SELECT 1 FROM chunks WHERE doc_id = docs.id);
      UPDATE docs SET status = 'error', error = '上次处理中断，请重新添加' WHERE status IN ('pending','indexing');`);

    const saved = JSON.parse(this.meta('vocabulary') ?? '{"terms":[],"synonyms":[]}') as { terms: string[]; synonyms: string[][] };
    if (o.terms || o.synonyms) this.setTerms(o.terms ?? saved.terms, o.synonyms ?? saved.synonyms);
    else this.tok = new Tokenizer(saved.terms, saved.synonyms);
  }

  // ───────────── storage helpers ─────────────
  private migrate() {
    const v = (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    if (v > SCHEMA_VERSION) throw new Error('知识库是由更新版本的软件创建的，请升级软件后再打开');
    for (let i = v; i < SCHEMA_VERSION; i++) this.tx(() => { this.db.exec(MIGRATIONS[i]!); this.db.exec(`PRAGMA user_version = ${i + 1}`); });
  }
  private sql(s: string): StatementSync {
    if (this.closed) throw new Error('知识库已关闭');
    let st = this.statements.get(s);
    if (!st) this.statements.set(s, (st = this.db.prepare(s)));
    return st;
  }
  private all<T>(s: string, ...p: SQLInputValue[]): T[] { return this.sql(s).all(...p) as T[]; }
  private one<T>(s: string, ...p: SQLInputValue[]): T | undefined { return this.sql(s).get(...p) as T | undefined; }
  private tx<T>(f: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const r = f(); this.db.exec('COMMIT'); return r; } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  private meta(key: string): string | undefined { return this.one<{ value: string }>('SELECT value FROM meta WHERE key = ?', key)?.value; }
  private setMeta(key: string, value: string) { this.sql('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value); }
  /** Changes run one after another, also when two imports are started at once. */
  private exclusive<T>(f: () => Promise<T>): Promise<T> {
    const p = this.queue.then(f, f);
    this.queue = p.catch(() => {});
    return p;
  }

  // ───────────── documents ─────────────
  docs(): DocInfo[] {
    return this.all<Record<string, unknown>>(`SELECT d.*, (SELECT count(*) FROM chunks c WHERE c.doc_id = d.id) AS n FROM docs d ORDER BY d.origin, d.title`).map((r) => this.info(r));
  }
  private info(r: Record<string, unknown>): DocInfo {
    return {
      id: String(r.id), title: String(r.title), kind: String(r.kind), uri: String(r.uri), origin: String(r.origin), chunks: Number(r.n), chars: Number(r.chars),
      status: r.status as DocInfo['status'], ...(r.error ? { error: String(r.error) } : {}), warnings: JSON.parse(String(r.warnings)) as string[], updatedAt: Number(r.updated_at),
    };
  }
  private doc(id: string): DocInfo { return this.info(this.one<Record<string, unknown>>('SELECT d.*, (SELECT count(*) FROM chunks c WHERE c.doc_id = d.id) AS n FROM docs d WHERE d.id = ?', id)!); }

  stats() {
    const n = (s: string, ...p: SQLInputValue[]) => Number(this.one<{ n: number }>(s, ...p)!.n);
    const chunks = n('SELECT count(*) n FROM chunks'), id = this.embedder?.id ?? null;
    const vectors = id ? n('SELECT count(*) n FROM vectors WHERE part = 0 AND embedder = ?', id) : n('SELECT count(DISTINCT chunk_id) n FROM vectors');
    return { docs: n("SELECT count(*) n FROM docs WHERE status <> 'error' OR EXISTS(SELECT 1 FROM chunks WHERE doc_id = docs.id)"), chunks, embedder: id, vectors, stale: id ? chunks - vectors : 0 };
  }

  add(sources: SourceInput[], onProgress?: (p: IndexProgress) => void, signal?: AbortSignal): Promise<DocInfo[]> {
    return this.exclusive(async () => {
      const out: DocInfo[] = [];
      for (const s of sources) {
        if (signal?.aborted) throw cancelled();
        for (const item of await this.expand(s, onProgress, signal)) out.push(await this.index(item, onProgress, signal));
      }
      return out;
    });
  }

  private docId(origin: string, uri: string) { return sha(origin, uri).slice(0, 20); }

  private async expand(s: SourceInput, onProgress?: (p: IndexProgress) => void, signal?: AbortSignal): Promise<Item[]> {
    const origin = s.origin ?? 'user';
    if (s.kind === 'file') return [{ id: this.docId(origin, s.path), uri: s.path, origin, name: s.path, bytes: () => readSource(s.path), ...(s.title ? { title: s.title } : {}) }];
    if (s.kind === 'text') {
      const parsed = /^\s{0,3}#{1,6}\s|^\s*\|.*\|\s*$|^\s*[-*]\s/m.test(s.text) ? parseMarkdown(s.text) : parseText(s.text);
      return [{ id: this.docId(origin, `text:${s.id}`), uri: s.url ?? `text:${s.id}`, origin, name: s.title, title: s.title, parsed: { ...parsed, kind: 'text' } }];
    }
    const id = this.docId(origin, s.url);
    onProgress?.({ docId: id, title: s.url, stage: 'parse', done: 0, total: 1 });
    try {
      const pages = await fetchPages(s.url, {
        ...(s.depth === undefined ? {} : { depth: s.depth }), ...(s.maxPages === undefined ? {} : { maxPages: s.maxPages }), ...(signal ? { signal } : {}),
        parseFile: async (f) => {
          const ext = /pdf/.test(f.type) ? '.pdf' : /wordprocessingml/.test(f.type) ? '.docx' : /spreadsheetml/.test(f.type) ? '.xlsx' : /presentationml/.test(f.type) ? '.pptx' : /markdown/.test(f.type) ? '.md' : /text\/plain/.test(f.type) ? '.txt' : extname(new URL(f.url).pathname);
          return ext ? parseBuffer(f.buf, `x${ext}`, { ocr: this.ocr, ...(signal ? { signal } : {}) }) : null;
        },
      });
      return pages.map((p) => ({ id: this.docId(origin, p.url), uri: p.url, origin, name: decodeURIComponent(basename(new URL(p.url).pathname)) || new URL(p.url).host, ...(p.doc ? { parsed: p.doc } : {}), ...(p.error ? { error: p.error } : {}) }));
    } catch (e) {
      if (signal?.aborted) throw cancelled();
      return [{ id, uri: s.url, origin, name: s.url, error: (e as Error).message }];
    }
  }

  private async index(item: Item, onProgress?: (p: IndexProgress) => void, signal?: AbortSignal): Promise<DocInfo> {
    const fallback = basename(item.name, extname(item.name)) || item.name;
    let title = item.title ?? fallback;
    const report = (stage: IndexProgress['stage'], done: number, total: number, error?: string) => onProgress?.({ docId: item.id, title, stage, done, total, ...(error ? { error } : {}) });
    const old = this.one<{ hash: string; status: string; title: string }>('SELECT hash, status, title FROM docs WHERE id = ?', item.id);
    if (!old) this.sql("INSERT INTO docs(id, title, kind, uri, origin, status, updated_at) VALUES(?, ?, '', ?, ?, 'indexing', ?)").run(item.id, title, item.uri, item.origin, Date.now());
    else this.sql("UPDATE docs SET status = 'indexing' WHERE id = ?").run(item.id);
    try {
      report('parse', 0, 1);
      if (item.error) throw new ParseError(item.error);
      const bytes = await item.bytes?.();
      const hash = sha(PARSER_VERSION, item.title ?? '', bytes ?? JSON.stringify(item.parsed!.blocks));
      if (old && old.status !== 'error' && (old.hash === hash || (old.hash === `${hash}:pictures` && !this.ocr))) {
        this.sql("UPDATE docs SET status = 'ready' WHERE id = ?").run(item.id);
        title = old.title;
        report('done', 1, 1);
        return this.doc(item.id);
      }
      const parsed = item.parsed ?? (await parseBuffer(bytes!, item.name, { ocr: this.ocr, ...(signal ? { signal } : {}) }));
      if (signal?.aborted) throw cancelled();
      title = item.title ?? parsed.title ?? fallback;
      report('chunk', 0, 1);
      const chunks = chunkDoc(parsed);
      if (!chunks.length) throw new ParseError(parsed.warnings.length ? `没有读到可用的文字：${parsed.warnings.join('；')}` : '没有读到可用的文字');
      const hashes = chunks.map((c) => sha(this.embedText(title, c)).slice(0, 32));
      const warnings = [...parsed.warnings];
      let vectors: Float32Array[][] = [];
      try { vectors = await this.embedChunks(title, chunks, hashes, (d) => report('embed', d, chunks.length), signal); } catch (e) {
        if (signal?.aborted) throw cancelled();
        // searchable by keyword right away; "重建向量" fills in the rest
        warnings.push(`向量没有生成，目前只能按关键词检索：${(e as Error).message}`);
      }
      if (signal?.aborted) throw cancelled();
      report('store', 0, 1);
      // files with unread pictures are read again once a vision model is configured
      const pictures = !this.ocr && parsed.warnings.some((w) => /图片|扫描件/.test(w));
      this.store(item, title, parsed, chunks, hashes, vectors, pictures ? `${hash}:pictures` : hash, warnings);
      report('done', 1, 1);
    } catch (e) {
      const has = !!this.one('SELECT 1 FROM chunks WHERE doc_id = ? LIMIT 1', item.id);
      if (signal?.aborted || (e as ApiError).code === 'cancelled') {
        if (has) this.sql("UPDATE docs SET status = 'ready' WHERE id = ?").run(item.id); else this.sql('DELETE FROM docs WHERE id = ?').run(item.id);
        throw cancelled();
      }
      const msg = `${(e as Error).message}${has ? '。目前仍在使用上次成功读取的内容' : ''}`;
      this.sql("UPDATE docs SET status = 'error', error = ?, updated_at = ? WHERE id = ?").run(msg, Date.now(), item.id);
      report('error', 0, 1, msg);
    }
    return this.doc(item.id);
  }

  private embedText(title: string, c: { path: string[]; text: string }): string { return clip(`${[title, ...c.path].join(' › ')}\n${withoutUrls(c.text)}`, 480); }

  /** What is embedded for a chunk: the whole text, then its parts (see windows()). */
  private inputs(title: string, c: { path: string[]; text: string }): string[] { return [c.text, ...windows(c.text)].map((text) => this.embedText(title, { path: c.path, text })); }

  /** Vectors of new chunks; unchanged ones keep theirs. */
  private async embedChunks(title: string, chunks: { path: string[]; text: string }[], hashes: string[], progress: (done: number) => void, signal?: AbortSignal): Promise<Float32Array[][]> {
    const e = this.embedder;
    if (!e) return [];
    const out: Float32Array[][] = chunks.map(() => []);
    const known = this.sql('SELECT vec FROM vectors WHERE embedder = ? AND chunk_id = (SELECT c.id FROM chunks c JOIN vectors v ON v.chunk_id = c.id WHERE c.hash = ? AND v.embedder = ? LIMIT 1) ORDER BY part');
    const todo: number[] = [];
    hashes.forEach((h, i) => { const r = known.all(e.id, h, e.id) as { vec: Uint8Array }[]; if (r.length) out[i] = r.map((x) => toFloats(x.vec).slice()); else todo.push(i); });
    let done = chunks.length - todo.length;
    progress(done);
    for (let i = 0; i < todo.length; i += 16) {
      if (signal?.aborted) throw cancelled();
      const some = todo.slice(i, i + 16), texts = some.map((k) => this.inputs(title, chunks[k]!));
      const v = await e.embed(texts.flat(), 'passage', signal);
      let at = 0;
      some.forEach((k, j) => { out[k] = v.slice(at, (at += texts[j]!.length)); });
      progress((done += some.length));
    }
    return out;
  }

  private store(item: Item, title: string, parsed: ParsedDoc, chunks: Chunk[], hashes: string[], vectors: Float32Array[][], hash: string, warnings: string[]) {
    const e = this.embedder?.id;
    this.tx(() => {
      this.sql('DELETE FROM fts WHERE rowid IN (SELECT id FROM chunks WHERE doc_id = ?)').run(item.id);
      this.sql('DELETE FROM chunks WHERE doc_id = ?').run(item.id);
      const ins = this.sql('INSERT INTO chunks(doc_id, seq, section, lead, path, heads, locator, text, hash) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)');
      const vec = this.sql('INSERT INTO vectors(chunk_id, embedder, part, vec) VALUES(?, ?, ?, ?)');
      let chars = 0;
      chunks.forEach((c, i) => {
        const id = Number(ins.run(item.id, i, c.section, c.lead, JSON.stringify(c.path), JSON.stringify(c.heads), c.locator ?? null, c.text, hashes[i]!).lastInsertRowid);
        this.indexWords(id, title, c.path, c.heads, c.text);
        if (e) vectors[i]?.forEach((v, part) => vec.run(id, e, part, toBlob(v)));
        chars += c.text.length - c.lead;
      });
      this.sql("UPDATE docs SET title = ?, kind = ?, uri = ?, origin = ?, hash = ?, chars = ?, status = 'ready', error = NULL, warnings = ?, updated_at = ? WHERE id = ?")
        .run(title, parsed.kind, item.uri, item.origin, hash, chars, JSON.stringify(warnings), Date.now(), item.id);
    });
    this.vocab = null;
  }
  private indexWords(id: number, title: string, path: string[], heads: string[], text: string) {
    const h = this.tok.index([title, ...path, ...heads].join(' \n ')), b = this.tok.index(withoutUrls(text));
    this.sql('INSERT INTO fts(rowid, hw, hp, w, p) VALUES(?, ?, ?, ?, ?)').run(id, h.words, h.pairs, b.words, b.pairs);
  }

  remove(docIds: string[]): Promise<void> {
    return this.exclusive(async () => {
      this.tx(() => { for (const id of docIds) { this.sql('DELETE FROM fts WHERE rowid IN (SELECT id FROM chunks WHERE doc_id = ?)').run(id); this.sql('DELETE FROM docs WHERE id = ?').run(id); } });
      this.vocab = null;
    });
  }
  removeOrigin(origin: string): Promise<void> { return this.remove(this.all<{ id: string }>('SELECT id FROM docs WHERE origin = ?', origin).map((r) => r.id)); }

  // ───────────── models and vocabulary ─────────────
  setEmbedder(e: Embedder | null) { this.embedder = e; this.queryVectors.clear(); this.preparedVectors.clear(); this.paused.delete('embed'); }
  setReranker(r: Reranker | null) { this.reranker = r; this.paused.delete('rerank'); }
  setOcr(x: Ocr | null) { this.ocr = x; }

  setTerms(terms: string[], synonyms: string[][]) {
    const key = JSON.stringify({ terms, synonyms });
    this.tok = new Tokenizer(terms, synonyms);
    this.vocab = null;
    if (this.meta('vocabulary') === key) return;
    // segmentation changed: tokens in the index must come from the same dictionary as those of the question
    this.tx(() => {
      this.db.exec("INSERT INTO fts(fts) VALUES('delete-all')");
      const titles = new Map(this.all<{ id: string; title: string }>('SELECT id, title FROM docs').map((d) => [d.id, d.title]));
      for (const c of this.all<{ id: number; doc_id: string; path: string; heads: string; text: string }>('SELECT id, doc_id, path, heads, text FROM chunks')) this.indexWords(c.id, titles.get(c.doc_id) ?? '', JSON.parse(c.path) as string[], JSON.parse(c.heads) as string[], c.text);
      this.setMeta('vocabulary', key);
    });
  }

  rebuildVectors(onProgress?: (p: IndexProgress) => void, signal?: AbortSignal): Promise<void> {
    return this.exclusive(async () => {
      const e = this.embedder;
      if (!e) throw new Error('还没有配置向量模型');
      const docs = this.all<{ id: string; title: string; n: number }>(`SELECT d.id, d.title, count(*) n FROM chunks c JOIN docs d ON d.id = c.doc_id
        WHERE NOT EXISTS(SELECT 1 FROM vectors v WHERE v.chunk_id = c.id AND v.embedder = ?) GROUP BY d.id ORDER BY d.title`, e.id);
      for (const d of docs) {
        const rows = this.all<{ id: number; path: string; text: string }>('SELECT id, path, text FROM chunks c WHERE doc_id = ? AND NOT EXISTS(SELECT 1 FROM vectors v WHERE v.chunk_id = c.id AND v.embedder = ?) ORDER BY seq', d.id, e.id);
        // written in small steps: an interrupted rebuild continues where it stopped
        for (let i = 0; i < rows.length; i += 16) {
          if (signal?.aborted) throw cancelled();
          onProgress?.({ docId: d.id, title: d.title, stage: 'embed', done: i, total: rows.length });
          const some = rows.slice(i, i + 16), texts = some.map((r) => this.inputs(d.title, this.view(r)));
          const v = await e.embed(texts.flat(), 'passage', signal);
          let at = 0;
          this.tx(() => some.forEach((r, k) => texts[k]!.forEach((_t, part) => this.sql('INSERT OR REPLACE INTO vectors(chunk_id, embedder, part, vec) VALUES(?, ?, ?, ?)').run(r.id, e.id, part, toBlob(v[at++]!)))));
        }
        this.sql("UPDATE docs SET warnings = (SELECT json_group_array(value) FROM json_each(docs.warnings) WHERE value NOT LIKE '向量没有生成%') WHERE id = ?").run(d.id);
        onProgress?.({ docId: d.id, title: d.title, stage: 'done', done: rows.length, total: rows.length });
      }
      // complete: vectors of earlier models are only ballast now
      this.sql('DELETE FROM vectors WHERE embedder <> ?').run(e.id);
    });
  }

  // ───────────── search ─────────────
  private loadVocab() {
    if (this.vocab) return this.vocab;
    const df = new Map<string, number>(), words: string[] = [];
    for (const r of this.all<{ term: string; col: string; doc: number }>("SELECT term, col, doc FROM fts_vocab WHERE col IN ('w', 'hw', 'p')")) {
      df.set(r.term, Math.max(df.get(r.term) ?? 0, r.doc));
      if (r.col === 'w' && r.term.length > 1) words.push(r.term);
    }
    return (this.vocab = { words, df, chunks: Number(this.one<{ n: number }>('SELECT count(*) n FROM chunks')!.n) });
  }

  /** Words of the documents that a misheard or mistyped word of the question may stand for. */
  private corrections(q: QueryTokens): string[] {
    const v = this.loadVocab(), out = new Set<string>();
    const unknown = [...new Set([...q.concepts.map((c) => c.word), ...q.pairs])].filter((w) => w.length > 1 && !v.df.has(w)).slice(0, 12);
    for (const w of unknown) {
      const han = /\p{Script=Han}/u.test(w);
      if (!han && w.length < 5) continue;
      const near = v.words.filter((x) => (han ? x.length === w.length && soundsAlike(x, w) : /^[a-z]/.test(x) && oneTypo(x, w)));
      for (const x of near.sort((a, b) => (v.df.get(b) ?? 0) - (v.df.get(a) ?? 0)).slice(0, 2)) out.add(x);
    }
    return [...out];
  }

  private originFilter(origin: string[] | undefined, col: string): { sql: string; args: SQLInputValue[] } {
    return origin?.length ? { sql: ` AND ${col} IN (SELECT c.id FROM chunks c JOIN docs d ON d.id = c.doc_id WHERE d.origin IN (SELECT value FROM json_each(?)))`, args: [JSON.stringify(origin)] } : { sql: '', args: [] };
  }
  private match(expr: string, origin: string[] | undefined, limit: number): number[] {
    // the plus sign: without it SQLite runs the whole text search again for every passage of the product, which takes seconds and blocks the program
    const f = this.originFilter(origin, '+fts.rowid');
    return this.all<{ id: number }>(`SELECT rowid AS id FROM fts WHERE fts MATCH ?${f.sql} ORDER BY bm25(fts, ${BM25}) LIMIT ?`, expr, ...f.args, limit).map((r) => r.id);
  }
  private keyword(words: string[], pairs: string[], origin: string[] | undefined, limit: number): number[] {
    const parts = [words.length ? `{hw w} : (${words.map(quote).join(' OR ')})` : '', pairs.length ? `{hp p} : (${pairs.map(quote).join(' OR ')})` : ''].filter(Boolean);
    return parts.length ? this.match(parts.join(' OR '), origin, limit) : [];
  }

  /** Give a section dedicated to a topic a chance even when the body search is full of incidental mentions.
   *  Contiguous pairs also find compound headings split differently by the tokenizer. */
  private headings(q: QueryTokens, origin?: string[]): number[] {
    const groups = q.concepts.filter((c) => c.word.length >= 2);
    if (!groups.length || groups.length > 6) return [];
    const clauses = groups.map((c) => {
      const forms = [...new Set([c.word, ...c.alts])].slice(0, 12);
      const terms = forms.map((w) => 'hw : ' + quote(w));
      for (const w of forms) {
        if (/^\p{Script=Han}{2,16}$/u.test(w)) terms.push('hp : ' + quote(this.tok.index(w).pairs));
      }
      return '(' + terms.join(' OR ') + ')';
    });
    return this.match(clauses.join(' AND '), origin, 12);
  }

  private async queryVector(text: string, signal?: AbortSignal): Promise<Float32Array | null> {
    const e = this.embedder;
    if (!e) return null;
    const hit = this.queryVectors.get(text);
    if (hit) return hit;
    const v = await this.model('embed', '向量模型', Math.max(8000, 2 * this.budget), () => e.embed([text], 'query', signal), signal);
    if (!v?.[0]) return null;
    this.queryVectors.set(text, v[0]);
    if (this.queryVectors.size > 200) this.queryVectors.delete(this.queryVectors.keys().next().value!);
    return v[0];
  }
  /** Runs a model call; any failure becomes null plus a log line. */
  private async model<T>(key: string, name: string, ms: number, f: () => Promise<T>, signal?: AbortSignal): Promise<T | null> {
    if ((this.paused.get(key) ?? 0) > Date.now()) return null;
    try { return await within(f(), ms, name); } catch (e) {
      if (signal?.aborted) throw cancelled();
      this.paused.set(key, Date.now() + 15_000);
      this.log(`${name}暂时不可用，已自动降级：${(e as Error).message}`);
      return null;
    }
  }

  private nearest(q: Float32Array, origin: string[] | undefined, limit: number): { id: number; cos: number }[] {
    const id = this.embedder!.id, f = this.originFilter(origin, 'chunk_id'), blob = toBlob(q);
    // a chunk is as close as its closest part
    if (this.vec) return this.all<{ id: number; d: number }>(`SELECT chunk_id AS id, min(vec_distance_cosine(vec, ?)) AS d FROM vectors WHERE embedder = ? AND length(vec) = ?${f.sql} GROUP BY chunk_id ORDER BY d LIMIT ?`, blob, id, blob.length, ...f.args, limit).map((r) => ({ id: r.id, cos: 1 - r.d }));
    const best = new Map<number, number>();
    for (const r of this.sql(`SELECT chunk_id AS id, vec FROM vectors WHERE embedder = ? AND length(vec) = ?${f.sql}`).iterate(id, blob.length, ...f.args) as Iterable<{ id: number; vec: Uint8Array }>) best.set(r.id, Math.max(best.get(r.id) ?? -1, cosine(q, toFloats(r.vec))));
    return [...best].map(([i, cos]) => ({ id: i, cos })).sort((a, b) => b.cos - a.cos).slice(0, limit);
  }

  /** The part of each long candidate that fits the question best, by meaning and by words. */
  private focus(q: QueryTokens, wide: string[], v: Float32Array | null, rows: ChunkRow[]): Map<number, string> {
    // general vocabulary counts as well, otherwise nothing speaks for the right part of an English passage
    const more: QueryTokens = { ...q, concepts: [...q.concepts, ...wide.map((word) => ({ word, alts: [] }))] };
    const out = new Map<number, string>(), cos = new Map<string, number>();
    if (v) for (const r of this.all<{ id: number; part: number; vec: Uint8Array }>('SELECT chunk_id AS id, part, vec FROM vectors WHERE embedder = ? AND part > 0 AND length(vec) = ? AND chunk_id IN (SELECT value FROM json_each(?))', this.embedder!.id, v.byteLength, JSON.stringify(rows.map((r) => r.id)))) cos.set(`${r.id}:${r.part}`, cosine(v, toFloats(r.vec)));
    for (const r of rows) {
      const parts = windows(r.text);
      let best = -Infinity;
      parts.forEach((text, i) => {
        const s = (cos.get(`${r.id}:${i + 1}`) ?? 0) + 0.3 * this.coverOf(q, text) + (wide.length ? 0.3 * this.coverOf(more, text) : 0);
        if (s > best) { best = s; out.set(r.id, text); }
      });
    }
    return out;
  }

  private rows(ids: number[]): Map<number, ChunkRow> {
    return new Map(this.all<ChunkRow>(`SELECT c.id, c.doc_id, c.seq, c.section, c.lead, c.path, c.locator, c.text, d.title, d.uri FROM chunks c JOIN docs d ON d.id = c.doc_id WHERE c.id IN (SELECT value FROM json_each(?))`, JSON.stringify(ids)).map((r) => [r.id, r]));
  }

  async search(query: string, opts: SearchOptions = {}): Promise<Hit[]> {
    const { signal, origin } = opts, topK = opts.topK ?? 8, rerankTop = opts.rerankTop ?? Math.round(Math.min(30, Math.max(MIN_RERANK, this.budget / (this.pace || 1))));
    if (signal?.aborted) throw cancelled();
    const text = query.trim();
    if (!text) return [];
    const q = this.tok.query(text);
    const cand = new Map<number, Candidate>();
    const feed = (ids: number[], key: 'keywordRank' | 'vectorRank' | 'wideRank' | 'latinRank' | 'headingRank', w: number) => ids.forEach((id, i) => {
      const c = cand.get(id) ?? { id, rrf: 0 };
      c.rrf += w / (RRF_K + i + 1); c[key] = i + 1; cand.set(id, c);
    });
    const words = [...new Set(q.concepts.flatMap((c) => [c.word, ...c.alts]))];
    feed(this.keyword(words, q.pairs, origin, 40), 'keywordRank', WEIGHT.keyword);
    const headings = this.headings(q, origin);
    feed(headings, 'headingRank', WEIGHT.heading);
    const heard = this.corrections(q);
    const wide = [...new Set([...q.wide, ...heard, ...(heard.length ? this.tok.query(heard.join(' ')).wide : [])])];
    // general vocabulary, once per script: in one query the Chinese passages would push all English ones off the list
    const isHan = (w: string) => /\p{Script=Han}/u.test(w);
    if (wide.some(isHan)) feed(this.keyword([...words, ...wide.filter(isHan)], [], origin, 40), 'wideRank', WEIGHT.wide);
    if (wide.some((w) => !isHan(w))) feed(this.keyword([...words, ...wide].filter((w) => !isHan(w)), [], origin, 40), 'latinRank', WEIGHT.wide);
    const v = await this.queryVector(text, signal);
    const cos = new Map<number, number>();
    if (v) { const near = this.nearest(v, origin, 40); near.forEach((n) => cos.set(n.id, n.cos)); feed(near.map((n) => n.id), 'vectorRank', WEIGHT.vector); }

    // the same text as Word and PDF, or repeated boilerplate: one copy is enough, and reranking it twice costs time
    const leads = (c: Candidate, n: number) => Math.min(c.keywordRank ?? 99, c.vectorRank ?? 99, c.wideRank ?? 99, c.latinRank ?? 99, c.headingRank ?? 99) <= n;
    const ranked = [...cand.values()].sort((a, b) => Number(leads(b, QUOTA)) - Number(leads(a, QUOTA)) || b.rrf - a.rrf).slice(0, Math.max(rerankTop, topK) * 2);
    const rows = this.rows(ranked.map((c) => c.id));
    let list: Candidate[] = [];
    const seen: { units: number; pairs: Set<string> }[] = [];
    for (const c of ranked) {
      const r = rows.get(c.id);
      if (!r || list.length >= Math.max(rerankTop, topK)) continue;
      const me = { units: units(r.text), pairs: bigramSet(r.text) };
      if (seen.some((s) => duplicate(s, me))) continue;
      seen.push(me); list.push(c);
    }

    const best = (WEIGHT.keyword + (v ? WEIGHT.vector : 0) + 2 * WEIGHT.wide + (headings.length ? WEIGHT.heading : 0)) / (RRF_K + 1);
    const score = new Map(list.map((c) => [c.id, c.rrf / best]));
    const focus = this.focus(q, wide, v, list.map((c) => rows.get(c.id)!));
    const r = this.reranker;
    let reranked: Map<number, number> | null = null;
    if (r && opts.rerank !== false && list.length) {
      const top = list.slice(0, rerankTop), t = performance.now();
      const s = await this.model('rerank', '重排模型', Math.max(15_000, 5 * this.budget), () => r.rerank(text, top.map((c) => { const x = rows.get(c.id)!, w = this.view(x); return this.embedText(x.title, { path: w.path, text: focus.get(c.id) ?? w.text }); }), signal), signal);
      if (s) {
        const ms = (performance.now() - t) / top.length;
        this.pace = this.pace ? this.pace * 0.6 + ms * 0.4 : ms;
        reranked = new Map(top.map((c, i) => [c.id, s[i]!]));
        top.forEach((c, i) => { const p = Math.min(1 - 1e-6, Math.max(1e-6, s[i]!)); score.set(c.id, 1 / (1 + Math.exp(-(Math.log(p / (1 - p)) + RRF_SHARE * (score.get(c.id)! - 0.5))))); });
        list = top;
      }
    }
    const byScore = (a: Candidate, b: Candidate) => score.get(b.id)! - score.get(a.id)!;
    list.sort(byScore);
    if (reranked && topK >= 6 && list.length > topK) {
      const rest = list.slice(topK - SLOTS), first = rest.filter((c) => leads(c, 1)).slice(0, SLOTS);
      list = [...list.slice(0, topK - SLOTS), ...rest.filter((c) => !first.includes(c)).slice(0, SLOTS - first.length), ...first].sort(byScore);
    }

    return list.slice(0, topK).map((c) => {
      const x = rows.get(c.id)!, part = focus.get(c.id), cs = cos.get(c.id), path = JSON.parse(x.path) as string[];
      const hit: Hit = { chunkId: c.id, docId: x.doc_id, title: x.title, uri: x.uri, path, ...(x.locator ? { locator: x.locator } : {}), text: x.text, ...(part ? { focus: part } : {}), score: Math.min(1, score.get(c.id)!) };
      if (opts.debug) hit.debug = {
        ...(c.keywordRank ? { keywordRank: c.keywordRank } : {}), ...(c.vectorRank ? { vectorRank: c.vectorRank } : {}), ...(c.wideRank || c.latinRank ? { wideRank: Math.min(c.wideRank ?? 99, c.latinRank ?? 99) } : {}),
        rrf: c.rrf, ...(reranked ? { rerank: reranked.get(c.id)! } : {}), ...(cs === undefined ? {} : { cosine: cs }), coverage: this.coverOf(q, `${x.title} ${path.join(' ')} ${x.text}`),
      };
      return hit;
    });
  }
  private view(r: { path: string; text: string }): { path: string[]; text: string } { return { path: JSON.parse(r.path) as string[], text: r.text }; }

  private coverOf(q: QueryTokens, text: string): number {
    const v = this.loadVocab(), t = normalize(text), tokens = new Set(this.tok.index(text).words.split(' '));
    let sum = 0, got = 0;
    for (const c of q.concepts) {
      const w = Math.log((v.chunks + 1) / ((v.df.get(c.word) ?? 0) + 0.5)) + 0.1;
      if (w <= 0) continue;
      sum += w;
      if ([c.word, ...c.alts].some((x) => (/\p{Script=Han}/u.test(x) ? t.includes(x.replaceAll(' ', '')) : x.split(' ').every((y) => tokens.has(y))))) got += w;
    }
    return sum ? got / sum : 0;
  }
  coverage(question: string, text: string): number { return this.coverOf(this.tok.query(question), text); }
  words(text: string): string[] { return this.tok.content(text); }

  async similarity(question: string, others: string[], signal?: AbortSignal): Promise<number[] | null> {
    // both sides are questions, so both go in as passages: the query instruction is for matching questions to documents
    const e = this.embedder;
    if (!e || !others.length) return null;
    const embed = (texts: string[]) => this.model('embed', '向量模型', Math.max(8000, 2 * this.budget), () => e.embed(texts, 'passage', signal), signal);
    // Several questions may be compared at the same time. Each keeps the vectors it needs, whatever happens to the cache meanwhile, and
    // the prepared questions, a few hundred of them, are worked out once and not by everybody who waits for them.
    const known = new Map<string, Float32Array>(), missing = () => [...new Set(others)].filter((t) => { const v = this.preparedVectors.get(t); if (v) known.set(t, v); return !known.has(t); });
    if (missing().length) {
      const turn = this.preparing.then(async () => {
        const need = missing(), v = need.length ? await embed(need) : [];
        if (v && this.embedder === e) need.forEach((t, i) => { known.set(t, v[i]!); this.preparedVectors.set(t, v[i]!); });
      });
      this.preparing = turn.catch(() => {});
      await turn;
      if (missing().length) return null;
      for (const t of this.preparedVectors.keys()) { if (this.preparedVectors.size <= 5000) break; this.preparedVectors.delete(t); }
    }
    const a = known.get(question) ?? (await embed([question]))?.[0];
    return a ? others.map((t) => cosine(a, known.get(t)!)) : null;
  }

  context(hit: Hit, max = 700): string {
    const c = this.one<{ doc_id: string; seq: number; section: number }>('SELECT doc_id, seq, section FROM chunks WHERE id = ?', hit.chunkId);
    if (!c) return hit.text;
    const sec = this.all<{ id: number; seq: number; lead: number; text: string }>('SELECT id, seq, lead, text FROM chunks WHERE doc_id = ? AND section = ? AND seq BETWEEN ? AND ? ORDER BY seq', c.doc_id, c.section, c.seq - 3, c.seq + 3);
    let from = sec.findIndex((s) => s.id === hit.chunkId), to = from;
    if (from < 0) return hit.text;
    let size = units(sec[from]!.text);
    // what comes after explains more often than what came before
    for (let grown = true; grown;) {
      grown = false;
      for (const k of [to + 1, from - 1]) {
        const s = sec[k];
        if (!s || size + units(s.text) - s.lead > max) continue;
        size += units(s.text) - s.lead; if (k > to) to = k; else from = k;
        grown = true;
      }
    }
    return joinChunks(sec.slice(from, to + 1));
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.statements.clear();
    this.db.close();
  }
}

function duplicate(kept: { units: number; pairs: Set<string> }, next: { units: number; pairs: Set<string> }): boolean {
  // a shorter text already contained in a better hit adds nothing; a longer one might
  return next.units <= kept.units * 1.25 && containment(kept.pairs, next.pairs) >= (next.units <= kept.units ? 0.88 : 0.93);
}
