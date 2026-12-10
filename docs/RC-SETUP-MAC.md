# Round Table 1.5.0-rc.3: test it with your real plans, next to your installed app

This is a **release candidate for controlled testing**, not the installation. It runs **next to** your installed Round Table 1.4.3, in its own folder, on its own address (**http://127.0.0.1:3200**), with a **fresh test data folder** of its own. It is the Concept B layout you approved, as in rc.1, with no redesign. rc.2 brought three fixes from your BTC/SOL paper test:

1. **Red Team: audit the answers**, a new full-answer review in *Combine & challenge*, separate from *Red Team: challenge the idea*.
2. **Readable equations** in answers, instead of `\times`, `\mathbf{}` and `$$`.
3. **Approximation tildes** (`~$3.157bn`) are shown as typed instead of crossing text out.

rc.3 adds two fixes for edge cases found by the independent checks:

4. **Code is shown as plain Markdown shows it**, also inside quotes and lists, and in code spans that run over two lines. Equations no longer change it: the Markdown reader now reads equations itself, in the same pass as code, instead of rc.2 rewriting the answer first, and a final check compares the code with plain Markdown's wherever an equation could affect it.
5. **Retry never turns a complete audit into a partial one by itself.** If an audit no longer fits in one request, Retry sends nothing, says why, and lets you choose.

One simple check for each is in [section 5](#5-one-check-for-each-fix).

**It is not simulated.** Once ChatGPT and Claude are connected in this copy, every question and tool sends real requests to your **ChatGPT plan** and **Claude plan**, and they count toward those plans' usage limits. Use short, low-stakes questions.

---

## What stays untouched, and what is shared

| | |
|---|---|
| **Your installed Round Table** (folder, `data` folder, conversations, its ChatGPT sign-in, http://127.0.0.1:3000) | The test copy never reads or changes it. Keep using it as usual, even at the same time. |
| **The test copy's data** | Only in `test-data` inside the test copy's folder: its conversations, settings and its own ChatGPT sign-in. Deleting the folder removes all of it. |
| **Claude** | Claude connects through **Claude Code**, whose sign-in belongs to your whole Mac. The test copy uses that sign-in as it is, so Claude should show **Connected** straight away, without a new sign-in. **Never press "Sign out of Claude Code" in the test copy:** it would sign Claude Code out on your whole Mac, including for your installed Round Table. |
| **ChatGPT** | The test copy has its **own** ChatGPT sign-in, made once with *Continue with ChatGPT*. Your installed app keeps its own. **Don't copy** the installed app's `data` or `credentials` folder into the test copy: two copies sharing one sign-in replace each other's tokens and can end up signed out. You may then see Round Table twice among ChatGPT's connected apps. Two separate sign-ins haven't been tried with a real ChatGPT account yet; if the installed app's ChatGPT ever asks you to sign in again afterwards, note it. |
| **Grok** | Leave it **off** (it is off in a fresh test copy). It is experimental and not part of this test. |

**No paid API.** Every model uses its plan. Round Table never switches to a paid API key by itself. The test copy also leaves out any API keys set in your Terminal. **Don't** type an API key into the test copy's Settings or switch a model to *Paid API*.

**No live web search.** Round Table gives the models no web search, browsing, links or live charts. They answer only from their own knowledge and from what you type or paste. The ask form says this too. If a model claims it looked something up, it did not do that through Round Table.

**Not included:** Gemini and DeepSeek. Round Table has no connection to them. They appear nowhere in the app, and `@Gemini` is refused.

---

## Coming from rc.2 (or rc.1)

- **rc.3 goes in a new folder of its own.** Your rc.2 (and rc.1) folder, with its `test-data`, conversations and ChatGPT sign-in, stays exactly as it is.
- **They all use port 3200.** Stop the rc.2 test copy first (Control + C in its window), or start rc.3 on another port with `npm run rc -- --port 3300`.
- **Optional: your test conversations in rc.3.** This makes checks 1 to 3 in section 5 quick, and viewing them sends nothing. With rc.2 stopped, and **before** rc.3 starts for the first time, in Window T (step 3) after the `cd`:

  ```
  mkdir -p test-data && cp ~/Documents/round-table-1.5.0-rc.2/test-data/round-table.db* test-data/
  ```

  (Change the path if your rc.2 folder is elsewhere, or use your rc.1 folder's path instead.) This copies only the conversations and settings, **not** the ChatGPT sign-in: in rc.3, use *Continue with ChatGPT* once (step 4). Don't copy the whole `test-data` folder, because two copies sharing one ChatGPT sign-in can end up signed out. The folder you copy from is not changed and can still open its own data; rc.3 makes no change to the database's structure.

## 1. Before you start (2 minutes)

- [ ] **Node.js:** in Terminal, `node -v` must show `v22.13.0` or higher. It already does if your installed Round Table runs.
- [ ] **Claude** (claude.ai) → Settings → **Usage**: **extra usage** is **off**, and **auto-reload** is **off**.
- [ ] **ChatGPT** (chatgpt.com) → Settings → **Usage**: apps are **not** allowed to continue on paid credits.

## 2. Unpack it in its own folder

1. Double-click **round-table-1.5.0-rc.3.zip**. You get a folder called **round-table-1.5.0-rc.3**.
2. Move it to **Documents**, for example. Keep it apart from your installed Round Table, the rc.1 and rc.2 folders and any preview folder. Don't copy anything between them, except as described in *Coming from rc.2* above.

## 3. Install and start it (a new Terminal window)

Leave the window that runs your installed Round Table alone.

1. In Terminal, press **⌘N** for a new window. Call it **Window T** (for test).
2. Type `cd ` (with a space), drag the **round-table-1.5.0-rc.3** folder onto the window, and press Return.
3. Type this and press Return (once; it takes a minute or two):

   ```
   npm install
   ```

4. Start the test copy:

   ```
   npm run rc
   ```

   The first time, it builds the app (about a minute). Then it says **Round Table 1.5.0-rc.3 (test copy, real models) is running at http://127.0.0.1:3200** and names its test data folder. Open **http://127.0.0.1:3200** in Safari or Chrome.

   There is **no** gold *Simulated mode* bar: that is how you tell it apart from the demo.

Use only `npm run rc` in this folder. Don't use `npm start` here: that would use address 3000 and a different data folder. Don't put a `.env` or `.env.local` file in this folder (for example one from Round Table 1.2); the test copy refuses to start while one is there.

## 4. Connect your plans in the test copy

Click the **gear** (Settings), section **Your subscriptions**:

1. **Claude plan** should say **Connected**, with your account and *(Claude Max)* in the line below. If it says *Sign-in required*, Claude Code isn't signed in on this Mac, and your installed app would show the same. Click **Check again** once. If it still says so, stop here and report it. Don't use the browser sign-in in the test copy, because that hand-off is still unverified on a Mac.
2. **ChatGPT plan:** click **Continue with ChatGPT**, sign in on OpenAI's page with your Pro account, and approve. Back in the test copy, the card says **Connected** within a few seconds.
3. **Grok:** leave the experimental switch **off**.
4. Close Settings. Under *Who should answer?*, ChatGPT shows **Your ChatGPT plan** and Claude shows **Your Claude plan**. There is no *Paid API* warning above the **Ask** button.

## 5. One check for each fix

rc.2's three fixes:

1. **Red Team: audit the answers covers whole answers.** Open your BTC/SOL question (copied from rc.2 or rc.1), or any question with long answers from two models, then **Combine & challenge** → the card **Red Team: audit the answers**. Before you press anything, it lists your question (and any later messages you wrote on it) and each answer with its full length, every one marked **complete**, and says *2 requests. Nothing is cut.* Looking sends nothing. To try it, press **Run Red Team: audit the answers** (2 requests on your plans): each result is labelled **Red Team audit · complete** and says *Complete: the question and all 2 answers … were sent in full*.
2. **Equations are readable.** In the **Answers** tab of the same question, formulas show as typeset math (fractions, × signs, bold), with no `\times`, `\mathbf{}` or `$$` left visible.
3. **Approximation tildes are not crossed out.** In the same answers, amounts such as **~$3.157bn** and **~$628M** keep their tilde and are not struck through.

Without the BTC/SOL conversations, checks 2 and 3 also work for free in the simulated demo (`npm run demo`). Ask `Formula: $$ N = 2 \times 1.5 $$ costs ~$3.157bn and ~$628M, not ~~$4bn~~`. The sample answers quote that line: the formula is typeset, both amounts keep their tilde, and only *$4bn* is crossed out.

rc.3's two fixes:

4. **Code is shown exactly as written** (1 request, on your ChatGPT plan). **New question** → **Choose models** → tick **ChatGPT** only → ask:

   ````
   Reply with only these three lines, exactly as written, and nothing else:
   > ```
   > \(x^2\) and $a^2$
   > ```
   ````

   In the answer, the quoted code box shows `\(x^2\) and $a^2$` exactly as typed: no typeset *x²*, and no `$$x^2$$` (rc.2 showed `$$x^2$$` here). If ChatGPT doesn't repeat the lines as asked, for example it puts them in a box of its own, ask once more; what matters is that any code box shows its text exactly as written. **Copy** still copies the answer exactly.
5. **Retry never turns a complete audit partial by itself** (free, in the simulated demo). You can't reach this case from the app's buttons: Retry is only offered on a stopped or failed result, and real answers stay far below one request's 200,000 characters. A small helper sets it up in the demo's own data:
   - In a new Terminal window, `cd` into this folder as in step 3, then `npm run demo` (address 3100; it runs next to the test copy and sends nothing). Leave it running.
   - In another window, `cd` into this folder again, then `node scripts/demo-retry-check.mjs`. It asks a simulated question, runs a complete audit, marks ChatGPT's audit result as stopped and makes Claude's answer 199,000 characters long, and prints an address.
   - Open that address. ChatGPT's stopped audit result has no plain Retry button. It says **Can't retry it as it was**, explains that Claude's answer has grown to 199,000 characters, and offers **Retry as a partial audit** and **Audit each answer separately instead**. Looking sends nothing.
   - Press **Retry as a partial audit**: the result is labelled **Partial Red Team audit** and says *Retried as a partial audit, as you chose.*
   - Stop the demo with Control + C. `npm run demo:reset` deletes its data if you want a fresh start.

For a fuller run with your plans, use **[MANUAL-TEST-CHECKLIST.md](MANUAL-TEST-CHECKLIST.md)**: 13 requests, about 15 minutes (17 with the optional steps, which include check 4). Note anything unexpected, with the exact text on screen.

## 6. Stop, start again, finish

- **Stop:** Control + C in Window T.
- **Start again:** in a Terminal window, `cd` into the folder as in step 3, then `npm run rc`. Your test conversations and the ChatGPT sign-in are still there.
- **When you're done:**
  - Stop the test copy.
  - You can keep the folder for later comparison, or drag it to the Trash; that removes the test conversations and the test copy's ChatGPT sign-in with it.
  - Signing out of ChatGPT in the test copy first is optional. Each copy signs in separately, so it should end only the test copy's sign-in, but that hasn't been tried with a real account.
  - **Never** sign out of Claude Code in the test copy.
- Your installed Round Table was never used and needs nothing.

## If something goes wrong

- **"Port 3200 is already in use"**: the test copy is probably already running in another window. Or use `npm run rc -- --port 3300` and open http://127.0.0.1:3300. (Ports 3000 and 3100 are kept for your installed app and the demo.)
- **The page looks like the old Round Table**: you opened http://127.0.0.1:3000, your installed app. The test copy is on **3200**.
- **ChatGPT sign-in: the tab says "Waiting for OpenAI's sign-in page…"**: close it and use **Open sign-in page** on the ChatGPT card.
- **An answer says "Didn't answer"**: note the message, then try **Retry** once. A *usage limit* message means the plan's limit for apps was reached; Round Table doesn't switch to paid usage, it just stops.
- **`npm install` fails**: check your internet connection and run it again.

The simulated demo is still in this folder (`npm run demo`, address 3100, its own `.demo-data`). It is separate from the test copy and never sends anything.
