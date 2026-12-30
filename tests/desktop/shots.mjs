// Starts the built client with a data folder of its own and takes a picture of every page.
//   node tests/desktop/shots.mjs <data folder> <picture folder> [page …]
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url))), [data, out, ...only] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
export async function launch(dir, env = {}) {
  const app = await _electron.launch({ args: [join(root, 'apps/desktop')], cwd: join(root, 'apps/desktop'), env: { ...process.env, SMARTPRESALES_DATA: resolve(dir), SMARTPRESALES_DEV: '1', ...env }, timeout: 15000 });
  app.process().stdout.on('data', (b) => process.stdout.write('[main] ' + b)); app.process().stderr.on('data', (b) => { const s = String(b); if (!/GPU|gpu|gles|DevTools|cache/.test(s)) process.stdout.write('[err] ' + s); });
  const win = await app.firstWindow(); win.on('pageerror', (e) => console.log('[page error]', e.message)); win.on('console', (m) => { if (m.type() === 'error') console.log('[console]', m.text().slice(0, 300)); });
  await win.waitForSelector('.shell', { timeout: 15000 });
  return { app, win };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { app, win } = await launch(data), shot = async (n) => { if (!only.length || only.includes(n)) { await win.waitForTimeout(350); if (n === 'set-packs') await win.getByText('正在读取').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {}); await win.screenshot({ path: join(out, n + '.png') }); } };
  await win.setViewportSize({ width: 1360, height: 860 }).catch(() => {});
  if (await win.locator('.veil').count()) { await shot('welcome'); await win.getByText('跳过，直接进入').click(); await win.waitForSelector('.veil', { state: 'detached' }); }
  for (const [name, title] of [['demo', '演示'], ['scripts', '脚本'], ['knowledge', '知识库'], ['delivery', '实施'], ['records', '记录'], ['publish', '发布']]) { await win.locator('.side nav button', { hasText: title }).click(); await shot(name); }
  await win.locator('.side nav button', { hasText: '设置' }).click();
  for (const [name, title] of [['set-models', '模型服务'], ['set-uses', '用途分配'], ['set-voice', '语音'], ['set-offline', '离线模型'], ['set-packs', '产品包'], ['set-browser', '浏览器'], ['set-general', '演示与快捷键'], ['set-about', '关于']]) { await win.locator('.body > nav button', { hasText: title }).first().click(); await shot(name); }
  await app.close(); console.log('done');
}
