// Repeats the key flows of a demo and counts what goes wrong. Not part of the test run:
//   node packages/core/test/browser/soak.ts [managed|extension] [rounds] [--fast]
import { parseArgs } from 'node:util';
import type { Action, Target } from '../../src/pack/schema.ts';
import { Rig, type RigMode, sleep, until } from './rig.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { fast: { type: 'boolean', default: false } } });
const mode = (positionals[0] ?? 'managed') as RigMode, rounds = Number(positionals[1] ?? 20);
const rig = new Rig(mode);
let steps = 0;
const failed: string[] = [], spent = new Map<string, number[]>();

async function step(name: string, run: () => Promise<unknown>) {
  steps++;
  const t = Date.now();
  try {
    const r = await run();
    if (r === false) throw new Error('unexpected result');
    if (r && typeof r === 'object' && 'ok' in r && !r.ok) throw new Error(JSON.stringify(r));
    spent.set(name, [...(spent.get(name) ?? []), Date.now() - t]);
  } catch (e) { failed.push(`round ${round}, ${name}: ${(e as Error).message}`); console.log('✗', failed.at(-1)); }
}
let round = 0;
const act = (a: Action) => rig.bridge.act(a, { animate: !values.fast });
const click = (target: Target) => act({ do: 'click', target });
const is = async (expr: string, wanted: unknown) => { const got = await rig.eval(expr); if (JSON.stringify(got) !== JSON.stringify(wanted)) throw new Error(`${expr} is ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`); };

await rig.start();
const began = Date.now();
try {
  for (round = 1; round <= rounds; round++) {
    const b = rig.bridge, name = `端盖 ${round}`, line = ['一号线', '十一号线', '包装线'][round % 3]!;
    await step('open the business page', () => rig.open('/element.html'));
    await step('subtitle', () => b.subtitle(`第 ${round} 轮：先看工单列表，再新增一张工单。`));
    await step('ring around the table', () => b.highlight({ css: '.el-table' }, { caption: '进行中的工单' }));
    await b.highlight(null);
    await step('open the dialog', () => click({ role: 'button', name: '新增工单' }));
    await step('type in the dialog', () => act({ do: 'type', target: { label: '产品名称' }, text: name, clear: true }));
    await step('select in the dialog', () => act({ do: 'select', target: { label: '目标产线' }, option: line }));
    await step('save', () => click({ role: 'button', name: '确定', within: { role: 'dialog' } }));
    await step('saved as typed', () => is('window.app.last', `保存 ${name}/${line}`));
    await step('search field', () => act({ do: 'type', target: { placeholder: '请输入工单号' }, text: `WO-${round}`, clear: true }));
    await step('virtual list', () => act({ do: 'select', target: { label: '物料' }, option: `物料-${String(round * 37).padStart(4, '0')}` }));
    await step('date', () => act({ do: 'type', target: { label: '计划日期' }, text: '2026-03-08', enter: true }));
    await step('fields as set', () => is('[window.app.q.no, window.app.q.item, window.app.q.date]', [`WO-${round}`, `M${round * 37}`, '2026-03-08']));
    const own = await rig.eval('[innerWidth, innerHeight]'), sizes = new Set<string>();
    await step('film', () => b.startCapture((f) => sizes.add(`${f.width}×${f.height}`), { width: 1280, height: 720 }));
    await step('row button', () => click({ role: 'button', name: '报工', within: { role: 'row', name: 'WO-1005' } }));
    await step('the right row', () => is('window.app.last', '报工 WO-1005'));
    await step('stop filming', () => b.stopCapture());
    await step('every frame filled, the page as it was', async () => { if ([...sizes].join() !== '1280×720') throw new Error([...sizes].join()); await is('[innerWidth, innerHeight]', own); });
    await step('message box', () => click({ role: 'button', name: '删除' }));
    await step('close it', () => act({ do: 'closeDialogs' }));
    await step('cancelled, not confirmed', () => is('window.app.last', '取消删除'));
    await step('snapshot', async () => (await b.snapshot()).tree.includes('WO-1005'));
    await step('screenshot', async () => (await b.screenshot()).length > 10_000);
    await step('card', async () => { await b.card({ kind: 'question', title: '能导出吗？' }); await b.card(null); });

    await step('go to another page', () => act({ do: 'goto', url: '/misc.html' }));
    await step('plain click', () => click({ text: '普通按钮' }));
    await step('hover menu', () => act({ do: 'hover', target: { css: '#menu' } }));
    await step('menu entry', () => click({ text: '菜单项' }));
    await step('fetch', async () => { const r = await act({ do: 'fetch', url: '/api/orders', save: { no: 'items.0.id' } }); return r.vars?.no === 'WO-2026-001'; });
    await step('native select', () => act({ do: 'select', target: { label: '原生下拉' }, option: '香蕉' }));
    await step('link to a new tab', () => click({ text: '新标签页打开' }));
    await step('the new tab is the demo tab', () => until(() => b.status().tab?.title === '简单页面', 3000));
    await step('works there', () => click({ text: '点我' }));
    await step('close it, back to the page before', async () => { await rig.chrome.cdp.send('Target.closeTarget', { targetId: await rig.pageTarget() }); await until(() => b.status().tab?.title === '杂项测试', 3000); });
    if (round % 5 === 0) await step('worker stopped', () => rig.restartWorker());
    await step('frames', () => act({ do: 'goto', url: '/frames.html' }));
    await step('button in a foreign frame', () => click({ role: 'button', name: '内嵌按钮', within: { css: '#cross' } } as Target));
    await step('it was pressed', () => until(() => rig.eval<boolean>('heard.some((d) => d.hello)'), 1000));
    console.log(`round ${round}: ${failed.length} of ${steps} steps failed, ${Math.round((Date.now() - began) / 1000)} s`);
    await sleep(100);
  }
} finally { await rig.close(); }
const all = [...spent].map(([k, v]) => { const s = v.toSorted((a, b) => a - b); return `${k}: ${s[s.length >> 1]} / ${s.at(-1)}`; });
console.log(`${mode}: ${rounds} rounds, ${steps} steps, ${failed.length} failed (${(failed.length / steps * 100).toFixed(2)} %)\nmedian / longest in ms\n  ${all.join('\n  ')}`);
if (failed.length) { console.log(failed.join('\n')); process.exitCode = 1; }
