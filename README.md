<div align="center">

<img src="docs/images/banner-zh.jpg" alt="蜂元售前智能体（SmartPresales）：开源的 AI 售前演示与实施智能体" width="100%" />

<h3>会自己操作浏览器、会讲解、会答疑的开源售前实施智能体</h3>

<p>
  <a href="#它能做什么">它能做什么</a> ·
  <a href="#一场演示是怎么进行的">怎么用</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="docs/user-manual.md">使用手册</a> ·
  <a href="docs/pack-format.md">做自己的产品包</a> ·
  <a href="#开源版和商业版">开源版和商业版</a>
</p>

<p>
  <a href="https://github.com/HoneyMeta/SmartPresales/releases"><img src="https://img.shields.io/github/v/release/HoneyMeta/SmartPresales?style=flat-square&color=blue" alt="Release" /></a>
  <a href="https://github.com/HoneyMeta/SmartPresales/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/HoneyMeta/SmartPresales/ci.yml?branch=main&style=flat-square&label=CI" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--or--later-006E78?style=flat-square" alt="License: AGPL-3.0-or-later" /></a>
</p>

<p>
  <a href="README.md"><img src="https://img.shields.io/badge/简体中文-006E78?style=flat-square" alt="简体中文" /></a>
  <a href="README.en.md"><img src="https://img.shields.io/badge/English-d9d9d9?style=flat-square" alt="English" /></a>
</p>

</div>

**蜂元售前智能体（SmartPresales）** 是一个开源的 Windows 桌面客户端，给客户演示 MES、ERP、CRM 这类网页软件用。它按审过的脚本自己操作 Chrome，边操作边语音讲解、显示字幕；客户随时可以打断提问，它根据产品资料回答，再从断点接着讲。

复杂的软件不好演示：售前要先学很多行业知识，现场又容易忘了下一步点哪里，客户问深一点就答不上来。把这些写进产品包，新人也能讲好一场演示。线上会议时，它还能听着客户的话，把可以说的答复悄悄写给你看。同一套内容还能拿去培训客户、核对上线清单、做成视频。

<p align="center"><img src="docs/images/demo.gif" alt="自动演示：操作、讲解、字幕" width="88%" /></p>

## 它能做什么

| | |
|---|---|
| **自动演示** | 按脚本操作 Chrome，配音讲解，字幕和圈出的重点画在网页里。人只管控场：暂停、跳步、回答问题 |
| **陪讲** | 你来讲，它负责操作和提词。必讲的步骤漏了会提醒 |
| **边操作边答疑** | 客户打断提问，文字、语音、手机都行。它打开相关的页面，边点边讲，只看不改。答案来自标准问答和资料，有出处；资料里没有就记下来，不编。价格、工期只念固定答复 |
| **会议助理** | 开会时转写双方的话。客户说完停下来，它判断要不要帮忙，需要时在浮窗里写出一两句能直接说的话，只有你看得到。会后列出要跟进的问题，记录可以分客户版和内部版导出 |
| **写脚本** | 照平时那样操作一遍，它录成脚本，再根据资料起草讲解词。一份长脚本可以改短成给老板看的版本 |
| **带练** | 培训客户时，学员自己操作，它出题、判断对错、给提示，记录谁哪里不熟 |
| **实施清单** | 上线检查逐项推进，能通过产品的 MCP 接口核对的自动核对 |
| **导出视频** | 把脚本变成带配音、字幕的 MP4，发给客户或发视频号 |
| **自动更新** | 有新版本会提示，点一下就装好。演示和开会时不打扰 |

## 和直接让 AI 操作浏览器有什么不同

让大模型现场决定点哪里，同一个演示今天能走通，明天可能走不通，当着客户的面不敢用。这里反过来做：

- **脚本为主，AI 兜底。** 固定步骤不调用大模型，每次都一样。大模型只用来回答提问、起草讲解词，以及按钮换了位置时帮忙找回来。
- **每一步都核对结果。** 页面打不开、按钮找不到时，先试别的定位方式，再不行放备用图继续讲，不会停在那里。
- **会改数据的操作只来自脚本。** 被打断后续讲时不会重复提交，AI 也不会自己新建、删除单据。
- **断网也能讲。** 讲解语音可以提前生成；检索、重排、语音识别有离线模型，不用显卡。

## 一场演示是怎么进行的

1. **选脚本。** 按听众和时长选，可以只讲其中几章。
2. **演示前自检。** 检查演示地址、登录、语音、大模型和知识库，有问题会说怎么处理。
3. **开始。** 客户看 Chrome 窗口，你看控制台：讲到哪一步、下一步是什么、客户可能会问什么。只有一块屏时，用手机扫码遥控。
4. **客户提问。** 演示停下来，打开相关页面边操作边回答，客户可以接着追问；点“继续”，从断点接着讲。
5. **结束。** 自动生成记录：讲了哪些、客户问了什么、哪些要会后答复。可以让 AI 整理跟进要点，导出 Word。

<p align="center"><img src="docs/images/console.png" alt="控制台" width="88%" /></p>

线上会议时打开会议助理，客户说完，可以说的答复就写在右边：

<p align="center"><img src="docs/images/meeting.png" alt="会议助理：左边是双方的话，右边是可以说的答复" width="88%" /></p>

## 自带的产品包

不用准备资料，先拿这两款开源软件试：

| 产品包 | 脚本 |
|---|---|
| [蜂元智能 MOM](https://github.com/HoneyMeta/SmartMOM)：制造运营管理 | 快速版、老板版、生产版、IT 版、全貌版 |
| [蜂元智能LDAR](https://github.com/HoneyMeta/SmartLDAR)：泄漏检测与修复 | 快速版、企业版、检测机构版 |

演示你自己的软件，做一个产品包就行，只有 YAML 和文档，不用写代码，见 [产品包格式](docs/pack-format.md)。产品包可以按你自己的条款授权，不受 AGPL 约束，见 [例外声明](LICENSE-EXCEPTION.md)。

## 快速开始

需要 Windows 10 或 11、Google Chrome 137 以上。

1. 从 [发布页](https://github.com/HoneyMeta/SmartPresales/releases) 下载安装程序，或者免安装的 zip。
2. 第一次打开时，选一家大模型服务商，粘贴 API Key；下载离线模型。两样都可以先跳过。
3. 填演示系统的地址和演示账号。
4. 选“快速版”，点“开始演示”。

**请连专门的演示环境，不要连客户的正式系统。** 有些步骤会真的新建单据。

### 需要哪些 API Key

都可以不填，填了更好用。Key 加密保存在你的电脑上。

| 用途 | 可以选 | 不填时 |
|---|---|---|
| 回答提问、起草讲解词 | 通义千问、DeepSeek、豆包、智谱、Kimi、OpenAI 等，或任何 OpenAI 兼容接口，包括自己部署的模型 | 按标准问答和资料原文回答 |
| 讲解的声音 | Fish Audio（有免费模型）、MiniMax、豆包、阿里云百炼、OpenAI 兼容接口 | 用 Windows 系统语音 |
| 检索和重排 | OpenAI 兼容接口 | 用离线模型 |
| 听懂语音提问、会议转写 | OpenAI 兼容接口 | 用离线模型 |
| 会议里判断要不要帮忙 | 小模型就够，智谱有免费的；也可以用 Cloudflare Workers AI 每天的免费额度，国内连接时快时慢 | 只提示标准问答 |

## 开源版和商业版

本仓库是完整的 Windows 客户端，不限功能、人数和使用时间。商业版用的也是这个客户端，多出来的是服务端、行业内容和服务。

| | 开源版 | 商业版 |
|---|---|---|
| 客户端：演示、答疑、会议助理、脚本、带练、清单、导出视频 | 有 | 有，同一个程序 |
| 产品包 | 蜂元智能 MOM、蜂元智能LDAR，自己做的不限 | 另有行业产品包，也可以按你的产品定制 |
| 团队服务：员工账号、按人分配产品、统一的模型额度、客户试用站点、演示记录汇总 | | 有 |
| 官网讲解：访客自己看、自己问、留下联系方式 | | 有 |
| 产品内置讲解：客户在你的产品里直接看演示、提问 | | 有 |
| 部署 | 自己的电脑 | SaaS，或者装在你们自己的服务器上 |
| 支持 | GitHub Issues | 实施、培训和技术支持 |

需要商业版，请联系 dev@honeymeta.com。

## 从源码运行

```bash
git clone https://github.com/HoneyMeta/SmartPresales.git
cd SmartPresales
pnpm install
pnpm --filter @smartpresales/extension build
pnpm --filter smartpresales-desktop dev
```

开发环境和规则见 [CONTRIBUTING.md](CONTRIBUTING.md)，内部结构见 [架构说明](docs/architecture.md)。

## 目前的限制

- 客户端只支持 Windows，只支持 Google Chrome。
- 只能演示网页软件，不能演示桌面程序和手机 App。
- 界面、检索和语音按中文做的。
- 安装包没有代码签名，Windows 会提示未知发布者。

## 许可

[AGPL-3.0-or-later](LICENSE)，附带对产品包、视频和被演示软件的[例外声明](LICENSE-EXCEPTION.md)。闭源集成需要[商业授权](COMMERCIAL-LICENSE.md)。用到的第三方组件见 [THIRD-PARTY.md](THIRD-PARTY.md)。

蜂元科技（郑州）有限责任公司 · [www.honeymeta.com](https://www.honeymeta.com) · dev@honeymeta.com
