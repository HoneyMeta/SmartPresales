// Serves the test pages on two ports (the second one gives cross-origin frames) with libraries from node_modules, no CDN.
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

const here = import.meta.dirname;
const modules = path.resolve(here, '../../../node_modules');
const LIBS: Record<string, string> = {
  '/lib/vue.js': path.join(modules, 'vue/dist/vue.global.prod.js'),
  '/lib/vue-router.js': path.join(modules, 'vue-router/dist/vue-router.global.prod.js'),
  '/lib/element-plus.js': path.join(modules, 'element-plus/dist/index.full.min.js'),
  '/lib/element-plus.css': path.join(modules, 'element-plus/dist/index.css'),
  '/lib/element-plus-zh.js': path.join(modules, 'element-plus/dist/locale/zh-cn.min.js'),
};
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
/** what the page keeps in localStorage and /api/private expects */
export const TOKEN = 'tok-9f3b1c7e-secret-value';

export interface Pages { url: string; other: string; host: string; otherHost: string; hits: { port: number; url: string; auth?: string; cookie?: string }[]; close(): Promise<void> }

export async function startPages(): Promise<Pages> {
  const hits: Pages['hits'] = [];
  let other = '';
  const handle = (req: http.IncomingMessage, res: http.ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const json = (status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)); };
    if (url.pathname.startsWith('/api/')) {
      hits.push({ port: req.socket.localPort!, url: req.url!, auth: req.headers.authorization, cookie: req.headers.cookie });
      switch (url.pathname) {
        case '/api/orders': return json(200, { total: 2, items: [{ id: 'WO-2026-001', qty: 120, done: false, line: { name: '一号线' } }, { id: 'WO-2026-002', qty: 80, done: true, line: null }] });
        case '/api/private': return req.headers.authorization === `Bearer ${TOKEN}` ? json(200, { items: [{ id: 'SECRET-1' }], echo: req.headers.authorization }) : json(401, { detail: `bad token ${req.headers.authorization}` });
        case '/api/cookie': return /sid=abc/.test(req.headers.cookie ?? '') ? json(200, { user: '张三' }) : json(401, {});
        case '/api/leave': res.writeHead(302, { location: `${other}/api/private` }).end(); return;
        case '/api/text': res.writeHead(200, { 'content-type': 'text/plain' }).end('hello'); return;
        case '/api/slow': setTimeout(() => json(200, { ok: 1 }), 5000); return;
        default: return json(500, { detail: 'boom' });
      }
    }
    if (url.pathname === '/offsite') { res.writeHead(302, { location: `http://localhost:${req.socket.localPort}/simple.html` }).end(); return; }
    // Paths of the single-page application come from history.pushState; a reload has to work as well.
    const name = /^\/(orders|reports)$/.test(url.pathname) ? '/spa.html' : url.pathname === '/app/other' ? '/simple.html' : url.pathname.startsWith('/app/') ? '/router.html' : url.pathname;
    const extra = process.env.SP_FIXTURE_LIBS;
    const file = LIBS[name] ?? (extra && name.startsWith('/ext/') ? path.join(extra, path.normalize(name.slice(5))) : path.join(here, path.normalize(name)));
    let body: Buffer;
    try { body = fs.readFileSync(file); } catch { res.writeHead(404, { 'content-type': 'text/plain' }).end('not found'); return; }
    const headers: Record<string, string> = { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' };
    if (name === '/csp.html') headers['content-security-policy'] = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; require-trusted-types-for 'script'";
    if (path.extname(file) === '.html') body = Buffer.from(body.toString('utf8').replaceAll('{{other}}', other));
    res.writeHead(200, headers).end(body);
  };
  // Chrome opens nothing on these ports; the system hands them out like any other
  const refused = (p: number) => [1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6679, 6697, 10080].includes(p) || (p >= 6665 && p <= 6669);
  const listen = async (): Promise<{ s: http.Server; port: number }> => {
    const s = http.createServer(handle); await new Promise<void>((r) => { s.listen(0, '127.0.0.1', r); }); const { port } = s.address() as AddressInfo;
    if (!refused(port)) return { s, port };
    const next = await listen(); s.close(); return next;                    // closed afterwards, so that another one is handed out
  };
  const [a, b] = await Promise.all([listen(), listen()]);
  other = `http://127.0.0.1:${b.port}`;
  return {
    url: `http://127.0.0.1:${a.port}`, other, host: `127.0.0.1:${a.port}`, otherHost: `127.0.0.1:${b.port}`, hits,
    close: () => Promise.all([a.s, b.s].map((s) => { s.closeAllConnections(); return new Promise((r) => { s.close(r); }); })).then(() => {}),
  };
}

// `node tests/fixtures/pages/server.ts` serves the pages for a look by hand.
if (import.meta.main) { const p = await startPages(); console.log(`${p.url}/element.html\n${p.url}/misc.html\n${p.url}/frames.html`); }
