// Requests go out the way a browser on this computer would send them: through the proxy set in Windows, if there is one. Node's own fetch
// knows nothing of that setting, and some services (Fish Audio, OpenAI) cannot be reached from China without it.
import { net, session } from 'electron';

export function followSystemProxy(log: (s: string) => void) {
  const own = globalThis.fetch; let told = false;
  globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    // Chromium's fetch cannot stop at a redirect
    if (!/^https?:/i.test(url) || init?.redirect === 'manual') return own(input, init);
    // addresses on this computer and those excluded in Windows come back as DIRECT
    const via = await session.defaultSession.resolveProxy(url).catch(() => 'DIRECT');
    if (!via || via.startsWith('DIRECT')) return own(input, init);
    try { return await net.fetch(input instanceof Request ? input : url, { ...init, credentials: 'omit' }); }
    catch (e) {
      // the proxy program was closed and the setting left behind
      if (init?.signal?.aborted || input instanceof Request || !/ERR_(PROXY|TUNNEL|SOCKS)/.test((e as Error).message)) throw e;
      if (!told) { told = true; log(`系统代理连不上（${(e as Error).message}），改为直接连接`); }
      return own(input, init);
    }
  };
}
