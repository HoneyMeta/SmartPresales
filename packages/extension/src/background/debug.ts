// chrome.debugger: real mouse and keyboard input, automatic answers to alert/confirm, screenshots and the video stream.
//
// Attached all the time in the demo window, where --silent-debugger-extension-api hides Chrome's "is debugging this browser" bar.
// In the user's own Chrome it is attached only while the picture is being recorded, and never used for input there.
import type { BrowserEvents } from '../../../core/src/browser/types.ts';
import type { KeyStroke } from '../shared/keys.ts';
import type { CaptureOptions } from '../shared/messages.ts';
import { sleep, within } from './state.ts';

export function toBytes(base64: string): Uint8Array<ArrayBuffer> {
  const fast = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array<ArrayBuffer> }).fromBase64; // Chrome 140
  if (fast) return fast.call(Uint8Array, base64);
  const s = atob(base64), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
/** Width and height from the frame header of a JPEG. */
export function jpegSize(b: Uint8Array): { width: number; height: number } {
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1]!;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { height: (b[i + 5]! << 8) | b[i + 6]!, width: (b[i + 7]! << 8) | b[i + 8]! };
    i += m === 0xff ? 1 : 2 + ((b[i + 2]! << 8) | b[i + 3]!);
  }
  return { width: 0, height: 0 };
}

interface Size { width: number; height: number }
interface Film {
  /** largest size of the picture */
  max: Size;
  /** size of the page, and of the picture that this gives; null: as the window is */
  page: Size | null;
  picture: Size | null;
  scale: number;
}
/** How wide the page is while it is filmed: a usual notebook, where texts and tables have the size people know. */
const FILM_WIDTH = 1440;
export function planFilm(o: CaptureOptions): Film {
  const width = o.width ?? (o.height ? Math.round((o.height * 16) / 9) : 1920), height = o.height ?? Math.round((width * 9) / 16), max = { width, height };
  if (o.viewport === null) return { max, page: null, picture: null, scale: 1 };
  const page = o.viewport ?? { width: FILM_WIDTH, height: Math.round((FILM_WIDTH * height) / width) };
  const scale = Math.min(width / page.width, height / page.height);
  return { max, page, picture: { width: Math.round(page.width * scale), height: Math.round(page.height * scale) }, scale };
}
async function resized(jpeg: Uint8Array<ArrayBuffer>, { width, height }: Size, quality: number): Promise<Uint8Array<ArrayBuffer>> {
  const s = jpegSize(jpeg);
  if (s.width === width && s.height === height) return jpeg;
  const bmp = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' })), c = new OffscreenCanvas(width, height), g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, width, height);
  bmp.close();
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: quality / 100 })).arrayBuffer());
}

interface Shot { data: Uint8Array<ArrayBuffer>; time: number }
type Dialog = Parameters<BrowserEvents['dialog']>[0];

export class Debug {
  onDialog: (d: Dialog) => void = () => {};
  onFrame: (s: Shot) => void = () => {};
  /** the page is being shown differently from what was asked for: the user closed the debugging bar, DevTools took over … */
  onLost: () => void = () => {};
  private tab: number | null = null;
  private attaching: Promise<boolean> | null = null;
  /** the user pressed "cancel" on the debugging bar: do not come back uninvited */
  private refused = false;
  private capture: CaptureOptions | null = null;
  private film: Film | null = null;
  /** since when frames have had the wrong size; 0: they are right */
  private wrongSince = 0;
  private gotFrame = () => {};
  private refitting: Promise<void> | null = null;
  private refitAt = 0;
  private check: ReturnType<typeof setTimeout> | undefined;
  /** The page has the size of the film, and its picture is this much larger than the page itself thinks. */
  private zoom: number | null = null;

  constructor() {
    chrome.debugger.onEvent.addListener((src, method, params) => { if (src.tabId === this.tab && this.tab !== null) this.event(method, params as never); });
    chrome.debugger.onDetach.addListener((src, reason) => {
      if (src.tabId !== this.tab) return;
      this.drop();
      if (reason === 'canceled_by_user') this.refused = true;
      this.onLost();
    });
  }
  /** Is real input available on this tab? */
  on(tab: number | null) { return tab !== null && this.tab === tab; }

  async attach(tab: number): Promise<boolean> {
    if (this.tab === tab) return true;
    if (this.attaching) { await this.attaching; if (this.tab === tab) return true; }
    if (this.refused) return false;
    const go = async () => {
      if (this.tab !== null) await this.detach();
      try {
        // A second attach fails when this worker was restarted while attached: Chrome keeps the session for the extension.
        await chrome.debugger.attach({ tabId: tab }, '1.3').catch(async (e: Error) => {
          if (!/already attached/i.test(e.message)) throw e;
          const mine = (await chrome.debugger.getTargets()).some((t) => t.tabId === tab && t.attached);
          if (!mine) throw e;
          // With everything it had switched on: a recording that nobody receives, a page of another size.
          for (const m of ['Page.enable', 'Page.stopScreencast', 'Emulation.clearDeviceMetricsOverride']) await chrome.debugger.sendCommand({ tabId: tab }, m);
        });
        this.tab = tab;
        await Promise.all([
          this.send('Page.enable'),
          // The page behaves as if it had the focus, also while the presenter works in the client window.
          this.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {}),
        ]);
        return true;
      } catch { if (this.tab === tab) this.tab = null; return false; }
    };
    this.attaching = go();
    try { return await this.attaching; } finally { this.attaching = null; }
  }
  private drop() { this.tab = null; this.capture = this.film = null; this.zoom = null; }
  /**
   * `left`: a tab where an earlier run of this worker may still be attached. The size of the page is always given back before: at the end of
   * a session Chrome undoes only one half of it, and the page would stay as large as the picture was.
   */
  async detach(left: number | null = null) {
    this.film = null;
    await this.refitting;
    if (this.zoom !== null) await this.unsize();
    const tab = this.tab;
    this.drop();
    if (tab !== null) await chrome.debugger.detach({ tabId: tab }).catch(() => {});
    if (left === null || left === tab) return;
    try {
      await chrome.debugger.sendCommand({ tabId: left }, 'Emulation.clearDeviceMetricsOverride');
      await chrome.debugger.detach({ tabId: left });
    } catch { /* nothing was left */ }
  }
  forget() { this.refused = false; }

  send<T = Record<string, never>>(method: string, params: object = {}, timeout = 5000): Promise<T> {
    if (this.tab === null) return Promise.reject(new Error('调试通道没有连接'));
    return within(timeout, chrome.debugger.sendCommand({ tabId: this.tab }, method, params as Record<string, unknown>) as Promise<T>);
  }

  private event(method: string, p: never) {
    if (method === 'Page.javascriptDialogOpening') {
      const { type, message } = p as { type: Dialog['type']; message: string };
      const accepted = type === 'alert' || type === 'beforeunload';
      this.send('Page.handleJavaScriptDialog', { accept: accepted }).catch(() => {});
      this.onDialog({ type, message: message.slice(0, 500), accepted });
    } else if (method === 'Page.screencastFrame') {
      const f = p as { data: string; metadata: { timestamp?: number }; sessionId: number };
      // Acknowledged before anything else: Chrome sends the next frame only then, and holds back frames while we are slow.
      this.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
      if (this.capture) this.frame({ data: toBytes(f.data), time: f.metadata.timestamp ? f.metadata.timestamp * 1000 : Date.now() });
    }
  }
  private frame(s: Shot) {
    const want = this.film?.picture;
    if (want) {
      // While the page changes its size (at the start, on its way to another process, during a screenshot) a frame can have the old one.
      const is = jpegSize(s.data);
      if (Math.abs(is.width - want.width) < 3 && Math.abs(is.height - want.height) < 3) this.wrongSince = 0;
      else {
        this.wrongSince ||= Date.now();
        // By a timer: this may be the last frame for a while, on a page where nothing moves.
        this.check ??= setTimeout(() => { this.check = undefined; if (this.wrongSince) this.refit(); }, Math.max(200, this.refitAt + 1000 - Date.now()));
        // A picture of the wrong size is better than none, but only when nothing helps.
        if (!(this.refitAt > this.wrongSince && Date.now() - this.refitAt > 900)) return;
      }
    }
    this.gotFrame();
    this.onFrame(s);
  }

  // ───────────── input ─────────────
  // Chrome wants the place in the picture of the page. While a recording has changed its size that is not the place in the page.
  private place(x: number, y: number) { const k = this.zoom ?? 1; return { x: x * k, y: y * k }; }
  async mouseMove(x: number, y: number) { await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...this.place(x, y), button: 'none', buttons: 0, pointerType: 'mouse' }); }
  async mouseClick(x: number, y: number, count: number, button: 'left' | 'right') {
    const buttons = button === 'right' ? 2 : 1;
    for (let i = 1; i <= count; i++) {
      await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...this.place(x, y), button, buttons, clickCount: i, pointerType: 'mouse' }, 15_000);
      // Held for a moment: some components only react when a press is visible for a frame.
      await sleep(count > 1 ? 20 : 45);
      await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...this.place(x, y), button, buttons: 0, clickCount: i, pointerType: 'mouse' }, 15_000);
      if (i < count) await sleep(50);
    }
  }
  insertText(text: string) { return this.send('Input.insertText', { text }); }
  async key(k: KeyStroke) {
    const printable = [...k.key].length === 1 && !(k.mods & 7);
    const text = printable ? k.key : k.key === 'Enter' ? '\r' : undefined;
    const base = { modifiers: k.mods, key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode, nativeVirtualKeyCode: k.keyCode };
    await this.send('Input.dispatchKeyEvent', { ...base, type: text ? 'keyDown' : 'rawKeyDown', ...(text ? { text, unmodifiedText: text } : {}) }, 15_000);
    await this.send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' }, 15_000);
  }

  // ───────────── picture ─────────────
  async screenshot(quality: number, scale?: number): Promise<Uint8Array<ArrayBuffer>> {
    let clip: object | undefined;
    if (scale && scale !== 1) {
      const m = await this.send<{ cssVisualViewport: { pageX: number; pageY: number; clientWidth: number; clientHeight: number } }>('Page.getLayoutMetrics');
      const v = m.cssVisualViewport;
      clip = { x: v.pageX, y: v.pageY, width: v.clientWidth, height: v.clientHeight, scale };
    }
    const { data } = await this.send<{ data: string }>('Page.captureScreenshot', { format: 'jpeg', quality, captureBeyondViewport: false, optimizeForSpeed: true, ...(clip ? { clip } : {}) }, 15_000);
    return toBytes(data);
  }
  /** Someone has changed the size of the window. Everything is set again, so that Chrome knows what to go back to at the end. */
  private refit() {
    const film = this.film;
    if (!film?.page || this.refitting) return;
    this.refitAt = Date.now();
    const run = async () => { await this.unsize(); if (this.film === film) await this.resize(film.page!, film.picture!, film.scale); };
    this.refitting = run().finally(() => { this.refitting = null; });
  }
  /** Not to be called again before it has answered; index.ts takes care of that. */
  async startCapture(o: CaptureOptions) {
    if (this.capture === o) return;
    await this.stopCapture();
    const film = planFilm(o), quality = o.quality ?? 80;
    if (film.page && !(await this.resize(film.page, film.picture!, film.scale))) film.page = film.picture = null;
    this.film = film;
    this.wrongSince = 0;
    const first = new Promise<boolean>((r) => { this.gotFrame = () => r(true); });
    this.capture = o;
    await this.send('Page.startScreencast', { format: 'jpeg', quality, maxWidth: film.max.width, maxHeight: film.max.height, everyNthFrame: 1 });
    if (await Promise.race([first, sleep(500)])) return;
    // A still page may give no frame by itself for a while; the recording has to begin with a picture all the same.
    const time = Date.now();
    const v = film.page ? null : (await this.send<{ cssVisualViewport: { clientWidth: number; clientHeight: number } }>('Page.getLayoutMetrics').catch(() => null))?.cssVisualViewport;
    const shot = await this.screenshot(quality, v ? Math.min(1, film.max.width / v.clientWidth, film.max.height / v.clientHeight) : undefined).catch(() => null);
    if (shot && this.capture === o) this.onFrame({ data: film.picture ? await resized(shot, film.picture, quality) : shot, time });
  }
  async stopCapture() {
    const running = this.capture;
    this.capture = this.film = null;
    if (running) await this.send('Page.stopScreencast').catch(() => {});
    await this.refitting;
    if (this.zoom !== null) await this.unsize();
  }
  /**
   * Gives the page the size of the film. Chrome enlarges its picture while drawing (scale), not afterwards, so texts are sharp at 1080p
   * too. A higher deviceScaleFactor would not help: the video stream has one point for each CSS pixel, whatever that factor says.
   */
  private async resize(page: Size, picture: Size, scale: number): Promise<boolean> {
    this.zoom = scale;
    try {
      await this.send('Emulation.setDeviceMetricsOverride', { ...page, deviceScaleFactor: 0, mobile: false, scale, dontSetVisibleSize: true });
      await this.send('Emulation.setVisibleSize', picture);
    } catch { await this.unsize(); return false; }
    // Until the page has drawn itself anew. One that stands still because of a message box is not waited for.
    await this.send('Runtime.evaluate', { expression: 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(0))))', awaitPromise: true }, 1000).catch(() => {});
    return true;
  }
  private async unsize() { this.zoom = null; await this.send('Emulation.clearDeviceMetricsOverride').catch(() => {}); }
}
