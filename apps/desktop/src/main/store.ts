// Settings file and the encrypted key store. Windows protects the keys with the signed-in account (DPAPI through safeStorage), so the
// files are useless on another computer.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { app, safeStorage } from 'electron';
import { replaceFileSync } from '@smartpresales/core/files';
import { merge, type Settings } from '../shared/settings.ts';
import { Secrets } from './secrets.ts';

/** Everything the user owns. SMARTPRESALES_DATA moves it, for tests and portable use. */
export const dataDir = () => process.env.SMARTPRESALES_DATA || join(app.getPath('appData'), 'SmartPresales');
export const paths = { packs: () => join(dataDir(), 'packs'), kb: () => join(dataDir(), 'kb'), voice: () => join(dataDir(), 'tts-cache'), sessions: () => join(dataDir(), 'sessions'), models: () => process.env.SMARTPRESALES_MODELS || join(dataDir(), 'models'), recordings: () => join(dataDir(), 'recordings'), downloads: () => join(dataDir(), 'downloads'), logs: () => join(dataDir(), 'logs'), chrome: () => join(dataDir(), 'chrome'), videos: () => join(app.getPath('videos'), 'SmartPresales') };

function writeSafe(file: string, data: string | Uint8Array) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file + '.tmp', data); replaceFileSync(file + '.tmp', file); }

export class Store {
  settings: Settings;
  private secrets = new Secrets();
  private listeners = new Set<(s: Settings) => void>();
  private sFile = () => join(dataDir(), 'settings.json'); private kFile = () => join(dataDir(), 'secrets.bin');
  /** told to the user once at start */
  problem = '';

  constructor() {
    let saved: Partial<Settings> | null = null;
    if (existsSync(this.sFile())) {
      try { saved = JSON.parse(readFileSync(this.sFile(), 'utf8')); }
      catch { renameSync(this.sFile(), this.sFile() + '.broken'); this.problem = '设置文件损坏，已恢复默认设置，原文件留作 settings.json.broken'; }
    }
    this.settings = merge(saved);
    if (existsSync(this.kFile())) {
      try { this.secrets = new Secrets(JSON.parse(safeStorage.decryptString(readFileSync(this.kFile())))); }
      catch { renameSync(this.kFile(), this.kFile() + '.broken'); this.problem = '保存的 API Key 无法解密（换过电脑或 Windows 账户），请重新填写'; }
    }
  }
  onChange(cb: (s: Settings) => void) { this.listeners.add(cb); }
  update(patch: Partial<Settings>) { this.settings = merge({ ...this.settings, ...patch }); writeSafe(this.sFile(), JSON.stringify(this.settings, null, 2)); for (const cb of this.listeners) cb(this.settings); return this.settings; }

  private tell() { for (const cb of this.listeners) cb(this.settings); }
  private writeSecrets() {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('系统加密不可用，不能保存密钥');
    writeSafe(this.kFile(), safeStorage.encryptString(JSON.stringify(this.secrets.all)));
  }
  secret(name: string) { return this.secrets.get(name); }
  setSecret(name: string, value: string) { this.secrets.set(name, value); this.writeSecrets(); this.tell(); }
  /** The program's own, which no window shows: nobody is told. */
  keepSecret(name: string, value: string) { this.secrets.set(name, value); this.writeSecrets(); }
  /** From here on the model keys of this person are used ('' = nobody has signed in). */
  person(id: string) { if (this.secrets.use(id)) this.writeSecrets(); this.tell(); }
  /** Whoever left the team keeps their keys on this computer. */
  release(id: string) { if (this.secrets.release(id)) this.writeSecrets(); this.tell(); }
  secretHints() { return this.secrets.hints(); }
  /** Text with every stored key blanked, for logs and error messages. */
  clean(text: string) { return this.secrets.clean(text); }
}
