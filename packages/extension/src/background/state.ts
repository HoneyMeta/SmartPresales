// What has to survive the service worker being stopped: kept in memory, mirrored to chrome.storage.session (gone when Chrome closes).
import { emptyState, type DesiredState } from '../../../core/src/browser/protocol.ts';
import type { Point } from '../shared/messages.ts';

export interface State {
  instance: string;
  /** the tab the demo runs in */
  tab: number | null;
  /** tabs the demo came from by following a link into a new tab; the last one is returned to when the current one closes */
  back: number[];
  /** tabs that were the user's own before useTab; taken out of our group again at the end */
  borrowed: number[];
  group: number | null;
  /** counts documents, for unique refs */
  docs: number;
  want: DesiredState;
  cursor: Point | null;
  lastConnected: number;
  /** where the client was */
  lastPort: number;
  /** "断开" was pressed in the popup */
  off: boolean;
}
export const state: State = {
  instance: '', tab: null, back: [], borrowed: [], group: null, docs: 0, want: emptyState(), cursor: null, lastConnected: 0, lastPort: 0, off: false,
};

let resolveReady: () => void;
/** Event listeners must be registered at once when the worker starts, but have to wait for this before they look at `state`. */
export const ready = new Promise<void>((r) => { resolveReady = r; });

export async function loadState() {
  const { s } = await chrome.storage.session.get('s') as { s?: State };
  if (s) Object.assign(state, s);
  if (!state.instance) { state.instance = crypto.randomUUID(); save(); }
  resolveReady();
}

let queued = false;
export function save() {
  if (queued) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    // The card may carry a full-screen image; storage.session holds 10 MB and the client sends the card again anyway.
    const want = { ...state.want, card: state.want.card?.image ? null : state.want.card };
    chrome.storage.session.set({ s: { ...state, want } }).catch(() => {});
  });
}

/** With a token this is the demo window of a client; without one just an ordinary extension that is told where to look. */
export interface Managed { port: number; token?: string }
/** Written by the client's launcher; the extension in the user's own Chrome never has it. */
export async function managedConfig(): Promise<Managed | null> {
  const { managed } = await chrome.storage.local.get('managed') as { managed?: Managed };
  return managed?.port ? managed : null;
}

export const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
export class Fail extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}
/** `run`, or a rejection after ms. */
export function within<T>(ms: number, run: Promise<T>, message = '浏览器没有响应'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Fail('timeout', message)), ms);
    run.then((v) => { clearTimeout(t); resolve(v); }, (e: Error) => { clearTimeout(t); reject(e); });
  });
}
