# ADR-035: axe-core as a test tool and a self-hosted Devanagari font

- **Status:** Accepted (autopilot, 2026-12-22). Spec row `specs/m3b-candidate-experience.md` B-34 (B-5, B-33). A new library or a shipped third-party asset needs an ADR (CLAUDE.md stack rule; AUTOPILOT §4).
- **Source:** M3b BUILD Wave 0.

## Context
M3b's exit gate asks for candidate screens that axe-core finds clean, in English and Hindi, and for every candidate string in Hindi. The repo has no accessibility scanner (only `eslint-plugin-jsx-a11y`), and the candidate CSP allows fonts from the app's own origin only (`font-src 'self'`).

## Decision
1. **`@axe-core/playwright` 4.14.1** (published 2026-11-24) with **`axe-core` 4.14.1** (2026-11-16), both MPL-2.0, as dev dependencies of `e2e/` only, pinned in the pnpm catalog. They run in the browser of a test, never in a shipped bundle: `scripts/scan-dist.mjs` refuses `axe-core` in a build. The line in `e2e/package.json` and the scan rule land once chat A's M3a BUILD 4 is merged (spec §13.2).
2. **IBM Plex Sans Devanagari**, regular and semibold, SIL OFL 1.1, from `@fontsource/ibm-plex-sans-devanagari` 5.3.1, cut to U+0900-0970, U+0972, U+097D, the joiners U+200C-200D, U+20B9 and U+25CC, with all layout features and without hinting (`pyftsubset`, fontTools 4.61.1). Two WOFF2 files of 48,988 and 53,732 bytes in `apps/candidate/public/fonts/`, with the licence next to them. The licence text names no Reserved Font Name; the CSS family is our own name, `Trace Devanagari`, all the same.
3. The font is asked for only when the page is in Hindi (`html[lang='hi']`), with `font-display: swap` and system Devanagari fonts behind it. It is outside the 150 KB JavaScript budget.
4. No runtime dependency is added to the candidate app.

## Checked (2026-12-22)
All 310 distinct Hindi words of the notice, the catalog and a list of hard conjuncts have the same width with the subset as with the full font (`docs/progress/m3b-wave0-drafts/dc/run.mjs font`), and the picture was read by eye.

## Rejected alternatives, and why
- **A unit-level axe (`vitest-axe`):** needs jsdom, which the repo excludes; happy-dom breaks it.
- **Fonts from a CDN:** a third party would see each candidate's visit, and the CSP refuses it.
- **The unsubsetted font:** 157 KB for two weights, over the 120 KB limit of DC-M3b-5.
- **System fonts only:** low-end Android and older Windows draw Hindi very differently, and some conjuncts badly.
