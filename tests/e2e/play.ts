// Plays demo scripts against a running instance of the product, in the same Chrome window and engine the client uses.
//
//   node tests/e2e/play.ts smartmom quick --base http://127.0.0.1:8950 --password *** [--times 10] [--speed 4] [--dry] [--shots dir]
//
// Reports every step that did not go as written. The password can also come from SMARTPRESALES_E2E_PASSWORD.
// --speed shortens the narration, not the browser actions. --system-voice uses the real Windows voice for true timing.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createBrowserBridge } from '../../packages/core/src/browser/bridge.ts';
import { launchManagedChrome } from '../../packages/core/src/browser/launcher.ts';
import { defaultPlayerSettings, DemoPlayer } from '../../packages/core/src/engine/player.ts';
import { dryRun, ensureLogin } from '../../packages/core/src/engine/preflight.ts';
import type { AudioOut, SessionEvent } from '../../packages/core/src/engine/types.ts';
import { allowedHosts, loadPack } from '../../packages/core/src/pack/load.ts';
import { SpeechService } from '../../packages/core/src/speech/service.ts';
import type { TtsEngine } from '../../packages/core/src/speech/types.ts';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const { values: o, positionals } = parseArgs({ allowPositionals: true, options: { base: { type: 'string' }, password: { type: 'string' }, times: { type: 'string', default: '1' }, speed: { type: 'string', default: '6' }, dry: { type: 'boolean' }, shots: { type: 'string' }, from: { type: 'string' }, headed: { type: 'boolean' }, verbose: { type: 'boolean' }, limit: { type: 'string', default: '55' } } });
const [packId, ...scripts] = positionals, speed = Number(o.speed), tmp = mkdtempSync(join(tmpdir(), 'sp-e2e-')), started = Date.now();
const { pack } = await loadPack(join(root, 'packs', packId!)), base = o.base ?? pack.manifest.baseUrl;
const say = (...x: unknown[]) => console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(6)}s`, ...x);

/** Silence of the right length: 8 kHz, 4.3 characters a second, shortened by --speed. */
const silent: TtsEngine = {
  id: 'silent', label: '静音', signature: `silent@${speed}`, mode: 'whole', limits: { concurrency: 8, maxChars: 5000 },
  async synth(text) {
    const n = Math.round((text.replace(/[^\p{L}\p{N}]/gu, '').length / 4.3 / speed) * 8000) + 400, b = Buffer.alloc(44 + n * 2);
    b.write('RIFF'); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
    return { audio: new Uint8Array(b), mime: 'audio/wav' };
  },
};
/** Keeps time without a sound card. */
const clock: AudioOut = {
  play(clip, onTime) {
    let at = 0, last = performance.now(), running = true, end!: () => void; const done = new Promise<void>((r) => { end = r; });
    const t = setInterval(() => { const n = performance.now(); if (running) { at += n - last; onTime(at); if (at >= clip.ms) stop(); } last = n; }, 40);
    function stop() { clearInterval(t); end(); }
    return { done, pause() { running = false; }, resume(ms) { if (ms !== undefined) at = ms; running = true; }, stop };
  },
};

const bridge = createBrowserBridge({ log: (s) => { if (o.verbose) say('[桥]', s); } }); await bridge.start();
const chrome = await launchManagedChrome({ userDataDir: join(tmp, 'chrome'), extensionDir: join(root, 'packages/extension/dist'), bridge: bridge.managed, windowSize: { width: 1600, height: 900 }, headless: !o.headed });
let bad = 0;
try {
  await bridge.waitConnected({ mode: 'managed', timeout: 25000 }); bridge.allowHosts(allowedHosts(pack, base));
  const login = await ensureLogin(bridge, pack.manifest, base, { user: pack.manifest.login?.defaultUser ?? '', password: o.password ?? process.env.SMARTPRESALES_E2E_PASSWORD ?? '' });
  say('登录', login.detail); if (!login.ok) throw new Error(login.detail);
  if (o.shots) mkdirSync(o.shots, { recursive: true });
  const shoot = async (name: string) => { if (o.shots) writeFileSync(join(o.shots, name + '.jpg'), await bridge.screenshot({ quality: 60 })); };
  for (const id of scripts.length ? scripts : pack.scripts.map((s) => s.id)) {
    if (o.dry) {
      const out = await dryRun(bridge, pack, id, { baseUrl: base, onStep: async (s) => { await shoot(`${id}-${s.id}`); if (!s.ok || s.issues.length) { bad++; say(`  ${id}/${s.id} ${s.ok ? '提醒' : '失败'}：${JSON.stringify(s.issues)}`); } else if (o.verbose) say(`  ${id}/${s.id} 正常`); } });
      say(`${id} 试跑 ${out.length} 步，失败 ${out.filter((x) => !x.ok).length}`); continue;
    }
    for (let n = 1; n <= Number(o.times); n++) {
      const player = new DemoPlayer({ browser: bridge, speech: new SpeechService({ cacheDir: join(tmp, 'voice'), engines: () => [silent] }), audio: clock, settings: () => ({ ...defaultPlayerSettings, gapMs: Math.round(defaultPlayerSettings.gapMs / speed) }), answerer: null, llm: null });
      const events: SessionEvent[] = [], t = Date.now(); player.onEvent((e) => { events.push(e); if (e.type === 'step-done') void shoot(`${id}-${e.id}`).catch(() => {}); });
      await player.start(pack, id, { mode: 'silent', baseUrl: base, opened: n === 1 && id === (scripts[0] ?? pack.scripts[0]!.id), ...(o.from ? { from: o.from } : {}) });
      while (player.active && (Date.now() - t) / 1000 < Number(o.limit)) await new Promise((r) => setTimeout(r, 100));
      const timedOut = player.active; if (timedOut) await player.stop();
      const done = events.filter((e) => e.type === 'step-done') as (SessionEvent & { type: 'step-done' })[], degraded = done.filter((e) => e.degraded || e.skipped), failed = events.filter((e) => e.type === 'action' && !e.ok) as (SessionEvent & { type: 'action' })[];
      say(`${id} 第 ${n} 次：${done.length} 步，${((Date.now() - t) / 1000).toFixed(1)} 秒，兜底 ${degraded.length}，没做成的操作 ${failed.length}${timedOut ? '，超时停止' : ''}`);
      if (degraded.length || timedOut) bad++;
      for (const e of failed) say(`    ${e.stepId} ${e.do} ${e.code} ${e.message ?? ''} ${e.desc ?? ''}`);
      for (const e of events) if (e.type === 'notice' && e.level !== 'info') say(`    ${e.stepId ?? ''} ${e.text}`);
      if (o.verbose) for (const e of done) say(`    ${e.id} ${e.ms} ms`);
    }
  }
} catch (e) { bad++; say('出错', (e as Error).stack); } finally { await chrome.close().catch(() => {}); await bridge.close().catch(() => {}); rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
say(bad ? `有 ${bad} 处问题` : '全部正常'); process.exit(bad ? 1 : 0);
