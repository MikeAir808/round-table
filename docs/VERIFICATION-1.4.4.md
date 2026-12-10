# Round Table 1.4.4: verification record (maintenance release)

1.4.4 is the 1.4.3 source (commit `2683ba6`) with one dependency-security fix. `source-map-js` goes from **1.2.1** to **1.2.2** for GHSA-68fv-2mgg-jv7q / CVE-2026-93749. No layout or app behaviour changes.

All results below come from running the requested commands on a **clean extract of the final `round-table-1.4.4.zip`**, in an isolated temporary folder, on 2026-10-06. Environment:
- Linux x86_64, Node v22.22.2, npm 10.9.7;
- browser tests in Chromium 141.0.7390.37 (Playwright's build), selected with `ROUND_TABLE_E2E_BROWSER` because this machine has no Google Chrome.

No real account, API key or model request was used, and nobody was signed in or out. Nothing was pushed. The user's own running 1.4.3 app is on their Mac and was not touched.

## 1. The advisory

| Source | What it says |
|---|---|
| `npm audit` on unmodified 1.4.3 (registry advisory feed) | **High.** *source-map-js allows event-loop denial of service through indexed source-map section offsets*, `https://github.com/advisories/GHSA-68fv-2mgg-jv7q`, CWE-1284, CVSS 3.1 7.5 (AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H). Vulnerable range **`>=1.0.0 <1.2.2`**. Installed node: `node_modules/source-map-js` (1.2.1). |
| GitHub advisory web page (fetched 2026-10-06) | Title *"source-map-js through 1.2.1 fails to validate the per-section offset line value in indexed source maps"*, CVE-2026-93749, published 18 Sep 2026, CVSS 8.7. As fetched, the page was marked **Unreviewed**, with *Affected versions* and *Patched versions* shown as "Unknown" and no package assigned. That differs from the registry feed above; this record relies on the feed, which is what `npm audit` uses. |
| `source-map-js` 1.2.2 on npm | Published 2026-09-30. Tarball integrity `sha512-KGj/8Y43x35aZVDtt+J4mK1hoLGHULMYfSkODJNQjNDC3oW1PqPoxMwo0pLUsWM/UEGzON/NxeHywEfNXNP3Vw==`, gitHead `0a1d334f`. |

**What 1.2.2 changes**, from a diff of the published 1.2.1 and 1.2.2 packages:

| File | Change |
|---|---|
| `lib/source-map-consumer.js` | Section offsets must be non-negative safe integers. `offset.line`, including nested sections, is capped at 10,000,000. The comment cites CVE-2026-93749. |
| `lib/source-node.js` | Stops adding empty lines once the generated code is exhausted. |
| `lib/source-map-generator.js` | Builds large line gaps with `';'.repeat(n)` instead of one append per line. The comment cites CVE-2026-93749. |
| `lib/quick-sort.js` | Falls back when `new Function` is blocked. |
| `package.json` | Only the version changes. |

There are no new dependencies and no install scripts.

## 2. Exact changes (`git diff 2683ba6 5d32bd3` plus this file)

| File | Change |
|---|---|
| `package-lock.json` | The single `node_modules/source-map-js` entry: `version` 1.2.1 → 1.2.2, plus its `resolved` URL and `integrity` (below). The root `version` 1.4.3 → 1.4.4 (two lines). Nothing else. |
| `package.json` | `version` 1.4.3 → 1.4.4. Dependencies, scripts (including `start: next start -H 127.0.0.1`) and engines are unchanged. |
| `src/lib/connections/grok-build.ts` | The client version string Round Table reports to Grok Build: `'1.4.3'` → `'1.4.4'`. This is the only source-code change. |
| `README.md` | 1.4.4 release note. |
| `SETUP-MAC.md` | Title, zip and folder names → 1.4.4. Rewritten upgrade section (see section 6). The 1.2 upgrade step now says to copy (⌥-drag) the data folder with the old app stopped. |
| `VERIFICATION-1.4.4.md` | This file. |

The `package-lock.json` hunk:

```diff
     "node_modules/source-map-js": {
-      "version": "1.2.1",
-      "resolved": "https://registry.npmjs.org/source-map-js/-/source-map-js-1.2.1.tgz",
-      "integrity": "sha512-UXWMKhLOwVKb728IUtQPXxfYU+usdybtUrK/8uGE8CQMvrhOpwvzDBwj0QhSL7MQc7vIsISBG8VQ8+IDQxpfQA==",
+      "version": "1.2.2",
+      "resolved": "https://registry.npmjs.org/source-map-js/-/source-map-js-1.2.2.tgz",
+      "integrity": "sha512-KGj/8Y43x35aZVDtt+J4mK1hoLGHULMYfSkODJNQjNDC3oW1PqPoxMwo0pLUsWM/UEGzON/NxeHywEfNXNP3Vw==",
```

**How the change was made:**
- The lock entry was changed with `npm update source-map-js`. That produced exactly that hunk and reported "changed 1 package". `npm audit fix` was not used, with or without `--force`.
- There is **no `overrides` entry**, because none is needed. 1.4.3 had a single, deduplicated copy of `source-map-js`, and all three packages that depend on it already accept `^1.2.1`, which includes 1.2.2:
  - `@tailwindcss/node@4.3.3`;
  - `postcss@8.5.28`, via `@tailwindcss/postcss`;
  - `postcss@8.5.23`, via `next@16.3.6`.

## 3. Resolved dependency tree

`npm ls source-map-js --all` before (1.4.3, `npm ci`):

```
+-- @tailwindcss/postcss@4.3.3
| +-- @tailwindcss/node@4.3.3
| | `-- source-map-js@1.2.1
| `-- postcss@8.5.28
|   `-- source-map-js@1.2.1 deduped
`-- next@16.3.6
  `-- postcss@8.5.23
    `-- source-map-js@1.2.1 deduped
```

After (clean extract of the 1.4.4 ZIP, `npm ci`; exit 0):

```
round-table@1.4.4
+-- @tailwindcss/postcss@4.3.3
| +-- @tailwindcss/node@4.3.3
| | `-- source-map-js@1.2.2
| `-- postcss@8.5.28
|   `-- source-map-js@1.2.2 deduped
`-- next@16.3.6
  `-- postcss@8.5.23
    `-- source-map-js@1.2.2 deduped
```

A file-system search of the installed tree (`find node_modules -type d -name source-map-js`) finds exactly one `source-map-js` package: `node_modules/source-map-js`, version 1.2.2. **No vulnerable copy remains.**

## 4. Audit results

| | 1.4.3 (before) | 1.4.4 (clean ZIP install) |
|---|---|---|
| `npm audit --json` exit code | 1 | **0** |
| Vulnerabilities (info / low / moderate / high / critical) | 0 / 0 / 0 / **1** / 0 | **0 / 0 / 0 / 0 / 0** |
| GHSA-68fv-2mgg-jv7q present | yes (`source-map-js`, range `>=1.0.0 <1.2.2`) | **no** (`"vulnerabilities": {}`) |
| Dependencies counted | — | prod 122, dev 125, optional 114, peer 31, total 284 |

`npm ci` also printed "found 0 vulnerabilities".

## 5. Test results (clean extract of the final ZIP)

| # | Command | Exit | Result |
|---|---|---|---|
| 1 | `npm ci` | 0 | **Passed.** Installed from the lockfile. |
| 2 | `npm ls source-map-js --all` | 0 | **Passed.** Only `source-map-js@1.2.2` (section 3). |
| 3 | `npm audit --json` | 0 | **Passed.** 0 vulnerabilities (section 4). |
| 4 | `npm test` | 0 | **Passed.** 15 files, **256 / 256** tests. |
| 5 | `npm run typecheck` | 0 | **Passed.** `tsc --noEmit`, no errors. |
| 6 | `npm run build` (Turbopack) | 0 | **Passed.** Compiled successfully. |
| 7 | `npm run build:webpack` | 0 | **Passed.** Compiled successfully. |
| 8 | `npm run test:e2e` | 0 | **Passed.** **42 / 42**, 0 failed, 0 skipped, 0 cancelled. This ran on the build from step 7. |
| extra | `npm run build`, then `npm run test:e2e` again | 0 / 0 | **Passed.** 42 / 42 on the default Turbopack build. |

**What the 42 browser tests cover:**
- `dialogs.e2e.mjs` (12): the Sessions and Council settings modal dialogs.
- `layout.e2e.mjs` (16): message area, whole-discussion group and answer typography at 1440, 1024 and 390 px, plus the paid-API warning.
- `council-bar.e2e.mjs` (14): keyboard explanations, Escape, and the help control at 390 and 1024 px.

**Isolation of the browser tests:**
- Each test server runs on a free `127.0.0.1` port with a throwaway data folder, deleted afterwards (0 left over).
- Simulated answers (mock mode), or a fresh install whose `claude` and `grok` paths don't exist and whose OpenAI address is a closed local port.
- One test saves a dummy OpenAI key in its throwaway data folder and sends nothing.
- Provider API-key variables were unset for every command.

**Failed:** none. **Environment-blocked:** none of the requested commands. One environment note: `test:e2e` defaults to the installed Google Chrome. This machine has none, so Playwright's Chromium 141 build was supplied with `ROUND_TABLE_E2E_BROWSER`. That substitutes the browser; no check was blocked.

**Warnings seen:** only Node's known `ExperimentalWarning: SQLite is an experimental feature`, which predates this release and is noted in the README.

**No behaviour change**, on two grounds:
- The only source change is the Grok Build client version string.
- The same 256 unit tests and 42 browser tests that pass on 1.4.3 pass unchanged on 1.4.4. They cover layout, keyboard, dialogs, routing, billing guards and sign-in.

## 6. Setup guide

`SETUP-MAC.md` now upgrades in two phases, so the existing app stays as the fallback:

1. **Prepare 1.4.4 while the current app keeps running.** Unzip next to the current folder (never inside it or over it). Run `npm install` and `npm run build` in a separate Terminal window. Optionally check `npm ls source-map-js`.
2. **With the old app stopped, move over:**
   - wait until no answer is still arriving, press Control + C, and wait for the prompt;
   - back up `data`;
   - **copy, not move**, the `data` folder into the new folder with ⌥-drag or Copy/Paste Item. The guide explains that the database's `-wal`/`-shm` companions make a copy reliable only while the app is stopped;
   - start 1.4.4.

   Only one Round Table should run at a time, because both use `127.0.0.1:3000`.

The *Going back* step restarts the old folder, whose own `data` folder is untouched.

## 7. ZIP contents

`round-table-1.4.4.zip` is made with `git archive` from the release commit, and its file list was checked for excluded content (log `0-zip-contents.txt`). It contains source, tests, docs, `package.json`, `package-lock.json`, `.env.example` (empty placeholders only) and `data/.gitkeep`.

It does **not** contain:
- `node_modules`, `.next`, or any build output;
- Git history (`.git`);
- conversations or databases, credentials, `secrets.json`, `.env.local`, or logs.

A secret-pattern scan finds only the deliberately fake test strings, such as `sk-ant-api03-MUST-NOT-BE-USED-…`.

## 8. Other findings (reported only; not changed in this release)

1. **Bundled copies of Mozilla's `source-map`.** These have similar indexed-map code without the new bound (`MAX_SECTION_OFFSET_LINE` is absent):
   - Next.js 16.3.6 vendors `next/dist/compiled/source-map` and `next/dist/compiled/source-map08`;
   - `styled-jsx` 5.1.6 bundles a copy in `dist/babel/index.js`.

   These are **not** `source-map-js`. The advisory doesn't name them, and `npm audit` doesn't flag them. Changing them would need Next.js or styled-jsx upgrades, which are outside this patch. They are build and development tooling, and Round Table's server listens on `127.0.0.1` only.
2. **The advisory metadata differs between sources**, as section 1 describes. The npm audit feed gives a precise fixed version (1.2.2), matching the brief.
3. **No other audit findings:** `npm audit` reports 0 vulnerabilities of any severity.

## 9. Limitations

- Verified on Linux with Node 22.22.2 and npm 10.9.7, not on the user's Mac.
  - `npm install` (in the guide) and `npm ci` (used here) both install `source-map-js@1.2.2` from the committed lockfile.
  - Only a Node or npm version that rewrote the lockfile could differ, and the guide's optional `npm ls source-map-js` check shows the result.
- The browser tests used Chromium 141, not Safari or a real phone.
- Still outstanding from 1.4.0, and unchanged here: the Claude sign-in hand-off on a real Mac.
