import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { genuine, newer, signedText, Updates, type Engine, type Release, type UpdateDeps } from '../src/main/updates.ts';
import { merge } from '../src/shared/settings.ts';

const pair = generateKeyPairSync('ed25519'), other = generateKeyPairSync('ed25519');
const pub = (p: typeof pair) => p.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), key = pub(pair);
const release = (o: Partial<Release> = {}, by = pair): Release => {
  const r: Release = { version: '0.5.0', notes: '修了几处问题', signature: '', file: { url: 'a-setup.exe', sha512: 'AAAA', size: 1000 }, zip: { url: 'a.zip', sha512: 'BBBB', size: 900 }, ...o };
  return { ...r, signature: sign(null, Buffer.from(signedText(r)), by.privateKey).toString('base64') };
};
function setup(o: Partial<UpdateDeps> & { offer?: () => Release | null } = {}) {
  const engine = { look: vi.fn(async () => (o.offer ?? (() => release()))()), fetch: vi.fn(async (_r: Release, p: (d: number, t: number) => void) => { p(500, 1000); }), install: vi.fn() } satisfies Engine;
  const order: string[] = [], open = vi.fn(async () => {});
  engine.install.mockImplementation(() => { order.push('install'); });
  const u = new Updates({ engine, version: '0.4.0', feed: 'https://dl.example/win', installed: true, busy: () => false, automatic: () => true, settle: async () => { order.push('settle'); }, open, changed: () => {}, log: () => {}, key, ...o });
  return { u, engine, order, open };
}

describe('versions', () => {
  it('counts, not letters', () => {
    expect(newer('0.10.0', '0.9.9')).toBe(true); expect(newer('0.4.0', '0.4.0')).toBe(false); expect(newer('0.3.9', '0.4.0')).toBe(false);
    expect(newer('0.5.0', '0.5.0-beta.1')).toBe(true); expect(newer('0.5.0-beta.1', '0.4.0')).toBe(false); expect(newer('../evil', '0.4.0')).toBe(false);
  });
});
describe('signature', () => {
  it('covers everything that is acted on', () => {
    const r = release(); expect(genuine(r, key)).toBe(true);
    for (const x of [{ ...r, version: '9.0.0' }, { ...r, notes: 'x' }, { ...r, file: { ...r.file, url: 'b.exe' } }, { ...r, file: { ...r.file, sha512: 'CCCC' } }, { ...r, zip: { ...r.zip!, url: 'https://bad/a.zip' } }, { ...r, zip: undefined }, { ...r, signature: '' }]) expect(genuine(x, key)).toBe(false);
  });
  it('of somebody else is worth nothing', () => expect(genuine(release({}, other), key)).toBe(false));
});
describe('updates', () => {
  it('downloads and installs only when told to, and closes everything first', async () => {
    const { u, engine, order } = setup();
    await u.check(true); expect(u.view).toMatchObject({ phase: 'available', version: '0.5.0', bytes: 1000 }); expect(engine.fetch).not.toHaveBeenCalled();
    await expect(u.install()).rejects.toThrow('没有下载好');
    await u.get(); expect(u.view.phase).toBe('ready'); expect(engine.install).not.toHaveBeenCalled();
    await u.install(); expect(order).toEqual(['settle', 'install']);
  });
  it('does not take a list that was not signed by us, not even after a good one', async () => {
    let r = release(); const { u, engine } = setup({ offer: () => r });
    await u.check(); expect(u.view.phase).toBe('available');
    r = release({ version: '0.6.0' }, other); await u.check(true); expect(u.view.phase).toBe('idle');
    await u.get(); expect(engine.fetch).not.toHaveBeenCalled();
    await u.check(); expect(u.view).toMatchObject({ phase: 'error' }); expect(u.view.error).toContain('签名');
  });
  it('never installs during a demo or a meeting', async () => {
    let busy = false; const { u, order } = setup({ busy: () => busy });
    await u.check(); await u.get(); busy = true;
    await expect(u.install()).rejects.toThrow('正在演示或开会'); expect(order).toEqual([]);
  });
  it('says nothing when nobody asked and the server is away', async () => {
    const { u } = setup({ offer: () => { throw new Error('ENOTFOUND'); } });
    await u.check(true); expect(u.view).toMatchObject({ phase: 'idle', error: '' });
    await u.check(); expect(u.view).toMatchObject({ phase: 'error' });
  });
  it('knows when there is nothing new', async () => { const { u } = setup({ version: '0.5.0' }); await u.check(); expect(u.view.phase).toBe('none'); });
  it('offers a broken download again', async () => {
    const { u, engine } = setup(); await u.check(); engine.fetch.mockRejectedValueOnce(new Error('reset'));
    await u.get(); expect(u.view).toMatchObject({ phase: 'available', error: '下载没有完成，请再试一次' }); await u.get(); expect(u.view.phase).toBe('ready');
  });
  it('sends a copy without installer to the zip', async () => {
    const { u, engine, open } = setup({ installed: false });
    await u.check(); expect(u.view).toMatchObject({ manual: true, bytes: 900 }); await u.get();
    expect(open).toHaveBeenCalledWith('https://dl.example/win/a.zip'); expect(engine.fetch).not.toHaveBeenCalled();
  });
  it('looks by itself only when allowed and nobody is presenting', async () => {
    vi.useFakeTimers();
    try {
      let busy = true, automatic = true; const { u, engine } = setup({ busy: () => busy, automatic: () => automatic });
      u.start(); await vi.advanceTimersByTimeAsync(21_000); expect(engine.look).toHaveBeenCalledTimes(0);
      busy = false; automatic = false; await vi.advanceTimersByTimeAsync(6 * 3_600_000); expect(engine.look).toHaveBeenCalledTimes(0);
      automatic = true; await vi.advanceTimersByTimeAsync(6 * 3_600_000); expect(engine.look).toHaveBeenCalledTimes(1); u.stop();
    } finally { vi.useRealTimers(); }
  });
  it('stays quiet in a copy without an address', async () => { const { u } = setup({ engine: null }); await u.check(); expect(u.view.phase).toBe('off'); });
  it('is on in settings made before it existed', () => expect(merge({ version: 1 }).updates).toEqual({ auto: true }));
});
