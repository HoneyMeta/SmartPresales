// Contract between the demo engine and the browser. The implementation is a Chrome extension (packages/extension) that talks to
// the desktop client over a local WebSocket (bridge.ts). The extension runs either in the user's own Chrome (installed once,
// keeps the user's sign-ins) or in a separate demo Chrome window that the client starts and loads the extension into (launcher.ts).
import type { Action, Condition, Target } from '../pack/schema.ts';

export interface Rect { x: number; y: number; width: number; height: number }

export interface Found {
  /** handle for this element, valid until the page navigates */
  ref: string;
  /** viewport rectangle in the top frame */
  rect: Rect;
  /** which entry of the target array matched */
  index: number;
  /** short description for logs, e.g. `button "报工"` */
  desc: string;
}

export interface ActResult {
  ok: boolean;
  /**
   * machine-readable reason: not_found, not_visible, covered, disabled, blocked_host, timeout, disconnected, error;
   * also no_tab (the demo tab was closed), page_error (the address did not load), no_data (fetch: a field named in `save` is not in
   * the reply), cancelled (see BrowserDriver.cancel)
   */
  code?: string;
  message?: string;
  desc?: string;
  vars?: Record<string, string>;
}

export interface CheckResult { ok: boolean; detail: string }

export interface PageSnapshot {
  /** Returned only for an explicit, read-only viewport query. Never substitute the action tree. */
  safeView?: true;
  url: string;
  title: string;
  /** indented accessibility-style tree, one element per line, interactive ones carry [ref=eN] */
  tree: string;
  /** visible text, truncated */
  text: string;
  viewport: { width: number; height: number };
  truncated: boolean;
}

export interface TabInfo { id: number; url: string; title: string; active: boolean }

export interface BrowserStatus {
  connected: boolean;
  mode: 'extension' | 'managed' | null;
  extensionVersion?: string;
  chromeVersion?: string;
  tab?: TabInfo;
  /** set when the connected extension is older than the client needs; also with connected: false when it is too old to talk to */
  outdated?: boolean;
}

/** One user operation captured while recording a script. */
export interface RecordedEvent {
  kind: 'click' | 'type' | 'select' | 'press' | 'navigate';
  at: number;
  url: string;
  title: string;
  /** several locators, most stable first */
  target?: Target;
  desc?: string;
  value?: string;
  /** password fields: value is never sent */
  secret?: boolean;
  /** small JPEG of the page after the operation, data URL */
  image?: string;
}

export interface Frame { data: Uint8Array; /** ms since capture start */ t: number; width: number; height: number }

export interface SubtitleStyle { size: 'small' | 'medium' | 'large'; position: 'bottom' | 'top' }

export interface OverlayCard {
  kind: 'question' | 'answer' | 'image' | 'notice' | 'task';
  title?: string;
  body?: string;
  /** data URL */
  image?: string;
  /** shown under an answer: where it came from */
  sources?: string[];
}

export interface BrowserEvents {
  status: (s: BrowserStatus) => void;
  navigated: (e: { url: string; title: string }) => void;
  /** key pressed inside the demo page: the shortcuts keep working while the demo window has focus */
  hotkey: (e: { name: 'pause' | 'next' | 'prev' | 'stop' }) => void;
  /** a person clicked or typed in the demo page while the script was driving it */
  userInput: (e: { kind: string }) => void;
  recorded: (e: RecordedEvent) => void;
  /** the page opened a system dialog and it was answered automatically (demo window only): alerts accepted, the rest cancelled */
  dialog: (e: { type: 'alert' | 'confirm' | 'prompt' | 'beforeunload'; message: string; accepted: boolean }) => void;
}

export interface BrowserDriver {
  status(): BrowserStatus;
  /** hosts the demo may open; navigation elsewhere and actions on other hosts are refused with blocked_host */
  allowHosts(hosts: string[]): void;

  tabs(): Promise<TabInfo[]>;
  /** opens a new tab in the demo window (its own tab group) and makes it the demo tab */
  openTab(url: string): Promise<TabInfo>;
  useTab(id: number): Promise<TabInfo>;

  navigate(url: string, opts?: { timeout?: number }): Promise<ActResult>;
  find(target: Target, opts?: { timeout?: number }): Promise<Found | null>;
  /** performs one action, moving the drawn cursor there first; `ref` replaces the target (used after self-healing) */
  act(action: Action, opts?: { ref?: string; animate?: boolean }): Promise<ActResult>;
  check(cond: Condition, opts?: { timeout?: number }): Promise<CheckResult>;
  snapshot(opts?: { maxChars?: number; visibleOnly?: boolean }): Promise<PageSnapshot>;
  /** JPEG */
  screenshot(opts?: { quality?: number }): Promise<Uint8Array>;

  subtitle(text: string | null, style?: SubtitleStyle): Promise<void>;
  highlight(target: Target | null, opts?: { caption?: string; style?: 'ring' | 'spotlight' }): Promise<boolean>;
  card(card: OverlayCard | null): Promise<void>;
  /** removes everything drawn on the page */
  clearOverlay(): Promise<void>;

  /**
   * Pictures of the demo page, one for each change. While it runs the page is `viewport` large, whatever the window is (default 1440 wide
   * in the proportions of the picture, 1440 × 810 at 16:9), so that every frame is exactly width × height; null leaves the page alone.
   */
  startCapture(onFrame: (f: Frame) => void, opts?: { width?: number; height?: number; quality?: number; viewport?: { width: number; height: number } | null }): Promise<void>;
  stopCapture(): Promise<void>;
  startRecording(): Promise<void>;
  stopRecording(): Promise<void>;

  /** ends the action that is running now; it returns with the code cancelled */
  cancel(): Promise<void>;
  /** page-turner keys (PageDown / PageUp) as next / prev; off by default because they scroll the page otherwise */
  setPresenterKeys(on: boolean): void;

  on<K extends keyof BrowserEvents>(event: K, cb: BrowserEvents[K]): () => void;
  close(): Promise<void>;
}
