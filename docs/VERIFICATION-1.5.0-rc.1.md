# Round Table 1.5.0-rc.1: verification report (for audit before installation)

1.5.0-rc.1 is a **release candidate for controlled real-model testing**. It is the approved Concept B of preview.3, with its fixes, plus:
- a launcher for a **test copy** that runs next to an installed Round Table (`npm run rc`);
- one sentence in the ask form saying the models have no live web search;
- the checks and documents below.

**Status:** everything automated passes, from a clean extract of the candidate ZIP. **No real account has been used.** The first real-model test is the manual checklist ([MANUAL-TEST-CHECKLIST.md](MANUAL-TEST-CHECKLIST.md)), run on your Mac after this audit.

## How to read this report

Every claim below carries one of these labels:

| Label | Meaning |
|---|---|
| **Test** | An automated test that ran here and passed. It exercises Round Table's own code. Where a model would answer, a fake answers at the provider interface or simulated mode is on; nothing leaves the computer. |
| **Simulated check** | Round Table's real connection code, unchanged, run against **stand-ins** that imitate a provider on this computer: a local server following OpenAI's documented *Sign in with ChatGPT* flow and Responses API, and a stand-in `claude` program answering like Claude Code's documented `claude -p` stream. It shows Round Table follows those protocols. **It does not show that a real ChatGPT or Claude account works.** |
| **Inspection** | Read in the source or the documents; not executed. |
| **Not verified** | Needs your Mac or your real accounts. |

## Commits since preview.3 (`f5cbcb5`)

| Commit | What |
|---|---|
| `57c002c` | **Code and tests**: the test-copy launcher (`scripts/rc.mjs`, `scripts/rc-env.mjs`, `npm run rc`, `test-data/` in `.gitignore`); the ask-form sentence (`NO_LIVE_ACCESS` in `src/lib/client/scope.ts`, one `<span>` in `AskForm.tsx`, one CSS rule); `tests/rc-candidate.test.ts`; `tests/e2e/b-plans.e2e.mjs`; a stand-in option in the browser-test harness; `FAKE_CLAUDE_MODE_FILE` in the test-only stand-in `claude`; one more assertion in `tests/connection-cli.test.ts`; version `1.5.0-rc.1`. Also shipped as `patches/0005-rc1-test-copy-no-web-note-plan-checks.patch`. |
| `1e815e7` | RC-SETUP-MAC.md, MANUAL-TEST-CHECKLIST.md, README, pointers in SETUP-MAC.md and PREVIEW-SETUP-MAC.md, the patch file. |
| `8694e34` | The launcher refuses to start while a `.env` file (other than `.env.example`) is in the folder. Next.js loads such files after the launcher has cleaned the environment, so one copied in could switch on simulated mode or point at another data folder. Found by an independent read-through of this report. Also shipped as `patches/0006-rc1-launcher-refuses-env-files.patch`. |
| `0186030` | Document corrections from the same read-through, and the patch file. |
| (next commit) | This report. |

Application code changed since preview.3: `src/app/globals.css` (+1 line), `src/components/b/AskForm.tsx` (+1 element), `src/lib/client/scope.ts` (+1 constant) and the version string in `src/lib/connections/grok-build.ts`. **Nothing else in `src/`.**

## 1. Results

Run on a **clean extract of the candidate ZIP**, in an empty temporary folder, on 2026-10-09. The final ZIP differs from the candidate only by this file. Environment:
- Linux x86_64, Node v22.22.2, npm 10.9.7;
- Chromium 141.0.7390.37 (`ROUND_TABLE_E2E_BROWSER`), axe-core 4.13.0 from a scratch folder (`ROUND_TABLE_AXE`).

The candidate was verified three times:
1. **First run:** steps 1 to 9 passed. Step 10 needed a manual Control + C, because the script sent the signal to npm, which doesn't pass it on outside a terminal. The run then stopped with a shell error, because I edited the script while it was running. Both were faults in the verification script, not in Round Table.
2. **Second run**, with the script fixed: everything passed.
3. **Third run:** an independent read-through of this report had found that a `.env` file in the folder could still reach the test copy. The launcher now refuses to start with one (`8694e34`), and the documents were corrected. The final candidate was then verified again, with run 12 (first use) added.

This record is from the third run. The logs of all three runs are in the logs ZIP.

This build machine has a real Claude Code installed. For the whole run, any `claude` or `grok` found on `PATH` was replaced by a stand-in that only logs the call and refuses (see section 4).

| # | Command (in the clean extract) | Result | Kind |
|---|---|---|---|
| 1 | `npm ci` | OK | |
| 2 | `npm audit` | 0 vulnerabilities | |
| 2b | `npm ls next` | `next@16.3.8` (unchanged) | |
| 3 | `npm test` | **321 / 321 passed**, 20 files (preview.3: 307 / 19) | Tests and simulated checks (section 3) |
| 4 | `npm run typecheck` | OK | |
| 5 | `npm run build` (Turbopack) | OK | |
| 6 | `npm run test:e2e` | **70 / 70 passed**, axe scans included (preview.3: 62) | Tests; `b-plans` is a simulated check |
| 7 | `npm run build:webpack` | OK | |
| 8 | `npm run test:e2e` against the webpack build | **70 / 70 passed** | as 6 |
| 9 | `npm run build` again | OK | |
| 10 | `npm run rc` (the test copy), in a hostile environment | Passes. `ROUND_TABLE_MOCK=1`, a data folder and a database file of a stand-in installed app, and OpenAI, Anthropic and xAI keys were all set; none reached the test copy. It ran **not simulated** (`mockMode: false`), with **no API keys configured** and every model on its plan, in a new `test-data` folder (schema 1,2,3). In the browser: no *Simulated mode* bar; the new sentence shown; ChatGPT *Sign-in required*; Grok *switched off*; no mention of Gemini or DeepSeek. Claude showed *Unavailable* because, where a Mac has Claude Code, this machine had the refusing stand-in. The demo ran at the same time, simulated, in `.demo-data`. After Control + C, no process was left. The stand-in installed folder was unchanged (same files, times and SHA-256). `--port 3000` and `--port 3100` were refused. | Test |
| 11 | The demo: `node scripts/demo.mjs` (what `npm run demo`, `demo:not-connected` and `demo:reset` call) | Simulated, with 2 sample conversations in `.demo-data`; Grok *not connected* with `--not-connected`. `--reset` deleted the demo data; that run was then stopped after 6 seconds, while it was making new samples. The test copy's `test-data` was still there afterwards. | Test |
| 12 | `npm run rc` on first use: no build yet, default port; and with a `.env.local` in the folder | Passes. With a `.env.local` in the folder (setting `ROUND_TABLE_MOCK=1` and an API key), it refused to start and said why. Without it, and with the build removed, it built itself first (*No production build yet: running "npm run build" first*) and came up on **http://127.0.0.1:3200**, not simulated, with no API keys and every model on its plan. After Control + C, no process was left. | Test |

The ZIP holds 156 files. It contains no Git history, `node_modules`, build output, databases, `.demo-data`, `test-data`, `secrets.json`, `.env.local` or logs. It includes only `.env.example` and `data/.gitkeep`. The only key-like strings are the fake values the tests use. No browser test left a temporary folder behind.

## 2. The requirements

| Requirement | What was done | Evidence |
|---|---|---|
| **Keep the approved Concept B layout and the preview.3 fixes** | No layout redesign. The only visible change is one sentence under the question box (*No live web search: …*), on its own line in the existing `b-where` row. | **Test:** every Concept B browser test passes unchanged, including layout at six widths (no sideways scrolling, controls on screen) and the axe scans. preview.3's `send-record`, `context-honesty` and `b-details` pass unchanged. **Inspection:** the `src/` diff above. |
| **Normal mode supports the existing ChatGPT-plan and Claude-plan connections** | Nothing in the connection code changed. Compared with your installed 1.4.3, these are **byte-identical**: `src/lib/connections/*` (ChatGPT plan, Claude Code, sign-in handling; only the Grok version string differs), the connection API routes (`src/app/api/connections`), the paid provider classes (`anthropic.ts`, `responses.ts`, `keys.ts`, `sse.ts`) and the prompt templates (`src/lib/prompts`). The provider registry changed only for simulated-mode options. Concept B opens the same Settings panel as 1.4; its *Your subscriptions* section is unchanged, and each seat row only gains a logo placeholder and a *Chairman ·* label. | **Simulated check:** `b-plans` (8 steps, real browser, normal mode, production build). Claude is available at once through the stand-in's existing sign-in. *Continue with ChatGPT* opens the stand-in OpenAI page in a new tab, and the card turns Connected. Independent answers, a follow-up, Debate, Synthesize, Consensus, Red Team and Final Verdict run on the plans, with Details showing *Your ChatGPT plan*. Stop ends the Claude Code process and keeps what arrived. Retry asks again on the plan. Also `connection-chatgpt`, `connection-cli` and `claude-signin` (unit level). **Inspection:** `git diff 2683ba6 HEAD -- src/lib/connections`. **Not verified:** real accounts. |
| **Keep simulated demo mode separate** | `npm run demo` is unchanged: simulated, port 3100, `.demo-data`. The test copy is a separate command that can't run simulated: the launcher removes `ROUND_TABLE_MOCK*` from its environment, and refuses to start while a `.env` file that Next.js would load is in the folder. | **Test:** `rc-candidate.test.ts`. Run 10: the test copy and the demo ran **at the same time**, one with `mockMode: false`, the other `true`, each with its own folder. |
| **Leave the installed app and its data untouched; separate ZIP; fresh test data folder** | The test copy keeps everything in `test-data` inside its own folder and uses port 3200. Any other data folder or database file named in the environment is ignored, a `.env` file in the folder stops it from starting, and ports 3000 (installed app) and 3100 (demo) are refused. | **Test:** run 10 started the test copy with `ROUND_TABLE_DATA_DIR` and `ROUND_TABLE_DB_PATH` pointing at a stand-in for an installed app's `data` folder. That folder was unchanged afterwards (same files, times and SHA-256), and the test copy created its own `test-data`. Run 12 started it from a folder without a build, as on first use: it built itself and came up on its default port 3200, not simulated; with a `.env.local` in the folder it refused to start. `rc-candidate.test.ts` checks the environment rules. **Not verified:** on your Mac next to the real 1.4.3. |
| **Keep paid API fallback disabled** | Unchanged: a seat on its plan only ever resolves to the plan provider, and a plan failure is reported, never retried through a paid key (`src/lib/providers/registry.ts`). The launcher also leaves `OPENAI_*`, `ANTHROPIC_*` and `XAI_*` variables out of the test copy. *Paid API* is still an explicit per-model option in Settings, as in 1.4. | **Test:** `subscription-routing.test.ts`, which covers plan seats with keys configured, a signed-out ChatGPT plan, an unusable Claude plan, and Retry. Run 10 shows *API keys configured: none* although keys were set. **Simulated check:** in `b-plans`, a dummy OpenAI key is saved and the paid endpoints point at the stand-ins. Across all eight steps, including a ChatGPT plan-limit failure, **no request carried the key**, and every model stayed on its plan. |
| **Don't add or connect providers, change credentials, sign accounts out, or make real model calls** | No provider was added. No account was used, and nothing was signed in or out except stand-ins in throwaway folders. The browser-test harness accepts stand-ins only as programs in a temporary folder or services on 127.0.0.1. | **Inspection:** the diff; `tests/e2e/harness.mjs`. **Test:** no call reached the `claude`/`grok` found on `PATH` during steps 1 to 9 (`environment.txt` and `shim-calls.txt` in the logs). |
| **Gemini and DeepSeek clearly unconnected; no misleading placeholders** | They are absent from the app: no seat, provider, model, logo, tile or text. A message starting `@Gemini` or `@DeepSeek` is refused (*not a member of this table*). The documents say they are not connected. | **Test:** `rc-candidate.test.ts` checks seats, the provider catalog, every file under `src/components`, `src/app`, `src/hooks`, `src/lib/client` and `public`, and the refusal. Run 10's page check: the page doesn't mention them. |
| **Explain that there is no live web search or chart access; don't enable Claude tools** | The ask form says, in both of its forms: *No live web search: Round Table gives the models no access to the web, links or live charts. They answer from their own knowledge and what you write or paste here.* The README, RC-SETUP-MAC.md and the checklist (step 9) repeat it. No tool was enabled anywhere. Claude Code still runs with `--tools ""`, `--disallowedTools mcp__*`, `--strict-mcp-config`, `--max-turns 1`, `--setting-sources project` and no session persistence. | **Test:** `rc-candidate.test.ts`: no request body from the ChatGPT plan, OpenAI API, xAI API or Anthropic API has any tools field; the Claude switches are in the source; the ask form's source renders the sentence. On screen: `b-plans` (step 1) and run 10. `connection-cli.test.ts` checks the switches on a real (stand-in) run, now including `--disallowedTools`. **Simulated check:** `b-plans` checks every recorded ChatGPT request and every Claude Code run for the same. |
| **Rerun the regression tests, typecheck and both builds** | Done from the clean extract (section 1). | **Test.** |
| **Manual checklist** | [MANUAL-TEST-CHECKLIST.md](MANUAL-TEST-CHECKLIST.md): independent answers, follow-up, Debate, Consensus, Red Team, Synthesize, Stop, Retry, plus an optional web-search check. 11 requests, or 14 with the optional steps. | For your test. |

## 3. Which automated checks are tests, and which are simulated checks

**Simulated checks** (Round Table's connection code against stand-ins of the providers):
- `connection-chatgpt.test.ts` — the ChatGPT plan against the stand-in OpenAI server: sign-in, token storage, refresh, request format, limits, sign-out and revocation.
- `connection-cli.test.ts` — Claude Code and Grok Build through stand-in programs: status checks, API keys hidden, no tools, Stop, limits, the paid extra-usage guards.
- `claude-signin.test.ts` — Claude Code's own sign-in through a stand-in.
- `b-plans.e2e.mjs` — the whole of Concept B in normal mode against those stand-ins, in a real browser.

**Tests**: everything else. That covers the planner, @mentions, context and its limits, the send-time record, routing, billing safeguards, the database and its migrations, settings, the API, the launcher's environment, and every other browser test. The browser tests run Concept B in **simulated mode** (`ROUND_TABLE_MOCK=1`), or in normal mode with nothing connected (`b-settings`).

**Real accounts:** none. Your manual checklist is the first real test.

## 4. Points for the audit

- **Claude's sign-in is shared by the whole Mac.** The test copy uses Claude Code's existing sign-in, which needs no new sign-in and avoids the still-unverified browser hand-off. But **Sign out of Claude Code** in the test copy would sign Claude Code out for the installed app too. The card already says so (*signs Claude Code out on this whole Mac*), and RC-SETUP-MAC.md says never to press it. The button was left in place, because hiding it would be a UI change. Your call whether the release should guard it.
- **ChatGPT signs in separately in the test copy.** Its tokens, client registration and host id live in `test-data`.
  - Copying the installed app's credentials would make two copies refresh one token. RC-SETUP-MAC.md forbids it.
  - Whether OpenAI keeps the two sign-ins fully separate, and whether signing out of one leaves the other alone, has **not been verified** with a real account. The guide makes that sign-out optional.
- **`npm start` in the test copy's folder** would use `./data` and port 3000 (unchanged, for the eventual installation). The guide says to use only `npm run rc`.
- **Models aren't told they lack web access.** The prompt templates are unchanged since 1.4.3; the only change to what models are sent is preview.3's neutral heading *Referenced messages*. A model may still *claim* to have looked something up; checklist step 9 watches for that.
- **Grok** stays experimental and off. Round Table declines its tool requests, but xAI doesn't document whether Grok Build can search without asking, so the guide keeps it out of this test.
- **Retry** is still offered only on answers that failed or were stopped (unchanged).
- **Also shared, unchanged since 1.4:** every Round Table copy of the same Mac user starts Claude Code from the same empty sandbox folder (`<temp>/round-table-sandbox-<uid>/claude`). Nothing is kept there; system prompts go to each copy's own data folder.
- **Test-only additions:**
  - the harness's `standIns` option rejects anything but a temporary-folder program or a 127.0.0.1 service;
  - `FAKE_CLAUDE_MODE_FILE` exists only in `tests/fixtures/fake-claude.mjs`.
- **This machine** is Linux with Chromium, not macOS with Safari. The real Claude Code installed here was kept out with logging stand-ins:
  - no call during the tests;
  - the test copy's own lookups in run 10, as it would look on a Mac, are listed in `shim-calls-test-copy.txt`; each one was refused.

## 5. Not verified

- **Real accounts:** no real ChatGPT or Claude request has been sent by this candidate. Concept B has never talked to a real model.
- **Your Mac:** the test copy next to the real 1.4.3, on macOS, with your Claude Code and your browser.
- **The Mac Claude browser hand-off** is still outstanding. The test copy avoids it by using Claude Code's existing sign-in.
- **ChatGPT's handling of two sign-ins**, one for the installed app and one for the test copy, including sign-out of one.
- **Safari, Firefox and real phones; VoiceOver; iPhone on-screen keyboards.**
- **Logos** are still neutral placeholders ([LOGO-ASSETS.md](LOGO-ASSETS.md)).

## 6. Reproducing

In a clean extract:

```
npm ci && npm audit && npm test && npm run typecheck
npm run build && npm run test:e2e
npm run build:webpack && npm run test:e2e
```

`npm run test:e2e` needs Chrome, or a browser in `ROUND_TABLE_E2E_BROWSER`. Set `ROUND_TABLE_AXE` to axe-core's `axe.min.js` for the accessibility scans. The full script used here, including runs 10 to 12, is in the logs ZIP.

## 7. Evidence

`round-table-1.5.0-rc.1-verification-logs.zip` holds:
- the full output of every command in section 1, with the exit codes, the environment and the ZIP-contents check;
- run 10 (the test copy in a hostile environment, next to the demo, with the installed-data stand-in checked before and after);
- runs 11 and 12;
- the `claude`/`grok` stand-in call logs;
- screenshots of the ask form (desktop and phone) showing the new sentence, taken from this commit's build in normal mode with nothing connected;
- the logs of the first two runs;
- the verification script and its helpers.
