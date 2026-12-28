// Finding and operating elements in a real Chrome, once with real input (demo window) and once with events made in the page (the
// user's own Chrome). Results are read from the page itself, not from the extension.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Action, Target } from '../../src/pack/schema.ts';
import { TOKEN } from '../../../../tests/fixtures/pages/server.ts';
import { LIVE, Rig, type RigMode, sleep, START_MS, until } from './rig.ts';

describe.runIf(LIVE).each<RigMode>(['managed', 'extension'])('actions (%s)', (mode) => {
  const rig = new Rig(mode);
  const real = mode === 'managed';
  const act = (a: Action, o: { ref?: string; animate?: boolean } = {}) => rig.bridge.act(a, { animate: false, ...o });
  const ok = async (a: Action, o: { ref?: string; animate?: boolean } = {}) => { const r = await act(a, o); expect(r, `${JSON.stringify(a)} → ${JSON.stringify(r)}`).toMatchObject({ ok: true }); return r; };
  const click = (target: Target, more: Partial<Action> = {}) => ok({ do: 'click', target, ...more } as Action);
  const out = () => rig.eval<string>(`document.getElementById('out').textContent`);
  const count = () => rig.eval<number>(`Number(document.getElementById('n').textContent)`);
  const vue = <T>(path: string) => rig.eval<T>(`JSON.parse(JSON.stringify(window.app.${path} ?? null))`);

  beforeAll(async () => { await rig.start(); }, START_MS);
  afterAll(async () => { await rig.close(); }, 60_000);

  it('connects in the expected mode', () => {
    expect(rig.bridge.status()).toMatchObject({ connected: true, mode });
    expect(rig.bridge.status().chromeVersion).toMatch(/^\d+\./);
  });

  describe('plain page', () => {
    beforeEach(async () => { await rig.open('/misc.html'); });

    it('clicks once, with the full sequence of events', async () => {
      const r = await click({ role: 'button', name: '普通按钮' });
      expect(r.desc).toContain('普通按钮');
      expect(await out()).toBe('普通');
      expect(await count()).toBe(1);
      expect(await rig.eval('seen.join()')).toBe('pointerdown,mousedown,focusin,pointerup,mouseup,click');
    });
    it('double and right clicks', async () => {
      await click({ text: '双击右键' }, { count: 2 });
      expect(await out()).toBe('双击');
      await click({ text: '双击右键' }, { button: 'right' });
      expect(await out()).toBe('右键');
    });
    it('hits a moving button, also one that never stops', async () => {
      await rig.eval(`document.getElementById('slide').classList.add('go')`);
      await click({ css: '#slide' });
      expect(await out()).toBe(`移动 ${real}`);
      await click({ text: '不停移动' });
      expect(await out()).toBe('不停');
    });
    it('waits for a late element', async () => {
      await click({ text: '生成迟到按钮' });
      await click({ role: 'button', name: '迟到按钮', exact: true });
      expect(await out()).toBe('迟到');
    });
    it('says why something cannot be clicked', async () => {
      expect(await act({ do: 'click', target: { text: '没有这个' }, timeout: 500 })).toMatchObject({ ok: false, code: 'not_found', message: expect.stringContaining('没有这个') });
      expect(await act({ do: 'click', target: { text: '隐形按钮' }, timeout: 500 })).toMatchObject({ ok: false, code: 'not_visible' });
      expect(await act({ do: 'click', target: { text: '禁用按钮' }, timeout: 500 })).toMatchObject({ ok: false, code: 'disabled' });
      expect(await act({ do: 'click', target: { text: '被挡按钮' }, timeout: 700 })).toMatchObject({ ok: false, code: 'covered' });
      expect(await act({ do: 'click', target: { css: 'div[[' }, timeout: 500 })).toMatchObject({ ok: false, code: 'error', message: expect.stringContaining('CSS') });
      expect(await count()).toBe(0);
    });
    it('ignores hidden twins and text for screen readers', async () => {
      await click({ text: '双份按钮' });
      expect(await out()).toBe('双份');
      expect(await rig.bridge.find({ text: '只给读屏的文字' }, { timeout: 200 })).toBeNull();
    });
    it('optional, if and unless', async () => {
      expect(await act({ do: 'click', target: { text: '没有这个' }, timeout: 300, optional: true })).toMatchObject({ ok: true, code: 'not_found' });
      await click({ text: '普通按钮' }, { if: { text: '没有这段文字' } });
      await click({ text: '普通按钮' }, { unless: { text: '还没有操作' } });
      expect(await count()).toBe(0);
      await click({ text: '普通按钮' }, { if: { text: '还没有操作' } });
      expect(await count()).toBe(1);
    });
    it('clicks once a button that is drawn anew as soon as the pointer comes onto it', async () => {
      await click({ text: '重绘按钮' });
      expect(await rig.eval('window.redrawn')).toBe(1); expect(await out()).toBe('重绘后点到'); expect(await count()).toBe(1);
    });
    it('hover opens menus, and leaving closes them', async () => {
      await ok({ do: 'hover', target: { text: '悬停菜单' } });
      await click({ text: '菜单项' });
      expect(await out()).toBe('菜单项');
      await ok({ do: 'hover', target: { css: '#hov' } });
      expect(await rig.eval(`menu.className`)).toBe('');
      if (real) await until(() => rig.eval<boolean>(`getComputedStyle(tip).display === 'inline'`), 1000, 'the :hover style');
    });
    it('types into plain, controlled, date and rich fields', async () => {
      await ok({ do: 'type', target: { label: '电话' }, text: '13800138000123' }, { animate: true });
      expect(await rig.eval('tel.value')).toBe('13800138000');
      await ok({ do: 'type', target: { label: '电话' }, text: '100', clear: true });
      expect(await rig.eval('tel.value')).toBe('100');
      await ok({ do: 'type', target: { label: '电话' }, text: '86' });
      expect(await rig.eval('tel.value')).toBe('10086');
      await ok({ do: 'type', target: { label: '电话' }, text: '', clear: true });
      expect(await rig.eval('tel.value')).toBe('');
      await ok({ do: 'type', target: { css: '#ctl' }, text: 'abc' }, { animate: true });
      expect(await rig.eval('model + "|" + ctl.value')).toBe('ABC|ABC');
      await ok({ do: 'type', target: { label: '截止日期' }, text: '2026-12-31' });
      expect(await rig.eval('day.value')).toBe('2026-12-31');
      await ok({ do: 'type', target: { label: '正文' }, text: '新的正文，两行以内', clear: true }, { animate: true });
      expect(await rig.eval('ed.innerText.trim()')).toBe('新的正文，两行以内');
      await ok({ do: 'type', target: { placeholder: '搜索' }, text: '电机', enter: true });
      expect(await out()).toBe('提交 电机');
      expect(await act({ do: 'type', target: { text: '普通按钮' }, text: 'x', timeout: 800 })).toMatchObject({ ok: false });
    });
    it('native select', async () => {
      await ok({ do: 'select', target: { label: '原生下拉' }, option: '香蕉' });
      expect(await out()).toBe('选了 2');
      expect(await act({ do: 'select', target: { label: '原生下拉' }, option: '梨', timeout: 500 })).toMatchObject({ ok: false, code: 'disabled' });
      expect(await act({ do: 'select', target: { label: '原生下拉' }, option: '西瓜', timeout: 500 })).toMatchObject({ ok: false, code: 'not_found', message: expect.stringContaining('苹果') });
    });
    it('key combinations', async () => {
      await click({ css: '#keys' });
      await ok({ do: 'press', keys: 'Ctrl+Shift+K F2 a' });
      const log = await rig.eval<string[]>('keylog');
      expect(log).toEqual([`K,KeyK,75,true,true,${real}`, `F2,F2,113,false,false,${real}`, `a,KeyA,65,false,false,${real}`]);
      expect(await rig.eval(`document.getElementById('keys').value`)).toBe('a');
      await ok({ do: 'press', keys: 'Ctrl+A Backspace' });
      expect(await rig.eval(`document.getElementById('keys').value`)).toBe('');
      expect(await act({ do: 'press', keys: 'Strg+Q' })).toMatchObject({ ok: false, code: 'error' });
    });
    it('scrolls the page, a box, and to an element far below', async () => {
      await ok({ do: 'scroll', to: 'bottom' });
      expect(await rig.eval('scrollY > 400')).toBe(true);
      await ok({ do: 'scroll', to: 'top' }, { animate: true });
      expect(await rig.eval('scrollY')).toBe(0);
      await ok({ do: 'scroll', target: { css: '#scroller' }, to: 'bottom' });
      expect(await rig.eval('scroller.scrollTop > 200')).toBe(true);
      await ok({ do: 'scroll', by: 300 });
      expect(await rig.eval('Math.round(scrollY)')).toBe(300);
      await click({ text: '最底下的按钮' });
      expect(await out()).toBe('最底下');
    });
    it('closes a native dialog without pressing its button', async () => {
      await click({ text: '原生弹窗' });
      expect(await rig.eval('dlg.open')).toBe(true);
      expect(await act({ do: 'click', target: { text: '普通按钮' }, timeout: 600 })).toMatchObject({ ok: false, code: 'covered' });
      await ok({ do: 'closeDialogs' });
      expect(await rig.eval('dlg.open')).toBe(false);
      expect(await out()).toBe('还没有操作');
    });
    it('follows links, new tabs, and refuses other hosts', async () => {
      const first = rig.bridge.status().tab!.id;
      await click({ text: '新标签页打开' });
      await until(() => rig.bridge.status().tab?.title === '简单页面', 4000, 'the new tab');
      const second = rig.bridge.status().tab!.id;
      expect(second).not.toBe(first);
      await click({ css: '#b' });
      expect(await rig.eval('b.textContent')).toBe('点过了');
      // Closing it leads back to where the demo came from.
      await rig.chrome.cdp.send('Target.closeTarget', { targetId: await rig.pageTarget() });
      await until(() => rig.bridge.status().tab?.id === first, 4000, 'the first tab');
      expect(await act({ do: 'click', target: { text: '外站新标签页' } })).toMatchObject({ ok: false, code: 'blocked_host' });
      expect(rig.bridge.status().tab?.id).toBe(first);
      await click({ text: '普通按钮' });
      expect(await act({ do: 'click', target: { text: '跳到外站' } })).toMatchObject({ ok: false, code: 'blocked_host', message: expect.stringContaining('localhost') });
      expect(await act({ do: 'click', target: { text: '点我' }, timeout: 500 })).toMatchObject({ ok: false, code: 'blocked_host' });
      expect(await rig.eval('b.textContent')).toBe('点我');
    });
  });

  describe('Element Plus', () => {
    beforeAll(async () => { await rig.open('/element.html'); });
    const reset = () => ok({ do: 'closeDialogs' });

    it('prefers the first entry of a target list and falls back to later ones', async () => {
      expect(await rig.bridge.find([{ testid: 'new-order' }, { text: '新增工单' }])).toMatchObject({ index: 0, desc: 'button "新增工单"' });
      expect(await rig.bridge.find(['#no-such', { role: 'button', name: '新增工单' }], { timeout: 1500 })).toMatchObject({ index: 1 });
    });
    it('finds things in rows, by position, by label', async () => {
      await click({ role: 'button', name: '编辑', within: { role: 'row', name: 'WO-1003' } });
      expect(await vue('last')).toBe('编辑 WO-1003');
      await click({ role: 'button', name: '报工', nth: 1 });
      expect(await vue('last')).toBe('报工 WO-1002');
      await click({ role: 'button', name: '报工', nth: -1 });
      expect(await vue('last')).toBe('报工 WO-1040');
      await ok({ do: 'type', target: { label: '工单号' }, text: 'WO-88', clear: true });
      expect(await vue('q.no')).toBe('WO-88');
    });
    it('waits for a button to become usable and for a loading mask to go', async () => {
      await rig.eval(`app.armed = false, setTimeout(() => { app.armed = true }, 900), 0`);
      await click({ role: 'button', name: '审核' });
      expect(await vue('last')).toBe('审核');
      await click({ role: 'button', name: '刷新' });
      await click({ role: 'button', name: '报工', within: { role: 'row', name: 'WO-1001' } });
      expect(await vue('last')).toBe('报工 WO-1001');
    });
    it('selects by text: plain, exact among similar ones, virtual list, several, cascader', async () => {
      await ok({ do: 'select', target: { label: '产线' }, option: '一号线' }, { animate: true });
      expect(await vue('q.line')).toBe('一号线');
      await ok({ do: 'select', target: { label: '产线' }, option: '十二号' });
      expect(await vue('q.line')).toBe('十二号线');
      expect(await act({ do: 'select', target: { label: '产线' }, option: '停用线', timeout: 1500 })).toMatchObject({ ok: false, code: 'disabled' });
      expect(await act({ do: 'select', target: { label: '产线' }, option: '没有的线', timeout: 1500 })).toMatchObject({ ok: false, code: 'not_found', message: expect.stringContaining('包装线') });
      await ok({ do: 'select', target: { label: '物料' }, option: '物料-0163', timeout: 15_000 });
      expect(await vue('q.item')).toBe('M163');
      await ok({ do: 'select', target: { label: '班组' }, option: '乙班' });
      await ok({ do: 'select', target: { label: '班组' }, option: '丙班' });
      expect(await vue('q.teams')).toEqual(['乙班', '丙班']);
      await ok({ do: 'select', target: { label: '区域' }, option: '华东 / 上海 / 闵行' });
      expect(await vue('q.area')).toEqual(['h', 's', 'm']);
    });
    it('switch, checkbox, radio, number, date, tabs, menu, dropdown menu', async () => {
      await click({ label: '加急' });
      await click({ role: 'checkbox', name: '只看我的' });
      await click({ role: 'radio', name: '试制' });
      await ok({ do: 'type', target: { label: '数量' }, text: '42', clear: true });
      await ok({ do: 'type', target: { label: '计划日期' }, text: '2026-12-25', clear: true, enter: true });
      expect(await vue('q')).toMatchObject({ rush: true, mine: true, kind: 'b', qty: 42, date: '2026-12-25' });
      await click({ role: 'tab', name: '已完成' });
      expect(await vue('tab')).toBe('done');
      await click({ role: 'tab', name: '进行中' });
      await click({ text: '质量管理' });
      await click({ role: 'menuitem', name: '质检单' });
      expect(await vue('last')).toBe('质检单');
      await ok({ do: 'hover', target: { role: 'button', name: '更多操作' } });
      await click({ role: 'menuitem', name: '导出' });
      expect(await vue('last')).toBe('更多:导出');
    });
    it('works in a dialog, where the page behind has the same labels', async () => {
      await click({ testid: 'new-order' });
      await ok({ do: 'type', target: { label: '产品名称' }, text: '减速机外壳' }, { animate: true });
      await ok({ do: 'select', target: { label: '目标产线' }, option: '二号线' });
      await click({ role: 'button', name: '确定' });
      expect(await vue('last')).toBe('保存 减速机外壳/二号线');
      expect(await rig.bridge.check({ all: [{ text: '保存成功' }, { hidden: { role: 'dialog', name: '新增工单' } }] })).toMatchObject({ ok: true });
    });
    it('closes dialogs layer by layer and never confirms', async () => {
      await click({ testid: 'new-order' });
      await click({ role: 'button', name: '更多', within: { role: 'dialog', name: '新增工单' } });
      await reset();
      expect(await rig.eval('[window.app.dialog, window.app.inner]')).toEqual([false, false]);
      await click({ text: '打开抽屉' });
      await reset();
      expect(await vue('drawer')).toBe(false);
      await click({ role: 'button', name: '删除', exact: true });
      await reset();
      expect(await vue('last')).toBe('取消删除');
      await click({ role: 'button', name: '提示' });
      await reset();
      expect(await rig.eval(`document.querySelectorAll('.el-message-box').length ? getComputedStyle(document.querySelector('.el-message-box').parentElement.parentElement).display : 'none'`)).toBe('none');
      expect(await ok({ do: 'closeDialogs' })).toMatchObject({ desc: '没有打开的弹窗' });
    });
    it('uses a ref from the snapshot', async () => {
      const s = await rig.bridge.snapshot({ maxChars: 20_000 });
      const ref = /button "打开抽屉" \[ref=(e\d+)\]/.exec(s.tree)?.[1];
      expect(ref, s.tree).toBeTruthy();
      await ok({ do: 'click', target: { css: '#does-not-matter' } }, { ref });
      expect(await vue('drawer')).toBe(true);
      await reset();
      await rig.open('/element.html');
      expect(await act({ do: 'click', target: { css: '#x' } }, { ref })).toMatchObject({ ok: false, code: 'not_found' });
    });
    it('cancels a running action', async () => {
      const p = act({ do: 'click', target: { text: '永远不会出现' }, timeout: 20_000 });
      await sleep(300);
      const t = Date.now();
      await rig.bridge.cancel();
      expect(await p).toMatchObject({ ok: false, code: 'cancelled' });
      expect(Date.now() - t).toBeLessThan(1500);
    });
  });

  describe('frames, shadow DOM, strict CSP', () => {
    it('operates same-origin and cross-origin frames, also below the fold and scaled', async () => {
      await rig.open('/frames.html');
      for (const id of ['same', 'cross', 'late']) {
        await click({ role: 'button', name: '内嵌按钮', within: { css: `#${id}` } });
        expect(await rig.bridge.check({ visible: { text: `点击 ${real}`, within: { css: `#${id}` } } }), id).toMatchObject({ ok: true });
      }
      await ok({ do: 'type', target: { placeholder: '内嵌输入框', within: { css: '#cross' } }, text: '跨域文字' }, { animate: true });
      expect(await rig.bridge.check({ value: { target: { placeholder: '内嵌输入框', within: { css: '#cross' } }, equals: '跨域文字' } })).toMatchObject({ ok: true });
      await click({ text: '底部按钮', within: { css: '#cross' } });
      expect(await rig.bridge.check({ visible: { text: '底部', exact: true, within: { css: '#cross' } } })).toMatchObject({ ok: true });
      await click({ role: 'button', name: '外层按钮' });
      expect(await rig.eval('document.title')).toBe('外层点过');
      // Our own messages between frames stay invisible to the page.
      expect(await rig.eval('JSON.stringify(heard)')).toBe('[{"hello":1},{"hello":1},{"hello":1}]');
    });
    it('sees through shadow roots', async () => {
      await rig.open('/shadow.html');
      await click({ role: 'button', name: '组件按钮' });
      expect(await out()).toBe(`点击 ${real}`);
      await ok({ do: 'type', target: { label: '名称' }, text: '影子' });
      expect(await out()).toBe('输入 影子');
      expect(await rig.bridge.find({ css: 'my-field input' })).toBeNull();
      expect(await rig.bridge.find({ css: 'input', within: { css: 'my-panel' } })).toMatchObject({ index: 0 });
    });
    it('works under a strict content security policy', async () => {
      await rig.open('/csp.html');
      await ok({ do: 'type', target: { placeholder: '文字' }, text: '你好' });
      await click({ text: '提交' });
      expect(await out()).toBe('已提交 你好');
    });
  });

  describe('navigation', () => {
    it('goto reports what went wrong', async () => {
      await rig.open('/simple.html');
      expect(await act({ do: 'goto', url: 'https://example.com/' })).toMatchObject({ ok: false, code: 'blocked_host' });
      expect(await act({ do: 'goto', url: 'file:///C:/' })).toMatchObject({ ok: false, code: 'blocked_host' });
      expect(await act({ do: 'goto', url: '/offsite' })).toMatchObject({ ok: false, code: 'blocked_host' });
      rig.bridge.allowHosts([rig.pages.host, rig.pages.otherHost, '127.0.0.1:9']);
      expect(await act({ do: 'goto', url: 'http://127.0.0.1:9/' })).toMatchObject({ ok: false });
      rig.bridge.allowHosts([rig.pages.host, rig.pages.otherHost, '127.0.0.1:47999']);
      expect(await act({ do: 'goto', url: 'http://127.0.0.1:47999/' })).toMatchObject({ ok: false, code: 'page_error' });
      rig.bridge.allowHosts([rig.pages.host, rig.pages.otherHost]);
      await ok({ do: 'goto', url: `${rig.pages.url}/simple.html` });
    });
    it('follows links and route changes of single-page applications', async () => {
      await rig.open('/simple.html');
      await click({ text: '下一页' });
      expect(await rig.bridge.check({ all: [{ url: '/simple2.html' }, { text: '第二页' }] })).toMatchObject({ ok: true });
      await click({ text: '上一页' });
      await click({ text: '点我' });
      await rig.open('/spa.html');
      rig.events.length = 0;
      await click({ text: '报表' });
      await click({ text: '报表中心按钮' });
      expect(await rig.bridge.check({ url: '/\\/reports$/' })).toMatchObject({ ok: true });
      await until(() => rig.events.some(([k, e]) => k === 'navigated' && (e as { url: string }).url.endsWith('/reports')), 2000, 'the navigated event');
      await ok({ do: 'goto', url: '/reports#/hash' });
      expect(await rig.bridge.check({ text: '哈希页面 #/hash' })).toMatchObject({ ok: true });
    });
    it('conditions explain in Chinese what is missing', async () => {
      await rig.open('/misc.html');
      const no = async (c: Parameters<typeof rig.bridge.check>[0]) => { const r = await rig.bridge.check(c, { timeout: 150 }); expect(r.ok).toBe(false); return r.detail; };
      expect(await no({ text: '报工成功' })).toBe('页面上没有“报工成功”');
      expect(await no({ hidden: { text: '普通按钮' } })).toBe('“普通按钮”还在页面上');
      expect(await no({ value: { target: { label: '密码' }, equals: 'x' } })).toContain('应为“x”');
      expect(await no({ any: [{ text: '甲' }, { visible: { text: '乙' } }] })).toContain('一条也没满足');
      expect(await no({ not: { text: '普通按钮' } })).toContain('不该出现');
      expect(await no({ url: '/nowhere' })).toContain('当前地址');
      expect(await rig.bridge.check({ not: { text: '甲' }, any: [{ text: '甲' }, { text: '普通' }], value: { target: '#nat', equals: '苹果' } })).toMatchObject({ ok: true });
      await click({ text: '生成迟到按钮' });
      expect(await rig.bridge.check({ visible: { text: '迟到按钮', exact: true } }, { timeout: 3000 })).toMatchObject({ ok: true });
      expect(await act({ do: 'wait', for: { text: '不会来' }, timeout: 400 })).toMatchObject({ ok: false, code: 'timeout', message: expect.stringContaining('不会来') });
    });
  });

  describe('fetch', () => {
    const get = (url: string, save: Record<string, string>, more: object = {}) => act({ do: 'fetch', url, save, ...more } as Action);
    const auth = { store: 'localStorage', key: 'mes_token', header: 'Authorization', prefix: 'Bearer ' };
    beforeAll(async () => { await rig.open('/simple.html'); await rig.eval(`localStorage.setItem('mes_token', ${JSON.stringify(TOKEN)}), document.cookie = 'sid=abc', 0`); });

    it('keeps the wanted fields as strings', async () => {
      expect(await get('/api/orders', { no: 'items.0.id', qty: 'items.0.qty', done: 'items.1.done', line: 'items.0.line.name' })).toMatchObject({ ok: true, vars: { no: 'WO-2026-001', qty: '120', done: 'true', line: '一号线' } });
      expect(await get('/api/cookie', { user: 'user' })).toMatchObject({ ok: true, vars: { user: '张三' } });
    });
    it('a missing field is no_data and saves nothing', async () => {
      const r = await get('/api/orders', { no: 'items.0.id', x: 'items.9.id', y: 'items.1.line' });
      expect(r).toMatchObject({ ok: false, code: 'no_data', message: expect.stringContaining('items.9.id') });
      expect(r.vars).toBeUndefined();
    });
    it('reports the status and other failures', async () => {
      expect(await get('/api/broken', { a: 'a' })).toMatchObject({ ok: false, code: 'error', message: expect.stringContaining('500') });
      expect(await get('/api/text', { a: 'a' })).toMatchObject({ ok: false, code: 'error', message: expect.stringContaining('JSON') });
      expect(await get('/api/slow', { a: 'ok' }, { timeout: 1000 })).toMatchObject({ ok: false, code: 'timeout' });
      expect(await get('http://example.com/api', { a: 'a' })).toMatchObject({ ok: false, code: 'blocked_host' });
    });
    it('cancels a slow lookup without delaying the next step', async () => {
      rig.pages.hits.length = 0;
      const pending = get('/api/slow', { found: 'ok' }, { timeout: 30_000 });
      await until(() => rig.pages.hits.some((r) => r.url === '/api/slow'));
      const t = Date.now();
      await rig.bridge.cancel();
      expect(await pending).toMatchObject({ ok: false, code: 'cancelled' });
      expect(await get('/api/orders', { n: 'items.0.qty' })).toMatchObject({ ok: true, vars: { n: '120' } });
      expect(Date.now() - t).toBeLessThan(2000);
    });
    it('sends the token to the page\'s own origin only, and it never comes back', async () => {
      rig.pages.hits.length = 0;
      expect(await get('/api/private', { id: 'items.0.id' }, { auth })).toMatchObject({ ok: true, vars: { id: 'SECRET-1' } });
      expect(rig.pages.hits).toEqual([expect.objectContaining({ url: '/api/private', auth: `Bearer ${TOKEN}` })]);
      const replies = [
        await get('/api/private', { t: 'echo' }, { auth }), // the server echoes the header
        await get('/api/private', { t: 'echo' }), // no auth: 401, body repeats what was sent
        await get('/api/leave', { t: 'items.0.id' }, { auth }), // redirect to the other port
        await get(`${rig.pages.other}/api/private`, { t: 'items.0.id' }, { auth }), // allowed host, another origin
        await get('/api/private', { t: 'items.0.id' }, { auth: { ...auth, header: 'bad header\n' } }),
      ];
      for (const r of replies) expect(r).toMatchObject({ ok: false });
      expect(JSON.stringify(replies)).not.toContain(TOKEN);
      expect(replies[1]!.message).toContain('401');
      const otherPort = Number(rig.pages.otherHost.split(':')[1]);
      expect(rig.pages.hits.filter((h) => h.port === otherPort && h.auth)).toEqual([]);
      expect(rig.pages.hits.filter((h) => h.url === '/api/private' && h.port === otherPort && h.auth !== undefined)).toEqual([]);
    });
  });

  it.runIf(real)('answers system dialogs and goes on', async () => {
    await rig.open('/misc.html');
    rig.events.length = 0;
    await click({ text: '弹 alert' });
    expect(await out()).toBe('alert 后');
    await click({ text: '弹 confirm' });
    expect(await out()).toBe('confirm false');
    expect(rig.events.filter(([k]) => k === 'dialog').map(([, e]) => e)).toEqual([{ type: 'alert', message: '保存好了', accepted: true }, { type: 'confirm', message: '确定删除？', accepted: false }]);
  });
  it.runIf(real)('real input can enter full screen', async () => {
    await rig.open('/misc.html');
    await click({ text: '进入全屏' });
    expect(await rig.bridge.check({ text: '全屏区域' })).toMatchObject({ ok: true });
    expect(await rig.eval('document.fullscreenElement?.id')).toBe('stage');
    await click({ text: '区域内退出' });
    await until(() => rig.eval<boolean>('!document.fullscreenElement'), 2000, 'the end of full screen');
  });
});
