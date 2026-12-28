import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openKnowledgeBase } from '../../src/rag/kb.ts';
import { download, fetchPages } from '../../src/rag/parse/web.ts';
import { makePdf, setLines } from './fake.ts';

const hits: string[] = [];
let base = '', srv: Server;
const html = (title: string, body: string) => `<html><head><title>${title}</title></head><body><h1>${title}</h1>${body}</body></html>`;
const para = (t: string) => `<p>${`${t}的说明写在这一段里，供现场人员查阅。`.repeat(4)}</p>`;
const pages: Record<string, (q: IncomingMessage, r: ServerResponse) => void> = {
  '/docs/': (_q, r) => r.end(html('文档首页', `${para('总览')}<a href="a.html">甲</a><a href="./b.html#x">乙</a><a href="/other/c.html">外面</a><a href="https://example.com/">别家</a><a href="logo.png">图</a><a href="spec.pdf">规范</a><a href="gone.html">坏链</a>`)),
  '/docs/a.html': (_q, r) => r.end(html('甲页', `${para('报工')}<a href="deep.html">更深</a><a href="./">回首页</a>`)),
  '/docs/b.html': (_q, r) => { r.setHeader('content-type', 'text/html; charset=gbk'); r.end(Buffer.concat([Buffer.from('<html><body><p>'), Buffer.from('d6cac1bfd7b7cbdd', 'hex'), Buffer.from('</p></body></html>')])); },
  '/docs/deep.html': (_q, r) => r.end(html('深页', para('点检'))),
  '/docs/spec.pdf': (_q, r) => { r.setHeader('content-type', 'application/pdf'); r.end(makePdf([{ texts: setLines('采集协议支持 OPC UA 与 MQTT。', 72, 700) }])); },
  '/other/c.html': (_q, r) => r.end(html('外面', para('无关'))),
  '/spa': (_q, r) => r.end('<html><head><title>应用</title></head><body><div id="app"></div><script src="x.js"></script></body></html>'),
  '/slow': () => { /* never answers */ },
  '/big': (_q, r) => { r.write('x'.repeat(5000)); r.write('x'.repeat(5000)); r.end(); },
  '/login': (_q, r) => { r.statusCode = 401; r.end(); },
};
beforeAll(async () => {
  srv = createServer((q, r) => {
    hits.push(q.url!);
    const f = pages[q.url!];
    if (!f) { r.statusCode = 404; r.end('no'); return; }
    if (!/pdf|gbk/.test(q.url!)) r.setHeader('content-type', 'text/html; charset=utf-8');
    f(q, r);
  });
  await new Promise<void>((ok) => { srv.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
});
afterAll(() => { srv.closeAllConnections(); srv.close(); });

describe('网页', () => {
  it('只抓同一网站、同一目录下的页面，按层数和页数限制', async () => {
    hits.length = 0;
    const p = await fetchPages(`${base}/docs/`, { depth: 1 });
    expect(p.map((x) => x.url.replace(base, ''))).toEqual(['/docs/', '/docs/a.html', '/docs/b.html', '/docs/spec.pdf', '/docs/gone.html']);
    expect(p[4]!.error).toContain('页面不存在');
    expect(hits).not.toContain('/other/c.html'); expect(hits).not.toContain('/docs/logo.png'); expect(hits).not.toContain('/docs/deep.html');
    expect((await fetchPages(`${base}/docs/`, { depth: 2 })).some((x) => x.url.endsWith('deep.html'))).toBe(true);
    expect(await fetchPages(`${base}/docs/`, { depth: 2, maxPages: 2 })).toHaveLength(2);
    expect(await fetchPages(`${base}/docs/`)).toHaveLength(1);
  });
  it('进知识库：一页一份文档，PDF 链接也读，GBK 页面正常', async () => {
    const kb = openKnowledgeBase({ file: ':memory:' });
    try {
      const docs = await kb.add([{ kind: 'url', url: `${base}/docs/`, depth: 1, origin: 'web' }]);
      expect(docs.map((d) => [d.title, d.status])).toEqual([['文档首页', 'ready'], ['甲页', 'ready'], ['b', 'ready'], ['spec', 'ready'], ['gone', 'error']]);
      const [h] = await kb.search('采集协议支持哪些');
      expect(h).toMatchObject({ uri: `${base}/docs/spec.pdf`, locator: '第 1 页' });
      expect((await kb.search('质量追溯'))[0]!.uri).toBe(`${base}/docs/b.html`);
    } finally { kb.close(); }
  });
  it('超时、太大、要登录、脚本页面、错误网址都有说明', async () => {
    await expect(download(`${base}/slow`, { timeoutMs: 200 })).rejects.toThrow('打开超时');
    await expect(download(`${base}/big`, { maxBytes: 6000 })).rejects.toThrow('文件太大');
    expect((await fetchPages(`${base}/login`))[0]!.error).toContain('需要登录');
    expect((await fetchPages(`${base}/spa`))[0]!.doc!.warnings.join()).toContain('脚本生成');
    await expect(fetchPages('file:///c:/windows/win.ini')).rejects.toThrow('只支持 http');
    await expect(fetchPages('不是网址')).rejects.toThrow('网址格式不对');
  });
});
