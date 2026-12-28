import { contextBridge, ipcRenderer } from 'electron';
import type { EncoderApi } from '../shared/encoder.ts';

const api: EncoderApi = {
  job: () => ipcRenderer.invoke('enc:job'),
  frame: (i) => ipcRenderer.invoke('enc:frame', i),
  clip: (i) => ipcRenderer.invoke('enc:clip', i),
  write: (data, position) => ipcRenderer.invoke('enc:write', data, position),
  progress: (share) => ipcRenderer.send('enc:progress', share),
  finish: (r) => ipcRenderer.send('enc:finish', r),
};
contextBridge.exposeInMainWorld('encoder', api);
