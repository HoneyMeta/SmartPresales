// Turns SmartMOM's own narration (smartmom/present/narration.json, main route) into a demo script. SmartMOM shows it as text in a
// panel; here the same steps are performed in the browser with voice, so its targets, clicks and record lookups are translated.
import { ScriptSchema, type Action, type Condition, type DemoScript, type Locator, type Point, type Step, type Target } from './schema.ts';

type RawTarget = string | { sel?: string; tour?: string; if?: string; unless?: string } | RawTarget[] | null | undefined;
interface RawStep {
  id: string; title: string; route?: string; say?: string; target?: RawTarget; click?: RawTarget; ai?: boolean;
  points?: (string | { text: string; target?: RawTarget; click?: RawTarget })[];
  /** first record matching one of `where`, opened through `to` */
  pick?: { entity: string; where?: Record<string, string | number>[]; to?: string; found?: string; none?: string };
}
export interface Narration { version: number; main: { title: string; desc?: string; chapters: { key: string; title: string; steps: RawStep[] }[] } }

const one = (t: Exclude<RawTarget, RawTarget[]>): Locator[] => {
  if (!t) return [];
  if (typeof t === 'string') return [toLocator(t)];
  return t.tour ? [{ testid: `data-tour=${t.tour}` }] : t.sel ? [toLocator(t.sel)] : [];
};
/** [data-test=x] alone becomes a test id; anything longer stays CSS. */
const toLocator = (css: string): Locator => { const m = css.match(/^\[data-(test|tour)="?([\w-]+)"?\]$/); return m ? { testid: m[1] === 'test' ? m[2]! : `data-tour=${m[2]}` } : { css }; };
export function target(t: RawTarget): Target | undefined {
  const ls = (Array.isArray(t) ? t : [t]).flatMap((x) => one(x as Exclude<RawTarget, RawTarget[]>));
  return ls.length ? (ls.length === 1 ? ls[0] : ls) : undefined;
}
function clicks(t: RawTarget, at?: number): Action[] {
  return (Array.isArray(t) ? t : [t]).flatMap((x): Action[] => {
    const tg = target(x); if (!tg) return [];
    const o = typeof x === 'object' && x && !Array.isArray(x) ? x : {};
    return [{ do: 'click', target: tg, optional: true, ...(o.if ? { if: { visible: o.if } } : {}), ...(o.unless ? { unless: { visible: o.unless } } : {}), ...(at === undefined ? {} : { at: `${at}%` }) }];
  });
}
/** Text the voice can read: arrows and brackets used for the eye are rewritten, and "it is in menu {loc}" is dropped with its clause. */
export const speakable = (s: string) => s.replace(/\s*[（(]Ctrl\s*\+\s*K[）)]/gi, '').replace(/(这一页在|这页在)\s*\{loc\}\s*，/g, '这一页').replace(/(^|[，。；！？])[^，。；！？]*\{loc\}\s*(?=[，。；！？]|$)/g, '$1').replace(/([，。；！？])[，。；]+/g, (m, a: string) => (m.includes('。') ? '。' : a)).replace(/\{label\}/g, '这一页').replace(/——/g, '，').trim();

export interface ImportOptions {
  id?: string; title?: string; desc?: string; audience?: string; minutes?: number;
  /** only these steps, in this order; default: all */
  steps?: string[];
  /** replacement narration and other fields, by step id */
  overrides?: Record<string, Partial<Step>>;
}

export function fromNarration(n: Narration, opts: ImportOptions = {}): DemoScript {
  const want = opts.steps ? new Set(opts.steps) : null;
  const sections = n.main.chapters.map((ch) => {
    let route = '';
    const steps = ch.steps.filter((s) => !want || want.has(s.id)).map((s): Partial<Step> => {
      const actions: Action[] = [{ do: 'closeDialogs' }];
      let check: Condition | undefined;
      const go = s.route && s.route !== route ? s.route : '';
      if (s.pick?.entity) {
        // the record is looked up while the demo runs, so the script works with whatever data is there
        const v = `rec_${s.id.replace(/\W/g, '_')}_`;
        const to = (s.pick.to || `/e/${s.pick.entity}?id={id}`).replace(/\{(\w+)\}/g, (_m, k) => `{${v}${k}}`);
        const fields = [...to.matchAll(/\{(\w+)\}/g)].map((x) => x[1]!);
        if (s.route) actions.push({ do: 'goto', url: s.route });
        // least preferred first: a later match overwrites the variables, so the first condition in the list wins
        for (const q of [...(s.pick.where?.length ? s.pick.where : [{}])].reverse()) {
          const qs = new URLSearchParams({ size: '1', page: '1' }); for (const [k, x] of Object.entries(q)) qs.set('f_' + k, String(x));
          actions.push({ do: 'fetch', url: `/api/e/${s.pick.entity}?${qs}`, save: Object.fromEntries(fields.map((f) => [f, `items.0.${f.slice(v.length)}`])), optional: true });
        }
        if (fields.length) actions.push({ do: 'goto', url: to, optional: true });
        route = '';
      } else if (go) { actions.push({ do: 'goto', url: go }); route = go; }
      const tg = target(s.target);
      if (tg) check = { visible: tg };
      actions.push(...clicks(s.click));
      const pts = (s.points ?? []).map((p): Point => (typeof p === 'string' ? { text: p } : { text: p.text, ...(target(p.target) ? { target: target(p.target)! } : {}), ...(target(p.click) ? { click: target(p.click)! } : {}) }));
      if (tg && !pts.some((p) => p.target)) actions.push({ do: 'highlight', target: tg, optional: true });
      return { id: s.id, title: s.title, say: speakable(s.say ?? ''), actions, points: pts, ...(check ? { check } : {}), ...opts.overrides?.[s.id] };
    });
    const first = ch.steps.find((s) => !want || want.has(s.id))?.route;
    return { id: ch.key, title: ch.title, enter: { url: first ?? '/', actions: [{ do: 'closeDialogs' as const }] }, steps };
  }).filter((s) => s.steps.length);
  return ScriptSchema.parse({ id: opts.id ?? 'full', title: opts.title ?? n.main.title, desc: opts.desc ?? n.main.desc ?? '', audience: opts.audience ?? '', minutes: opts.minutes, sections });
}
