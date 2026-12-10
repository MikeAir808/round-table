# Round Table 1.5.0 preview.2 (Concept B): verification record

preview.2 is a **focused correction of preview.1** after the independent audit of 2026-10-08. Concept B's layout is unchanged. It is still a **simulated preview for audit**, not a production release.

## Commits since preview.1 (`5960037`)

| Commit | What |
|---|---|
| `0e7420c` **Routing patch 2** | Audit item 1: an explicit new question keeps its round. Separate and also shipped as `patches/0002-explicit-new-round.patch`; see [ROUTING-PATCH.md](ROUTING-PATCH.md). |
| `07d3b27` **Interface fixes** | Audit items 2–4: honest follow-up and context wording, Details that report what was cut or left out, keyboard focus after selections. Reporting and display only: the context policy and the prompts are unchanged. |
| `9cffcb3` **Maintenance: Next.js 16.3.8** | Separate; also shipped as `patches/0003-nextjs-16.3.8.patch`. See [MAINTENANCE-NEXT-16.3.8.md](MAINTENANCE-NEXT-16.3.8.md). |
| `b40f611` | Version `1.5.0-preview.2`, documents, patch files. |
| this file | The verification record. |

The full chain on top of 1.4.4 (`d2f1360`) is:
- `bf39e32` routing patch;
- `ebaf56a` Concept B;
- `5960037` preview.1 record;
- the five entries in the table above.

Everything below was run on a **clean extract of the candidate ZIP**, in an empty temporary folder, on 2026-10-08. The final ZIP differs from the candidate only by this file. Environment:
- Linux x86_64, Node v22.22.2, npm 10.9.7;
- Chromium 141.0.7390.37 (chosen with `ROUND_TABLE_E2E_BROWSER`, because there is no Google Chrome here);
- axe-core 4.13.0 from a scratch folder (`ROUND_TABLE_AXE`). It is not a dependency of Round Table.

No account, API key or real model request was used, nobody was signed in or out, and nothing was pushed. Your installed Round Table was not touched.

## 1. Results

| # | Command (in the clean extract) | Result |
|---|---|---|
| 1 | `npm ci` | OK |
| 2 | `npm audit` | **0 vulnerabilities** (preview.1: 1 high, Next.js) |
| 2b | `npm ls next` | `next@16.3.8` |
| 3 | `npm test` | **299 / 299 passed**, 18 files (preview.1: 287 / 17) |
| 4 | `npm run typecheck` | OK |
| 5 | `npm run build` (Turbopack) | OK |
| 6 | `npm run test:e2e` | **59 / 59 passed**, axe scans included (preview.1: 55) |
| 7 | `npm run build:webpack` | OK |
| 8 | `npm run test:e2e` against the webpack build | **59 / 59 passed** |
| 9 | `npm run demo`, `demo:not-connected`, `demo:reset` | All three run as documented: <ul><li>`demo` starts simulated with 2 sample conversations in `.demo-data` inside the folder, Grok set to *Paid API*, nothing marked unavailable.</li><li>`demo:not-connected` reports Grok as unavailable.</li><li>`demo:reset` deletes the demo data.</li></ul> |

The ZIP holds 143 files. It contains no Git history, `node_modules`, build output, databases, `.demo-data`, `secrets.json`, `.env.local` or logs. It includes only `.env.example` and `data/.gitkeep`. The only key-like strings are the fake values the tests use. No browser test left a temporary folder behind.

**About the audit's unit-test run.** Tests in `claude-signin.test.ts` and `connection-cli.test.ts` list running processes with `ps`, to prove no sign-in or Claude Code process is left behind. In an environment that denies `ps` (the audit saw `spawnSync ps EPERM`, in seven tests), those tests fail for that reason alone. Here `ps` is allowed and all 299 pass.

## 2. The audit's items

| Audit item | What changed | Proof |
|---|---|---|
| **1. The new round is lost when the question says "Red-team"** | `newRound` now means *an explicit new question* and is checked before the typed Red Team / Critique rules. The ask form marks every question whose recipients it decides, whether picked models or the default Everyone. Typed @mentions never set it. The form says when a question still won't be a round, and the Chairman option says what it will read. | `routing-patch.test.ts` (5 new tests, real executor): <ul><li>the audit's scenario after an Everyone question: independent answers; the new question is the anchor; the Chairman's stored anchor, material and context are the new question and its answers only, with no "OLD QUESTION" in what it was sent; Debate and Red Team then ask Claude and Grok;</li><li>the same as a first question;</li><li>Everyone from the ask form;</li><li>Retry in that round;</li><li>typed `@Claude @Grok red-team …`, Red Team on one answer and "Red-team Claude's answer" unchanged.</li></ul> In the browser (`b-selection-routing`): Combine says *These tools work on this question*, Debate asks *Claude and Grok, 2 requests*, the Chairman summary is listed, and the typed-@mention note appears. **On preview.1, 4 of the 5 new tests fail** (log 12); the fifth guards what must not change. |
| **2. The follow-up wording promised isolation** | The follow-up box says who answers now, worked out by the planner (a typed @mention in the follow-up is reflected). It also says the follow-up and the reply stay in the conversation, where later questions and tools can include them among their recent messages. The Follow-ups tab, the ask form ("follow-ups included") and README say the same. The context policy is unchanged. | `context-honesty.test.ts`: the audit's repro (a Claude-only follow-up appears in a later ChatGPT question's context) passes, and the wording is checked. Browser (`b-keyboard`): the box text. |
| **3. Scope and Details overstated complete context** | <ul><li>**Scope** now states the real limits instead of "in full" and "up to 40 answers":<ul><li>30,000 characters per attached message;</li><li>about 3,000 per recent message;</li><li>the Chairman reads newest first up to about 200,000 characters, leaving older messages out but always keeping the question.</li></ul></li><li>**`buildContext()`** also reports, for each included message, how many characters were sent and which messages the Chairman's budget left out. This is bookkeeping only; the prompt is identical.</li><li>**Details** re-runs `buildContext()` when opened. It shows *complete* or *first 30,000 of 31,000 characters* and the left-out count. If the stored list can't be reproduced, it says so instead of guessing.</li></ul> | `context-honesty.test.ts`: <ul><li>a 31,000-character answer reaches the Chairman cut at 30,000 (its end marker absent, the truncation note present), and Details reports exactly that;</li><li>a recent message is cut at 3,000;</li><li>four 60,000-character answers: the oldest answer is left out although the planner referenced it, the question is kept, and Details lists it;</li><li>45 follow-ups: the planner references 40, but the Chairman is sent all 48 answers, and no text claims a 40 limit;</li><li>Details gives up when the conversation changed.</li></ul> Browser: Details shows *complete* or *first … of …* and never "in full". |
| **4. Question-menu selection lost keyboard focus** | <ul><li>Choosing a question in the question switcher focuses that question's heading.</li><li>Menus return focus to their button.</li><li>A new follow-up or result gets focus when the control used is gone.</li><li>A safety net puts focus on the question when the focused control disappears (for example Stop when the answers end).</li></ul> | `b-keyboard`: <ul><li>Enter on question 1 in the switcher puts focus on its heading;</li><li>Escape returns focus to the switcher;</li><li>Enter on *By Claude* in the More menu puts focus on the new critique;</li><li>a follow-up sent with Ctrl+Enter is focused;</li><li>Enter on a question in History returns focus to History.</li></ul> `b-billing-stop`: Stop pressed with the keyboard, desktop and phone, leaves focus on the question. **With preview.1's focus code, both selection tests fail with focus on BODY** (log 12). |
| **Next.js maintenance** | 16.3.6 → 16.3.8. Only Next.js's own packages change in the lockfile. | `npm audit`: 0 vulnerabilities; both builds and all tests above. |
| **Legacy 1.4.4 claims of the routing patch** | Narrowed in ROUTING-PATCH.md. On the legacy composer, fix 1 is **not** effective (its To row turns an empty pick back into "no pick"). Fix 2 is effective for two or more picked chips, and 0002 helps there too. Everyone in the legacy composer doesn't send `newRound`. | Log 11: <ul><li>0001 and 0002 applied to a clean 1.4.4 checkout;</li><li>the typecheck passes;</li><li>all 274 tests pass (1.4.4's 256 plus the 18 routing tests);</li><li>three checks of exactly these legacy claims pass.</li></ul> `0003` does not apply to 1.4.4 as is (the lockfile's version lines differ), as MAINTENANCE-NEXT-16.3.8.md says. |

## 3. Observations, left unchanged on purpose

The brief was to preserve the context policy and the prompts unless a change is agreed. These two points are reported for your decision:

- **The Chairman's budget on Retry.** The budget is applied before messages written after the original request are filtered out. So when a Chairman answer is retried after the conversation has grown, newer messages use up part of the 200,000 characters, and more older messages may be left out than the first time. Details detects this, because the stored list is no longer reproduced, and says it can't work out exact lengths.
- **A heading the model reads.** For follow-ups and other replies, attached answers sit under the prompt heading "Referenced messages (included in full)". An answer longer than 30,000 characters is still cut, and the cut is marked in the text (`…[truncated N characters]`), but the heading's wording overstates it.

## 4. Still not verified

Unchanged from preview.1:
- **Real accounts.** Concept B has never sent a real request.
- **The Mac Claude browser hand-off** is still outstanding.
- **Safari, Firefox and real phones.** Phone sizes are emulated in Chromium.
- **On-screen keyboards on iPhone.** Only the Android-style resize, simulated by a shorter window, was tested.
- **VoiceOver** and other screen readers were not used.
- **Your existing conversations** were not viewed in Concept B.
- **Copy to clipboard**, very long conversations in the browser, and two tabs on the same conversation were not tested.
- **Logos** are still placeholders ([LOGO-ASSETS.md](LOGO-ASSETS.md)).
- **No new provider** was added. Gemini and DeepSeek were not integrated or tested.

New to note:
- **The Next.js advisory pages** could not be opened from this environment. The exposure notes in MAINTENANCE-NEXT-16.3.8.md rest on the audit's reading of the image-optimization advisory and on Round Table's own configuration.
- **Details' exact report** re-runs the context builder on the saved conversation. For an answer whose earlier messages were retried afterwards, it reports the current versions of those messages.

## 5. Evidence

`round-table-1.5.0-preview.2-verification-logs.zip` holds:
- the full output of every command in section 1, the exit codes, the environment and the ZIP-contents check;
- log 11, the legacy 1.4.4 patch checks;
- log 12: preview.1 with preview.2's tests, the preview.1 wording the audit flagged, and the focus tests run against preview.1's focus code;
- the verification script.
