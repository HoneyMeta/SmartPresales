// Wire protocol between the desktop client (bridge.ts) and the Chrome extension (packages/extension). Both sides import this file,
// so it must stay free of Node and DOM APIs.
//
// Text frames carry JSON (messages below). Binary frames carry JPEG images behind a fixed header: base64 inside JSON would cost a
// third more bytes and a second copy of every video frame.
import type { Action, Condition, Target } from '../pack/schema.ts';
import type { ActResult, BrowserEvents, CheckResult, Found, OverlayCard, PageSnapshot, SubtitleStyle, TabInfo } from './types.ts';

export const PROTOCOL = 1;
/** Fixed by the public key in the extension manifest; the bridge accepts no other Origin. */
export const EXTENSION_ID = 'jikbpkkidilnognjaadlnicjphmfdobf';
/** The client takes the first free port of this range, the extension looks at all of them. */
export const BASE_PORT = 47821;
export const PORT_COUNT = 5;
export const PROBE_PATH = '/smartpresales';
export const WS_PATH = '/smartpresales/ws';
export const APP_NAME = 'SmartPresales';
/** Chrome ends an extension service worker after 30 s without events; WebSocket traffic counts as one. */
export const PING_MS = 10_000;

export type Mode = 'extension' | 'managed';

export interface HighlightSpec { target: Target; caption?: string; style?: 'ring' | 'spotlight' }
export interface CaptureOptions {
  /** size of the picture, 1920 × 1080 by default; one of the two is enough for 16:9 */
  width?: number;
  height?: number;
  quality?: number;
  /**
   * Size of the page while it is filmed. Windows are hardly ever 16:9, and what does not fit would become an empty edge in the video.
   * Default: 1440 wide and as high as the picture asks for (1440 × 810 at 16:9). null: the page stays as large as the window shows it.
   */
  viewport?: { width: number; height: number } | null;
}

/** What the page should look like and what the extension should be doing. Kept by the bridge and sent again on every reconnect. */
export interface DesiredState {
  hosts: string[];
  subtitle: { text: string; style?: SubtitleStyle } | null;
  highlight: HighlightSpec | null;
  card: OverlayCard | null;
  capture: CaptureOptions | null;
  recording: boolean;
  presenterKeys: boolean;
}
export const emptyState = (): DesiredState => ({ hosts: [], subtitle: null, highlight: null, card: null, capture: null, recording: false, presenterKeys: false });

export interface Hello {
  t: 'hello';
  protocol: number;
  version: string;
  chrome: string;
  /** random per browser start: tells a restarted service worker from a second Chrome */
  instance: string;
  /** given to the extension by the launcher; proves that this is the demo window of this client */
  token?: string;
  /** the user pressed "connect" in the popup: take over from another Chrome */
  force?: boolean;
  tab?: TabInfo;
}
export type ByeReason =
  /** another Chrome took over at the user's request, or the demo window did */
  | 'replaced'
  /** another Chrome is connected already */
  | 'busy'
  /** extension and client speak different protocol versions */
  | 'protocol'
  /** token of an earlier client run */
  | 'token'
  /** the client is shutting down */
  | 'closing';

/** Request methods: name → [params, result]. */
export interface Methods {
  tabs: [Record<string, never>, TabInfo[]];
  openTab: [{ url: string }, TabInfo];
  useTab: [{ id: number }, TabInfo];
  navigate: [{ url: string; timeout: number }, ActResult];
  find: [{ target: Target; timeout: number }, Found | null];
  act: [{ action: Action; ref?: string; animate: boolean }, ActResult];
  check: [{ cond: Condition; timeout: number }, CheckResult];
  snapshot: [{ maxChars: number; visibleOnly?: boolean }, PageSnapshot];
  /** answered with a binary frame */
  screenshot: [{ quality: number }, Uint8Array];
  subtitle: [DesiredState['subtitle'], null];
  highlight: [HighlightSpec | null, boolean];
  card: [OverlayCard | null, null];
  clearOverlay: [Record<string, never>, null];
  startCapture: [CaptureOptions, null];
  stopCapture: [Record<string, never>, null];
  recording: [{ on: boolean }, null];
  presenterKeys: [{ on: boolean }, null];
  hosts: [{ hosts: string[] }, null];
  cancel: [Record<string, never>, null];
  /** restarts the extension so that it picks up new files from its folder */
  reload: [Record<string, never>, null];
  /** the client gives the demo tab back (driver closed) */
  release: [Record<string, never>, null];
}
export type Method = keyof Methods;

export interface WireError { code: string; message: string }
type PageEvents = Omit<BrowserEvents, 'status'>;
export type EventMessage =
  | { [K in keyof PageEvents]: { t: 'evt'; e: K; d: Parameters<PageEvents[K]>[0] } }[keyof PageEvents]
  | { t: 'evt'; e: 'tab'; d: TabInfo | null };

export type ToClient =
  | Hello
  | { t: 'res'; id: number; ok: true; r: unknown }
  | { t: 'res'; id: number; ok: false; e: WireError }
  | EventMessage
  | { t: 'pong' };
export type ToExtension =
  | { t: 'welcome'; protocol: number; app: string; mode: Mode; minVersion: string; state: DesiredState }
  | { t: 'bye'; reason: ByeReason }
  | { t: 'req'; id: number; m: Method; p: unknown }
  | { t: 'ping' };

// ───────────── binary frames ─────────────
export const BIN_FRAME = 1;
export const BIN_RESULT = 2;
const HEADER = 20;
export interface BinHead { kind: number; /** request id for BIN_RESULT */ id: number; width: number; height: number; /** ms since the epoch */ time: number }
export function packBinary(h: BinHead, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(HEADER + data.byteLength);
  const v = new DataView(out.buffer);
  v.setUint8(0, h.kind);
  v.setUint32(4, h.id, true);
  v.setUint16(8, h.width, true);
  v.setUint16(10, h.height, true);
  v.setFloat64(12, h.time, true);
  out.set(data, HEADER);
  return out;
}
export function unpackBinary(b: Uint8Array): { head: BinHead; data: Uint8Array } | null {
  if (b.byteLength < HEADER) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return {
    head: { kind: v.getUint8(0), id: v.getUint32(4, true), width: v.getUint16(8, true), height: v.getUint16(10, true), time: v.getFloat64(12, true) },
    data: b.subarray(HEADER),
  };
}

// ───────────── allowed hosts ─────────────
/** "https://a.com:8080/x" → { host: "a.com", port: "8080" }; the port is always filled in. Null for anything but http(s). */
function hostOf(url: string): { host: string; port: string } | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  return { host: u.hostname.toLowerCase().replace(/\.$/, ''), port: u.port || (u.protocol === 'https:' ? '443' : '80') };
}
/** Accepts "host", "host:port", "*.example.com" and, because people paste them, full URLs. Returns null when unusable. */
export function normalizeHost(pattern: string): string | null {
  let p = pattern.trim().toLowerCase();
  if (/^https?:\/\//.test(p)) { try { p = new URL(p).host; } catch { return null; } }
  p = p.replace(/\/.*$/, '');
  const wild = p.startsWith('*.');
  const rest = wild ? p.slice(2) : p;
  if (!rest || rest.includes('*')) return null;
  // The URL parser turns Chinese domains into punycode and rejects garbage. It also drops :80, which the user may have meant.
  try {
    const u = new URL('http://' + rest);
    if (u.username || u.password || !u.hostname) return null;
    const port = u.port || (/:80$/.test(rest) ? '80' : '');
    return (wild ? '*.' : '') + u.hostname + (port ? ':' + port : '');
  } catch { return null; }
}
/** { wild, name, port } of a normalized pattern */
export function splitHost(pattern: string): { wild: boolean; name: string; port?: string } | null {
  const p = normalizeHost(pattern);
  const m = p && /^(\*\.)?(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(p);
  return m ? { wild: !!m[1], name: m[2]!, port: m[3] } : null;
}
/**
 * True when the demo may open this address. A pattern without a port allows every port of that host (demo systems move between
 * ports); "*.example.com" covers example.com and everything below it.
 */
export function hostAllowed(url: string, patterns: readonly string[]): boolean {
  const h = hostOf(url);
  if (!h) return false;
  return patterns.some((raw) => {
    const p = splitHost(raw);
    return !!p && (!p.port || p.port === h.port) && (h.host === p.name || (p.wild && h.host.endsWith('.' + p.name)));
  });
}
export function blockedMessage(url: string): string {
  const h = hostOf(url);
  return h ? `不允许打开 ${h.host}${h.port === '80' || h.port === '443' ? '' : ':' + h.port}，它不在产品包列出的网址里` : `不允许打开这个地址：${url.slice(0, 80)}（只支持 http 和 https）`;
}

/** 1.2.9 < 1.2.10; anything after the numbers is ignored */
export function versionLess(a: string, b: string): boolean {
  const n = (s: string) => s.split(/[.+-]/).slice(0, 4).map((x) => Number.parseInt(x, 10) || 0);
  const x = n(a), y = n(b);
  for (let i = 0; i < 4; i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d < 0; }
  return false;
}
