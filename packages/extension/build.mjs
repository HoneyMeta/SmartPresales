// Builds the unpacked extension into dist/. `--zip` additionally writes smartpresales-extension-<version>.zip next to it,
// `--watch` rebuilds on change.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { zipSync, zlibSync } from 'fflate';

const root = path.dirname(fileURLToPath(import.meta.url));
const at = (...p) => path.join(root, ...p);
const { version } = JSON.parse(fs.readFileSync(at('package.json'), 'utf8'));
const dist = at('dist');

// Written into place instead of deleting dist first: a Chrome that has the folder loaded must never see it empty.
fs.mkdirSync(path.join(dist, 'icons'), { recursive: true });

const options = {
  bundle: true, target: 'chrome125', charset: 'utf8', legalComments: 'none', logLevel: 'warning',
  minify: !process.argv.includes('--watch') && !process.argv.includes('--dev'),
  absWorkingDir: root, outdir: dist,
};
const builds = [
  { ...options, format: 'esm', entryPoints: { background: 'src/background/index.ts' } },
  { ...options, format: 'iife', entryPoints: { content: 'src/content/index.ts', popup: 'src/popup/popup.ts', ready: 'src/popup/ready.ts' } },
];

const manifest = JSON.parse(fs.readFileSync(at('src/manifest.json'), 'utf8'));
manifest.version = version.replace(/[^\d.].*$/, '');
fs.writeFileSync(path.join(dist, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
for (const f of ['popup.html', 'ready.html', 'anchor.html', 'ui.css']) fs.copyFileSync(at('src/popup', f), path.join(dist, f));
for (const size of [16, 32, 48, 128]) {
  const own = at('icons', `${size}.png`);
  if (fs.existsSync(own)) fs.copyFileSync(own, path.join(dist, 'icons', `${size}.png`));
  else fs.writeFileSync(path.join(dist, 'icons', `${size}.png`), placeholder(size));
}

if (process.argv.includes('--watch')) {
  for (const b of builds) await (await esbuild.context(b)).watch();
  console.log('watching…');
} else {
  await Promise.all(builds.map((b) => esbuild.build(b)));
  if (process.argv.includes('--zip')) {
    const files = {};
    for (const f of fs.readdirSync(dist, { recursive: true, withFileTypes: true })) {
      if (!f.isFile()) continue;
      const full = path.join(f.parentPath, f.name);
      files[path.relative(dist, full).replaceAll('\\', '/')] = new Uint8Array(fs.readFileSync(full));
    }
    fs.writeFileSync(at(`smartpresales-extension-${manifest.version}.zip`), zipSync(files, { level: 9 }));
  }
  console.log(`extension ${manifest.version} → ${dist}`);
}

/** Stand-in until icons/<size>.png exist: a rounded teal square with a white play triangle. */
function placeholder(size) {
  const px = new Uint8Array(size * (size * 4 + 1));
  const N = 4; // samples per pixel and axis
  const inside = (x, y) => {
    const r = 0.22, dx = Math.max(r - x, x - (1 - r), 0), dy = Math.max(r - y, y - (1 - r), 0);
    return dx * dx + dy * dy <= r * r;
  };
  const play = (x, y) => x > 0.36 && x < 0.74 && Math.abs(y - 0.5) < (0.74 - x) * 0.62;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let a = 0, w = 0;
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const u = (x + (i + 0.5) / N) / size, v = (y + (j + 0.5) / N) / size;
      if (inside(u, v)) { a++; if (play(u, v)) w++; }
    }
    const o = y * (size * 4 + 1) + 1 + x * 4, k = a ? w / a : 0;
    [0x00, 0x6e, 0x78].forEach((c, i) => { px[o + i] = Math.round(c + (255 - c) * k); });
    px[o + 3] = Math.round((a / (N * N)) * 255);
  }
  const crc = (b) => { let c = ~0; for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
  const chunk = (type, data) => {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); b.set(data, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + data.length)), 8 + data.length);
    return b;
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', zlibSync(px, { level: 9 })), chunk('IEND', new Uint8Array())]);
}
