# Round Table

**Ask once, compare every answer.** Round Table is a local, single-user web app that puts several AI models in one room. You ask one question, each model answers on its own, and you read the answers side by side. Then you can combine or challenge them with tools you start yourself.

> **Status: 1.5.0 release candidate (1.5.0-rc.3). Work in progress.**
> It runs and is tested, but it is not finished: it still needs tweaking, and a UI redesign is planned. The screenshots below show the current interface.

![Red Team audit with the Chairman, simulated mode](docs/screenshots/red-team-audit-chairman-desktop.png)

## What it does

- **Independent answers.** One question goes to every selected model at the same time. Each model answers without seeing the others' answers.
- **Follow-ups.** Ask one model more about its answer.
- **Combine & challenge.** Tools that work on the answers after they arrive (see below).
- **Uses your subscriptions.** ChatGPT answers through your ChatGPT plan ("Sign in with ChatGPT"), and Claude through your own Claude Code sign-in. Grok is an experimental connection, off by default. Paid developer API keys are optional and only used for a member you switch to "Paid API key" yourself. There is no automatic fallback to paid usage.
- **Connected today:** ChatGPT, Claude and Grok. Gemini and DeepSeek are not connected yet.

## Combine & challenge

| Tool | What it does |
|---|---|
| **Synthesize** | Merges the models' answers into one cohesive answer. |
| **Red Team** | The models pick apart the idea or audit each other's answers. *Red Team: audit the answers* reviews the complete answers, not just excerpts. |
| **Consensus** / **Final Verdict** | The Chairman's summary of where the models agree, and its ruling. |
| **Debate** | Each model sees the others' latest answers and responds. |

**Chairman.** You choose one model as the Chairman. It writes Synthesize, Consensus and Final Verdict, and it can review answers sent to it. Before you send anything, the app shows who will answer and how many requests it makes.

## Simulated mode

`npm run demo` starts Round Table with simulated answers: sample text made on your computer. Nothing is sent to any model and nothing is billed. It is the easiest way to look around without connecting any account. All screenshots in this repository are from simulated mode.

## Screenshots

| Red Team audit and the Chairman (desktop) | Retry choices for a blocked audit (mobile) |
|---|---|
| ![Red Team audit result and Chairman note](docs/screenshots/red-team-audit-chairman-desktop.png) | ![Blocked Retry offering partial audit or separate audits](docs/screenshots/retry-blocked-mobile.png) |

## How to run

Needs **Node.js 22.13 or newer**. Built and tested on macOS; the server listens on `127.0.0.1` only.

```bash
npm install

# Simulated demo, no account needed: http://127.0.0.1:3100
npm run demo

# Normal mode: http://127.0.0.1:3000
npm run build && npm start
```

To use your real plans, open **Council settings → Your subscriptions** and connect ChatGPT and Claude. The step-by-step guides are in [docs/](docs/).

Optional paid API keys go in `.env.local` (copy [.env.example](.env.example)). You don't need them to use your subscriptions.

## Tests

```bash
npm test           # unit and integration tests (vitest)
npm run test:e2e   # browser tests (Playwright, Chromium)
npm run typecheck
```

The tests use simulated stand-ins for the model providers, so they never touch a real account. Verification reports for each release are in [docs/](docs/) (start with [VERIFICATION-1.5.0-rc.3.md](docs/VERIFICATION-1.5.0-rc.3.md)).

## Tech stack

Next.js 16 and React 19 (TypeScript), SQLite through Node's built-in `node:sqlite`, Tailwind CSS 4, KaTeX for equations. Architecture notes are in [docs/DEVELOPMENT-README.md](docs/DEVELOPMENT-README.md#architecture).

## Docs

- [docs/RC-SETUP-MAC.md](docs/RC-SETUP-MAC.md): run this release candidate with your real plans
- [docs/MANUAL-TEST-CHECKLIST.md](docs/MANUAL-TEST-CHECKLIST.md): manual test checklist
- [docs/DEVELOPMENT-README.md](docs/DEVELOPMENT-README.md): full project README with release notes and architecture
- Verification reports per release: [docs/VERIFICATION-1.5.0-rc.3.md](docs/VERIFICATION-1.5.0-rc.3.md) and earlier reports in the same folder

## What's next

- Tweaks from testing
- UI redesign
- More model connections

## License

MIT. See [LICENSE](LICENSE).
