# Contributing to SmartPresales

Thank you for helping. 中文提问、中文提交说明都可以。

## Before you start

- **Bugs:** open an issue with the version, the Chrome version and steps to reproduce. The log folder is under
  设置 › 关于. Remove customer names before you attach anything.
- **Features and larger changes:** open an issue first and describe who does what in which situation (a sales meeting, a
  training session). Agreeing on the approach before you write code saves both sides time.
- **Security problems:** do not open a public issue; see [SECURITY.md](SECURITY.md).
- **Code of conduct:** [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) applies to all project spaces.

You do not need to change the program to demo other software: make a product pack. See
[docs/pack-format.md](docs/pack-format.md).

## Contributor License Agreement

SmartPresales is dual-licensed (AGPL-3.0-or-later and commercial, see [COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md)).
Before we can merge your first pull request you sign the [Individual CLA](CLA.md) once: a bot posts a comment on your pull
request, and you reply with the sentence it shows. You keep the copyright in your contribution.

## Development setup

Windows 10 or 11, Google Chrome 137 or later, Node.js 24 or later, pnpm 10, Git.

```bash
pnpm install
pnpm --filter @smartpresales/extension build   # the Chrome extension, into packages/extension/dist
pnpm --filter smartpresales-desktop dev        # the client with hot reload
pnpm test                                      # unit tests
pnpm typecheck
pnpm dist                                      # installer and zip, into apps/desktop/release
```

In mainland China set these before `pnpm install` if downloads are slow:

```powershell
$env:npm_config_registry = 'https://registry.npmmirror.com'
$env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'
```

To play a script against a running instance of the product, in the same Chrome window and engine the client uses:

```bash
node tests/e2e/play.ts smartmom quick --base http://localhost:8900 --password <demo password>
```

To check how well the assistant answers questions about your own pack in `packs/my-pack`, let one model write questions from
passages picked at random and another one judge the answers:

```bash
node tests/eval/make.ts my-pack 40 --out tests/eval/packs/my-pack.json   # read the questions and delete the odd ones
node tests/eval/run.ts --pack my-pack --answers                          # without --answers: only the search
```

Both scripts read `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL`; set `MAKE_MODEL` and `JUDGE_MODEL` to a model other than the
one that answers. `SMARTPRESALES_MODELS` is the folder with the local models that the client has downloaded. Run this after a
change to the knowledge base, and look at the wrong answers one by one: the judge is a model too.

## Project layout

See [docs/architecture.md](docs/architecture.md).

## Rules

- **Scripts lead, AI assists.** The model never decides on its own to change data in the software being demonstrated.
  Actions that write are marked `writes: true` and are never repeated or improvised.
- **Packs hold data only.** No code, no commands, no passwords.
- **Keys stay on the computer.** They never appear in logs, packs, error messages or the interface.
- **Answers have a source.** When the material does not contain the answer, the assistant says so.
- **Clean room.** Do not copy code from other products, including AGPL and GPL projects: we also offer a commercial license.
- **Dependencies.** Only MIT, BSD, Apache-2.0, ISC, 0BSD or MPL-2.0. Run `node tools/third-party.mjs` after adding or
  updating one.
- **Language.** The interface and messages are Chinese; code comments are English and say why, not what.

## Pull requests

- Keep a pull request to one change. Describe the problem, what you changed and how you tested it.
- Add or update tests, and update the documentation when behaviour changes.
- CI must pass before review.
