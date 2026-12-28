// Putting a finished file (or folder) in the place of the old one. On Windows this is refused for a moment when a virus scanner, the search
// index or a backup has either of the two open, so it is tried again for about a third of a second before it counts as an error.
import { renameSync } from 'node:fs';
import { rename } from 'node:fs/promises';

const WAITS = [5, 10, 20, 40, 80, 160];
const busy = (e: unknown) => ['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException)?.code ?? '');

export async function replaceFile(from: string, to: string, move: (a: string, b: string) => Promise<void> = rename) {
  for (let i = 0; ; i++) try { return await move(from, to); } catch (e) { if (!busy(e) || i >= WAITS.length) throw e; await new Promise((r) => setTimeout(r, WAITS[i])); }
}
export function replaceFileSync(from: string, to: string, move: (a: string, b: string) => void = renameSync) {
  for (let i = 0; ; i++) try { return move(from, to); } catch (e) { if (!busy(e) || i >= WAITS.length) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, WAITS[i]); }
}
