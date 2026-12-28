// Everything that can break around a running demo: the worker is stopped, the client restarts, tabs and windows are closed, Chrome dies.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createBrowserBridge } from '../../src/browser/bridge.ts';
import { chromeArgs, type ChromeExit, findChrome, launchManagedChrome } from '../../src/browser/launcher.ts';
import { EXTENSION_ID } from '../../src/browser/protocol.ts';
import { EXTENSION_DIR, LIVE, remove, Rig, type RigMode, ROOT, SHOTS, sleep, START_MS, until } from './rig.ts';

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** how long an interruption may last; the target is 1 to 2 seconds, the rest is for a busy test machine */
const SOON = 5000;
const times: Record<string, number[]> = {};
const note = (what: string, ms: number) => { (times[what] ??= []).push(ms); };
const report = (mode: string) => { for (const [k, v] of Object.entries(times)) { console.log(`${mode} | ${k}: ${v.join(', ')} ms`); delete times[k]; } };

describe.runIf(LIVE).each<RigMode>(['managed', 'extension'])('interruptions (%s)', (mode) => {
  const rig = new Rig(mode);
  const click = (text: string) => rig.bridge.act({ do: 'click', target: { text } }, { animate: false });
  beforeAll(async () => { await rig.start(); }, START_MS);
  afterAll(async () => { await rig.close(); report(mode); }, 60_000);

  it.runIf(process.platform === 'win32')('is not put at idle priority, which would make it hang on a busy computer', async () => {
    const mine = path.basename(rig.dir);
    const processes = () => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${mine}*' -and $_.CommandLine -like '*--extension-process*' } | ForEach-Object { "$($_.ProcessId) $($_.Priority)" }`], { encoding: 'utf8' }).trim().split(/\r?\n/).map((l) => l.split(' ').map(Number) as [number, number]);
    // the strictest page there is (it allows no frames of its own), and one that throws everything away
    for (const page of ['/csp.html', '/body.html']) {
      await rig.open(page);
      if (page === '/body.html') { await rig.eval('wipe()'); await sleep(1200); }
      await until(() => processes().some(([, priority]) => priority >= 8), 6000, `normal priority on ${page}`);
    }
    expect(await rig.eval('document.querySelectorAll("smartpresales-anchor").length')).toBe(1);
  });
  it('comes back when Chrome stops the service worker, with the page untouched', async () => {
    await rig.open('/misc.html');
    await rig.bridge.subtitle('还在讲');
    await rig.eval('window.mark = 1');
    for (let i = 0; i < 4; i++) {
      note('worker stopped', await rig.restartWorker(SOON));
      expect(rig.bridge.status().tab?.url).toBe(`${rig.pages.url}/misc.html`);
      expect(await click('普通按钮')).toMatchObject({ ok: true });
      expect(await rig.eval('[document.getElementById("n").textContent, window.mark, !!document.querySelector("smartpresales-overlay")]')).toEqual([String(i + 1), 1, true]);
    }
  });
  it('a call started right after the loss waits for the way back; one that was running fails at once', async () => {
    const running = rig.bridge.act({ do: 'wait', ms: 8000 });
    await sleep(300);
    const t = Date.now();
    await rig.killWorker();
    expect(await running).toMatchObject({ ok: false, code: 'disconnected' });
    expect(Date.now() - t).toBeLessThan(1500);
    expect(await click('普通按钮')).toMatchObject({ ok: true });
  });
  it('a client that crashed and came back finds the demo tab again', async () => {
    const tab = rig.bridge.status().tab!.id;
    // no goodbye: the sockets just end
    const old = rig.bridge as unknown as { wss: { clients: Set<{ terminate(): void }>; close(): void }; server: { closeAllConnections(): void; close(cb: () => void): void } };
    old.wss.close();
    for (const c of old.wss.clients) c.terminate();
    await new Promise<void>((r) => { old.server.close(() => r()); old.server.closeAllConnections(); });
    await sleep(700);
    await rig.startBridge();
    const t = Date.now();
    if (mode === 'managed') await rig.startChrome(); else await rig.bridge.waitConnected({ timeout: SOON });
    note('client back', Date.now() - t);
    expect(rig.bridge.status()).toMatchObject({ connected: true, mode, tab: { id: tab } });
    expect(await click('普通按钮')).toMatchObject({ ok: true });
  });
  it('a client that says goodbye leaves a clean page, and the next one connects', async () => {
    await rig.bridge.subtitle('再见');
    const page = await rig.pageTarget();
    await rig.bridge.close();
    await sleep(700);
    expect(await rig.chrome.cdp.evaluate(page, `!!document.querySelector('smartpresales-overlay')`)).toBe(false);
    await rig.startBridge();
    const t = Date.now();
    if (mode === 'managed') await rig.startChrome(); else await rig.bridge.waitConnected({ timeout: SOON });
    note('next client', Date.now() - t);
    expect(rig.bridge.status().tab).toBeUndefined();
    expect(await click('普通按钮')).toMatchObject({ ok: false, code: 'no_tab' });
    await rig.open('/simple.html');
    expect(rig.bridge.status().tab?.title).toBe('简单页面');
  });
  it('a client that crashed and stays away leaves nothing on the page for long', async () => {
    await rig.bridge.subtitle('讲到一半');
    await rig.bridge.card({ kind: 'question', title: '能导出吗？' });
    const page = await rig.pageTarget(), shown = () => rig.chrome.cdp.evaluate<boolean>(page, `!!document.querySelector('smartpresales-overlay')`);
    const old = rig.bridge as unknown as { wss: { clients: Set<{ terminate(): void }>; close(): void }; server: { closeAllConnections(): void; close(cb: () => void): void } };
    old.wss.close();
    for (const c of old.wss.clients) c.terminate();
    await new Promise<void>((r) => { old.server.close(() => r()); old.server.closeAllConnections(); });
    await sleep(5000);
    expect(await shown(), 'it may still come back').toBe(true);
    note('page tidied', 5000 + await until(async () => !(await shown()), 15_000, 'an empty page'));
    await rig.startBridge();
    if (mode === 'managed') await rig.startChrome(); else await rig.bridge.waitConnected({ timeout: SOON });
    expect(rig.bridge.status().tab?.title).toBe('简单页面');
  }, 45_000);
  it('says when the demo tab is closed, and opens another', async () => {
    const id = await rig.pageTarget();
    await rig.chrome.cdp.send('Target.createTarget', { url: 'about:blank' });
    await rig.chrome.cdp.send('Target.closeTarget', { targetId: id });
    await until(() => !rig.bridge.status().tab, 3000, 'the tab to go');
    expect(rig.bridge.status().connected).toBe(true);
    expect(await click('点我')).toMatchObject({ ok: false, code: 'no_tab', message: expect.stringContaining('关闭') });
    expect(await rig.bridge.navigate(`${rig.pages.url}/simple.html`)).toMatchObject({ ok: false, code: 'no_tab' });
    await rig.open('/simple.html');
    expect(await click('点我')).toMatchObject({ ok: true });
  });
  it('keeps other tabs private', async () => {
    const port = new URL(rig.pages.url).port;
    await rig.chrome.cdp.send('Target.createTarget', { url: `http://localhost:${port}/misc.html`, background: true });
    await sleep(500);
    const tabs = await rig.bridge.tabs();
    expect(tabs.length).toBeGreaterThan(0);
    expect(tabs.every((t) => t.url.startsWith(rig.pages.url) || t.url.startsWith(rig.pages.other))).toBe(true);
  });
  it('the popup shows the state and can disconnect', async () => {
    const { targetId } = await rig.chrome.cdp.send<{ targetId: string }>('Target.createTarget', { url: `chrome-extension://${EXTENSION_ID}/popup.html`, background: true });
    const see = <T>(e: string) => rig.chrome.cdp.evaluate<T>(targetId, e);
    await until(async () => /已连接/.test(await see<string>('document.body.innerText').catch(() => '')), 3000, 'the popup');
    const { sessionId } = await rig.chrome.cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
    await rig.chrome.cdp.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 260, deviceScaleFactor: 2, mobile: false }, { sessionId });
    const keep = async (name: string) => { const { data } = await rig.chrome.cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' }, { sessionId }); fs.mkdirSync(SHOTS, { recursive: true }); fs.writeFileSync(path.join(SHOTS, `popup-${mode}-${name}.png`), Buffer.from(data, 'base64')); };
    await keep('on');
    expect(await see('document.body.innerText')).toContain('简单页面');
    await see(`[...document.querySelectorAll('button')].find((b) => /断开/.test(b.textContent)).click()`);
    await until(() => !rig.bridge.status().connected, 3000, 'the disconnection');
    await sleep(1500);
    expect(rig.bridge.status().connected, 'stays away until asked').toBe(false);
    await keep('off');
    await see(`[...document.querySelectorAll('button')].find((b) => /连接/.test(b.textContent)).click()`);
    note('popup connect', await until(() => rig.bridge.status().connected, SOON, 'the connection'));
    await rig.chrome.cdp.send('Target.closeTarget', { targetId });
  });
});

describe.runIf(LIVE)('who the window belongs to', () => {
  // The launcher can say "you are the demo window of this client" only after the extension has started, on a busy computer much later.
  const rig = new Rig('extension', { search: true });
  beforeAll(async () => { await rig.start(); }, START_MS);
  afterAll(async () => { await rig.close(); report('identity'); }, 60_000);
  interface Inside { probe(...a: unknown[]): void; admit(...a: unknown[]): Promise<void>; conn: { ws: { terminate(): void } } | null }
  const inside = () => rig.bridge as unknown as Inside;
  const worker = async <T>(expr: string) => {
    const { targetInfos } = await rig.chrome.cdp.send<{ targetInfos: { targetId: string; type: string; url: string }[] }>('Target.getTargets', { filter: [{}] });
    return rig.chrome.cdp.evaluate<T>(targetInfos.find((t) => t.type === 'service_worker' && t.url.includes(EXTENSION_ID))!.targetId, expr);
  };
  const mark = () => worker(`chrome.storage.local.set({ managed: ${JSON.stringify(rig.bridge.managed)} })`);
  /** makes it an ordinary Chrome again */
  const unmark = async () => {
    const off = rig.bridge.on('status', (s) => { if (!s.connected) rig.bridge.managedEnded(); }); // its place is not to be kept
    await worker(`chrome.storage.local.remove('managed')`);
    await rig.bridge.waitConnected({ mode: 'extension', timeout: SOON * 2 }).finally(off);
  };

  it('is an ordinary extension until it is told otherwise, even seconds later', async () => {
    await sleep(3000);
    expect(rig.bridge.status().mode).toBe('extension');
    const c = await launchManagedChrome({ userDataDir: rig.dir, extensionDir: EXTENSION_DIR, bridge: rig.bridge.managed });
    expect(c.pid).toBe(rig.chrome.pid);
    note('told late', await until(() => rig.bridge.status().mode === 'managed', SOON, 'the demo window'));
    await rig.open('/simple.html');
    expect(rig.bridge.status().mode).toBe('managed');
    await unmark();
    await sleep(1000);
    expect(rig.bridge.status().mode).toBe('extension');
  }, 40_000);
  it('also when it is told in the middle of looking for the client', async () => {
    // a slow computer: the answer to the search and the greeting take 700 ms each
    const b = inside(), { probe, admit } = b;
    try {
      for (const at of [100, 300, 500, 800, 1000, 1300, 1600]) {
        b.probe = (...a) => { setTimeout(() => probe.apply(b, a), 700); };
        b.admit = async (...a) => { await sleep(700); return admit.apply(b, a); };
        b.conn!.ws.terminate();
        await sleep(at);
        await mark();
        note('told while looking', await until(() => rig.bridge.status().mode === 'managed', SOON * 2, `the demo window, told after ${at} ms`));
        Object.assign(b, { probe, admit });
        await unmark();
      }
    } finally { Object.assign(b, { probe, admit }); }
  }, 120_000);
  it('goes to no client at all while the launcher is still busy with it', async () => {
    const { targetId } = await rig.chrome.cdp.send<{ targetId: string }>('Target.createTarget', { url: `chrome-extension://${EXTENSION_ID}/ready.html` });
    await sleep(300);
    rig.events.length = 0;
    inside().conn!.ws.terminate();
    await sleep(3000);
    expect(rig.bridge.status().connected).toBe(false);
    await mark();
    await until(() => rig.bridge.status().connected, SOON, 'the connection');
    expect(rig.events.filter(([k]) => k === 'status').map(([, e]) => (e as { mode: string | null }).mode).filter(Boolean)).not.toContain('extension');
    await rig.chrome.cdp.send('Target.closeTarget', { targetId });
    await unmark();
  }, 40_000);
  it('with two clients on the computer it stays with its own, and goes to the other when its own is busy', async () => {
    const other = createBrowserBridge();
    await other.start();
    const b = inside(), { admit } = b;
    try {
      let strangers = 0;
      other.on('status', (s) => { if (s.connected) strangers++; });
      for (let i = 0; i < 3; i++) await rig.restartWorker(SOON);
      expect(strangers).toBe(0);
      // A third client is running on this computer: the extension could just as well go there, and would disturb it.
      if (other.port !== rig.bridge.port! + 1) { console.log('second half left out: port', rig.bridge.port! + 1, 'is taken'); return; }
      b.admit = async (ws) => { (ws as WebSocket).send('{"t":"bye","reason":"busy"}'); (ws as WebSocket).close(); };
      b.conn!.ws.terminate();
      await until(() => other.status().connected, SOON, 'the other client');
      b.admit = admit;
      await other.close();
      note('back from the other client', await until(() => rig.bridge.status().connected, 4000, 'the first client'));
    } finally { b.admit = admit; await other.close(); }
  }, 60_000);
});

describe.runIf(LIVE)('demo window', () => {
  const rig = new Rig('managed');
  beforeAll(async () => { await rig.start(); }, START_MS);
  afterAll(async () => { await rig.close(); report('window'); }, 60_000);
  const options = () => ({ userDataDir: rig.dir, extensionDir: EXTENSION_DIR, headless: true, windowSize: { width: 1200, height: 800 } });
  const pages = async () => (await rig.chrome.cdp.send<{ targetInfos: { type: string; url: string }[] }>('Target.getTargets')).targetInfos.filter((t) => t.type === 'page').map((t) => t.url);

  it('has the fixed extension id, uses its first tab for the demo and puts it into a group', async () => {
    expect(rig.chrome.extensionId).toBe(EXTENSION_ID);
    expect(await rig.bridge.navigate(`${rig.pages.url}/simple.html`), 'a tab has to be opened first').toMatchObject({ ok: false, code: 'no_tab' });
    await rig.open('/simple.html');
    const { targetInfos } = await rig.chrome.cdp.send<{ targetInfos: { targetId: string; type: string; url: string }[] }>('Target.getTargets', { filter: [{}] });
    const worker = targetInfos.find((t) => t.type === 'service_worker' && t.url.includes(EXTENSION_ID))!.targetId;
    expect(await rig.chrome.cdp.evaluate(worker, 'chrome.tabGroups.query({}).then((g) => g.map((x) => x.title))')).toEqual(['SmartPresales 演示']);
    expect(await pages()).toEqual([`${rig.pages.url}/simple.html`]);
  });
  it('a second launch returns the same window', async () => {
    const again = await launchManagedChrome({ ...options(), bridge: rig.bridge.managed });
    expect(again.pid).toBe(rig.chrome.pid);
    await rig.bridge.waitConnected({ mode: 'managed', timeout: SOON });
    await until(async () => (await pages()).length === 1, 3000, 'the helper tab to close');
    expect(await pages()).toEqual([`${rig.pages.url}/simple.html`]);
  });
  it('reports that the person closed the window, and starts again', async () => {
    let exit: ChromeExit | null = null;
    rig.chrome.onExit((e) => { exit = e; });
    const t = Date.now();
    await rig.chrome.cdp.send('Target.closeTarget', { targetId: await rig.pageTarget() });
    await until(() => !!exit, 8000, 'the end of Chrome');
    note('window closed', Date.now() - t);
    expect(exit).toMatchObject({ reason: 'closed' });
    expect(rig.chrome.running).toBe(false);
    await until(() => !rig.bridge.status().connected, 2000, 'the disconnection');
    expect(await rig.bridge.act({ do: 'press', keys: 'a' })).toMatchObject({ ok: false, code: 'disconnected' });
    const again = Date.now();
    await rig.startChrome();
    note('window started again', Date.now() - again);
    await rig.open('/simple.html');
  });
  it('reports a crash, and comes back without old tabs or questions', async () => {
    let exit: ChromeExit | null = null;
    rig.chrome.onExit((e) => { exit = e; });
    process.kill(rig.chrome.pid);
    await until(() => !!exit, 8000, 'the end of Chrome');
    expect(exit).toMatchObject({ reason: 'crashed' });
    await rig.startChrome();
    await rig.open('/simple.html');
    expect(await pages()).toEqual([`${rig.pages.url}/simple.html`]);
  });
  it('clears away a Chrome that an earlier run left behind with the same profile', async () => {
    await rig.chrome.close();
    const chrome = (await findChrome())!;
    // started without the pipe, as if its client had gone
    const left: ChildProcess = spawn(chrome.path, chromeArgs(options()).map((a) => (a === '--remote-debugging-pipe' ? '--remote-debugging-port=0' : a)), { stdio: 'ignore' });
    try {
      await sleep(2500);
      expect(alive(left.pid!)).toBe(true);
      await rig.startChrome();
      expect(alive(left.pid!)).toBe(false);
    } finally { left.kill(); }
    await rig.open('/simple.html');
  }, 40_000);
  it('ends together with the client, however that ends', async () => {
    await rig.chrome.close();
    const dir = `${rig.dir}-orphan`;
    const launcher = new URL(`file:///${path.join(ROOT, 'packages/core/src/browser/launcher.ts').replaceAll('\\', '/')}`).href;
    const code = `const { launchManagedChrome } = await import(${JSON.stringify(launcher)}); const c = await launchManagedChrome(${JSON.stringify({ ...options(), userDataDir: dir })}); console.log('pid ' + c.pid); setInterval(() => {}, 1000);`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout!.on('data', (d: Buffer) => { out += String(d); });
    let pid = 0;
    try {
      await until(() => /pid \d+/.test(out), 20_000, 'the other client');
      pid = Number(/pid (\d+)/.exec(out)![1]);
      expect(alive(pid)).toBe(true);
    } finally { child.kill('SIGKILL'); }
    note('Chrome after its client was killed', await until(() => !alive(pid), 10_000, 'the end of its Chrome'));
    await sleep(500);
    await remove(dir);
    await rig.startChrome();
  }, 60_000);
  it('explains what is wrong with the extension folder', async () => {
    await expect(launchManagedChrome({ ...options(), userDataDir: `${rig.dir}-x`, extensionDir: rig.dir })).rejects.toMatchObject({ code: 'extension', message: expect.stringContaining('manifest.json') });
  });
});
