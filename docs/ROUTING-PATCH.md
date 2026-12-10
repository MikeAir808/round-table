# Routing patch (1.5.0): fixes found in the audits

Two separate commits on top of 1.4.4, before the Concept B interface. Each is also shipped as a patch file for review:

| Patch | Commit | What |
|---|---|---|
| `patches/0001-routing-patch.patch` | `bf39e32` (preview.1) | Fix 1: unticking a model you @mentioned. Fix 2: picked models get their own round, including the Chairman summary asked with it. |
| `patches/0002-explicit-new-round.patch` | `0e7420c` (preview.2) | Fix 2, completed after the independent audit: an explicit new question keeps its round even when its words read like a command ("Red-team my NEW PROJECT plan"). |

Neither changes sign-in, the database layout, billing safeguards, the paid-API key handling, prompt texts, or which provider serves a seat. Their tests are in `tests/routing-patch.test.ts`, and the rest of the test suite passes with them applied.

## Where each fix takes effect

The patches change the shared routing code (`recipients.ts`, `plan.ts`, `execute.ts`, the `/api/turn` schema). Whether a fix reaches the screen depends on the interface that calls it:

| | **Concept B** (this preview) | **Legacy 1.4.4 composer**, if the patches are applied to 1.4.4 alone |
|---|---|---|
| Fix 1: untick an @mentioned model | **Effective.** Concept B's picker keeps a pick of nobody, so the conflict is shown and asking is blocked until it is resolved. | **Not effective.** The 1.4.4 To row's `toggleChip` (unchanged by the patch) turns an empty pick back into "no pick", so the typed @mention still decides, exactly as in 1.4.4. The patch adds the logic but does not change that composer. |
| Fix 2: picked models get a round | **Effective.** | **Effective for two or more picked chips:** patch 0001 makes the composer send `newRound`. |
| Fix 2: Chairman summary of that round | **Effective.** | **Effective** for two or more picked chips with the Chairman chip, and for `@Table @Chairman`. |
| Fix 2 completed (0002): command-like wording keeps the round | **Effective** for every question asked from the ask form, whether to Everyone or to picked models. | **Effective for two or more picked chips only.** Everyone in the 1.4.4 composer doesn't send `newRound`, so "Red-team my plan" asked of everyone stays a 1.4.4 red-team turn there. |

Checked by applying both patches to a clean 1.4.4 checkout and running `tests/routing-patch.test.ts` there (planner, executor and schema level; the 1.4.4 screens themselves were not driven in a browser). See the preview.2 verification record.

## Fix 1: unticking a model that the message @mentions

**Before.** Suppose the message says `@Claude is SQLite enough?` and you unticked Claude. The picker stored "nobody ticked" the same way as "no pick at all". With no pick, the typed @mention decided, so Claude stayed ticked and was still asked, with no conflict shown and no explanation.

**Now.** Picking nobody is a real choice, distinct from not picking. `isNobody()` in `src/lib/orchestration/recipients.ts` detects it.

| Situation | Result |
|---|---|
| Nobody ticked, the message @mentions Claude | A conflict: "Your message @mentions Claude, but no model is ticked." Nothing can be sent until you choose either *Use my @mention* (the @mention decides) or *Remove the @mention* (the text loses it, and you tick a model). |
| Nobody ticked, no @mentions | Asking is blocked: "No model is ticked. Tick at least one, or choose Everyone." It no longer falls back to everyone silently. |
| No pick at all | Unchanged: the planner's default (everyone, or the author when replying). |

**Scope.** This fix is client-side only: `recipients.ts` (the preview the Ask button uses) and an interface that keeps an empty pick (Concept B). The server never sees a pick, only the final message text.

## Fix 2: a new question to two or more models is its own round

**Before.** Picking Claude and Grok for a new question sent `@Claude @Grok …`. The planner treated it as a directed message: each model was told "the user is addressing you directly". It was never a round, so the discussion tools stayed on the last Everyone round:
- **Debate** debated that older round's answers.
- **Synthesize, Consensus and Final Verdict** mixed the older round with the new answers.
- With no Everyone round at all, every tool stayed unavailable.

**Now** (0001):

| Part | Change |
|---|---|
| Request | `POST /api/turn` accepts `newRound: true` for a message (validated as a boolean). |
| Planner (`plan.ts`) | With `newRound`, two or more models, no reply and no referenced answers, the models answer in `independent` mode with the "Independent answers" round label. One model stays a directed reply. Typed @mentions without the flag behave exactly as in 1.4.4. |
| Prompts | These models get the existing independent-answer instruction. No prompt text was edited; only which existing instruction applies changes. |
| Context | As for any independent answer: the models cannot see each other's answers to this question. |
| Discussion tools | The newest round becomes the anchor (`findAnchor`, unchanged). **Debate:** the round's participants and their answers. **Synthesize, Consensus, Final Verdict:** the round plus what follows it. **Red Team (the whole idea):** by default the round's participants (`roundSeats`). |
| Chairman summary asked with the question | Anchored on the new question itself; its material is only that round's answers. The question's id only exists once it is saved, so the planner marks the anchor `THIS_REQUEST` and `runTurn` replaces it with the saved id before the job runs or is stored (Retry replays it exactly). A Chairman asked with a single model, or `@Chairman` alone, still reads the discussion since the current round, as in 1.4. |
| Missing answers | Scoped to the models asked in the anchor round (`missingSeats`), so a model you didn't pick is never reported as missing. |

### Completed in preview.2 (0002): an explicit new question keeps its round

**The audit's case.** After an Everyone question, pick Claude and Grok, switch on the Chairman, and ask *"Red-team my NEW PROJECT plan."* The words matched the planner's typed-command rule for Red Team, which was checked *before* the new-round rule. So the models red-teamed instead of answering as a round, the tools stayed on the older question, and the Chairman was given the older material, although the ask form had promised a summary of this question's answers.

**Now.** `newRound` means *an explicit new question* and is checked first. Two or more models, no reply and no referenced answers make a round, whatever the wording. The models still red-team the plan, because that is what the question asks; they do it independently, as a round.

| Part | Change |
|---|---|
| Planner (`plan.ts`) | The `newRound` check comes before the typed Red Team / Critique rules. |
| Preview (`recipients.ts`) | `previewRecipients({ newQuestion: true })`: Concept B's ask form sends `newRound` whenever the form decides the recipients (its picker, or its default Everyone). Typed @mentions never set it. |
| Ask form (Concept B; in the interface commit, not in this patch) | When a question still won't be a round (typed @mentions, or it refers to earlier answers), the form says so before asking, and says which question the tools will keep working on. The Chairman option then describes what it will actually read. |
| Unchanged | Typed commands (`@Claude @Grok red-team …`), Red Team on one answer, replies, handoffs, and questions that refer to earlier answers ("Red-team Claude's answer"). |

## Tests (`tests/routing-patch.test.ts`, 18 tests)

- **Fix 1:** the conflict, the blocked send, both resolutions, the unchanged default.
- **Fix 2, preview and planner:** which picks start a new round; a subset answers independently; typed @mentions and single picks stay directed; a Chairman asked with a new round is anchored on it; the request schema.
- **Fix 2 end to end** (real executor, recording fake provider):
  - a picked subset becomes the anchor, and Debate, Synthesize and Red Team use its participants and answers;
  - nobody is reported missing;
  - the independent-answer instruction was sent;
  - a subset-only conversation makes the tools available;
  - the Chairman summary is stored with the real question id and sent only that round's answers;
  - a Chairman with one model still reads the discussion since the round;
  - typed @mentions are unchanged.
- **0002, the audit's scenario:**
  - after an Everyone question, "Red-team my NEW PROJECT plan" to picked Claude + Grok + Chairman gives independent answers;
  - the new question is the anchor, and the Chairman's stored anchor, material and context are the new question and its answers only (no "OLD QUESTION" in what it was sent);
  - Debate and Red Team then ask Claude and Grok;
  - the same as the first question of a conversation;
  - Everyone from the ask form with the same wording;
  - Retry of Grok failing in that round replays it independently, the Chairman was told Grok was missing, and the tools still use Claude and Grok;
  - typed `@Claude @Grok red-team …`, Red Team on one answer, and "Red-team Claude's answer" keep their meaning.

The first four 0002 tests fail without the 0002 change; the last one passes before and after (it guards what must not change).

## Not changed

- Replies, handoffs ("@ChatGPT ask Claude …"), critiques, Red Team on one answer, Chairman review and Retry are planned as before.
- What the tools send is unchanged. When a round is the anchor, the Chairman tools read everything from it onward, newest first, within their character limits (Concept B describes those limits on each tool; see README).
