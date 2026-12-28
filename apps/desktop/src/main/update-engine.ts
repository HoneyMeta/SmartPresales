// electron-updater fetches the installer (only the parts that changed, when it can), checks it and starts it.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import updater from 'electron-updater';
import type { Engine, Release } from './updates.ts';

/** The uninstaller lies next to the program only where the installer put it. */
export const installedCopy = (exe = process.execPath) => existsSync(join(dirname(exe), 'Uninstall SmartPresales.exe'));

export function updateEngine(feed: string, log: (s: string) => void): Engine {
  const u = new updater.NsisUpdater({ provider: 'generic', url: feed, useMultipleRangeRequest: false });
  let last: Release | null = null;
  u.disableWebInstaller = true; u.autoDownload = false; u.autoInstallOnAppQuit = false; u.allowDowngrade = false;
  const say = (m: unknown) => log('更新：' + String((m as Error)?.message ?? m).slice(0, 300));
  u.logger = { info: () => {}, debug: () => {}, warn: say, error: say };
  u.on('error', () => { /* told to whoever asked; without this it would end the program */ });
  // it would send a number that stays the same on this computer with every request: nobody needs that
  u.requestHeaders = { 'x-user-staging-id': '0' };
  return {
    async look() {
      last = null;
      const r = await u.checkForUpdates(); if (!r) return null;
      const i = r.updateInfo as typeof r.updateInfo & Partial<Pick<Release, 'signature' | 'notes' | 'zip'>> & { packages?: unknown }, f = i.files[0];
      // the signature covers one installer: a list that names anything else beside it is not ours
      if (!f || i.files.length !== 1 || i.packages) return null;
      return last = { version: i.version, notes: i.notes ?? '', signature: i.signature ?? '', file: { url: f.url, sha512: f.sha512, size: f.size ?? 0 }, ...(i.zip ? { zip: i.zip } : {}) };
    },
    async fetch(r, progress) {
      if (last?.file.sha512 !== r.file.sha512 || last.file.url !== r.file.url) throw new Error('更新信息变了，请重新检查');
      const on = (p: { transferred: number; total: number }) => progress(p.transferred, p.total);
      u.on('download-progress', on);
      try { await u.downloadUpdate(); } finally { u.off('download-progress', on); }
    },
    // without its window, and the program starts again afterwards
    install() { u.quitAndInstall(true, true); },
  };
}
