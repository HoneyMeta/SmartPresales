import { allSteps, type DemoScript } from '../pack/schema.ts';
import { estimateMs } from '../speech/text.ts';

/** Minutes a script takes, from its text. */
export const scriptMinutes = (s: DemoScript) => allSteps(s).reduce((n, f) => n + estimateMs(f.step.say) + (s.readPoints ? f.step.points.reduce((m, p) => m + estimateMs(p.text), 0) : 0) + 500, 0) / 60000;
