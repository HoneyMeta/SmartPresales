# 产品包格式

一个产品包装着演示一款软件所需的全部内容：脚本、资料、问答口径和实施清单。换一个产品包，就能演示另一款软件，不用改程序。

产品包只放数据，不放代码、命令和密码。演示地址、账号、密码、重置命令是每台电脑自己的设置，存在本机。

大部分内容在客户端里就能编辑。本页写给想直接改文件，或者用别的工具批量生成产品包的人。

## 目录结构

```
smartmom/
  pack.yaml              产品信息、演示地址、登录方式、读音、术语
  qa.yaml                标准问答、敏感话题的固定答复
  pages.yaml             回答提问时可以打开给客户看的页面
  scripts/*.yaml         演示脚本，一个文件一个
  knowledge/**           资料：md、txt、html、docx、pdf、pptx、xlsx、csv、图片
  checklists/*.yaml      实施清单
  assets/**              备用图片
```

客户端导出的 `.spack` 文件就是这个目录的 zip 压缩包。导入时只接受上面列出的文件类型，其余文件一律丢弃。

YAML 里写错字段名会直接报错，并指出是哪个文件、哪一项。以下示例取自仓库里的两个产品包：[packs/smartmom](../packs/smartmom) 和 [packs/smartldar](../packs/smartldar)。

## pack.yaml

```yaml
id: smartldar                      # 小写字母、数字、短横线
name: 蜂元智能LDAR
version: 1.0.0
desc: 开源的泄漏检测与修复系统
vendor: 蜂元科技（郑州）有限责任公司
license: AGPL-3.0-or-later
baseUrl: http://localhost:18650    # 默认演示地址，每台电脑可以改
hosts: ["*.example.com"]           # 除了演示地址，还允许打开哪些网站
login:
  check: { visible: "[data-test=top-bar]" }     # 看到它就算已登录
  url: /login
  user: input[autocomplete=username]
  password: input[autocomplete=current-password]
  submit: button.go
  defaultUser: demo-manager
  note: 显示在账号旁边的说明
heading: [".page-head", main h1]    # 可以不写：页面标题在哪儿，这一步没写高亮时圈它
apiAuth: { key: mes_token }        # 接口令牌存在浏览器 localStorage 的哪个键里；用 cookie 登录的软件不用写
reset: { method: POST, url: /api/demo/reset }   # 软件自带重置接口时才写
pronunciations:
  - { from: MES, to: M E S }       # 语音容易念错的词
terms: [工单, 报工]                 # 产品术语，检索和语音识别用
synonyms:
  - [报工, 工序完工汇报]            # 意思相同的说法
mcp: { url: "http://localhost:8900/mcp" }       # 实施清单自动核对用，只查询
```

只能打开 `baseUrl` 和 `hosts` 里的网站，其他地址一律拒绝。

会改数据的脚本不会出现在团队登记的客户站点里。专门用来练习的示范站点例外：在 `pack.yaml` 里用 `practiceSite` 写明它的网址，再在脚本开头写 `practice: true`，这个脚本就只在这一个站点里出现。

## 脚本

脚本分章（`sections`），每章有若干步（`steps`）。

```yaml
id: quick
title: 快速版
desc: 五步看清楚这套系统管什么
audience: 第一次了解的人
sections:
  - id: open
    title: 先看全局
    enter: { url: /, actions: [{ do: closeDialogs }] }     # 从中间开始讲，或者中断后回来时，先回到这个状态
    steps:
      - id: home
        title: 工作台
        must: true                 # 必讲。跳过了会写进演示记录
        say: 一上来就看到今天要紧的事。还有几处没修，有没有超期。
        cue: 这里停一下，等客户看清楚         # 只有讲的人看得到
        actions:
          - { do: goto, url: / }
          - { do: highlight, target: .kpis, at: 1, optional: true }
        check: { visible: .kpis }
        qa:
          - q: 这些数据是真的吗
            a: 不是，演示环境里的数据都是虚构的。
```

### 步骤

| 字段 | 说明 |
|---|---|
| `say` | 讲解词，念出来，也是字幕 |
| `cue` | 提示讲的人自己，客户看不到 |
| `actions` | 操作，按书写顺序做 |
| `timing` | `with` 边讲边做（默认），`before` 先做再讲，`after` 讲完再做 |
| `points` | 讲的时候逐条圈出的要点：`{ text, target, click }` |
| `check` | 做完后页面应该是什么样。对不上时按 `onFail` 处理 |
| `onFail` | `fallback` 放备用图继续讲（默认），`skip` 跳过，`stop` 停下来等人 |
| `fallbackImage` | `assets/` 里的备用图。试跑时可以自动截取 |
| `must` | 必讲 |
| `qa` | 客户可能会问的问题和答案，回答时优先使用 |
| `train` | 带练题：`{ task, target, expect, hint }`。不写就按这一步的操作自动出题 |

### 操作

| `do` | 参数 | 说明 |
|---|---|---|
| `goto` | `url` | 打开页面，相对地址接在演示地址后面 |
| `click` | `target`、`count`、`button` | 点击 |
| `type` | `target`、`text`、`clear`、`enter` | 输入 |
| `select` | `target`、`option` | 选下拉框，网页自制的下拉框也支持 |
| `press` | `keys` | 按键，例如 `Enter`、`Control+S` |
| `hover` | `target` | 鼠标移上去 |
| `scroll` | `target`、`to`、`by` | 滚动 |
| `highlight` | `target`、`caption`、`style` | 圈出来，`style` 可以是 `ring` 或 `spotlight` |
| `unhighlight` | | 取消圈出 |
| `closeDialogs` | | 关掉打开的弹窗 |
| `wait` | `ms` 或 `for` | 等一段时间，或者等到某个条件成立 |
| `fetch` | `url`、`save` | 用演示账号查一条数据，存成变量 |

每个操作都可以加：

| 参数 | 说明 |
|---|---|
| `at` | 念到第几句时做，从 0 数；也可以写 `"50%"` |
| `optional` | 做不成也没关系 |
| `if`、`unless` | 条件成立（不成立）时才做 |
| `timeout` | 最多等多少毫秒，默认 8000；打开页面 30000，查数据 15000 |
| `writes` | 会改演示系统里的数据 |

**顺序。** 操作总是按书写顺序做。写了 `at` 的，等念到那一句；没写的，紧跟在前一个操作后面。前面都没有 `at` 时，开口讲之前就做。所以“念到第二句时点添加，然后填表、保存”只要在“点添加”上写 `at: 1`。

**会改数据的操作一定要写 `writes: true`。** 中断后续讲、退回上一步时，它们不会重做；找不到按钮时，也不会让 AI 去猜。它前后只为这次操作服务的打开、等待、确认也一并标上。

**高亮框。** 讲解时页面上一直有一个框：

- 第一个 `highlight` 还没到时，先圈它要圈的地方；整步都没写的，圈页面上的主要内容或标题。所以不用为了“别空着”去写 `highlight`，只在讲到具体哪一块时写。
- 同一句里写几个 `highlight`，会在这句话里依次圈过去，适合“工具栏、筛选、列”这样一口气点几样的句子。顺序照讲解词里说的先后写。
- 圈小一点、准一点。把整个页面都圈起来，等于没圈。

**变量。** `fetch` 存下的值，后面用 `{名字}` 引用。演示数据的编号经常变，用它打开“最新的一张工单”：

```yaml
- { do: fetch, url: "/api/e/work_order?size=1&page=1", save: { id: items.0.id } }
- { do: goto, url: "/e/work_order?id={id}" }
```

### 怎么指定页面上的东西

直接写字符串就是 CSS 选择器。也可以写成对象：

```yaml
target: .kpis
target: { testid: save }                          # data-testid、data-test、data-tour、data-cy
target: { role: button, name: 保存 }               # 角色加名字
target: { label: 计划数量 }                         # 表单项的标签
target: { text: 生产中 }                            # 显示的文字
target: { role: button, name: 确定, within: { css: .el-message-box } }   # 只在某个区域里找
target: [{ testid: save }, { role: button, name: 保存 }]                 # 写几个，前面的找不到就试后面的
```

还有 `placeholder`、`xpath`、`exact`（名字完全一致）、`nth`（第几个，从 0 数，-1 是最后一个）。

优先用 `testid`、`label`、`role`。`div > span:nth-child(3)` 这类写法，页面稍有改动就失效，打开产品包时会给出提醒。

### 条件

用在 `check`、`if`、`unless`、`wait.for`、`expect` 里：

```yaml
{ visible: .kpis }                         # 看得到
{ hidden: .el-dialog }                     # 看不到
{ text: 已保存 }                            # 页面上有这段文字
{ url: /production/gantt }                 # 网址包含；写成 /正则/ 按正则匹配
{ value: { target: { label: 数量 }, equals: "200" } }
{ all: [ … ] }   { any: [ … ] }   { not: … }
```

## qa.yaml

```yaml
answers:                           # 标准问答，问法接近时直接用
  - id: offline
    q: [现场没有网络怎么办, 能离线检测吗]
    a: 可以离线检测。出发前把任务包下载到手机。
    tags: [检测]
sensitive:                         # 不能随便答的话题，只念固定答复，不经过大模型
  - topic: 报价
    keywords: [多少钱, 报价, 价格]
    reply: 费用要看装置数量，请商务同事给您正式报价。
unknownReply: 这个我手头没有准话，先记下来，请我们的同事给您准确答复。
```

标准问答里已经有明确答案的问题，优先用标准问答，不会被敏感话题拦下。比如“开源版要钱吗”可以写进标准问答。

## pages.yaml

客户提问时，助手从这里挑相关的页面打开，边操作边讲。没有这个文件时，只能用脚本里走过的页面。

```yaml
- { url: /repairs, title: 维修任务, where: 维修, desc: 发现泄漏就生成维修任务，按修复时限跟踪到复测合格 }
- { url: /emission, title: 排放核算, where: 核算与报告, desc: 用相关方程法和平均排放系数法核算年度排放量 }
```

- `title` 和 `desc` 用来判断页面和问题有没有关系，写客户会说的词。`where` 是它在菜单里的位置。
- 有的页面要先指定一条记录才有内容，比如追溯。在地址里写 `{名字}`，用 `lookup` 说明从哪个接口取，打开前会先查一条：

  ```yaml
  - url: /trace?sn={sn}
    title: 质量追溯
    desc: 查一个零件走过哪些工序、在哪台设备上做的、发给了谁
    lookup: { url: "/api/e/part?size=1&page=1", save: { sn: items.0.sn } }
  ```

- 只放**打开以后不会改动数据**的页面。助手在这些页面上也只看不改：名字里带“保存、提交、删除、审批”这类字的按钮一律不点。

## 实施清单

```yaml
id: go-live
title: 上线检查
groups:
  - title: 基础数据
    items:
      - id: material
        title: 物料主数据导入完成
        how: 导入后抽查十条，和原系统核对。
        owner: 关键用户
        training: production#p-new                 # 关联带练：脚本 id，或者 脚本 id#步骤 id
        auto: { tool: query_records, args: { entity: material, limit: 1 }, path: total, op: ">=", value: 1 }   # 通过产品的 MCP 接口自动核对
```

`op` 可以是 `exists`、`>=`、`>`、`==`、`contains`。

## 检查脚本

- 客户端里打开脚本，点“试跑”。从头到尾快速走一遍，不放声音；会改数据的操作只检查、不执行。
- 命令行里在真实的演示环境上完整播放，`--times 10` 连播十遍，`--dry` 只试跑：

```bash
node tests/e2e/play.ts smartmom production --base http://localhost:8900 --password <演示密码> --times 5
```

## 写讲解词

- 像当面讲给客户听那样写，一句话别太长。先说客户能得到什么，再说点了哪里。“赋能”“一站式”“不仅……还……”、一口气排五六个名词，念出来都像在背稿子。语音按句号、问号、感叹号断句，`at` 也按这个数。
- 一步讲一件事，三到五句。先说客户关心什么，再说系统怎么做。
- 不要写做不到的事。写完自己听一遍，念错的词加进读音表。

## 许可

产品包可以用你自己的条款授权，不受本软件 AGPL 许可的约束，见 [LICENSE-EXCEPTION.md](../LICENSE-EXCEPTION.md)。
