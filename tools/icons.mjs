// Draws every icon from apps/desktop/build/icon.svg:  node tools/icons.mjs
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const at = (p) => fileURLToPath(new URL('../' + p, import.meta.url)), full = readFileSync(at('apps/desktop/build/icon.svg'), 'utf8');
// below 48 px the sound waves turn to mush: leave them out and let the cell and the pointer fill the tile
const small = full.replace(/<path class="wave"[^>]*>/, '').replace(/(<rect [^>]*>)([\s\S]*)<\/svg>/, '$1<g transform="translate(-68 -70) scale(1.24)">$2</g></svg>');
if (small.includes('class="wave"') || !small.includes('scale(1.24)')) throw new Error('icon.svg changed shape: check the small version');
const browser = await chromium.launch({ channel: 'chrome' }), page = await browser.newPage({ viewport: { width: 600, height: 600 } });
mkdirSync(at('packages/extension/icons'), { recursive: true });
for (const [size, file] of [[512, 'apps/desktop/build/icon.png'], ...[16, 32, 48, 128].map((s) => [s, `packages/extension/icons/${s}.png`])]) {
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${size < 48 ? small : full}`);
  writeFileSync(at(file), await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } }));
}
for (const app of ['site', 'team']) copyFileSync(at('apps/desktop/build/icon.svg'), at(`apps/${app}/public/icon.svg`));
await browser.close(); console.log('ok');
