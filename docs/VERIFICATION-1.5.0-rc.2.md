# Round Table 1.5.0-rc.2: verification report

rc.2 is a **focused patch on 1.5.0-rc.1**, after the BTC/SOL paper test with real models. It contains three fixes and no redesign:

1. **Red Team: audit the answers**, a full-answer review.
2. **Readable equations** in answers.
3. **Literal approximation tildes** instead of accidental strikethrough.

**Status:** everything automated passes on a clean extract of the candidate ZIP, with simulated providers only. No real account, model request, trading action or account change was made. **No automated test here says anything about whether the models' financial conclusions are right**; the tests check what is sent and how it is shown.

Labels used below:
- **Test**: automated, ran here, passed. Fake answers or simulated mode stand in for the models.
- **Rehearsal**: one of the guide's manual checks, scripted in a browser against the clean extract, on stand-in data.
- **Not verified**: needs your Mac, your accounts or real models.

## Commits since rc.1 (`2891312`)

| Commit | What |
|---|---|
| `e58c467` | Equations and tildes in the shared answer renderer. Also shipped as `patches/0007-rc2-math-and-tildes.patch`. |
| `7ba0a24` | Red Team: audit the answers. Also makes overflowing code blocks and tables reachable from the keyboard. Also shipped as `patches/0008-rc2-red-team-audit.patch`. |
| `515586e` | Version `1.5.0-rc.2`, the setup guide, the checklist, README, patch 0007, and a clearer message when no model can be asked. |
| `4e0fb70` | Patch 0008. |
| `4f6de82` | An unclosed `$$` line stays as typed (found by an independent read-through), and document corrections. Also shipped as `patches/0009-rc2-unclosed-math-and-doc-fixes.patch`. |
| `dedb84f` | Patch 0009. |
| next commit | This report. |

## Results

Run on a **clean extract of the candidate ZIP** in an empty temporary folder, on 2026-10-13: Linux x86_64, Node v22.22.2, npm 10.9.7, Chromium 141.0.7390.37, axe-core 4.13.0. Any `claude` or `grok` on `PATH` was a stand-in that logs and refuses, because this machine has a real Claude Code installed.

| # | Step | Result |
|---|---|---|
| 1 | `npm ci` | OK |
| 2 | `npm audit` | **0 vulnerabilities** (KaTeX pinned to 0.18.9) |
| 3 | `npm test` | **382 / 382 passed**, 22 files (rc.1: 321 / 20) |
| 4 | `npm run typecheck` | OK |
| 5 | `npm run build` (Turbopack) | OK |
| 6 | `npm run test:e2e` (with axe) | **77 / 77 passed**, axe scans included (rc.1: 70) |
| 7 | `npm run build:webpack` | OK |
| 8 | `npm run test:e2e` on the webpack build | **77 / 77 passed** |
| 9 | `npm run build` again | OK |
| 10–12 | The test copy in a hostile environment (simulated mode, another data folder and API keys set), running next to the demo; the demo scripts; first use with no build; the `.env` refusal | Pass, as in rc.1: not simulated, its own `test-data`, no API keys; the stand-in for an installed app's data folder unchanged (files, times, SHA-256); the demo separate and simulated at the same time; ports 3000 and 3100 refused; a `.env.local` refused; first use builds itself and runs on 3200; no process left after Control + C |
| 13 | *Coming from rc.1* as the guide says, and the guide's three checks rehearsed | All checks passed (section 4) |

The ZIP holds 166 files. It contains no Git history, `node_modules`, build output, databases, `.demo-data`, `test-data`, `secrets.json`, `.env.local` or logs; only `.env.example` and `data/.gitkeep`. The only key-like strings are the tests' fake values. No browser test left a temporary folder behind, and nothing called a `claude` or `grok` on `PATH` during steps 1–9.

## 1. Red Team: audit the answers

**What it is.** A separate, full-width card below the other tools in *Combine & challenge*. **Red Team: challenge the idea**, the former *Red Team*, is unchanged: it reads the 10 most recent messages, each cut to about 3,000 characters, plus the question and the Chairman's latest result up to 30,000 characters each. Its card now adds that it doesn't read the answers in full. The audit sends each reviewer:
- the complete question, with what you supplied in it;
- your own later messages on that question (the replies to them are not sent);
- every finished original answer to that question, complete;
- only if you tick the box: the earlier critiques, Red Team results (audits and challenges) and Chairman reviews on that question, each labelled with what it is and who wrote it (for example *Earlier critique of Claude's original answer, by ChatGPT*).

Nothing from any other question is sent.

**Before sending,** the card lists the question, your later messages and each answer with its length and *complete*. Earlier critiques are offered with their number and total length. It also shows the reviewers, the request count, any paid-API warning, and how much one request carries.

**When it doesn't fit.** One request may carry 200,000 characters, the ceiling Round Table already uses for the Chairman. That is far below the models' context windows. Above it, a complete audit is refused before anything is sent, with the reason. The card then offers two deliberate alternatives:
- **Audit each answer separately:** one complete answer per request, one answer at a time per model.
- **Run a partial audit:** cut to fit, with the cuts marked, the model told not to call it complete, and the result labelled partial.

**Records and labels.** Each result is labelled **Red Team audit · complete** or **Partial Red Team audit** from what was recorded when it was sent (original and included length per message, as in preview.3), never from what was planned.
- A repeat says it is *a repeat, not an independent second opinion*.
- With earlier critiques included, the result says the audit *is not independent of them*.

**Tests** (`red-team-audit.test.ts`; real planner, executor, context builder and SQLite):

| Area | What the tests check |
|---|---|
| Complete coverage | With an 11,400- and a 22,864-character answer, both reviewers' prompts contain the end of the question, of your added message and of both answers, with no cut marker and without the reply to your follow-up. The records show 11,400 of 11,400 and 22,864 of 22,864. The result reads *complete*. |
| The old behaviour, for comparison | *Challenge the idea* gets 3,000 of 22,864 characters and is not labelled an audit. |
| Missing answers | A failed answer is named and left out. |
| Exclusion | Another question's answers and critiques, and a later one-model question, never appear, even with earlier critiques ticked. Retry after a newer round still audits the original question. |
| Over the limit | A complete audit is refused before any request. *Separate* makes 4 requests, each with exactly one complete answer, as two sequential stages. *Partial* is cut to fit (≤ 200,000), marked and labelled partial. A partial audit with nothing to cut is complete. A Retry after an answer grew past the limit is labelled partial. |
| Repeats and earlier critiques | A second audit without earlier critiques contains none of the first and says it is a repeat. With them ticked, all three (two earlier audits and a critique) are included in full and labelled, and the result says it is not independent. *Separate* with critiques ticked is refused rather than silently dropping them. |
| Request | The API rejects unknown audit options. The reviewers are the round's models. The screens never choose others; the API's existing *participantIds* option, shared with the other Red Team, can. |

**Browser test** (`b-audit-render`, simulated):
- the card's lengths match the stored answers, and it shows *3 requests. Nothing is cut.*;
- results read *Red Team audit · complete*, and Details shows *each complete*;
- the repeat and earlier-critique disclosures appear;
- over the limit, on desktop and phone, the warning and both alternatives appear with no sideways scrolling, and a partial audit's results read *Partial Red Team audit* with the cut lengths.

**Rehearsal** (step 13): see section 4.

**Note.** A result's title (*You started Red Team: audit the answers … (complete; …)*) is what was planned; the label on each result is what was sent. They differ only if material changed before sending, for example a later Retry. rc.1 doesn't know audits: an rc.2 audit retried in rc.1 would be sent as rc.1's Red Team.

## 2. Equations

**What changed.** Answers are rendered with `remark-math` + `rehype-katex` (KaTeX):
- `$$…$$` is typeset, on its own lines or inline.
- A small, tested function (`src/lib/client/mathText.ts`) turns `\[…\]`, `\(…\)`, one-line `$$…$$`, and clearly-TeX `$…$` (with a command such as `\times`, or `^` / `_`) into `$$…$$`.
- It never changes code (fenced, indented or inline), and never treats money as math: an amount like $5 is never math, and a `$…$` pair becomes math only when it is clearly TeX.
- An equation still arriving is shown as typed until its closing delimiter arrives. A lone opening `$$` line is escaped, so the rest of an answer never becomes one unfinished equation.
- KaTeX runs in its safe mode: no `\href`, `\url`, images or HTML; macro expansion is limited. An equation it can't read is shown as typed, in the normal text colour. MathML is kept for screen readers.
- A displayed equation wider than the answer scrolls on its own. Only then is it a named keyboard stop.
- Raw HTML is still not rendered. The stored text and **Copy** are unchanged, and saved answers render the new way without being re-sent.

**New dependencies:**
- `remark-math` 6.0.0: finds `$$` math while parsing Markdown.
- `rehype-katex` 7.0.1: typesets it with KaTeX.
- `katex` 0.18.9: the typesetter, with its stylesheet and fonts bundled locally (no network).
- KaTeX is pinned for all three with an npm `overrides` entry. `rehype-katex`, and `micromark-extension-math` inside `remark-math`, ask for KaTeX 0.16, which `npm audit` flags for GHSA-238p-pmpm-9mq7 (low; prototype pollution elsewhere could bypass KaTeX's trust setting); 0.18.9 is outside the affected range. I couldn't open the advisory page itself from here, so this rests on `npm audit`'s data.
- `npm audit` now reports 0 vulnerabilities.

**Tests:**
- `rendering.test.ts`, 43 tests:
  - every delimiter style, `\mathbf`, `\times`, fractions;
  - six money texts, unchanged and never math;
  - money and math in one sentence;
  - unreadable TeX;
  - MathML present;
  - code blocks, indented and inline code;
  - links, raw HTML, KaTeX's safe mode, tables;
  - every partial version of a streamed answer (each third character), an unfinished displayed equation, and a stray `$$`;
  - the delimiter rules;
  - Copy using the stored text.
- `b-audit-render` (browser):
  - a saved answer on desktop and phone: 3 displayed equations, no raw TeX visible, money and tildes as typed, code and links kept;
  - the wide equation scrolls on its own and the page doesn't scroll sideways;
  - Copy puts the stored text on the clipboard;
  - axe finds no serious or critical issue;
  - an answer arriving word by word shows an unfinished equation as typed, then typesets it, with no page errors.

## 3. Approximation tildes

**What changed.** `remark-gfm` with `singleTilde: false`. `~$3.157bn` and `~$628M` are shown as typed; only `~~double~~` strikes through.

**Tests:**
- `rendering.test.ts`: eight approximation amounts in one answer (in prose and in a list) are never struck; single tildes around words aren't either; a double-tilde amount next to an approximation is struck alone.
- Browser: the same on desktop and phone, and while streaming no tilde amount was ever struck.

## 4. The guide's checks, rehearsed (step 13)

The rehearsal stood in for your rc.1 data:
- rc.1 was installed from its ZIP, and its demo made sample conversations.
- In one of them, ChatGPT's and Claude's answers were given your answers' lengths (11,400 and 22,864 characters), with equations and approximation amounts; Grok's answer had failed.
- Then, as the guide says, only the database was copied into rc.2's `test-data`, and rc.2 was started with `npm run rc`.

**In rc.2's test copy** (normal mode, nothing connected), on desktop and phone:
- **Check 1:** the card listed *ChatGPT's answer: 11,400 characters, complete* and *Claude's answer: 22,864 characters, complete*, named Grok's failed answer as not audited, and gave *about 34,989 characters per request*. With nothing connected, no model can be asked, so this copy shows no request count.
- **Check 2:** the equations were typeset (2 displayed, 3 in all), with no `\times`, `\mathbf`, `\frac` or `$$` visible.
- **Check 3:** *~$3.157bn*, *~$628M* and *~$2.1M* kept their tildes; only the *~~$4bn~~* amount was struck.

**Check 1 to the end, in rc.2's simulated demo** on the same copied data:
- Before sending, the card said *Asks ChatGPT, Claude and Grok. 3 requests. Nothing is cut.* Grok was asked in this stand-in round, so it reviews too; a two-model round like yours shows 2 requests.
- Each result was labelled *Red Team audit · complete*, with *Complete: the question and all 2 answers were sent in full (34,389 characters)*.
- 34,389 is the text itself (125 + 11,400 + 22,864). The card's *about 34,989* also allows about 200 characters per item for headings and labels, so the two figures differ by 600 on purpose.

**The guide's free demo check:** in each simulated answer, the quoted formula was typeset, both amounts kept their tilde, and only *$4bn* was struck.

**Data:** rc.1's `test-data` was unchanged afterwards (same files, times and SHA-256), and rc.2's copy kept schema 1,2,3.

## Unchanged

- Independent initial answers, question boundaries, routing and the planner for every other action.
- Billing safeguards, manual controls, Stop and Retry, history.
- Prompts for every other mode.
- Connections and sign-in: `src/lib/connections` is unchanged apart from the version string.
- The database: no migration was added, so the format is rc.1's. rc.1 opening data rc.2 has used was not run here.
- Gemini and DeepSeek are still absent, and there is still no web search or tool access.
- No logo work and no new provider.

## Not verified

- **Real models:**
  - how useful the audit is;
  - that the real plan models accept a roughly 35,000-character audit prompt (it is far below their limits, but untried);
  - anything about the financial conclusions.
- **Your real rc.1 conversations:** the copy-the-database step was rehearsed with rc.1's sample data, not your BTC/SOL data.
- **Browsers:** Safari, Firefox and real phones (only Chromium here), including KaTeX's fonts in Safari.
- **Screen readers:** VoiceOver reading the equations (MathML is present).
- **Still outstanding from before:**
  - the Mac Claude browser hand-off;
  - two separate ChatGPT sign-ins (installed app and test copy).
- **The model-facing audit prompt** was checked for content, not for how models respond to it.

## One manual check for each fix

These are in RC-SETUP-MAC.md, section 5:
1. **Audit:** Combine & challenge → **Red Team: audit the answers** lists your question and both answers with their full lengths, each *complete*, and *2 requests. Nothing is cut.* Looking sends nothing. Running it (2 requests) gives results labelled **Red Team audit · complete**.
2. **Equations:** in the Answers tab, formulas are typeset, with no `\times`, `\mathbf{}` or `$$` visible.
3. **Tildes:** **~$3.157bn** and **~$628M** keep their tilde and are not crossed out.

Checks 2 and 3 can also be done at no cost in the simulated demo (`npm run demo`), with the line given in the guide.

## Evidence

`round-table-1.5.0-rc.2-verification-logs.zip`:
- every command's output, the exit codes and the environment;
- runs 10–13;
- the `claude`/`grok` stand-in logs;
- the screenshots (desktop and phone): the audit card, a complete result, the over-limit warning and its alternatives, a partial result, the equation answer, and the rehearsal pages;
- the verification script and its helpers.
