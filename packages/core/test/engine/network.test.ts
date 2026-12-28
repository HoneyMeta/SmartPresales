import { describe, expect, it } from 'vitest';
import { displayUrl, privateEntry, redactEntry, remoteSite, timed } from '../../src/browser/network.ts';
import { perform, type PerformContext } from '../../src/engine/actions.ts';
import { fromRecording } from '../../src/engine/author.ts';
import { ensureLogin } from '../../src/engine/preflight.ts';
import { StepSchema, type Action } from '../../src/pack/schema.ts';
import { FakeBrowser, makePack } from './fake.ts';

const remote = 'https://trial.example.org/', local = 'http://127.0.0.1:8640';
const pack = makePack([{ id: 'start', title: '进入' }], { manifest: { login: { check: { visible: '#home' }, user: '#user', password: '#pass', submit: '#sign-in', url: '/login' } } });
const save = { do: 'click', target: '#save', writes: true } as const;
function scene(actions: Action[] = [save], check = true) {
  const browser = new FakeBrowser(), ac = new AbortController();
  const ctx: PerformContext = { browser, manifest: pack.manifest, baseUrl: remote, doneWrites: new Set(), signal: ac.signal, vars: {}, gate: async () => {}, llm: null };
  const step = StepSchema.parse({ id: 'report', title: '填报', actions, ...(check ? { check: { visible: '#saved' } } : {}) });
  return { browser, ctx, ac, run: () => perform(ctx, step, 0, actions[0]!) };
}

describe('公网与专用站点', () => {
  it('网络慢时只提高默认上限，保留脚本指定的等待和本机速度', () => {
    for (const u of [local, 'https://localhost:4123', 'http://[::1]:8580', 'http://127.0.0.3/']) {
      expect(remoteSite(u)).toBe(false);
      expect(timed(save, u)).toBe(save);
    }
    expect(timed(save, remote).timeout).toBe(20_000);
    expect(timed({ ...save, timeout: 127 }, remote).timeout).toBe(127);
    expect(timed({ do: 'wait', for: { visible: '#table' } }, remote).timeout).toBe(20_000);
    expect(timed({ do: 'goto', url: '/abc' }, remote).timeout).toBe(45_000);
  });
  it('启动保留完整专用入口，后续只用站内路径，检查与错误不输出凭据', async () => {
    const b = new FakeBrowser(), entry = remote + 'k/demo-access?client=sample';
    expect(privateEntry(entry)).toBe(true); expect(displayUrl(entry)).toBe(remote);
    expect(redactEntry('错误 ' + entry)).not.toContain('demo-access');
    expect(redactEntry('https%3A%2F%2Fexample.org%2Fk%2Fdemo-access')).not.toContain('demo-access');
    const draft = fromRecording([
      { kind: 'navigate', at: 1, url: entry, title: entry, value: entry },
      { kind: 'click', at: 2, url: entry, title: '进入', target: { css: 'a[href="/k/demo-access"]' } },
    ], { id: 'entry', title: '示例', baseUrl: entry });
    expect(JSON.stringify(draft)).not.toContain('demo-access');
    await ensureLogin(b, pack.manifest, entry);
    expect(b.calls).toEqual(['navigate ' + entry, 'navigate ' + remote + 'login']);
    b.navigate = async () => ({ ok: false, code: 'timeout', message: '未响应 ' + entry });
    expect((await ensureLogin(b, pack.manifest, entry)).detail).not.toContain('demo-access');
  });
  it('填写用户名后网页离开了授权来源，不继续填密码或提交', async () => {
    const b = new FakeBrowser(); b.present.add('#user'); b.present.add('#pass');
    const sent: Action[] = [];
    b.act = async a => { sent.push(a); b.url = 'https://other.example.org/'; return { ok: true }; };
    const result = await ensureLogin(b, pack.manifest, remote, { user: 'tester', password: 'temporary', expectedOrigin: new URL(remote).origin });
    expect(result.ok).toBe(false);
    expect(result.detail).toContain('已停止填写账号');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ do: 'type', target: '#user' });
  });
  it('登录按钮响应慢时核对登录态，不重提密码', async () => {
    const b = new FakeBrowser(); b.present.add('#user'); b.present.add('#pass');
    const sent: Action[] = [];
    b.act = async (a) => {
      sent.push(a);
      if (a.do === 'click') { b.present.add('#home'); return { ok: false, code: 'timeout' }; }
      return { ok: true };
    };
    expect((await ensureLogin(b, pack.manifest, remote, { user: 'tester', password: 'temporary' })).ok).toBe(true);
    expect(sent.map((a) => a.do)).toEqual(['type', 'type', 'click']);
    expect(sent[2]).toMatchObject({ writes: true, timeout: 20_000 });
  });
  it('提交已落库但应答超时，按新出现的校验条件确认，不重复点击', async () => {
    const { browser, run } = scene(); let clicks = 0;
    browser.act = async () => { clicks++; browser.present.add('#saved'); return { ok: false, code: 'timeout' }; };
    expect(await run()).toMatchObject({ ok: true }); expect(await run()).toMatchObject({ skipped: 'done-before' });
    expect(clicks).toBe(1);
  });
  it('下一条显式等待也可作提交凭据，不能把先前存在的界面算作提交成功', async () => {
    const { browser, run } = scene([save, { do: 'wait', for: { visible: '#done' } }], false);
    browser.act = async () => { browser.present.add('#done'); return { ok: false, code: 'timeout' }; };
    expect((await run()).ok).toBe(true);
    const old = scene(); old.browser.present.add('#saved'); old.browser.fail.set('click #save', { ok: false, code: 'timeout' });
    expect(await old.run()).toMatchObject({ ok: false, code: 'unconfirmed' });
    expect(await old.run()).toMatchObject({ ok: false, code: 'unconfirmed' });
    expect(old.browser.calls).toEqual(['click #save']);
  });
  it('页面状态核验期间再次触发也只发送一次', async () => {
    const { browser, run } = scene();
    browser.present.add('#save');
    const both = await Promise.all([run(), run()]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(browser.calls).toEqual(['click #save']);
  });
  it('中断时不再点击，也不在恢复后自动重放不明确的提交', async () => {
    const { browser, ac, run, ctx } = scene();
    let clicks = 0;
    browser.act = async () => { clicks++; ac.abort(); return { ok: false, code: 'cancelled' }; };
    expect(await run()).toMatchObject({ ok: false, code: 'cancelled' });
    ctx.signal = new AbortController().signal;
    expect(await run()).toMatchObject({ ok: false, code: 'unconfirmed' });
    expect(clicks).toBe(1);
    const interrupted = scene();
    interrupted.browser.check = async () => { interrupted.ac.abort(); return { ok: false, detail: '' }; };
    expect(await interrupted.run()).toMatchObject({ code: 'cancelled' });
    expect(interrupted.browser.calls).toEqual([]);
  });
});
