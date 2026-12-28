// Web pages: one page, or a small crawl that never leaves the folder the user pointed at.
import { netError } from '../../llm/client.ts';
import { decodeText } from './encoding.ts';
import { parseHtmlPage } from './html.ts';
import { ParseError, type ParsedDoc } from './model.ts';

export interface FetchedFile { buf: Uint8Array; type: string; url: string }
export interface WebOptions {
  depth?: number;
  maxPages?: number;
  timeoutMs?: number;
  /** larger responses are refused */
  maxBytes?: number;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
  /** other formats linked from the pages (PDF, Word …) */
  parseFile?: (f: FetchedFile) => Promise<ParsedDoc | null>;
}
export interface WebPage { url: string; doc?: ParsedDoc; error?: string }

const HTTP: Record<number, string> = { 401: '需要登录', 403: '网站拒绝访问', 404: '页面不存在', 410: '页面已删除', 429: '访问太频繁，被网站限制' };

export async function download(url: string, o: WebOptions = {}): Promise<FetchedFile> {
  const max = o.maxBytes ?? 20 * 1024 * 1024;
  const timeout = AbortSignal.timeout(o.timeoutMs ?? 20_000);
  const signal = o.signal ? AbortSignal.any([o.signal, timeout]) : timeout;
  try {
    const res = await (o.fetchFn ?? fetch)(url, { signal, redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0 (compatible; SmartPresales)', accept: 'text/html,application/xhtml+xml,application/pdf,*/*;q=0.5', 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.5' } });
    if (!res.ok) { await res.body?.cancel(); throw new ParseError(`${HTTP[res.status] ?? (res.status >= 500 ? '网站暂时出错' : '网站返回错误')}（${res.status}）`); }
    if (Number(res.headers.get('content-length') ?? 0) > max) { await res.body?.cancel(); throw new ParseError(`文件太大，超过 ${Math.round(max / 1048576)} MB`); }
    const parts: Uint8Array[] = [];
    let n = 0;
    if (res.body) for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
      n += c.length;
      if (n > max) throw new ParseError(`文件太大，超过 ${Math.round(max / 1048576)} MB`);
      parts.push(c);
    }
    return { buf: Buffer.concat(parts), type: res.headers.get('content-type') ?? '', url: res.url || url };
  } catch (e) {
    if (o.signal?.aborted) throw o.signal.reason;
    if (e instanceof ParseError) throw e;
    if (timeout.aborted) throw new ParseError('打开超时，请检查网址能不能访问');
    throw new ParseError(netError(e).message);
  }
}

const pageKey = (u: string) => u.replace(/#.*$/, '').replace(/\/(index\.html?)?$/, '');
const ASSET = /\.(png|jpe?g|gif|webp|svg|ico|css|js|mjs|json|xml|zip|rar|7z|exe|msi|dmg|mp4|mp3|wav|woff2?|ttf)$/i;

/** Breadth-first; same origin and below the start address only. */
export async function fetchPages(start: string, o: WebOptions = {}): Promise<WebPage[]> {
  let root: URL;
  try { root = new URL(start.trim()); } catch { throw new ParseError('网址格式不对，应以 http:// 或 https:// 开头'); }
  if (!/^https?:$/.test(root.protocol)) throw new ParseError('只支持 http 和 https 网址');
  const depth = Math.max(0, Math.min(5, o.depth ?? 0)), maxPages = Math.max(1, Math.min(500, o.maxPages ?? (depth ? 20 : 1)));
  let origin = root.origin, base = root.pathname.replace(/[^/]*$/, '');
  const seen = new Set([pageKey(root.href)]);
  const out: WebPage[] = [];
  let layer = [root.href];
  for (let d = 0; layer.length && d <= depth && out.length < maxPages; d++) {
    const next: string[] = [];
    // three at a time: fast enough, and no burden for a company website
    for (let i = 0; i < layer.length && out.length < maxPages; i += 3) {
      const batch = layer.slice(i, i + Math.min(3, maxPages - out.length));
      const got = await Promise.all(batch.map(async (url): Promise<WebPage & { links?: string[]; at?: string }> => {
        try {
          const f = await download(url, o);
          if (d > 0 && (new URL(f.url).origin !== origin || !new URL(f.url).pathname.startsWith(base))) return { url, error: '跳转到了其他网站，没有收录' };
          if (/html|^$/i.test(f.type) || /^\s*<(!doctype|html)/i.test(Buffer.from(f.buf.subarray(0, 200)).toString('latin1'))) {
            const head = Buffer.from(f.buf.subarray(0, 2048)).toString('latin1');
            const cs = /charset\s*=\s*["']?([\w-]+)/i.exec(f.type)?.[1] ?? /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1];
            const p = parseHtmlPage(decodeText(f.buf, cs), 'web');
            const robots = /<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*none/i.test(head);
            if (!p.blocks.length) p.warnings.push('没有读到正文：页面内容可能是由脚本生成的，或者需要登录');
            return { url, doc: p, links: robots ? [] : p.links, at: f.url };
          }
          const doc = await o.parseFile?.(f);
          return doc ? { url, doc } : { url, error: `不支持的内容类型：${f.type || '未知'}` };
        } catch (e) {
          if (o.signal?.aborted) throw e;
          return { url, error: (e as Error).message };
        }
      }));
      for (const g of got) {
        if (d === 0 && g.at) { const u = new URL(g.at); origin = u.origin; base = u.pathname.replace(/[^/]*$/, ''); seen.add(pageKey(u.href)); }
        for (const h of g.links ?? []) {
          let u: URL;
          try { u = new URL(h, g.at); } catch { continue; }
          u.hash = '';
          if (u.origin !== origin || !u.pathname.startsWith(base) || ASSET.test(u.pathname) || seen.has(pageKey(u.href))) continue;
          seen.add(pageKey(u.href)); next.push(u.href);
        }
        out.push({ url: g.url, ...(g.doc ? { doc: g.doc } : {}), ...(g.error ? { error: g.error } : {}) });
      }
    }
    layer = next;
  }
  return out;
}
