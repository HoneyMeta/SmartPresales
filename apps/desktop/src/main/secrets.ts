// Keys and passwords by name, in plain form only while the program runs (store.ts writes them encrypted).
// Model keys belong to the person signed in, so two colleagues on one computer never spend each other's money; the rest belongs to the computer.
import { redact, splitKeys } from '@smartpresales/core/llm/client';

const PERSONAL = /^provider:/, INTERNAL = /^team:/;
/** whose keys lie on the computer without a name, since that person left the team */
const OWNER = 'team:owner';

export class Secrets {
  readonly all: Record<string, string>; private who = '';
  constructor(all: Record<string, string> = {}) { this.all = all; }
  private at(name: string) { return this.who && PERSONAL.test(name) ? `${this.who}/${name}` : name; }
  get(name: string) { return this.all[this.at(name)] ?? ''; }
  set(name: string, value: string) { if (value) this.all[this.at(name)] = value; else delete this.all[this.at(name)]; }
  /** Somebody signs in ('' = nobody). Keys entered before there was a team go to the first who does, those of somebody who left only to that person.
   *  True: something was moved. */
  use(who: string) {
    this.who = who; const owner = this.all[OWNER]; if (!who || (owner && owner !== who)) return false;
    delete this.all[OWNER]; return this.move('', `${who}/`) || !!owner;
  }
  /** Back to working without a team: this person's keys stay with the computer. */
  release(who: string) {
    if (this.who === who) this.who = '';
    const owner = this.all[OWNER]; if (owner && owner !== who) this.move('', `${owner}/`);
    this.all[OWNER] = who; this.move(`${who}/`, ''); return true;
  }
  private move(from: string, to: string) {
    let moved = false;
    for (const [k, v] of Object.entries(this.all)) {
      if (!k.startsWith(from) || !PERSONAL.test(k.slice(from.length))) continue;
      const name = to + k.slice(from.length); if (!(name in this.all)) this.all[name] = v;
      delete this.all[k]; moved = true;
    }
    return moved;
  }
  /** For the window: which secrets exist and how they end, never the value. */
  hints(): Record<string, string[]> {
    const mine = this.who ? `${this.who}/` : '', out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(this.all)) {
      const own = !!mine && k.startsWith(mine), name = own ? k.slice(mine.length) : k;
      // the program's own, somebody else's, or one from before there was a team
      if (INTERNAL.test(name) || name.includes('/') || (mine && !own && PERSONAL.test(name))) continue;
      out[name] = PERSONAL.test(name) ? splitKeys(v).map((x) => (x.length > 8 ? x.slice(-4) : '')) : [''];
    }
    return out;
  }
  /** Text with every stored key blanked, for logs and error messages. */
  clean(text: string) { return redact(text, Object.entries(this.all).flatMap(([k, v]) => (INTERNAL.test(k) ? tokenOf(v) : splitKeys(v)))); }
}
const tokenOf = (v: string) => { const t = /"token":"([\w-]+)"/.exec(v)?.[1]; return t ? [t] : []; };
