// Draws docs/images/banner-zh.gif and banner-en.gif from banner.html: FFMPEG=<ffmpeg> node tools/banner/render.mjs
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '../..');
const { chromium } = createRequire(join(root, 'apps/desktop/package.json'))('playwright');
const browser = await chromium.launch({ channel: 'chrome' }), page = await browser.newPage({ viewport: { width: 1280, height: 480 } });
for (const lang of ['zh', 'en']) {
  const dir = mkdtempSync(join(tmpdir(), 'banner-')), list = [], name = (f) => f.replaceAll('\\', '/');
  await page.goto(`${pathToFileURL(join(here, 'banner.html'))}?lang=${lang}`); await page.waitForTimeout(400);
  const { loop, fade, starts } = await page.evaluate(() => ({ loop: window.LOOP, fade: window.FADE, starts: window.STARTS }));
  // quick while the picture changes, slow while only the little bars move
  for (let t = 0; t < loop;) {
    const into = t - starts.findLast((s) => s <= t), next = [...starts, loop].find((s) => s > t), step = Math.min(into < fade ? 60 : 180, next - t), f = join(dir, `${String(list.length).padStart(3, '0')}.png`);
    await page.evaluate((x) => window.at(x), into < fade ? t + 60 : t); await page.waitForTimeout(20); await page.screenshot({ path: f }); list.push([f, step]); t += step;
  }
  writeFileSync(join(dir, 'list.txt'), list.map(([f, ms]) => `file '${name(f)}'\nduration ${ms / 1000}`).join('\n') + `\nfile '${name(list.at(-1)[0])}'\n`);
  const out = join(root, `docs/images/banner-${lang}.gif`), palette = '[0]split[a][b];[a]palettegen=max_colors=255:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle';
  const r = spawnSync(process.env.FFMPEG ?? 'ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', join(dir, 'list.txt'), '-filter_complex', palette, '-fps_mode', 'passthrough', '-loop', '0', out], { stdio: 'inherit' });
  if (r.status) throw new Error('ffmpeg failed');
  console.log(`${out} ${list.length} frames ${(statSync(out).size / 1e6).toFixed(2)} MB`); rmSync(dir, { recursive: true });
}
await browser.close();
