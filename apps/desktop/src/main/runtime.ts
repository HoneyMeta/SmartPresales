// Owns everything that lives as long as the program: browser connection, voices, knowledge base, demo player, trainer, records.
// No Electron windows in here; index.ts creates those and passes in how to reach them.
import { MeetingDesk } from './meeting.ts';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { createBrowserBridge, type BrowserBridge } from '@smartpresales/core/browser/bridge';
import { readCurrentPage, refersToPage } from '@smartpresales/core/browser/page-evidence';
import { launchManagedChrome, LaunchError, type ManagedChrome } from '@smartpresales/core/browser/launcher';
import type { RecordedEvent } from '@smartpresales/core/browser/types';
import { openPage } from '@smartpresales/core/engine/actions';
import { DemoPlayer, FILLERS } from '@smartpresales/core/engine/player';
import { spokenTexts } from '@smartpresales/core/engine/spoken';
import { dryRun, ensureLogin, preflight, type CheckItem, type DryStep } from '@smartpresales/core/engine/preflight';
import { SessionStore } from '@smartpresales/core/engine/session';
import { scopedKb } from '@smartpresales/core/rag/scoped';
import { Trainer } from '@smartpresales/core/engine/trainer';
import type { Mode } from '@smartpresales/core/engine/types';
import { createLlm } from '@smartpresales/core/llm/client';
import { judgeWith, type Judge } from '@smartpresales/core/assist/judge';
import { type Failures, withBackups } from '@smartpresales/core/llm/fallback';
import { fastOf, presetOf } from '@smartpresales/core/llm/providers';
import type { LlmClient } from '@smartpresales/core/llm/types';
import { modelOf } from '@smartpresales/core/models/catalog';
import { allowedHosts, saveScript } from '@smartpresales/core/pack/load';
import { allSteps, type Pack } from '@smartpresales/core/pack/schema';
import { createAnswerer, createApiEmbedder, createApiReranker, createLlmOcr, createLocalModels, isModelDir, openKnowledgeBase, type Answerer, type IndexProgress, type KnowledgeBase, type LocalModels, type SourceInput } from '@smartpresales/core/rag/index';
import { SpeechService } from '@smartpresales/core/speech/service';
import type { AudioOut } from '@smartpresales/core/engine/types';
import { mayMeet, type AppEvents, type BrowserView, type EventName } from '../shared/events.ts';
import { assignedModel, defaults, type ModelRef, type Settings, standIns, type VoiceChoice } from '../shared/settings.ts';
import { CodeMaps } from './code-maps.ts';
import type { Log } from './log.ts';
import { KnowledgeReleases } from './knowledge-releases.ts';
import { Demos } from './demos.ts';
import { PackStore } from './packs.ts';
import { ProjectStore } from './projects.ts';
import { dataDir, paths, type Store } from './store.ts';
import { applyLocalServices } from './local-services.ts';
import { assertBound, directFetch } from './relay.ts';
import { Team, teamUrl } from './team.ts';
import { Tasks } from './tasks.ts';
import { Voices } from './voices.ts';
import { sitePack } from './site-pack.ts';
import type { LoginChoice } from '../shared/workspace.ts';
import { WorkspaceClient, type Assignment, selectionOf } from './workspace.ts';

declare const __TEAM_URL__: string;
export interface RuntimeFiles { speechWorker: string; embedWorker: string; extensionDir: string; shippedPacks: string }
export interface StartDemo { packId: string; scriptId: string; mode: Mode; from?: string; sections?: string[]; customer?: string }
export type Emit = <K extends EventName>(name: K, data: AppEvents[K]) => void;

export class Runtime {
  readonly store: Store; readonly log: Log; readonly emit: Emit; readonly files: RuntimeFiles;
  readonly tasks: Tasks; readonly voices: Voices; readonly bridge: BrowserBridge; readonly packs: PackStore; readonly demos: Demos;
  readonly sessions = new SessionStore(paths.sessions()); readonly projects = new ProjectStore(join(dataDir(), 'projects.json'));
  readonly speech: SpeechService; readonly answerSpeech: SpeechService;
  readonly player: DemoPlayer; readonly trainer: Trainer;
  readonly kb: KnowledgeBase; readonly team: Team;
  readonly releases: KnowledgeReleases;
  readonly codes: CodeMaps;
  readonly meetings = new MeetingDesk(this, dataDir());
  private models: LocalModels | null = null; private kbKey = '';
  private chrome: ManagedChrome | null = null; private launching: Promise<void> | null = null;
  private recorded: RecordedEvent[] | null = null;
  private busy = ''; private seen = ''; customer = '';
  private assignment: Assignment | null = null;
  private chromeScope = '';
  private loginSession = '';
  private mountedFilm = '';
  get film() { return this.selected?.browseOnly ? this.mountedFilm : ''; }
  private scopeVersion = 0;

  constructor(o: { store: Store; log: Log; emit: Emit; files: RuntimeFiles; audio: AudioOut; version: string; /** where the downloadable demos are */ demos?: string }) {
    this.store = o.store; this.log = o.log; this.emit = o.emit; this.files = o.files;
    const log = o.log.write;
    this.tasks = new Tasks((t) => { if (t.state === 'error') log(`${t.title}：${t.error}`); o.emit('task', t); }, (s) => o.store.clean(s));
    this.voices = new Voices(o.store, o.files.speechWorker, log);
    this.packs = new PackStore(o.store, o.files.shippedPacks);
    this.demos = new Demos({
      folder: o.demos ?? '', version: o.version, recordings: paths.recordings(), parts: paths.downloads(), packs: this.packs,
      allowed: (id) => !this.restricted && this.packs.allows(id), busy: () => this.player.active || !!this.meetings.active,
      seen: () => this.settings.demos, note: (demos) => { this.store.update({ demos }); },
    });
    const fell = (e: { from: { label: string }; error: Error }) => log(`语音 ${e.from.label} 失败，用了备用语音：${e.error.message}`);
    this.speech = new SpeechService({ cacheDir: paths.voice(), recordings: this.demos.recordings, engines: () => this.voices.engines(this.settings.voice.script), onFallback: fell });
    this.answerSpeech = new SpeechService({ cacheDir: paths.voice(), engines: () => this.voices.engines(this.settings.voice.answer), onFallback: fell });
    this.bridge = createBrowserBridge({ log, minExtensionVersion: '0.3.0' });
    this.kb = openKnowledgeBase({ file: join(paths.kb(), 'knowledge.db'), log });
    const rt = this;
    this.codes = new CodeMaps({ file: join(paths.kb(), 'code.db'), ask: (site, current) => new WorkspaceClient(this.team).code(site, current), log });
    this.player = new DemoPlayer({
      browser: this.bridge, speech: this.speech, answerSpeech: this.answerSpeech, audio: o.audio, settings: () => this.settings.player,
      get answerer() { return rt.answererFor(rt.player.state.packId || undefined); },
      get llm() { return rt.llm('vision') ?? (rt.settings.use.answer?.provider.startsWith('relay-') ? null : rt.llm('answer')); },
      get documentsOnly() { return !!rt.packs.attached || !!rt.assignment?.browseOnly; },
      get guide() { return rt.llm('answer'); },
      readPage: (q, signal) => rt.currentPage(q, false, signal),
      get privateReplies() { return rt.protectedNotes; },
      image: packImage,
    });
    this.trainer = new Trainer({ browser: this.bridge, speech: this.speech, audio: o.audio, voice: () => this.trainingVoice });
    const given = __TEAM_URL__ || process.env.SMARTPRESALES_TEAM_URL || '';
    this.team = new Team({
      fixed: given && teamUrl(given), pinned: true, url: () => this.settings.team.url, setUrl: (url) => { o.store.update({ team: { url } }); },
      read: () => o.store.secret('team:session'), write: (v) => o.store.keepSecret('team:session', v),
      queueFile: join(dataDir(), 'team-queue.json'), report: (id) => this.sessions.report(id), busy: () => this.talking(),
      person: (id) => {
        o.store.person(id);
        if (this.team) { this.resetAssignment(); void this.putAway(); }
      },
      left: (id) => o.store.release(id),
      changed: () => {
        const v = this.team.view(), key = JSON.stringify([v.phase, v.user?.id, v.packs]);
        applyLocalServices(o.store, v, log);
        this.meetings.checkAccess();
        o.emit('team', v);
        if (key !== this.seen) {
          if (!this.team.open && this.assignment) this.resetAssignment();
          this.seen = key; o.emit('packs', null); o.emit('settings', this.settingsView()); this.applyModels();
        }
      },
      device: hostname(), client: o.version, log,
    });
    this.releases = new KnowledgeReleases(paths.kb(), this.team.url, this.kb);
    this.packs.allows = (id) => this.team.allows(id) && (!this.assignment || this.assignment.pack === id);
    this.packs.managedUrl = (id) => this.assignment?.pack === id ? new URL(this.assignment.entry).origin : undefined;
    // Saving can finish after a customer switch. Decide at the start which sessions may be uploaded.
    const localSessions = new Set<string>();
    this.sessions.attach(this.player, () => this.customer, id => {
      o.emit('sessions', null);
      if (!localSessions.has(id)) this.team.record(id);
    }, id => {
      if (this.packs.attached) localSessions.add(id);
      else this.team.begin(id);
    });
    this.player.onState((s) => o.emit('player', s));
    this.player.onEvent((e) => { this.heard = performance.now(); if (e.type === 'notice' || (e.type === 'action' && !e.ok) || e.type === 'heal') log(`演示 ${JSON.stringify(e)}`); });
    this.trainer.onState((s) => o.emit('training', s));
    this.bridge.on('status', () => o.emit('browser', this.browserView()));
    this.bridge.on('recorded', (e) => { if (!this.recorded) return; this.recorded.push(e); o.emit('recorded', { count: this.recorded.length, last: `${({ click: '点击', type: '输入', select: '选择', press: '按键', navigate: '打开' } as const)[e.kind]} ${e.desc ?? e.title}` }); });
    this.bridge.on('dialog', (e) => { if (e.type !== 'beforeunload') o.emit('toast', { level: 'info', text: `页面弹出提示：${e.message.slice(0, 80)}（${e.accepted ? '已确认' : '已取消'}）` }); });
    this.packs.onChange = () => o.emit('packs', null);
    this.packs.teamAnswers = (id) => this.releases.extra(id)?.qa;
    o.store.onChange(() => { o.emit('settings', this.settingsView()); o.emit('browser', this.browserView()); this.applyModels(); });
  }
  get settings(): Settings { return this.store.settings; }
  get restricted() { return !this.team.open || this.team.customer; }
  settingsView() { return this.restricted ? { settings: defaults(), secrets: {} as Record<string, string[]> } : { settings: this.settings, secrets: this.store.secretHints() }; }
  get selected() { return this.assignment && !this.restricted ? { ...selectionOf(this.assignment), film: !!this.mountedFilm } : null; }
  resetAssignment() {
    this.meetings.invalidate();
    this.scopeVersion++; this.assignment = null; this.last = null; this.customer = ''; this.codes.drop();
    this.packs.attached = null; this.packs.browseOnly = false; this.mountedFilm = ''; this.loginSession = '';
    void this.closeBrowser().catch(() => {}); this.emit('packs', null);
  }
  async selectCustomer(customerId: string, open = false, login?: LoginChoice) {
    if (this.meetings.active && this.assignment?.customerId !== customerId) throw new Error('请先结束会议，再切换客户空间');
    if (this.player.active || this.busy || this.recorded || this.trainer.state.phase === 'working' || this.launching) throw new Error('请先结束演示或录制');
    const account = new WorkspaceClient(this.team), version = this.scopeVersion;
    const next = customerId ? await account.assignment(customerId) : null;
    if (next && login) next.login = { id: login.id, revision: login.revision };
    const mounted = next && !this.restricted ? await sitePack(dataDir(), next) : null;
    if (version !== this.scopeVersion || this.player.active || this.busy || this.recorded) throw new Error('当前状态已变化，请重试');
    await this.putAway();
    const changed = next?.customerId !== this.assignment?.customerId || next?.entry !== this.assignment?.entry ||
      next?.siteId !== this.assignment?.siteId || next?.login?.revision !== this.assignment?.login?.revision ||
      next?.login?.id !== this.assignment?.login?.id;
    if (this.meetings.active && (this.assignment?.customerId !== next?.customerId || this.assignment?.siteId !== next?.siteId || this.assignment?.browseOnly !== next?.browseOnly)) throw new Error('会议期间请保持当前站点');
    if (changed || (open && next?.login)) await this.closeBrowser();
    account.verify();
    if (version !== this.scopeVersion) throw new Error('请重新选择客户');
    if (changed || (open && next?.login)) this.loginSession = next?.login ? randomUUID() : '';
    this.scopeVersion++; this.assignment = next; this.last = null; this.customer = '';
    this.packs.browseOnly = !!next?.browseOnly;
    this.packs.attached = mounted?.loaded ?? null;
    this.mountedFilm = mounted?.film ?? '';
    if (mounted && next) {
      try { await this.indexPrivate(next, mounted.loaded.pack); }
      catch (e) { if (this.assignment === next) this.resetAssignment(); throw e; }
    }
    if (this.assignment !== next) throw new Error('客户已切换');
    if (next && !this.restricted) this.codes.bind(next.siteId, next.code); else this.codes.drop();
    this.emit('packs', null);
    if (open && next) {
      try {
        await this.openBrowser(); account.verify();
        if (this.assignment !== next) throw new Error('账号已切换');
        await this.enterSite(next);
        if (next.login) {
          const credentials = await account.credentials(next);
          if (this.assignment !== next) throw new Error('客户已切换');
          const result = await ensureLogin(this.bridge, this.packs.loginTemplate(next.pack), new URL(next.entry).origin, credentials);
          if (!result.ok) throw new Error(result.detail);
        }
        account.verify(); await this.focusBrowser();
      } catch (e) {
        if (this.assignment === next) this.resetAssignment();
        throw e;
      }
    }
    return this.selected;
  }
  private async refreshAssignment() {
    const current = this.assignment; if (!current) return;
    const checked = await new WorkspaceClient(this.team).assignment(current.customerId);
    if (current !== this.assignment || checked.browseOnly !== current.browseOnly || checked.owner !== current.owner || checked.siteId !== current.siteId || checked.entry !== current.entry || checked.pack !== current.pack) throw new Error('站点授权有变化，请重新选择客户');
    current.code = checked.code;
    if (!this.restricted) this.codes.bind(current.siteId, current.code);
  }
  private async enterSite(a: Assignment) {
    // Resolve the ticket before the engine visits same-origin application routes. Never pass the ticket to preflight, scripts or recordings.
    this.bridge.allowHosts([new URL(a.entry).host]);
    const r = await openPage(this.bridge, a.entry);
    if (!r.ok) throw new Error('无法打开授权站点，请联系负责人');
  }
  trainingVoice = true;

  private heard = 0;
  /** A demo is on. When it has been told to the end the customer may still be asking: for half an hour after the last word that counts too. */
  private talking() { return this.player.active || !!this.busy || (this.player.state.phase === 'finished' && performance.now() - this.heard < 30 * 60_000); }
  /** Once a demo is put away and its record is on the disk: what the team server wanted in the meantime. */
  async afterDemo() { await this.player.stop(); await this.sessions.flush(); this.team.settle(); }
  /** A demo told to the end does not keep anybody from signing out. */
  async putAway() { if (!this.player.active) await this.player.stop(); }

  async start() {
    await this.bridge.start();
    await this.packs.init(); await this.demos.init();
    this.syncTerms(); this.applyModels();
    void this.syncKnowledge().catch((e) => this.log.write('知识库同步：' + (e as Error).message));
    void this.team.start();
  }
  async stop() {
    this.meetings.invalidate(); this.team.stop(); this.trainer.stop(); await Promise.race([this.player.stop(), new Promise((r) => setTimeout(r, 3000))]);
    await this.sessions.flush(); await this.chrome?.close().catch(() => {}); await this.bridge.close().catch(() => {});
    this.voices.close(); this.models?.close(); this.codes.close(); this.kb.close();
  }

  // ───────────── models ─────────────
  private provider(ref: ModelRef) { const p = this.settings.providers.find((x) => x.id === ref.provider); if (p) assertBound(p); return p ? { p, preset: presetOf(p.preset), key: this.store.secret('provider:' + p.id) } : null; }
  /** `patient`: nobody is waiting in front of the screen, as when a scanned page is read, which often takes 10 seconds and sometimes 30. */
  llm(use: 'answer' | 'write' | 'vision', patient = use === 'write'): LlmClient | null {
    const ref = assignedModel(this.settings, use); if (!ref || !this.usable(ref)) return null;
    const spare = use === 'answer' ? this.standIns() : []; if (!spare.length) return this.model(ref, use, patient);
    // with somebody waiting it is quicker to ask another service than to ask the same one again
    return withBackups([ref, ...spare].map((r, i) => { const { p, key } = this.provider(r)!; return { llm: this.model(r, use, patient, i < spare.length), name: this.nameOf(r), key: JSON.stringify([p.id, r.model, p.baseUrl, key]) }; }), this.failures,
      (s) => { this.log.write(`${s.text}（${s.error.message}）`); this.emit('toast', { level: 'warning', text: s.text }); this.player.remark('warn', s.text); });
  }
  private failures: Failures = new Map();
  private usable(ref: ModelRef) { const x = this.provider(ref); return !!x && x.p.enabled && (!!x.key || !!x.preset.local || (x.preset.id === 'custom' && !x.p.id.startsWith('relay-'))); }
  private standIns() { return standIns(this.settings, (id) => this.usable({ provider: id, model: '' })); }
  private nameOf(r: ModelRef) { return `${this.settings.providers.find((p) => p.id === r.provider)?.name ?? r.provider} ${r.model}`; }
  /** One model of one service. `hurry`: another one stands by, so it is given up early. */
  private model(ref: ModelRef, use: 'answer' | 'write' | 'vision', patient: boolean, hurry = false): LlmClient {
    const x = this.provider(ref)!;
    const vision = x.p.models.find((m) => m.id === ref.model)?.vision ?? use === 'vision';
    // answers are read aloud, so no long thinking; writing may take its time
    return createLlm({ provider: x.p.id, baseUrl: x.p.baseUrl || x.preset.baseUrl, apiKey: x.key, model: ref.model, vision, fetchFn: x.p.id.startsWith('relay-') ? directFetch : undefined, timeoutMs: patient ? 120000 : hurry ? 10000 : 20000, ...(hurry ? { retries: 0 } : {}), ...(use === 'write' ? {} : { extraBody: fastOf(x.preset.id, ref.model) }) });
  }
  needLlm(use: 'answer' | 'write' | 'vision'): LlmClient { const l = this.llm(use); if (!l) throw new Error('还没有配置大模型。请到“设置 › 模型服务”填写 API Key，再到“用途分配”里选好模型'); return l; }

  /** Embedding, reranking and scanned-page reading, whenever the settings that decide them have changed. */
  applyModels() {
    // A customer's retrieval uses the local index only. Never call an employee's embedding, OCR or reranking provider.
    const u = this.restricted ? defaults().use : this.settings.use, api = (r: ModelRef) => { const x = this.provider(r); return x ? { provider: x.p.id, baseUrl: x.p.baseUrl || x.preset.baseUrl, apiKey: x.key, model: r.model } : null; };
    const dir = (id: string) => { const d = join(paths.models(), modelOf(id)!.dir); return isModelDir(d) ? d : undefined; };
    const embedDir = u.embed === 'local' ? dir('bge-small-zh-v1.5') : undefined, rerankDir = u.rerank === 'local' ? dir('bge-reranker-base') : undefined, v = this.restricted ? null : this.llm('vision', true);
    const key = JSON.stringify([u.embed, u.rerank, embedDir, rerankDir, u.embed !== 'local' && api(u.embed), typeof u.rerank === 'object' && api(u.rerank), v && api(u.vision!)]);
    if (key === this.kbKey) return;
    this.kbKey = key; this.models?.close(); this.models = null;
    try { if (embedDir || rerankDir) this.models = createLocalModels({ workerPath: this.files.embedWorker, embedDir, rerankDir, idleMs: 1_800_000, log: this.log.write }); }
    catch (e) { this.log.write('本地检索模型：' + (e as Error).message); }
    const ea = u.embed !== 'local' ? api(u.embed) : null, ra = typeof u.rerank === 'object' ? api(u.rerank) : null;
    const embedder = ea ? createApiEmbedder(ea) : (this.models?.embedder ?? null), reranker = ra ? createApiReranker(ra) : u.rerank === 'off' ? null : (this.models?.reranker ?? null);
    this.kb.setEmbedder(embedder); this.kb.setReranker(reranker); this.codes.models(embedder, reranker);
    this.kb.setOcr(v ? createLlmOcr(v) : null);
    this.catchUp();
  }

  // ───────────── knowledge ─────────────
  private async indexPrivate(a: Assignment, p: Pack) {
    const origin = 'site:' + a.siteId;
    const docs = await this.kb.add(p.knowledge.map(path => ({ kind: 'file', path, origin })));
    if (docs.some(d => d.status === 'error')) throw new Error('专属资料读取失败，请核对本机产品包');
    const kept = new Set(docs.map(d => d.id));
    const removed = this.kb.docs().filter(d => d.origin === origin && !kept.has(d.id));
    if (removed.length) await this.kb.remove(removed.map(d => d.id));
  }
  private origin(id: string) {
    if (this.packs.attached && this.assignment?.pack === id) return 'site:' + this.assignment.siteId;
    return this.releases.origin(id);
  }
  // A restricted portal uses the product manual only. A private pack on another machine may use the common MOM manual.
  private manual(id: string) {
    return id.startsWith('smartmom-') && id !== 'smartmom-food' ? 'smartmom' : id;
  }
  portalOrigin(id: string) { return this.releases.origin(this.manual(id)); }
  /** Documents of the product in general, for a site that has a pack of its own: that pack says nothing about servers, scanners or backups. */
  private common(id: string) { const m = this.manual(id); return m !== id && this.packs.has(m) ? this.releases.origin(m) : undefined; }
  /** The pack whose approved answers count for a site. Its own one if it is on this computer, else the common one. */
  productOf(id?: string): Pack | undefined {
    if (!id) return;
    for (const x of [id, this.manual(id)]) try { return this.packs.get(x); } catch { /* not on this computer, or not for this account */ }
  }
  origins(packId?: string) {
    if (this.assignment) return [this.origin(this.assignment.pack), this.common(this.assignment.pack)].filter((x) => x !== undefined);
    if (packId) {
      if (!this.packs.allows(packId)) throw new Error('当前账号没有开通此产品');
      return [this.origin(packId), 'user:' + packId, 'user'];
    }
    return [...this.packs.all().flatMap(p => [this.origin(p.manifest.id), 'user:' + p.manifest.id]), 'user'];
  }
  docs() {
    const visible = this.origins(), labels = new Map(this.packs.all().map(p => [this.origin(p.manifest.id), 'pack:' + p.manifest.id]));
    return this.kb.docs().filter(d => visible.includes(d.origin)).map(d => ({ ...d, origin: labels.get(d.origin) ?? d.origin }));
  }
  async knowledgeStatus(check: boolean) {
    const view = this.team.view();
    if (!view.user || !this.team.open) return [];
    const client = new WorkspaceClient(this.team);
    const allowed = view.packs?.map(id => this.manual(id));
    const active = this.assignment && (this.restricted ? this.manual(this.assignment.pack) : this.assignment.pack);
    const products = this.packs.installed().filter(p => ['smartmom', 'smartmom-food', 'smartldar'].includes(p.manifest.id)
      && (!allowed || allowed.includes(p.manifest.id))
      && (!active || active === p.manifest.id || this.manual(active) === p.manifest.id));
    if (check) {
      for (const p of products) {
        await this.releases.check(client, p.manifest.id);
        client.verify();
      }
      this.syncTerms(); this.packs.onChange();
      this.catchUp();
    }
    const result = products.map(p => this.releases.status(p.manifest.id, p.manifest.version, p.knowledge.length));
    const assignment = this.assignment, attached = this.packs.attached;
    if (!this.restricted && attached && assignment) {
      const fresh = check ? await sitePack(dataDir(), assignment) : null;
      if (check && !fresh) throw new Error('请检查本机专属产品包');
      const local = fresh?.loaded.pack ?? attached.pack;
      const hash = createHash('sha256');
      for (const file of local.knowledge) hash.update(await readFile(file));
      client.verify();
      if (this.assignment !== assignment) throw new Error('客户已切换');
      if (check) {
        await this.indexPrivate(assignment, local);
        if (this.assignment !== assignment) throw new Error('客户已切换');
        attached.pack.knowledge = local.knowledge;
        this.catchUp();
      }
      result.push({ pack: local.manifest.id, version: local.manifest.version, hash: hash.digest('hex'), publishedAt: 0,
        checkedAt: Date.now(), documents: local.knowledge.length });
    }
    client.verify();
    return result;
  }
  /** The knowledge base as seen by one product: its own documents and the shared ones. */
  kbFor(packId?: string): KnowledgeBase {
    return scopedKb(this.kb, this.origins(packId), this.assignment ? this.common(this.assignment.pack) : undefined);
  }
  /** Only use team inference for explicitly requested answers, not authoring or automatic browser actions. */
  answerModel(): LlmClient | null {
    if (this.restricted) return null;
    const direct = this.llm('answer'), view = this.team.view();
    if (direct || this.settings.use.answer || !view.user || !view.online || view.phase !== 'in') return direct;
    return new WorkspaceClient(this.team).staffModel();
  }
  answererFor(packId?: string, llm: LlmClient | null = this.answerModel()): Answerer { return createAnswerer({ kb: this.kbFor(packId), llm }); }
  /** Decides during a meeting whether a customer's words need an answer. Only the model chosen for this, or the team's: never the one that
   *  answers, which may cost money for every sentence. */
  judge(): { by: 'direct' | 'team'; name: string; judge: Judge } | null {
    if (this.restricted) return null;
    const ref = this.settings.use.judge;
    if (ref) {
      if (!this.usable(ref)) return null;
      const x = this.provider(ref)!;
      return { by: 'direct', name: this.nameOf(ref), judge: judgeWith(createLlm({ provider: x.p.id, baseUrl: x.p.baseUrl || x.preset.baseUrl, apiKey: x.key, model: ref.model, retries: 0, timeoutMs: 4000, extraBody: fastOf(x.preset.id, ref.model) ?? { enable_thinking: false }, fetchFn: x.p.id.startsWith('relay-') ? directFetch : undefined })) };
    }
    const view = this.team.view();
    if (!this.teamJudge || this.teamJudge.user !== view.user?.id || !view.online || view.phase !== 'in') return null;
    return { by: 'team', name: `团队服务（${this.teamJudge.host}）`, judge: new WorkspaceClient(this.team).judge() };
  }
  /** the account whose team has such a model, and whose it is */
  private teamJudge: { user: string; host: string } | null = null;
  async findJudge(): Promise<void> {
    const id = this.team.view().user?.id ?? '';
    if (this.settings.use.judge || !id) return;
    const w = await Promise.race([new WorkspaceClient(this.team).manifest().catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 4000))]);
    if (w) this.teamJudge = w.judge && id ? { user: id, host: w.judge } : null;
  }
  /** The product a meeting is about when no customer is selected: somebody working alone picks it with the meeting. */
  soloPack = '';
  get meetingPack(): string | undefined { return this.selected?.pack ?? (this.soloPack && this.packs.allows(this.soloPack) ? this.soloPack : undefined); }
  get protectedNotes() {
    const v = this.team.view();
    return mayMeet(v) && this.settings.hideWhileSharing;
  }
  async currentPage(question: string, force = false, signal?: AbortSignal, expectedPack?: string) {
    if (!force && !refersToPage(question)) return;
    const a = this.assignment, version = this.scopeVersion;
    const packId = a?.pack || this.player.state.packId || this.soloPack;
    if (!this.team.open || !packId || expectedPack && packId !== expectedPack || (!a && this.team.view().user)) return;
    const origin = a?.entry || this.packs.baseUrl(packId);
    // Dedicated sites only contribute pre-approved labels, never real device, customer or recipe values.
    const privateSite = !!a?.browseOnly || !!this.packs.attached;
    const pack = this.team.customer ? this.packs.installed().find(p => p.manifest.id === this.manual(packId)) : this.packs.get(packId);
    const approved = privateSite ? (pack?.pages ?? []).flatMap(p => [p.title, ...(p.where?.split(/[›>→/]/).map(s => s.trim()) ?? [])]) : undefined;
    const page = await readCurrentPage(this.bridge, origin, question, approved, signal);
    if (version !== this.scopeVersion || a !== this.assignment || !this.team.open) return;
    return page;
  }
  private syncTerms() {
    const all = this.packs.installed().map((p) => p.manifest), extra = all.flatMap((m) => this.releases.extra(m.id) ?? []);
    const terms = [...new Set([...all.flatMap((m) => [m.name, ...m.terms]), ...extra.flatMap((x) => x.terms)])], synonyms = [...new Map([...all, ...extra].flatMap((m) => m.synonyms).map((g) => [g.join('\n'), g])).values()];
    this.kb.setTerms(terms, synonyms); this.codes.setTerms(terms, synonyms);
  }
  /** Passages without a vector: the model was changed, or was missing or restarted while they were read. */
  private catchUp() { const s = this.kb.stats(); if (s.stale && s.embedder && !this.tasks.busy('kb')) void this.rebuildVectors().catch(() => {}); }
  private async index(title: string, sources: SourceInput[]) {
    const r = await this.tasks.run('kb', title, async (t) => {
      let finished = 0; const total = sources.length;
      const p = (e: IndexProgress) => { if (e.stage === 'done' || e.stage === 'error') finished++; t.progress(Math.min(finished + (e.total ? (e.done / e.total) * 0.9 : 0), total), total, e.title); };
      return this.kb.add(sources, p, t.signal);
    });
    this.catchUp();
    return r;
  }
  /** Brings the packs' documents up to date: new and changed files are read, deleted ones leave the index. */
  async syncKnowledge() {
    const add: SourceInput[] = [], gone: string[] = [], docs = this.kb.docs(), known = new Set(this.packs.installed().map((p) => `pack:${p.manifest.id}`));
    for (const p of this.packs.installed()) {
      const origin = `pack:${p.manifest.id}`, have = new Map(docs.filter((d) => d.origin === origin).map((d) => [resolve(d.uri), d.id])), want = new Set(p.knowledge.map((f) => resolve(f)));
      for (const f of p.knowledge) add.push({ kind: 'file', path: f, origin });
      for (const [uri, id] of have) if (!want.has(uri)) gone.push(id);
    }
    for (const d of docs) if (d.origin.startsWith('pack:') && !known.has(d.origin)) gone.push(d.id);
    if (gone.length) await this.kb.remove(gone);
    this.syncTerms();
    if (add.length) await this.index('整理产品资料', add);
  }
  async addSources(sources: SourceInput[], title = '添加资料') { return this.index(title, sources); }
  rebuildVectors() { return this.tasks.run('kb', '重建检索索引', (t) => this.kb.rebuildVectors((e) => t.progress(e.done, e.total, e.title), t.signal)); }

  // ───────────── browser ─────────────
  browserView(): BrowserView {
    const status = { ...this.bridge.status() };
    if (this.assignment || this.restricted) delete status.tab;
    return { ...status, launching: !!this.launching, wanted: this.assignment ? 'managed' : this.settings.browser.mode };
  }
  /** Makes sure a Chrome of the chosen kind is connected; starts the demo window when needed. */
  async openBrowser(): Promise<void> {
    const a = this.assignment, want = a ? { ...this.settings.browser, mode: 'managed' as const } : this.settings.browser, s = this.bridge.status();
    if (a?.login && !this.chrome && !this.launching) this.loginSession = randomUUID();
    const scope = a ? createHash('sha256').update(JSON.stringify([this.team.url, a.owner, a.customerId, a.siteId, a.entry, this.loginSession])).digest('hex') : '';
    if (this.chrome && this.chromeScope !== scope) await this.closeBrowser();
    if (want.mode === 'extension') {
      if (this.chrome) { await this.chrome.close(); this.chrome = null; this.bridge.managedEnded(); }
      if (s.connected && s.mode === 'extension') return;
      await this.bridge.waitConnected({ mode: 'extension', timeout: 4000 }).catch(() => { throw new Error('没有连上你的 Chrome。请先打开 Chrome；第一次使用要在“设置 › 浏览器”里装好扩展'); });
      return;
    }
    if (this.chrome?.running && s.connected && s.mode === 'managed') return;
    this.launching ??= (async () => {
      this.emit('browser', { ...this.browserView(), launching: true, wanted: want.mode });
      if (!this.chrome?.running) {
        this.chromeScope = scope;
        const userDataDir = scope ? join(dataDir(), 'site-profiles', scope) : paths.chrome();
        const start = () => launchManagedChrome({ userDataDir, extensionDir: this.files.extensionDir, bridge: this.bridge.managed, windowSize: { width: want.width, height: want.height }, chromePath: want.chromePath || undefined });
        // The first start after a while, on a busy computer, can be too slow for Chrome to answer in time. The second one has everything at hand.
        const c = this.chrome = await start().catch((e: Error) => { if (!(e instanceof LaunchError) || e.code !== 'start') throw e; this.log.write(`${e.message}，再试一次`); return start(); });
        const temporary = !!this.loginSession && !!scope;
        c.onExit((e) => {
          if (temporary) void rm(userDataDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 400 }).catch(() => this.log.write('临时演示窗口缓存仍被占用'));
          if (this.chrome === c) this.chrome = null;
          this.bridge.managedEnded(); this.log.write(`演示窗口已关闭（${e.reason}）`);
          if (this.player.active && e.reason !== 'stopped') { this.player.pause('演示窗口关闭'); this.player.remark('warn', '演示窗口关掉了，点“继续”重新打开'); this.emit('toast', { level: 'warning', text: '演示窗口关闭了，演示已暂停。点“继续”会重新打开' }); }
          this.emit('browser', this.browserView());
        });
      }
      await this.bridge.waitConnected({ mode: 'managed', timeout: 20000 });
    })().finally(() => { this.launching = null; this.emit('browser', this.browserView()); });
    await this.launching;
  }
  async closeBrowser() { await this.launching?.catch(() => {}); const c = this.chrome; await c?.close(); if (this.chrome === c) this.chrome = null; }
  async focusBrowser() { await this.chrome?.focus(); }

  credentials(p: Pack) { return this.assignment ? undefined : { user: this.settings.packs[p.manifest.id]?.user || p.manifest.login?.defaultUser || '', password: this.store.secret(`pack:${p.manifest.id}:password`) }; }
  /** Browser open, allowed addresses set, signed in. */
  async ready(packId: string): Promise<Pack> {
    await this.refreshAssignment();
    const p = this.packs.get(packId), baseUrl = this.packs.baseUrl(packId);
    await this.openBrowser();
    if (this.assignment) await this.enterSite(this.assignment);
    this.bridge.allowHosts(allowedHosts(p, baseUrl));
    const credentials = this.assignment ? await new WorkspaceClient(this.team).credentials(this.assignment) : this.credentials(p);
    const r = await ensureLogin(this.bridge, p.manifest, baseUrl, credentials);
    if (!r.ok) throw new Error(`${p.manifest.name}：${r.detail}`);
    return p;
  }
  /** One user of the demo page at a time. */
  async exclusive<T>(what: string, f: () => Promise<T>): Promise<T> {
    if (this.player.active) throw new Error('正在演示，请先结束演示');
    if (this.busy) throw new Error(`正在${this.busy}，请等它完成`);
    this.busy = what;
    // a finished demo that still takes questions is put away
    try { await this.player.stop(); return await f(); } finally { this.busy = ''; }
  }

  // ───────────── demo ─────────────
  async startDemo(o: StartDemo) {
    this.warm(o.packId);
    await this.exclusive('准备演示', async () => {
      this.last = o; this.player.announce(this.packs.get(o.packId), o.scriptId);
      try {
        const pack = await this.ready(o.packId);
        if (this.player.state.phase !== 'preparing') throw new Error('已取消');      // stopped on the bar in the meantime
        this.customer = this.assignment?.name ?? o.customer ?? '';
        await this.player.start(pack, o.scriptId, { mode: o.mode, from: o.from, sections: o.sections, baseUrl: this.packs.baseUrl(o.packId), opened: true });
      } catch (e) { this.player.withdraw(); throw e; }
      await this.focusBrowser();
    });
  }
  private last: StartDemo | null = null;
  async replay() { if (!this.last) throw new Error('还没有演示过'); await this.startDemo({ ...this.last, from: undefined }); }
  async ask(q: string, via: string) {
    if (this.busy) throw new Error(`正在${this.busy}，请等它完成`);
    if (this.meetings.active && (via === 'console' || via === 'voice')) {
      const s = this.meetings.require().state;
      // Meeting prompts stay off the public demo channel and are never sent to a phone.
      if (s.context || this.player.state.phase === 'idle') {
        const turn = this.player.beginPrompt('meeting');
        let keep = false;
        try {
          const result = await this.meetings.answer(s.id, { question:q, context:s.context, page:s.page }, turn?.signal);
          keep = true;
          turn?.signal.addEventListener('abort', () => this.meetings.dismiss(result), { once:true });
        } catch (e) { if (!turn?.signal.aborted) throw e; }
        finally { if (turn) this.player.finishPrompt(turn.id, keep); }
        return;
      }
    }
    if (this.player.state.phase === 'preparing') throw new Error('还在准备，开始讲了再问');
    await this.player.ask(q, { via });
  }
  /** The first question should not wait for models to load, nor "let me see" for the voice service. */
  warm(packId: string, voice = true) {
    // the first search loads the dictionary and compares with every prepared question; it might as well be one nobody waits for
    void (async () => { await this.models?.warmup(); await this.answererFor(packId).ground?.('这个系统怎么用', { quick: true, qa: this.packs.get(packId).qa }); await this.codes.look('这个系统怎么用'); })().catch((e: Error) => this.log.write('检索预热：' + e.message));
    if (!voice) return;
    void this.answerSpeech.warm().catch(() => {});
    for (const text of FILLERS) void this.answerSpeech.clip({ text }).catch(() => {});
  }
  async resume() {
    // A window that was closed has forgotten who was signed in. Without the team server the demo goes on as far as the site lets it.
    if (this.player.active && !this.bridge.status().connected) await this.ready(this.player.state.packId).catch(async (e: Error) => { this.log.write(`重新登录演示系统没有成功：${e.message}`); await this.openBrowser(); });
    await this.player.resume();
  }
  async checkAll(packId: string, scriptId?: string): Promise<CheckItem[]> {
    if (this.assignment) { await this.refreshAssignment(); await this.openBrowser(); await this.enterSite(this.assignment); }
    const pack = this.packs.get(packId), use = this.settings.use.answer, llm = use && this.usable(use) ? this.model(use, 'answer', false) : null, spare = this.standIns()[0];   // the one chosen, not whoever stands in for it
    if (this.settings.browser.mode === 'managed') await this.openBrowser().catch(() => {});    // reported by the check itself
    const credentials = this.assignment ? await new WorkspaceClient(this.team).credentials(this.assignment) : this.credentials(pack);
    return this.exclusive('自检', () => preflight({
      browser: this.bridge, speech: this.speech, pack, baseUrl: this.packs.baseUrl(packId), credentials,
      checkModel: llm ? async () => {
        const r = await llm.chat([{ role: 'user', content: '只回复两个字：你好' }], { maxTokens: 200, signal: AbortSignal.timeout(25000) }).catch((e: Error) => { throw spare ? new Error(`${e.message}。客户提问时会自动换成“${this.nameOf(spare)}”`) : e; });
        return { name: this.nameOf(use!), ms: r.firstTokenMs };
      } : null,
      knowledge: () => { const o = this.origins(packId)!, s = this.kb.stats(); return { chunks: this.kb.docs().filter((d) => o.includes(d.origin)).reduce((n, d) => n + d.chunks, 0), stale: s.embedder ? s.stale : 0 }; },
      hasAnswerVoice: async () => { const c = await this.answerSpeech.clip({ text: '您好，我来回答您的问题。', strict: true }); return `${this.answerSpeech.engine!.label}${c.cached ? '' : '，试读成功'}`; },
      onItem: (i) => this.emit('check', i),
    }, scriptId));
  }
  /** Goes through the script quickly; with `keepImages`, pictures of the steps that work become the fallback for days when they do not. */
  async dry(packId: string, scriptId: string, keepImages: boolean): Promise<DryStep[]> {
    return this.exclusive('试跑', () => this.tasks.run('dry', '试跑脚本', async (t) => {
      const pack = await this.ready(packId), images = new Map<string, string>(), dir = join(pack.dir, 'assets', 'auto', scriptId);
      const out = await dryRun(this.bridge, pack, scriptId, {
        baseUrl: this.packs.baseUrl(packId), signal: t.signal,
        onStep: async (s, i, n) => {
          t.progress(i + 1, n, s.title); this.emit('dry', { packId, scriptId, index: i, total: n, step: s });
          if (!keepImages || !s.ok) return;
          await this.bridge.clearOverlay().catch(() => {});
          const img = await this.bridge.screenshot({ quality: 72 }).catch(() => null);
          if (img?.length) { await mkdir(dir, { recursive: true }); await writeFile(join(dir, s.id + '.jpg'), img); images.set(s.id, `auto/${scriptId}/${s.id}.jpg`); }
        },
      });
      if (images.size) {
        const script = structuredClone(pack.scripts.find((x) => x.id === scriptId)!); let changed = false;
        for (const { step } of allSteps(script)) { const f = images.get(step.id); if (f && !step.fallbackImage) { step.fallbackImage = f; changed = true; } }
        if (changed) { await saveScript(pack.dir, script); await this.packs.reload(); }
      }
      return out;
    }));
  }
  /** Texts of a script that can be spoken in advance. Steps with values looked up during the demo cannot. */
  private spoken(packId: string, scriptId: string) { const p = this.packs.get(packId), s = p.scripts.find((x) => x.id === scriptId); if (!s) throw new Error('脚本不存在');
    return { p, texts: spokenTexts(p, s) }; }
  async estimateVoice(packId: string, scriptId: string) { const { p, texts } = this.spoken(packId, scriptId), e = await this.speech.estimate(texts, p.manifest.pronunciations); return { ...e, engine: this.speech.engine?.label ?? '', slow: !!this.speech.engine?.slow, free: this.settings.voice.script.kind !== 'api' || !!this.speech.engine?.slow }; }
  prepareVoice(packId: string, scriptId: string) {
    return this.tasks.run('voice', '生成讲解语音', async (t) => {
      const { p, texts } = this.spoken(packId, scriptId); let done = 0, next = 0; const errors: string[] = [];
      const work = async () => { while (next < texts.length && !t.signal.aborted && errors.length < 3) { const text = texts[next++]!; try { await this.speech.clip({ text, pronunciations: p.manifest.pronunciations, strict: true, signal: t.signal }); } catch (e) { errors.push((e as Error).message); } t.progress(++done, texts.length, text.slice(0, 24)); } };
      await Promise.all(Array.from({ length: Math.min(4, this.speech.engine?.limits.concurrency ?? 3) }, work));
      if (t.signal.aborted) return; if (errors.length) throw new Error(errors[0]);
    });
  }
  async preview(choice: VoiceChoice, text: string, packId?: string, asInDemo = false) {
    const engine = this.voices.engine(choice), s = new SpeechService({ cacheDir: paths.voice(), engines: () => [engine] }), dict = packId ? this.packs.get(packId).manifest.pronunciations : undefined;
    const c = (asInDemo ? await this.speech.recorded(text, dict) : null) ?? await s.clip({ text, strict: true, pronunciations: dict });
    return { audio: c.audio, mime: c.mime, ms: c.ms, cues: c.cues };
  }

  // ───────────── questions by voice ─────────────
  async recognize(wav: Uint8Array): Promise<string> {
    const asr = await this.voices.asr(); if (!asr) throw new Error('语音识别还没有准备好。请到“设置 › 语音”下载识别模型，或选择在线识别');
    const id = this.player.state.packId; return (await asr.transcribe(wav, { terms: id ? this.packs.get(id).manifest.terms : [] })).trim();
  }
  listen(on: boolean) {
    if (on && this.player.state.interruption?.source === 'voice') return;
    const turn = on ? this.player.beginPrompt('voice') : undefined;
    if (turn) turn.signal.addEventListener('abort', () => this.emit('listen', { on:false, id:turn.id, cancel:true }), { once:true });
    this.emit('listen', { on, id: turn?.id });
  }
  async askAudio(wav: Uint8Array, id?: number) {
    if (id !== undefined && this.player.state.interruption?.id !== id) return;
    const q = await this.recognize(wav);
    if (id !== undefined && this.player.state.interruption?.id !== id) return;
    if (q.replace(/[^\p{L}\p{N}]/gu, '').length < 2) { this.emit('toast', { level: 'warning', text: '没有听清，请再问一次' }); return null; }
    return this.ask(q, 'voice');
  }

  // ───────────── recording ─────────────
  async startRecording(packId: string, url: string) {
    if (this.assignment?.browseOnly) throw new Error('该专属站点使用只读讲解，请在本地演练环境录制');
    await this.exclusive('准备录制', async () => {
      await this.ready(packId);
      const base = this.packs.baseUrl(packId), target = new URL(url || '/', base);
      if (this.assignment && (target.origin !== new URL(base).origin || /\/k\//i.test(target.pathname))) throw new Error('请填写站点内的业务页面路径');
      const r = await openPage(this.bridge, target.href);
      if (!r.ok) throw new Error(r.message ?? '打不开页面');
      this.recorded = []; await this.bridge.startRecording(); await this.focusBrowser();
    });
  }
  async stopRecording(): Promise<RecordedEvent[]> { const e = this.recorded ?? []; this.recorded = null; await this.bridge.stopRecording().catch(() => {}); return e.filter((x) => !/\/k\//i.test(x.url)); }
}

/** A picture from the pack's assets folder as a data URL; nothing outside that folder. */
async function packImage(dir: string, name: string): Promise<string> {
  const root = resolve(dir, 'assets'), f = resolve(root, name);
  if (!f.startsWith(root + sep) || !existsSync(f)) return '';
  const mime = ({ '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' } as Record<string, string>)[extname(f).toLowerCase()] ?? 'image/jpeg';
  return `data:${mime};base64,${(await readFile(f)).toString('base64')}`;
}
export { packImage };
