// Draws docs/images/banner-zh.jpg and banner-en.jpg from banner.html: node tools/banner/render.mjs
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '../..');
const { chromium } = createRequire(join(root, 'apps/desktop/package.json'))('playwright');
const browser = await chromium.launch({ channel: 'chrome' }), page = await browser.newPage({ viewport: { width: 1280, height: 480 }, deviceScaleFactor: 1.5 });
for (const lang of ['zh', 'en']) { await page.goto(`${pathToFileURL(join(here, 'banner.html'))}?lang=${lang}`); await page.waitForTimeout(300); await page.screenshot({ path: join(root, `docs/images/banner-${lang}.jpg`), type: 'jpeg', quality: 88 }); }
await browser.close();
