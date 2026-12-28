// While somebody talks there is a ring on the page, and it is around what the talk is about. The engine plays real steps on real pages here;
// the ring is read from what the extension has drawn, not from what it says it did.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultPlayerSettings, DemoPlayer } from '../../src/engine/player.ts';
import type { SessionEvent } from '../../src/engine/types.ts';
import type { LlmClient } from '../../src/llm/types.ts';
import type { Answerer } from '../../src/rag/types.ts';
import { SpeechService } from '../../src/speech/service.ts';
import { FakeAudio, fakeVoice, makePack } from '../engine/fake.ts';
import { writeWav } from '../../src/speech/audio.ts';
import { LIVE, Rig, sleep, START_MS, until } from './rig.ts';

interface Box { x: number; y: number; w: number; h: number }
const SAY = '先说说这一页是做什么用的，平时谁来看，什么时候看，前后都有哪些步骤。再看看上面这几个按钮，常用的都在这儿。最后看下面的清单，一行就是一条。';

describe.runIf(LIVE)('a ring all the while somebody talks', () => {
  const rig = new Rig('managed'); let dir = '', events: SessionEvent[] = [];
  beforeAll(async () => { dir = mkdtempSync(join(tmpdir(), 'sp-')); await rig.start(); await rig.open('/simple.html'); }, START_MS);
  afterAll(async () => { await rig.close(); rmSync(dir, { recursive: true, force: true }); }, 60_000);

  /** where the ring is drawn; null: there is none */
  const ring = () => rig.person<Box | null>(async (send0) => {
    const send = send0 as unknown as (m: string, p?: object) => Promise<any>, { root } = await send('DOM.getDocument', { depth: 0 }), { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: 'smartpresales-overlay' }); if (!nodeId) return null;
    const { node } = await send('DOM.describeNode', { nodeId, depth: -1, pierce: true }); let found: Record<string, string> | null = null;
    const walk = (n: any) => { const a = Object.fromEntries((n.attributes ?? []).reduce((o: string[][], v: string, i: number) => (i % 2 ? o.at(-1)!.push(v) : o.push([v]), o), [])); if (/^ring\b/.test(a.class ?? '')) found = a; for (const c of [...(n.shadowRoots ?? []), ...(n.children ?? [])]) walk(c); }; walk(node);
    const a = found as Record<string, string> | null; if (!a || !/\bon\b/.test(a.class!)) return null;
    const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(a.style!)!, size = (k: string) => Number(new RegExp(`${k}: ([\\d.]+)px`).exec(a.style!)?.[1]);
    return { x: Number(m[1]), y: Number(m[2]), w: size('width'), h: size('height') };
  }).catch(() => null);
  /** the ring sits 5 pixels outside of the element, and never outside of the window */
  const around = async (css: string, b: Box | null) => { const r = await rig.eval<Box>(`(() => { const r = document.querySelector(${JSON.stringify(css)}).getBoundingClientRect(), l = Math.max(5, r.x - 5), t = Math.max(5, r.y - 5); return { x: l, y: t, w: Math.min(innerWidth - 5, r.right + 5) - l, h: Math.min(innerHeight - 5, r.bottom + 5) - t }; })()`).catch(() => null); return !!b && !!r && (['x', 'y', 'w', 'h'] as const).every((k) => Math.abs(b[k] - r[k]) <= 2); };

  const make = (o: { guide?: LlmClient; answerer?: Answerer } = {}) => {
    events = []; const voice = fakeVoice({ signature: 'ring', synth: async (t) => ({ audio: writeWav({ rate: 8000, samples: new Int16Array(t.length * 1000).fill(900) }), mime: 'audio/wav' }) });
    const p = new DemoPlayer({ browser: rig.bridge, audio: new FakeAudio(), speech: new SpeechService({ cacheDir: dir, engines: () => [voice] }), llm: null, guide: o.guide ?? null, answerer: o.answerer ?? null, settings: () => ({ ...defaultPlayerSettings, gapMs: 1, rate: 1 }) });
    p.onEvent((e) => events.push(e)); return p;
  };
  const pack = (step: object, pages: object[] = []) => makePack([{ id: 'a', title: '一', say: SAY, ...step }], { manifest: { baseUrl: rig.pages.url }, pages });
  /** Plays a step and looks at the page all the time. `bare`: the share of the looks without a ring, from when the page was there. */
  const watch = async (step: object) => {
    const p = make(), looks: (Box | null)[] = []; await p.start(pack(step), 's'); let over = false; void p.finished().then(() => { over = true; });
    await until(() => events.some((e) => e.type === 'action' && e.do === 'goto') && p.state.subtitle !== '', 15000, 'the page');
    while (!over && p.state.subtitle !== '') { looks.push(await ring()); await sleep(60); }
    await p.finished(); const first = looks.findIndex(Boolean); return { looks, first, bare: looks.slice(first).filter((x) => !x).length / Math.max(1, looks.length - first) };
  };
  const auto = () => events.filter((e) => e.type === 'action' && e.auto).length;

  it('is there from the start when the script only circles something later on', async () => {
    const r = await watch({ actions: [{ do: 'goto', url: '/element.html' }, { do: 'highlight', target: '.el-table', at: 2 }] });
    expect(auto()).toBe(1); expect(r.looks.length).toBeGreaterThan(20); expect(r.first).toBeLessThan(8); expect(r.bare).toBeLessThan(0.05); expect(await around('.el-table', r.looks[r.first + 6]!)).toBe(true);
  }, 60_000);
  it('is around the heading when the step names nothing', async () => {
    const r = await watch({ actions: [{ do: 'goto', url: '/orders' }] });
    expect(r.first).toBeLessThan(12); expect(r.bare).toBeLessThan(0.05); expect(await around('h1', r.looks.at(-3)!)).toBe(true);
  }, 60_000);
  it('moves on to a dialog that has been opened, and is not left behind by it', async () => {
    const r = await watch({ actions: [{ do: 'goto', url: '/element.html' }, { do: 'click', target: { testid: 'new-order' }, at: 1 }] });
    expect(await around('[data-testid=new-order]', r.looks[r.first + 6]!)).toBe(true); expect(await around('[role=dialog]', r.looks.at(-3)!)).toBe(true); expect(r.bare).toBeLessThan(0.25);
  }, 60_000);
  it('visits every place named for one sentence', async () => {
    const r = await watch({ actions: [{ do: 'goto', url: '/element.html' }, { do: 'highlight', target: { testid: 'new-order' }, at: 1 }, { do: 'highlight', target: '.bar', at: 1 }, { do: 'highlight', target: '.el-table', at: 1 }] });
    const places = ['[data-testid=new-order]', '.bar', '.el-table'], count = [0, 0, 0]; for (const b of r.looks) for (const [i, css] of places.entries()) if (await around(css, b)) count[i]!++;
    expect(count.every((n) => n >= 3), `looks at each: ${count}`).toBe(true); expect(r.bare).toBeLessThan(0.05);
  }, 90_000);

  it('shows something taller than the window from its beginning, not from half way down', async () => {
    await rig.open('/simple.html'); await rig.eval(`document.body.insertAdjacentHTML('beforeend', '<div style="height:900px"></div><div id="tall" style="height:5000px">长</div>')`);
    const r = await rig.bridge.act({ do: 'highlight', target: '#tall' } as never), top = () => rig.eval<number>(`document.querySelector('#tall').getBoundingClientRect().top`);
    expect(r.ok).toBe(true); expect(Math.abs(await top())).toBeLessThan(150); await until(async () => around('#tall', await ring()), 3000, 'the ring');
  }, 30_000);

  it('answers: the page that was opened gets one although the model only talks; back in the script the old one returns', async () => {
    const g = { query: '工单', passages: [{ n: 1, title: '手册', path: [], uri: 'x', text: '工单列表里一行就是一张工单，交期和数量都在这里。' }], hits: [], strength: 0.8, words: (t: string) => t.match(/[\p{Script=Han}]{2}/gu) ?? [] };
    const answerer = { ground: async () => g, ask: async () => { throw new Error('not asked'); } } as unknown as Answerer;
    let n = 0; const turns = [[{ say: '我打开工单给您看。', do: 'open', to: 'P1' }], [{ say: '一行就是一张工单，交期和数量都在这里。', do: 'stay' }, { end: true }]];
    const guide: LlmClient = { id: 'x', vision: false, chat: async (m, o) => { const text = turns[String(m[1]!.content).includes('已经讲过') ? 1 : 0]!.map((x) => JSON.stringify(x)).join('\n'); n++; o?.onDelta?.(text); return { text, model: 'x', firstTokenMs: 1, ms: 1 }; } };
    const p = make({ guide, answerer }); await p.start(pack({ actions: [{ do: 'goto', url: '/orders' }, { do: 'highlight', target: 'h1' }] }, [{ url: '/element.html', title: '工单', desc: '工单 交期 数量' }]), 's');
    await until(async () => around('h1', await ring()), 15000, 'the ring of the script');
    const a = p.ask('工单在哪里看'); await until(async () => /element/.test(rig.bridge.status().tab?.url ?? '') && (await around('.el-table', await ring())), 8000, 'the ring of the answer'); await a; expect(n).toBeGreaterThan(1);
    await p.resume(); await until(async () => /orders/.test(rig.bridge.status().tab?.url ?? '') && (await around('h1', await ring())), 8000, 'the ring of the script again'); await p.stop();
  }, 60_000);
});
