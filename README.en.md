<div align="center">

<img src="docs/images/banner-en.jpg" alt="SmartPresales: open-source AI presales and product demo agent" width="100%" />

<h3>An open-source presales agent that operates the browser, explains what it does and answers questions</h3>

<p>
  <a href="README.md"><img src="https://img.shields.io/badge/简体中文-d9d9d9?style=flat-square" alt="简体中文" /></a>
  <a href="README.en.md"><img src="https://img.shields.io/badge/English-006E78?style=flat-square" alt="English" /></a>
</p>

</div>

**SmartPresales (蜂元售前智能体)** is a Windows desktop client for demonstrating complex web software such as MES, ERP
and CRM systems. It follows a reviewed script: it operates Chrome, narrates with a natural voice and shows subtitles. The
customer can interrupt with a question at any time; it answers from the product's documents and carries on where it stopped.
In online meetings it listens along and quietly writes down what you could answer.

The interface, search and speech are built for Chinese. The code, the pack format and these pages are open to everyone.

<p align="center"><img src="docs/images/demo.gif" alt="Automatic demo with narration and subtitles" width="88%" /></p>

## What it does

| | |
|---|---|
| **Automatic demo** | Operates Chrome by script with voice, subtitles and highlights drawn into the page. You stay in control: pause, skip, take questions |
| **Co-presenting** | You talk, it operates and prompts you |
| **Answers** | Typed, spoken or from a phone. It opens the page the question is about and shows it while it talks, looking only, changing nothing. Approved answers first, then retrieval over your documents, with sources. What the documents do not say is noted for follow-up, never invented. Prices and dates only get the approved reply |
| **Meeting assistant** | Transcribes both sides. When the customer stops talking it decides whether you need help and, if so, writes one or two sentences you can say, visible only to you. Afterwards it lists what to follow up |
| **Script recorder** | Use your software as usual; it records the steps and drafts the narration |
| **Hands-on training** | Learners do it themselves, it sets the tasks, checks the result and gives hints |
| **Go-live checklists** | With automatic checks through the product's MCP server |
| **Video export** | An MP4 with voice and subtitles |
| **Updates** | New versions are announced and installed with one click, never during a demo or a meeting |

## Why not let a model drive the browser

A model that decides on the spot what to click may succeed today and fail tomorrow, in front of a customer. Here it is the
other way round:

- **Scripts lead, AI assists.** Fixed steps use no model and run the same way every time. The model answers questions, drafts
  narration and helps to find a button that has moved.
- **Every step is verified.** When something cannot be found, alternatives are tried, then a prepared picture is shown and the
  talk goes on.
- **Only scripts change data.** Nothing is submitted twice after an interruption, and the model never creates or deletes
  records on its own.
- **Works offline.** Narration can be generated in advance; search, ranking and speech recognition have offline models that
  need no GPU.

## Open source and commercial edition

This repository is the complete Windows client, without limits on features, users or time. The commercial edition uses the same
client and adds what runs on servers, industry content and services:

- a team server: staff accounts, products per person, shared model quota, customer trial sites, demo records in one place;
- a website edition where visitors watch, ask and leave their contact details, and guides built into your own product;
- product packs for more industries, or made for your product;
- as SaaS or on your own servers, with roll-out, training and support.

Write to dev@honeymeta.com.

## Getting started

Windows 10 or 11 and Google Chrome 137 or later.

1. Download the installer or the zip from the [releases page](https://github.com/HoneyMeta/SmartPresales/releases).
2. On the first start choose a model provider and paste an API key, and download the offline models. Both can be skipped.
3. Enter the address and the demo account of your demo system. Use a dedicated demo instance, never a customer's production
   system: some steps create records.
4. Choose a script and start.

Two product packs are included, for [SmartMOM](https://github.com/HoneyMeta/SmartMOM) (manufacturing operations) and
[SmartLDAR](https://github.com/HoneyMeta/SmartLDAR) (leak detection and repair). To demonstrate your own software, make a pack:
YAML and documents, no code. See the [pack format](docs/pack-format.md) (Chinese, with examples).

## Documentation

[User manual](docs/user-manual.md) · [Pack format](docs/pack-format.md) ·
[Architecture](docs/architecture.md) (Chinese) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## Limits

- The client runs on Windows with Google Chrome only.
- Web software only: no desktop programs or phone apps.
- The installer is not code-signed yet.

## License

[AGPL-3.0-or-later](LICENSE) with an [additional permission](LICENSE-EXCEPTION.md): product packs, videos and the software you
demonstrate are not covered by the AGPL. A [commercial license](COMMERCIAL-LICENSE.md) is available for closed-source
integration. Third-party components: [THIRD-PARTY.md](THIRD-PARTY.md).
