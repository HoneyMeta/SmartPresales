// Requests about customers. No window ever names an address: only what is to be done, and with which number.
import { CATEGORY, type Asked, type Category, type CrmCustomer, type CrmDetail, type CrmProfile, type CrmQuestion, type NewQuestion, type Review, type Visit } from '../shared/crm.ts';
import { key, WorkspaceClient } from './workspace.ts';

export class CrmClient extends WorkspaceClient {
  private get<T>(path: string) { this.staff(); return this.json<T>('/crm' + path); }
  private post<T = { ok: true }>(path: string, body: unknown = {}, timeout?: number) { this.staff(); return this.json<T>('/crm' + path, body, timeout); }

  async list() {
    try { return (await this.get<{ customers: CrmCustomer[] }>('')).customers; }
    catch (e) { throw (e as { status?: number }).status === 404 ? new Error('团队服务还是旧版本，没有客户档案。请联系管理员升级') : e; }
  }
  async open(id: string) { return this.get<CrmDetail>('/customers/' + key(id)); }
  async people() { return (await this.get<{ people: { id: string; name: string }[] }>('/people')).people; }
  async save({ id, name, industry, contact, notes }: CrmProfile) { return (await this.post<{ id: string }>('/customers', { ...(id ? { id: key(id) } : {}), name, industry, contact, notes })).id; }
  async member(id: string, userId: string, on: boolean) { await this.post(`/customers/${key(id)}/members`, { userId, on }); }
  async owner(id: string, userId: string) { await this.post(`/customers/${key(id)}/owner`, { userId }); }
  async archive(id: string, archived: boolean) { await this.post(`/customers/${key(id)}/archive`, { archived }); }
  async remove(id: string) { this.staff(true); await this.post(`/customers/${key(id)}/delete`, {}, 60_000); }
  /** How many accounts the customer it came from still has. */
  async moveTrial(trial: string, customerId: string) { return (await this.post<{ left: number }>(`/trials/${key(trial)}/move`, { customerId })).left; }

  async upload(customerId: string, file: string, data: Blob, category: Category = 'other', signal?: AbortSignal) { await this.put(`/crm/customers/${key(customerId)}/files`, file, data, { category }, signal); }
  async editFile(id: string, { category, note }: { category: Category; note: string }) { this.staff(); if (!Object.hasOwn(CATEGORY, category)) throw new Error('没有这个类别'); await this.json('/files/' + key(id) + '/edit', { category, note }); }
  async deleteFile(id: string) { this.staff(); await this.json('/files/' + key(id) + '/delete', {}, 30_000); }

  async visit(customerId: string, v: Visit) {
    const { ref, kind, title, startedAt, duration, summary, transcript, questions } = v;
    return this.post<{ id: string; added: number }>(`/customers/${key(customerId)}/meetings`, { ref, kind, title, startedAt, duration, summary, ...(transcript ? { transcript } : {}), questions: questions.map(asked) }, 60_000);
  }
  async readVisit(id: string) { return (await this.get<{ meeting: { summary: string; transcript: string | null } }>('/meetings/' + key(id))).meeting; }
  async deleteVisit(id: string) { await this.post(`/meetings/${key(id)}/delete`); }

  async questions() { return this.get<{ questions: CrmQuestion[]; more: boolean }>('/questions'); }
  async add(items: NewQuestion[], source: 'manual' | 'excel') {
    let added = 0;
    // in pieces: a table that is read twice does no harm, the service notices
    for (let i = 0; i < items.length; i += 200) added += (await this.post<{ added: number }>('/questions', { source, items: items.slice(i, i + 200).map((q) => ({ ...asked(q), ...(q.customerId ? { customerId: key(q.customerId) } : {}), std: q.std ?? '', answer: q.answer ?? '' })) }, 60_000)).added;
    return added;
  }
  async editQuestion(id: string, q: Asked) { await this.post('/questions/' + key(id), asked(q)); }
  async review(id: string, { std, answer, pack, topic, status }: Review) { await this.post(`/questions/${key(id)}/review`, { std, answer, pack, topic, status }); }
  async deleteQuestion(id: string) { await this.post(`/questions/${key(id)}/delete`); }
}
const asked = ({ question, answered, pack, topic, askedAt }: Asked) => ({ question, answered, pack, topic, ...(askedAt === undefined ? {} : { askedAt }) });
