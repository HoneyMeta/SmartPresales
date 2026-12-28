import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { replaceFile, replaceFileSync } from '../src/files.js';

const dir = mkdtempSync(join(tmpdir(), 'sp-files-')), old = join(dir, 'a.json'), fresh = join(dir, 'a.json.tmp');
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const refuse = (times: number, code: string) => { let n = 0; return { get n() { return n; }, move: () => { if (n++ < times) throw Object.assign(new Error(code), { code }); } }; };

describe('putting a new file in the place of the old one', () => {
  it('replaces the content', async () => {
    writeFileSync(old, '1'); writeFileSync(fresh, '2'); replaceFileSync(fresh, old); expect(readFileSync(old, 'utf8')).toBe('2');
    writeFileSync(fresh, '3'); await replaceFile(fresh, old); expect(readFileSync(old, 'utf8')).toBe('3');
  });
  it('tries again while something else has the file open', async () => {
    const a = refuse(3, 'EPERM'), b = refuse(3, 'EBUSY');
    replaceFileSync('x', 'y', a.move); await replaceFile('x', 'y', async () => b.move());
    expect([a.n, b.n]).toEqual([4, 4]);
  });
  it('gives up in the end, and at once when it is another error', async () => {
    const a = refuse(99, 'EACCES'), b = refuse(99, 'ENOENT');
    expect(() => replaceFileSync('x', 'y', a.move)).toThrow('EACCES'); await expect(replaceFile('x', 'y', async () => b.move())).rejects.toThrow('ENOENT');
    expect([a.n, b.n]).toEqual([7, 1]);
  });
});
