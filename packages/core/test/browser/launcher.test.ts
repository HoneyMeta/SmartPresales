// The parts of the launcher that need no running Chrome.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { chromeArgs, chromeVersion, launchManagedChrome, openExtensionSetup, preparePrefs } from '../../src/browser/launcher.ts';

const dirs: string[] = [];
const temp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-launch-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

describe('launcher', () => {
  it('builds one command line and folds extra disabled features in', () => {
    const a = chromeArgs({ userDataDir: 'D:\\演示 数据', windowSize: { width: 1280, height: 720 }, args: ['--disable-features=Foo', '--lang=zh-CN'] });
    expect(a).toContain('--user-data-dir=D:\\演示 数据');
    expect(a).toContain('--remote-debugging-pipe');
    expect(a).toContain('--enable-unsafe-extension-debugging');
    expect(a).toContain('--silent-debugger-extension-api');
    expect(a).toContain('--window-size=1280,720');
    expect(a.filter((x) => x.startsWith('--disable-features='))).toHaveLength(1);
    expect(a.find((x) => x.startsWith('--disable-features='))).toMatch(/Translate.*,Foo$/);
    expect(a.at(-1)).toBe('about:blank');
    expect(a).not.toContain('--headless=new');
    expect(chromeArgs({ userDataDir: 'x' })).toContain('--start-maximized');
  });
  it('sets what keeps bubbles away and leaves other settings alone, also after damage', () => {
    const d = temp(), file = path.join(d, 'Default', 'Preferences');
    preparePrefs(d);
    const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(read()).toMatchObject({ credentials_enable_service: false, translate: { enabled: false }, profile: { exit_type: 'Normal' } });
    fs.writeFileSync(file, JSON.stringify({ profile: { exit_type: 'Crashed', name: '演示' }, other: [1] }));
    preparePrefs(d);
    expect(read()).toMatchObject({ profile: { exit_type: 'Normal', name: '演示' }, other: [1] });
    fs.writeFileSync(file, '{"profile":');
    preparePrefs(d);
    expect(read()).toMatchObject({ profile: { exit_type: 'Normal' } });
  });
  it('reads the version from the folder beside the program, the newest first', () => {
    const d = temp();
    for (const v of ['99.0.1.2', '148.0.7778.217', '148.0.7778.9', 'SetupMetrics']) fs.mkdirSync(path.join(d, v));
    expect(chromeVersion(path.join(d, 'chrome.exe'))).toBe('148.0.7778.217');
    expect(chromeVersion(path.join(temp(), 'chrome.exe'))).toBe('');
  });
  it('refuses an old Chrome and an incomplete extension with a clear message', async () => {
    const d = temp(), ext = temp();
    fs.mkdirSync(path.join(d, '120.0.0.0'));
    fs.writeFileSync(path.join(d, 'chrome.exe'), '');
    const o = { userDataDir: path.join(d, 'profile'), extensionDir: ext, chromePath: path.join(d, 'chrome.exe') };
    await expect(launchManagedChrome(o)).rejects.toMatchObject({ code: 'extension', message: expect.stringContaining('manifest.json') });
    fs.writeFileSync(path.join(ext, 'manifest.json'), '{}');
    await expect(launchManagedChrome(o)).rejects.toMatchObject({ code: 'too_old', message: expect.stringContaining('120.0.0.0') });
  });
  it('tells the user how to install the extension', async () => {
    const ext = temp();
    await expect(openExtensionSetup({ extensionDir: ext, chromePath: 'x', open: false })).rejects.toMatchObject({ code: 'extension' });
    fs.writeFileSync(path.join(ext, 'manifest.json'), '{}');
    const s = await openExtensionSetup({ extensionDir: ext, chromePath: 'x', open: false });
    expect(s).toMatchObject({ chromeOpened: false, folderOpened: false, address: 'chrome://extensions', extensionDir: ext });
    expect(s.steps).toHaveLength(4);
    expect(s.steps[2]).toContain(ext);
  });
});
