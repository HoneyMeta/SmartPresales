// Keeps the extension quick while the computer is busy.
//
// Windows Chrome runs a process that shows nothing on screen at idle priority. The service worker lives in such a process, and as soon
// as a video call, a screen recording or speech recognition uses up the processor, it gets its turn only every few seconds: subtitles
// come late and clicks hang (measured: up to 7 s). A frame of the extension that is part of the visible page, one transparent pixel in
// a corner, makes Chrome treat the process as visible. It exists only in the demo tab and only during the demo.
//
// anchor.html is listed in the manifest with a fixed address on purpose: with "use_dynamic_url" Chrome takes the frame for one of another
// extension and cuts off chrome.debugger, and with it all real input.
const TAG = 'smartpresales-anchor';
let host: HTMLElement | null = null;
let timer: ReturnType<typeof setInterval> | undefined;

export function hold() {
  // Pages that rewrite themselves throw it away with everything else.
  timer ??= setInterval(hold, 1000);
  if (host?.isConnected) return;
  if (!document.documentElement) return;
  if (!host) {
    host = document.createElement(TAG);
    host.setAttribute('aria-hidden', 'true');
    for (const [k, v] of Object.entries({ all: 'initial', display: 'block', position: 'fixed', left: '0', top: '0', width: '1px', height: '1px', opacity: '0', overflow: 'hidden', 'pointer-events': 'none', 'z-index': '-1' })) host.style.setProperty(k, v, 'important');
    const f = document.createElement('iframe');
    f.src = chrome.runtime.getURL('anchor.html');
    f.tabIndex = -1;
    f.style.cssText = 'display:block;width:1px;height:1px;border:0;pointer-events:none';
    host.attachShadow({ mode: 'closed' }).append(f);
  }
  document.documentElement.append(host);
}
export function release() { clearInterval(timer); timer = undefined; host?.remove(); host = null; }
