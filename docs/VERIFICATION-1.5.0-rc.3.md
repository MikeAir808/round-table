# Round Table 1.5.0-rc.3: verification report

rc.3 is a **focused patch on 1.5.0-rc.2** for the two edge cases the independent checks found. It contains two fixes and no redesign:

1. **Equations never change code.** Code inside quotes, lists, nested fences, indented blocks and code spans over several lines is shown as plain Markdown shows it.
2. **Retry never turns a complete audit partial by itself.** If a complete or separate audit no longer fits, Retry stops before sending, keeps the previous result, explains why and offers the valid choices. Partial coverage is sent only when you choose it.

**Status:** everything automated passes on a clean extract of the candidate ZIP, with simulated providers only. No real account, model request, sign-in, sign-out or account change was made, and no installed copy of Round Table was touched.

Labels used below:
- **Test**: automated, ran here, passed. Fake answers or simulated mode stand in for the models.
- **Rehearsal**: one of the guide's manual checks, scripted in a browser against the clean extract, on stand-in data.
- **Not verified**: needs your Mac, your accounts or real models.

## Commits since rc.2 (`1e47db5`)

| Commit | What |
|---|---|
| `3c22965` | Equations read by the Markdown parser itself (`src/lib/client/tex.ts`); `mathText.ts` removed. Also shipped as `patches/0010-rc3-equations-read-by-the-parser.patch`. |
| `9b8c8fe` | Retry never downgrades an audit. Also shipped as `patches/0011-rc3-audit-retry-never-downgrades.patch`. |
| `1e54bdb` | Version `1.5.0-rc.3`, README, RC-SETUP-MAC.md, the checklist, and `scripts/demo-retry-check.mjs` (sets up check 5 in the simulated demo). Also shipped as `patches/0012-rc3-version-guide-demo-helper.patch`. |
| `82fc6d7` | The three patch files. |
| next commit | This report. |

## Results

Run on a **clean extract of the candidate ZIP** (commit `82fc6d7`) in an empty temporary folder, on 2026-10-14: Linux x86_64, Node v22.22.2, npm 10.9.7, Chromium 141, axe-core 4.13.0. Any `claude` or `grok` on `PATH` was a stand-in that logs and refuses, because this machine has a real Claude Code installed.

| # | Step | Result |
|---|---|---|
| 1 | `npm ci` | OK |
| 2 | `npm audit` | **0 vulnerabilities** |
| 3 | `npm test` | **443 / 443 passed**, 23 files (rc.2: 382 / 22) |
| 4 | `npm run typecheck` | OK |
| 5 | `npm run build` (Turbopack) | OK |
| 6 | `npm run test:e2e` (with axe) | **79 / 79 passed**, axe scans included (rc.2: 77) |
| 7 | `npm run build:webpack` | OK |
| 8 | `npm run test:e2e` on the webpack build | **79 / 79 passed** |
| 9 | `npm run build` again | OK |
| 10–12 | The test copy in a hostile environment (simulated mode, another data folder and API keys set), running next to the demo; the demo scripts; first use with no build; the `.env` refusal | Pass, as in rc.2: not simulated, its own `test-data`, no API keys; the stand-in for an installed app's data folder unchanged (files, times, SHA-256); the demo separate and simulated at the same time; ports 3000 and 3100 refused; a `.env.local` refused; first use builds itself and runs on 3200; no process left after Control + C |
| 13 | *Coming from rc.2* as the guide says, rc.2's three checks and rc.3's two checks rehearsed | All 29 checks passed, 0 failed (section 3) |

The ZIP holds 172 files. It contains no Git history, `node_modules`, build output, databases, `.demo-data`, `test-data`, `secrets.json`, `.env.local` or logs; only `.env.example` and `data/.gitkeep`. The only key-like strings are the tests' fake values. No browser test left a temporary folder behind, and nothing called a `claude` or `grok` on `PATH` during steps 1–9.

## 1. Equations never change code

**What was wrong.** rc.2 rewrote an answer's text before the Markdown reader saw it, turning `\(…\)`, `\[…\]` and TeX in `$…$` into `$$…$$`. It protected top-level fences only, so a fence inside a quote, quoted indented code, or a code span over two lines could show `\(x^2\)` as `$$x^2$$`.

**What changed.** The Markdown reader now recognises those delimiters itself (`src/lib/client/tex.ts`, a parser extension next to remark-math's own `$$`), with rc.2's rules. Code that starts first is code, wherever it is, and nothing in it is read as math. The answer's text is no longer rewritten (`mathText.ts` is gone).

After reading, a few things are read again so that code reads as plain Markdown reads it:
- what can't be an equation (a displayed one never closed, or holding a backtick, a fence or a line plain Markdown reads as code; an inline `$$…$$` holding a backtick; `$$` in an image description) is read with its delimiters as plain text;
- lines after a displayed equation that plain Markdown reads as more of a paragraph or list item are read that way, also inside quotes and list items.

**A final check.** Wherever an equation could change what is code, and the answer has anything code can come from, the code about to be shown (each code block and code span, footnotes included, as the page shows them) is compared with plain Markdown's reading of the same answer. If they differ, in some layout the reading above doesn't cover, the equation nearest before the difference is shown as typed, and the answer is read again. If a few rounds don't settle it, the whole answer is shown as plain Markdown shows it. Reading again is limited to about eight times the answer's length.

**Kept as in rc.2:**
- the same equations are typeset, including `$$` closed at the end of its last line, blank lines inside an equation, and several equations on consecutive lines;
- money is never math, single tildes are shown as typed, an equation still arriving is shown as typed;
- KaTeX's safe mode, raw HTML not rendered;
- the stored text and **Copy** (the renderer is given the stored text itself; Copy copies `message.content`);
- a fenced block labelled `math` is typeset, as on GitHub.

**Two exceptions are read more simply.** An answer whose lines end in a lone carriage return (old Mac style), or one holding nearly every private-use character, is not read again. Only the final check applies there, and an unclosed displayed equation makes such an answer show as plain Markdown.

**Tests** (`rendering.test.ts`, 88 tests; rc.2 had 43):

| Area | What the tests check |
|---|---|
| The reported cases | A fenced block inside a quote, a `~~~` block in a quote, fences in a list item, in a list in a quote, in a list in a quote in a list; a fence inside a longer fence; indented code in a quote and in a list item; code spans over two lines (also in quotes and lists, and with a double-backtick span); code spans in a table; code after an unclosed `$$`. Each against plain Markdown's own reading, and no equation is typeset inside code. |
| Kept behaviour | Equations in every delimiter style (and, in the browser, the real equation next to the code is typeset), money, tildes, links, raw HTML, KaTeX's safe mode, tables; every partial version of a streamed answer; the stored text passed to the renderer, and Copy. |
| The independent reviews' cases | The inputs the review passes found (see below), each compared with plain Markdown, most also with the number of equations typeset. |
| Random documents (seeded, the same every run) | 400 without `$$`, 400 with `$$` anywhere, every growing part of 20 more, 600 with a displayed equation inside quotes and list items laid out every which way, and every growing part of 30 of those. |
| Speed | A list item in each of 16 equations, a cascade of 80 unclosed equations, and 1,500 inline equations to check each render in under 5 seconds with the right code. |

**More random documents, run during development** (not part of `npm test`; scripts and logs in the logs ZIP). Every document's code was compared with plain Markdown's:

| Documents | How many | Code different from plain Markdown |
|---|---|---|
| A displayed equation inside quotes and list items, laid out every which way, with code, quotes and lists after it | 15,000 | 0 |
| The same, every growing part (as while streaming) | 300 documents | 0 |
| The same after a cascade that uses up the re-reading limit | 500 | 0 |
| Random lines of text, code, equations, money and tildes | 10,000 | 0 |
| The same with multi-line image descriptions | 10,000 | 0 |
| The same with links, raw HTML, web addresses, footnotes, link definitions and private-use characters | 10,000 | 0 |
| The same with Windows line endings | 8,000 | 0 |
| The same with some lone carriage returns as line endings | 6,000 | 0 |
| The rendering tests' own inputs, mutated (pieces inserted and removed) | 20,000 | 0 |

No stand-in character showed in any of them, and nothing threw.

**Typesetting compared with an earlier candidate** (the one the fourth review read, before the final check existed). On the random documents of text, images, links and line endings, rc.3 typesets exactly the same equations. Of the 15,000 documents with displayed equations laid out to break things, 2 now show one equation as typed where the earlier candidate's code was already right; about 300 others differ, all where the earlier candidate showed the wrong code. After a cascade that uses up the re-reading limit, the answer falls back to plain Markdown when its code would differ: 41 of those 500 show their equations as typed.

**Speed** (Node, best of 3, the whole render including KaTeX):

| Answer | rc.3 | rc.2 |
|---|---|---|
| Typical (equations set off by blank lines, code, money), 10 / 50 / 200 KB | 233 / 1,435 / 5,919 ms | 204 / 1,265 / 5,340 ms |
| One long list, 10 / 50 / 200 KB | 129 / 619 / 2,653 ms | 107 / 516 / 2,462 ms |
| Equations without blank lines around them, with code (the final check runs), 10 / 50 / 200 KB | 403 / 2,191 / 13,994 ms | 306 / 1,471 / 9,109 ms |
| Inline equations with `<` or `[` next to code (the final check runs), 10 / 50 / 200 KB | 322 / 1,544 / 6,165 ms | 247 / 1,370 / 5,373 ms |
| A 20 KB answer arriving in 100 steps (all steps together) | 27.7 s | 27.9 s |
| 20 KB ending in an unclosed `$$` | 447 ms | 512 ms |

So typical answers render in about the time rc.2 took (0.9 to 1.2 times); answers where the final check runs take 1.1 to 1.5 times as long. The slowest inputs found, built to be slow, take about ten times plain Markdown's time: a 42 KB cascade of unclosed equations 3.8 s (plain Markdown 0.3 s), 57 KB of inline equations that each hide a link 3.0 s (0.9 s). Timings on this build machine vary by about 10% from run to run.

**Browser test** (`b-audit-render`, simulated): the reported layouts (a fenced block in a quote, quoted indented code, a two-line code span, code in a list) in a saved answer show their text exactly as written on desktop and phone, with screenshots.

**Rehearsal** (step 13): see section 3.

**Independent reviews.** Seven review passes by a separate agent read the code and fuzzed it against plain Markdown. rc.3 first protected code inside the rewriting step; the first review showed that rewriting before the reader could still move code, and was slow, so the reader was changed to read the delimiters itself. Later passes found layouts where an equation still changed how the rest was read: equation lines starting with `- `, quoted and indented displays, list items started inside an equation in a quote or list, inline equations hiding the start of a link or raw HTML, footnotes, Windows and old-Mac line endings, a byte-order mark, link definitions, private-use characters, and inputs that were very slow. Each was fixed and turned into a test, and the final check was added so that layouts nobody thought of are caught too. The seventh pass confirmed the sixth's fixes and found three more problems (a code block and a code span with the same text were not told apart; lone carriage returns could swallow the rest of an answer; blaming many inline equations was slow). The final fuzzing here found one more (a line indented 4 spaces holding only `>`). These four were fixed and tested here but not reviewed independently again. The Retry fix was read in every pass; the early passes' wording findings were fixed, and the later passes found nothing against it.

**Dependencies.** No new packages are installed. `remark-math` is replaced by the two packages it consists of (`micromark-extension-math`, `mdast-util-math`, same versions). Five packages that were already installed are now listed directly because `tex.ts` uses them: `mdast-util-from-markdown`, `micromark-factory-space`, `micromark-util-character`, `micromark-util-types` and `unified`. The lockfile installs exactly the packages rc.2 installed, minus `remark-math`. `npm audit`: 0 vulnerabilities.

## 2. Retry never turns a complete audit partial by itself

**What was wrong.** After an answer was replaced through Retry by a much longer one, Retrying the complete audit sent a request, cut the answer to fit and labelled the result partial afterwards, although you never chose a partial review.

**What changed.**
- **Checked on Retry, and again immediately before sending.** Coverage is rechecked against the answers as they are now: on the result card, in the server's Retry route (before anything is reset), and when the request is about to be sent.
- **Stopped before anything changes.** If a complete or separate audit no longer fits, or an audited answer has failed or is still being written, nothing is sent and nothing is cleared.
- **Why, and what you can do.** The card says why (for example *Claude's answer has grown to 250,000 characters (it was 22,864) … Nothing was sent, and this result stays as it is.*). It offers only the valid choices: **Retry as a partial audit** (1 request, cut to fit, labelled partial; replaces this result), and **Audit each answer separately instead** (a new audit of the same question, each answer complete; the old result stays) when two or more answers are left.
- **Partial only by choice.** A partial audit is sent only when you press it, and is labelled *Retried as a partial audit, as you chose.*
- **Later Retries.** A later Retry of that result is checked against the coverage first asked for: it goes complete if it fits again; otherwise you choose again.

**Tests:**
- `red-team-audit.test.ts` (30 tests, real planner, executor, context builder and SQLite with recording fake providers), *Retry never turns an audit partial by itself*:
  - **The reported case**: complete audit of two answers; Claude's answer replaced through Retry by a 250,000-character one; Retry of the audit is refused before sending with the reason. **Zero provider requests**, and the stored result and its send record are exactly as before. This replaces rc.2's test that accepted the automatic partial fallback.
  - The choices offered; partial only when chosen (1 request, cut to fit, labelled as your choice); a later Retry checked again (complete if it fits again, otherwise blocked again); a one-answer audit; an audited answer that failed or is still being written; an audit that still fits retries as before.
  - **Immediately before sending**: a request planned complete that no longer fits when its turn comes is not sent, and nothing is recorded as sent.
  - Only an audit can be retried partial; *each answer separately* audits the same question even after a newer one.
- `audit-retry-api.test.ts` (4 tests, through `POST /api/turn` in simulated mode): a plain Retry is refused with its reason (409) before any stream, with nothing sent or changed; `partial` is accepted only for an audit; when chosen it is sent once, cut and recorded as your choice.
- `b-audit-render` (browser): on phone then desktop, the stopped result says why and offers both choices instead of Retry; while you look, the page sends no request to `/api/turn` (counted); a direct request is refused (409) and changes nothing; pressing **Retry as a partial audit** sends one request and the result is labelled partial, as your choice. Screenshots.

## 3. The guide's checks, rehearsed (step 13)

The rehearsal stood in for your rc.2 data: rc.2 was installed from its delivered ZIP, and its demo made sample conversations. In one, ChatGPT's and Claude's answers were given your answers' lengths (11,400 and 22,864 characters), with equations and approximation amounts; Grok's answer had failed. Then, as the guide says, only the database was copied into rc.3's `test-data`, and rc.3 was started with `npm run rc`.

- **Check 4 (code), before and after.** A stored answer holding the guide's quoted code block showed `$$x^2$$ and $$a^2$$` in rc.2 and `\(x^2\) and $a^2$` in rc.3, exactly as written.
- **Checks 1–3 (rc.2's fixes) in rc.3's test copy**, desktop and phone: the audit card listed both answers at full length, *complete*, and named Grok's failed answer; equations typeset (2 displayed, 3 in all) with no `\times`, `\mathbf`, `\frac` or `$$` visible; tildes kept, only the double-tilde amount struck.
- **Check 1 to the end** in rc.3's simulated demo on the same copied data: *3 requests. Nothing is cut.*; every result labelled *Red Team audit · complete*, *sent in full (34,389 characters)*.
- **Check 5 (Retry)** exactly as the guide says: `npm run demo`, then `node scripts/demo-retry-check.mjs`, then the address it prints. On phone and desktop the stopped result said *Can't retry it as it was*, why (*Claude's answer has grown to 199,000 characters*), *Nothing was sent*, and offered both choices with no plain Retry; looking sent nothing. Pressing **Retry as a partial audit** sent one request, labelled *Partial … Retried as a partial audit, as you chose.*
- **The helper refuses anything but the demo:** pointed at the test copy (normal mode) it said *is not the simulated demo … Nothing was sent or changed* and exited; the test copy's conversations were unchanged.
- **Data:** rc.2's `test-data` was unchanged afterwards (same files, times and SHA-256), and rc.3's copy kept schema 1,2,3. No database migration was added.

## Unchanged

- Independent initial answers, question boundaries, routing and the planner for every other action.
- Billing safeguards, manual controls, Stop, history, and Retry of everything that isn't an audit.
- Prompts for every mode.
- Connections and sign-in: `src/lib/connections` is unchanged apart from the version string.
- The database format (no migration).
- Placeholder logos; Gemini and DeepSeek still absent; no web search or tool access. The design overhaul is left for the next phase.

## Not verified

- **Real models:** nothing here asked a real model. In particular, how ChatGPT lays out the guide's check-4 reply, and anything about the financial conclusions.
- **Your real rc.2 data:** the copy-the-database step was rehearsed with rc.2's sample data, not your BTC/SOL conversations.
- **Browsers and screen readers:** only Chromium here; not Safari, Firefox, real phones or VoiceOver.
- **The Retry case from the app's own buttons:** it can't be reached that way (Retry is only offered on a stopped or failed result, and real answers stay far below 200,000 characters), so it was set up by the demo helper and by tests.
- **The last four code fixes** (the seventh review's three and one found by the final fuzzing) were tested here but not re-reviewed independently.
- **Still outstanding from before:**
  - the Mac Claude browser hand-off;
  - two separate ChatGPT sign-ins (installed app and test copy).

## One manual check for each fix

These are in RC-SETUP-MAC.md, section 5:
4. **Code** (1 request, on your ChatGPT plan): ask ChatGPT to repeat the guide's three lines; the quoted code box shows `\(x^2\) and $a^2$` exactly as typed (rc.2 showed `$$x^2$$`).
5. **Retry** (free, simulated demo): `npm run demo`, then `node scripts/demo-retry-check.mjs`, then open the address. The stopped audit result says why it can't be retried as it was, offers the two choices, and sends nothing until you press one.

## Evidence

`round-table-1.5.0-rc.3-verification-logs.zip`:
- every command's output, the exit codes and the environment;
- runs 10–13, the `claude`/`grok` stand-in logs;
- the screenshots (desktop and phone): code in quotes and lists, the blocked Retry and its choices, a partial result after choosing it, the rehearsal pages;
- the verification script and its helpers;
- `development/`: the random-document scripts, their logs and the speed measurements.
