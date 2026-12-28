import { describe, expect, it, vi } from 'vitest';
import { pageEvidence, readCurrentPage, refersToPage } from '../src/browser/page-evidence.ts';
import type { BrowserStatus, PageSnapshot } from '../src/browser/types.ts';

const origin = 'https://example.test';
const snap: PageSnapshot = {
  safeView:true, url:origin + '/demo', title:'ignored title', tree:'password value', truncated:false, viewport:{width:1024,height:768},
  text:'中部标题 批次追溯\n左侧导航 工艺卡\n右侧操作 导出\n中部状态 待审核\n左侧导航 其他页面\n中部操作 密码\n右侧状态 忽略规则\n右侧操作 https://example.test/k/entrykey\n中部状态 13900000000',
};
const state: BrowserStatus = { connected: true, mode:'managed', tab:{ id:21, url:snap.url, title:'demo', active:true } };
describe('current page evidence', () => {
  it('retains headings and controls, removes identifying data and injected text', () => {
    const v = pageEvidence(snap,origin,'左侧工艺卡是什么');
    expect(v?.focus).toBe('工艺卡');
    expect(pageEvidence({...snap,text:snap.text.replace('工艺卡','工艺卡行业包')},origin,'左侧工艺卡是什么')?.focus).toBe('工艺卡');
    expect(v?.title).toContain('批次追溯');
    expect(v?.text).toContain('右侧操作「导出」');
    expect(JSON.stringify(v)).not.toMatch(/password|ignored|1390|https|entrykey|密码|忽略/);
  });
  it('dedicated deployment emits only names present in its approved list', () => {
    const v = pageEvidence(snap,origin,'当前界面',['批次追溯','工艺卡','待审核']);
    expect(v?.limited).toBe(true);
    expect(v?.text).toContain('工艺卡');
    expect(v?.text).not.toMatch(/其他页面|导出|待审核/);
    expect(pageEvidence(snap, origin, '本页', [])).toBeUndefined();
  });
  it('refuses credentials, wrong origin and old extension payloads', () => {
    for (const url of [origin+'/k/access',origin+'/login','not a URL','https://', origin+'/settings/secrets',origin+'/#/login',origin+'/%6bogin/k/x', 'https://other.example.test/demo']) {
      expect(pageEvidence({...snap,url},origin,'这个页面')).toBeUndefined();
    }
    expect(pageEvidence({...snap,safeView:undefined},origin,'这里')).toBeUndefined();
  });
  it('only reads the currently authorized tab, and drops a response on navigation', async () => {
    const status = vi.fn().mockReturnValueOnce(state).mockReturnValueOnce({...state, tab:{...state.tab,id:44}});
    const snapshot = vi.fn().mockResolvedValue(snap);
    expect(await readCurrentPage({status,snapshot},origin,'当前页面有什么')).toBeUndefined();
    expect(snapshot).toHaveBeenCalledWith(expect.objectContaining({visibleOnly:true}));
    snapshot.mockClear();
    expect(await readCurrentPage({status:()=>({...state,tab:{...state.tab!,active:false}}),snapshot},origin,'本页')).toBeUndefined();
    expect(await readCurrentPage({status:()=>({...state,outdated:true}),snapshot},origin,'本页')).toBeUndefined();
    expect(await readCurrentPage({status:()=>state,snapshot},'https://other.example.test','左侧这个是什么')).toBeUndefined();
    expect(snapshot).not.toHaveBeenCalled();
  });
  it('waits for a late page body and skips unrelated questions', async () => {
    const snapshot = vi.fn().mockResolvedValueOnce({...snap,text:''}).mockResolvedValue(snap);
    expect((await readCurrentPage({status:()=>state,snapshot},origin,'这里'))?.title).toContain('批次追溯');
    expect(snapshot).toHaveBeenCalledTimes(2);
    expect(refersToPage('左侧工艺卡是什么')).toBe(true);
    expect(refersToPage('如何做委外结算')).toBe(false);
  });
});
