// A browser, a voice and a script made up for engine tests: everything is recorded, nothing is slow.
import type { ActResult, BrowserDriver, BrowserEvents, BrowserStatus, PageSnapshot } from '../../src/browser/types.ts';
import { PackSchema, PagesFileSchema, QaFileSchema, ScriptSchema, toLocators, type Action, type Condition, type Pack, type Target } from '../../src/pack/schema.ts';
import type { Clip, TtsEngine } from '../../src/speech/types.ts';
import { writeWav } from '../../src/speech/audio.ts';
import type { AudioOut, Playback } from '../../src/engine/types.ts';

const key = (t: Target) => toLocators(t).map((l) => l.testid ?? l.css ?? l.name ?? l.text ?? '?');
export class FakeBrowser implements BrowserDriver {
  calls: string[] = [];
  url = 'http://demo.local/';
  /** targets that exist */
  present = new Set<string>();
  fail = new Map<string, ActResult>();
  conn = true; hosts: string[] = [];
  /** false: the demo tab was closed */
  hasTab = true;
  subtitles: (string | null)[] = []; highlights: (string | null)[] = []; cards: (string | null)[] = [];
  tree = ''; actDelay = 1;
  private cbs = new Map<string, Set<(e: any) => void>>();
  emit<K extends keyof BrowserEvents>(k: K, e: Parameters<BrowserEvents[K]>[0]) { this.cbs.get(k)?.forEach((f) => f(e)); }
  on<K extends keyof BrowserEvents>(k: K, cb: BrowserEvents[K]) { const s = this.cbs.get(k) ?? new Set(); s.add(cb as any); this.cbs.set(k, s); return () => { s.delete(cb as any); }; }
  status(): BrowserStatus { return { connected: this.conn, mode: 'managed', ...(this.hasTab ? { tab: { id: 1, url: this.url, title: 't', active: true } } : {}) }; }
  allowHosts(h: string[]) { this.hosts = h; }
  async tabs() { return [this.status().tab!]; }
  async openTab(url: string) { this.calls.push(`openTab ${url}`); this.hasTab = true; this.url = url; return this.status().tab!; }
  async useTab() { return this.status().tab!; }
  async navigate(url: string): Promise<ActResult> { if (!this.hasTab) return { ok: false, code: 'no_tab', message: '演示标签页已经关闭' }; this.calls.push(`navigate ${url}`); this.url = url; return { ok: true }; }
  private has(t: Target) { return key(t).some((k) => this.present.has(k) || this.present.has('*')); }
  async find(t: Target) { const i = key(t).findIndex((k) => this.present.has('*') || this.present.has(k)); return i >= 0 ? { ref: 'r', rect: { x: 0, y: 0, width: 1, height: 1 }, index: i, desc: key(t)[i]! } : null; }
  async act(a: Action, o: { ref?: string } = {}): Promise<ActResult> {
    await new Promise((r) => setTimeout(r, this.actDelay));
    if (!this.conn) return { ok: false, code: 'disconnected' };
    const t = 'target' in a && a.target ? key(a.target)[0]! : 'url' in a ? a.url : '';
    this.calls.push(`${a.do}${t ? ' ' + t : ''}${o.ref ? ' ref=' + o.ref : ''}`);
    const f = this.fail.get(`${a.do} ${t}`); if (f && !o.ref) return f;
    if (a.do === 'goto') this.url = a.url;
    if (a.do === 'fetch') return { ok: true, vars: Object.fromEntries(Object.keys(a.save).map((k) => [k, '42'])) };
    if ('target' in a && a.target && !o.ref && !this.has(a.target)) return { ok: false, code: 'not_found', message: '找不到元素' };
    return { ok: true, desc: t };
  }
  async check(c: Condition): Promise<{ ok: boolean; detail: string }> { const any = c.any && (await Promise.all(c.any.map((x) => this.check(x)))).some((x) => x.ok), ok = any !== false && (!c.visible || this.has(c.visible)) && (!c.hidden || !this.has(c.hidden)) && (!c.url || this.url.includes(c.url)); return { ok, detail: ok ? '' : '没有出现' }; }
  async snapshot(): Promise<PageSnapshot> { return { url: this.url, title: '页面', tree: this.tree, text: '', viewport: { width: 1, height: 1 }, truncated: false }; }
  async screenshot() { return new Uint8Array(); }
  async subtitle(t: string | null) { this.subtitles.push(t); }
  async highlight(t: Target | null) { this.highlights.push(t ? key(t)[0]! : null); return !!t && this.has(t); }
  async card(c: any) { this.cards.push(c ? `${c.kind}:${c.title ?? ''}` : null); }
  async clearOverlay() { this.calls.push('clear'); }
  async startCapture() {} async stopCapture() {} async startRecording() {} async stopRecording() {}
  async cancel() { this.calls.push('cancel'); }
  setPresenterKeys() {}
  async close() {}
}

/** 10 ms of silence per character, so a whole script plays in a fraction of a second. */
export const fakeVoice = (over: Partial<TtsEngine> = {}): TtsEngine & { said: string[] } => {
  const said: string[] = [];
  return { id: 'fake/v', label: '测试语音', signature: 'a', mode: 'perCue', limits: { concurrency: 4, maxChars: 9999 }, said, synth: async (t) => { said.push(t); return { audio: writeWav({ rate: 8000, samples: new Int16Array(t.length * 80).fill(900) }), mime: 'audio/wav' }; }, ...over };
};
export class FakeAudio implements AudioOut {
  played: { key: string; at: number; from: number[] }[] = []; now = 0;
  play(c: Clip, onTime: (ms: number) => void): Playback {
    const rec = { key: c.key, at: performance.now(), from: [] as number[] }; this.played.push(rec);
    let pos = 0, last = performance.now(), run = true, end!: () => void; const done = new Promise<void>((r) => { end = r; });
    const t = setInterval(() => { const n = performance.now(); if (run) { pos += n - last; if (pos >= c.ms) { clearInterval(t); end(); return; } onTime(pos); } last = n; }, 5);
    return { done, pause: () => { run = false; }, resume: (ms) => { if (ms !== undefined) { pos = ms; rec.from.push(ms); } last = performance.now(); run = true; }, stop: () => { clearInterval(t); end(); } };
  }
}

export function makePack(steps: any[], extra: { script?: any; manifest?: any; qa?: any; section?: any; pages?: any } = {}): Pack {
  return {
    dir: 'x', knowledge: [], checklists: [], pages: PagesFileSchema.parse(extra.pages ?? []), qa: QaFileSchema.parse(extra.qa ?? {}),
    manifest: PackSchema.parse({ id: 'demo', name: '演示产品', version: '1.0.0', baseUrl: 'http://demo.local', ...extra.manifest }),
    scripts: [ScriptSchema.parse({ id: 's', title: '脚本', sections: [{ id: 'a', title: '第一章', ...extra.section, steps }], ...extra.script })],
  };
}
export const until = async (f: () => boolean, ms = 4000) => { const t = performance.now(); while (!f()) { if (performance.now() - t > ms) throw new Error('等待超时'); await new Promise((r) => setTimeout(r, 3)); } };
