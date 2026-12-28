// What the audience sees: subtitle, drawn cursor, highlight and cards. Judged by the pixels of a real screenshot, because the question
// is what lies on top, and a page API like elementFromPoint does not see something that lets clicks through.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Target } from '../../src/pack/schema.ts';
import { decodePng, LIVE, type Picture, Rig, sleep, START_MS, until } from './rig.ts';

const HOST = `document.querySelector('smartpresales-overlay')`;
type Test = (r: number, g: number, b: number) => boolean;
/** the subtitle's ground: dark with a touch of teal, which black or grey text of the page does not have */
const dark: Test = (r, g, b) => r < 75 && b - r > 4 && b - r < 24 && g >= r;
const amber: Test = (r, g, b) => Math.abs(r - 232) < 12 && Math.abs(g - 145) < 14 && Math.abs(b - 45) < 30;
const teal: Test = (r, g, b) => r < 30 && Math.abs(g - 110) < 14 && Math.abs(b - 120) < 14;
const white: Test = (r, g, b) => r > 250 && g > 250 && b > 250;
interface Box { x: number; y: number; w: number; h: number }
/** the smallest box around all pixels that fulfil the test; rows and columns with only a few are ignored */
function boxOf(p: Picture, test: Test, area: Box = { x: 0, y: 0, w: p.width, h: p.height }, min = 6): Box | null {
  const cols = new Map<number, number>(), rows = new Map<number, number>();
  for (let y = Math.max(0, Math.round(area.y)); y < Math.min(p.height, area.y + area.h); y++) for (let x = Math.max(0, Math.round(area.x)); x < Math.min(p.width, area.x + area.w); x++) if (test(...p.at(x, y))) { cols.set(x, (cols.get(x) ?? 0) + 1); rows.set(y, (rows.get(y) ?? 0) + 1); }
  const xs = [...cols].filter(([, n]) => n >= min).map(([x]) => x), ys = [...rows].filter(([, n]) => n >= min).map(([y]) => y);
  if (!xs.length || !ys.length) return null;
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x + 1, h: Math.max(...ys) - y + 1 };
}

describe.runIf(LIVE)('overlay', () => {
  const rig = new Rig('managed');
  let W = 0, H = 0;
  const line = '现在打开工单列表，看一下今天要生产的内容。';
  const click = async (target: Target) => { const r = await rig.bridge.act({ do: 'click', target }, { animate: false }); expect(r, JSON.stringify(r)).toMatchObject({ ok: true }); };
  /** the subtitle as a box of dark pixels in the lower (upper) part of the window */
  const subtitle = (p: Picture, at: 'bottom' | 'top' = 'bottom') => {
    // Its left and right padding are plain surface, which no text of a page is: look for a stripe 18 pixels wide and 30 high.
    const y0 = Math.round(at === 'bottom' ? H * 0.7 : 0), y1 = Math.min(p.height, Math.round(y0 + H * 0.3));
    const is = (i: number, j: number) => i >= 0 && j >= 0 && i < p.width && j < p.height && dark(...p.at(i, j));
    const solid = (x: number, y: number) => { for (let j = y; j < y + 30; j += 2) for (let i = x; i < x + 18; i += 2) if (!is(i, j)) return false; return true; };
    for (let y = y0; y + 30 < y1; y += 4) for (let x = 0; x + 18 < p.width; x += 4) if (solid(x, y)) {
      let t = y, b = y + 29, l = x, r = x + 9;
      while (is(x + 9, t - 1)) t--;
      while (is(x + 9, b + 1)) b++;
      // The upper margin runs above the text from edge to edge. The page shines through a little, and coloured edges of its letters
      // are not "dark": such gaps are a pixel or two wide.
      while (is(l - 1, t + 5) || is(l - 3, t + 5)) l--;
      while (is(r + 1, t + 5) || is(r + 3, t + 5)) r++;
      return { x: l, y: t, w: r - l + 1, h: b - t + 1 };
    }
    return null;
  };
  const rect = (css: string) => rig.eval<Box>(`(() => { const r = document.querySelector(${JSON.stringify(css)}).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
  /** the ring is drawn right around this box */
  const ringed = (p: Picture, r: Box) => { const line = (x: number, y: number, w: number, h: number) => p.share(x, y, w, h, amber); return [line(r.x + 8, r.y - 5, r.w - 16, 3), line(r.x + 8, r.y + r.h + 2, r.w - 16, 3), line(r.x - 5, r.y + 8, 3, Math.max(3, r.h - 16)), line(r.x + r.w + 2, r.y + 8, 3, Math.max(3, r.h - 16))].map((s) => Math.round(s * 100) / 100); };
  /** the machine that runs the tests is busy at times, so this gives the ring a moment to catch up */
  const ringAround = async (css: string, share = 0.8) => { let got: number[] = []; await until(async () => { const r = await rect(css); got = ringed(await rig.picture(), r); return got.every((s) => s > share); }, 2500).catch(() => {}); for (const s of got) expect(s, `ring around ${css}: ${got}`).toBeGreaterThan(share); };

  beforeAll(async () => { await rig.start(); await rig.open('/simple.html'); [W, H] = await rig.eval<[number, number]>('[innerWidth, innerHeight]'); }, START_MS);
  afterAll(async () => { await rig.close(); }, 60_000);
  beforeEach(async () => { await rig.bridge.clearOverlay(); });

  // ───────────── on top of everything ─────────────
  it('shows the subtitle at the lower edge, centred, and takes it away again', async () => {
    await rig.open('/element.html');
    await rig.bridge.subtitle(line);
    await sleep(350);
    const p = await rig.shot('subtitle');
    const b = subtitle(p)!;
    expect(b).not.toBeNull();
    expect(Math.abs(b.x + b.w / 2 - W / 2)).toBeLessThan(4);
    expect(H - b.y - b.h).toBeGreaterThan(20);
    await rig.bridge.subtitle(null);
    await sleep(350);
    expect(subtitle(await rig.picture())).toBeNull();
    // nothing of ours stays behind in the page
    await until(() => rig.eval<boolean>(`!${HOST}`), 2000, 'the empty overlay to go');
  });
  it('stays above dialogs, drawers and message boxes that open later', async () => {
    await rig.open('/element.html');
    await rig.bridge.subtitle(line);
    for (const [name, open, shut] of [['dialog', '新增工单', 'dialog'], ['drawer', '打开抽屉', 'drawer']] as const) {
      await click({ text: open });
      await sleep(450);
      expect(subtitle(await rig.shot(`subtitle-el-${name}`)), name).not.toBeNull();
      await rig.eval(`window.app.${shut} = false`);
      await sleep(350);
    }
    await click({ text: '删除', role: 'button', name: '删除' } as Target);
    await sleep(450);
    expect(subtitle(await rig.picture()), 'message box').not.toBeNull();
  });
  it('stays above a native dialog, a popover and full screen, whichever comes last', async () => {
    await rig.open('/misc.html');
    await rig.bridge.subtitle(line);
    // a page that covers everything with its own top layer
    await rig.eval(`(() => { const s = document.createElement('style'); s.textContent = 'dialog::backdrop{background:#fff}#pop{position:fixed;inset:0;width:100vw;height:100vh;border:0;margin:0;background:#fff}'; document.head.append(s); const d = document.createElement('div'); d.id = 'pop'; d.popover = 'manual'; d.textContent = '满屏弹层'; document.body.append(d); })()`);
    await click({ text: '原生弹窗' });
    await sleep(450);
    expect(subtitle(await rig.shot('subtitle-native-dialog')), 'dialog').not.toBeNull();
    await rig.eval(`document.getElementById('pop').showPopover()`);
    await sleep(450);
    expect(subtitle(await rig.picture()), 'popover over dialog').not.toBeNull();
    await rig.eval(`(document.getElementById('pop').hidePopover(), dlg.close())`);
    await click({ text: '进入全屏' });
    await until(() => rig.eval<boolean>('!!document.fullscreenElement'), 6000, 'full screen');
    await sleep(500);
    const now = await rig.eval<number>('innerHeight');
    const p = await rig.shot('subtitle-fullscreen');
    expect(now, 'the whole screen').toBeGreaterThanOrEqual(H);
    expect(subtitle(p), 'full screen').not.toBeNull();
    await click({ text: '区域内退出' });
    await until(() => rig.eval<boolean>('!document.fullscreenElement'), 3000, 'the end of full screen');
    await sleep(400);
    expect(subtitle(await rig.picture()), 'after full screen').not.toBeNull();
  });
  it('is above a dialog inside a shadow root, which sends no event', async () => {
    await rig.open('/simple.html');
    await rig.bridge.subtitle(line);
    await rig.eval(`(() => { const h = document.createElement('div'); document.body.append(h); const r = h.attachShadow({ mode: 'open' }); r.innerHTML = '<style>dialog::backdrop{background:#fff}</style><dialog>影子弹窗</dialog>'; r.querySelector('dialog').showModal(); })()`);
    await sleep(700);
    expect(subtitle(await rig.picture())).not.toBeNull();
  });
  it('lets clicks through', async () => {
    await rig.open('/simple.html');
    await rig.eval(`(() => { const b = document.createElement('button'); b.id = 'under'; b.style.cssText = 'position:fixed;left:0;right:0;bottom:0;height:160px'; b.onclick = () => { window.got = true; }; document.body.append(b); })()`);
    await rig.bridge.subtitle(line);
    await sleep(300);
    const b = subtitle(await rig.picture())!;
    await rig.personClick(b.x + b.w / 2, b.y + b.h / 2);
    expect(await rig.eval('window.got')).toBe(true);
  });

  // ───────────── subtitle ─────────────
  it('has three sizes and two positions', async () => {
    await rig.open('/simple.html');
    const h: number[] = [];
    for (const size of ['small', 'medium', 'large'] as const) { await rig.bridge.subtitle('短句字幕', { size, position: 'bottom' }); await sleep(300); h.push(subtitle(await rig.picture())!.h); }
    expect(h[0]).toBeLessThan(h[1]!);
    expect(h[1]).toBeLessThan(h[2]!);
    await rig.bridge.subtitle('短句字幕', { size: 'large', position: 'top' });
    await sleep(300);
    const p = await rig.picture();
    expect(subtitle(p, 'top')).not.toBeNull();
    expect(subtitle(p)).toBeNull();
  });
  it('never takes more than two lines; longer text goes on in parts', async () => {
    await rig.open('/simple.html');
    await rig.bridge.subtitle('一行', { size: 'large', position: 'bottom' });
    await sleep(300);
    const one = subtitle(await rig.picture())!.h;
    const long = '第一部分讲的是计划员每天早上最关心的事情，也就是哪些订单可以开工，哪些还在等料；第二部分讲的是车间收到任务以后怎么报工，数量、工时和不良品都在这一个页面里录入；第三部分讲质量追溯。';
    await rig.bridge.subtitle(long, { size: 'large', position: 'bottom' });
    await sleep(350);
    const first = await rig.shot('subtitle-two-lines');
    const b = subtitle(first)!;
    expect(b.h).toBeGreaterThan(one * 1.4);
    expect(b.h).toBeLessThan(one * 2.2);
    expect(b.w).toBeLessThan(W * 0.87);
    expect(b.w - boxOf(first, white, b, 2)!.w, 'no wider than its text and the padding').toBeLessThan(110);
    let changed = false;
    for (let i = 0; i < 60 && !changed; i++) { await sleep(250); const p = await rig.picture(); const n = subtitle(p); changed = !n || Math.abs(n.w - b.w) > 3 || Math.abs(p.share(b.x, b.y, b.w, b.h, white) - first.share(b.x, b.y, b.w, b.h, white)) > 0.004; }
    expect(changed, 'the next part').toBe(true);
  }, 60_000);
  it('makes room for the element that is being used', async () => {
    await rig.open('/simple.html');
    await rig.eval(`(() => { const b = document.createElement('button'); b.id = 'low'; b.textContent = '底部按钮'; b.style.cssText = 'position:fixed;left:40%;width:20%;bottom:5vh;height:60px;background:#fff'; document.body.append(b); })()`);
    await rig.bridge.subtitle(line);
    await rig.bridge.highlight({ css: '#low' });
    await sleep(400);
    const p = await rig.shot('subtitle-dodges');
    expect(subtitle(p, 'top')).not.toBeNull();
    expect(p.share(...(Object.values(await rect('#low')) as [number, number, number, number]), dark)).toBeLessThan(0.1);
    await rig.bridge.highlight(null);
    await sleep(400);
    expect(subtitle(await rig.picture())).not.toBeNull();
  });

  // ───────────── cursor ─────────────
  it('moves the drawn cursor along a path to the element', async () => {
    await rig.open('/misc.html');
    await rig.bridge.act({ do: 'hover', target: { css: 'section' } }, { animate: false });
    const r = await rect('#hov');
    const t = Date.now();
    const moving = rig.bridge.act({ do: 'hover', target: { css: '#hov' } });
    await moving;
    expect(Date.now() - t).toBeGreaterThan(250);
    await sleep(300);
    const p = await rig.shot('cursor');
    const x = r.x + r.w / 2, y = r.y + r.h / 2;
    // body of the arrow just below and right of the point
    expect(boxOf(p, (a, b, c) => a < 60 && b < 140 && c < 150, { x: x - 6, y: y - 6, w: 40, h: 40 }, 3)).not.toBeNull();
  });
  it('shows a ripple where it clicks', async () => {
    await rig.open('/simple.html');
    await rig.eval(`document.body.innerHTML = '<div id="pad" role="button" tabindex="0" style="position:fixed;left:300px;top:200px;width:300px;height:200px;background:#fff">空白</div>'`);
    let seen = 0;
    await rig.person(async (send) => {
      let end = Infinity;
      const done = rig.bridge.act({ do: 'click', target: { css: '#pad' } }, { animate: false }).then(() => { end = Date.now() + 700; });
      while (Date.now() < end) { const p = decodePng(Buffer.from((await send('Page.captureScreenshot', { format: 'png', clip: { x: 300, y: 200, width: 300, height: 200, scale: 1 } }) as { data: string }).data, 'base64')); seen = Math.max(seen, p.share(0, 0, 300, 200, (r, g, b) => r > 220 && b < 200 && g < 235)); }
      await done;
    });
    expect(seen).toBeGreaterThan(0.002);
  });

  // ───────────── highlight ─────────────
  it('draws a ring around the element and follows it', async () => {
    await rig.open('/element.html');
    await rig.bridge.subtitle(line);
    expect(await rig.bridge.highlight({ css: '#state' }, { caption: '查询条件会原样带到导出文件里' })).toBe(true);
    await sleep(700);
    await ringAround('#state');
    const r = await rect('#state'), p = await rig.shot('ring');
    // the caption sits beside the element
    const cap = boxOf(p, teal, undefined, 12)!;
    expect(cap).not.toBeNull();
    expect(cap.y >= r.y + r.h || cap.y + cap.h <= r.y || cap.x >= r.x + r.w || cap.x + cap.w <= r.x).toBe(true);
    // scrolling inside a scroll container
    await rig.eval(`document.getElementById('main').scrollTop = 90`);
    await ringAround('#state');
    // moving by itself
    await rig.eval(`document.getElementById('state').animate([{ transform: 'none' }, { transform: 'translate(0, 40px)' }], { duration: 300, fill: 'forwards' })`);
    await sleep(600);
    await ringAround('#state');
    // gone with the element
    await rig.eval(`document.getElementById('state').remove()`);
    await sleep(500);
    expect(boxOf(await rig.picture(), amber, { x: 200, y: 100, w: W - 200, h: H - 100 }, 30)).toBeNull();
  });
  it('puts the ring away while a drawer lies on top of the element, not when the element is in the drawer', async () => {
    await rig.open('/element.html');
    await rig.bridge.highlight({ css: '.el-table' }, { caption: '进行中的工单' });
    await sleep(700);
    const lines = async () => (await rig.picture()).share(0, 0, W, H, amber);
    const before = await lines(); expect(before).toBeGreaterThan(0.001);
    await click({ role: 'button', name: '打开抽屉' }); await sleep(900);
    expect(await lines()).toBeLessThan(before / 10);
    await rig.bridge.highlight({ css: '.el-drawer .el-button' }); await sleep(700); await ringAround('.el-drawer .el-button');
    await rig.bridge.highlight({ css: '.el-table' }); await click({ css: '.el-drawer__close-btn' }); await sleep(900);
    expect(await lines()).toBeGreaterThan(before / 2);
  });
  it('spotlight darkens everything but the element', async () => {
    await rig.open('/element.html');
    await rig.bridge.highlight({ css: '.el-table' }, { style: 'spotlight', caption: '进行中的工单，数量和状态实时更新' });
    await sleep(700);
    const p = await rig.shot('spotlight');
    const r = await rect('.el-table');
    expect(p.share(r.x + 4, r.y + 60, r.w - 8, Math.min(H, r.y + r.h) - r.y - 70, white)).toBeGreaterThan(0.6);
    expect(p.share(0, 0, 180, H, (a) => a < 130)).toBeGreaterThan(0.95);
  });
  it('rings an element inside a frame', async () => {
    await rig.open('/frames.html');
    expect(await rig.bridge.highlight({ role: 'button', name: '内嵌按钮', within: { css: '#cross' } } as Target, { caption: '这里是内嵌页面' })).toBe(true);
    await sleep(700);
    const f = await rect('#cross');
    const p = await rig.shot('ring-frame');
    const b = boxOf(p, amber, undefined, 8)!;
    expect(b.x).toBeGreaterThan(f.x);
    expect(b.x + b.w).toBeLessThan(f.x + f.w);
    const before = b.y;
    await rig.eval('scrollTo(0, 60)');
    await sleep(500);
    expect(Math.abs(boxOf(await rig.picture(), amber, undefined, 8)!.y - (before - 60))).toBeLessThan(3);
  });
  it('says so when there is nothing to highlight', async () => {
    await rig.open('/simple.html');
    expect(await rig.bridge.highlight({ text: '没有这个内容' })).toBe(false);
  });

  // ───────────── cards ─────────────
  it('shows question, answer, notice and task cards', async () => {
    await rig.open('/element.html');
    await rig.bridge.subtitle(line);
    await rig.bridge.card({ kind: 'question', title: '报工以后还能修改数量吗？' });
    await sleep(500);
    let p = await rig.shot('card-question');
    expect(p.share(W * 0.4, H * 0.1, W * 0.2, 60, white)).toBeGreaterThan(0.4);
    await rig.bridge.card({ kind: 'answer', title: '报工以后还能修改数量吗？', body: '可以。班组长在当班结束前可以直接修改，系统会留下修改记录；\n跨班以后需要车间主任审批，审批通过后数量和工时一起更新。\n\n已经入库的工单要先做退库，再改数量。', sources: ['《车间操作手册》第 4 章 报工与更正，第 32 页', '实施知识库 / 常见问题 / 报工更正'] });
    await sleep(500);
    p = await rig.shot('card-answer');
    expect(p.share(W * 0.2, H * 0.4, W * 0.6, H * 0.15, white)).toBeGreaterThan(0.7);
    expect(subtitle(p), 'subtitle beside the answer').not.toBeNull();
    await rig.bridge.card({ kind: 'notice', title: '网络有些慢', body: '正在重新连接演示系统，请稍等。' });
    await sleep(500);
    await rig.shot('card-notice');
    await rig.bridge.card({ kind: 'task', title: '请扫一次工单条码', body: '扫码枪对准屏幕左侧的条码，扫到以后会自动进入下一步。' });
    await sleep(500);
    p = await rig.shot('card-task');
    expect(p.share(W * 0.7, H * 0.75, W * 0.27, H * 0.15, white)).toBeGreaterThan(0.5);
    await rig.bridge.card(null);
    await sleep(500);
    expect(boxOf(await rig.picture(), teal, { x: W * 0.5, y: H * 0.5, w: W * 0.5, h: H * 0.5 })).toBeNull();
  });
  it('a long answer still fits', async () => {
    await rig.open('/element.html');
    await rig.bridge.card({ kind: 'answer', title: '成本是怎么核算的？', body: '系统按工单归集材料、人工和制造费用。材料按实际领用量计价，支持移动加权和先进先出；人工按报工工时乘以班组费率；制造费用按机台工时分摊。月底关账时自动生成差异分析。'.repeat(4), sources: ['《成本核算说明》第 2 节'] });
    await sleep(500);
    const p = await rig.shot('card-answer-long');
    expect(p.share(W * 0.2, 4, W * 0.6, H * 0.04, white)).toBeLessThan(0.05);
    expect(p.share(W * 0.2, H * 0.96, W * 0.6, H * 0.035, white)).toBeLessThan(0.05);
  });
  it('shows a picture almost full screen, also where the page forbids foreign images', async () => {
    await rig.open('/element.html');
    const jpeg = await rig.bridge.screenshot();
    await rig.open('/csp.html');
    await rig.bridge.card({ kind: 'image', title: '生产看板（示例画面）', image: `data:image/jpeg;base64,${Buffer.from(jpeg).toString('base64')}` });
    await sleep(700);
    const p = await rig.shot('card-image');
    const b = boxOf(p, (r, g, bl) => r > 200 && g > 200 && bl > 200, { x: 0, y: 0, w: W, h: H * 0.88 }, 60)!;
    expect(b.w).toBeGreaterThan(W * 0.78);
    expect(b.h).toBeGreaterThan(H * 0.72);
  });

  // ───────────── staying there ─────────────
  it('comes back after navigation, route changes and pages that rewrite themselves', async () => {
    await rig.open('/simple.html');
    await rig.bridge.subtitle(line);
    const there = async (what: string) => { await until(async () => !!subtitle(await rig.picture()), 2500, `the subtitle after ${what}`); };
    await rig.open('/spa.html');
    await there('navigation');
    await click({ text: '工单' });
    await there('a route change');
    await rig.open('/body.html');
    await there('navigation');
    await click({ text: '换掉 body' });
    await there('a new body');
    await click({ text: '新按钮', exact: true });
    await click({ text: '清空 html' });
    await there('an emptied document');
    await click({ text: '重新写入' });
    await there('document.write');
    await click({ text: '写入的按钮' });
    expect(await rig.eval('document.querySelector("button").textContent')).toBe('写入后点过');
    await rig.eval('location.reload()');
    await sleep(500);
    await there('a reload');
  });
  it('works under a strict content security policy', async () => {
    await rig.open('/csp.html');
    await rig.bridge.subtitle(line);
    await rig.bridge.highlight({ css: '#b' }, { caption: '提交按钮' });
    await sleep(500);
    const p = await rig.shot('csp');
    expect(subtitle(p)).not.toBeNull();
    await ringAround('#b', 0.45); // a small button, and the rounded corners count
  });
  it('page styles do not reach it', async () => {
    await rig.open('/simple.html');
    await rig.bridge.subtitle(line);
    await sleep(300);
    const a = subtitle(await rig.picture())!;
    await rig.eval(`(() => { const s = document.createElement('style'); s.textContent = '* { display: none; font-size: 80px !important; transform: rotate(9deg) } html { display: block } html > * { opacity: 0 !important; left: 300px }'; document.head.append(s); })()`);
    await sleep(300);
    const b = subtitle(await rig.picture());
    expect(b).not.toBeNull();
    expect(Math.abs(b!.x - a.x) + Math.abs(b!.w - a.w) + Math.abs(b!.y - a.y)).toBeLessThan(6);
  });
  it('keeps still for people who asked for less motion', async () => {
    await rig.open('/misc.html');
    await rig.person(async (send) => {
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await rig.bridge.act({ do: 'hover', target: { css: 'section' } }, { animate: false });
      const t = Date.now();
      await rig.bridge.act({ do: 'hover', target: { css: '#hov' } });
      // the same way takes about 700 ms with motion; the drawn cursor may not be seen travelling
      expect(Date.now() - t).toBeLessThan(600);
      await rig.bridge.subtitle('不带动画');
      expect(subtitle(await rig.picture())).not.toBeNull();
      await send('Emulation.setEmulatedMedia', { features: [] });
    });
  });
  it('clearOverlay leaves the page as it was', async () => {
    await rig.open('/misc.html');
    const before = await rig.eval<string>('document.documentElement.outerHTML');
    await rig.bridge.subtitle(line);
    await rig.bridge.card({ kind: 'notice', title: '提示' });
    await rig.bridge.highlight({ css: '#hov' });
    await sleep(300);
    await rig.bridge.clearOverlay();
    await until(() => rig.eval<boolean>(`!${HOST}`), 2500, 'the overlay to go');
    expect(await rig.eval('document.documentElement.outerHTML')).toBe(before);
  });
});
