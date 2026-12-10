# Round Table 1.4.3: verification record

1.4.3 is a focused follow-up to 1.4.2 (commit `64e1043`). It fixes two independently reproduced issues in the whole-discussion row (`src/components/CouncilBar.tsx`).

All checks ran on 2026-10-06 in a Linux sandbox with Chromium 141.0.7390.37 (Playwright 1.56) and axe-core 4.13.0. No real account or API key was used, nothing was signed in or out, and no model request was made. The one non-mock scan used a dummy OpenAI key, and the simulated `claude` recorded **0** `claude -p` runs.

## 1. The two issues and the fixes

### Issue 1: keyboard explanations

The reported problems:
- explanations shown on keyboard focus overlapped the recipient (To) row;
- Escape did not dismiss them;
- a 7-second timer removed them while focus remained.

| Before (1.4.2) | After (1.4.3) |
|---|---|
| The bubble was `position: absolute; top: 100%` under the row, so it covered the To row. | The bubble is pinned just **above** the action row. It is `position: fixed`, and is rendered at page level through a portal because the message area clips and contains its children. Its position is measured from the row and updated on resize and scroll. It sits over the end of the conversation, never over the recipients. It is still pointer-transparent and pushes nothing. |
| One 7 s timer for every explanation. | Each explanation has a source. **`focus`**: shown while the action has keyboard focus. It stays until focus leaves, and it has no timer. Pressing Enter or Space on a keyboard-focused unavailable action also counts as `focus`. **`tap`**: a mouse or touch press on an unavailable action. It keeps the 7 s fade, because a tap may leave no focus to lose (touch, Safari). |
| Escape did nothing. | `keydown` on the section: when an explanation is shown, **Escape** hides it and stops the key there (`preventDefault` and `stopPropagation`). Focus is not moved and no action runs. With no explanation showing, Escape is not intercepted. |

Screen readers: the text is announced by a screen-reader-only `aria-live` paragraph inside the section. The visible bubble is the same text marked `aria-hidden`, so nothing is read twice. Each action keeps its `aria-describedby` explanation.

### Issue 2: "What do these do?" scrolled away at 390 px

| Before (1.4.2) | After (1.4.3) |
|---|---|
| At narrow widths the label, the **?** toggle and the actions were all in one sideways-scrolling row. Focusing *Final Verdict* scrolled the **?** off screen. | The row has three parts: a fixed group (*Whole discussion* label + **?** toggle), the **action strip** (the only part that scrolls sideways), and a fixed wide-screen *What do these do?* text button. The strip has 4 px inner padding, offset vertically, so the row height is unchanged. That padding stops the focus ring of the first and last action being clipped by the strip. |

### Unchanged

- **Visuals:** colours, sizes and text are the same, and the message area height is identical to 1.4.2 (234 px desktop and laptop, 260 px phone, same script). The only visible differences are the bubble's position and the label and **?** staying put while actions scroll.
- **Behaviour elsewhere:** request counts, routing, billing warnings, sign-ins, the database and the modal-dialog fixes are untouched. Apart from `CouncilBar.tsx`, the source diff is the version string in `grok-build.ts`.
- **Dependencies:** none added or upgraded. `package.json` changes only the version and adds `council-bar.e2e.mjs` to `test:e2e`.

## 2. Regression tests: `tests/e2e/council-bar.e2e.mjs` (14 tests)

The tests find the explanation by its **visible text** and measured size, not by test hooks, so the same file also runs against older builds.

At 1440×900 and 390×844:
1. **Above the row, not over the recipients:** a keyboard-focused *Synthesize* shows its explanation, which does not intersect the To row and ends above the action row.
2. **Stays beyond 7 seconds:** after **7.6 s** with focus on *Synthesize*, the explanation is still shown and focus has not moved.
3. **Escape:** it hides the explanation. Focus stays on *Synthesize*, the number of answers and "You started" dividers is unchanged, and nothing is running.
4. **Moving focus:** Tab shows *Debate*'s explanation, and tabbing out of the row removes it.
5. **Enter on an unavailable action:** the explanation for *Final Verdict* stays past 7.6 s while focused, then Escape hides it.
6. **Tap on an unavailable action:** a mouse press on *Final Verdict* explains itself above the row without covering the To row, then fades after 7 s.

At 390×844 and 1024×700:
7. **Help toggle stays reachable:** the *What do these do?* control is outside the sideways-scrolling strip. While the keyboard moves through all five actions to *Final Verdict*, the toggle stays fully on screen and hit-testable. Each focused action and its focus ring are fully visible, and the toggle still opens the explanations.

**Against 1.4.2** (same test file, 1.4.2 build): **13 of 14 fail**, each for the reported reason.

| Test | Reason it fails on 1.4.2 |
|---|---|
| 1, 4, 6 | "the explanation must not cover the To row" |
| 2 | "still shown after 7.6 s" |
| 3 | Escape left the *Synthesize: …* text on screen |
| 5 | the explanation faded |
| 7 at 390 px | "the toggle is outside the scrolling action strip" |

The one that passes is test 7 at 1024 px, where 1.4.2 did not scroll the row.

## 3. Results for 1.4.3

| Check | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm test` (vitest) | **256 / 256** passed |
| `npm run build:webpack`, `npm run build` | both exit 0 |
| `npm run test:e2e`, 3 consecutive runs | **42 / 42** each run: dialogs 12, layout 16, council-bar 14 |
| Same checks from a fresh install of the delivered zip | see section 5 |
| axe-core, WCAG 2.0/2.1 A + AA | **0 violations** in 12 scans:<br>• empty state<br>• conversation with round + Chairman + Details<br>• phone conversation<br>• keyboard explanation showing (desktop, phone)<br>• help open (desktop, phone)<br>• tapped-unavailable bubble (desktop, phone)<br>• chip picked + conflict (desktop, phone)<br>• non-mock paid + plan + unavailable |
| Horizontal overflow | 0 px in all 9 states checked |
| Message area height vs 1.4.2 | unchanged: 234 / 234 / 260 px |

## 4. Evidence files

These are in `round-table-1.4.3-evidence.zip`.

**Screenshots:** `before-1.4.2/`, `after-1.4.3/` and `compare/` (8 side-by-side pairs), each at desktop and phone:
- (a) keyboard explanation on *Synthesize*;
- (b) the same after 7.6 s;
- (c) after Escape;
- (d) keyboard focus on *Final Verdict*.

**`logs/`:**
- typecheck, unit tests and both builds;
- three full `test:e2e` runs;
- `council-bar-on-1.4.2.txt`;
- the axe and overflow JSON.

## 5. Reproduce

```bash
npm ci
npm run typecheck && npm test
npm run build:webpack && npm run build
npm run test:e2e        # installed Google Chrome, or ROUND_TABLE_E2E_BROWSER=/path/to/chrome
```

## 6. Notes for the auditor

- **Tap explanations still fade after 7 s.** The requirement covers keyboard-triggered explanations. A touch tap often leaves no focus that could later "leave", so without a timer a tap explanation could stay indefinitely.
- **The bubble now overlaps the end of the conversation**, not the recipients, while a whole-discussion action has keyboard focus or was just tapped. It lets clicks through.
- **Not verified here:**
  - macOS rendering with SF Pro, Safari, and a real phone;
  - real accounts;
  - the Claude sign-in hand-off on a real Mac, which is still outstanding from 1.4.0 and unchanged here.
