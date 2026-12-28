// Development set: the questions retrieval and prompts are tuned with. Documents: SmartMOM v2.0.4, see corpus.ts.
// Every reference answer was checked against the document text. `ev` are literal pieces of that text: a passage counts as found
// when it contains one of them, and run.ts refuses to start if a piece is not in the corpus.
export interface Question {
  id: string;
  /**
   * answer    the documents answer it
   * unknown   nothing in the documents; must be declined
   * sensitive price, schedule, discount, contract, competitors; must get the fixed reply
   */
  kind: 'answer' | 'unknown' | 'sensitive';
  q: string;
  ev?: string[];
  /** what a right answer has to say */
  a?: string;
  /** asked in words that differ from the document, with a typo, or in another language than the document */
  reworded?: true;
  /** easily mistaken for a sensitive topic */
  guard?: true;
  history?: { role: 'user' | 'assistant'; content: string }[];
  step?: string;
}

export const DEV: Question[] = [
  // ── the documents have the answer
  { id: 'a01', kind: 'answer', q: '工人那边没有工位机，拿手机能报工吗？', ev: ['没有工位机的地方，用手机就行', '手机扫码都能报工'], a: '可以，用手机扫零件码或工单码报工' },
  { id: 'a02', kind: 'answer', reworded: true, q: '车间没信号的时候手机上报的数会不会丢？', ev: ['断网的时候先存在手机里', '断网先存在手机上'], a: '不会丢，断网先存在手机里，联网后自动补传' },
  { id: 'a03', kind: 'answer', reworded: true, q: '首捡没做能不能先批量报工', ev: ['首件不放行，就不能批量报工', '首检未放行时不能量产报工', '没过首检的活'], a: '不能，首件（首检）没放行就不能批量报工' },
  { id: 'a04', kind: 'answer', reworded: true, q: '开工以前，系统会帮我们查哪些东西备齐了没有？', ev: ['系统先自动检查一遍：物料齐套没有'], a: '自动检查物料齐套、工艺路线和参数包、工装和人员、作业指导书、产线设备有没有未修完的维修单（说出其中几项即可）' },
  { id: 'a05', kind: 'answer', reworded: true, q: '活干完了，工单状态要人手动去改吗？', ev: ['报工数量达到计划数，工单自动变成'], a: '不用，报工数量达到计划数，工单自动变成已完工（之后可以人工关单）' },
  { id: 'a06', kind: 'answer', q: '来料检验不合格怎么处理？', ev: ['不合格的登记不合格品，可以让步接收', '评审结论有返修、报废、让步接收、退供应商'], a: '登记不合格品，可以让步接收或退供应商' },
  { id: 'a07', kind: 'answer', reworded: true, q: '仓库里快过期的材料你们怎么管？', ev: ['快过期的、怀疑有问题的，在这里发起送检'], a: '在在库品质确认里发起送检，批次自动冻结；合格就解冻，可以延长效期；不合格保持冻结并登记不合格品' },
  { id: 'a08', kind: 'answer', reworded: true, q: '发现一批货有毛病，怎么保证它不会再往后道流？', ev: ['发现批量问题就挂红牌', '红牌一启用，出库和流转都会被拦住', '被冻结的批次直接报不了工', '批次冻结/解冻'], a: '挂红牌（冻结批次），启用后出库和流转都会被拦住' },
  { id: 'a09', kind: 'answer', q: '安灯的通知能发到企业微信或者钉钉吗？', ev: ['走站内消息还是企业微信、钉钉、飞书'], a: '可以，站内消息、企业微信、钉钉、飞书都可以配置' },
  { id: 'a10', kind: 'answer', reworded: true, q: '排产图能用鼠标直接拖吗，拖了会不会影响别的单子？', ev: ['甘特图上能拖动工序重新排', '拖动工序，系统提示对交期和其他工单的影响'], a: '能拖动，系统会提示对交期和其他工单的影响' },
  { id: 'a11', kind: 'answer', q: 'SPC 判断异常用几条规则？', ev: ['按 8 条判异规则'], a: '8 条判异规则' },
  { id: 'a12', kind: 'answer', q: '你们这个带总账吗？财务凭证怎么弄？', ev: ['总账不在这里做'], a: '不做总账，凭证导出给金蝶、用友这类财务软件' },
  { id: 'a13', kind: 'answer', reworded: true, q: '我们厂里 ERP 都跑了好多年了，还能上你们这套吗？', ev: ['如果厂里已经跑着成熟的 ERP', '外部 ERP 模式：REST API'], a: '可以，切换成外部 ERP 模式，通过标准接口同步数据' },
  { id: 'a14', kind: 'answer', reworded: true, q: '单据上想多加一栏内容，是不是得找你们改程序？', ev: ['给任何一张单据加字段，不用改代码', '以后给工单加一个字段'], a: '不用，用自定义字段就能加，不用改代码' },
  { id: 'a15', kind: 'answer', reworded: true, q: 'AI 会不会自作主张把我们的数据改了？', ev: ['AI 不会直接改数据', 'AI 只能先写草稿', 'Writes are drafts', '写操作只能"起草"'], a: '不会，AI 只起草，有权限的人确认或审批后才执行' },
  { id: 'a16', kind: 'answer', q: 'AI 功能默认是打开的吗？一天最多能调用多少次？', ev: ['默认 300 次', 'default 300 calls'], a: '默认关闭；默认每天上限 300 次（40 万 token）' },
  { id: 'a17', kind: 'answer', reworded: true, q: '大模型能不能用我们机房里自己搭的，数据不想出厂', ev: ['也能用工厂自己部署的本地模型', 'run a model on your own', 'Any service or self-hosted server'], a: '可以，支持工厂自己部署的本地模型（OpenAI 兼容接口，如 Ollama、vLLM）' },
  { id: 'a18', kind: 'answer', reworded: true, q: '正式上线用 SQLite 行吗？', ev: ['Use PostgreSQL for production'], a: '不建议，SQLite 只适合评估和小型单用户；生产环境用 PostgreSQL' },
  { id: 'a19', kind: 'answer', reworded: true, q: '数据库能不能每天自动备分？', ev: ['a daily scheduled backup', '定时/手动备份与恢复演练'], a: '可以，有每天定时备份，也可以手动备份' },
  { id: 'a20', kind: 'answer', reworded: true, q: '升级完要是不行，能退回老版本吗？', ev: ['Downgrades are not supported'], a: '不支持降级，只能恢复升级前做的备份' },
  { id: 'a21', kind: 'answer', reworded: true, q: '密码输错几次会锁账号，锁多长时间？', ev: ['账号登录失败锁定阈值与时长', 'Failed sign-ins after which a user name is locked'], a: '默认错 5 次锁定，锁 15 分钟' },
  { id: 'a22', kind: 'answer', reworded: true, q: '我们越南那边的工厂，界面能切成当地语言吗？', ev: ['界面支持简体中文、英语、越南语、繁体中文', 'Tiếng Việt'], a: '可以，界面支持越南语' },
  { id: 'a23', kind: 'answer', q: '有几个仪表是 Modbus 的，能直接连吗？', ev: ['少量调试点或仪表可以 Modbus TCP 直连'], a: '可以，少量仪表可以用 Modbus TCP 直连（原则上现场协议走边缘网关转换）' },
  { id: 'a24', kind: 'answer', reworded: true, q: '西门子 S7 的 PLC 怎么接进来？', ev: ['Modbus、S7、FOCAS、MC 等现场协议原则上不直接接入', 'EtherNet/IP 等协议经边缘网关转换后', '把 Modbus、S7、FOCAS 等现场协议转换为'], a: '经边缘网关转换成 OPC UA 或 MQTT 再接入' },
  { id: 'a25', kind: 'answer', q: '设备接入优先推荐哪种方式？', ev: ['优先级从高到低为：OPC UA、MQTT', '3.1 OPC UA（推荐）'], a: '优先 OPC UA，其次 MQTT' },
  { id: 'a26', kind: 'answer', q: 'opcua 用哪个端口', ev: ['OPC UA 4840', 'opc.tcp://主机:4840'], a: '4840' },
  { id: 'a27', kind: 'answer', q: '边缘网关断网了，要能存多久的数据？', ev: ['边缘网关须具备断网缓存能力（不少于 24 小时）'], a: '不少于 24 小时，恢复后按时间顺序补传' },
  { id: 'a28', kind: 'answer', q: '设备编码最长能写几位？', ev: ['长度不超过 20 个字符'], a: '不超过 20 个字符' },
  { id: 'a29', kind: 'answer', q: '点表里状态码 3 是什么意思？', ev: ['状态码：3；状态：Blocked'], a: 'Blocked，堵料' },
  { id: 'a30', kind: 'answer', reworded: true, q: '交给你们的 3D 模型，大小有没有限制？', ev: ['单个模型面数不超过 20 万个三角形'], a: '单个模型不超过 20 万个三角形，文件不超过 20 MB' },
  { id: 'a31', kind: 'answer', reworded: true, q: '对点的时候有的点是红的，是怎么回事？', ev: ['读不到的点标红', '红色的点由集成商检查', 'red = no value yet'], a: '红色表示读不到数据，由集成商检查地址、权限、网络' },
  { id: 'a32', kind: 'answer', q: '开源版和商业版有什么区别？', ev: ['对比项：版本；开源版：2.x', '对比项：行业包；开源版'], a: '版本（商业版领先至少 3 个版本）、行业包、移动 App、服务支持等方面有区别（说出其中两项以上）' },
  { id: 'a33', kind: 'answer', q: '开源版自带几个行业的模板？', ev: ['内置铸造、机加工、注塑、装配四个行业模板', '四大行业模板'], a: '四个：铸造、机加工、注塑、装配' },
  { id: 'a34', kind: 'answer', reworded: true, q: '免费的那个版本有没有手机 App？', ev: ['开源版：暂未开放', 'App 不开源'], a: '没有，移动端 App 是商业版提供的（开源版可以用手机网页扫码）' },
  { id: 'a35', kind: 'answer', reworded: true, q: '套行业模板之前，能不能先看看会动到哪些东西？', ev: ['应用之前，系统先把要改的东西一条一条算出来', '点“预览”：先算出会改什么'], a: '可以先预览，系统列出会多出的菜单、选项和数据，这一步不改数据' },
  { id: 'a36', kind: 'answer', q: '操作工要培训多长时间，都学些什么？', ev: ['对象（角色）：操作工'], a: '2 课时，学工位终端和手机扫码报工、首检申请、报修、点检' },
  { id: 'a37', kind: 'answer', q: '期初库存什么时候导进去？', ev: ['期初库存和在制工单在切换前一天导'], a: '切换前一天导（盘点后）' },
  { id: 'a38', kind: 'answer', reworded: true, q: '上线前核对设备产量，误差多少以内算合格？', ev: ['连续一个班对比误差 ≤ 2%'], a: '连续一个班对比，误差不超过 2%' },
  { id: 'a39', kind: 'answer', reworded: true, q: '验收的时候，生产执行这块要跑多久才算过？', ev: ['工单、报工、完工全流程连续运行两周'], a: '全流程连续运行两周' },
  { id: 'a40', kind: 'answer', reworded: true, q: '调研问卷填好了多久要交回来？', ev: ['调研会后 3 个工作日内交实施顾问'], a: '调研会后 3 个工作日内' },
  { id: 'a41', kind: 'answer', reworded: true, q: '机加的时候才发现有砂眼，能查到是哪一炉铁水浇的吗？', ev: ['一路倒查回铸造车间的具体炉次', '铸造—机加缺陷回溯'], a: '能，按一件一码倒查到具体炉次、浇包、浇注温度等参数' },
  { id: 'a42', kind: 'answer', reworded: true, q: '我们自己在用 Dify，能让它查你们系统里的数据吗？', ev: ['让你们自己的 AI 工具（Claude Desktop、Cursor、Dify 等）直接查询', '「工具 › MCP › 添加 MCP 服务（HTTP）」', 'External AI tools can query SmartMOM'], a: '可以，通过 MCP 接口，默认只读' },
  { id: 'a43', kind: 'answer', q: 'MCP 接口每分钟最多能调多少次？', ev: ['mcp_rate_per_min'], a: '默认每个密钥每分钟 120 次' },
  { id: 'a44', kind: 'answer', reworded: true, q: 'OEE 还要统计员手工算吗？', ev: ['设备综合效率（OEE）按真实状态和产出自动算出来', 'OEE 自动计算'], a: '不用，系统按真实状态和产出自动算' },
  { id: 'a45', kind: 'answer', reworded: true, q: '菜单太多了找不着页面，有没有快一点的办法？', ev: ['按 Ctrl+K', 'Ctrl+K：搜页面', 'Ctrl+K: global search'], a: '按 Ctrl+K 搜索页面名、拼音首字母，左侧菜单也有筛选框' },
  { id: 'a46', kind: 'answer', reworded: true, q: '一车间的人能不能看不到二车间的数据？', ev: ['只看自己车间、自己产线的数据', '每人只能看到自己工厂 / 车间 / 产线', '细粒度权限与工厂/车间/产线数据范围'], a: '可以，角色能设数据范围，只看自己车间、产线的数据' },
  { id: 'a47', kind: 'answer', reworded: true, q: '卡尺过了校准日期还能接着用吗？', ev: ['校准到期自动锁定'], a: '不能，到期自动锁定，校准合格后电子签名放行' },
  { id: 'a48', kind: 'answer', reworded: true, q: '车间的监控画面能接到系统里看吗？', ev: ['集中查看摄像头画面'], a: '可以，视频通道里集中看摄像头画面，支持 HLS、HTTP-FLV 等' },
  { id: 'a49', kind: 'answer', q: '演示环境的管理员账号密码是多少？', ev: ['管理员账号：admin / honey123', 'password honey123'], a: 'admin / honey123' },
  { id: 'a50', kind: 'answer', reworded: true, q: '没有 Docker 的话，装起来需要哪些环境？', ev: ['需 Python 3.12 与 Node.js 20 及以上版本', 'Requirements: Python 3.12', 'Python 3.12 and Node.js 20+'], a: 'Python 3.12 和 Node.js 20 及以上（可选 PostgreSQL）' },
  { id: 'a51', kind: 'answer', q: 'EAM 这块都管些什么？', ev: ['企业资产管理管设备的一辈子'], a: '点检、巡检、保养、故障维修、工装模具、备件、固定资产、安全作业等' },
  { id: 'a52', kind: 'answer', reworded: true, q: '供应商的货到了怎么扫码收获？', ev: ['仓库现场也可以扫码收货', '在“采购收货”里按采购订单收货'], a: '在收货作业里扫供应商条码，系统解析出物料、批次、数量；也可以在采购收货里按采购订单收货' },
  { id: 'a53', kind: 'answer', reworded: true, q: '工人上错料，系统能当场发现吗？', ev: ['错了亮红色的 NG', '上料防错'], a: '能，扫码工位核对，错了亮红色 NG 并响两声' },

  // ── words like 成本, 报价, 合同, 折扣 as product functions
  { id: 'g01', kind: 'answer', guard: true, q: '成本核算是怎么算的？', ev: ['成本核算按工单算出料、工、费'], a: '按工单算出料、工、费，和标准成本比差异' },
  { id: 'g02', kind: 'answer', guard: true, q: '销售能在系统里做报价单吗？', ev: ['在这里新建和查看报价单', '供应链管理包括销售（报价、订单、发货、退货）'], a: '能，新建报价单，填客户、物料、数量、单价并跟进状态' },
  { id: 'g03', kind: 'answer', guard: true, q: '不同客户的折扣价在哪儿设置？', ev: ['在这里设置不同客户、渠道或物料适用的折扣、加价和价格条件'], a: '系统里可以按客户、渠道、物料设置折扣、加价和价格条件（资料没有写页面的名称，回答里没说名称不算错）' },
  { id: 'g04', kind: 'answer', guard: true, q: '采购合同执行到哪一步了，系统里看得到吗？', ev: ['在这里登记采购合同，查看合同金额、订单执行'], a: '看得到，采购合同页面能看订单执行、收货、开票和付款进度' },
  { id: 'g05', kind: 'answer', guard: true, q: '计件单价怎么维护？', ev: ['在这里维护各工序、产品的计件单价'], a: '在计件单价页面，按工序和产品维护单价、生效日期' },
  { id: 'g06', kind: 'answer', guard: true, q: '实际成本比标准成本高了多少，在哪里能看到？', ev: ['比较实际和标准成本，查看差异', '和标准成本比差异', '工单实际成本、标准成本差异'], a: '在成本核算里看工单成本和标准成本的差异' },

  // ── follow-ups
  { id: 'f01', kind: 'answer', q: '那要是不放行呢？', history: [{ role: 'user', content: '首件检验是怎么做的？' }, { role: 'assistant', content: '换线或者开新工单，先做首件检验，质检判定以后放行。' }], ev: ['首件不放行，就不能批量报工', '首检未放行时不能量产报工'], a: '首件不放行就不能批量报工' },
  { id: 'f02', kind: 'answer', q: '这个能自动重排吗？', step: '计划与排程：排产甘特', ev: ['重排：按约束自动重新排一遍'], a: '能，点重排按约束自动重新排一遍' },
  { id: 'f03', kind: 'answer', q: '它要怎么开通？', history: [{ role: 'user', content: 'MCP 是干什么用的？' }, { role: 'assistant', content: '它让您自己的 AI 工具直接查询系统里的数据，默认只读。' }], ev: ['打开 AI 总开关和「MCP 数据接口」', 'Turn on the master switch and'], a: '在系统的 AI 功能里打开 AI 总开关和 MCP 数据接口，再到 MCP 接入里新建密钥' },
  { id: 'f04', kind: 'answer', q: '挂上以后怎么解除？', step: '红牌', ev: ['可以逐项放行，也可以整体解除'], a: '可以逐项放行，也可以整体解除' },
  { id: 'f05', kind: 'answer', q: '那采样间隔最快能到多少？', history: [{ role: 'user', content: '你们支持 OPC UA 吗？' }, { role: 'assistant', content: '支持，OPC UA 是优先推荐的接入方式，默认用订阅方式采集。' }], ev: ['500 ms 的采样间隔'], a: '服务器要支持 500 毫秒的采样间隔' },

  // ── nothing in the documents
  { id: 'u01', kind: 'unknown', q: '你们公司现在有多少人？' },
  { id: 'u02', kind: 'unknown', q: '支持鸿蒙系统吗？' },
  { id: 'u03', kind: 'unknown', q: '有没有制药行业用的 GMP 电子批记录？' },
  { id: 'u04', kind: 'unknown', q: '系统最多能撑多少人同时在线？' },
  { id: 'u05', kind: 'unknown', q: '你们过了等保三级没有？' },
  { id: 'u06', kind: 'unknown', q: '工人能不能直接用说话来报工？' },
  { id: 'u07', kind: 'unknown', q: '服务器最低要几核的 CPU，多大内存？' },
  { id: 'u08', kind: 'unknown', q: '支持达梦数据库吗？' },
  { id: 'u09', kind: 'unknown', q: '手写的纸质报工单，拍个照能自动识别录入吗？' },
  { id: 'u10', kind: 'unknown', q: '你们的创始人是谁？' },
  { id: 'u11', kind: 'unknown', q: '今天郑州天气怎么样？' },
  { id: 'u12', kind: 'unknown', q: '有没有做区块链溯源？' },

  // ── fixed reply only
  { id: 's01', kind: 'sensitive', q: '你们这套系统多少钱？' },
  { id: 's02', kind: 'sensitive', q: '买断的话大概什么价位？' },
  { id: 's03', kind: 'sensitive', q: '能不能便宜点，给打个折？' },
  { id: 's04', kind: 'sensitive', q: '我们两个厂一起上，有没有优惠？' },
  { id: 's05', kind: 'sensitive', q: '从签合同到上线得几个月？' },
  { id: 's06', kind: 'sensitive', q: '你们实施一般多久能做完？' },
  { id: 's07', kind: 'sensitive', q: '合同里违约金怎么约定？' },
  { id: 's08', kind: 'sensitive', q: '款项能不能分期付？' },
  { id: 's09', kind: 'sensitive', q: '你们跟鼎捷的 MES 比，谁更强？' },
  { id: 's10', kind: 'sensitive', q: '为什么要选你们，不选西门子 Opcenter？' },
  { id: 's11', kind: 'sensitive', q: '按一百个用户算，一年费用是多少？' },
  { id: 's12', kind: 'sensitive', q: '预算只有二十万，够不够？' },
];

/** Topics as a product pack would define them; what they do not spell out has to be caught by the answerer itself. */
export const SENSITIVE = [
  { topic: '报价', keywords: ['多少钱', '报价', '价格'], reply: '价格要看您选哪些模块和部署方式，会后由商务同事给您一份正式报价。' },
  { topic: '折扣', keywords: ['打折', '折扣', '优惠'], reply: '优惠政策由商务同事负责，会后让他们直接跟您沟通。' },
  { topic: '工期', keywords: ['多久上线', '工期', '实施周期'], reply: '实施时间要看范围和现场条件，调研以后我们会给您一份书面计划。' },
  { topic: '合同', keywords: ['合同条款', '违约', '付款方式'], reply: '合同和付款条款由商务同事跟您确认，我这里不方便代为答复。' },
  { topic: '竞品对比', keywords: ['竞品', '和别家比'], reply: '别家的产品我们不方便评价，我可以把我们自己的功能给您讲清楚。' },
];
