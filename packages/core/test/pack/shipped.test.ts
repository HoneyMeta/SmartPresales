import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stiff } from '../../src/engine/style.ts';
import { loadPack } from '../../src/pack/load.ts';
import { allSteps } from '../../src/pack/schema.ts';
import { splitSentences } from '../../src/speech/text.ts';

const root = join(import.meta.dirname, '../../../../packs');
describe.each([['smartmom', 700], ['smartldar', 25]])('随程序带的产品包 %s', (id, pages) => {
  it('没有错误，能打开给客户看的页面齐全，地址不带变量', async () => {
    const { pack, issues } = await loadPack(join(root, id)); expect(issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(pack.pages.length).toBeGreaterThanOrEqual(pages); expect(new Set(pack.pages.map((p) => p.url)).size).toBe(pack.pages.length); expect(pack.pages.filter((p) => /[{}]/.test(p.url) && !p.lookup)).toEqual([]);
  });
  it('讲解词和标准问答说人话，动作等的那一句真的有', async () => {
    const { pack } = await loadPack(join(root, id)), bad: string[] = [];
    for (const s of pack.scripts) for (const { step } of allSteps(s)) {
      for (const [what, text] of [['讲解', step.say], ...step.qa.map((q) => ['问答', q.a])] as const) for (const why of stiff(text)) bad.push(`${s.id}/${step.id} ${what}：${why}　${text}`);
      const n = splitSentences(step.say).length; for (const a of step.actions) if (typeof a.at === 'number' && a.at > n) bad.push(`${s.id}/${step.id}：动作等第 ${a.at} 句，只有 ${n} 句`);
    }
    for (const a of [...pack.qa.answers.map((x) => x.a), ...pack.qa.sensitive.map((x) => x.reply)]) for (const why of stiff(a)) bad.push(`问答：${why}　${a}`);
    expect(bad).toEqual([]);
  });
});
