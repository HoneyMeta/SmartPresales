import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiEmbedder, createApiReranker } from '../../src/rag/models/api.ts';
import { createLocalModels, isModelDir } from '../../src/rag/models/local.ts';

type Call = { url: string; body: any; key: string };
/** Answers each request with the next handler; the last one repeats. */
function server(...handlers: ((c: Call) => [number, unknown, Record<string, string>?])[]) {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    const c = { url: String(url), body: JSON.parse(String(init.body)), key: new Headers(init.headers).get('authorization') ?? '' };
    calls.push(c);
    const [status, body, headers] = handlers[Math.min(calls.length, handlers.length) - 1]!(c);
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  }) as typeof fetch;
  return { calls, fetchFn };
}
const vectors = (c: Call, dim = 3): [number, unknown] => [200, { data: (c.body.input as string[]).map((t, index) => ({ index, embedding: Array.from({ length: dim }, (_, i) => t.length + i) })) }];
const cfg = { provider: 'p', baseUrl: 'https://api.test/v1', apiKey: 'key-aaaaaa', model: 'text-embedding-v4' };

describe('在线向量接口', () => {
  it('自动得到维度，分批发送，顺序按 index', async () => {
    const s = server((c) => { const [st, b] = vectors(c); (b as { data: unknown[] }).data.reverse(); return [st, b]; });
    const e = createApiEmbedder({ ...cfg, fetchFn: s.fetchFn, batch: 2 });
    expect(e.dim).toBe(0);
    const v = await e.embed(['a', 'bb', 'ccc'], 'passage');
    expect(v.map((x) => x[0])).toEqual([1, 2, 3]);
    expect(e.dim).toBe(3);
    expect(s.calls.map((c) => [c.url, c.body.input.length, c.key])).toEqual([['https://api.test/v1/embeddings', 2, 'Bearer key-aaaaaa'], ['https://api.test/v1/embeddings', 1, 'Bearer key-aaaaaa']]);
  });
  it('BGE 中文模型的问题带检索前缀，资料不带', async () => {
    const s = server(vectors), e = createApiEmbedder({ ...cfg, model: 'BAAI/bge-large-zh-v1.5', fetchFn: s.fetchFn });
    await e.embed(['报工'], 'query'); await e.embed(['报工'], 'passage');
    expect(s.calls.map((c) => c.body.input[0])).toEqual(['为这个句子生成表示以用于检索相关文章：报工', '报工']);
  });
  it('限流时按 retry-after 等待后重试；key 无效时换下一个', async () => {
    const s = server(() => [429, { error: { message: 'slow down' } }, { 'retry-after': '0.01' }], vectors);
    expect(await createApiEmbedder({ ...cfg, fetchFn: s.fetchFn }).embed(['a'], 'passage')).toHaveLength(1);
    const t = server((c) => (c.key.includes('bad') ? [401, { error: { message: 'invalid' } }] : vectors(c)));
    await createApiEmbedder({ ...cfg, apiKey: 'bad-key-1,good-key-2', fetchFn: t.fetchFn }).embed(['a'], 'passage');
    expect(t.calls.map((c) => c.key)).toEqual(['Bearer bad-key-1', 'Bearer good-key-2']);
  });
  it('一批太多、单条太长时自动缩小', async () => {
    const s = server((c) => (c.body.input.length > 2 ? [400, { error: { message: 'batch size is invalid, it should not be larger than 2' } }] : c.body.input.some((t: string) => t.length > 600) ? [400, { error: { message: 'input length exceeds the token limit' } }] : vectors(c)));
    const v = await createApiEmbedder({ ...cfg, fetchFn: s.fetchFn }).embed(['长'.repeat(1900), '二', '三', '四'], 'passage');
    expect(v).toHaveLength(4);
    expect(v.map((x) => x[0]).slice(1)).toEqual([1, 1, 1]);
  });
  it('维度不一致、模型不对时说清原因，不泄露 key', async () => {
    await expect(createApiEmbedder({ ...cfg, dim: 5, fetchFn: server((c) => vectors(c, 3)).fetchFn }).embed(['a'], 'passage')).rejects.toThrow('向量维度不一致');
    await expect(createApiEmbedder({ ...cfg, fetchFn: server(() => [404, { error: { message: 'model not found key-aaaaaa' } }]).fetchFn }).embed(['a'], 'passage')).rejects.toThrow(/地址或模型不存在(?!.*key-aaaaaa)/);
    await expect(createApiEmbedder({ ...cfg, fetchFn: server(vectors).fetchFn }).embed(['a'], 'passage', AbortSignal.abort())).rejects.toMatchObject({ code: 'cancelled' });
  });
});

describe('在线重排接口', () => {
  it('Jina / Cohere / 硅基流动格式', async () => {
    const s = server(() => [200, { results: [{ index: 1, relevance_score: 0.9 }, { index: 0, relevance_score: 0.2 }] }]);
    expect(await createApiReranker({ ...cfg, model: 'bge-reranker', fetchFn: s.fetchFn }).rerank('q', ['a', 'b'])).toEqual([0.2, 0.9]);
    expect(s.calls[0]).toMatchObject({ url: 'https://api.test/v1/rerank', body: { query: 'q', documents: ['a', 'b'], top_n: 2 } });
  });
  it('阿里云百炼格式，填的是聊天地址也能用', async () => {
    const s = server(() => [200, { output: { results: [{ index: 0, relevance_score: 0.7 }] } }]);
    expect(await createApiReranker({ ...cfg, baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'gte-rerank-v2', fetchFn: s.fetchFn }).rerank('q', ['a'])).toEqual([0.7]);
    expect(s.calls[0]).toMatchObject({ url: 'https://dashscope.aliyuncs.com/api/v1/services/rerank/text-rerank/text-rerank', body: { input: { query: 'q', documents: ['a'] } } });
  });
  it('返回原始分值的服务换算成 0～1；没有结果时报错', async () => {
    const [a, b] = await createApiReranker({ ...cfg, fetchFn: server(() => [200, [{ index: 0, score: 4 }, { index: 1, score: -4 }]]).fetchFn }).rerank('q', ['a', 'b']);
    expect(a).toBeGreaterThan(0.95); expect(b).toBeLessThan(0.05);
    await expect(createApiReranker({ ...cfg, fetchFn: server(() => [200, {}]).fetchFn }).rerank('q', ['a'])).rejects.toThrow('重排模型');
    expect(await createApiReranker({ ...cfg, fetchFn: server().fetchFn }).rerank('q', [])).toEqual([]);
  });
});

describe('本地模型进程', () => {
  let dir = '';
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sp-models-')); });
  afterEach(async () => { for (let i = 0; i < 10; i++) try { rmSync(dir, { recursive: true, force: true }); return; } catch { await new Promise((r) => setTimeout(r, 100)); } });
  const model = (name: string) => {
    const d = join(dir, name);
    mkdirSync(join(d, 'onnx'), { recursive: true });
    for (const f of ['tokenizer.json', 'tokenizer_config.json', 'onnx/model_int8.onnx']) writeFileSync(join(d, f), '{}');
    writeFileSync(join(d, 'config.json'), '{"hidden_size":2,"max_position_embeddings":512}');
    return d;
  };
  /** Speaks the same protocol as the real worker: the process id goes into the vector, some texts misbehave. */
  const worker = () => {
    const f = join(dir, 'worker.mjs');
    writeFileSync(f, `import { existsSync, writeFileSync } from 'node:fs';
      process.on('message', async (m) => {
        const { texts = [], passages, dim } = m.args, flag = ${JSON.stringify(join(dir, 'crashed'))};
        if (texts.some((t) => t.includes('崩溃一次')) && !existsSync(flag)) { writeFileSync(flag, ''); process.exit(3); }
        if (texts.some((t) => t.includes('总是崩溃'))) process.exit(4);
        const value = passages ? Float32Array.from(passages, (p) => p.length / 10) : Float32Array.from(texts.flatMap((t) => [process.pid, t.length]));
        process.send({ id: m.id, ok: true, value });
      });
      process.on('disconnect', () => process.exit(0));`);
    return f;
  };
  it('两个模型共用一个进程，分批，空闲后退出并能再启动', async () => {
    const m = createLocalModels({ workerPath: worker(), embedDir: model('bge-small-zh-v1.5'), rerankDir: model('bge-reranker-base'), idleMs: 300 });
    try {
      expect(m.embedder).toMatchObject({ id: 'local/bge-small-zh-v1.5@2', dim: 2 });
      const v = await m.embedder!.embed(Array.from({ length: 40 }, (_, i) => 'x'.repeat(i + 1)), 'passage');
      expect(v.map((x) => x[1])).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
      const [q] = await m.embedder!.embed(['报工'], 'query');
      expect(q![1]).toBe('为这个句子生成表示以用于检索相关文章：报工'.length);
      expect((await m.reranker!.rerank('q', ['ab', 'abcde'])).map((x) => Number(x.toFixed(2)))).toEqual([0.2, 0.5]);
      const pid = v[0]![0];
      await new Promise((r) => setTimeout(r, 900));
      expect((await m.embedder!.embed(['a'], 'passage'))[0]![0]).not.toBe(pid);
    } finally { m.close(); }
    await expect(m.embedder!.embed(['a'], 'query')).rejects.toThrow('已关闭');
  });
  it('崩溃后自动重启一次；反复崩溃时报错而不是卡住', async () => {
    const log: string[] = [], m = createLocalModels({ workerPath: worker(), embedDir: model('bge-small-zh-v1.5'), log: (l) => log.push(l) });
    try {
      expect(await m.embedder!.embed(['崩溃一次'], 'passage')).toHaveLength(1);
      expect(log.join()).toContain('正在重新启动');
      await expect(m.embedder!.embed(['总是崩溃'], 'passage')).rejects.toThrow('意外退出');
      expect(await m.embedder!.embed(['好了'], 'passage')).toHaveLength(1);
      await expect(m.embedder!.embed(['a'], 'query', AbortSignal.abort())).rejects.toMatchObject({ code: 'cancelled' });
    } finally { m.close(); }
  });
  it('模型目录不完整时马上说清楚', () => {
    const d = model('bge-small-zh-v1.5');
    expect(isModelDir(d)).toBe(true);
    rmSync(join(d, 'tokenizer.json'));
    expect(isModelDir(d)).toBe(false);
    expect(() => createLocalModels({ workerPath: 'x', embedDir: d })).toThrow('模型文件不完整');
  });
});
