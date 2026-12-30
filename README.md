<div align="center">

<img src="docs/images/banner-zh.gif" alt="蜂元售前智能体（SmartPresales）：开源的 AI 售前演示与实施智能体" width="100%" />

<h3>会操作浏览器、会讲解、会答疑的开源 AI 售前智能体</h3>

<p>
  <a href="#让每个人都能讲好一场软件演示">核心价值</a> ·
  <a href="#我们在哪些地方做得不一样">有什么不同</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="docs/user-manual.md">使用手册</a> ·
  <a href="docs/pack-format.md">做自己的产品包</a> ·
  <a href="https://github.com/HoneyMeta/SmartMOM">SmartMOM</a>
</p>

<p>
  <a href="https://github.com/HoneyMeta/SmartPresales/stargazers"><img src="https://img.shields.io/github/stars/HoneyMeta/SmartPresales?style=flat-square&logo=github&color=yellow" alt="Stars" /></a>
  <a href="https://github.com/HoneyMeta/SmartPresales/releases"><img src="https://img.shields.io/github/v/release/HoneyMeta/SmartPresales?style=flat-square&color=blue" alt="Release" /></a>
  <a href="https://github.com/HoneyMeta/SmartPresales/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/HoneyMeta/SmartPresales/ci.yml?branch=main&style=flat-square&label=CI" alt="CI" /></a>
  <a href="https://github.com/HoneyMeta/SmartPresales/releases"><img src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4?style=flat-square" alt="Windows 10 | 11" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--or--later-006E78?style=flat-square" alt="License: AGPL-3.0-or-later" /></a>
</p>

<p>
  <a href="README.md"><img src="https://img.shields.io/badge/简体中文-006E78?style=flat-square" alt="简体中文" /></a>
  <a href="README.en.md"><img src="https://img.shields.io/badge/English-d9d9d9?style=flat-square" alt="English" /></a>
</p>

<a href="https://www.honeymeta.com/smartpresales/"><img src="https://img.shields.io/badge/%E8%8E%B7%E5%8F%96%E5%95%86%E4%B8%9A%E7%89%88-%E5%9B%A2%E9%98%9F%E6%9C%8D%E5%8A%A1%20%C2%B7%20%E8%A1%8C%E4%B8%9A%E4%BA%A7%E5%93%81%E5%8C%85%20%C2%B7%20%E8%81%94%E7%B3%BB%E6%88%91%E4%BB%AC-D9822B?style=for-the-badge" alt="获取商业版：团队服务 · 行业产品包 · 联系我们" /></a>

</div>

**蜂元售前智能体（SmartPresales）** 是一个开源的 Windows 桌面客户端，用来给客户演示 MES、ERP、CRM 这类网页软件。它按审过的脚本自己操作 Chrome，边操作边语音讲解、显示字幕、圈出重点；客户随时可以打断提问，它打开相关的页面回答完，再从断点接着讲。

它是我们做 [蜂元智能 MOM](https://github.com/HoneyMeta/SmartMOM) 时给自己做的工具：MOM 有几千个页面，新同事很难在短时间里学会讲。装好就能试，自带两款开源软件的完整演示；换成你自己的软件，做一个产品包就行，不用写代码。

<p align="center">
  <img src="docs/images/overview-zh.webp" alt="一份产品包，从第一次演示用到上线：现场演示、客户答疑、会议助理、客户带练、上线核对、讲解视频" width="88%" />
</p>

---

## 让每个人都能讲好一场软件演示

演示复杂软件最怕两件事：讲的人记不住下一步点哪里，或者客户问深一点就答不上来。

**讲解交给脚本，人只管和客户说话**

一场演示由脚本带着走：打开哪个页面、点哪里、圈出什么、说什么话，事先都写好、审过。讲的时候它自己操作、自己配音，你看着控制台控场，暂停、跳步、换一版短的都行。想自己讲也可以换成陪讲：它负责操作和提词，必讲的步骤漏了会提醒你。

<p align="center">
  <img src="docs/images/demo.webp" alt="自动演示：操作、讲解、字幕和圈出的重点" width="88%" />
</p>

**客户打断提问，不用再说“我回去确认一下”**

客户问“这个能不能按批次追”，演示停下来，它打开相关的页面，边点边讲，只看不改。答案来自你审过的标准问答和产品资料，带出处；资料里没有的不编，记下来会后跟进。价格、工期这类问题只念固定答复。

它把售前到实施的几件事放在同一套内容上：

* **开会时有人递话**：线上会议转写双方的话，客户说完停下来，浮窗里写出一两句可以直接说的答复，只有你看得到。会后列出要跟进的问题，记录分客户版和内部版导出。
* **脚本照着录就行**：照平时那样操作一遍，它录成脚本，再根据资料起草讲解词。一份长脚本可以改短成给老板看的版本。
* **讲完接着教**：培训客户时，学员自己操作，它出题、判断对错、给提示，记录谁哪里不熟。
* **上线逐项核对**：实施清单一项项推进，产品有 MCP 接口的自动核对，最后导出 Excel。
* **一键变成视频**：脚本导出成带配音、字幕的 MP4，默认 2K，最高 4K，发给没到场的人看。

## 我们在哪些地方做得不一样？

### 1. 脚本为主，AI 兜底
让大模型现场决定点哪里，同一个演示今天能走通，明天可能走不通，当着客户的面不敢用。这里反过来：固定步骤不调用大模型，每次都一样；大模型只用来回答提问、起草讲解词，以及按钮换了位置时帮忙找回来。

每一步都会核对结果。页面打不开、按钮找不到时，先试别的定位方式，再不行放备用图继续讲，不会停在那里。会改数据的操作只来自脚本，被打断后续讲不会重复提交，AI 也不会自己新建或删除单据。

### 2. 答案有出处，不替你乱承诺
检索用关键词加向量，再重排一遍，支持 Word、PDF、PPT、Excel、网页和图片。回答优先用你审过的标准问答，其次才是资料，并写明来自哪一份；对不上资料的句子会被拦下来。报价、工期、合同这些话题只念固定答复。

### 3. 断网也能讲，不用显卡
检索、重排、语音识别都有离线模型，讲解语音可以提前生成好。大模型和语音服务自己选：通义千问、DeepSeek、豆包、智谱、Kimi、OpenAI，或任何 OpenAI 兼容接口，包括你自己部署的。Key 加密存在你的电脑上，一个都不填也能演示。

### 4. 要哪个演示，下载哪个
新做好的演示放在客户端的“可下载的演示”里，点哪个下哪个，不用等新版本。每个都可以带讲解录音，下载后不用配置语音就能讲。目录带签名，下载的文件会核对；你改过的产品包更新前先问，原来的整份留作备份。

### 5. 换成你自己的软件，不用写代码
产品包只有 YAML 和文档：讲解脚本、资料、标准问答、上线清单。脚本能录，讲解词能让 AI 起草，做好以后打成一个文件发给同事。产品包按你自己的条款授权，不受 AGPL 约束，见 [例外声明](LICENSE-EXCEPTION.md)。

---

## 界面预览

| | |
|---|---|
| ![控制台：讲到哪一步、下一步是什么、客户可能会问什么](docs/images/console.png) | ![会议助理：左边是双方的话，右边是可以说的答复](docs/images/meeting.png) |
| **控制台**：讲到哪一步、下一步是什么、客户可能会问什么 | **会议助理**：左边是双方的话，右边是可以说的答复 |
| ![脚本编辑：步骤、讲解词、操作和要圈出的位置](docs/images/scripts.png) | ![知识库：资料、标准问答和检索测试](docs/images/knowledge.png) |
| **写脚本**：录制操作、改讲解词、试跑、截备用图 | **知识库**：资料、标准问答，能先试问一遍 |
| ![实施清单：逐项推进，自动核对](docs/images/delivery.png) | ![发布：导出视频](docs/images/publish.png) |
| **实施清单**：上线检查逐项推进，能自动核对的自动核对 | **导出视频**：默认 2K，可选 4K，配音、字幕、圈出的重点都在画面里 |
| ![选脚本：按听的人和时间长短挑](docs/images/demo.png) | ![产品包：可下载的演示和讲解录音](docs/images/packs.png) |
| **选脚本**：老板、IT、生产各有一套，时间长短也能挑 | **下载演示**：要哪个下哪个，连讲解录音一起下，断网也能讲 |

演示时还有一条浮窗，可以拖到任意位置；只有一块屏时，用手机扫码遥控。

---

## 快速开始

需要 Windows 10 或 11、Google Chrome 137 以上。

1. 从 [发布页](https://github.com/HoneyMeta/SmartPresales/releases) 下载安装程序，或者免安装的 zip。安装包没有代码签名，Windows 提示未知发布者时，点“更多信息 → 仍要运行”。
2. 第一次打开时，选一家大模型服务商，粘贴 API Key；下载离线模型。两样都可以先跳过。
3. 填演示系统的地址和演示账号。没有现成的，可以先在自己电脑上[跑一套 SmartMOM](https://github.com/HoneyMeta/SmartMOM#快速开始)，一条 Docker 命令，自带示范工厂的数据。
4. 选“快速版”，点“开始演示”。

> 请连专门的演示环境，不要连客户的正式系统。有些步骤会真的新建单据。

自带的产品包：

| 产品包 | 脚本 |
|---|---|
| [蜂元智能 MOM](https://github.com/HoneyMeta/SmartMOM)：制造运营管理 | 快速版、老板版、生产版、IT 版、全貌版 |
| [蜂元智能LDAR](https://github.com/HoneyMeta/SmartLDAR)：泄漏检测与修复 | 快速版、企业版、检测机构版 |

<details>
<summary><b>展开查看：一场演示从头到尾怎么进行</b></summary>

1. **选脚本。** 按听众和时长选，可以只讲其中几章。
2. **演示前自检。** 检查演示地址、登录、语音、大模型和知识库，有问题会说怎么处理。
3. **开始。** 客户看 Chrome 窗口，你看控制台。
4. **客户提问。** 演示停下来，打开相关页面边操作边回答，客户可以接着追问；点“继续”，从断点接着讲。
5. **结束。** 自动生成记录：讲了哪些、客户问了什么、哪些要会后答复。可以让 AI 整理跟进要点，导出 Word。

</details>

<details>
<summary><b>展开查看：需要哪些 API Key</b></summary>

都可以不填，填了更好用。Key 加密保存在你的电脑上。

| 用途 | 可以选 | 不填时 |
|---|---|---|
| 回答提问、起草讲解词 | 通义千问、DeepSeek、豆包、智谱、Kimi、OpenAI 等，或任何 OpenAI 兼容接口，包括自己部署的模型 | 按标准问答和资料原文回答 |
| 讲解的声音 | MiniMax、豆包、阿里云百炼、Fish Audio、OpenAI 兼容接口 | 用下载的讲解录音，没有录音用 Windows 系统语音或离线语音 |
| 检索和重排 | OpenAI 兼容接口 | 用离线模型 |
| 听懂语音提问、会议转写 | OpenAI 兼容接口 | 用离线模型 |
| 会议里判断要不要帮忙 | 小模型就够，智谱有免费的；也可以用 Cloudflare Workers AI 每天的免费额度，国内连接时快时慢 | 只提示标准问答 |

Fish Audio 的免费模型按它的条款只能用于测试和非商业用途，正式给客户讲请用付费模型或别家的语音。

</details>

<details>
<summary><b>展开查看：从源码运行</b></summary>

```bash
git clone https://github.com/HoneyMeta/SmartPresales.git
cd SmartPresales
pnpm install
pnpm --filter @smartpresales/extension build
pnpm --filter smartpresales-desktop dev
```

开发环境和规则见 [CONTRIBUTING.md](CONTRIBUTING.md)。

</details>

---

## 完整功能清单

<details>
<summary><b>展开查看</b></summary>

| 模块 | 功能 |
|---|---|
| **演示** | • 自动讲解、陪讲两种方式；演示前自检；按章节选讲，暂停、跳步、断点续讲<br>• 语音讲解、字幕、在网页里圈出重点；语速可调；备用图<br>• 浮窗、全局快捷键、手机扫码遥控和提词 |
| **答疑** | • 文字、语音、手机提问；打开相关页面边操作边讲，只看不改；追问<br>• 标准问答、固定答复、带出处的资料检索；没有答案的记入待跟进 |
| **会议助理** | • 转写双方的话，识别用离线模型<br>• 客户说完自动写出可以说的答复，默认关，每场单独打开<br>• 请求 Windows 把提示窗口排除在共享画面之外，不同会议软件效果不同，开会前先检查<br>• 会后跟进清单，分客户版和内部版导出 |
| **脚本** | • 可视化编辑、录制操作、AI 起草讲解词、长脚本改短<br>• 试跑、换了位置的按钮自动找回并提示保存、提前生成语音 |
| **知识库** | • Word、PDF、PPT、Excel、Markdown、网页、图片<br>• 关键词和向量混合检索、重排；离线模型 |
| **带练** | • 学员自己操作，出题、判断、提示，记录掌握情况 |
| **实施清单** | • 逐项推进，通过产品的 MCP 接口自动核对，导出 Excel |
| **视频** | • 导出 720p、1080p、2K、4K 的 MP4，带配音和字幕 |
| **演示下载** | • 单个下载、更新演示和讲解录音，断点续传，签名和文件核对 |
| **其他** | • 应用内更新，演示和开会时不打扰；导入导出产品包 |

</details>

## 系统架构

* `apps/desktop`：Windows 客户端，Electron + Vue 3。
* `packages/core`：脚本引擎、检索、问答、语音、大模型接口，不依赖界面。
* `packages/extension`：Chrome 扩展，用来操作网页、画字幕和圈重点。
* `packs`：自带的产品包。

更多见 [架构说明](docs/architecture.md)，产品包的写法见 [产品包格式](docs/pack-format.md)。

## 最新版本

**v0.7.0**

- 新演示可以在客户端里单个下载，连同讲解录音，不用等新版本。
- 导出视频默认 2K，可选 4K，画面和字幕更清楚。
- 随程序带来的产品包有新版时，没有改过的自动更新，改过的保留。

完整记录见 [CHANGELOG.md](CHANGELOG.md)。

---

## 开源版与商业版

本仓库是完整的 Windows 客户端，不限功能、人数和使用时间。商业版用的也是这个客户端，多出来的是服务端、行业内容和服务。

| | 开源版 | 商业版 |
|---|---|---|
| 客户端：演示、答疑、会议助理、脚本、带练、清单、导出视频 | ✅ | ✅ 同一个程序 |
| 产品包 | 蜂元智能 MOM、蜂元智能LDAR，自己做的不限 | 另有行业产品包，也可以按你的产品定制 |
| 团队服务：员工账号、按人分配产品、统一的模型额度、客户档案和客户问题库、客户试用站点、演示记录汇总 | – | ✅ |
| 官网讲解：访客自己看、自己问、留下联系方式 | – | ✅ |
| 产品内置讲解：客户在你的产品里直接看演示、提问 | – | ✅ |
| 部署 | 自己的电脑 | SaaS，或者装在你们自己的服务器上 |
| 支持 | GitHub Issues | 实施、培训和技术支持 |

商业版见 [官网](https://www.honeymeta.com/smartpresales/)，或联系 dev@honeymeta.com。

## 目前的限制

- 客户端只支持 Windows，只支持 Google Chrome。
- 只能演示网页软件，不能演示桌面程序和手机 App。
- 界面、检索和语音按中文做的。

## 参与贡献

遇到问题或者有想法，欢迎提 [Issue](https://github.com/HoneyMeta/SmartPresales/issues)。改代码之前先看 [CONTRIBUTING.md](CONTRIBUTING.md)。给别的软件做了产品包、愿意公开的，也欢迎告诉我们。

如果它帮你讲好了一场演示，点个 Star，让更多做售前和实施的人看到。

## 许可证

[AGPL-3.0-or-later](LICENSE)，附带对产品包、视频和被演示软件的[例外声明](LICENSE-EXCEPTION.md)。闭源集成需要[商业授权](COMMERCIAL-LICENSE.md)。用到的第三方组件见 [THIRD-PARTY.md](THIRD-PARTY.md)。

蜂元科技（郑州）有限责任公司 · [www.honeymeta.com](https://www.honeymeta.com) · dev@honeymeta.com
