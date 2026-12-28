// Messages between the service worker and the content scripts (one per frame), sent over a long-lived port.
import type { DesiredState } from '../../../core/src/browser/protocol.ts';
import type { RecordedEvent, Rect } from '../../../core/src/browser/types.ts';
import type { Locator, StorageAuth } from '../../../core/src/pack/schema.ts';

export type { DesiredState, HighlightSpec, CaptureOptions, Mode } from '../../../core/src/browser/protocol.ts';
export type { Locator, Target, Action, Condition, StorageAuth } from '../../../core/src/pack/schema.ts';
export type { Rect } from '../../../core/src/browser/types.ts';

export const PORT_NAME = 'smartpresales';

/** same as toLocators in the pack schema, repeated here so that the extension does not bundle zod */
export const toLocators = (t: string | Locator | (string | Locator)[]): Locator[] => (Array.isArray(t) ? t : [t]).map((x) => (typeof x === 'string' ? { css: x } : x));

export interface Point { x: number; y: number }

export interface QueryHit {
  index: number;
  ref: string;
  rect: Rect;
  desc: string;
  /** visible elements that matched the same locator */
  count: number;
  /** something lies on top of it right now */
  covered: boolean;
}
export interface QueryReply {
  hit?: QueryHit;
  /** matched but not visible (for the error message) */
  hidden?: string;
  /** a locator is written wrongly; waiting does not help */
  error?: string;
  /** `within` matched an iframe: look for `loc` in the frame that announced this key */
  frames?: { index: number; key: string; loc: Locator }[];
}
export interface Prepared {
  ok: boolean;
  /** where to click, in this frame's viewport */
  x: number;
  y: number;
  rect: Rect;
  code?: 'stale' | 'not_visible' | 'covered' | 'disabled';
  message?: string;
}
export type Leaf = { k: 'visible'; locs: Locator[] } | { k: 'text'; text: string } | { k: 'value'; locs: Locator[] };
export type LeafReply = { ok: boolean; value?: string | null; error?: string; frames?: QueryReply['frames'] };

export interface OptionReply {
  /** the option, ready to be clicked */
  ref?: string;
  desc?: string;
  code?: 'no_popup' | 'no_option' | 'disabled';
  /** some of the options there are, for the error message */
  options?: string[];
}
export interface SnapshotPart {
  safeView?: true;
  url: string;
  title: string;
  tree: string;
  text: string;
  truncated: boolean;
  viewport: { width: number; height: number };
  /** iframe placeholders in the tree: token → key of the frame that belongs there */
  frames: { token: string; key: string }[];
}

/** Operations a content script performs on request. */
export interface ContentOps {
  /** wait: ms to keep looking before answering "nothing yet" */
  query(a: { locs: Locator[]; wait: number }): Promise<QueryReply>;
  describe(a: { ref: string }): { desc: string; rect: Rect } | null;
  prepare(a: { ref: string; timeout: number; enabled: boolean; animate: boolean; sure?: boolean }): Promise<Prepared>;
  /** current click point without waiting; null when the element is gone or covered now */
  aim(a: { ref: string }): Prepared;
  leaves(a: { items: Leaf[] }): LeafReply[];
  /** answers after a change of the page or after ms */
  changed(a: { ms: number }): Promise<null>;
  /** answers once nothing has changed for `quiet` ms, at the latest after `max` ms */
  settled(a: { quiet: number; max: number }): Promise<null>;
  /** the same for a page that has just been opened: also waits until it shows something and is no longer loading */
  drawn(a: { quiet: number; max: number }): Promise<null>;
  cancelWaits(a: Record<string, never>): Promise<null>;

  /** trusted input arriving until then comes from us, not from the person at the mouse */
  guard(a: { ms: number }): null;
  /** did the real click just sent arrive at the element? */
  landed(a: { ref: string }): { at: 'target' | 'elsewhere' | 'nowhere'; desc?: string };

  click(a: { ref: string; x: number; y: number; count: number; button: 'left' | 'right' }): { openTab?: string };
  hover(a: { ref: string; x: number; y: number }): null;
  /** finds the editable element behind a target (its input, when the target is a wrapper) and puts the caret in place */
  edit(a: { ref: string; clear: boolean }): { ref: string; plain: boolean; /** longest text the field takes, -1 for no limit */ max: number } | { code: string; message: string };
  type(a: { ref: string; text: string; clear: boolean; delay: number }): Promise<{ value: string | null }>;
  value(a: { ref: string }): string | null;
  setValue(a: { ref: string; text: string }): { value: string | null };
  /** dispatches change after real typing, as a person leaving the field would */
  commit(a: { ref: string }): null;
  press(a: { keys: string }): null;
  /** 'inside' when the keyboard focus is on an element of this frame */
  focus(a: Record<string, never>): 'inside' | 'none';
  selectKind(a: { ref: string }): { kind: 'native' | 'custom'; ref: string; open: boolean };
  selectNative(a: { ref: string; option: string }): { ok: boolean; options: string[]; code?: string };
  /** remembers which popups are open so that the new one can be told apart */
  popups(a: { ref: string }): null;
  selectOption(a: { ref: string; option: string; timeout: number }): Promise<OptionReply>;
  selectDone(a: { ref: string }): Promise<{ open: boolean }>;
  scroll(a: { ref?: string; to?: 'top' | 'bottom' | 'center'; by?: number; animate: boolean }): Promise<{ moved: boolean; area: number }>;
  closeDialogs(a: { animate: boolean }): Promise<{ closed: number; left: string[] }>;
  /** GET from the page. Fields are picked here and nothing else leaves the page: neither the reply nor the token from `auth`. */
  fetch(a: { url: string; hosts: string[]; save: Record<string, string>; auth?: StorageAuth; timeout: number }): Promise<{ vars: Record<string, string> } | { code: string; message: string }>;
  snapshot(a: { maxChars: number; visibleOnly?: boolean }): SnapshotPart;

  /** tells the parent frame which iframe this frame sits in */
  announce(a: Record<string, never>): null;
  /** position of the iframe with that key inside this frame; scrolls it into view when asked */
  child(a: { key: string; at?: Point; reveal?: boolean }): { x: number; y: number; sx: number; sy: number; width: number; height: number; clear: boolean } | null;
  childLocator(a: { key: string }): Locator | null;

  // Drawing, top frame only.
  subtitle(a: DesiredState['subtitle']): null;
  card(a: DesiredState['card']): null;
  /** moves the drawn cursor; answers when it has arrived */
  cursor(a: { x: number; y: number; animate: boolean }): Promise<null>;
  /** the ripple of a click */
  ripple(a: { x: number; y: number; count: number }): null;
  /** keeps the subtitle and the cards away from this rectangle until the next call */
  focusRect(a: { rect: Rect | null }): null;
  ring(a: { ref?: string; rect?: Rect; radius?: number; caption?: string; style: 'ring' | 'spotlight'; animate: boolean } | null): null;
  moveRing(a: { rect: Rect | null }): null;
  clear(a: Record<string, never>): null;

  record(a: { on: boolean }): null;
  presenterKeys(a: { on: boolean }): null;
}
export type Op = keyof ContentOps;
export type OpArgs<K extends Op> = Parameters<ContentOps[K]>[0];
export type OpResult<K extends Op> = Awaited<ReturnType<ContentOps[K]>>;

export type ToContent =
  | { t: 'init'; top: boolean; refBase: number; managed: boolean; recording: boolean; presenterKeys: boolean; subtitle: DesiredState['subtitle']; card: DesiredState['card']; cursor: Point | null }
  /** not the demo tab (any more): remove everything and be quiet until told otherwise */
  | { t: 'sleep' }
  | { t: 'call'; id: number; op: Op; a: unknown };
export type FromContent =
  | { t: 'hi'; key: string }
  /** the document is parsed; loaded: everything on it as well */
  | { t: 'ready'; loaded: boolean }
  /** the operation is about to run page code that may navigate away or block: losing the frame now means success */
  | { t: 'going'; id: number }
  | { t: 'done'; id: number; ok: true; r: unknown }
  | { t: 'done'; id: number; ok: false; error: string }
  | { t: 'hotkey'; name: 'pause' | 'next' | 'prev' | 'stop' }
  | { t: 'userInput'; kind: string }
  /** the highlighted element is gone (list drawn anew): look for it again */
  | { t: 'ringLost' }
  | { t: 'recorded'; e: Omit<RecordedEvent, 'url' | 'title' | 'image'> };
/** one-off messages (chrome.runtime.sendMessage / chrome.tabs.sendMessage) */
export type Note =
  | { t: 'activate' }
  | { t: 'popup'; do: 'state' | 'connect' | 'disconnect' };
export interface PopupState { link: 'connected' | 'searching' | 'off' | 'busy' | 'protocol'; managed: boolean; version: string; tab?: { title: string; url: string } }
