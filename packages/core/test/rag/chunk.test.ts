import { describe, expect, it } from 'vitest';
import { chunkDoc, joinChunks, windows } from '../../src/rag/chunk.ts';
import { parseMarkdown } from '../../src/rag/parse/markdown.ts';
import type { Block } from '../../src/rag/parse/model.ts';
import { cnNumber, normalize, splitSentences, units } from '../../src/rag/text.ts';
import { oneTypo, soundsAlike, Tokenizer } from '../../src/rag/tokenize.ts';

const sentence = (i: number) => `第${i}条规定说明了车间在交接班时需要核对的内容和责任人。`;
const long = (n: number) => Array.from({ length: n }, (_, i) => sentence(i + 1)).join('');
const chunk = (md: string) => chunkDoc(parseMarkdown(md));

describe('切分', () => {
  it('长文在句末切开，前后有重叠，拼回去不重复', () => {
    const text = long(60), c = chunk(`# 手册\n\n## 交接班\n\n${text}\n\n## 其他\n\n${long(5)}`).filter((x) => x.path[0] === '交接班');
    expect(c.length).toBeGreaterThan(3);
    for (const x of c) {
      expect(units(x.text)).toBeLessThanOrEqual(440);
      expect(x.text).toMatch(/^第\d+条/);
      expect(x.text).toMatch(/。$/);
    }
    expect(c.slice(1).every((x) => x.lead > 0)).toBe(true);
    expect(joinChunks(c).replaceAll('\n', '')).toBe(text);
  });
  it('表格不从一行中间切断，每一块都带表名和列名', () => {
    const rows = Array.from({ length: 40 }, (_, i) => `| E${100 + i} | 主轴温度超过第 ${i} 档上限 | 停机并通知维修班检查冷却回路 |`);
    const c = chunk(`# 手册\n\n## 报警代码\n\n报警代码如下：\n\n| 代码 | 含义 | 处理 |\n|---|---|---|\n${rows.join('\n')}\n\n## 其他\n\n${long(4)}`).filter((x) => x.path.includes('报警代码'));
    expect(c.length).toBeGreaterThan(2);
    for (const x of c) {
      expect(x.text.startsWith('报警代码如下：')).toBe(true);
      for (const l of x.text.split('\n').slice(1)) expect(l).toMatch(/^代码：E\d+；含义：.+；处理：停机并通知维修班检查冷却回路$/);
    }
    expect(c.flatMap((x) => x.text.match(/E\d{3}/g) ?? [])).toHaveLength(40);
  });
  it('很短的相邻小节合并，标题仍然可以检索；不跨章', () => {
    const c = chunk('# 质量\n\n## 首检\n\n开工先检一件。\n\n## 巡检\n\n每两小时一次。\n\n# 设备\n\n## 点检\n\n每天开机前点检。');
    expect(c).toHaveLength(2);
    expect(c[0]).toMatchObject({ path: ['质量'], heads: ['首检', '巡检'] });
    expect(c[0]!.text).toBe('首检\n开工先检一件。\n巡检\n每两小时一次。');
    expect(c[1]!.path).toEqual(['设备', '点检']);
  });
  it('一整段没有标点的长文本也不会超过上限', () => {
    const c = chunkDoc({ blocks: [{ type: 'para', text: '数'.repeat(2000) } as Block] });
    expect(Math.max(...c.map((x) => units(x.text)))).toBeLessThanOrEqual(440);
    expect(joinChunks(c).replaceAll('\n', '').length).toBeGreaterThanOrEqual(2000);
  });
  it('小窗口按行或句子切，短文本不切', () => {
    expect(windows('一句话。')).toEqual([]);
    const w = windows(long(12));
    expect(w.length).toBeGreaterThan(1);
    expect(w.join('')).toBe(long(12));
    for (const x of w) expect(x).toMatch(/。$/);
  });
});

describe('文字处理', () => {
  it('全半角、大小写、常用繁体归一', () => { expect(normalize('ＯＰＣ　ＵＡ 質量追溯 報工')).toBe('opc ua 质量追溯 报工'); });
  it('分句不切开版本号、文件名和编号', () => {
    expect(splitSentences('升级到 v2.0.4 后重启。见 points.xlsx！1. 先备份。')).toEqual(['升级到 v2.0.4 后重启。', '见 points.xlsx！', '1. 先备份。']);
  });
  it.each([['三十五', 35], ['两千', 2000], ['四十万', 400000], ['二零二六', 2026], ['九点五', 9.5], ['一百零八', 108], ['好', null]])('%s → %s', (s, n) => { expect(cnNumber(s)).toBe(n); });
});

describe('分词', () => {
  const t = new Tokenizer(['齐套检查', '工位码'], [['报工', '完工汇报'], ['OEE', '设备综合效率'], ['工单', 'work order']]);
  it('产品词汇不被切散，去掉问句里的虚词', () => {
    const q = t.query('请问工位码是怎么打印的呢');
    expect(q.concepts.map((c) => c.word)).toEqual(expect.arrayContaining(['工位码', '打印']));
    expect(q.concepts.map((c) => c.word)).not.toEqual(expect.arrayContaining(['请问', '怎么', '的']));
    expect(t.index('先做齐套检查').words.split(' ')).toContain('齐套检查');
  });
  it('同义词双向扩展，不区分大小写和中英文', () => {
    const alts = (s: string) => t.query(s).concepts.flatMap((c) => c.alts);
    expect(alts('报工')).toContain('完工汇报');
    expect(alts('oee 怎么算')).toContain('设备综合效率');
    expect(alts('怎么建 Work Orders')).toContain('工单');
    expect(alts('库存盘点')).toEqual([]);
  });
  it('索引里有汉字两字串，繁体和驼峰写法也能对上', () => {
    expect(t.index('質量追溯').pairs).toBe('质量 量追 追溯');
    expect(t.index('SmartMOM 平台').words.split(' ')).toEqual(expect.arrayContaining(['smartmom', 'mom']));
  });
  it('听错和打错', () => {
    expect(soundsAlike('首捡', '首检')).toBe(true);
    expect(soundsAlike('保工', '报工')).toBe(true);
    expect(soundsAlike('设备', '物料')).toBe(false);
    expect(oneTypo('modbus', 'mdobus')).toBe(true);
    expect(oneTypo('modbus', 'mqtt')).toBe(false);
  });
});
