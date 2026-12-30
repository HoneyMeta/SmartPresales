// What a script will say, known before the demo: used to generate the voice in advance and to pick the clips for a recording.
import { allSteps, type DemoScript, type Pack } from '../pack/schema.ts';
import { speakable } from '../rag/answer/verify.ts';
import { splitSentences } from '../rag/text.ts';
import { FILLERS, narration } from './player.ts';

/** Values looked up during the demo cannot be spoken in advance. */
const fixed = (texts: string[]) => [...new Set(texts)].filter((t) => t.trim() && !/\{[A-Za-z_]\w*\}/.test(t));
export const narrated = (s: DemoScript) => fixed(allSteps(s).map((f) => narration(f.step, s.readPoints)));
/** The approved answers, sentence by sentence as the player asks for them. */
const answered = (p: Pack, s: DemoScript) => fixed([...FILLERS, ...[...allSteps(s).flatMap((f) => f.step.qa.map((x) => x.a)), ...p.qa.answers.map((x) => x.a), ...p.qa.sensitive.map((x) => x.reply), p.qa.unknownReply].flatMap((a) => splitSentences(speakable(a)))]);
/** The narration comes first. */
export const spokenTexts = (p: Pack, s: DemoScript) => [...new Set([...narrated(s), ...answered(p, s)])];
