// The real models on this computer, as TypeScript and as the bundled file the desktop app ships.
// Needs SMARTPRESALES_MODELS (folder with bge-small-zh-v1.5 and bge-reranker-base) and SP_LIVE=1.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';
import { afterAll, describe, expect, it } from 'vitest';
import { cosine } from '../../src/rag/kb.ts';
import { createLocalModels, type LocalModels } from '../../src/rag/models/local.ts';

const dir = process.env.SMARTPRESALES_MODELS ?? '', live = process.env.SP_LIVE === '1' && existsSync(join(dir, 'bge-small-zh-v1.5'));
const src = join(import.meta.dirname, '../../src/workers/embed-worker.ts');
// next to the package, so that the external onnxruntime-node is found
const out = join(import.meta.dirname, '../../.tmp-worker');

const open: LocalModels[] = [];
const models = (workerPath: string, o = {}) => { const m = createLocalModels({ workerPath, embedDir: join(dir, 'bge-small-zh-v1.5'), rerankDir: join(dir, 'bge-reranker-base'), threads: 2, ...o }); open.push(m); return m; };

/** ends the newest worker of this process, the way a crash or an impatient user would */
const kill = () => { execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid} and Name='node.exe'" | Where-Object { $_.CommandLine -match 'embed-worker.ts' } | Sort-Object CreationDate | Select-Object -Last 1 | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`]); };

describe.runIf(live)('本地向量和重排模型', () => {
  afterAll(() => { for (const m of open) m.close(); rmSync(out, { recursive: true, force: true }); });

  async function works(m: LocalModels) {
    const [q] = await m.embedder!.embed(['工人能用手机报工吗'], 'query');
    const [a, b, long] = await m.embedder!.embed(['现场人员拿手机扫码，填写完成数量。', '仓库每月盘点一次，差异要复盘。', '长文本'.repeat(3000)], 'passage');
    expect(q).toHaveLength(512);
    for (const v of [q!, a!, b!, long!]) expect(Math.hypot(...v)).toBeCloseTo(1, 3);
    expect(cosine(q!, a!)).toBeGreaterThan(cosine(q!, b!) + 0.1);
    const s = await m.reranker!.rerank('工人能用手机报工吗', ['仓库每月盘点一次，差异要复盘。', '工人可以用手机扫工位码报工。', '工人可以用手机扫工位码报工。'.repeat(200)]);
    expect(s[0]).toBeLessThan(0.1); expect(s[1]).toBeGreaterThan(0.8);
    // the order in a batch does not change the result
    const [again] = await m.embedder!.embed(['现场人员拿手机扫码，填写完成数量。'], 'passage');
    expect(cosine(a!, again!)).toBeGreaterThan(0.995);
  }
  it('直接运行 TypeScript', async () => { await works(models(src)); }, 120_000);
  it('打包成单个文件后运行', async () => {
    mkdirSync(out, { recursive: true });
    await build({ entryPoints: [src], bundle: true, platform: 'node', format: 'esm', target: 'node24', external: ['onnxruntime-node'], outfile: join(out, 'embed-worker.mjs'), logLevel: 'warning' });
    await works(models(join(out, 'embed-worker.mjs')));
  }, 120_000);
  it('空闲的进程被杀掉后，下一次调用重新启动', async () => {
    const m = models(src);
    await m.embedder!.embed(['a'], 'passage');
    kill();
    expect(await m.embedder!.embed(['甲', '乙'], 'passage')).toHaveLength(2);
  }, 120_000);
  it('正在处理时进程被杀掉，重新启动后做完', async () => {
    const log: string[] = [], m = models(src, { log: (l: string) => log.push(l) });
    await m.embedder!.embed(['a'], 'passage');
    const running = m.embedder!.embed(Array.from({ length: 400 }, (_, i) => `第 ${i} 段说明文字。`.repeat(20)), 'passage');
    // let the first batch start
    await new Promise((ok) => setTimeout(ok, 300));
    kill();
    expect(await running).toHaveLength(400);
    expect(log.join()).toContain('正在重新启动');
  }, 120_000);
});
