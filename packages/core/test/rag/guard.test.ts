// The two guards around an answer: which questions only people may answer, and which generated sentences may be spoken.
import { describe, expect, it } from 'vitest';
import { confirm, DEFAULT_SENSITIVE, screen } from '../../src/rag/answer/sensitive.ts';
import { bestQuote, check, citations, numbers, speakable, type CheckContext } from '../../src/rag/answer/verify.ts';
import { normalize } from '../../src/rag/text.ts';
import { Tokenizer } from '../../src/rag/tokenize.ts';
import { fakeLlm } from './fake.ts';

describe('敏感话题', () => {
  const topic = (q: string) => { const v = screen(q, DEFAULT_SENSITIVE); return v ? `${v.topic.topic}${v.sure ? '' : '?'}` : ''; };
  it.each([
    ['你们这套系统多少钱', '报价'], ['这个系统卖多少', '报价'], ['授权费怎么收', '报价'], ['贵不贵啊', '报价'], ['一年维护费几个点', '报价'], ['手机报工要另外收钱吗', '报价'], ['开源版要不要收钱', '报价'],
    ['能不能打个折', '折扣'], ['再便宜点行吗', '折扣'], ['实施要多久', '工期'], ['一个月能不能上线', '工期'], ['什么时候能给我们上线', '工期'],
    ['合同怎么签，违约怎么算', '合同'], ['付款方式是什么', '合同'], ['质保几年', '合同'], ['能不能先交三成，剩下的验收后给', '合同'], ['几十万能拿下来吗', '报价'],
    ['你们比黑湖好在哪', '竞品对比'], ['跟用友比有什么优势', '竞品对比'], ['市面上别家的 MES 跟你们有啥区别', '竞品对比'],
  ])('%s → %s', (q, t) => { expect(topic(q).replace('?', '')).toBe(t); });
  it.each([
    '成本核算怎么做', '计划价格在哪里维护', '采购合同到期会提醒吗', '报价单能导出 PDF 吗', '工单的周期怎么算', '系统多久备份一次', '能对接用友和金蝶吗', '跟 SAP 对接用什么接口',
    '生产周期能统计吗', '客户的付款条件在哪里设', '物料价格变了标准成本会跟着变吗', '新旧 BOM 能对比吗', '开源版和商业版有什么区别', '采集周期最短多少', '上线前要做哪些检查', '计件工资怎么算', '几十万条检测记录会不会卡', '一天几万件产品扛得住吗',
  ])('%s 是产品功能，不拦', (q) => { const v = screen(q, DEFAULT_SENSITIVE); expect(v?.sure ?? false).toBe(false); });
  it('产品包自己的话题按关键词判断', () => {
    const topics = [{ topic: '客户名单', keywords: ['哪些客户', '客户名单'], reply: '客户信息不方便透露。' }];
    expect(screen('你们有哪些客户在用', topics)?.topic.topic).toBe('客户名单');
    expect(screen('你们这套系统多少钱', topics)).toBeNull();
    expect(screen('多少钱', [])).toBeNull();
  });
  it('拿不准的交给模型，模型出错时按敏感处理', async () => {
    const t = DEFAULT_SENSITIVE[0]!;
    expect(await confirm(fakeLlm({ confirm: '{"type":"product"}' }), '价格在哪里维护', '', t)).toBe(false);
    expect(await confirm(fakeLlm({ confirm: '{"type":"business"}' }), '价格怎么说', '', t)).toBe(true);
    expect(await confirm(fakeLlm({ confirm: new Error('超时') }), '价格怎么说', '', t)).toBe(true);
    expect(await confirm(fakeLlm({ confirm: '我觉得都行' }), '价格怎么说', '', t)).toBe(true);
  });
});

describe('逐句核对', () => {
  const tok = new Tokenizer();
  const passages = [
    '工人用手机扫工位码报工，断网时数据先存在手机里，联网后自动补传。每班最多允许补报 24 小时内的数据。',
    '支持 OPC UA、Modbus TCP、MQTT 三种协议，采集周期默认 1 秒。验收要求连续运行 72 小时，完整率不低于 99.5%。',
    'Back up before every upgrade. Downgrades are not supported; restore the backup taken before the upgrade. Requires PostgreSQL 14 or later.',
  ].map((text, i) => ({ n: i + 1, text, norm: normalize(text) }));
  const cx: CheckContext = { passages, given: 'SmartMOM 手机能报工吗', words: (t) => tok.content(t) };
  const ok = (s: string) => check(s, cx);
  const path = '在 系统 → AI 功能 里打开 AI 总开关和「MCP 数据接口」。', menu: CheckContext = { ...cx, passages: [{ n: 1, text: path, norm: normalize(path) }] };

  it('有依据的句子通过，换说法、中文数字也算', () => {
    expect(ok('可以，工人拿手机扫工位码就能报工[1]。')).toMatchObject({ ok: true, cited: [1], text: '可以，工人拿手机扫工位码就能报工。' });
    expect(ok('验收时要连续运行七十二小时[2]。').ok).toBe(true);
    expect(ok('升级之前先备份，系统不支持降级[3]。').ok).toBe(true);
    expect(ok('完整率不低于百分之九十九点五[2]。').ok).toBe(true);
  });
  it('地方的名称要和资料里的一样，凑出来的不行', () => {
    const text = '在这里设置不同客户、渠道或物料适用的折扣、加价和价格条件。页面叫“价格策略”。', p: CheckContext = { ...cx, given: '不同客户的折扣价在哪儿设置', passages: [{ n: 1, text, norm: normalize(text) }] };
    expect(check('您可以在“折扣和价格条件”里设置不同客户的折扣[1]。', p)).toMatchObject({ ok: false, why: '资料里没有“折扣和价格条件”这个地方' });
    expect(check('您可以在折扣和价格条件里设置不同客户的折扣[1]。', p).ok).toBe(false);
    expect(check('您可以在“价格策略”里设置不同客户的折扣[1]。', p).ok).toBe(true);
    expect(check('您可以在价格策略里设置不同客户的折扣[1]。', p).ok).toBe(true);
    const board = '菜单位置：质量控制系统 › 看板管理 › 质量仪表板。在这里集中查看质量KPI、预警、待办。', q: CheckContext = { ...cx, given: '', passages: [{ n: 1, text: board, norm: normalize(board) }] };
    expect(check('可以，在质量仪表板集中查看质量KPI、预警和待办[1]。', q).ok).toBe(true);
    expect(check('点开质量预警可进入对应页面查看待办[1]。', q).ok).toBe(true);
    expect(check('点开质量预警，可直接进入对应页面或待办[1]。', q).why ?? '').not.toContain('这个地方');
    expect(check('进入后预警和待办可在质量仪表板里查看[1]。', q).ok).toBe(true);
    expect(check('进入后预警和待办可在预警处理中心里查看[1]。', q)).toMatchObject({ ok: false, why: '资料里没有“预警处理中心”这个地方' });
  });
  it('自己推测的话不说', () => {
    expect(ok('断网时数据不一定要手工补传[1]。')).toMatchObject({ ok: false, why: '“不一定”是推测' });
    expect(ok('断网时数据应该会存在手机里[1]。').ok).toBe(false);
    // "it depends" is an answer when the reason follows, and none by itself
    expect(ok('不一定，断网时数据先存在手机里，联网后自动补传[1]。').ok).toBe(true);
    expect(ok('不一定。').ok).toBe(false);
  });
  it('不说"资料显示"，直接说内容', () => {
    expect(ok('根据资料，工人用手机扫工位码报工[1]。').text).toBe('工人用手机扫工位码报工。');
    expect(ok('可以，资料说明断网时数据先存在手机里[1]。').text).toBe('可以，断网时数据先存在手机里。');
    expect(ok('每班最多补报，资料中写的是 24 小时内的数据[1]。').text).toBe('每班最多补报，写的是 24 小时内的数据。');
    expect(ok('资料没有写明具体数字。[[?]]').text).toBe('我手头的资料没有写明具体数字。');
  });
  it('数字、名称、引号里的说法对不上就不许说', () => {
    expect(ok('验收要连续运行 48 小时[2]。')).toMatchObject({ ok: false, why: '数字 48 不在资料里' });
    expect(ok('采集周期默认两秒[2]。').ok).toBe(false);
    expect(ok('支持 OPC UA 和 Profinet[2]。')).toMatchObject({ ok: false, why: '“profinet”不在资料里' });
    expect(ok('需要 PostgreSQL 16 以上[3]。').ok).toBe(false);
    expect(ok('在“离线中心”里可以补传[1]。').ok).toBe(false);
    expect(check('先在「系统 › AI 功能」打开「MCP 数据接口」[1]。', menu)).toMatchObject({ ok: true, text: '先在「系统里的AI 功能」打开「MCP 数据接口」。' });
    expect(check('先在「系统 › 智能中心」打开「MCP 数据接口」[1]。', menu).ok).toBe(false);
    expect(ok('断网数据在离线补传中心里查看，联网后自动补传[1]。')).toMatchObject({ ok: false, why: '资料里没有“离线补传中心”这个地方' });
  });
  it('资料里没有的功能，带了编号也不行', () => {
    expect(ok('支持人脸识别考勤和指纹打卡[1]。').ok).toBe(false);
    expect(ok('我们还提供上门驻场培训服务。').ok).toBe(false);
  });
  it('编号写错或没写时，找到真正的出处；不存在的编号不算', () => {
    expect(ok('断网时数据先存在手机里，联网后自动补传[2]。')).toMatchObject({ ok: true, cited: [1] });
    expect(ok('断网时数据先存在手机里，联网后自动补传。')).toMatchObject({ ok: true, cited: [1] });
    expect(ok('支持语音控制机床[9]。').ok).toBe(false);
  });
  it('数字的读法', () => {
    const n = (s: string) => numbers(s).filter((x) => !x.loose).map((x) => x.value);
    expect(n('一起做首件，统一管理，十分方便')).toEqual([]);
    expect(n('20 万个三角形，占百分之三十')).toEqual(['200000', '30']);
    expect(n('有三种方式：扫码、手工、导入')).toEqual([]);
    expect(n('CNC1 和 S7 协议')).toEqual([]);
  });
  it('念出来的文字不带编号、markdown、网址和箭头', () => {
    expect(speakable('**可以**，在 系统 → 备份 里设置[1][2]。')).toBe('可以，在系统里的备份里设置。');
    expect(speakable('您可以在“工软技术平台 › 流程与规则 › SLA 超时记录”查看[1]。')).toBe('您可以在“工软技术平台里的SLA 超时记录”查看。');
    expect(speakable('工单按下达 → 投产 → 报工的顺序走。')).toBe('工单按下达、投产、报工的顺序走。');
    expect(speakable('- 看文档（https://a.cn/x）')).toBe('看文档');
    expect(speakable('您可以在“/e/sd_price_rule”设置折扣，接口地址是 /api/v1/mcp。')).toBe('您可以在对应的页面设置折扣，接口地址是 /api/v1/mcp。');
    expect(speakable('__默认__由参数 mcp_rate_per_min 决定')).toBe('默认由参数 mcp_rate_per_min 决定');
    expect(citations('甲[1, 3]乙[2]丙【1】')).toEqual([1, 3, 2]);
  });
  it('出处摘最相关的那一句', () => {
    expect(bestQuote(`${passages[1]!.text}采集程序部署在车间服务器上，由集成商负责安装和调试，现场人员不需要改动设备原有的程序。`, '验收要连续跑 72 小时')).toBe('验收要求连续运行 72 小时，完整率不低于 99.5%。');
  });
});
