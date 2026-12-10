# Round Table 1.4.2: verification record

This release is a visual polish of 1.4.1 (commit `9ca8b80`). It covers the message area, the whole-discussion tools and how answers read. Everything below was run on 2026-10-06 in a Linux sandbox with Chromium 141 (Playwright 1.56). No real account or API key was used, nothing was signed in or out, and no model request was made.

## 1. What changed, by request

| # | Request | Change | Where |
|---|---|---|---|
| 1 | Simplify the bottom area; recipients → type → send as the primary flow | The composer card has three parts, top to bottom: the **To** row (its own band), the message, and one summary line next to **Send**. The summary gives the request count and adds only what the To row can't show: *chosen by your @mentions*, *replying to X*, *critique*, *members first, then the Chairman*, *N messages attached*, *simulated*, or the plan-limit note. Removed: the separate *Would ask / Will ask* name list (names stay in the chips and in screen-reader text), the separate mock and plan lines, the source note under the chips, and the summary while a conflict box is shown. Chips now have three states: picked on its own (tinted + check), included by *Everyone* (soft fill, accent dot), and not asked (outline). *Everyone* shows its count as a badge. The paid-API warning box and planner notices are unchanged. The conflict button *Use the buttons* is renamed *Use the To row*, matching the sentence above it. | `src/components/Composer.tsx` |
| 2 | Quieter, clearly separate group for the whole-discussion tools | A borderless row above the composer card: a sentence-case *Whole discussion* label, then small (13 px) text buttons with icon and muted count. *Final Verdict* is gold when available, and unavailable actions are dimmed. The explanations panel (*What do these do?*) and the *why unavailable* note now open **above** the row or **over** the top of the message box (a pointer-transparent bubble that hides after 7 s or on blur), so nothing shifts under a tap. On narrow message areas (< 52rem) the toggle is a **?** next to the label, so it never scrolls or wraps away. While answers are running, the label no longer changes width; the paused state is in screen-reader text and the dimmed buttons. A row that scrolls sideways brings a keyboard-focused button fully into view. All five actions, counts and explanations are unchanged in content. | `src/components/CouncilBar.tsx` |
| 3 | Answer readability | Body text goes from 15.5 to 16.5 px, line height from 1.70 to 1.72 (28.4 px), and colour from `#d6d3cc` to `#dcd9d2`. The measure is 68ch. Spacing is one rhythm: 0.9em between blocks, 1.5em above headings, 0.5em below them, 0.35em between list items. Card padding is equal top, sides and bottom (16 px phone, 20 px wider), and the footer icons line up with the text. Answers go side by side only when each gets ≥ 24rem, and an answer alone on a row takes the full width (flex-wrap instead of an auto-fit grid). Round and thread spacing are more even. Status reads *Finished* / *Responding…* in sentence case. The action divider reads *You started Synthesis (OpenAI)*. Technical details stay behind **Details**. | `src/app/globals.css`, `MessageCard.tsx`, `CouncilRound.tsx`, `Thread.tsx`, `StatusBadge.tsx`, `UserMessage.tsx` |
| 4 | Keep dark-and-gold; check desktop and narrow | The colour tokens are unchanged. The message area (tools + composer) is now 54rem wide, matching the Chairman card. It was checked at 1440×900, 1024×700 and 390×844 (sections 3–5). | `AppShell.tsx` (dock is a container), `Composer.tsx` |

Small extras:
- The empty state says *both members* instead of *all 2 members*.
- **Settings draft reset:** reopening Council settings briefly showed cancelled edits for one frame, which also made one 1.4.1 browser test flaky. The draft is now reset while rendering instead of in an effect (`SettingsDrawer.tsx`). The modal behaviour is untouched.

## 2. What did not change

- `git diff 9ca8b80 -- src/lib src/app/api src/hooks` contains only the Grok Build client version string (`1.4.1` → `1.4.2`). So routing (`planMessageTurn`, `previewRecipients`, `sendLabel`), prompts, billing guards, sign-in code, the database and the API routes are byte-for-byte the same.
- **Modal fixes** (`useModalDialog.ts`, `lib/client/focus.ts`, the inert background in `AppShell.tsx`): not modified. All 12 dialog browser tests pass (section 3).
- **Dependencies:** none added or upgraded. `package.json` changes only the version and the `test:e2e` file list.

## 3. Test results

| Check | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm test` (vitest) | **256 / 256** passed, 15 files |
| `npm run build` (Turbopack) | exit 0 |
| `npm run build:webpack` | exit 0 |
| `npm run test:e2e` (real Chromium), 3 consecutive runs | **28 / 28** each run: `dialogs.e2e.mjs` 12/12, `layout.e2e.mjs` 16/16 |
| New `layout.e2e.mjs` run against **1.4.1** | 11 of 16 fail, as expected. Still passing: no sideways scroll (3 sizes), compact message area at desktop (31% ≤ 35%), and the paid-warning guard. |
| axe-core 4.13, WCAG 2.0/2.1 A + AA | **0 violations** in 10 scans: empty state, conversation with round + Chairman + Details, phone conversation, help open (desktop/phone), unavailable bubble (desktop/phone), chip picked + conflict (desktop/phone), non-mock paid + plan + unavailable state |
| Horizontal overflow | 0 px in all 9 states checked (empty, round, after actions × 3 sizes) |
| Keyboard walk of the message area (1440 and 390) | Order is the five actions → *What do these do?* (or **?**) → Everyone, OpenAI, Claude, Grok, Chairman → message → Send. Every stop shows the gold focus ring and is fully on screen, including inside the sideways-scrolling rows at 390 px. |
| Non-mock check | `claude -p` runs by the simulated Claude Code during screenshots and scans: **0**. The paid-API key was a dummy and nothing was sent. |

`layout.e2e.mjs` asserts, at each size:
- no sideways scrolling, and the message area is at most 35% of the screen height;
- To row → message → Send order, all on screen;
- *Everyone* is pressed and the request count is visible text;
- the five actions sit in a separate group above the composer, borderless, at most 13 px, each with its explanation;
- the help toggle is on screen and lists all five, and tapping *Final Verdict* explains why;
- answer text is 16.5 px with a line height ratio of 1.65–1.8, and *Tokens* appears only after **Details**.

A separate fresh-install test checks that the paid-API warning keeps its box.

## 4. Measurements (same mock conversation, same script)

| Size | Message area height (share of screen) | Answer text | Line height | Answer text width (first card) |
|---|---|---|---|---|
| 1440×900 | 280 px (31%) → **234 px (26%)** | 15.5 → **16.5 px** | 26.4 → **28.4 px** | 315 → **493 px** |
| 1024×700 | 280 px (40%) → **234 px (33%)** | 15.5 → **16.5 px** | 26.4 → **28.4 px** | 636 → 628 px |
| 390×844 | 361 px (43%) → **260 px (31%)** | 15.5 → **16.5 px** | 26.4 → **28.4 px** | 310 → 310 px |

At 1440×900 with the sidebar, answers are now two per row with the third full width; before, three narrow columns had about 38 characters per line.

Contrast of new or changed text (WCAG ratio; AA needs 4.5:1):

| Text | Ratio |
|---|---|
| Answer text on card | 12.96:1 |
| Whole-discussion label / counts | 6.00:1 |
| Action buttons | 8.08:1 |
| Final Verdict (gold) | 10.25:1 |
| Summary "3 requests" | 11.17:1 |
| Summary details | 5.80:1 |
| Chip included via Everyone | 10.01:1 |
| Chip not asked | 7.82:1 |
| Everyone count badge | 7.98:1 |
| Status *Finished* | 5.56:1 |
| Note bubble | 10.01:1 |

Unavailable actions are 3.48:1. They are inactive (`aria-disabled`), which WCAG 1.4.3 exempts, and axe agrees.

## 5. Screenshots

These are in `round-table-1.4.2-screenshots.zip` (delivered separately, not in the app zip):
- `before/`: 1.4.1, built from `9ca8b80`;
- `after/`: 1.4.2;
- `compare/`: side by side, 31 pairs.

Each state was captured at `desktop` 1440×900, `laptop` 1024×700 and `phone` 390×844:

| Step | State |
|---|---|
| 1 | empty |
| 2 | typing |
| 3 | round answered |
| 4 | *What do these do?* open |
| 4b | unavailable Final Verdict tapped |
| 5 | Chairman synthesis |
| 6 | Details open |
| 7 | one member picked + typing |
| 8 | @mention conflict |
| 9 | paid-API + plan + unavailable seat, non-mock (desktop and phone only) |
| 10 | unavailable chip explained, non-mock (desktop and phone only) |

The mock states come from a deterministic script in mock mode, with a fresh data folder per run. States 9–10 use a scratch server with:
- a dummy OpenAI key and the OpenAI seat set to *Paid API key*;
- the repository's simulated `claude` reporting a signed-in Max plan, used only for its status (no `-p` runs);
- Grok left off.

## 6. Reproduce

```bash
npm ci
npm run typecheck && npm test
npm run build && npm run build:webpack && npm run build
npm run test:e2e        # uses installed Google Chrome, or ROUND_TABLE_E2E_BROWSER=/path/to/chrome
```

## 7. For the auditor's attention (judgement calls)

1. **Recipient names leave the summary line.** The To row marks who will answer, from the planner's own recipients. The Send button names them (*Ask Claude*, *OpenAI asks Claude*), and screen readers hear the names with the count. On a phone the To row scrolls sideways, so some chips can be off screen; the *Everyone N* badge and the count still show.
2. **Three columns become two at 1440 px with the sidebar** (24rem minimum per answer), for line length. With the sidebar hidden, or on wider screens, three still fit.
3. **The *why unavailable* bubble overlays the top of the composer** for up to 7 s. It lets taps through and hides on blur.
4. **The help toggle is icon-only (**?**) on narrow message areas.** It has an accessible name and a tooltip, and the full *What do these do?* text appears from 52rem.

## 8. Not verified here

- Real macOS rendering with SF Pro (all screenshots use Linux DejaVu Sans, which is wider, so wrapping on a Mac should be equal or better). Safari, Firefox, and a real phone are not verified either.
- Real ChatGPT / Claude / Grok accounts. Every connection check used simulated stand-ins.
- **Still outstanding from 1.4.0:** the Claude sign-in hand-off from Claude Code to Round Table on a real Mac. That code is unchanged in this release.
