import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'electron-vite';
import { teamUrl } from './src/main/team.ts';

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));
// Native modules stay outside the bundle; everything else goes in, so the installer needs no node_modules of ours.
const external = ['electron', /^@node-rs\/jieba/, 'onnxruntime-node', 'sherpa-onnx-node', 'sqlite-vec', /^node:/];
const team = process.env.SMARTPRESALES_TEAM_URL;
// SMARTPRESALES_UPDATE_URL is the folder with new versions; set to nothing, the copy never asks for one. electron-builder.yml has the same address
const updates = process.env.SMARTPRESALES_UPDATE_URL ?? 'https://dl.honeymeta.com/smartpresales/win';
if (updates && !/^https:\/\/|^http:\/\/127\.0\.0\.1(:|\/)/.test(updates)) throw new Error('SMARTPRESALES_UPDATE_URL 要用 https');
export default defineConfig({
  // SMARTPRESALES_TEAM_URL at build time makes a company's own copy: it only works after signing in to that team server
  main: { define: { __TEAM_URL__: JSON.stringify(team ? teamUrl(team) : ''), __UPDATE_FEED__: JSON.stringify(updates) }, resolve: { alias: { unzipper: at('../../tools/not-used.cjs') } }, build: { externalizeDeps: false, outDir: 'out/main', target: 'node24', rollupOptions: { external, input: { index: at('src/main/index.ts'), 'speech-worker': at('../../packages/core/src/workers/speech-worker.ts'), 'embed-worker': at('../../packages/core/src/workers/embed-worker.ts') }, output: { format: 'es', entryFileNames: '[name].js', chunkFileNames: 'chunks/[name]-[hash].js' } } } },
  preload: { build: { externalizeDeps: false, outDir: 'out/preload', rollupOptions: { external: ['electron'], input: { index: at('src/preload/index.ts'), encoder: at('src/preload/encoder.ts') }, output: { format: 'cjs', entryFileNames: '[name].cjs' } } } },
  renderer: { root: at('src/renderer'), plugins: [vue()], build: { outDir: at('out/renderer'), target: 'chrome146', chunkSizeWarningLimit: 2500, rollupOptions: { input: { index: at('src/renderer/index.html'), bar: at('src/renderer/bar.html'), encoder: at('src/renderer/encoder.html') } } } },
});
