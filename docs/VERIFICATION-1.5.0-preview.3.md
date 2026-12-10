# Round Table 1.5.0 preview.3 (Concept B): verification record

preview.3 is a **focused patch on preview.2**. Concept B's layout is unchanged. It is still a **simulated preview for audit**, not a production release.

## Commits since preview.2 (`7dab9a4`)

| Commit | What |
|---|---|
| `5eb7369` **Code and tests** | 1. Details reports what was sent from a record kept at send time. 2. A Chairman Retry budgets only the messages its original request could see. 3. The neutral heading. Also shipped as `patches/0004-preview3-send-record-and-chairman-retry.patch`, which applies cleanly to preview.2. |
| `cd8c22d` | Version `1.5.0-preview.3`, README, the setup guide, the patch file. |
| this file | The verification record. |

Everything in section 1 was run on a **clean extract of the candidate ZIP**, in an empty temporary folder, on 2026-10-09. The final ZIP differs from the candidate only by this file. Environment:
- Linux x86_64, Node v22.22.2, npm 10.9.7;
- Chromium 141.0.7390.37 (chosen with `ROUND_TABLE_E2E_BROWSER`, because there is no Google Chrome here);
- axe-core 4.13.0 from a scratch folder (`ROUND_TABLE_AXE`). It is not a dependency of Round Table.

No account, API key or real model request was used, nobody was signed in or out, and nothing was pushed. Your installed Round Table was not touched.

## 1. Results

| # | Command (in the clean extract) | Result |
|---|---|---|
| 1 | `npm ci` | OK |
| 2 | `npm audit` | 0 vulnerabilities |
| 2b | `npm ls next` | `next@16.3.8` (unchanged) |
| 3 | `npm test` | **307 / 307 passed**, 19 files (preview.2: 299 / 18) |
| 4 | `npm run typecheck` | OK |
| 5 | `npm run build` (Turbopack) | OK |
| 6 | `npm run test:e2e` | **62 / 62 passed**, axe scans included (preview.2: 59) |
| 7 | `npm run build:webpack` | OK |
| 8 | `npm run test:e2e` against the webpack build | **62 / 62 passed** |
| 9 | `npm run demo`, `demo:not-connected`, `demo:reset` | All three run as documented: <ul><li>`demo` starts simulated with 2 sample conversations in `.demo-data`, Grok set to *Paid API*. In a real browser, Details under the Chairman's summary on question 1 reads *Recorded when it was sent: 10 earlier messages, each complete*, as the guide says.</li><li>`demo:not-connected` reports Grok as unavailable.</li><li>`demo:reset` deletes the demo data.</li></ul> |
| 10 | The setup guide's *Coming from an earlier preview* path | Passed; see section 3. |

The ZIP holds 147 files. It contains no Git history, `node_modules`, build output, databases, `.demo-data`, `secrets.json`, `.env.local` or logs. It includes only `.env.example` and `data/.gitkeep`. The only key-like strings are the fake values the tests use. No browser test left a temporary folder behind.

## 2. The two items

### Item 1. "Details: what was sent" is historically accurate

**What changed.** When an answer's request is sent, Round Table now keeps a small record with the answer (new nullable column `messages.context_report`, migration 3):
- for each earlier message sent with it: its id, the characters sent, its length then, and a fingerprint of its text then;
- the messages the Chairman's ~200,000-character limit left out;
- a fingerprint of the answer's own text.

No message text is copied into the record. The fingerprint is the text's length plus a 32-bit FNV-1a hash. The record is written when the answer finishes, and also when it fails or is stopped after its request was prepared. Retry clears it while it runs, and the retry's own send writes a new one. It holds a few numbers per message, nothing more.

**Details reads only that record.** It no longer works anything out again from the conversation as it is now (preview.2's `client/sent.ts` is removed). For each message it shows the recorded figures (*complete* or *first 30,000 of 33,599 characters*) and then compares the message's current text with the recorded fingerprint:
- **same**: the excerpt is shown, because it is the text that was sent;
- **replaced since (Retry); the text sent then isn't kept**: no excerpt is shown, because the current text is not what was sent;
- **no longer in this conversation**.

**"Not recorded"** is shown, with only the list of included messages and no figures or excerpts, when the answer has no record (made before preview.3), when the stored record is malformed, or when the answer's own text no longer matches the record (for example, an older version retried it and kept the old record).

**The requested regression**, also run with preview.2's code for comparison (log 12):

| Summarize a 33,599-character Claude answer, then retry Claude (21 characters) | preview.2 | preview.3 |
|---|---|---|
| Details for Claude's answer, before the retry | first 30,000 of 33,599, reported as exact | first 30,000 of 33,599 characters |
| after the retry | **complete**, reported as exact, with the 21-character replacement shown as sent | **first 30,000 of 33,599 characters**, *replaced since (Retry)*, no excerpt |

**Tests:**
- `send-record.test.ts`:
  - the regression above, through the real planner, executor and SQLite; the retried answer gets its own new record;
  - a record that no longer matches its own answer is not used;
  - a failed retry keeps a record of what it sent;
  - a database as preview.2 left it gets migration 3 only, keeps its answers, and they read *not recorded*;
  - a malformed record is ignored.
- `context-honesty.test.ts` now checks the stored record against what was really sent: the 30,000-character cut, the 3,000-character recent-message cut, and the left-out list over the Chairman's budget. It also checks the 48-answer case, and *not recorded* and *gone*.
- `b-details` (browser): a fresh summary shows *complete* or *first … of …* for every row. After an attached answer's text is replaced in the test's throwaway database, the summary keeps the recorded figures, says *replaced since (Retry)* and shows none of the new text. An answer without a record says *Not recorded.* with no rows. `b-keyboard` was updated for the new wording.

### Item 2. Chairman Retry budgeting

**What changed.** In `buildContext()`, the Chairman's messages are now narrowed **before** the ~200,000-character budget is applied: the messages written before the original request, plus that request's explicit material. That material includes the answers of a previous stage, so a Chairman asked with a new round still reads that round. Then the budget is applied, newest first, with the question always kept. Before, the budget was spent first on everything up to now, including later rounds, and the later messages were removed afterwards.

**A first send** gets the same prompt as before. The only exception is when messages written after its request (other than its material) already exist when it runs, for example a second turn running in the same conversation; those no longer take up its budget either. The existing prompt tests pass unchanged.

**The requested regression** (log 12):

| Summarize three 50,000-character answers; add a round of three 90,000-character answers; retry the old summary | preview.2 | preview.3 |
|---|---|---|
| original answers sent on Retry | **0 of 3** (2 messages sent, first time 5) | **3 of 3** (5 messages, as the first time) |
| text from the later round in the prompt | none | none |

**Tests** (`send-record.test.ts`):
- the regression above, with the same set of messages as the first time and nothing left out;
- a Chairman asked with a new round keeps exactly that round's answers on Retry.

Run against preview.2's `context.ts`, the regression test fails (log 12).

### Also: the neutral heading

`Referenced messages (included in full)` is now `Referenced messages`. A follow-up prompt carrying a 31,000-character answer has the new heading and still marks the cut (`…[truncated 1000 characters]`). This is tested, and fails on preview.2's `context.ts`.

### Unchanged

Billing safeguards, the context limits (`REFERENCE_CHARS` 30,000; `NEARBY_CHARS` 3,000 for the 10 most recent messages; `CHAIRMAN_BUDGET_CHARS` 200,000), routing and the planner, the other prompt texts, sign-ins and connections (only the version string Grok Build is told changed), and the placeholder logos. Files changed since preview.2 in `src/`:
- `context.ts`, `execute.ts`, `fingerprint.ts` (new);
- `db/migrations.ts`, `db/repo.ts`, `types.ts`;
- `client/sentRecord.ts` (new; replaces `client/sent.ts`);
- `components/b/Answer.tsx`;
- the version string in `connections/grok-build.ts`.

## 3. Data compatibility (backward compatibility)

Migration 3 only adds a nullable column. Nothing is removed, renamed or rewritten, and earlier versions ignore the column.

**On databases, with each version's own code** (log 13; the database layer, planner and executor run directly with the simulated provider):

| Database made by … | then opened by … | Result |
|---|---|---|
| preview.3 | preview.2, 1.4.4, preview.1, **1.4.3** (your installed version's code, run here) | Opens, reads everything, asks a new question and retries an answer; then preview.3 opens it again and does the same. |
| preview.2, preview.1, 1.4.4, 1.4.3 | preview.3 | Migration 3 is applied. All messages are intact and older answers have no record. A new question and a retry work. (That new answers are then recorded is shown in the end-to-end path below.) |
| preview.3, then an older version retries a recorded answer and gets a different text | preview.3 | That answer reads *not recorded*. Its record is no longer trusted. The summary that had used it reports the message as *replaced since*. |

**The setup guide's path, end to end** (log 11):
1. preview.2 was installed from its delivered ZIP, and `npm run demo` made its sample conversations (schema 1,2).
2. Its `.demo-data` was copied into the clean preview.3 extract with `cp -R …/.demo-data .`, and `npm run demo` was started.
3. preview.3 kept the copied conversations and made no new samples. It applied migration 3: 20 messages, 0 records.
4. In the browser, Details under the old Chairman summary reads *Not recorded.*
5. A new question asked in that conversation was recorded, and Details for it reads *Recorded when it was sent: 11 earlier messages, each complete*.
6. The data was copied back to preview.2: it started, listed both conversations and answered a new question.
7. preview.3 once more: the old summary still reads *Not recorded*, and a new question is recorded.

## 4. Observations for your decision (not changed)

- **Retry in the screens.** Concept B, like 1.4, offers Retry only on answers that failed or were stopped. Those are never sent to other models, which only take finished answers. So a sent answer is replaced only through the server's retry, which also accepts finished answers; the brief's regression uses that path. The record covers both. You won't normally see *replaced since* in the demo, so the tests make that state directly.
- **The fingerprint is not cryptographic.** If a later text had the same length and the same 32-bit hash as the text that was sent, it would be shown as unchanged. By accident, the odds are about one in four billion. A collision could only affect what Details displays, never what is sent.
- **An older version's Retry with identical text.** If 1.4.x, preview.1 or preview.2 retries an answer that preview.3 recorded and the model returns exactly the same text, the earlier record stays and is shown. What that retry sent may have differed slightly; for a Chairman answer, the older versions' budgeting is the one fixed here.
- **Old answers stay "Not recorded".** Nothing reconstructs records for answers made before preview.3, by design: the brief asks that they say *not recorded* rather than claim exact figures.

## 5. Still not verified

Unchanged from preview.2:
- **Real accounts.** Concept B has never sent a real request.
- **The Mac Claude browser hand-off** is still outstanding.
- **Safari, Firefox and real phones.** Phone sizes are emulated in Chromium.
- **On-screen keyboards on iPhone.** Only the Android-style resize, simulated by a shorter window, was tested.
- **VoiceOver** and other screen readers were not used.
- **Your existing conversations** were not viewed in Concept B. The compatibility checks used databases made here, by the code of each version, not your data.
- **The full 1.4.3 and preview.1 apps** were not started on a database preview.3 had used. Their database code was run directly (section 3), and the full preview.2 app was started.
- **Copy to clipboard**, very long conversations in the browser, and two tabs on the same conversation were not tested.
- **Logos** are still placeholders ([LOGO-ASSETS.md](LOGO-ASSETS.md)).
- **No new provider** was added.

## 6. Evidence

`round-table-1.5.0-preview.3-verification-logs.zip` holds:
- the full output of every command in section 1, with the exit codes, the environment and the ZIP-contents check;
- log 11: the setup guide's path from preview.2, with the browser checks of Details;
- log 12: the brief's regressions run with preview.2's code and with preview.3's, and preview.3's tests run against preview.2's `context.ts`;
- log 13: the database compatibility checks;
- the verification script and its helpers.
