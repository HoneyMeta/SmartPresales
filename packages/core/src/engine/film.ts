// Page changes in a recorded script. Loading a page shows a white window for a moment, which looks broken in a video: the picture of
// the previous page stays until the next one is there.
import type { BrowserDriver } from '../browser/types.ts';

export interface Turn { from: number; to: number }
/** A page that takes longer than this is shown as it is. */
const LONGEST = 8000;

/** The same browser, noting when it was busy opening a page. */
export function noteTurns(b: BrowserDriver, turns: Turn[], now: () => number): BrowserDriver {
  const act: BrowserDriver['act'] = async (a, o) => {
    if (a.do !== 'goto') return b.act(a, o);
    const turn = { from: now(), to: Infinity }; turns.push(turn);
    try { return await b.act(a, o); } finally { turn.to = now(); }
  };
  return new Proxy(b, { get(_t, k) { if (k === 'act') return act; const v = Reflect.get(b, k) as unknown; return typeof v === 'function' ? v.bind(b) : v; } });
}

/** Frames in time order without those of half-loaded pages; the last one of each turn is the finished page and moves to its end. */
export function withoutTurns<T extends { t: number }>(frames: T[], turns: Turn[]): T[] {
  let out = frames;
  for (const { from, to } of turns) {
    if (to - from > LONGEST) continue;
    const last = out.findLast((f) => f.t < to);
    if (last && last.t > from) out = out.flatMap((f) => (f === last ? [{ ...f, t: to }] : f.t <= from || f.t >= to ? [f] : []));
  }
  return out;
}
