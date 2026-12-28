import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { chromeArgs, chromeVersion, preparePrefs } from '../../src/browser/launcher.ts';
import { blockedMessage, EXTENSION_ID, hostAllowed, normalizeHost, packBinary, unpackBinary, versionLess } from '../../src/browser/protocol.ts';

describe('allowed hosts', () => {
  it.each<[string, string[], boolean]>([
    ['http://demo.example.com/x', ['demo.example.com'], true],
    ['https://demo.example.com:8443/x', ['demo.example.com'], true],
    ['http://localhost:5173/', ['localhost:5173'], true],
    ['http://localhost:5174/', ['localhost:5173'], false],
    ['https://a.com/', ['a.com:443'], true],
    ['http://a.com/', ['a.com:443'], false],
    ['https://x.y.example.com/', ['*.example.com'], true],
    ['https://example.com/', ['*.example.com'], true],
    ['https://notexample.com/', ['*.example.com'], false],
    ['https://example.com.evil.net/', ['example.com', '*.example.com'], false],
    ['https://example.com@evil.net/', ['example.com'], false],
    ['https://EXAMPLE.com./', ['Example.COM'], true],
    ['http://[::1]:8080/', ['[::1]:8080'], true],
    ['http://192.168.1.20:9000/', ['192.168.1.20'], true],
    ['https://演示.公司/', ['演示.公司'], true],
    ['file:///C:/x', ['c'], false],
    ['chrome://settings', ['settings'], false],
    ['javascript:alert(1)', [''], false],
    ['http://a.com/', ['*'], false],
    ['http://a.com/', [], false],
  ])('%s with %j → %s', (url, hosts, want) => { expect(hostAllowed(url, hosts)).toBe(want); });
  it('cleans up what people paste', () => {
    expect(normalizeHost(' https://Demo.Example.com:8080/login?x=1 ')).toBe('demo.example.com:8080');
    expect(normalizeHost('a.com/path')).toBe('a.com');
    expect(normalizeHost('a b')).toBeNull();
    expect(normalizeHost('user@a.com')).toBeNull();
  });
  it('explains the refusal', () => {
    expect(blockedMessage('http://b.com:81/x')).toContain('b.com:81');
    expect(blockedMessage('file:///x')).toContain('http');
  });
});
it('binary frames', () => {
  const b = packBinary({ kind: 1, id: 7, width: 1920, height: 1080, time: 1790000000123.5 }, new Uint8Array([1, 2, 3]));
  // ws hands out slices of larger buffers
  const shifted = new Uint8Array(b.length + 3); shifted.set(b, 3);
  expect(unpackBinary(shifted.subarray(3))).toEqual({ head: { kind: 1, id: 7, width: 1920, height: 1080, time: 1790000000123.5 }, data: new Uint8Array([1, 2, 3]) });
  expect(unpackBinary(new Uint8Array(5))).toBeNull();
});
it('versions', () => {
  expect(versionLess('0.1.9', '0.1.10')).toBe(true);
  expect(versionLess('1.0.0', '1.0.0')).toBe(false);
  expect(versionLess('2.0', '1.9.9')).toBe(false);
});
it('the extension id follows from the key in the manifest', () => {
  const m = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../../extension/src/manifest.json'), 'utf8')) as { key: string };
  const h = createHash('sha256').update(Buffer.from(m.key, 'base64')).digest().subarray(0, 16);
  expect([...h].map((b) => String.fromCharCode(97 + (b >> 4), 97 + (b & 15))).join('')).toBe(EXTENSION_ID);
});

describe('launcher', () => {
  it('merges --disable-features and keeps other arguments', () => {
    const a = chromeArgs({ userDataDir: 'D:\\x', windowSize: { width: 1280, height: 720 }, args: ['--disable-features=Foo', '--lang=zh-CN'] });
    expect(a.filter((x) => x.startsWith('--disable-features='))).toEqual([expect.stringMatching(/Translate.*,Foo$/)]);
    expect(a).toEqual(expect.arrayContaining(['--window-size=1280,720', '--lang=zh-CN', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--silent-debugger-extension-api']));
    expect(chromeArgs({ userDataDir: 'x' })).toContain('--start-maximized');
  });
  it('prepares the profile without losing what Chrome wrote, and repairs a damaged one', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-prefs-'));
    try {
      const file = path.join(dir, 'Default', 'Preferences');
      preparePrefs(dir);
      const p = JSON.parse(fs.readFileSync(file, 'utf8')) as { profile: Record<string, unknown>; mine?: number };
      expect(p).toMatchObject({ credentials_enable_service: false, translate: { enabled: false }, profile: { password_manager_enabled: false } });
      fs.writeFileSync(file, JSON.stringify({ ...p, mine: 1, profile: { ...p.profile, name: 'X', exit_type: 'Crashed' } }));
      preparePrefs(dir);
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toMatchObject({ mine: 1, profile: { name: 'X', exit_type: 'Normal' } });
      fs.writeFileSync(file, '{"half');
      preparePrefs(dir);
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toMatchObject({ profile: { exit_type: 'Normal' } });
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  it('reads the version from the folder next to chrome.exe', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-chrome-'));
    try {
      for (const v of ['148.0.7778.99', '148.0.7778.217', '99.0.1.1', 'SetupMetrics']) fs.mkdirSync(path.join(dir, v));
      expect(chromeVersion(path.join(dir, 'chrome.exe'))).toBe('148.0.7778.217');
      expect(chromeVersion('/nowhere/chrome.exe')).toBe('');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
