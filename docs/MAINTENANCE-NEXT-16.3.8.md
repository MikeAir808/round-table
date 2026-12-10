# Maintenance update: Next.js 16.3.6 → 16.3.8

A separate commit in the 1.5.0 preview.2 line (`9cffcb3`), independent of the interface and routing changes. It is also shipped as `patches/0003-nextjs-16.3.8.patch`. It was **not** applied to your installed Round Table.

## Why

On 2026-10-08, `npm audit` reported these advisories against `next` 16.0.0 – 16.3.7. Round Table 1.4.3, 1.4.4 and 1.5.0 preview.1 all lock 16.3.6. The fixed release is **16.3.8**, published to npm on 2026-09-30.

| Advisory | Feed severity | Does it reach Round Table? |
|---|---|---|
| GHSA-cjq9-62q9-8jv4, SSRF in Image Optimization | high | **Not in its current configuration.** The independent audit reports that the maintainer advisory limits this to apps that set `images.remotePatterns`. Round Table's `next.config.ts` sets no `images` options at all, and the app uses no `next/image`. The advisory page itself could not be opened from this build environment, so this rests on the audit's reading plus the configuration check here. |
| GHSA-4jqv-mc3x-m676 and GHSA-mcj8-r9mp-w47p, SSG/ISR cache poisoning | moderate | Not assessed in depth. Round Table's one page is pre-rendered once at build time and uses no ISR; the server only listens on `127.0.0.1`. |
| GHSA-f87g-xv8r-7p7x, metadata image routes | moderate | Round Table has no dynamic metadata image routes; its only icon is a static `icon.svg`. Not assessed further. |
| GHSA-3w37-wq28-93x7, Draft Mode via `use cache` | moderate | Round Table uses neither Draft Mode nor `use cache`. |
| GHSA-39w2-rjm5-chcv, development server MCP endpoint | low | Affects only `next dev` (`npm run dev`), not `npm start` or the demo. |

So the audit flag is not proof of an exploitable local app. The update is still the simple, safe step: a patch release of the same minor version.

## What changed

| File | Change |
|---|---|
| `package.json` | `"next": "^16.3.6"` → `"^16.3.8"`, so a fresh install can't fall back below the fixed release. Nothing else. |
| `package-lock.json` | Only Next.js's own packages, all 16.3.6 → 16.3.8: `next`, `@next/env` and the eight platform builds `@next/swc-*`, with their `resolved` URLs and `integrity` values, plus the root's `next` range. No other package changed version. |

`next@16.3.8` integrity, as published: `sha512-U7QEZaTini6wKrb8A8hqLLqYQyCetegKjCpJOyxk642vWoMoU1x5PyZCJFvgYgiptA8xc5j/9xYlZFO7w9Sjmw==`.

## Verification

Run on the preview.2 package in a clean extract; full logs are in the verification-logs ZIP:

- `npm ci`
- `npm audit`: **0 vulnerabilities**
- `npm ls next`: 16.3.8
- the typecheck
- both production builds (Turbopack and webpack)
- the unit tests
- the browser tests against each build
- the simulated demo

The results are in `VERIFICATION-1.5.0-preview.2.md`.

## For your installed app (later)

`patches/0003-nextjs-16.3.8.patch` changes only `package.json` and `package-lock.json`, but it is made against the preview line. It does **not** apply to 1.4.4 as it is: `git apply --check` on a clean 1.4.4 checkout fails on `package-lock.json`, whose version lines differ; the `package.json` part would apply. Your installed app would need its own lockfile change, built and tested as a 1.4.5 maintenance release, as 1.4.4 was. That was not prepared here, and nothing in your installed app was changed.
