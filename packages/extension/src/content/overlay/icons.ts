// Line icons and the drawn cursor, built node by node: pages with Trusted Types reject markup strings.
import { TEAL } from './style.ts';

const NS = 'http://www.w3.org/2000/svg';
function svg(box: string, attrs: Record<string, string>, ...paths: Record<string, string>[]): SVGSVGElement {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', box);
  for (const [k, v] of Object.entries(attrs)) s.setAttribute(k, v);
  for (const p of paths) {
    const { tag = 'path', ...rest } = p;
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(rest)) e.setAttribute(k, v);
    s.append(e);
  }
  return s;
}
const LINE = { fill: 'none', stroke: 'currentColor', 'stroke-width': '1.9', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };

export type IconName = 'question' | 'answer' | 'notice' | 'task';
export function icon(name: IconName): SVGSVGElement {
  const circle = { tag: 'circle', cx: '12', cy: '12', r: '9.2' };
  switch (name) {
    case 'question': return svg('0 0 24 24', LINE, circle, { d: 'M9.3 9.4a2.8 2.8 0 1 1 4 2.6c-.9.45-1.3 1-1.3 1.9' }, { d: 'M12 17h.01', 'stroke-width': '2.6' });
    case 'answer': return svg('0 0 24 24', LINE, { d: 'M20.5 11.6c0 4.2-3.8 7.6-8.5 7.6-1.2 0-2.3-.2-3.3-.6L4 20l1.3-3.7a7.1 7.1 0 0 1-1.8-4.7C3.500 7.400 7.300 4 12 4s8.500 3.400 8.500 7.600Z' }, { d: 'm8.800 11.800 2.300 2.300 4.200-4.400' });
    case 'notice': return svg('0 0 24 24', LINE, circle, { d: 'M12 11v5.200' }, { d: 'M12 7.800h.01', 'stroke-width': '2.6' });
    case 'task': return svg('0 0 24 24', LINE, { d: 'M8.500 13.200V5.600a1.700 1.700 0 0 1 3.400 0v5.200' }, { d: 'M11.900 10.300a1.600 1.600 0 0 1 3.200 0v1.200a1.550 1.550 0 0 1 3.100.2v3.500c0 3.300-2.300 5.600-5.500 5.600-2.500 0-3.900-1-5.200-3.200l-2.300-3.900c-.9-1.600 1.100-2.900 2.200-1.600l1.100 1.300' });
  }
}
/** Arrow with its tip at 5,4: teal with a white edge, larger than and unlike the system pointer. */
export function pointer(): SVGSVGElement {
  return svg('0 0 34 34', {}, { d: 'M5 4 L5 25.600 L10.900 20.500 L14.900 29.200 L19.200 27.200 L15.300 18.800 L23.200 18.100 Z', fill: TEAL, stroke: '#fff', 'stroke-width': '2.2', 'stroke-linejoin': 'round' });
}
