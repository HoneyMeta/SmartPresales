import { openAsBlob } from 'node:fs';
import { desktopCapturer, session, type BrowserWindow } from 'electron';
import type { Runtime } from './runtime.ts';
import { ours } from './windows.ts';

/** Display capture is one-use, only after confirmation, only from the trusted main frame.
 * Loopback refers to the entire Windows output device, even for a single window.
 */
export function meetingCapture(rt: Runtime, main: () => BrowserWindow | null) {
  const s = session.defaultSession;
  s.setPermissionRequestHandler((wc, what, cb, details) => {
    if (wc !== main()?.webContents || !ours(wc.getURL()) || rt.restricted) return cb(false);
    if (what === 'display-capture') return cb(rt.meetings.canCapture());
    cb(what === 'speaker-selection' || (what === 'media' && (!('mediaTypes' in details) || !details.mediaTypes?.includes('video'))));
  });
  s.setPermissionCheckHandler((wc, what, _origin, details) => {
    if (!wc || wc !== main()?.webContents || !ours(wc.getURL()) || rt.restricted) return false;
    if (what === 'display-capture') return rt.meetings.canCapture();
    return what === 'speaker-selection' || (what === 'media' && details.mediaType !== 'video');
  });
  s.setDisplayMediaRequestHandler((req, done) => {
    const frame = main()?.webContents.mainFrame;
    if (!frame || req.frame !== frame || !ours(frame.url)) return done({});
    const ticket = rt.meetings.claimCapture();
    if (!ticket || !req.videoRequested || req.audioRequested !== ticket.system) return done({});
    void (async () => {
      const sources = await desktopCapturer.getSources({
        types: [ticket.screen.startsWith('window:') ? 'window' : 'screen'],
        thumbnailSize: { width: 0, height: 0 },
      });
      const source = ticket.screen ? sources.find(item => item.id === ticket.screen) : sources[0];
      if (!source || !rt.meetings.require(ticket.id) || frame !== main()?.webContents.mainFrame ||
          (ticket.screen && (rt.selected?.browseOnly || /蜂元售前智能体|SmartPresales|演示控制条/i.test(source.name)))) return done({});
      done({ video: source, ...(ticket.system ? { audio: 'loopback' as const } : {}) });
    })().catch(() => { try { done({}); } catch { /* it has had its answer: refusing makes it throw as well */ } });
  });

  // Serve only a recording in this signed-in employee's current customer scope. No renderer-specified filesystem paths.
  s.protocol.handle('spmeeting', async request => {
    try {
      const u = new URL(request.url);
      if (u.host !== 'local' || request.method !== 'GET' || !/^\/[\da-f-]{36}$/.test(u.pathname)) throw new Error();
      const store = rt.meetings.store(), id = u.pathname.slice(1), m = store.open(id);
      const blob = await openAsBlob(store.media(id), { type: m.mode === 'video' ? 'video/webm' : 'audio/webm' });
      if (store.scope !== rt.meetings.scope) throw new Error();
      const headers = new Headers({ 'content-type': blob.type, 'cache-control': 'private, no-store', 'accept-ranges': 'bytes' });
      const range = request.headers.get('range');
      if (range) {
        const part = /^bytes=(\d+)-(\d*)$/.exec(range), first = Number(part?.[1]);
        const end = part?.[2] ? Math.min(blob.size - 1, Number(part[2])) : blob.size - 1;
        if (!part || first > end || first >= blob.size) return new Response(null, { status: 416 });
        headers.set('content-range', 'bytes ' + first + '-' + end + '/' + blob.size);
        headers.set('content-length', String(end - first + 1));
        return new Response(blob.slice(first, end + 1), { status: 206, headers });
      }
      headers.set('content-length', String(blob.size));
      return new Response(blob, { headers });
    } catch { return new Response(null, { status: 404 }); }
  });
}
