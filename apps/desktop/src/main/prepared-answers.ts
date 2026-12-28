// Which prepared answers count on this computer: the team's edition, with what was changed here by hand laid over it.
import { createHash } from 'node:crypto';
import type { QaFile } from '@smartpresales/core/pack/schema';
import type { OwnAnswers } from '../shared/settings.ts';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const byId = <T>(list: readonly T[], id: (x: T) => string) => new Map(list.map((x) => [id(x), x]));
const answer = (x: QaFile['answers'][number]) => x.id, topic = (x: QaFile['sensitive'][number]) => x.topic;
const mark = (x: unknown) => createHash('sha1').update(JSON.stringify(x)).digest('hex').slice(0, 12);

/** Marks of every wording that ever came with the program. `always`: answers that were in all of the editions so far. */
export interface Shipped { answers: Record<string, string[]>; always: string[]; topics: Record<string, string[]>; unknownReply: string[] }
/** Adds editions to what is known already. tools/earlier-answers.mjs keeps the known ones in earlier-answers.json. */
export function shippedMarks(editions: readonly QaFile[], known?: Shipped): Shipped {
  const s: Shipped = structuredClone(known ?? { answers: {}, always: editions[0]?.answers.map(answer) ?? [], topics: {}, unknownReply: [] });
  const add = (list: string[], m: string) => { if (!list.includes(m)) list.push(m); };
  for (const e of editions) {
    for (const x of e.answers) add(s.answers[x.id] ??= [], mark(x));
    for (const x of e.sensitive) add(s.topics[x.topic] ??= [], mark(x));
    add(s.unknownReply, mark(e.unknownReply)); s.always = s.always.filter((id) => e.answers.some((x) => x.id === id));
  }
  return s;
}

/** What was changed here before such changes were noted: everything whose wording never came with the program. */
export function earlierChanges(local: QaFile, shipped: Shipped): OwnAnswers {
  const mine = <T>(list: readonly T[], id: (x: T) => string, marks: Record<string, string[]>) => list.filter((x) => !marks[id(x)]?.includes(mark(x))).map(id);
  return {
    answers: mine(local.answers, answer, shipped.answers), answersGone: shipped.always.filter((id) => !local.answers.some((x) => x.id === id)),
    topics: mine(local.sensitive, topic, shipped.topics), topicsGone: [], unknownReply: !shipped.unknownReply.includes(mark(local.unknownReply)),
  };
}

/** What somebody changed here, added to what was changed before. `before` is what the page showed, `after` what was saved. */
export function noteChanges(before: QaFile, after: QaFile, own: OwnAnswers = {}): OwnAnswers {
  const diff = <T>(a: readonly T[], b: readonly T[], id: (x: T) => string, mine: string[] = [], gone: string[] = []) => {
    const was = byId(a, id), is = byId(b, id);
    const changed = [...is].filter(([k, x]) => !was.has(k) || !same(was.get(k), x)).map(([k]) => k), removed = [...was.keys()].filter((k) => !is.has(k));
    return { mine: [...new Set([...mine, ...changed])].filter((k) => !removed.includes(k)), gone: [...new Set([...gone, ...removed])].filter((k) => !is.has(k)) };
  };
  const a = diff(before.answers, after.answers, answer, own.answers, own.answersGone), s = diff(before.sensitive, after.sensitive, topic, own.topics, own.topicsGone);
  return { answers: a.mine, answersGone: a.gone, topics: s.mine, topicsGone: s.gone, unknownReply: own.unknownReply || before.unknownReply !== after.unknownReply };
}

/**
 * @param local the product pack on this computer
 * @param team  the edition from the team
 * @param own   what was changed here, see noteChanges and earlierChanges
 */
export function mergeAnswers(local: QaFile, team: QaFile, own: OwnAnswers = {}): QaFile {
  const pick = <T>(l: readonly T[], t: readonly T[], id: (x: T) => string, mine: string[] = [], gone: string[] = [], keep = false) => {
    const here = byId(l, id), there = byId(t, id);
    return [...[...there].filter(([k]) => !gone.includes(k)).map(([k, x]) => (mine.includes(k) ? here.get(k) ?? x : x)),
      ...[...here].filter(([k]) => !there.has(k) && (mine.includes(k) || keep)).map(([, x]) => x)];
  };
  return {
    answers: pick(local.answers, team.answers, answer, own.answers, own.answersGone),
    // a topic that needs care stays one, even if the team's edition no longer lists it
    sensitive: pick(local.sensitive, team.sensitive, topic, own.topics, own.topicsGone, true),
    unknownReply: own.unknownReply ? local.unknownReply : team.unknownReply,
  };
}
