// The windows: main, floating bar. All pages are our own files, sandboxed, and may not go anywhere else.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, screen, shell } from 'electron';

const here = fileURLToPath(new URL('.', import.meta.url));
export type Page = 'index' | 'bar' | 'encoder';
export const preload = (name: 'index' | 'encoder') => join(here, '../preload', `${name}.cjs`);
export const icon = () => (app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(here, '../../build/icon.png'));
export function load(w: BrowserWindow, page: Page) { const dev = process.env.ELECTRON_RENDERER_URL; return dev ? w.loadURL(`${dev}/${page}.html`) : w.loadFile(join(here, '../renderer', `${page}.html`)); }
/** Is this one of our pages? Checked for every message. */
export const ours = (url: string) => { const dev = process.env.ELECTRON_RENDERER_URL; return dev ? url.startsWith(dev) : url.startsWith('file:') && decodeURI(url).replace(/\\/g, '/').includes('/out/renderer/'); };

const web = { preload: preload('index'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false, autoplayPolicy: 'no-user-gesture-required' as const };
function lock(w: BrowserWindow) {
  w.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//i.test(url)) void shell.openExternal(url); return { action: 'deny' }; });
  w.webContents.on('will-navigate', (e, url) => { if (!ours(url)) e.preventDefault(); });
}
export function mainWindow(hidden: boolean): BrowserWindow {
  const area = screen.getPrimaryDisplay().workAreaSize;
  const w = new BrowserWindow({ width: Math.min(1360, area.width), height: Math.min(880, area.height), minWidth: 1040, minHeight: 660, show: false, backgroundColor: '#f1f6f8', title: '蜂元售前智能体', icon: icon(), autoHideMenuBar: true, titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#3e5359', height: 44 }, webPreferences: web });
  lock(w); w.setContentProtection(hidden);
  w.once('ready-to-show', () => w.show());
  return w;
}

const BAR = 580;
export interface BarPlace { x: number; bottom: number }
/** The controls that float above the demo window from the first moment to the last. Never takes the focus away when it appears. */
export class Bar {
  private w: BrowserWindow | null = null; private o: { hidden: () => boolean; place: () => BarPlace | null; moved: (p: BarPlace) => void }; private at: BarPlace = { x: 0, bottom: 0 }; private dragged = false;
  constructor(o: Bar['o']) { this.o = o; }
  get window() { return this.w && !this.w.isDestroyed() ? this.w : null; }
  /** Where it was left, if that is still on a screen. */
  private place(): BarPlace {
    const p = this.o.place(), a = screen.getPrimaryDisplay().workArea;
    if (p && screen.getAllDisplays().some(({ workArea: r }) => p.x + BAR > r.x + 80 && p.x < r.x + r.width - 80 && p.bottom > r.y + 60 && p.bottom <= r.y + r.height + 8)) return p;
    return { x: a.x + a.width - BAR - 20, bottom: a.y + a.height - 20 };
  }
  show() {
    if (this.window) { this.protect(); if (!this.window.isVisible()) this.window.showInactive(); return; }
    this.at = this.place();
    const height = 124, w = this.w = new BrowserWindow({ width: BAR, height, x: this.at.x, y: this.at.bottom - height, show: false, frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, title: '演示控制条', icon: icon(), webPreferences: web });
    lock(w); w.setAlwaysOnTop(true, 'screen-saver'); this.protect();
    w.on('will-move', () => { this.dragged = true; });
    w.on('moved', () => { if (!this.dragged) return; this.dragged = false; const b = w.getBounds(); this.at = { x: b.x, bottom: b.y + b.height }; this.o.moved(this.at); });
    w.once('ready-to-show', () => { if (this.wanted) w.showInactive(); });
    void load(w, 'bar');
  }
  private wanted = false;
  want(on: boolean) { this.wanted = on; if (on) this.show(); else this.window?.hide(); }
  /** Grows upwards from its bottom edge, downwards where there is no more room above. */
  size(h: number) {
    const w = this.window; if (!w) return;
    const top = screen.getDisplayMatching(w.getBounds()).workArea.y, height = Math.max(60, Math.min(640, Math.round(h))), next = { x: this.at.x, y: Math.max(top, this.at.bottom - height), width: BAR, height }, b = w.getBounds();
    if (b.height !== next.height || b.y !== next.y) w.setBounds(next);
  }
  protect() { this.window?.setContentProtection(this.o.hidden()); }
  close() { this.window?.destroy(); }
}
