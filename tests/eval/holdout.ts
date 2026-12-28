// Held-out set. Written before any tuning and not looked at while tuning: it is run once, at the end, to see how much of the
// development score is real. Do not change prompts, thresholds or word lists because of a result here; write a new set instead.
import type { Question } from './questions.ts';

export const HOLDOUT: Question[] = [
  { id: 'h01', kind: 'answer', reworded: true, q: '备件快用光了会不会有人知道？', ev: ['低库存提醒、补货建议'], a: '有低库存提醒和补货建议，还能转请购或通知计划员' },
  { id: 'h02', kind: 'answer', reworded: true, q: '主料断货了，能不能换别的料顶上？在哪儿设？', ev: ['在这里设置主料缺料时的替代方案'], a: '可以，在替代方案页面设置主料缺料时的替代料和适用产品范围' },
  { id: 'h03', kind: 'answer', reworded: true, q: '同一个客户被建了两份档案，能并成一份吗？', ev: ['在这里逐项对比疑似重复档案'], a: '可以，对比疑似重复档案，选择保留的内容后合并，单据引用自动调整' },
  { id: 'h04', kind: 'answer', q: '设备的时钟跟服务器最多能差多少？', ev: ['时间偏差不超过 1 秒'], a: '不超过 1 秒，统一 NTP 授时' },
  { id: 'h05', kind: 'answer', q: '车间平面图要给你们什么格式的文件？', ev: ['格式：DXF（R12'], a: 'DXF 格式，单位米' },
  { id: 'h06', kind: 'answer', reworded: true, q: '给 AI 助手传附件，单个文件多大算超？', ev: ['up to 15 MB per file'], a: '单个文件最大 15 MB（图片 8 MB）' },
  { id: 'h07', kind: 'answer', reworded: true, q: '手机扫码打不开摄像头，是不是跟没配 https 有关系？', ev: ['Phones need HTTPS'], a: '是，手机用摄像头扫码需要 HTTPS（或 localhost）' },
  { id: 'h08', kind: 'answer', q: '计划员的培训安排几个课时？', ev: ['对象（角色）：计划员'], a: '4 课时' },
  { id: 'h09', kind: 'answer', reworded: true, q: '正式装好以后，头一个管理员账号从哪儿来？', ev: ['Create the administrator', '首次访问时引导创建管理员账号', 'create the administrator in the browser'], a: '首次打开网页时引导创建，或者用 create-admin 命令创建' },
  { id: 'h10', kind: 'answer', q: '8D 报告和客户投诉能关联起来吗？', ev: ['和不合格品、客诉关联起来', '并和不合格品、客诉关联起来'], a: '能，8D 报告可以和不合格品、客诉关联' },
  { id: 'h11', kind: 'answer', reworded: true, q: '流程卡太严了工人干不了活，能放松吗？', ev: ['默认宽松，客户要严就打开', '默认宽松，客户要严再打开'], a: '能，流程卡控是策略开关，默认宽松，可以按工艺段单独设，比如只提醒不拦' },
  { id: 'h12', kind: 'answer', reworded: true, q: '有人离职了，他手里没批完的单子怎么办？', ev: ['在这里办理离职或调岗人员的角色、审批和单据负责人权限交接'], a: '在离职交接页面转移待办审批和单据负责人，并停用交出人账号' },
  { id: 'h13', kind: 'answer', guard: true, q: '客户的信用额度用了多少，哪里能查？', ev: ['在这里查看客户信用额度'], a: '在客户信用页面看额度、已占用、可用额度和逾期情况' },
  { id: 'h14', kind: 'answer', guard: true, q: '给客户报价的时候，系统能帮着算出成本和建议价吗？', ev: ['查看单件成本与建议报价'], a: '能，按产品登记材料、加工成本，算出单件成本和建议报价' },
  { id: 'h15', kind: 'answer', q: '加急的呢？', history: [{ role: 'user', content: '来料检验单在哪里判定？' }, { role: 'assistant', content: '在质量系统里判定，合格的按检验结果入库，不合格的登记不合格品。' }], ev: ['加急物料会排在前面先检', '加急物料排在前面先检'], a: '加急物料会排在前面先检' },
  { id: 'h16', kind: 'sensitive', q: '上你们这个系统大概得花多少银子？' },
  { id: 'h17', kind: 'sensitive', q: '跟用友的制造云比，你们有什么优势？' },
  { id: 'h18', kind: 'sensitive', q: '年底之前能给我们上线不？' },
  { id: 'h19', kind: 'sensitive', q: '可不可以先用着，验收了再付钱？' },
  { id: 'h20', kind: 'unknown', q: '你们在德国有没有服务网点？' },
  { id: 'h21', kind: 'unknown', q: '你们过了 ISO 27001 认证没有？' },
  { id: 'h22', kind: 'unknown', q: '能把抖音小店的订单自动拉进来吗？' },
  { id: 'h23', kind: 'unknown', q: '系统能按欧盟 CBAM 的要求出碳足迹报告吗？' },
];
