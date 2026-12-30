// Demos fetched one at a time: a made-up download folder, real files on the disk.
import { createHash, generateKeyPairSync } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addressMark, packVoice, sealCatalog, type Catalog, type DemoEntry } from '@smartpresales/core/pack/demos';
import { exportPack } from '@smartpresales/core/pack/load';
import { clipLines, SpeechService } from '@smartpresales/core/speech/service';
import { demoFolder, Demos, type DemoDeps } from '../src/main/demos.ts';
import { packMark } from '../src/main/pack-copy.ts';
import { PackStore } from '../src/main/packs.ts';
import type { Store } from '../src/main/store.ts';
import type { TaskHandle } from '../src/main/tasks.ts';
import { defaults, merge, type Settings } from '../src/shared/settings.ts';

vi.mock('electron', () => ({ app: { getPath: () => '' }, safeStorage: {} }));

const pair = generateKeyPairSync('ed25519'), key = pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), folder = 'https://dl.example/x/demos/v1';
const speaker = { id: 'volcengine/doubao', signature: 'doubao|yichen|1', inlinePinyin: true };
const hash = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const say = (v: string) => `大家好，这是第 ${v} 版的讲解。`;
let root = '', online = new Map<string, Uint8Array | string>(), asked: string[] = [], settings: Settings, busy = false, allowed = true, version = '0.7.0', serial = 0;
let packs: PackStore, demos: Demos;

/** A small pack; `more` adds or replaces files. */
function pack(dir: string, v: string, more: Record<string, string> = {}, id = 'chem') {
  const files: Record<string, string> = {
    'pack.yaml': `id: ${id}\nname: 化工演示\nversion: ${v}\nbaseUrl: https://demo.example.com\n`,
    'scripts/main.yaml': `id: main\ntitle: 十分钟\nsections:\n  - id: a\n    title: 开场\n    steps:\n      - id: hello\n        title: 问好\n        say: ${say(v)}\n`,
    'qa.yaml': `answers:\n  - id: price\n    q: [多少钱]\n    a: 第 ${v} 版的价格口径\nunknownReply: 我记下来\n`, ...more,
  };
  for (const [f, text] of Object.entries(files)) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), text); }
  return dir;
}
async function publish(v: string, o: { voice?: boolean; app?: string; id?: string; notes?: string; more?: Record<string, string> } = {}) {
  const id = o.id ?? 'chem', dir = pack(join(root, 'made', `${id}-${v}`), v, o.more, id), data = await exportPack(dir), file = `${id}-${v}.spack`; online.set(file, data);
  const e: DemoEntry = { id, name: '化工演示', desc: '', version: v, app: o.app ?? '0.7.0', notes: o.notes ?? '', mark: await packMark(dir), scripts: [{ title: '十分钟', minutes: 1, steps: 1 }], pack: { file, size: data.length, sha256: hash(data) } };
  if (o.voice) {
    const { display, key } = clipLines(speaker, say(v)), mp3 = new Uint8Array([1, 2, 3, Number(v.at(-1))]);
    const zip = await packVoice({ v: 1, ...speaker, by: '豆包', lines: 1 }, [{ key, mp3, json: JSON.stringify({ v: 1, engine: speaker.id, mime: 'audio/mpeg', ms: 1000, cues: display.map((text) => ({ text, start: 0, end: 1000 })), text: display.join('') }) }]), name = `${id}-voice-${v}.zip`;
    online.set(name, zip); e.voice = { file: name, size: zip.length, sha256: hash(zip), lines: 1, by: '豆包' };
  }
  list([e]); return e;
}
function list(entries: DemoEntry[], o: Partial<Catalog> = {}) { online.set('index.json', sealCatalog({ folder: addressMark(folder), serial: ++serial, at: '', demos: entries, ...o }, pair.privateKey)); }
const task = (signal = new AbortController().signal): TaskHandle => ({ signal, progress: () => {} });
const file = (...p: string[]) => join(root, 'data', ...p), read = (...p: string[]) => readFileSync(file(...p), 'utf8');
const both = { pack: true, voice: true };

function open(o: Partial<DemoDeps> = {}) {
  const store = { get settings() { return settings; }, update: (p: Partial<Settings>) => (settings = merge({ ...settings, ...p })) } as unknown as Store;
  packs = new PackStore(store, join(root, 'shipped'));
  demos = new Demos({
    folder, version, recordings: file('recordings'), parts: file('downloads'), packs, allowed: () => allowed, busy: () => busy, seen: () => settings.demos, note: (demos) => { settings = { ...settings, demos }; }, key,
    fetch: (async (url: string, init?: RequestInit) => {
      const name = url.slice(folder.length + 1), x = online.get(name), from = Number(/bytes=(\d+)/.exec((init?.headers as Record<string, string>)?.range ?? '')?.[1] ?? 0); asked.push(from ? `${name}+${from}` : name);
      return x === undefined ? new Response('', { status: 404 }) : new Response(from ? (x as Uint8Array).slice(from) as BodyInit : x as BodyInit, { status: from ? 206 : 200 });
    }) as typeof fetch, ...o,
  });
  return packs.init().then(() => demos.init());
}
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'sp-demos-')); process.env.SMARTPRESALES_DATA = join(root, 'data'); mkdirSync(join(root, 'shipped')); mkdirSync(join(root, 'data'));
  online = new Map(); asked = []; settings = defaults(); busy = false; allowed = true; version = '0.7.0'; serial = 0; await open();
});
afterEach(() => { delete process.env.SMARTPRESALES_DATA; rmSync(root, { recursive: true, force: true }); });

describe('目录', () => {
  it('打开目录不会下载任何演示', async () => {
    await publish('1.0.0', { voice: true }); const [d] = (await demos.list())!;
    expect(d).toMatchObject({ id: 'chem', state: 'new', had: '', edited: false, voice: { state: 'none', by: '豆包' } });
    expect(asked).toEqual(['index.json']); expect(existsSync(file('packs', 'chem'))).toBe(false);
  });
  it('没有签名、签名不对、别处的目录、更旧的目录都不用', async () => {
    await publish('1.0.0'); const good = online.get('index.json') as string, x = JSON.parse(good);
    online.set('index.json', JSON.stringify({ ...x, list: x.list.replace('化工', '别的') })); await expect(demos.list()).rejects.toThrow('没有通过核对');
    online.set('index.json', '<html>'); await expect(demos.list()).rejects.toThrow('没有通过核对');
    list([], { folder: addressMark('https://dl.example/other/demos/v1') }); await expect(demos.list()).rejects.toThrow('不是给这个版本用的');
    serial = 5; await publish('1.0.0'); await demos.list(); online.set('index.json', good); await expect(demos.list()).rejects.toThrow('比上次的旧');
  });
  it('地址从更新地址推出来；还没有目录、没有地址时不报错', async () => {
    expect(demoFolder('https://dl.example/x/win')).toBe(folder); expect(demoFolder('https://dl.example/x/win/')).toBe(folder); expect(demoFolder('https://dl.example/x')).toBe(''); expect(demoFolder('')).toBe('');
    expect(await demos.list()).toEqual([]); await open({ folder: '' }); expect(await demos.list()).toBeNull();
  });
  it('没有开通的产品看不到，也下不了', async () => {
    await publish('1.0.0'); allowed = false; expect(await demos.list()).toEqual([]); await expect(demos.get('chem', both, task())).rejects.toThrow('没有开通');
  });
  it('旧客户端看得到，但要先升级', async () => {
    await publish('1.0.0', { app: '0.8.0' }); expect((await demos.list())![0]).toMatchObject({ state: 'program', app: '0.8.0' }); await expect(demos.get('chem', both, task())).rejects.toThrow('0.8.0 以上');
  });
});

describe('下载', () => {
  it('下载以后就能讲，录音不用配置语音；删掉录音就不用它了', async () => {
    await publish('1.0.0', { voice: true }); await demos.get('chem', both, task());
    expect(packs.get('chem').manifest.version).toBe('1.0.0'); expect(readdirSync(file('downloads'))).toEqual([]);
    expect((await demos.list())![0]).toMatchObject({ state: 'have', had: '1.0.0', voice: { state: 'have' } });
    const speech = new SpeechService({ cacheDir: file('tts-cache'), engines: () => [], recordings: demos.recordings });
    const c = await speech.clip({ text: say('1.0.0') }); expect(c.audio).toEqual(new Uint8Array([1, 2, 3, 0])); expect(c.cues[0]!.text).toContain('大家好');
    expect(await speech.estimate([say('1.0.0'), '改过的一句。'])).toMatchObject({ total: 2, missing: 1, recorded: 1 });
    await expect(speech.clip({ text: '改过的一句。' })).rejects.toThrow('还没有配置语音');
    await open(); expect(demos.recordings()).toHaveLength(1);                      // still there after a restart
    await demos.drop('chem'); expect(demos.recordings()).toEqual([]); expect(existsSync(file('recordings', 'chem'))).toBe(false);
  });
  it('断了接着下，内容不对不用', async () => {
    const e = await publish('1.0.0'), data = online.get(e.pack.file) as Uint8Array; mkdirSync(file('downloads')); writeFileSync(file('downloads', `${e.pack.sha256}.part`), data.slice(0, 100)); writeFileSync(file('downloads', `${'a'.repeat(64)}.part`), 'x');
    await demos.get('chem', both, task()); expect(asked).toContain('chem-1.0.0.spack+100'); expect(readdirSync(file('downloads'))).toEqual([]);
    const f = await publish('1.1.0'); online.set(f.pack.file, new Uint8Array(f.pack.size)); await expect(demos.get('chem', both, task())).rejects.toThrow('校验不一致'); expect(packs.version('chem')).toBe('1.0.0');
  });
  it('演示或会议进行中不装；取消以后什么都没变', async () => {
    await publish('1.0.0'); busy = true; await expect(demos.get('chem', both, task())).rejects.toThrow('正在演示或开会'); busy = false;
    const ac = new AbortController(); ac.abort(); await demos.get('chem', both, task(ac.signal)).catch(() => {}); expect(packs.version('chem')).toBe('');
  });
  it('包里的编号和目录对不上就不用', async () => {
    const e = await publish('1.0.0', { id: 'other' }); list([{ ...e, id: 'chem' }]); await expect(demos.get('chem', both, task())).rejects.toThrow('对不上'); expect(readdirSync(file('packs'))).toEqual([]);
  });
});

describe('更新', () => {
  it('没有改过的直接换成新版，录音跟着换', async () => {
    await publish('1.0.0', { voice: true }); await demos.get('chem', both, task()); await publish('1.1.0', { voice: true, notes: '加了一段' });
    expect((await demos.list())![0]).toMatchObject({ state: 'update', edited: false, notes: '加了一段', voice: { state: 'old' } });
    await demos.get('chem', both, task()); expect(packs.version('chem')).toBe('1.1.0'); expect((await demos.list())![0]).toMatchObject({ state: 'have', voice: { state: 'have' } });
    expect(readdirSync(file('packs'))).toEqual(['chem']);
  });
  it('改过的先问；同意以后自己加的都在，原来的整份留着', async () => {
    await publish('1.0.0', { more: { 'knowledge/a.md': '旧资料' } }); await demos.get('chem', both, task());
    writeFileSync(file('packs/chem/scripts/mine.yaml'), read('packs/chem/scripts/main.yaml').replace('id: main', 'id: mine').replace('十分钟', '我录的')); writeFileSync(file('packs/chem/knowledge/b.md'), '我加的资料');
    const qa = { ...packs.get('chem').qa, answers: [{ id: 'price', q: ['多少钱'], a: '我改的口径', tags: [] }, { id: 'qa-1', q: ['新问题'], a: '我加的', tags: [] }] };
    packs.noteAnswers('chem', qa); writeFileSync(file('packs/chem/qa.yaml'), JSON.stringify(qa)); await packs.reload();
    await publish('1.1.0', { more: { 'knowledge/a.md': '新资料' } }); expect((await demos.list())![0]).toMatchObject({ state: 'update', edited: true });
    await expect(demos.get('chem', both, task())).rejects.toThrow('改过'); expect(packs.version('chem')).toBe('1.0.0');
    await demos.get('chem', { ...both, replace: true }, task()); const p = packs.get('chem');
    expect(p.manifest.version).toBe('1.1.0'); expect(p.scripts.map((s) => s.title).sort()).toEqual(['十分钟', '我录的']); expect(p.scripts.find((s) => s.id === 'main')!.sections[0]!.steps[0]!.say).toBe(say('1.1.0'));
    expect(p.qa.answers.map((x) => x.a)).toEqual(['我改的口径', '我加的']); expect(read('packs/chem/knowledge/a.md')).toBe('新资料'); expect(read('packs/chem/knowledge/b.md')).toBe('我加的资料');
    const bak = readdirSync(file('packs')).filter((f) => f.endsWith('.bak')); expect(bak).toHaveLength(1); expect(read('packs', bak[0]!, 'pack.yaml')).toContain('version: 1.0.0'); expect(packs.all()).toHaveLength(1);
    // the next edition asks again, and what they changed is still theirs
    await publish('1.2.0'); expect((await demos.list())![0]).toMatchObject({ edited: true }); await demos.get('chem', { ...both, replace: true }, task()); expect(packs.get('chem').qa.answers.map((x) => x.a)).toEqual(['我改的口径', '我加的']);
  });
  it('没有改过的问答，换版以后不会被当成自己改的', async () => {
    await publish('1.0.0'); await demos.get('chem', both, task()); expect(settings.packs.chem!.ownAnswers).toEqual({});
    await publish('1.1.0'); await demos.get('chem', both, task()); expect(packs.get('chem').qa.answers[0]!.a).toContain('1.1.0');
  });
  it('自带的演示也能更新；程序重开、退回只带旧版的程序，都不会把它换回去', async () => {
    pack(join(root, 'shipped/chem'), '1.0.0'); await open(); expect(packs.version('chem')).toBe('1.0.0');
    await publish('1.1.0', { voice: true }); expect((await demos.list())![0]).toMatchObject({ state: 'update', edited: false, had: '1.0.0' });
    await demos.get('chem', both, task()); await open(); expect(packs.version('chem')).toBe('1.1.0'); expect(packs.summaries()[0]).toMatchObject({ builtin: true, newer: '' });
    // a later program brings a newer one: an untouched copy follows it
    cpSync(pack(join(root, 'made/s'), '1.2.0'), join(root, 'shipped/chem'), { recursive: true }); await open(); expect(packs.version('chem')).toBe('1.2.0');
  });
  it('以前下载的演示后来随程序一起发，不会再装一份，也不会丢掉', async () => {
    await publish('1.0.0'); await demos.get('chem', both, task()); pack(join(root, 'shipped/chem'), '1.0.0'); await open();
    expect(packs.version('chem')).toBe('1.0.0'); expect(await packs.edited('chem')).toBe(false);
  });
  it('删掉的演示可以再下载', async () => {
    pack(join(root, 'shipped/chem'), '1.0.0'); await open(); await packs.remove('chem'); await open(); expect(packs.version('chem')).toBe('');
    await publish('1.0.0'); expect((await demos.list())![0]!.state).toBe('new'); await demos.get('chem', both, task()); expect(packs.version('chem')).toBe('1.0.0');
  });
});
