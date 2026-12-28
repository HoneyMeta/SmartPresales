import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { replaceFile } from '@smartpresales/core/files';
import { KnowledgeExtraSchema, type KnowledgeExtra } from '@smartpresales/core/pack/schema';
import type { KnowledgeBase } from '@smartpresales/core/rag/index';
import type { KnowledgeRelease, KnowledgeStatus } from '../shared/workspace.ts';
import type { WorkspaceClient } from './workspace.ts';

const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const versionLabel = (s: KnowledgeStatus) => s.version + ' · ' + s.hash.slice(0, 8);
export const releaseOrigin = (pack: string, hash: string) => 'release:' + pack + ':' + hash;

export function verifyRelease(r: KnowledgeRelease, pack: string) {
  if (r.pack !== pack || !/^[a-z0-9-]{1,64}$/.test(pack) || !/^[0-9a-f]{64}$/.test(r.hash) ||
      !/^[\d.]{1,32}$/.test(r.version) || !Number.isSafeInteger(r.publishedAt) ||
      !Array.isArray(r.docs) || !r.docs.length || r.docs.length > 1000) throw new Error('知识库版本格式不正确');
  const names = new Set<string>();
  for (const d of r.docs) {
    if (typeof d.name !== 'string' || !/\.md$/i.test(d.name) || d.name.length > 180 ||
        d.name.split('/').some(p => !p || /^\.|[. ]$|[\\:*?"<>|\p{Cc}]|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu.test(p)) ||
        names.has(d.name.toLowerCase()) || typeof d.text !== 'string' || !d.text.trim()) throw new Error('知识库文档格式不正确');
    names.add(d.name.toLowerCase());
  }
  if (digest(JSON.stringify({ pack, version: r.version, docs: r.docs })) !== r.hash) throw new Error('知识库校验失败，继续使用原版本');
  return r.docs;
}

/** Prepared answers and terms. Damaged on the way: throws. Intact, but written for a newer program: null, the ones in use stay. */
export function verifyExtra(r: Pick<KnowledgeRelease, 'extra' | 'extraHash'>, pack: string): KnowledgeExtra | null {
  if (typeof r.extraHash !== 'string' || digest(JSON.stringify({ pack, extra: r.extra })) !== r.extraHash) throw new Error('标准问答校验失败，继续使用原版本');
  const x = KnowledgeExtraSchema.safeParse(r.extra);
  return x.success ? x.data : null;
}

// A new revision gets an independent search origin. Readers switch only when every document is indexed.
export class KnowledgeReleases {
  private active = new Map<string, KnowledgeStatus>();
  private pending = new Map<string, Promise<void>>();
  private failures = new Map<string, string>();
  private extras = new Map<string, { hash: string; value?: KnowledgeExtra }>();
  private root: string;
  private kb: KnowledgeBase;
  constructor(dir: string, team: string, kb: KnowledgeBase) {
    this.root = join(dir, 'releases', digest(team).slice(0, 16));
    this.kb = kb;
  }
  private current(pack: string) {
    if (!/^[a-z0-9-]{1,64}$/.test(pack)) return;
    if (this.active.has(pack)) return this.active.get(pack);
    const file = join(this.root, pack, 'active.json');
    if (!existsSync(file)) return;
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8')) as KnowledgeStatus;
      const docs = this.kb.docs().filter(d => d.origin === releaseOrigin(pack, saved.hash));
      if (saved.pack === pack && /^[a-f0-9]{64}$/.test(saved.hash) && docs.length && docs.length === saved.documents &&
          docs.every(d => d.status === 'ready' && existsSync(d.uri))) this.active.set(pack, saved);
    } catch { /* Load the built-in manual while waiting for a valid update. */ }
    return this.active.get(pack);
  }
  origin(pack: string) {
    const active = this.current(pack);
    return active ? releaseOrigin(pack, active.hash) : 'pack:' + pack;
  }
  /** Prepared answers and terms of the edition in use; none means the ones in the product pack. */
  extra(pack: string): KnowledgeExtra | undefined {
    const hash = this.current(pack)?.extraHash;
    if (!hash) return;
    const known = this.extras.get(pack);
    if (known?.hash === hash) return known.value;
    let value: KnowledgeExtra | undefined;
    try { value = verifyExtra({ extra: JSON.parse(readFileSync(this.extraFile(pack, hash), 'utf8')), extraHash: hash }, pack) ?? undefined; } catch { /* damaged on this disk: the ones in the product pack */ }
    this.extras.set(pack, { hash, value });
    return value;
  }
  private extraFile(pack: string, hash: string) { return join(this.root, pack, 'extra-' + hash + '.json'); }
  status(pack: string, builtin: string, documents: number): KnowledgeStatus {
    const info = this.current(pack) ?? { pack, version: builtin, documents, hash: '', publishedAt: 0, checkedAt: 0 };
    return { ...info, answers: this.extra(pack)?.qa.answers.length, error: this.failures.get(pack), checking: this.pending.has(pack) };
  }
  check(client: WorkspaceClient, pack: string) {
    const running = this.pending.get(pack);
    if (running) return running;
    const job = this.update(client, pack).then((left) => { if (left) this.failures.set(pack, left); else this.failures.delete(pack); }, (e: Error) => {
      this.failures.set(pack, e.message);
    }).finally(() => { this.pending.delete(pack); });
    this.pending.set(pack, job);
    return job;
  }
  /** Says what could not be taken over, if anything. */
  private async update(client: WorkspaceClient, pack: string): Promise<string | undefined> {
    const current = this.current(pack);
    // a copy that is damaged on this disk is fetched again
    const r = await client.knowledge(pack, current?.hash ?? '', current && this.extra(pack) ? current.extraHash! : '');
    client.verify();
    const extra = r.extra === undefined ? undefined : verifyExtra(r, pack), left = extra === null ? '新的标准问答要升级程序才能用，先用原来的' : undefined;
    const store = async () => { if (extra) { await mkdir(join(this.root, pack), { recursive: true }); await writeFile(this.extraFile(pack, r.extraHash!), JSON.stringify(r.extra), 'utf8'); this.extras.delete(pack); } };
    if (current && current.hash === r.hash && r.pack === pack) {
      current.checkedAt = Date.now();
      if (extra) { await store(); client.verify(); await this.activate({ ...current, extraHash: r.extraHash }); }
      return left;
    }
    const docs = verifyRelease(r, pack), dir = join(this.root, pack, r.hash);
    const origin = releaseOrigin(pack, r.hash);
    const sources = [];
    for (const d of docs) {
      const path = join(dir, d.name);
      await mkdir(join(path, '..'), { recursive: true });
      await writeFile(path, d.text, 'utf8');
      sources.push({ kind: 'file' as const, path, origin });
    }
    client.verify();
    const indexed = await this.kb.add(sources);
    if (indexed.length !== docs.length || indexed.some(d => d.status !== 'ready' || !d.chunks))
      throw new Error('部分资料未能建立索引，继续使用原版本');
    await store();
    client.verify();
    const state: KnowledgeStatus = { pack, version: r.version, hash: r.hash, publishedAt: r.publishedAt, checkedAt: Date.now(),
      documents: indexed.length, previous: current ? versionLabel(current) : undefined, extraHash: extra ? r.extraHash : left ? current?.extraHash : undefined };
    await this.activate(state);
    if (current) await this.kb.removeOrigin(releaseOrigin(pack, current.hash));
    return left;
  }
  private async activate(state: KnowledgeStatus) {
    const pointer = join(this.root, state.pack, 'active.json');
    await writeFile(pointer + '.tmp', JSON.stringify(state), 'utf8');
    await replaceFile(pointer + '.tmp', pointer);
    this.active.set(state.pack, state);
  }
}
