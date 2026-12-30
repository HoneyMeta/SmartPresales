<div align="center">

<img src="docs/images/banner-en.gif" alt="SmartPresales: open-source AI presales and product demo agent" width="100%" />

<h3>The open-source AI presales agent that drives the browser, tells the story and takes the questions</h3>

<p>
  <a href="#anyone-can-give-a-good-software-demo">Why</a> ·
  <a href="#what-we-do-differently">What is different</a> ·
  <a href="#screens">Screens</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="docs/user-manual.md">User manual</a> ·
  <a href="docs/pack-format.md">Make your own pack</a> ·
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
  <a href="README.md"><img src="https://img.shields.io/badge/简体中文-d9d9d9?style=flat-square" alt="简体中文" /></a>
  <a href="README.en.md"><img src="https://img.shields.io/badge/English-006E78?style=flat-square" alt="English" /></a>
</p>

<a href="https://www.honeymeta.com/smartpresales/"><img src="https://img.shields.io/badge/Commercial%20edition-team%20server%20%C2%B7%20industry%20packs%20%C2%B7%20contact%20us-D9822B?style=for-the-badge" alt="Commercial edition: team server, industry packs, contact us" /></a>

</div>

**SmartPresales** is an open-source Windows client for showing web software such as MES, ERP or CRM to customers. It follows a reviewed script and operates Chrome by itself, speaks the narration, shows subtitles and circles what matters. A customer can interrupt at any time: it opens the page in question, answers, and goes on from where it stopped.

We built it for ourselves while working on [SmartMOM](https://github.com/HoneyMeta/SmartMOM), a manufacturing system with so many screens that new colleagues need a long time before they can present it. Complete demos of two open-source products are included, so you can try it at once. For your own software you make a product pack, without writing code.

The user interface, search and voices are made for Chinese.

<p align="center">
  <img src="docs/images/overview-en.webp" alt="One product pack, from the first demo to go-live: live demos, customer Q&A, meeting assistant, hands-on training, go-live checks, narrated videos" width="88%" />
</p>

---

## Anyone can give a good software demo

Two things go wrong when complex software is shown: the presenter forgets where to click next, or the customer asks one question too deep.

**The script does the telling, you talk to the customer**

A script carries the demo: which page to open, where to click, what to circle, what to say. All of it is written and reviewed beforehand. The program operates and speaks, you watch the console and pause, skip or switch to a shorter version. Prefer to speak yourself? Then it operates and prompts, and reminds you when a step that must be told was left out.

<p align="center">
  <img src="docs/images/demo.webp" alt="An automatic demo: operation, narration, subtitles and circled points" width="88%" />
</p>

**No more “let me check and get back to you”**

When a customer asks a question the demo stops, the program opens the page that answers it and explains while it clicks, looking only and changing nothing. Answers come from the ones you approved and from your documents, with their source. What the documents do not say is not made up; it is noted for the follow-up. Prices and deadlines get a fixed reply.

The same content is used from the first call to go-live:

* **A hint during the meeting**: both sides of an online meeting are transcribed. When the customer stops talking, a small window shows one or two sentences you can say, visible only to you. Afterwards you get the questions to follow up, with separate exports for the customer and for yourselves.
* **Scripts by recording**: use your software as usual, the steps are recorded and the narration is drafted from your documents. A long script can be condensed into one for the boss.
* **Training after the demo**: learners operate by themselves while it sets tasks, checks the result, gives hints and notes who needs more practice.
* **Go-live, item by item**: checklists, with automatic checks when your product has an MCP server, exported to Excel.
* **A video for those who were not there**: MP4 with voice and subtitles, 2K by default and up to 4K.

## What we do differently

### 1. Scripts lead, AI assists
A model that decides on the spot what to click may succeed today and fail tomorrow, in front of a customer. Here it is the other way round: fixed steps use no model and run the same way every time. The model answers questions, drafts narration and helps to find a button that has moved.

Every step is verified. When a page does not open or a button cannot be found, alternatives are tried, then a prepared picture is shown and the talk goes on. Only scripts change data: nothing is submitted twice after an interruption, and the model never creates or deletes records on its own.

### 2. Answers with a source, no promises you did not make
Search combines keywords and vectors and ranks the result again, over Word, PDF, PPT, Excel, web pages and pictures. Approved answers come first, documents second, and the source is named. Sentences that the documents do not support are held back.

### 3. Works offline, without a GPU
Search, ranking and speech recognition have offline models, and the narration can be generated in advance. Choose your own model and voice services, or any OpenAI-compatible endpoint, including one you host. Keys are stored encrypted on your computer. A demo runs without any key at all.

### 4. Download just the demo you want
New demos appear under “可下载的演示” in the settings and are fetched one at a time, without waiting for a new version. Each can bring a recording of its narration, so no voice service is needed. The list is signed and files are verified; a pack you have changed is replaced only after you agree, and the old one is kept.

### 5. Your own software, no code
A product pack is YAML and documents: scripts, material, approved answers, checklists. Record the scripts, let AI draft the narration, and hand the pack to colleagues as one file. Packs can carry your own license and are not covered by the AGPL, see the [additional permission](LICENSE-EXCEPTION.md).

---

## Screens

| | |
|---|---|
| ![Console: the current step, the next one and what the customer may ask](docs/images/console.png) | ![Meeting assistant: both sides on the left, what you can say on the right](docs/images/meeting.png) |
| **Console**: the current step, the next one, what the customer may ask | **Meeting assistant**: both sides on the left, what you can say on the right |
| ![Script editor](docs/images/scripts.png) | ![Knowledge base](docs/images/knowledge.png) |
| **Scripts**: record, edit, dry-run, take fallback pictures | **Knowledge**: documents and approved answers, with a trial search |
| ![Go-live checklist](docs/images/delivery.png) | ![Video export](docs/images/publish.png) |
| **Go-live checklist**: with automatic checks where possible | **Video export**: 2K by default, up to 4K, with voice, subtitles and circled points in the picture |
| ![Choosing a script](docs/images/demo.png) | ![Demos to download](docs/images/packs.png) |
| **Choose a script** by audience and length | **Download demos** one at a time, with recorded narration that also plays offline |

---

## Getting started

Windows 10 or 11 and Google Chrome 137 or later.

1. Download the installer or the zip from the [releases page](https://github.com/HoneyMeta/SmartPresales/releases). It is not code-signed yet: if Windows warns about an unknown publisher, choose “More info → Run anyway”.
2. On the first start choose a model provider and paste an API key, and download the offline models. Both can be skipped.
3. Enter the address and the demo account of your demo system. If you have none, [run SmartMOM](https://github.com/HoneyMeta/SmartMOM#quick-start) with one Docker command, sample factory included.
4. Choose a script and start.

> Use a dedicated demo instance, never a customer's production system: some steps create records.

Included packs: [SmartMOM](https://github.com/HoneyMeta/SmartMOM) (manufacturing operations) and [SmartLDAR](https://github.com/HoneyMeta/SmartLDAR) (leak detection and repair).

<details>
<summary><b>Run from source</b></summary>

```bash
git clone https://github.com/HoneyMeta/SmartPresales.git
cd SmartPresales
pnpm install
pnpm --filter @smartpresales/extension build
pnpm --filter smartpresales-desktop dev
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

</details>

<details>
<summary><b>Repository layout</b></summary>

* `apps/desktop`: the Windows client, Electron and Vue 3.
* `packages/core`: script engine, search, answers, speech and model providers, independent of the user interface.
* `packages/extension`: the Chrome extension that operates pages and draws subtitles and highlights.
* `packs`: the included product packs.

More in [Architecture](docs/architecture.md) and [Pack format](docs/pack-format.md) (Chinese, with examples).

</details>

## Latest version

**v0.7.0**

- New demos can be downloaded one at a time, with a recording of the narration, without waiting for a new version.
- Videos are exported in 2K by default and in 4K on request, with sharper pictures and subtitles.
- When a new version brings a newer pack, an unchanged copy is updated by itself and a changed one is kept.

---

## Open source and commercial edition

This repository is the complete Windows client, without limits on features, users or time. The commercial edition uses the same client and adds what runs on servers, industry content and services.

| | Open source | Commercial |
|---|---|---|
| Client: demos, answers, meeting assistant, scripts, training, checklists, video export | ✅ | ✅ same program |
| Product packs | SmartMOM, SmartLDAR and any you make | more industries, or made for your product |
| Team server: staff accounts, products per person, shared model quota, customer files and question library, trial sites, demo records | – | ✅ |
| Website edition: visitors watch, ask and leave their contact details | – | ✅ |
| Guides built into your own product | – | ✅ |
| Deployment | your computer | SaaS or your own servers |
| Support | GitHub Issues | roll-out, training and technical support |

See the [website](https://www.honeymeta.com/smartpresales/) or write to dev@honeymeta.com.

## Limits

- The client runs on Windows with Google Chrome only.
- Web software only: no desktop programs or phone apps.
- User interface, search and voices are made for Chinese.

## Contributing

[Issues](https://github.com/HoneyMeta/SmartPresales/issues) are welcome; please read [CONTRIBUTING.md](CONTRIBUTING.md) before changing code. If you made a pack for another product and want to share it, tell us. And if it helped you through a demo, a star helps others find it.

## License

[AGPL-3.0-or-later](LICENSE) with an [additional permission](LICENSE-EXCEPTION.md): product packs, videos and the software you demonstrate are not covered by the AGPL. A [commercial license](COMMERCIAL-LICENSE.md) is available for closed-source integration. Third-party components: [THIRD-PARTY.md](THIRD-PARTY.md).
