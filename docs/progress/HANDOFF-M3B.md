# HANDOFF: M3b, Waves 1 and 2 built and merged, Wave 3 is next (chat "M3b lead", 2026-12-23, 13:30 IST)

Kept current on `m3b/integration` by the M3b lead. The repo wins over this file. Coordination: the chat "Trace M8 closed beta supervisor"
(session `local_907943da-345d-4623-878b-bf6e5b6e23c5`) coordinates all chats; report to it with commit and CI run id.

## Where we are
- Phase **BUILD**. Wave 0, **Wave 1** (D1 edge, D2 api, D3 jobs; closed at `84b5ec28`) and **Wave 2** (D4 edge link, portal, photo; D5 recruiter) are
  merged into `m3b/integration`; `main` with the staging ids (`b87dc941`) is merged in. Draft pull request TraceHiring/TraceHiring#21 is never merged.
- The owed items are done: OPEN-M3a-3 (`8e40530d`), REV-17 (`270a35e7`, `84b5ec28`), REV-18 (`59151bb5`). REV-21, the closed test page, is built
  (`d5166304`, `4533fb20`); real phones are left (DC-M3b-8).
- **Wave 2 state:** see "Wave 2 closing checks" below. If a line there says "open", finish it first.

## Wave 2 closing checks (on `c24ed2f5`, code tip)
| Check | State |
| --- | --- |
| First reviews, fix rounds, confirming re-reviews of the merged result | done, no Blocking or High open; every finding has an outcome in `m3b-wave2-review-findings.md` |
| Short check of the last three fixes (`91f73c74`, `4533fb20`, `a247641b`) | open, running |
| Full serial `pnpm verify` | open, running. Green on `e7649f46` (14,054 unit tests, 6,387 pgTAP assertions, jobs db-tests) |
| Linux CI with `e2e-local` | open, running. Green on `e7649f46`: run 51275772634, 43 browser tests passed, 2 skipped |

## Read next
| File | What |
| --- | --- |
| `docs/progress/m3b-wave3-preflight.md` | the lead's part L1 to L7, what every status and withdrawal answer means, easy to miss |
| `docs/progress/m3b-wave3-briefs/` | the briefs of D6 and D7; with them the two `common.md` of Waves 1 and 2 |
| `docs/progress/m3b-wave2-preflight.md` | rulings W2-1 to W2-15, what M4 to M8 inherit |
| `docs/progress/m3b-wave1-preflight.md` §7 | rulings W1-1 to W1-22 |
| `docs/progress/m3b-wave2-review-findings.md`, `m3b-wave1-review-findings.md` | findings with their outcomes |
| `specs/m3b-candidate-experience.md` §1.9, §1.10, §3, §4, §13.3, §14 | founder answers, rulings, flow, screens, acceptance tests |

## Next steps
1. Close Wave 2 if a check above is still open, and report it.
2. **Wave 3, the lead's part** (L1 to L7), tests first, one commit each, on `m3b/integration` or a short branch. Its own security and spec review
   before D6 and D7 start, because both build on it. Then verify and CI.
3. **D6 and D7** side by side (Opus writers). First reviews by fresh Opus reviewers (spec, security; for D7 rule 8, buffer and upload in
   depth), one fix round, merge, a confirming re-review of the merged result, full verify, Linux CI.
4. **BUILD 5:** `e2e/tests/m3b-*.spec.ts`, the measurements (AT-M3b-01), axe and keyboard runs, the phone (DC-M3b-3, DC-M3b-8), REV-10
   (coverage of session authority, scoring and RLS; no tool exists yet, the edge needs Istanbul because it runs in workerd), the draft of
   `docs/milestones/M3b-summary.md`. A fresh chat does the REVIEW; the M3b lead does the FIX round.
5. Before the first staging deploy of M3b: a grievance contact for every org that exists there. No deploy before Wave 3 is merged.

## Slots and limits (supervisor, 2026-12-23)
M3b holds the shared local database, the one full-verify slot and the scratch server `m3b_jobs`. `m3b_api` is not needed; another session started
it. Up to 6 reviewers at once; at most 2 code writers while less than 3 GB of memory is free, 1 beside a full verify, 3 above 3 GB; the lead
counts as a writer while it writes code. The founder resets the weekly limit when it reaches 100 %: no reason to hold back. Commit and push after
every finished step. Start no new agent at 90 % of the 5-hour limit. Hand over at 80 % of the context.
M3b owns `supabase/**`, `packages/shared/**`, `packages/db-types/**`, the lockfile, `e2e/**`, `scripts/**`. Tell the supervisor before M3b adds a
Hyperdrive binding (`PENDING_BINDINGS` is empty, a binding without an id fails a test).

## Gotchas
- Push: `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace m3b/integration`. Without the helper git waits
  for a password for ever, also with `--dry-run`.
- Every push of the branch runs CI with `e2e-local` through the draft pull request; no dispatch is needed.
- **Look at the test result before you commit.** `8b22b891` went out red because the commit was chained to the run.
- `pnpm verify` runs no browser test: a green verify with a red `e2e-local` happened twice in one day (a query key, a changed clock).
- Git commands work only in the session's own worktree. A fix writer branches from the stream's branch (`m3b/d4-fix`), because that one is checked
  out in the first writer's worktree; the lead merges and pushes.
- Scratch database, from the repo root only: `node docs/progress/m3b-wave0-drafts/scratch.mjs reset jobs`, then in `workers/jobs`
  `JOBS_TEST_DB_URL="postgresql://postgres:scratch@127.0.0.1:54401/work" npx vitest run -c vitest.db.config.ts`.
- `pnpm install --frozen-lockfile` in a new worktree can stop at `lefthook install`; the second try works.
- Reviewers' copies in the temp folder have `node_modules` that are links into this checkout: never delete them with a tool that follows links.
- The guards of the recruiter app refuse the word "notice" in labels and routes: it is kept for the message about a confirmed flag (M6).
- An org's seeded default rubric cannot be graded (`quality_bad_rubric`); M5 fixes it. Not for a test that expects a score.
- Commit headers and body lines at most 100 characters. The repo is public: how to break something goes to the shared notes folder, not here.

## Prompt for the next chat (M3b lead, Wave 3)
```
Resume Trace as the M3b lead. Work in the worktree that has m3b/integration checked out (.claude/worktrees/strange-engelbart-c688d2, entered with
EnterWorktree); push only m3b/*, plain pushes.

READ FIRST: CLAUDE.md; docs/AUTOPILOT.md; docs/progress/HANDOFF-M3B.md (all of it); docs/progress/m3b-wave3-preflight.md;
docs/progress/m3b-wave3-briefs/; docs/progress/m3b-wave2-preflight.md; docs/progress/m3b-wave1-preflight.md section 7;
specs/m3b-candidate-experience.md sections 1.9, 1.10, 1.4, 3, 4, 9, 13.3, 14. The repo wins over any handoff.

VERIFY FIRST: git fetch trace; the tip of trace/m3b/integration, a clean tree, the CI runs of that tip. Introduce yourself to the supervisor chat
named in the handoff.

TASK: finish what the handoff marks as open for Wave 2 and report it closed. Then Wave 3: the lead's candidate files L1 to L7 with their own
review, then D6 (lobby, help, status) and D7 (voice, practice, device check, test screen) side by side to "merged, re-reviewed, full verify
green, Linux CI green with e2e-local". Then BUILD 5 if your context allows; otherwise hand over.

RULES: CLAUDE.md rules 1 to 9; if one is unclear, write a FOUNDER-QUEUE row, leave that part out, go on. Tests first; never weaken or skip one. No
merge into main, no staging dispatch, no production, no paid plan. Never force-push, never --no-verify, never read .env* or secrets, never move
or delete branches, tags or worktrees. The repo is public. Commit and push after every finished step. Hand over at 80 % of the context.
```
