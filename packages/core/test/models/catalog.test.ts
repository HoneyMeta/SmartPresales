// Downloading models: a real little web server that breaks off, refuses to resume, or sends the wrong bytes.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CATALOG, downloadModel, installed, removeModel, sizeOf, type LocalModel } from '../../src/models/catalog.ts';

const body = Buffer.from(Array.from({ length: 200_000 }, (_, i) => i % 251)), sha256 = createHash('sha256').update(body).digest('hex');
let server: Server, base = '', root = '';
const seen: { url: string; range?: string }[] = [];
let breakOnce = true;
beforeAll(async () => {
  server = createServer((q, r) => {
    const range = q.headers.range, from = Number(/bytes=(\d+)-/.exec(range ?? '')?.[1] ?? 0); seen.push({ url: q.url!, ...(range ? { range } : {}) });
    if (q.url === '/missing') { r.writeHead(404); r.end(); return; }
    if (q.url === '/wrong') { r.writeHead(200); r.end(Buffer.alloc(body.length, 1)); return; }
    if (q.url === '/breaks' && breakOnce) { breakOnce = false; r.writeHead(200, { 'content-length': body.length }); r.write(body.subarray(0, 80_000), () => setTimeout(() => r.destroy(), 50)); return; }
    if (q.url === '/no-resume' || !from) { r.writeHead(200); r.end(body); return; }
    r.writeHead(206); r.end(body.subarray(from));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); rmSync(root, { recursive: true, force: true }); });
beforeEach(() => { if (root) rmSync(root, { recursive: true, force: true }); root = mkdtempSync(join(tmpdir(), 'sp-models-')); seen.length = 0; breakOnce = true; });
const model = (...urls: string[]): LocalModel => ({ id: 'm', kind: 'embed', name: '测试模型', note: '', license: 'MIT', dir: 'embed/m', files: [{ path: 'a/model.onnx', size: body.length, sha256, urls: urls.map((u) => base + u) }] });
const file = () => join(root, 'embed/m/a/model.onnx');

describe('模型下载', () => {
  it('下载、校验、登记，进度走到头；装好的不再下载，删除后干净', async () => {
    const m = model('/ok'), done: number[] = [];
    expect(await installed(root, m)).toBe(false);
    await downloadModel(root, m, { onProgress: (p) => done.push(p.done) });
    expect(await installed(root, m)).toBe(true); expect(readFileSync(file()).equals(body)).toBe(true); expect(done.at(-1)).toBe(sizeOf(m));
    await downloadModel(root, m); expect(seen).toHaveLength(1);
    await removeModel(root, m); expect(existsSync(join(root, 'embed/m'))).toBe(false);
  });
  it('中途断开后接着下，不从头来', async () => {
    await downloadModel(root, model('/breaks'));
    expect(seen).toHaveLength(2); expect(Number(/\d+/.exec(seen[1]!.range!)![0])).toBeGreaterThan(0); expect(readFileSync(file()).equals(body)).toBe(true);
  });
  it('镜像不支持续传时重新下，内容仍然正确', async () => {
    mkdirSync(join(root, 'embed/m/a'), { recursive: true }); writeFileSync(file() + '.part', body.subarray(0, 1000));
    await downloadModel(root, model('/no-resume'));
    expect(seen[0]!.range).toBe('bytes=1000-'); expect(readFileSync(file()).equals(body)).toBe(true);
  });
  it('一个镜像没有文件或内容不对，就换下一个', async () => {
    await downloadModel(root, model('/missing', '/wrong', '/ok'));
    expect(seen.map((s) => s.url)).toEqual(['/missing', '/wrong', '/ok']); expect(readFileSync(file()).equals(body)).toBe(true);
  });
  it('全都不行时说清楚是哪个文件，也不留下看起来装好的模型', async () => {
    const m = model('/wrong');
    await expect(downloadModel(root, m)).rejects.toThrow('下载失败：a/model.onnx（校验不一致，已丢弃）');
    expect(await installed(root, m)).toBe(false); expect(existsSync(file())).toBe(false);
  });
  it('取消就停下', async () => { const c = new AbortController(); c.abort(); await expect(downloadModel(root, model('/ok'), { signal: c.signal })).rejects.toThrow('已取消'); expect(seen).toHaveLength(0); });
  it('目录里的模型信息完整：有许可、校验值，下载地址全部是 https', () => {
    expect(new Set(CATALOG.map((m) => m.id)).size).toBe(CATALOG.length);
    for (const m of CATALOG) { expect(m.license, m.id).toBeTruthy(); expect(m.files.length, m.id).toBeGreaterThan(0); for (const f of m.files) { expect(f.sha256, `${m.id}/${f.path}`).toMatch(/^[0-9a-f]{64}$/); expect(f.path).not.toMatch(/\.\.|^\//); expect(f.urls.length).toBeGreaterThan(0); for (const u of f.urls) expect(u).toMatch(/^https:\/\//); } }
  });
});
