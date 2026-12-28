// The only bridge between our pages and the main process: call a named function, listen to named events, move sound around.
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';

const on = (channel: string, cb: (...a: any[]) => void) => { const f = (_e: IpcRendererEvent, ...a: unknown[]) => cb(...a); ipcRenderer.on(channel, f); return () => { ipcRenderer.off(channel, f); }; };
const bridge = {
  call: (method: string, args: unknown[]) => ipcRenderer.invoke('call', method, args) as Promise<{ ok: boolean; value?: unknown; error?: string }>,
  onEvent: (cb: (name: string, data: unknown) => void) => on('event', cb),
  onAudio: (cb: (m: { op: 'play' | 'pause' | 'resume' | 'stop' | 'rate'; id: number; ms?: number; rate?: number; mime?: string; data?: Uint8Array }) => void) => on('audio', cb),
  audio: (r: { id: number; ms?: number; ended?: boolean; error?: string }) => ipcRenderer.send('audio', r),
  listening: (s: { phase: 'off' | 'recording' | 'recognizing'; level: number }) => ipcRenderer.send('listening', s),
  /** path of a file dropped on the window */
  pathOf: (f: File) => webUtils.getPathForFile(f),
};
contextBridge.exposeInMainWorld('smartpresales', bridge);
export type Bridge = typeof bridge;
