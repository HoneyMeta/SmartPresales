// Files that cannot live inside a bundle or an asar archive. In development they are found through node_modules; the packaged
// desktop app tells us where it unpacked them.
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { dirname } from 'node:path';

let vecPath: string | undefined;
let pdfDir: string | undefined;

/** Path of the sqlite-vec library (vec0.dll). In a packaged app: …/resources/app.asar.unpacked/node_modules/sqlite-vec-windows-x64/vec0.dll */
export function setVecExtensionPath(path: string | undefined): void { vecPath = path; }
/** Folder of the pdfjs-dist package; its cmaps/ and standard_fonts/ are needed for PDFs without embedded Chinese fonts. */
export function setPdfjsDir(dir: string | undefined): void { pdfDir = dir; }

/** SQLite loads the library with the operating system's loader, which cannot see into app.asar. */
const unpacked = (p: string): string => { const q = p.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2'); return q !== p && existsSync(q) ? q : p; };

export function vecExtensionPath(): string {
  if (vecPath) return vecPath;
  const req = createRequire(import.meta.url);
  return unpacked((req('sqlite-vec') as { getLoadablePath(): string }).getLoadablePath());
}
export function pdfjsDir(): string | undefined {
  if (pdfDir) return pdfDir;
  try { return dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')); } catch { return undefined; }
}
