import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LIVE, Rig, START_MS, until } from './rig.ts';
import { readCurrentPage } from '../../src/browser/page-evidence.ts';

describe.runIf(LIVE)('question context through the installed extension', () => {
  const rig = new Rig('managed');
  beforeAll(async () => { await rig.start(); }, START_MS);
  afterAll(async () => { await rig.close(); }, 60_000);

  it('reads only the current viewport of a real business page, then follows a change without navigating', async () => {
    await rig.open('/element.html');
    await until(() => rig.eval<boolean>('window.app.armed'), 5000);
    const origin=rig.pages.url;
    await rig.eval("Object.assign(window.app.q, { no:'WO-PRIVATE-DEMO' })");
    const s = await rig.bridge.snapshot({ maxChars: 9200, visibleOnly: true });
    expect(s.safeView).toBe(true);
    expect(s.tree).toBe('');
    expect(s.text).not.toMatch(/WO-PRIVATE|WO-1001/);
    expect(s.text).toContain('新增工单');
    const original=await readCurrentPage(rig.bridge,origin,'这个页面有哪些操作？');
    expect(original?.text).toContain('新增工单');
    const markup = '<aside style="width:145px"><a href="#">工艺卡<span>行业包</span></a></aside>'+
      '<main><h1>产线实时地图</h1><form><label>材料批次</label><input value="input-marker"></form>'+
      '<button>触摸填报</button><span role="status">运行中</span><button style="display:none">hidden-marker</button>'+
      '<div data-private><button>private-marker</button></div><p style="position:fixed;top:9000px">offscreen-marker</p>'+
      '<iframe srcdoc="&lt;p&gt;frame-marker&lt;/p&gt;"></iframe>'+
      '<table><tr class="el-table__row"><td><a href="#">client-marker</a></td><td>已完成</td></tr></table></main>';
    await rig.eval('document.body.innerHTML='+JSON.stringify(markup));
    const now=await readCurrentPage(rig.bridge,origin,'左侧工艺卡是什么？');
    expect(now?.focus).toBe('工艺卡');
    expect(now?.title).toContain('产线实时地图');
    expect(now?.text).toContain('触摸填报');
    expect(now?.text).toContain('已完成');
    expect(now?.text).toContain('材料批次');
    expect(now?.text).not.toMatch(/marker|新增工单/);
    const restricted=await readCurrentPage(rig.bridge,origin,'左侧工艺卡是什么？',['工艺卡','产线实时地图']);
    expect(restricted?.text).toContain('工艺卡');
    expect(restricted?.text).not.toMatch(/已完成|触摸填报|运行中/);
    await rig.eval("document.body.insertAdjacentHTML('beforeend','<div role=dialog style=\"position:fixed;inset:80px;background:white;z-index:100\"><h2>选择批次</h2><button>确认</button></div>')");
    const modal=await readCurrentPage(rig.bridge,origin,'弹窗是什么？');
    expect(modal?.text).toContain('选择批次');
    expect(modal?.text).not.toContain('工艺卡');
    await rig.eval("document.body.querySelector('[role=dialog]').insertAdjacentHTML('beforeend','<input type=password value=private-marker>')");
    expect((await rig.bridge.snapshot({maxChars:9200,visibleOnly:true})).text).toBe('');
  });
});
