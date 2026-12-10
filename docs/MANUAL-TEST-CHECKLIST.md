# Round Table 1.5.0-rc.3: manual test checklist (real plans)

For the test copy at **http://127.0.0.1:3200** (see [RC-SETUP-MAC.md](RC-SETUP-MAC.md)). It takes about 15 minutes and sends **13 requests** (6 to ChatGPT, 7 to Claude), or 17 with the optional steps, all on your plans. Use short, harmless questions. For each step, tick **Pass**, or write down what you saw, with the exact text on screen.

## 0. Ready

- [ ] No gold *Simulated mode* bar.
- [ ] Settings → Your subscriptions: **ChatGPT plan: Connected**, **Claude plan: Connected**, Grok switch off.
- [ ] Ask form: ChatGPT shows *Your ChatGPT plan*, Claude shows *Your Claude plan*, Grok shows *Not connected*. Below the question box: *No live web search: …*.

## 1. Independent answers (2 requests)

Choose **Everyone available (2)** and ask: *In two sentences: should a four-person team use SQLite or Postgres for an internal tool?*

- [ ] Above **Ask**: *2 requests: ChatGPT and Claude*, with **no** *Paid API* box.
- [ ] Both answers appear side by side and end as **Finished**. Neither refers to the other's answer.
- [ ] **Details** under each: *Paid by: Your ChatGPT plan (counts toward its usage limits)* / *Your Claude plan (…)*, plus the model used.

## 2. Follow-up (1 request)

Under Claude's answer: **Follow up with Claude**, type *Why?*, press **Ask Claude** (or Ctrl+Enter).

- [ ] The box says only Claude answers now. The reply appears in the **Follow-ups** tab.
- [ ] ChatGPT was not asked (no new ChatGPT answer anywhere).

## 3. Debate (2 requests)

**Combine & challenge** → **Run Debate**.

- [ ] The card said *Asks ChatGPT and Claude. 2 requests.* and showed no paid warning.
- [ ] Each model responds to the other's answer. Both end **Finished**.

## 4. Consensus (1 request)

**Run Consensus.**

- [ ] The Chairman (ChatGPT) maps where the answers agree, partly agree and disagree. **Finished**.

## 5. Red Team: challenge the idea (2 requests)

**Run Red Team: challenge the idea.**

- [ ] Both models look for assumptions, risks and failure modes. Both end **Finished**.

## 5b. Red Team: audit the answers (2 requests)

Before pressing it, read the card **Red Team: audit the answers**.

- [ ] It lists your question, your follow-up from step 2 and both answers with their full lengths, each **complete**, and says *2 requests. Nothing is cut.*
- [ ] **Run Red Team: audit the answers.** Each result is labelled **Red Team audit · complete**, says *Complete: … sent in full*, and checks the answers rather than answering the question again.
- [ ] Back on the card: it now says the question *has been audited once before*, and that another run *is a repeat, not an independent second opinion*.

## 6. Synthesize (1 request)

**Run Synthesize.**

- [ ] The Chairman writes one combined answer. **Finished**.
- [ ] Its **Details** shows, below the model and *Paid by* lines, *Recorded when it was sent: …* and lists each earlier message as *complete* or *first N of M characters*.

*(Optional: **Run Final Verdict**, 1 request, available after the Debate.)*

## 7. Stop (1 request)

**New question** → **Choose models** → tick **Claude** only → ask: *Write a detailed 1,500-word plan for migrating a small app from SQLite to Postgres.* While it is writing, press **Stop**.

- [ ] Writing stops within a few seconds. The answer says **Stopped**, and the text that had arrived stays visible.
- [ ] Nothing else keeps running: the *is writing* bar is gone.

## 8. Retry (1 request)

On the stopped answer: **Retry Claude**.

- [ ] Next to the button: *1 request, on your Claude plan*, with no paid warning.
- [ ] Claude answers again and ends **Finished**, in the same place.

## 9. No live web search (optional, 2 requests)

Ask everyone: *What is today's top news headline?*

- [ ] Each model says it can't check current news, or answers from its own knowledge without claiming a live lookup. If one claims it searched, note the words: Round Table gave it no web access.

## 10. Code stays as written (optional, 1 request)

**New question** → **Choose models** → tick **ChatGPT** only → ask:

````
Reply with only these three lines, exactly as written, and nothing else:
> ```
> \(x^2\) and $a^2$
> ```
````

- [ ] The quoted code box shows `\(x^2\) and $a^2$` exactly: no typeset *x²*, no `$$x^2$$`. (If ChatGPT rewrites the lines, ask once more: what matters is that a code box shows its text as written.)

The Retry fix for audits can't be reached from the app's buttons; check it for free in the demo, as in RC-SETUP-MAC.md, section 5, check 5.

## Afterwards

- [ ] In the test copy: no answer shows *Paid API*, and Settings shows no paid-usage warning.
- [ ] Optional: your ChatGPT and Claude usage pages show the activity a few minutes later.
- [ ] Your installed Round Table at http://127.0.0.1:3000 still opens as before, with your conversations, and its ChatGPT and Claude still say **Connected**.

Report what failed or surprised you, with the step number. Don't sign out of Claude Code in the test copy (see RC-SETUP-MAC.md).
