// The `fetch` action: one GET with the sign-in of the demo page, a few fields kept.
//
// The token of the demo system stays in this file. It goes into one request header to the page's own origin and nowhere else: the
// reply is reduced to the wanted fields here, error texts are fixed strings, and redirects are refused, because a browser forwards a
// custom header to whatever host a redirect names.
import { hostAllowed } from '../../../core/src/browser/protocol.ts';
import type { ContentOps } from '../shared/messages.ts';

type Args = Parameters<ContentOps['fetch']>[0];
type Reply = Awaited<ReturnType<ContentOps['fetch']>>;

/** "items.0.id" → value; undefined when any part is missing */
export function pick(data: unknown, path: string): unknown {
  let v = data;
  for (const key of path.split('.')) {
    if (v === null || typeof v !== 'object' || !Object.hasOwn(v, key)) return undefined;
    v = (v as Record<string, unknown>)[key];
  }
  return v;
}

export async function fetchFields(a: Args, signal?: AbortSignal): Promise<Reply> {
  const fail = (message: string, code = 'error'): Reply => ({ code, message });
  const url = new URL(a.url, location.href);
  if (!hostAllowed(url.href, a.hosts)) return fail(`不允许读取 ${url.host}，它不在产品包列出的网址里`, 'blocked_host');

  let token: string | null = null;
  if (a.auth && url.origin === location.origin) {
    // Reading storage throws in sandboxed frames.
    try { token = window[a.auth.store].getItem(a.auth.key); } catch { /* same as not signed in */ }
  }
  const headers = new Headers({ accept: 'application/json' });
  if (token) { try { headers.set(a.auth!.header, a.auth!.prefix + token); } catch { return fail('登录令牌的格式不能用作请求头'); } }

  let res: Response;
  let text: string;
  try {
    const timeout = AbortSignal.timeout(a.timeout);
    res = await fetch(url, { method: 'GET', credentials: 'include', cache: 'no-store', redirect: 'manual', headers, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (res.type === 'opaqueredirect') return fail(`接口 ${url.pathname} 要求跳转，已停止。可能没有登录，或地址末尾多了、少了“/”`);
    text = await res.text();
  } catch (e) {
    if (signal?.aborted) return fail('已取消', 'cancelled');
    return (e as Error).name === 'TimeoutError' ? fail(`读取 ${url.pathname} 超时`, 'timeout') : fail(`读取 ${url.pathname} 失败，网络不通或被浏览器拦截`);
  }
  if (!res.ok) return fail(`接口 ${url.pathname} 返回 ${res.status}${res.status === 401 || res.status === 403 ? '，没有登录或没有权限' : ''}`);

  let data: unknown;
  try { data = JSON.parse(text); } catch { return fail(`接口 ${url.pathname} 返回的不是 JSON`); }
  const vars: Record<string, string> = {};
  const missing: string[] = [];
  for (const [name, path] of Object.entries(a.save)) {
    const v = pick(data, path);
    if (v === undefined || v === null) { missing.push(path); continue; }
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (token && s.includes(token)) return fail(`字段 ${path} 含有登录令牌，不能保存`);
    vars[name] = s;
  }
  return missing.length ? fail(`接口 ${url.pathname} 的返回里没有 ${missing.join('、')}`, 'no_data') : { vars };
}
