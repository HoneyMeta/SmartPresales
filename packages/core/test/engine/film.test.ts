import { describe, expect, it } from 'vitest';
import { noteTurns, withoutTurns, type Turn } from '../../src/engine/film.ts';
import { FakeBrowser } from './fake.ts';

const at = (...t: number[]) => t.map((x) => ({ t: x, id: x }));
describe('换页的画面', () => {
  it('新页面画好之前保留原来的画面，最后一帧移到换页结束的时刻', () => {
    expect(withoutTurns(at(0, 100, 200, 300, 400, 900), [{ from: 150, to: 500 }])).toEqual([{ t: 0, id: 0 }, { t: 100, id: 100 }, { t: 500, id: 400 }, { t: 900, id: 900 }]);
  });
  it('换页时没有新画面、换页太久，都原样保留', () => {
    expect(withoutTurns(at(0, 900), [{ from: 150, to: 500 }]).map((f) => f.t)).toEqual([0, 900]);
    expect(withoutTurns(at(0, 200, 900), [{ from: 150, to: 20_000 }]).map((f) => f.t)).toEqual([0, 200, 900]);
    expect(withoutTurns(at(0, 200), [{ from: 150, to: Infinity }]).map((f) => f.t)).toEqual([0, 200]);
  });
  it('几次换页互不影响', () => {
    expect(withoutTurns(at(0, 10, 20, 30, 40, 50, 60), [{ from: 5, to: 25 }, { from: 35, to: 55 }]).map((f) => [f.t, f.id])).toEqual([[0, 0], [25, 20], [30, 30], [55, 50], [60, 60]]);
  });
  it('只记打开页面的时间，别的照常交给浏览器', async () => {
    const b = new FakeBrowser(), turns: Turn[] = []; b.present.add('*'); let t = 0; const x = noteTurns(b, turns, () => (t += 10));
    await x.act({ do: 'goto', url: 'http://demo.local/one' }); await x.act({ do: 'click', target: '#a' });
    expect(turns).toEqual([{ from: 10, to: 20 }]); expect(x.status().tab?.url).toBe('http://demo.local/one'); expect(b.calls).toEqual(['goto http://demo.local/one', 'click #a']);
  });
});
