// What the windows can ask about customers. Every request goes to the team service, which checks again who is asking.
import { openAsBlob } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { app, dialog, type BrowserWindow, type OpenDialogOptions } from 'electron';
import { CATEGORY, type Asked, type Category, type CrmProfile, type NewQuestion, type Review, type Visit } from '../shared/crm.ts';
import { forModel } from '../shared/meeting.ts';
import { FILE_LIMIT, MATERIAL_TYPES } from '../shared/workspace.ts';
import { CrmClient } from './crm-client.ts';
import { questionSheet, readQuestions } from './crm-table.ts';
import type { Runtime } from './runtime.ts';

export interface CrmShell { main: () => BrowserWindow | null; pick: (o: OpenDialogOptions) => Promise<string[]>; saveAs: (name: string, data: Uint8Array | string, filter: { name: string; extensions: string[] }) => Promise<string> }

export function crmHandlers(rt: Runtime, sh: CrmShell) {
  const client = () => new CrmClient(rt.team);
  return {
    async crm() { return client().list(); },
    async crmOpen(id: string) { return client().open(id); },
    async crmPeople() { return client().people(); },
    async crmSave(p: CrmProfile) { return client().save(p); },
    async crmMember(id: string, userId: string, on: boolean) { await client().member(id, userId, on === true); },
    async crmOwner(id: string, userId: string) { await client().owner(id, userId); },
    async crmArchive(id: string, archived: boolean) { await client().archive(id, archived === true); },
    async crmDelete(id: string) { await client().remove(id); },
    async crmMoveTrial(trial: string, customerId: string) { return client().moveTrial(trial, customerId); },

    /** `paths`: files dropped on the window. Without them people choose. */
    async crmUpload(customerId: string, category: Category, paths?: string[]) {
      const c = client(), kind = Object.hasOwn(CATEGORY, category) ? category : 'other';
      const files = paths?.length ? paths : await sh.pick({ title: '上传到客户档案', properties: ['openFile', 'multiSelections'], filters: [{ name: '资料和视频', extensions: MATERIAL_TYPES }] });
      if (!files.length) return null;
      const failed: { name: string; why: string }[] = []; let done = 0;
      await rt.tasks.run('crm-upload', '上传资料', async (t) => {
        for (const [i, file] of files.entries()) {
          const name = basename(file); t.progress(i, files.length, name);
          if (t.signal.aborted) break;
          try {
            const s = await stat(file);
            if (!s.isFile() || !MATERIAL_TYPES.includes(extname(file).slice(1).toLowerCase())) throw new Error('不支持这种文件');
            if (!s.size || s.size > FILE_LIMIT) throw new Error(s.size ? '超过 256 MB' : '文件是空的');
            await c.upload(customerId, file, await openAsBlob(file), kind, t.signal); done++;
          } catch (e) { if (t.signal.aborted) break; failed.push({ name, why: (e as Error).message }); }
        }
        t.progress(files.length, files.length);
      });
      return { done, failed };
    },
    async crmDownload(customerId: string, id: string) {
      const c = client(), { name, bytes } = await c.download(id, customerId);
      const w = sh.main(), o = { defaultPath: join(app.getPath('downloads'), name.replace(/[\\/:*?"<>|]/g, ' ')) }, r = await (w ? dialog.showSaveDialog(w, o) : dialog.showSaveDialog(o));
      if (r.canceled || !r.filePath) return false;
      c.verify(); await writeFile(r.filePath, bytes); return true;
    },
    async crmFileEdit(id: string, mark: { category: Category; note: string }) { await client().editFile(id, mark); },
    async crmFileDelete(id: string) { await client().deleteFile(id); },

    async crmVisit(customerId: string, v: Visit) { return client().visit(customerId, v); },
    async crmVisitRead(id: string) { return client().readVisit(id); },
    async crmVisitDelete(id: string) { await client().deleteVisit(id); },

    async crmQuestions() { return client().questions(); },
    async crmAdd(items: NewQuestion[], source: 'manual' | 'excel' = 'manual') { return client().add(items, source); },
    async crmQuestionEdit(id: string, q: Asked) { await client().editQuestion(id, q); },
    async crmReview(id: string, r: Review) { await client().review(id, r); },
    /** What the documents say to it. Without the page that is open in the browser: that may be another customer's. */
    async crmDraft(question: string, packId: string) {
      client().verify(); const q = forModel(String(question)).slice(0, 1000); if (!q) throw new Error('请先写标准问法');
      const p = packId && rt.packs.summaries().some((x) => x.id === packId && !x.error) ? rt.packs.get(packId) : null, r = await rt.answererFor(p ? packId : undefined).ask(q, { qa: p?.qa, productName: p?.manifest.name });
      if (r.kind === 'error') throw new Error(r.error || '没有写出来，请重试');
      return { text: r.text, grounded: r.kind === 'answered' || r.kind === 'fixed', sources: r.kind === 'fixed' ? ['标准问答'] : [...new Set(r.sources.map((s) => s.title))] };
    },
    async crmQuestionDelete(id: string) { await client().deleteQuestion(id); },
    /** Reads a table and says what is in it. Nothing is sent before somebody has looked at it. */
    async crmTable(customerId?: string) {
      const c = client(), [file] = await sh.pick({ title: '选择问题清单', properties: ['openFile'], filters: [{ name: 'Excel 表格', extensions: ['xlsx', 'xlsm', 'csv'] }] });
      if (!file) return null;
      const customers = (await c.list()).filter((x) => !x.archived);
      return { file: basename(file), ...await readQuestions(await readFile(file), basename(file), { customers, only: customerId, packs: rt.packs.summaries().map(({ id, name }) => ({ id, name })) }) };
    },
    async crmTableBlank() { return sh.saveAs('客户问题清单.xlsx', await questionSheet(), { name: 'Excel 表格', extensions: ['xlsx'] }); },
  };
}
