import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { replaceFileSync } from '@smartpresales/core/files';
import { mayMeet, type TeamView } from '../shared/events.ts';
import type { MeetingBrief, MeetingRecord } from '../shared/meeting.ts';

export function staffScope(v: TeamView, customerId = '', siteId = '') {
  if (!mayMeet(v)) throw new Error('会议助理仅对已验证的管理员和员工开放');
  return createHash('sha256').update(JSON.stringify([v.url, v.user?.id ?? '', customerId, siteId])).digest('hex');
}
const idPattern = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
export class MeetingStore {
  private dir: string;
  readonly scope: string;
  constructor(root: string, scope: string) {
    this.scope = scope;
    if (!/^[\da-f]{64}$/.test(scope)) throw new Error('未确认会议归属');
    this.dir = join(root, scope);
  }
  private file(id: string, ext: string) {
    if (!idPattern.test(id)) throw new Error('会议编号无效');
    return join(this.dir, id + '.' + ext);
  }
  persist(record: MeetingRecord) {
    mkdirSync(this.dir, { recursive: true });
    const file = this.file(record.id, 'json'), staging = file + '.next';
    writeFileSync(staging, JSON.stringify(record), { mode: 0o600 });
    replaceFileSync(staging, file);
  }
  open(id: string): MeetingRecord {
    const file = this.file(id, 'json');
    if (!existsSync(file)) throw new Error('当前客户空间没有这场会议');
    const record: MeetingRecord = JSON.parse(readFileSync(file,'utf8'));
    if (record.id !== id || !Array.isArray(record.turns) || !Array.isArray(record.advice)) throw new Error('会议记录不完整');
    const media = this.file(id, 'webm');
    record.mediaBytes = existsSync(media) ? statSync(media).size : 0;
    return record;
  }
  create(title: string, mode: MeetingRecord['mode']): MeetingRecord {
    const started = Date.now();
    const record: MeetingRecord = { id: randomUUID(), title: title.trim().slice(0,90) || '会议 ' + new Date(started).toLocaleString('zh-CN'), started, ended: 0, duration: 0, mode, mediaBytes: 0, turns: [], advice: [] };
    this.persist(record); return record;
  }
  list(): MeetingBrief[] {
    const result: MeetingBrief[] = [];
    if (!existsSync(this.dir)) return result;
    for (const name of readdirSync(this.dir)) {
      if (!name.endsWith('.json') || !idPattern.test(name.slice(0,-5))) continue;
      try {
        const { advice: _advice, turns, ...r } = this.open(name.slice(0,-5));
        result.push({ ...r, lines: turns.length });
      } catch { /* A damaged journal does not hide intact ones. */ }
    }
    return result.sort((a,b) => b.started - a.started);
  }
  media(id: string) {
    if (!this.open(id).mediaBytes) throw new Error('这场会议没有录制文件');
    return this.file(id, 'webm');
  }
  append(id: string, chunk: Uint8Array, first: boolean) {
    if (!(chunk instanceof Uint8Array) || chunk.byteLength < 1 || chunk.byteLength > 12_000_000) throw new Error('录制分片大小异常');
    if (first && (chunk[0] !== 0x1a || chunk[1] !== 0x45 || chunk[2] !== 0xdf || chunk[3] !== 0xa3)) throw new Error('录制文件头无效');
    return appendFile(this.file(id, 'webm'), chunk, { flag: first ? 'wx' : 'a', mode: 0o600 });
  }
  remove(id: string) {
    this.open(id);
    for (const ext of ['webm','json.next','json']) {
      const file = this.file(id, ext);
      if (existsSync(file)) unlinkSync(file);
    }
  }
}
