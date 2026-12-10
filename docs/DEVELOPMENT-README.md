# Round Table

**Ask once, compare every answer.** Round Table puts ChatGPT, Claude and Grok side by side. Ask them all the same question and read their independent answers next to each other, follow up with one of them, then combine or challenge the answers with tools you start yourself: Synthesize, Debate, Consensus, Red Team and Final Verdict, with a designated **Chairman** for the summaries.

It is a single-user, local app for your Mac: Next.js + SQLite, nothing in the cloud but the model requests themselves.

**Round Table uses the subscriptions you already pay for.** Members answer through your ChatGPT plan and your Claude plan by default, not through paid developer API keys. Round Table never switches to paid API usage on its own. → **Mac setup guide: [SETUP-MAC.md](SETUP-MAC.md).**

## 1.5.0-rc.3: two edge cases from the independent checks

**Still a release candidate, run as a separate test copy** ([RC-SETUP-MAC.md](RC-SETUP-MAC.md)). It is rc.2 with two focused fixes, and no redesign:

- **Equations never change code.** rc.2 rewrote an answer's text before reading it (turning `\(…\)`, `\[…\]` and TeX in `$…$` into `$$…$$`), and rewriting text before the Markdown reader has seen it could change code: a code block inside a quote, indented code inside a quote, or a code span running over two lines could show `\(x^2\)` as `$$x^2$$`. Now the Markdown reader itself recognises those delimiters, in the same pass and by the same rules as code (as it already did for `$$`), so nothing inside code is read as math, and the answer's text is not rewritten. Code in quotes, lists, nested fences, indented blocks and code spans over several lines is shown as plain Markdown shows it.
  - What can't be an equation isn't one: a displayed equation never closed (still being written, or forgotten), or holding a backtick, a code fence or a line that would be code; an inline `$$…$$` holding a backtick. That part is read as plain Markdown would read it, delimiters shown as typed.
  - A final check backs this up. Where an equation could change what is code (a displayed one not set off by blank lines, or with a line Markdown could read as a list item, heading or quote; an inline one next to a link, raw HTML or a web address in a paragraph with a backtick; either holding a footnote reference) and the answer has anything code can come from, the code about to be shown, footnotes included, is compared with the code plain Markdown shows. Code blocks and code spans are compared as the page shows them. If they differ, in some layout the reading above doesn't cover, the equation before the difference is shown as typed instead; if a few rounds don't settle it, the whole answer is shown as plain Markdown shows it, every equation as typed. Reading again is limited to about eight times the answer's length. In the random documents built to break this (see the verification report), the code always matched plain Markdown.
  - Two exceptions are read more simply: an answer whose lines end in a lone carriage return (old Mac style), or one that holds nearly every private-use character, is not read again; only the final check applies, and an unclosed displayed equation there makes the answer show as plain Markdown. As in rc.2 (and on GitHub), a fenced block labelled `math` is typeset as an equation.
  - The same equations are typeset as in rc.2, including `$$` closed at the end of its last line, blank lines inside an equation, and several equations on consecutive lines. Money, tildes, streaming, KaTeX's safe mode, the stored text and **Copy** are unchanged. Rendering timings are in the verification report.
- **Retry never turns a complete audit partial by itself.** If, since an audit was sent, an answer it audits has grown past what one request carries (or no longer has finished text), Retry sends nothing and clears nothing. The card says why and offers the choices that are valid then: **Retry as a partial audit** (1 request, cut to fit, labelled partial and as your choice), or **Audit each answer separately instead** (a new audit of the same question, each answer complete; the old result stays). The server checks the same before anything is sent. A later Retry of a result you sent partial is checked again: it goes complete if it fits again; otherwise you choose again.

No new packages are installed. `remark-math` is replaced by the two packages it consists of (`micromark-extension-math`, `mdast-util-math`, same versions), and four helpers of the Markdown reader that were already installed (`mdast-util-from-markdown`, `micromark-factory-space`, `micromark-util-character`, `micromark-util-types`) and `unified` are now listed directly, because `src/lib/client/tex.ts` uses them. The lockfile installs exactly the packages rc.2 installed, minus `remark-math`. What was tested and what wasn't: [VERIFICATION-1.5.0-rc.3.md](VERIFICATION-1.5.0-rc.3.md).

## 1.5.0-rc.2: three fixes from the first real-model test

**Still a release candidate, run as a separate test copy** ([RC-SETUP-MAC.md](RC-SETUP-MAC.md)). It is rc.1 with three focused fixes from a real BTC/SOL paper test, and no redesign:

- **Red Team: audit the answers** is a new full-answer review. *Red Team: challenge the idea* (the former *Red Team*) is unchanged: it reads the recent messages cut to about 3,000 characters each, which can't support a line-by-line audit of an 11,400- or 22,864-character answer. The audit sends each reviewer:
  - the complete question, with what you supplied in it;
  - your own later messages on that question;
  - every complete original answer to that question;
  - earlier critiques, Red Team results and Chairman reviews only if you tick them, each labelled.

  Nothing from other questions is sent. The card shows the request count and exactly what each request carries before you send. One request carries up to 200,000 characters; above that, a complete audit is refused before sending, and you choose between one complete answer per request and a partial audit that is cut to fit and labelled partial. Results say *complete* or *partial* from what was recorded when they were sent. A repeat says it is not an independent second opinion, and including earlier critiques says the audit is not independent of them.
- **Equations are typeset** (KaTeX) instead of showing `\times`, `\mathbf{}` or `$$`. This covers `$$…$$`, `\[…\]`, `\(…\)`, clearly-TeX `$…$`, answers still arriving (an unfinished equation is shown as typed until it is complete) and answers saved before. Amounts of money are never treated as math, code is left alone, raw HTML is still not rendered, and KaTeX runs in its safe mode. The stored text and **Copy** are unchanged.
- **A single tilde means "about"**: `~$3.157bn` and `~$628M` are shown as typed. Only `~~double tildes~~` strike through.

New dependencies: `remark-math`, `rehype-katex` and `katex`, pinned to 0.18.9 for everything that uses it. What was tested and what wasn't: [VERIFICATION-1.5.0-rc.2.md](VERIFICATION-1.5.0-rc.2.md).

## 1.5.0-rc.1: release candidate for controlled testing with real models

**A candidate for audit and controlled testing, not yet the installation.** It is the approved Concept B of preview.3, unchanged except for one sentence in the ask form, plus a way to run it next to an installed Round Table with your real plans:
- **`npm run rc`** starts a **test copy** in normal mode (not simulated) on **http://127.0.0.1:3200**, with a fresh data folder of its own (`test-data` inside the folder). An installed Round Table (port 3000, its `data` folder) is never used. API keys set in the Terminal environment are left out of the test copy, and it refuses to start while a `.env` file is in its folder. Setup: [RC-SETUP-MAC.md](RC-SETUP-MAC.md). What to try: [MANUAL-TEST-CHECKLIST.md](MANUAL-TEST-CHECKLIST.md).
- **Plans only.** ChatGPT answers through your ChatGPT plan (the test copy signs in separately), Claude through your Claude plan (Claude Code's existing sign-in on the Mac). Round Table never falls back to a paid API key. Grok stays an experimental connection that is off by default.
- **No live web search.** No request gives a model tools: no web search, browsing, links, files or live charts. Models answer from their own knowledge and what you write. The ask form now says so in one sentence. Claude Code still runs with every tool switched off.
- **Gemini and DeepSeek are not connected.** They appear nowhere in the app, and `@Gemini` is refused.
- **The simulated demo is unchanged and separate:** `npm run demo`, port 3100, `.demo-data`.
- What was tested, how, and what still needs real accounts: [VERIFICATION-1.5.0-rc.1.md](VERIFICATION-1.5.0-rc.1.md).

## 1.5.0 preview.3: Concept B (simulated, for audit)

preview.3 was a simulated preview for audit. Its demo still works the same way in this folder: [PREVIEW-SETUP-MAC.md](PREVIEW-SETUP-MAC.md). Its record: [VERIFICATION-1.5.0-preview.3.md](VERIFICATION-1.5.0-preview.3.md).

**Changes since preview.2** (a focused patch; Concept B's layout is unchanged):
- **Details is a record, not a reconstruction.** When an answer is sent, Round Table now saves a small note of what went with it: for each earlier message, how many characters were sent out of how many, and a fingerprint of that message's text; plus what the Chairman's limit left out. No message text is copied. Details shows that note. If an earlier message was later replaced by **Retry**, Details still shows what was sent then (*first 30,000 of 33,599 characters*) and says the message was *replaced since (Retry); the text sent then isn't kept*. It no longer shows the new text as if it had been sent. Answers made before preview.3, or changed since by an older version, say **Not recorded** instead of claiming exact figures.
- **A Chairman Retry keeps its original material.** Retrying an older summary used to measure the Chairman's ~200,000-character budget against everything up to now, so a later, larger round could push the original answers out (and then be dropped itself). The retry now first narrows the messages to those the original request could see, then applies the budget. Explicit earlier-stage references (a Chairman asked with a new round reads that round) are kept.
- The prompt heading for attached messages is now **Referenced messages**; it no longer says *included in full* above messages that may have been cut.
- The database gains one column (`context_report`). The change is additive: preview.1, preview.2 and 1.4.x can still open and use the same data folder. See [PREVIEW-SETUP-MAC.md](PREVIEW-SETUP-MAC.md#coming-from-an-earlier-preview-or-14x).
- Unchanged: billing safeguards, the context limits (30,000 / about 3,000 / about 200,000 characters), routing, prompts other than that heading, sign-ins, the placeholder logos. Patch: [patches/0004-preview3-send-record-and-chairman-retry.patch](patches/0004-preview3-send-record-and-chairman-retry.patch).

**What preview.2 changed** (from the independent audit):
- **An explicit new question keeps its round**, even when it reads like a command. Before, *Red-team my NEW PROJECT plan* asked of picked models with the Chairman left the tools on the older question and gave the Chairman older material. Now it is a round of its own. The ask form also says when a question won't be one (typed @mentions, or references to earlier answers). See [ROUTING-PATCH.md](ROUTING-PATCH.md), patch 0002.
- **Honest wording about what is sent:**
  - A follow-up no longer claims other models never see it: later questions and tools can include it among their recent messages.
  - Tools state their real limits: 30,000 characters per attached message, about 3,000 per recent message, and the Chairman's ~200,000-character budget, which leaves older messages out.
  - **Details** says for each earlier message whether it went complete or was cut, and what the Chairman's budget left out (since preview.3, from a record kept at send time).
- **Keyboard focus:** choosing a question from the question switcher moves focus to that question. Menus return focus to their button. When the control you used disappears (a menu, a closed follow-up box, Stop after the answers end), focus lands on the new result or the question, never on the page itself.
- **Next.js 16.3.6 → 16.3.8**, a separate, documented maintenance commit ([MAINTENANCE-NEXT-16.3.8.md](MAINTENANCE-NEXT-16.3.8.md)). `npm audit` now reports 0 vulnerabilities.
- The standalone routing patch's claims for the legacy 1.4.4 screens are narrowed: unticking an @mentioned model is only explained in Concept B.

**What preview.1 introduced:**

- **A new, compare-first layout (Concept B).** An ask form says exactly who will answer: *Everyone available* or *Choose models*, with one tile per model. Then each question has three tabs:
  - **Answers** shows the answers side by side.
  - **Follow-ups** holds your one-to-one follow-ups.
  - **Combine & challenge** holds the tools and their results.
- **Conversation history.** **History** lists every conversation and the questions in it. Any earlier question can be reopened with its answers, follow-ups and results. A switcher in the top bar moves between the questions of the open conversation. The page address remembers the open question and tab.
- **Paid-API warnings before every action that would use a paid key:** asking, a follow-up, every tool, Critique and Red Team in the More menu, the Chairman review, and Retry. Each is shown next to its button, with the number of requests.
- **Phones:**
  - each answer opens in a full-answer view with **Previous / Next** and a **model picker**;
  - a bottom tab bar, and **Stop** always on screen while answers arrive;
  - the Ask button stays within reach, also with the on-screen keyboard open.
- **What each tool uses**, written on the tool: the original answers, your follow-ups, or both (table below).
- **Routing patch** (separate commit, [ROUTING-PATCH.md](ROUTING-PATCH.md)):
  - Unticking a model that your question @mentions is now explained as a conflict, never silently re-ticked.
  - Two or more picked models now answer a new question as their own independent round, and the tools work on that question and those models.
- **Unchanged:** sign-ins, the database, billing safeguards, prompt texts, Stop, and the `127.0.0.1`-only server. Every tool still runs only when you start it. Logos are neutral placeholders until official files are approved ([LOGO-ASSETS.md](LOGO-ASSETS.md)).

---

## Earlier releases (the 1.4 interface)

**1.4.4 (maintenance: dependency security fix):**
- `source-map-js` goes from 1.2.1 to **1.2.2**, the fixed release for [GHSA-68fv-2mgg-jv7q](https://github.com/advisories/GHSA-68fv-2mgg-jv7q) (CVE-2026-93749). It is a denial of service through indexed source maps with huge section offsets. It reaches Round Table only as a build-tool dependency, through PostCSS (via Next.js and Tailwind).
- The fix is one entry in `package-lock.json`. Every dependent already accepts `^1.2.1`, so `package.json` and every other dependency stay the same, and no `overrides` entry is needed.
- No change to the screens, prompts, routing, sign-ins, database, billing safeguards or the `127.0.0.1`-only server. Details are in `VERIFICATION-1.4.4.md`.

**1.4.3 (whole-discussion row, keyboard fixes):**
- **Explanations stay out of the way.** When you Tab to a whole-discussion action, its explanation now appears just *above* the row and never covers the To row. It stays as long as that button keeps focus. The seven-second fade now applies only after a mouse or touch tap on an unavailable action. **Escape** hides the explanation without moving focus or running anything. Pressing Enter on an unavailable action also keeps its explanation while focused.
- **The help control can't scroll away.** On narrow windows only the five actions scroll sideways. The *Whole discussion* label and its **?** (*What do these do?*) stay put, even with *Final Verdict* focused at 390 px.
- Styling, request counts, routing, billing warnings, sign-ins, the database and the dialog fixes are unchanged.

**1.4.2 (visual polish):**
- **Message area:** choosing who answers, typing and sending read as one clear flow: the **To** row, the message, then a single line next to Send with the number of requests. That line only adds what the To row can't show, such as *Chairman last*, *critique*, *1 message attached*, *simulated*, or that plan requests count toward your plan limits. Chips show the difference between members picked on their own and members included by *Everyone*. The paid-API warning is unchanged and still sits next to Send. The message area takes about 26–33% of a desktop or laptop screen and 31% of a phone screen, down from 31–43%.
- **Whole-discussion tools:** Synthesize, Debate, Consensus, Red Team and Final Verdict are a quieter, borderless group above the message box, apart from it. Request counts and every explanation are still there. *What do these do?* stays on screen on narrow windows and opens above the row. Tapping an unavailable action shows why in a small bubble that doesn't push anything around.
- **Answers:** 16.5 px text on a 1.72 line, consistent spacing between paragraphs, lists and headings, and the same padding in every card. Answers sit side by side only when each gets at least 24rem, so lines stay comfortably long; an answer left alone on a row uses the full width. Status reads *Finished* or *Responding…* in normal case. Technical details stay behind **Details**.
- Nothing changed in routing, prompts, billing safeguards, sign-ins, the database or the 1.4.1 dialog fixes. Reopening Council settings no longer flashes cancelled edits for one frame.

**1.4.1 (keyboard fix):** the Sessions panel (narrow windows) and **Council settings** are now proper modal dialogs.
- Focus moves into the dialog when it opens, and Tab and Shift+Tab stay inside it.
- The page behind it is inert: it can't be clicked or focused, and screen readers skip it. Notifications stay readable and dismissible.
- **Escape** closes it (in Council settings, Escape is the same as *Cancel*).
- Focus returns to the control that opened it. If that control is gone — for example *Council settings* inside the Sessions panel — it returns to *Open sessions*.
- No changes to routing, prompts, billing safeguards or the database. One test-only tool was added (`playwright-core`, for the browser tests below; the app doesn't use it).
- **Still not verified on a real Mac:** the Claude sign-in hand-off from Claude Code to Round Table (see *Known limitations*).

**1.4.0 (usability pass + Claude sign-in fix):**
- **A "To" row under the message box** — *Everyone · OpenAI · Claude · Grok · Chairman*. Before you send, it shows exactly who will answer and how many requests that makes, worked out by the same planner the server uses. Typed @mentions still work. If they disagree with the buttons, nothing is sent until you choose one of the two; they are never combined. A member that can't answer right now says why and links to *Your subscriptions*.
- **Council actions explain themselves.** *What do these do?* (works with keyboard and touch) says what each action does, who answers and how many requests it makes, or why it isn't available yet. Each button shows its request count.
- **Easier to read.** Clearer separation of your messages, each member's answer, rounds of independent answers and the Chairman. Text has more contrast and more comfortable lines. Answers sit side by side when there's room and stack on narrow screens. Tokens, timing, model and the context sent are behind each answer's **Details**. The sessions sidebar can be hidden, and on a phone it opens as a panel.
- **Claude sign-in fixed.** *Sign in with your Claude account* now opens Anthropic's page (or gives you **Open sign-in page** / **Copy link** as soon as Claude Code provides the link). It shows progress and can be cancelled. It stops after 10 minutes and says **Connected** only after Claude Code's own status check confirms it. If no link arrives, the card walks you through a fresh sign-in in Terminal. Round Table never asks for, accepts or stores sign-in codes, passwords or tokens.
- No data migration, no new dependencies. Your conversations and settings are used as they are.

**1.3.1 (repair release):**
- **ChatGPT answers count as finished only when OpenAI confirms them.** That confirmation is the `response.completed` event, as OpenAI's plan-usage docs require. An incomplete or interrupted answer keeps its text but is labelled **Incomplete**.
- **ChatGPT sign-out now checks that OpenAI confirmed it.** Round Table retries briefly if OpenAI is unreachable and stops any ChatGPT answer in progress first. It always deletes the local sign-in, and warns you if OpenAI didn't confirm.
- **Stopping a Claude answer that hasn't started yet** no longer crashes or leaves a temporary file behind.
- **The setup guide now asks you to switch off paid extras first,** before you send any question.

---

## Your subscriptions

What is officially supported was checked against each provider's own documentation on 1 October 2026.

| Member | How it connects | Support status | Status in the app |
|---|---|---|---|
| **ChatGPT** (Plus or Pro) | OpenAI's **"Sign in with ChatGPT"** plan usage for open-source and locally hosted apps. You sign in on OpenAI's own page; Round Table receives a token that can only be used for your plan. | **Documented** by OpenAI. Plan usage counts toward your ChatGPT plan's limits. | Connected · Sign-in required · Limit reached · Unavailable |
| **Claude** (Pro or Max) | Your own, unmodified **Claude Code**, signed in to your Claude account. Round Table runs `claude -p` for each answer, the way Anthropic documents. | **Documented for personal use.** Anthropic's 15 June 2026 update says `claude -p` / Agent SDK use keeps drawing from your plan's usage limits (the earlier monthly-credit change is paused). Anthropic does not allow apps to collect Claude logins, so Round Table never sees, reads or stores your Claude credentials. | Connected · Sign-in required · Limit reached · Unavailable |
| **Grok** (SuperGrok) | **Experimental, off by default.** Your own **Grok Build** tool (`grok agent stdio`), signed in with `grok login`. | **Not verified.** xAI documents Grok Build and SuperGrok's shared weekly usage pool, but does not document that another app using Grok Build is billed to SuperGrok, and its "sign in with your subscription" for other apps is limited to named partners. | Unavailable until you switch it on; then Connected · Sign-in required · Limit reached · Unavailable |

**What "account-specific" means here:** whether your particular account can use these routes (for example, ChatGPT plan usage requires Plus or Pro, and some organisations' policies block it) is only known once you sign in. Round Table shows what the provider answers rather than guessing.

### No surprise charges

- **Plan first, always.** Every member uses its subscription by default. A member uses a paid developer API key only if you switch that member to **"Paid API key"** in Council settings, and then every one of its answers is labelled **Paid API**, and an amber warning next to Send says so before you send.
- **No automatic fallback.** If a plan is signed out, at its limit, or unavailable, that member simply isn't asked and you're told why. Nothing is retried through a paid key.
- **API keys can't sneak in.** Keys in `.env.local`, your shell (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `XAI_API_KEY`, …) or saved in Round Table are ignored by plan members and shown as warnings. Claude Code and Grok Build are started with every Anthropic / Claude Code / xAI variable removed. If Claude Code is set up to use an API key anyway, or ever reports that it started with one, Round Table stops it immediately and marks Claude **Unavailable** until you fix it. If Grok Build's own settings file names an API key, Round Table won't start it.
- **Paid "extra usage" (Claude).** If Claude Code reports that your Claude account has paid extra usage switched on, the Claude card shows a warning, and when your plan is nearly used up Round Table pauses Claude (**Limit reached**) until it resets. If Claude Code ever reports that an answer is being drawn from extra usage, Round Table stops it at once — but Claude Code only reports this after the request has started, so that one answer may already be charged. The only sure protection is turning extra usage off in your Claude settings (below).
- **Only confirmed ChatGPT answers count.** Following OpenAI's plan-usage docs, an answer is successful only when OpenAI sends `response.completed`. If OpenAI reports the answer as incomplete, or the connection ends before that confirmation, the text that arrived is kept and labelled **Incomplete**. It is not used as a finished answer in debates or syntheses. (Plan mode has no output-length setting to raise; ask for a shorter answer or Retry.)
- **ChatGPT limits.** OpenAI reports a used-up plan limit as an error. Round Table shows **Limit reached** and remembers it (even across restarts) so it doesn't keep sending; whether ChatGPT may continue on paid credits is controlled by your ChatGPT setting (below), which is off unless you turned it on.
- **What Round Table cannot control:** the billing settings in your provider accounts. It can't see or change them, so please check these once:
  - **ChatGPT** → Settings → **Usage**: keep the option that lets apps keep going on credits after a limit **off** (it is off by default). You can also set a weekly limit for apps there.
  - **Claude** (claude.ai) → Settings → **Usage**: turn **off** extra usage (usage credits) and **auto-reload** if you don't want to pay beyond your Max plan.
  - **Grok** (grok.com) → Settings → **Usage**: don't buy Extra Usage Credits, and turn **off Auto Top Up**. xAI API credits (console.x.ai) are separate; Round Table never uses them for the Grok plan member.

### Where sign-ins live

- **ChatGPT:** tokens are stored in `data/credentials/chatgpt.json` (owner-only, `0600`, folder `0700`). They are never sent to the browser, written to logs, included in conversations, or included in a project zip. **Sign out** in Round Table first stops any ChatGPT answer in progress and refuses new ones. It then asks OpenAI to revoke the sign-in. Only an HTTP 200 counts as confirmed; network errors and 5xx responses are retried up to 3 times with increasing waits. Finally it deletes the file, whatever OpenAI answered. If OpenAI did not confirm, Round Table says so (and keeps a note on the ChatGPT card): disconnect Round Table in ChatGPT → Settings → Security and login to be sure.
- **Claude:** Claude Code keeps its own login (in the macOS Keychain). **Sign out** in Round Table runs `claude auth logout` — this signs Claude Code out on the whole Mac.
- **Claude sign-in from Round Table** runs Claude Code's own `claude auth login` (Claude subscription sign-in, unmodified). Round Table gives Claude Code a private, one-time "browser opener" for that attempt, so the sign-in link reaches Round Table instead of being lost. The link is checked before it is shown: it must go to Anthropic (`claude.ai` / `claude.com` / `anthropic.com`), over `https`, and return to Claude Code on this Mac (`localhost`). Links that would end on a page showing a code are not offered. The link is kept in memory for that attempt only — never saved, logged or included in error messages. Only one sign-in runs at a time. **Cancel sign-in** stops it, and after 10 minutes it is stopped automatically. Round Table never types into Claude Code, so it can never pass a code along. **Connected** is shown only after `claude auth status` confirms the sign-in. If the in-app route doesn't work, the card's **Sign in with Terminal instead** steps run a fresh `claude auth login` in its own Terminal window, finished entirely there (including a code, if Anthropic's page shows one).
- **Grok:** Grok Build keeps its own login. **Sign out** runs `grok logout`.
- Round Table never reads another app's stored login (not Codex, not Claude Code's, not Grok Build's).

---

## Quick start

**Total beginner? Follow [SETUP-MAC.md](SETUP-MAC.md) instead** — it explains every click.

**Prerequisites:** macOS and **Node.js 22.13 or newer** (`node -v` to check). Persistence uses Node's built-in `node:sqlite`, so there are no native modules to compile. Node 22 prints a one-line `ExperimentalWarning: SQLite…` at startup — it is harmless.

```bash
cd round-table
npm install
npm run build && npm start      # http://127.0.0.1:3000
```

Then open **Council settings → Your subscriptions** and connect ChatGPT and Claude.

Want to look around first without using any account?

```bash
npm run demo                    # simulated, http://127.0.0.1:3100, its own data folder (.demo-data) with sample conversations
npm run demo:not-connected      # the same, with Grok shown as "Not connected"
npm run demo:reset              # delete the demo data and start again
npm run dev:mock                # simulated, for development (your normal data folder)
```

In simulated mode every answer is sample text made on your computer (it lists exactly which earlier messages it was given). Nothing is sent to any model, and nothing is billed, not even for a model set to *Paid API*.

`npm run build` uses Turbopack (the Next.js 16 default). If it ever fails on your machine for reasons unrelated to the code, `npm run build:webpack` builds the same app with webpack. `npm run dev` also works for day-to-day use (slower first load).

The server binds to `127.0.0.1` only, so it is not reachable from your network.

---

## Optional: paid developer API keys

You don't need these. They are only for a member you deliberately switch to **"Paid API key"**, and every answer from such a member is billed to that key, separately from your subscription.

| Provider  | Env var             | Where to get it |
|-----------|---------------------|-----------------|
| OpenAI    | `OPENAI_API_KEY`    | https://platform.openai.com/api-keys |
| Anthropic | `ANTHROPIC_API_KEY` | https://platform.claude.com/settings/keys |
| xAI       | `XAI_API_KEY`       | https://console.x.ai |

Provide them in `.env.local` or paste them into the member's settings after choosing "Paid API key" (stored server-side in `data/secrets.json`, `0600`; the browser only ever sees "configured · …last4"). Env values win over saved values. Error messages are scrubbed of anything key- or token-shaped before they are logged or saved.

---

## Using Round Table

### Asking

Type your question, then choose **Who should answer?**

- **Everyone available**, the default: every model that is switched on and connected.
- **Choose models**: starts with nobody ticked; tick the models you want. Each tile shows the model's name, how it is paid for (*Your ChatGPT plan. Not the paid OpenAI API.*, *Your Claude plan*, or **Paid API** with whose key), and, for a model that can't answer right now, **Not connected** with the reason and a link to Settings. Such a tile can't be ticked and is never counted. Round Table doesn't repeat the same "not asked" note after every question.
- **Add a Chairman summary** (optional, needs two or more models): after they answer, the Chairman reads *this question's* answers and writes one summary. One extra answer, not another send.

Before you ask, the bar at the bottom says exactly who will answer and how many requests that is (*3 requests: Claude and Grok, then the Chairman (ChatGPT).*), with the paid-API warning when it applies. The Ask button names who it asks (*Ask everyone (3)*, *Ask 2 models + Chairman*). All of this comes from the same planner the server uses. **Ctrl+Enter** (⌘+Enter on a Mac) asks.

A new question joins the open conversation: each model also sees the 10 most recent messages there, follow-ups included, each cut to about 3,000 characters. **Start a new conversation instead** starts fresh.

A question asked from this form, whether to Everyone or to models you ticked, is always a **new round** when two or more models answer, even if it reads like a command (*Red-team my plan*): each model answers on its own, and the tools and the Chairman summary work on it. Typed @mentions keep their usual meaning. If a question won't be a new round (it is addressed by typed @mentions, or it refers to earlier answers), the form says so before you ask.

Typed @mentions still work exactly as before:

| You type | Who answers |
|---|---|
| `What architecture should I use?` with *Everyone available* | Every connected, switched-on model, concurrently and **independently** |
| `@Claude explain your database recommendation` | Only Claude |
| `@Claude @Grok do either of you disagree with OpenAI here?` | Only Claude and Grok, with ChatGPT's latest answer attached |
| `@Table what does everyone think?` | Every enabled model |
| `@Chairman give me the strongest conclusion` | Only the current Chairman, with the whole discussion |
| `@OpenAI ask Claude why he believes that` | One handoff: ChatGPT writes a question, Claude answers it, then control returns to you |

Aliases work too: `@GPT`, `@ChatGPT`, `@Anthropic`, `@xAI`, `@all`, `@everyone`, `@chair`, and any display name you set. If your @mentions name different models than the ticked tiles, including when you untick a model you @mentioned, a box explains the difference. Nothing is sent until you choose **Use my @mention** or **Remove the @mention**; the two are never combined.

### Reading the answers

- **Desktop:** the list on the left shows every answer with its status (*Writing…*, *Finished*, *Didn't answer*, *Stopped*) and first lines. Two answers are shown side by side (one on narrower windows); pick any answer in the list to show it. Each answer scrolls on its own, from the keyboard too. Text is a serif reading face at 18 px, at most about 68 characters per line.
- **Phone:** one card per answer. **Read full answer** opens it with **Previous / Next**, a **model picker** (*Show the answer from*), and *2 of 3*. **Back** returns to the card you came from. Answers, Follow-ups and Combine are in a tab bar at the bottom.

Under each finished answer:
- **Follow up with Claude**: ask that model more, with its answer attached. It shows the request count and, for a paid model, the paid-API warning. Escape closes it.
- **Copy**.
- **More**: *Critique* by another model (or all of them), *Red Team this answer*, *Send to the Chairman for review*. Each item says who it asks, how many requests, what it uses and, before you choose it, any paid-API use.
- **Retry** on an answer that failed or was stopped (1 request, the same request as the first time, with the paid-API warning if it applies).
- **Details**: model, how it was paid for, when, how long, and which earlier messages were sent with it and how much of each, as recorded when it was sent (or *Not recorded* for answers made before preview.3).

### Follow-ups

The **Follow-ups** tab collects your follow-ups on this question and the replies, newest last. A follow-up asks only the model it is addressed to (normally the one whose answer you follow up; an @mention in it can name another, and the box shows who). It stays in the conversation: later questions and tools can include it among the 10 most recent messages they receive, and the Chairman's tools read everything after the question.

### Combine & challenge

Nothing runs until you choose a tool. Each card says what it does, whom it asks, how many requests that makes, whether any request uses a paid key, and **what it uses**. The limits are the same as in 1.4; Concept B now states them:

| Tool | Original answers | Your follow-ups |
|---|---|---|
| **Synthesize**, **Consensus**, **Final Verdict** (the Chairman) | Yes, each up to 30,000 characters | Yes, with their replies, critiques, Debate rounds and earlier results |
| **Debate** (the models in the round) | Yes: each model gets the question, its own latest answer and the others' latest answers (after a Debate, its Debate reply), each up to 30,000 characters | No |
| **Red Team** (the models in the round) | Only among the 10 most recent messages, each cut to about 3,000 characters | The same. The question and the Chairman's latest result are attached, up to 30,000 characters each |
| **Critique** / **Red Team this answer** (More menu) | That answer, up to 30,000 characters; others only among the 10 most recent messages | Only among the 10 most recent messages |
| **Send to the Chairman** (More menu) | That answer and the other answers to the same message, each up to 30,000 characters | Yes, those written after that message |

**The Chairman's limit.** Synthesize, Consensus, Final Verdict and the Chairman review read from the question onward, newest first, up to about 200,000 characters in all. If there is more, the oldest messages after the question are left out; the question itself is always kept. The number of answers is not otherwise limited.

**Details** under each answer lists the earlier messages that were sent with it, and for each one whether it went **complete** or **cut** (*first 30,000 of 31,204 characters*), plus any messages the Chairman's limit left out. These figures are recorded when the answer is sent, so later changes can't rewrite them. A message replaced since by **Retry** keeps its recorded figures and is marked *replaced since (Retry); the text sent then isn't kept*, with no excerpt of the new text. A message deleted since is marked *no longer in this conversation*. Answers made before preview.3 (or retried since by an older version) have no reliable record: Details says **Not recorded** and lists only which messages were included.

**Retry** of a Chairman tool sends the same material as the first time: only messages from before the original request (plus any it explicitly referred to) are considered, and the ~200,000-character limit is applied to those.

The tools work on the **newest round**: the latest question that two or more models answered independently (Everyone, or two or more picked models). On an older question, the tab says which question they work on and links to it; its own earlier results stay listed. **Final Verdict** becomes available after a Debate. Results appear under the tools.

### Cross-model references (no copy-paste)

Round Table resolves references into concrete messages that are attached to the request (each up to 30,000 characters):

A member's name only counts as a reference in a referring phrase — possessive (`Claude's`), after a verb like *agree with / critique / respond to*, or before *said / argued / suggested*. So "Is GPT better than Anthropic for coding?" is still a fresh, independent question.

- `@OpenAI critique Claude's last answer` → Claude's latest answer
- `Claude's initial answer` → Claude's answer from the convened round
- `@Claude critique @OpenAI's answer` → possessive `@Name's` is a reference, not an address
- `compare Claude's answer with OpenAI's` → both
- `do you agree with either of them?`, `break the tie`, `both of their arguments` → the latest message from each other speaker
- `the previous answer`, `what was just said` → the latest answer
- `@Chairman's synthesis`, `the verdict` → the Chairman's latest ruling
- `expand on your previous answer` → the addressed member's own last answer
- **Follow up** on any answer → that answer, explicitly

### Stop, failures and deleting

If a model fails, its answer says *Didn't answer* with the reason and a **Retry**; the other answers stay. Debate and Synthesize go ahead with the answers there are, and tell the Chairman who is missing.

**Stop** is in a bar that appears while answers arrive (at the top of the question on desktop, under the question bar on phones) and says who is still writing. It stops everything in flight in the open conversation; what arrived is kept, and each stopped answer can be retried. Closing or refreshing the page does *not* stop generation — answers are persisted and appear when you come back.

**Deleting a conversation** (History → the bin icon, then *Delete*) is disabled while it is still answering. If a delete arrives anyway (another tab, or a direct API call), the server stops that table's running requests, waits for them to wind down, then deletes it; any provider reply that arrives after that is discarded.

**Refusals.** If an OpenAI or Grok model declines a request, its refusal text is shown as that member's answer (not as an error), so you can see exactly what it said and follow up.

---

## Settings

Open **Settings** (the gear in the top bar; it opens *Council settings*). A model that isn't connected also links there from its tile.

- **Your subscriptions** (top of the drawer): one card per connection with its status — **Connected**, **Sign-in required**, **Limit reached** or **Unavailable** — what it means, and the buttons to sign in, sign out or check again. Sign-ins and the Grok switch take effect immediately.
- **Pays with** (per member): *Your ChatGPT / Claude plan — counts toward its usage limits* (default) or *Paid API key — billed separately, costs money*. **Retry** never switches an answer from a plan to a paid key: if you changed a member to *Paid API key* after an answer failed, ask again instead.
- **Model** per member. Plan members: ChatGPT shows the models your plan offers (or *Automatic*); Claude offers Opus, Sonnet, Haiku or Fable (Claude Code picks the newest of that family your plan allows); Grok Build uses its own default. Paid API members: the catalog below, or *Custom model id…*.
- **Enable / disable** each seat. A switched-on seat whose plan isn't connected is treated as switched off until it is, and the composer says so (e.g. "Claude was not asked — Sign-in required").
- **Display name / alias** — e.g. rename the OpenAI seat to "Astra"; `@Astra` then works.
- **Chairman** — any enabled seat. If the Chairman's plan isn't connected, Synthesize / Consensus / Final Verdict explain why instead of calling someone else. Settings with a disabled Chairman, or with every member disabled, can't be saved (the settings API rejects them too).
- **Advanced** (collapsed): reasoning effort and accent colour; for paid API members also max output tokens and temperature (plans set these themselves).

Each answer's header shows how it was paid for: *Your ChatGPT plan*, *Your Claude plan*, *Your Grok plan*, or an amber **Paid API, billed separately**. In simulated mode it adds *simulated*.

Paid API default models (September 2026 lineups; edit `src/lib/providers/catalog.ts` to change defaults or prices):

| Seat | Default | Also listed |
|---|---|---|
| OpenAI | `gpt-6-sol` | `gpt-6-astra`, `gpt-6-luna`, `gpt-5.6-sol`, `gpt-5.5` |
| Claude | `claude-opus-5-5` | `claude-fable-5-1`, `claude-sonnet-5-5`, `claude-haiku-4-5-20251001` |
| Grok | `grok-4.7` | `grok-4.3`, `grok-build-0.1` |

Default Chairman: OpenAI.

**Retired models.** `catalog.ts` also lists paid-API model ids that providers have *retired* with their replacements. If saved settings point at one, Round Table switches that seat to the replacement once on load and shows a notice; the settings API refuses to save a retired id.

---

## Database

SQLite via Node's built-in `node:sqlite`, stored at `data/round-table.db` (override with `ROUND_TABLE_DATA_DIR` or `ROUND_TABLE_DB_PATH`). Versioned migrations live in `src/lib/db/migrations.ts` and run automatically on first request; to run them explicitly:

```bash
npm run db:migrate
```

**Back up** by quitting the app (Ctrl+C in its Terminal window) and copying the whole `data/` folder. It holds your conversations (`round-table.db` plus its `-wal`/`-shm` companions), settings, your ChatGPT sign-in, and any API keys you saved in the app — so keep the copy private. Delete `data/` to start fresh. Upgrading from 1.2: see [SETUP-MAC.md](SETUP-MAC.md#upgrading-from-round-table-12). Migration 2 (automatic) adds a `billing` column to messages; 1.2 rows keep `billing = NULL`.

Every message stores: author type, seat/provider/model, how it was billed (`plan`, `api` or `mock`), display name, content, timestamps, `parentMessageId`, `referencedMessageIds`, `contextMessageIds`, the triggering request, round id/label, mode, status, error, token usage, estimated cost, latency, and the full job spec (used for exact retries).

---

## Architecture

```
src/
  app/
    api/turn/route.ts           ← single streaming entry point for all model calls (NDJSON)
    api/stop, conversations, settings, settings/keys
    api/connections, connections/[id]/[action]   ← subscription status, sign-in/out, check again
    page.tsx, layout.tsx, globals.css
  lib/
    types.ts                    ← domain model: seats, messages, jobs, plans, events
    council/defaults.ts         ← default seats, Chairman helpers, settings normalisation
    council/availability.ts     ← which seats can be called right now (shared by server and browser)
    connections/                ← subscription connections (server only)
      chatgpt.ts                ← Sign in with ChatGPT: PKCE loopback sign-in, token refresh, plan requests
      claude-code.ts            ← runs the user's Claude Code (`claude -p`), spend guards
      grok-build.ts             ← experimental Grok Build client (Agent Client Protocol)
      state.ts, storage.ts, cli.ts, index.ts
    orchestration/
      mentions.ts               ← @mention parsing + routing (who gets called)
      references.ts             ← cross-model reference resolution
      plan.ts                   ← message/action → explicit TurnPlan (pure, testable)
      context.ts                ← what each model sees (layered, bounded, reported)
      execute.ts                ← concurrent execution, streaming, failure isolation, retry
      runs.ts, titles.ts
    prompts/templates.ts        ← every orchestration prompt, in one editable file
    providers/
      types.ts                  ← AIProvider abstraction
      responses.ts              ← OpenAI + xAI (Responses API, streaming)
      anthropic.ts              ← Claude (Messages API, streaming)
      mock.ts, registry.ts, catalog.ts, keys.ts, sse.ts
    db/                         ← connection, migrations, repository
    usage.ts, validation.ts, server/http.ts, client/
  components/b/                 ← Concept B: AppB, AskForm, Workspace, Answers, Answer, Panels, HistoryDialog
  components/                   ← SettingsDrawer, ConnectionsPanel, Menu, Markdown, Toasts (shared)
  lib/client/                   ← questions, picker, billing, scope, notices, labels (pure; display only)
  hooks/useRoundTable.ts        ← all client state
  hooks/useModalDialog.ts       ← History and Council settings as modal dialogs (focus, Tab, Escape)
tests/                          ← routing, references, context, execution, providers, connections
  e2e/                          ← Concept B in a real browser (npm run test:e2e)
  fixtures/                     ← SIMULATED OpenAI server, `claude` and `grok` programs used by tests
```

**Request flow.** The browser POSTs a message, action or retry to `/api/turn`. The server validates it (zod), loads history and settings, marks seats whose plan isn't connected as unavailable (`withAvailability`), and runs the **planner** — a pure function that decides exactly which seats are called, in which mode, with which referenced messages. Invalid routing returns 400 before anything is persisted or any provider is contacted. The **executor** then creates placeholder messages, builds each seat's context, and calls providers concurrently, streaming `message` / `status` / `delta` events back as NDJSON. Each job is persisted with its full spec so Retry replays it exactly.

**Independence.** A convened question is planned as `independent` jobs. Context for a job only includes history *before* the triggering message, so siblings' answers — which come after — can never leak in, even on retry. Cross-model reasoning happens only in explicit follow-ups, debates, critiques and syntheses.

**Context layers.** (1) the request, (2) referenced messages (each cut at 30,000 characters), (3) the reply chain, (4) a bounded recent window (10 messages, truncated per message), (5) council context: the original question for follow-ups, structured material for debates, the complete discussion for the Chairman (within a character budget). Summaries, retrieval, token budgets and memory can replace the selection functions in `context.ts` without touching callers.

**Autonomy limits.** Plans are finite by construction: at most members → Chairman, or one A→B handoff. Nothing schedules further calls; every additional round is a user click.

**Billing.** `registry.ts` picks a seat's provider only from its saved *Pays with* choice: plan seats get the plan provider (`ChatGPTPlanProvider`, `ClaudeCodePlanProvider`, `GrokBuildPlanProvider`), paid seats the API provider. There is no code path from a plan provider to an API provider.

**Adding a provider** (Gemini, DeepSeek, OpenRouter, a local model): add an id to `ProviderId`, a catalog entry (models, capabilities, prices), an `AIProvider` implementation (often a subclass of `ResponsesApiProvider` with a different base URL, or a small Chat Completions class), register it in `registry.ts`, and add a seat to `DEFAULT_PARTICIPANTS`. Nothing in orchestration or UI changes. Seats are a list with an optional `role`, so future council roles (Researcher, Skeptic…) or two seats on the same provider fit the existing model.

---

## Tests

```bash
npm test           # vitest
npm run typecheck
npm run build && npm run test:e2e   # Concept B in a real browser: navigation, selection, routing, billing, Stop, keyboard, layout
```

The suite focuses on the dangerous bugs — the wrong provider receiving a message, the right provider receiving the wrong context, or money being spent that you didn't choose to spend:

- `mentions.test.ts`, `regressions.test.ts`, `plan.test.ts`, `context.test.ts` — routing, references, independence, handoffs, debates, synthesis, red team, critique.
- `execute.test.ts` — concurrency, no background calls, failure isolation, secret scrubbing, retry of one seat, plan vs paid billing records.
- `providers.test.ts`, `models-and-refusals.test.ts` — exact request/response shapes for the paid APIs, catalog, retired ids, refusals.
- `api-and-deletion.test.ts` — settings and key endpoints called directly, deleting a conversation mid-request.
- **`subscription-routing.test.ts`** — plan billing by default, 1.2 upgrade, a partly connected table (only connected seats are called; @mentions and the Chairman explain who wasn't), a configured API key never makes a plan seat callable, and a failing plan seat never reaches a paid API provider (spied: zero API calls, zero network requests).
- **`connection-chatgpt.test.ts`** — *simulated*: the full Sign in with ChatGPT flow against a local fake OpenAI server (dynamic registration, PKCE, state, nonce, ID-token signature/issuer/audience/nonce checks, scope check), owner-only token storage, no tokens in status output, plan request shape (`store:false`, `stream:true`, `instructions`, no unsupported fields), serialized refresh, usage limit (persists across a simulated restart; nothing sent while it stands), mid-stream limit, expired and disconnected sessions, ineligible plan, revoke on sign-out, declined consent, missing plan permission, forged callback.
- **`connection-cli.test.ts`** — *simulated*: fake `claude` and `grok` programs. Claude Code gets no API keys or Claude Code variables, no tools, no user settings, no saved session, a sandbox folder outside any project (no `CLAUDE.md` above it) and a private system-prompt file; signed-out / API-key / Bedrock / unknown logins are refused without running anything; a run that starts with an API key or reports paid overage is killed at once; extra usage switched on is flagged, and Claude is paused when the plan is nearly used up; limits, expired sign-in, crashes and cancellation. Grok Build is never started while switched off (even with a cached "Connected"), only ever authenticates with the saved Grok login, declines tool permissions and file access, refuses a config that names an API key in any TOML form, sends nothing if Stop is pressed during start-up, and cancels cleanly.
- 1.3.1 regression tests:
  - **ChatGPT answers:** `response.incomplete`, a stream cut off before `response.completed`, and a refusal without `response.completed` are all reported as incomplete, with the partial text kept, saved with error status, and no advice about output limits. A refusal *with* `response.completed` is a finished answer.
  - **ChatGPT sign-out:**
    - revocation HTTP 500 every time → exactly 4 attempts, local tokens cleared, clear warning;
    - 503 twice and then 200 → confirmed;
    - dropped connection → retried;
    - HTTP 400 → not retried;
    - an answer streaming during sign-out is stopped, and new requests are refused while sign-out runs.
  - **Claude Code cancellation:** an already-cancelled request starts no process and writes no prompt file. Stop pressed during the status check or right after start leaves no process and no file, and every success and failure path removes the prompt file.
  - **Grok:** stays off by default, including after upgrading from 1.2.

  These tests fail on the 1.3 code and pass on 1.3.1.
- The ChatGPT tests also cover signing out while a token refresh is in flight (tokens are not restored, the new refresh token is revoked) and HTML-escaping of the callback page; `subscription-routing.test.ts` checks that Retry refuses to turn a plan answer into a paid one; `connections-api.test.ts` checks cross-site requests (`Origin`, `Sec-Fetch-Site`, and content types that only mention JSON) are refused.
- `tests/setup-env.ts` points every test at missing `claude` / `grok` paths and a closed local port unless the test brings its own simulated stand-in, so the suite can never touch a real account installed on the machine.
- **`connections-api.test.ts`** — connection endpoints (mock mode, unknown ids, cross-site requests rejected), billing/experimental validation, and a fresh install with nothing connected (honest statuses, turn refused before anything is sent).
- 1.4.0 tests:
  - **`recipients-and-actions.test.ts`** — the To row against typed @mentions (picks become @mentions, plain *Everyone* adds nothing, replies, conflicts block sending and are never merged, resolving either way, possessive references untouched). Request counts and Send labels come from the planner. Unavailable members, a missing Chairman, and council and per-answer actions that are unavailable (with their reasons) are covered too.
  - **`claude-signin.test.ts`** — *simulated* `claude auth login`. A link that arrives late still reaches the UI. **Connected** comes only from the status check, never from the process alone. Nothing is ever typed into Claude Code, and the link is never logged or saved. Only one sign-in runs at a time. Cancel stops the process and removes the private socket. A timeout is followed by a clean retry with a new attempt and a new link. Look-alike hosts and code-page links are rejected. A sign-in that ends unsigned is a failure. Failure text is scrubbed of links and tokens, a stuck process is force-stopped, and the API route is covered.

- 1.4.1 test: **`modal-focus.test.ts`** — the focus rules behind the dialogs: Tab on the last control wraps to the first and Shift+Tab on the first to the last, and focus never escapes. When a dialog closes, focus returns to its opener only if that control is still there, visible, enabled and not inert; otherwise it goes to the first usable fallback, or stays put while another dialog has just opened. (The 1.4.1–1.4.3 browser tests drove the 1.4 screens; they were replaced by the Concept B browser tests below.)

- 1.5.0 preview tests:
  - **`routing-patch.test.ts`** — the two routing fixes, through the real planner, the real executor and the request schema (see [ROUTING-PATCH.md](ROUTING-PATCH.md)).
  - **`context-honesty.test.ts`** (preview.2) — a 31,000-character answer is cut to 30,000 for the Chairman and Details says so; over the Chairman's 200,000-character budget the oldest answer is left out (the question is kept) and Details lists it; 45 follow-ups put 48 answers in the Chairman's context (no 40-answer limit, and no text claims one); a Claude-only follow-up is part of a later ChatGPT question's context, as the corrected wording says; Details never guesses (no record → *not recorded*; a deleted message → *gone*).
  - **`red-team-audit.test.ts`** (1.5.0-rc.2) — the audit with an 11,400- and a 22,864-character answer gets every complete answer, the complete question and your later messages, never the reply to a follow-up; "challenge the idea" still gets about 3,000 characters of each; a failed answer is named; nothing from another question or a later unrelated question is included; over 200,000 characters a complete audit is refused before sending, "separate" sends one complete answer per request, a partial audit is cut to fit and labelled partial; repeats and included earlier critiques are disclosed; the API accepts only the audit options. rc.3: a Retry of a complete or one-answer audit that no longer fits (or has lost an answer) sends no request and leaves the result and its record unchanged; it is sent partial only when chosen, labelled as your choice; a later Retry of it is checked again (complete if it fits again, otherwise blocked again); *each answer separately* audits the same question even after a newer one, and is offered only with two or more answers; a request planned complete is checked again immediately before it is sent.
  - **`rendering.test.ts`** (1.5.0-rc.2) — equations in every delimiter style, money never treated as math, single tildes as typed, double tildes struck, code, links, raw HTML, KaTeX's safe mode, every partial version of a streamed answer, and the delimiter rules. rc.3: code reads exactly as plain Markdown reads it in quoted and nested fences, fences inside longer fences, indented code in quotes and lists, code spans over two lines (also in quotes and lists), code spans in tables, and code after an unclosed `$$`; the cases found by the independent reviews (an unmatched `$$` before a code span, a `$$` inside a two-line code span, an indented line after a displayed equation, more than 20 unclosed `$$` blocks, a shorter closing `$$`, an equation line starting with an operator, consecutive equations, `$$` closed at the end of a line, blank lines inside an equation, nothing left over in an image's description, displays indented or quoted with an indented line after a blank one, list items started inside an equation in a quote or list item, rarer layouts the final check catches, an inline equation next to a link, raw HTML or a web address, footnotes, Windows and old-Mac line endings, a byte-order mark, link definitions, a tab after a quote marker, answers holding private-use characters, a code block and a code span with the same text, and unusual layouts that must stay quick); which delimiters are equations, now that the parser reads them; equations never holding a backtick or a fence, and a blank line only where no code follows it; and seeded random documents compared with plain Markdown: 400 without `$$`, 400 with `$$` anywhere, every growing part of 20 more, 600 with a displayed equation in quotes and list items laid out every which way, and every growing part of 30 of those.
  - **`audit-retry-api.test.ts`** (1.5.0-rc.3) — the same Retry through `POST /api/turn` in simulated mode: refused with its reason (409) before any stream, with nothing changed; `partial` accepted only for an audit; sent once, cut and recorded as your choice when chosen.
  - **`rc-candidate.test.ts`** (1.5.0-rc.1) — `npm run rc`'s environment: normal mode, its own `test-data` folder and port 3200, no simulated-mode, data-folder or endpoint settings and no API keys from the environment (only the locations of your own `claude` / `grok` programs are kept); ports 3000 and 3100 are refused; the demo stays simulated in `.demo-data` on 3100. No provider's request carries tools or web search, Claude Code keeps its no-tools switches, and the ask form says so. Gemini and DeepSeek appear in no seat, provider, screen or logo, and `@Gemini` / `@DeepSeek` are refused.
  - **`send-record.test.ts`** (preview.3) — summarize a 33,599-character Claude answer, then retry Claude with a 21-character replacement: the summary's record still says 30,000 of 33,599 characters, and that message is reported as replaced, not as the new text. A record that no longer matches its own answer (e.g. retried by an older version) is not used; a failed retry keeps the record of what it sent; a database as preview.2 left it gets migration 3 only and its answers read *not recorded*; a malformed record is ignored. Summarize three 50,000-character answers, add a round of three 90,000-character answers, retry the old summary: it gets its three original answers again and nothing from the later round. A Chairman asked with a new round still gets that round on Retry. The attached-messages heading is *Referenced messages*, never *included in full*.
  - **`concept-b-lib.test.ts`** — how a conversation is arranged into questions (follow-ups and results under the right question, also after a newer question), the picker, billing wording and paid-API warnings, which notes are shown, and the "what each tool uses" explanations, checked against what `buildContext()` really sends.
  - **Browser tests** (`npm run test:e2e`, after `npm run build`; Chrome, or the browser in `ROUND_TABLE_E2E_BROWSER`). Each starts its own simulated server on a free port with a throwaway data folder; two Settings checks use a fresh, non-simulated install where nothing can be reached and nothing is sent.
    - `b-navigation` — asking; the three tabs by keyboard; the address keeps question and tab across a reload; History reopens earlier conversations and questions with their answers; the question switcher; new question vs new conversation; the phone's full-answer view with Previous / Next, the model picker and Back.
    - `b-selection-routing` — Everyone vs Choose models with the exact recipients and request count; nobody ticked blocks asking; the Chairman switch; routing fix 1 (untick a model you @mentioned, both resolutions); routing fix 2 (picked models answer independently, Debate and Red Team use them, the older question points to the newer round); a Chairman summary reads only its question's answers; *Red-team my NEW PROJECT plan* to picked models with the Chairman stays a round on that question (preview.2), and typed @mentions are said not to be one; a "Not connected" model is muted, not counted and not warned about again.
    - `b-billing-stop` — the paid-API warning before asking, a follow-up, Debate and Red Team (not the ChatGPT-only tools), the More menu and Retry; Stop on desktop and phone, by keyboard, with focus landing on the question afterwards; answers still arriving in another conversation.
    - `b-keyboard` — the ask form by keyboard only (radio group, tiles, Chairman switch, Ctrl+Enter), panes that scroll from the keyboard, the More menu and follow-up box with Escape, choosing a question in the question switcher (focus on its heading) and an action in the More menu (focus on the new result), History (Enter on a question, Escape) and Settings as modal dialogs, the skip link.
    - `b-layout` — at 1440, 1280, 1024, 768, 390 and 360 px: no sideways scrolling and nothing cut off in the bars, readable panes that scroll on their own, and on phones the tab bar, Previous / Next, the follow-up box and the Ask button staying on screen (also with the window shortened as for an on-screen keyboard). With `ROUND_TABLE_AXE` pointing to axe-core's `axe.min.js`, an accessibility scan of the answers, tools and ask form must find no serious or critical issues.
    - `b-settings` — Settings closes with Escape, *Close* or *Cancel* and returns focus; Escape discards unsaved edits; a fresh install with nothing connected; a paid-API seat (dummy key, never used) warned about before asking.
    - `b-audit-render` (1.5.0-rc.2) — the audit card before sending (lengths, *complete*, request count), results labelled complete from the record, repeat and earlier-critique disclosures, the over-limit warning with both alternatives on desktop and phone, and a partial audit labelled partial; equations, money, tildes, code, links and Copy in a saved answer on desktop and phone with an accessibility scan; an answer still arriving. rc.3: code in quotes and lists, quoted indented code and a two-line code span shown as written on desktop and phone; a stopped complete audit whose answer grew past the limit shows why and both choices instead of Retry, sends nothing while you look (the page's requests are counted), and is sent partial only after you choose it.
    - `b-plans` (1.5.0-rc.1, **normal mode against stand-ins**, not real accounts) — Round Table not simulated, with its ChatGPT-plan connection pointed at a local stand-in that follows OpenAI's documented sign-in and Responses API, and its Claude-plan connection at a stand-in `claude` already signed in. In the browser: Claude is connected through the existing Claude Code sign-in; *Continue with ChatGPT* opens the stand-in's page and the card turns Connected; independent answers, a follow-up, Debate, Synthesize, Consensus, Red Team and Final Verdict run on the plans (Details: *Your ChatGPT plan*); Stop ends the Claude Code process and keeps what arrived; Retry asks again on the plan; a plan limit fails with its reason. A dummy API key is saved and never used, and no request carries tools.
    - `b-details` (preview.3) — Details in the browser: a fresh summary lists each message as *complete* or *first … of … characters*; after an earlier answer's text is replaced in the test's own throwaway database (as Retry does), the summary still shows the recorded figures, says *replaced since (Retry)* and shows no excerpt of the new text; an answer with no record says *Not recorded.*

**Simulated vs real.** The connection tests run against stand-ins that follow the providers' documented protocols. They show Round Table behaves correctly *if* the providers behave as documented; they do not prove that a real ChatGPT, Claude or Grok account works. That can only be checked on your Mac by signing in — see SETUP-MAC.md.

---

## Assumptions made

- **Subscriptions.** ChatGPT plan requests go to OpenAI's public Responses API with the plan's OAuth token, as the Sign in with ChatGPT docs describe; plan models and limits are whatever OpenAI reports for your account. Claude plan requests are single-turn `claude -p` runs with tools switched off. Grok plan requests are single prompts to Grok Build over ACP, with tool permissions declined.
- **No live web access.** No request offers a model any tool: no web search, browsing, links, files, code execution or live charts, on plans or paid APIs. Answers come from the model's own knowledge and the conversation text. (For Grok Build, xAI doesn't document whether it can search without asking for permission; its connection stays experimental and off by default.)
- **Paid APIs.** OpenAI's GPT-6 family is called through the **Responses API** (OpenAI's recommended path for GPT-6). xAI is called through its OpenAI-compatible Responses endpoint at `https://api.x.ai/v1`, using the same implementation. Claude uses the Messages API; depth is set with `output_config.effort`, and only visible text is streamed (thinking is not shown). Temperature is only sent where the catalog says the model accepts it.
- **Model ids and prices** reflect vendor documentation as of late September 2026. Costs are *estimates* at standard short-context list prices (cache discounts, long-context surcharges and regional uplifts are ignored). Unknown models show cost as unknown.
- **No mention = Convene the Table.** Replying with no mention asks only the author of the replied-to message.
- **Consensus, Synthesis and Final Verdict are run by the Chairman.** Red Team on a response asks the *other* members; Red Team the idea asks everyone.
- **Titles** are generated locally from the first message (no extra API call) and can be renamed by clicking the title.
- **Keys entered in the UI** (paid API only) are stored in a local file with owner-only permissions; environment variables take precedence.
- **One user, one machine.** No auth; the server binds to `127.0.0.1`, answers only requests addressed to a loopback host name (blocking DNS-rebinding), and rejects cross-origin and non-JSON mutating requests, so a random website can't read your sessions, sign you in or out, or spend your plan or credits. Set `ROUND_TABLE_ALLOWED_HOSTS` if you deliberately serve it under another name.
- **Debate and Synthesize operate on the latest *convened* round** (no mention or `@Table`). Follow-ups to named members join that discussion rather than starting a new one.

## Known limitations

- **Real accounts are untested by the developer.** The subscription connections were built from the providers' documentation and tested against simulated servers and programs. The first real sign-in on your Mac is the real test; if something doesn't match the docs, Round Table shows the provider's own message.
- **Grok is experimental and unverified.** Whether Grok Build usage from Round Table counts against SuperGrok, and whether your plan qualifies, is not documented by xAI. Check your Grok usage page after trying it. If xAI publishes a supported route for apps, this should move to it.
- **Claude's extra-usage guard is after the fact.** Claude Code reports extra-usage use only once a request has started, so Round Table can stop further spending but cannot un-spend that request. Keep extra usage off in claude.ai → Settings → Usage.
- **Claude through Claude Code is slower to start** than an API call (each answer starts a short Claude Code run) and reports no cost (it's your plan). Anthropic may change how `claude -p` use is counted; the 15 June 2026 pause is the current policy as of 1 October 2026.
- **ChatGPT plan limits and models are account-specific.** Round Table lists the models OpenAI returns for your plan; Plus and Pro may differ. A "Limit reached" status is cleared automatically when OpenAI's reset time passes (or after an hour if none is given), or by **Check again**.
- **Text only:** members don't get tools, files, images or web search. Claude Code and Grok Build run with tools switched off in an empty folder.

- Reference resolution is heuristic for free text; the Reply / Critique / Red Team buttons are exact. The line next to Send shows how many messages will be attached before you send.
- Context selection is a fixed recent window plus explicit references — no summarisation or retrieval yet, so very long sessions rely on references and the Chairman's character budget.
- Token counts come from providers (Grok Build reports none); mock-mode counts are approximations. Paid API cost estimates ignore caching and long-context pricing.
- Stop aborts all in-flight calls for the open conversation, not a single model. While answers are arriving, asking and the tools wait (they say so).
- Seats can be disabled but not deleted from the UI (the three default seats are always present).
- Single process: running two server instances against the same database is not supported (run tracking for Stop and safe deletion is in-process).
- A refusal is shown as the member's answer; it is not visually flagged as a refusal, and its token usage is unknown if the provider never sends its final summary event.
- The retired-model list is maintained by hand in `catalog.ts`. A model retired after 30 September 2026 fails with a clear provider error ("Check the model id in Settings") until it is added there or changed in Settings.
- Phones: the Ask button stays above the on-screen keyboard only in browsers that shrink the page for the keyboard (Chrome on Android does; Safari on iPhone handles the keyboard differently and has not been checked on a real device). The answer you are reading and the follow-up box share the space above the keyboard.
- Concept B shows the three models Round Table connects to (ChatGPT, Claude, Grok). The tools always work on the newest round of independent answers; to run them on an older question, ask it again.
- **Signing in to Claude from Round Table relies on Claude Code using the `BROWSER` setting** to open its sign-in page. Claude Code 2.1.287 did so when tested here on Linux; the macOS build is expected to behave the same but this has not been confirmed on a Mac. If Claude Code opens your browser itself instead, finish there; if no page opens at all, the card says no link arrived and offers the Terminal steps.
- A sign-in tab that Round Table opened can't always be closed by Round Table afterwards (browsers block it once the tab has moved to the provider's page). After **Cancel sign-in** or a timeout, close it yourself; it no longer works.
