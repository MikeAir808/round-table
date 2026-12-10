# Round Table 1.5.0 preview.3 (Concept B): try it on your Mac, simulated

> **In the 1.5.0-rc.1 folder:** the simulated demo below works the same way (`npm install`, then `npm run demo`, port 3100, `.demo-data`). To test with your real plans instead, follow [RC-SETUP-MAC.md](RC-SETUP-MAC.md): `npm run rc`, port 3200, its own `test-data`.

This preview is for **auditing Concept B**. It runs **next to** your installed Round Table, in its own folder, on its own port, with its own data. Your installed app, its conversations and its sign-ins are not touched.

**Simulated means:** every answer is sample text made on your Mac. No model is called, no account or subscription is used, no sign-in tool is run, and nothing is billed. That includes the model marked *Paid API* in the demo. You will **never** be asked for a password, API key or token.

**Please don't:** sign in to anything in the preview, copy your real Round Table `data` folder into it, or run `npm start` in its folder. Using it with your real subscriptions is a later step, after your audit.

The steps and commands are the same as for preview.1 and preview.2. If you have used either, read the next section first; otherwise go straight to step 1.

---

## Coming from an earlier preview or 1.4.x

**Your installed Round Table (1.4.3).** Nothing changes for it. Keep it running as usual on http://127.0.0.1:3000. preview.3 never reads its folder or its data.

**A preview.1 or preview.2 folder.** You don't have to remove it. preview.3 goes in a **new folder of its own**; don't unpack it over the old one and don't copy files between them. All previews use port 3100, and only one program can use a port at a time, so either:

- **stop the old preview** (Control + C in its Terminal window) before starting preview.3, or
- **keep both running** to compare them: start the old one on another port, in its own folder, with `npm run demo -- --port 3200`, and open http://127.0.0.1:3200 for it. preview.3 keeps 3100.

**Sample conversations.** preview.3 creates its own fresh sample conversations the first time it starts. If you'd rather keep the ones from your preview.2 folder (only the simulated sample data, never your real `data` folder), copy them over **before preview.3 starts for the first time**, with the old preview stopped. In Window P (step 3), after the `cd` into the preview.3 folder:

```
cp -R ~/Documents/round-table-1.5.0-preview.2/.demo-data .
```

(Change `~/Documents/round-table-1.5.0-preview.2` if you put that folder elsewhere, or use `preview.1` in the name.) preview.3 then starts with those conversations instead of making new ones.

**What preview.3 does to that data.** Its only database change is **one added column** that holds the new Details record. Nothing is removed, renamed or rewritten:

- Answers made by an earlier version keep their text and say **Not recorded** under Details, because no record was kept when they were sent. New answers get a record.
- An earlier version (1.4.3, 1.4.4, preview.1, preview.2) can still open and use a data folder preview.3 has used; it ignores the new column. If it retries an answer there and gets a different text, preview.3 notices that its record no longer fits and says *Not recorded* for that answer rather than showing an old record.
- These were tested on databases, using each version's code: see VERIFICATION-1.5.0-preview.3.md, section *Data compatibility*.

**Commands you already know** work the same: `npm install`, `npm run demo`, `npm run demo:not-connected`, `npm run demo:reset`, `npm test`, `npm run test:e2e`.

---

## 1. Check Node.js (once)

Open **Terminal** (Finder → Applications → Utilities → Terminal), type `node -v` and press Return. You need `v22.13.0` or higher. You already have it if your current Round Table runs.

## 2. Unpack the preview in its own folder

1. Double-click **round-table-1.5.0-preview.3.zip**. You get a folder called **round-table-1.5.0-preview.3**.
2. Move it somewhere easy to find, for example **Documents**. Keep it separate from your current Round Table folder and from any earlier preview folder.

## 3. Install and start the demo (a new Terminal window)

Your current Round Table may be running in its own Terminal window. **Leave that window alone.**

1. In Terminal, press **⌘N** for a new window. We'll call it **Window P** (for preview).
2. Type `cd ` (with a space), drag the **round-table-1.5.0-preview.3** folder onto the window, and press Return.
3. Type this and press Return. It downloads the building blocks into this folder only. It takes a minute or two and is needed once:

   ```
   npm install
   ```

4. (Optional) Copy the preview.2 sample conversations now, as described above.
5. Then start the demo:

   ```
   npm run demo
   ```

   The first time, it builds the app (about a minute) and creates sample conversations (about a minute), unless you copied some in. When it says **Round Table (simulated) is running at http://127.0.0.1:3100**, open that address in Safari or Chrome.

   Your current Round Table uses **http://127.0.0.1:3000**. The preview uses **3100**, so both can run at once. The preview keeps its data in a folder called `.demo-data` inside its own folder.

Leave Window P open while you use the preview. **Control + C** in Window P stops it.

## 4. What to look at

A gold bar at the top says **Simulated mode**. In the demo settings, **Grok is set to "Paid API"**, so the paid-API warnings appear (nothing is billed).

- **New in preview.3:**
  - Open **History** → *“Our four-person team…”* → **question 1** → **Combine & challenge**, and open **Details** under the Chairman's summary. It starts *Recorded when it was sent:* and lists each earlier message as *complete* or *first N of M characters*. These figures were saved when the summary was made; a later Retry can't change them.
  - If you copied preview.2 sample conversations in: **Details** under those older answers says **Not recorded**, and lists only which messages were included. Ask a new question in the same conversation: its answers' Details are recorded.
  - A message replaced by Retry after it was sent is shown as *replaced since (Retry); the text sent then isn't kept*, with no excerpt of the new text. In the screens, Retry is only offered on answers that failed or were stopped, and those are never sent to other models, so you won't normally see this in the demo. The automated tests cover it (`send-record.test.ts`, `b-details`).
  - Nothing else looks different. The Chairman Retry fix and the new prompt heading are inside the requests; the tests check them.
- **History** (top bar): two sample conversations. Open *“Our four-person team…”* → **question 1**; its answers, follow-up and results are all there. The question switcher next to *Round Table* moves between questions.
- **Answers**: pick answers in the list on the left to compare two side by side. Under an answer: **Follow up**, **Copy**, **More** (Critique, Red Team, Chairman review), **Details**.
- **Combine & challenge**: each tool says whom it asks, how many requests, whether any of them uses a paid key, and whether it uses the original answers, your follow-ups or both. On question 1 it points you to question 2, the newest round. Try **Run Debate** on question 2.
- **New question**:
  - Try *Choose models*, the Chairman switch, and the request count and paid warning above the Ask button.
  - Type `@Claude` at the start of a question, then untick Claude, to see how a conflict is explained.
- **From preview.2** (still there):
  - Ask a new question to Claude and Grok, with the Chairman on, in the words *Red-team my NEW PROJECT plan*. It is a round of its own: Combine & challenge says *These tools work on this question*, and Debate asks Claude and Grok.
  - Type `@Claude @Grok` at the start of a question: the form says it won't be a new round, and why.
  - The follow-up box says who answers now, and that later questions can include your follow-up.
  - Keyboard only: open the question switcher, choose a question with the arrow keys and Return. Focus lands on that question's heading.
- **Retry**: the second conversation has an answer from Grok that failed on purpose. Its **Retry** shows the paid-API warning first.
- **Stop**: ask a new question and press **Stop** while answers are arriving.
- **Phone layout**:
  - **Safari:** turn on the **Develop** menu (Safari → Settings → Advanced → *Show features for web developers*), then choose Develop → **Enter Responsive Design Mode** and pick an iPhone.
  - **Chrome:** View → Developer → **Developer Tools**, then click the phone icon.

  Then open an answer and use **Previous / Next** and the model picker.
- **"Not connected"**: press Control + C in Window P, then run `npm run demo:not-connected` to see Grok as not connected.

## 5. Stopping, starting again, removing

- **Stop:** Control + C in Window P.
- **Start again later:** open a Terminal window, `cd` into the preview folder as in step 3, then run `npm run demo`.
- **Fresh sample data:** `npm run demo:reset` (this deletes the preview's `.demo-data`, including any conversations you copied in; the preview.2 folder keeps its own copy).
- **Remove the preview:** stop it, then drag the **round-table-1.5.0-preview.3** folder to the Trash. Nothing else on your Mac was changed. Your installed Round Table and its data were never used.

## 6. Optional: run the tests yourself

In Window P, with the demo stopped:

```
npm test
npm run test:e2e
```

`npm run test:e2e` needs Google Chrome. Each browser test starts its own simulated copy of Round Table on a free port with a throwaway folder. `npm test` doesn't start anything.

## If something goes wrong

- **"Port 3100 is already in use"**: an earlier preview is probably still running. Stop it with Control + C in its window, or run `npm run demo -- --port 3200` and open http://127.0.0.1:3200.
- **`npm install` fails**: check your internet connection and run it again.
- **The page shows old sample data**: `npm run demo:reset`.
- **`cp: … .demo-data: No such file or directory`**: that folder has no sample data yet (the old preview was never started), or the path is different. You can skip copying; preview.3 makes its own.
