// General manufacturing and IT vocabulary: Chinese terms, their abbreviations and English names. Manuals are often written half in
// English while customers ask in Chinese. Matches found only through this list count less than the customer's own words, and a
// product's own synonyms (pack.yaml) come on top. One group per line, members separated by "|".
export const GLOSSARY: string[][] = `
设备综合效率|设备效率|开动率|稼动率|oee
制造执行系统|车间管理系统|mes
制造运营管理|mom
企业资产管理|设备资产管理|设备管理系统|eam
质量管理系统|质量控制系统|qms
供应商关系管理|srm
客户关系管理|crm
实验室管理|lims
企业资源计划|erp
仓库管理系统|仓储管理|wms
产品生命周期|plm
高级排程|排产|排程|排计划|aps|scheduling|schedule
物料需求计划|物料需求|mrp
物料清单|配方|bom
首件检验|首检|首件|fai|first article
来料检验|进料检验|来货检验|iqc|incoming inspection
过程检验|制程检验|巡检|ipqc
成品检验|完工检验|fqc|final inspection
出货检验|发货检验|oqc
不合格品|不良品|次品|废品|ncr|nonconformance
统计过程控制|控制图|spc
测量系统分析|msa
失效模式|fmea|pfmea
生产件批准|ppap
电子作业指导书|作业指导书|sop|esop|work instruction
工单|生产订单|任务单|work order
报工|上报产量|产量上报|production report
安灯|异常呼叫|现场呼叫|andon
追溯|溯源|追踪来源|traceability|trace
点检|日常检查|spot check
保养|维护|maintenance
维修|报修|修理|repair
备件|配件|零配件|spare part
工装|夹具|治具|fixture|tooling
模具|mold
刀具|cutter|tool life
换型|换模|换线|切换产品|changeover|setup
节拍|循环时间|cycle time|takt
停机|宕机|停线|downtime
摄像头|摄像机|监控画面|视频监控|视频|camera|video
过期|到期|效期|保质期|超期|expiry|expire
报警|告警|警报|alarm
能耗|用电|电量|电耗|energy|power
库存|存货|stock|inventory
盘点|清点|stocktake|count
领料|发料|取料|material request|material issue
齐套|配套|kitting
批次|批号|lot|batch
序列号|一件一码|serial number
条码|二维码|扫码|barcode|qr code
标签|贴标|label
打印机|printer
委外|外协|外包加工|outsourcing|subcontract
供应商|供货商|supplier|vendor
客户|customer
采购|purchase|procurement
销售|sales
发票|invoice
成本|cost
审批|审核|批准|approval|approve
权限|授权|permission|role
账号|帐号|用户名|account|username
密码|口令|password
登录|登陆|sign in|login
锁定|锁住|锁死|lock
备份|backup
恢复|还原|restore
升级|更新版本|upgrade|update
降级|回退|回滚|老版本|旧版本|downgrade|rollback
生产环境|正式环境|正式上线|正式使用|production
每天|每日|daily
版本|version|release
迁移|migration|migrate
安装|install|installation
部署|上线部署|deploy|deployment
服务器|主机|server
数据库|database
端口|port
网络|network
断网|离线|没网|网络中断|offline|disconnected
容器|docker|container
镜像|image
环境变量|environment variable
命令行|command line
日志|log
审计|操作记录|audit
接口|api|interface
集成|对接|打通|integration
附件|attachment
上传|upload
下载|download
导入|import
导出|export
模板|template
报表|报告|report
看板|大屏|电子看板|dashboard|screen
手机|移动端|手机端|mobile|phone|pwa
浏览器|browser
时区|time zone
语言|多语言|language
中文|chinese
通知|提醒|消息推送|notification
大模型|语言模型|人工智能|智能助手|ai|llm|model
智能体|agent
知识库|文档检索|knowledge base|rag
助手|assistant
限额|上限|配额|limit|quota
开关|启用|打开|switch|enable|turn on
关闭|停用|禁用|disable|turn off
默认|缺省|default
演示|示范|demo
采集|数采|数据采集|collect|collector
点位|采集点|测点|tag|tag point|point
点表|point table|tag list
数据源|data source
网关|gateway
协议|protocol
订阅|subscribe|subscription
驱动|driver
平面图|布局图|layout|floor plan
三维|3d|立体
数字孪生|孪生|digital twin
仿真|模拟器|simulator|simulation
回放|重放|replay|replayer
反向代理|reverse proxy|proxy
证书|certificate|https|tls
防火墙|firewall
加密|encryption|encrypt
单点登录|统一登录|sso|oidc
白名单|allow list|allow-list|whitelist
密钥|秘钥|api key|key
许可证|开源协议|license
内存|memory|ram
显卡|gpu
操作系统|windows|linux
切换|换到|switch over
步骤|流程|step
要求|条件|requirement|require
支持|support
负责人|责任人|owner
培训|training
验收|acceptance
实施|上线|implementation|go-live
主数据|基础资料|master data
期初库存|opening stock
班次|shift
班组|team
员工|人员|employee
工位|工作站|station|workstation
产线|生产线|line
车间|workshop
工厂|厂区|plant|factory
工艺路线|工艺流程|routing|route
工序|process|operation
缺陷|不良|defect
返修|返工|rework
报废|scrap
让步接收|特采|concession
冻结|hold|freeze
召回|recall
客诉|客户投诉|complaint
校准|calibration
量具|检具|gauge
`.trim().split('\n').map((l) => l.split('|'));
