// Reasoning models that write their thinking into the reply. A person reading along must never see it, not even for a moment.
const OPEN = '<think>', CLOSE = '</think>';
/** Longest end of `s` that could be the beginning of `tag`. */
const partial = (s: string, tag: string) => { for (let n = Math.min(s.length, tag.length - 1); n > 0; n--) if (tag.startsWith(s.slice(-n).toLowerCase())) return n; return 0; };

/** Feeds on pieces of a streamed reply and hands back what may be shown. Tags may be cut anywhere. */
export function thinkFilter() {
  let held = '', inside = false;
  return {
    push(piece: string): string {
      held += piece;
      let out = '';
      for (;;) {
        const tag = inside ? CLOSE : OPEN, i = held.toLowerCase().indexOf(tag);
        if (i >= 0) { if (!inside) out += held.slice(0, i); held = held.slice(i + tag.length); inside = !inside; continue; }
        const keep = partial(held, tag);
        if (!inside) out += held.slice(0, held.length - keep);
        held = keep ? held.slice(-keep) : '';
        return out;
      }
    },
    /** What was held back because it might have become a tag. */
    end(): string { const rest = inside ? '' : held; held = ''; return rest; },
  };
}
export const withoutThinking = (s: string): string => { const f = thinkFilter(); return (f.push(s) + f.end()).trim(); };
