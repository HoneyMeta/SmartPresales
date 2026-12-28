// Log file for support: no keys (the store blanks them), at most two files of 2 MB.
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';

export class Log {
  private file: string; private clean: (s: string) => string;
  constructor(dir: string, clean: (s: string) => string) { mkdirSync(dir, { recursive: true }); this.file = join(dir, 'app.log'); this.clean = clean; }
  write = (line: string) => {
    line = this.clean(line).replace(/\/k\/[^\s"<>]+/gi, '/k/***');
    try {
      if (existsSync(this.file) && statSync(this.file).size > 2e6) renameSync(this.file, this.file + '.old');
      appendFileSync(this.file, `${new Date().toLocaleString('sv-SE')} ${this.clean(line)}\n`);
    } catch { /* logging must never be the reason something fails */ }
    if (process.env.SMARTPRESALES_DEV) console.log(line);
  };
}
