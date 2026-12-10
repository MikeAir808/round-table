# Round Table 1.4.4 — setup on your Mac

> **Testing the 1.5.0 release candidate (1.5.0-rc.3)?** Don't use this guide for it: it would replace your installed app. Follow [RC-SETUP-MAC.md](RC-SETUP-MAC.md) instead. The test copy runs in its own folder, on port 3200, with its own test data, next to your installed Round Table.
>
> **Trying the 1.5.0 preview (Concept B)?** Don't use this guide for it: it would replace your installed app. Follow [PREVIEW-SETUP-MAC.md](PREVIEW-SETUP-MAC.md) instead. The preview runs simulated, in its own folder and on its own port, next to your installed Round Table. This guide stays as it is for the 1.4.4 release you use today.

This guide assumes no technical experience. Every step happens on your Mac. You will **never** be asked to paste a password, API key or token into Round Table or into a chat: you sign in only on OpenAI's and Anthropic's own web pages.

**Already using Round Table 1.4.3, 1.4.2, 1.4.1, 1.4.0 or 1.3.1?** Do [Upgrading from Round Table 1.4.3, 1.4.2, 1.4.1, 1.4.0 or 1.3.1](#upgrading-from-round-table-143-142-141-140-or-131) instead of steps 3–8. It keeps all your conversations, and your current folder stays as it is, so you can go back to it.

**Already using Round Table 1.2?** Do [Upgrading from Round Table 1.2](#upgrading-from-round-table-12) first. It keeps all your conversations.

### Two Terminal windows — the one rule to remember

- **Window A — "Round Table is running."** After step 4, this window shows Round Table's messages (lines such as `Ready`). **Leave it open** the whole time you use Round Table. Don't type in it and don't press Control + C, unless you want to stop Round Table.
- **Window B — "for installing and signing in."** Whenever this guide asks you to paste a command, use a **separate** Terminal window: click Terminal, then press **⌘N** (Command + N) to open a new window. You can close Window B when you're done.

If you close Window A by accident, Round Table simply stops. Your conversations are safe. Open Terminal and repeat step 4.

---

## 1. Install Node.js (once)

Round Table runs on Node.js, a free program.

1. Open the **Terminal** app: Finder → Applications → Utilities → Terminal.
2. Type `node -v` and press Return.
   - If you see `v22.13.0` or a higher number (for example `v22.20.0` or `v24.…`), go on to step 2.
   - Otherwise go to **https://nodejs.org**, download the **LTS** version for macOS, open the downloaded file and click through the installer. Then quit Terminal (⌘Q), open it again, and check `node -v` once more.

## 2. Turn off paid extras — before you ask any question

Do this **now, before connecting anything or sending a single question**. Round Table can't see or change these account settings, and they are what decides whether a provider may charge you beyond your subscription. Sign in to each website in your browser:

- [ ] **ChatGPT** (chatgpt.com) → Settings → **Usage**: make sure apps are **not** allowed to keep going on paid credits after you reach your limit. This is off unless you turned it on, but please check. You can also set a weekly limit for apps here.
- [ ] **Claude** (claude.ai) → Settings → **Usage**: make sure **extra usage** (paid usage credits) is **off**, and **auto-reload** is **off**.
- [ ] **Grok** (grok.com) → Settings → **Usage**: make sure **Auto Top Up** is **off**, and don't buy Extra Usage Credits. Round Table's Grok connection stays switched off (step 9 explains), but it doesn't hurt to check.

## 3. Put Round Table on your Mac (in Window A)

1. Double-click **round-table-1.4.4.zip**. You get a folder called **round-table-1.4.4**.
2. Move that folder somewhere easy to find, for example your **Documents** folder.
3. In Terminal, type `cd ` (with a space after it), drag the **round-table-1.4.4** folder from Finder onto the Terminal window, and press Return.
4. Type this and press Return. It downloads Round Table's building blocks, takes a minute or two, and is only needed once:

   ```
   npm install
   ```

5. Then type this (also once, and again after any update):

   ```
   npm run build
   ```

## 4. Start Round Table (this becomes Window A)

In the same Terminal window:

```
npm start
```

Open **http://127.0.0.1:3000** in your browser (Safari, Chrome, …). **This Terminal window is now Window A — keep it open.**

> Every time you want to use Round Table later: open Terminal, type `cd `, drag in the **round-table-1.4.4** folder, press Return, then type `npm start`. To stop Round Table, click that window and press **Control + C**.

## 5. Connect ChatGPT (your ChatGPT Pro plan)

1. In Round Table, click **Council settings** (bottom left). At the top you'll see **Your subscriptions**.
2. On the **ChatGPT plan** card, click **Continue with ChatGPT**. A new browser tab opens on OpenAI's own sign-in page. (Changed your mind? Click **Cancel sign-in** on the card.)
3. Sign in with your ChatGPT account and **allow** Round Table to use your ChatGPT plan.
4. The tab says *Connected to your ChatGPT plan*. Close it and go back to Round Table. The card now says **Connected**.
5. Read the short note *"You're using your ChatGPT plan"* and click **Got it**.

## 6. Connect Claude (your Claude Max plan) — use Window B

Claude connects through **Claude Code**, Anthropic's own program, signed in to your Claude account. Round Table never sees your Claude login.

1. **Open Window B:** click Terminal and press **⌘N**. (Leave Window A alone.)
2. **Install Claude Code** (skip if you already have it). On the **Claude plan** card, click **Copy** next to this line, paste it into **Window B** and press Return:

   ```
   curl -fsSL https://claude.ai/install.sh | bash
   ```

   When it finishes, close Window B.
3. **Sign in.** Back in Round Table, on the Claude card, click **Check again**, then **Sign in with your Claude account**.
   - A new browser tab opens. After a few seconds it moves to Anthropic's page, and the card shows **Open sign-in page** and **Copy link**. If the tab didn't move (or your browser blocked it), click **Open sign-in page**.
   - *Not yet checked on a real Mac:* this hand-off from Claude Code to Round Table has only been tested with a simulated Claude Code. If Claude Code opens Anthropic's page by itself instead, just finish there. If nothing appears, the card says so after about 15 seconds; then use step 4 below.
   - Sign in with the account that has your Max plan and approve. Within a few seconds the card says **Connected** and shows *(Claude Max)*. Round Table says Connected only after Claude Code confirms it, not just because a page opened.
   - Changed your mind? Click **Cancel sign-in**. Round Table also stops waiting by itself after 10 minutes. Either way nothing is changed, and **Try again** starts a fresh sign-in with a new link. If the old Anthropic tab is still open, close it; it no longer works.
4. **If the page shows a code to copy**, or no page opens at all, use Terminal instead. **Never paste a code into Round Table.** It has nowhere to put one, by design. The card's **Sign in with Terminal instead** section repeats these steps:
   1. Click **Cancel sign-in** on the card (if a sign-in is still running there), so the two attempts don't get mixed up.
   2. Open a **new Window B** (⌘N).
   3. Paste `claude auth login` into Window B and press Return.
   4. Your browser opens Anthropic's page. Sign in with the account that has your Max plan and approve. If no page opens, use the link **that Window B prints**, not one from Round Table.
   5. If the page shows a code, copy it and paste it into **that same Window B**, then press Return.
   6. When Window B says you're signed in, close it and click **Check again** in Round Table. The card should say **Connected** and show *(Claude Max)*.

If the card says Claude Code is "set up to use a paid API key", follow the message on the card, then click **Check again**. It usually means removing an `ANTHROPIC_API_KEY` line from your Terminal settings, or signing in again with your Claude account.

## 7. Last check before your first question

In **Council settings → Your subscriptions**:

- [ ] **ChatGPT plan** says **Connected**.
- [ ] **Claude plan** says **Connected**, and there is **no** yellow note saying *paid extra usage is switched on*. If there is, go back to step 2 and turn extra usage off in your Claude settings.
- [ ] **Grok plan (experimental)** says **Unavailable**, and its box is **unticked**. That's expected: it stays off.
- [ ] Each member's **Pays with** setting says **Your … plan**, never *Paid API key*.
- [ ] You did every item in step 2.

## 8. Try it

Type `@ChatGPT @Claude say hello in one sentence`. In the **To** row above your message, OpenAI and Claude are marked, and next to Send it says *2 requests*. Press **Ask 2 members**. (Instead of typing the @names, you can click **OpenAI** and **Claude** in the **To** row. *Everyone* asks every connected member.) Under each answer you should see **ChatGPT plan** or **Claude plan**, never an amber **PAID API** tag. A few minutes later, your ChatGPT and Claude usage pages should show the activity.

This is the first real test of your accounts. Round Table was tested only against simulated stand-ins, not real ChatGPT, Claude or Grok accounts.

## 9. Grok: leave it off

xAI does **not** document a way for apps like Round Table to use a SuperGrok plan. So the Grok connection is **off by default**, labelled *Experimental*, and the Grok member is simply not asked. We recommend leaving it off.

If you ever decide to experiment, it is your choice and not covered by any provider documentation:
1. Make sure Auto Top Up is off at grok.com (step 2).
2. Tick **Try the experimental Grok Build connection** on the Grok card.
3. In a **Window B**, paste `curl -fsSL https://x.ai/cli/install.sh | bash`, then type `grok login` and sign in.
4. Click **Check again**, and afterwards check your Grok usage page.

Round Table never uses an xAI API key for this. To switch it off again, untick the box. It takes effect immediately.

---

## What the labels mean

| Label | Meaning | What to do |
|---|---|---|
| **Connected** | Ready. Answers use your plan. | Nothing. |
| **Sign-in required** | Not signed in, or the sign-in expired. | Click the sign-in button on the card. |
| **Limit reached** | Your plan's usage limit is used up for now. Round Table stops asking that member. It does **not** switch to paid usage. | Wait for the reset (shown when known), then click **Check again**. |
| **Unavailable** | Not installed, switched off, not eligible, or set up in a way that could cost money. The card says which. | Follow the card's message. |

A member whose plan isn't **Connected** is simply left out. In the **To** row its name is greyed out. Tap it to see why, with a button to **Your subscriptions**. The message box also tells you, for example, *"Claude was not asked — Sign-in required"*.

Each answer has a **Details** button with the model, how it was paid for, timing, tokens and exactly what was sent to that model. The quiet row of buttons just above the message box (*Whole discussion*) acts on the whole conversation; its **What do these do?** (a **?** on narrow windows) explains *Synthesize*, *Debate*, *Consensus*, *Red Team* and *Final Verdict*: who each one asks and how many requests it makes. Nothing runs unless you click it.

**Using the keyboard.** The Sessions panel (in a narrow window, opened with the panel button at the top left, *Open sessions*) and **Council settings** open on top of the page. While one is open, Tab and Shift+Tab move only through its own buttons and fields, and the page behind it can't be clicked. **Escape** closes it, and the cursor goes back to the button you opened it with. In Council settings, Escape is the same as **Cancel**: seat changes you haven't saved are dropped. Sign-ins and keys are saved immediately, so they stay.

When you Tab to one of the *Whole discussion* buttons, a short explanation of it appears just above that row. It stays while the button is selected; press **Escape** to hide it (nothing runs, and the button stays selected).

On an answer card, an amber **Incomplete** label means the answer stopped before the provider confirmed it was finished: for example the connection dropped, or ChatGPT hit its length limit. The text that arrived is kept but may be cut off. Press **Retry**, or ask for a shorter answer. Incomplete answers are not used as finished answers in debates or summaries.

## Signing out

Each card has a sign-out button.
- **ChatGPT:** Round Table first stops any ChatGPT answer in progress and asks OpenAI to cancel its access, trying again a few times if OpenAI is briefly unreachable. Then it deletes its ChatGPT sign-in from your Mac, whatever OpenAI answered.
  - If OpenAI confirms, you'll see *"Signed out. OpenAI confirmed…"*.
  - If not, you'll see a yellow warning that OpenAI did not confirm. Then open **ChatGPT → Settings → Security and login** and disconnect Round Table there.
- **Claude:** runs Claude Code's own sign-out. This signs Claude Code out on your whole Mac, including in Terminal.
- **Grok:** runs Grok Build's own sign-out.

## Paid API keys (you don't need them)

Each member has a **Pays with** setting. Leave it on **Your … plan**. A member uses a developer key, billed separately, only if you choose **Paid API key**, and Round Table then marks its answers **PAID API**. If Round Table finds an API key on your Mac (for example from version 1.2), it shows a yellow note saying the key is present but **not used**.

---

## Upgrading from Round Table 1.4.3, 1.4.2, 1.4.1, 1.4.0 or 1.3.1

1.4.4 is a maintenance release. It updates one building block, `source-map-js`, from 1.2.1 to 1.2.2 to fix a security advisory (GHSA-68fv-2mgg-jv7q). Nothing you see or do in Round Table changes. 1.4.3 fixed two keyboard details in the whole-discussion row, 1.4.2 tidied the screens, 1.4.1 fixed keyboard use of the Sessions panel and Council settings, and 1.4.0 fixed the Claude sign-in. None of them changes the database, so your **data** folder works in 1.3.1 and every 1.4 version.

Below, **your current folder** means the Round Table folder you use now (for example **round-table-1.4.3**). Keep it: it is your way back.

**Prepare 1.4.4. Your current Round Table can keep running during this part.**

1. Double-click **round-table-1.4.4.zip**. Put the new **round-table-1.4.4** folder next to your current folder, in the same place (for example **Documents**). Don't put it inside the old folder, and don't overwrite anything.
2. Open a new Terminal window (Window B: click Terminal, press **⌘N**). Type `cd ` (with a space), drag in the **round-table-1.4.4** folder, and press Return. Then run these two lines, one at a time:

   ```
   npm install
   npm run build
   ```

3. *Optional check:* type `npm ls source-map-js` and press Return. Every line that names `source-map-js` should say **1.2.2**.

**Move over. Do this with the old Round Table stopped.**

4. **Stop the current Round Table.** Wait until no answer is still arriving. Then click Window A and press **Control + C**, and wait until Terminal shows its prompt again. Your conversations are saved in the **data** folder as a database plus two companion files (`-wal`, `-shm`). A copy is only reliable while nothing is writing to them, which is why the app must be stopped first.
5. **Back up.** In Finder, open your current folder, right-click its **data** folder → **Duplicate**, and move the copy to your Desktop. Keep it private: it holds your conversations, settings and ChatGPT sign-in.
6. **Copy, don't move, your data into 1.4.4.** Hold **⌥ Option** while you drag the **data** folder from your current folder into the **round-table-1.4.4** folder (a plain drag inside the same disk *moves* it). Or right-click **data** → **Copy**, open **round-table-1.4.4**, and choose **Edit → Paste Item**. If Finder asks, replace the empty **data** folder there. Your current folder keeps its own **data** folder, so it still works as it did.
7. **Start 1.4.4.** In Window A, type `cd `, drag in the **round-table-1.4.4** folder, press Return, then type `npm start`. Open **http://127.0.0.1:3000** as before. In Council settings → Your subscriptions, check that ChatGPT and Claude say **Connected** (Claude Code's own sign-in is shared by all versions). If Claude says **Sign-in required**, do step 6.3.

You can close Window B once 1.4.4 is running. Only one Round Table should run at a time: both use the same address, 127.0.0.1:3000.

**Going back:** stop 1.4.4 (Control + C in Window A) and start your previous folder again with `npm start`. It still has its own **data** folder, exactly as you left it. Conversations you had in 1.4.4 are only in the 1.4.4 copy. To keep them, stop 1.4.4 first, then copy its **data** folder back the same way.

## Upgrading from Round Table 1.2

Your conversations live in the **data** folder inside your old Round Table folder. Back it up first.

1. **Stop 1.2.** Click the Terminal window where it runs and press **Control + C**.
2. **Back up.** In Finder, open your old Round Table folder, right-click the **data** folder → **Duplicate**, and move the copy (e.g. "data copy") to your Desktop. Keep it private: it can contain API keys you saved in 1.2.
   - Terminal alternative (adjust the path to where your old folder is):
     `cp -R ~/Documents/round-table/data ~/Desktop/round-table-1.2-backup`
3. **Do step 2 of this guide** (turn off paid extras) if you haven't yet.
4. **Install 1.4.4 next to it** (don't overwrite the old folder): follow steps 3.1–3.5 above.
5. **Bring your conversations over:** with the old Round Table stopped, copy the **data** folder from the old Round Table folder into the new **round-table-1.4.4** folder (hold **⌥ Option** while dragging, so it is copied, not moved). If Finder asks, replace the empty one.
6. **API keys from 1.2:** if you had a `.env.local` file with API keys, *don't* copy it unless you want paid API members. It's a hidden file: press ⌘⇧. in Finder to see hidden files. Keys you saved inside the 1.2 app are in the data folder. Round Table shows them as "present but not used", and you can remove them under a member's *Paid API key* option.
7. Start 1.4.4 (step 4). You'll see a one-time note: *Round Table now uses your subscription plans by default…*. All your tables are in the sidebar. Then do steps 5–8.

**Going back to 1.2:** stop 1.4.4, and run your old folder with the **backup** copy of `data`. Since 1.3, Round Table adds a column to the database, so use the backup rather than the new copy.

(If you had already installed 1.3: stop it, copy its **data** folder into the new **round-table-1.4.4** folder, and start 1.4.4. Nothing else changes.)

## If something goes wrong

- **"command not found: npm"** — Node.js isn't installed (step 1), or Terminal was open before installing it. Quit and reopen Terminal.
- **The page doesn't load** — check that Window A still shows Round Table running, and use exactly `http://127.0.0.1:3000`. If Window A was closed, repeat step 4.
- **The ChatGPT tab says "Not connected"** — you declined access or the sign-in timed out. Click *Continue with ChatGPT* again.
- **Claude sign-in: the tab stays on "Waiting for Anthropic's sign-in page…"** — close that tab and look at the Claude card. If it shows **Open sign-in page**, click it. If it says Claude Code hasn't given Round Table a sign-in page, click **Cancel sign-in** and use the Terminal steps (step 6.4).
- **Claude sign-in: the page shows a code** — don't paste it into Round Table. Cancel the sign-in on the card and use the Terminal steps (step 6.4). Paste the code only into the Terminal window that started that sign-in.
- **Claude says it isn't installed, but you installed it** — click *Check again*. If it still isn't found, stop Round Table (Control + C in Window A), quit Terminal, open it again and repeat step 4.
- **Try without any account:** in Window A, stop Round Table and run `npm run dev:mock`. It shows simulated answers and uses no account.
