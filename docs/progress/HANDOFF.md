# HANDOFF — 2026-12-22 15:03 IST (M3a BUILD 2 = Wave 1 DONE; `m3a/integration` = `3701a3d`, CI on #20: green)
Reason for stopping: phase done (BUILD 2). Max plan, about 15% of the 5-hour window used.

## Where we are (verified this chat)
- **`m3a/integration` = `m3a/w1-merge` = `3701a3d` (pushed).** Merged in order: C3 `513783e`, C1 `a750611`, C2 `4adc136`,
  C5 `aa20ea5`, with the lead edits owed at the merges.
- **Full serial `pnpm verify` on `3701a3d`: exit 0** (7 min): scripts 3,260 passed / 2 skipped (the same 2 as before), api 1,046,
  jobs 1,001, edge 739, shared 2,656, recruiter 1,303, candidate 360; test:rls OK (72 files; catalog 172 = floor 172; rls
  5,362 = floor 5,362; db-types current); jobs real-database tests 104 passed; build OK.
- Linux CI on TraceHiring/TraceHiring#20 (draft, never merge) for `3701a3d`: run 51017927517, green.
- **Overdue dependency fixes done:** `m1/integration` (`5a1bff4`, `fbe711d`), `m2/integration` `ad66a37`, merged into m3a
  (`714c0e3`): cross-spawn 7.1.1, minimatch 11.0.10, and two new advisories fixed on the way (vite 8.3.8, semver 6.3.2 and
  7.8.6). The four expired ignores are gone; only the braces one stays. CI green on #14, #16 and #20 with them.
- Stream tips (pushed): C1 `4b0ca83`, C2 `5cc0795`, C3 `9f2d0dc`, C5 `0e7b4f8`. `m3b/spec` `f9f5b6f`, `d1/integration`
  `2055494`, `trace/main` `da5380d`: untouched.

## Done this session (verified)
- C1 fix round (13 commits, `0e2ca4f`..`d30cee6`): every Medium and Low. Fresh Opus re-review: PASS WITH FINDINGS (2 Low); N-1
  fixed test-first in `4b0ca83`, N-2 accepted and recorded (W1-19).
- C3 and C2 confirming re-reviews: PASS WITH FINDINGS; C2's test gaps fixed (`6ed69a5`, `5cc0795`) before its merge.
- Gateway SQL on real Postgres as `trace_candidate` (`3e8f12a`, `07331e3`): 37 new pgTAP cases, a snapshot and two drift tests;
  database-reviewer PASS WITH FINDINGS, all fixed.
- Spec rulings W1-10 to W1-19 (`specs/m3a-session-authority.md` §1.8, on `m3a/integration`).
- BUILD 3 pre-flight for C4 saved: `docs/progress/m3a-wave2-preflight.md` (on `m3a/integration`).

## In flight
- Nothing: no agent or writer is running, every worktree used is clean.

## Next step (in order)
1. **M3a BUILD 3 = Wave 2** in a fresh chat: the prompt at the end of this file. C5 is already merged, so Wave 2 is the
   sweep-marks migration (W1-14), the lead items of the pre-flight and C4 (candidate app).
2. Then M3a BUILD 4 (E2E and chaos), REVIEW, FIX, CLOSE.
3. **M3b:** its spec is ready for the founder's approval. Read `docs/progress/HANDOFF-M3B.md` on `m3b/spec`. M3b BUILD starts
   only when M3a is code-complete (BUILD 4 merged).

## Open items with owners
- The close-out table at the end of `docs/progress/m3a-wave1-review-findings.md` (on `m3a/integration`): sweep memory (Medium,
  BUILD 3, before any staging or real drive), `consents_guard` lock, `reason` log field, the runbook line for W1-19, and what was
  not checked (the lazy upgrade on a real SQLite object, two concurrent consents, postgres.js and Hyperdrive).

## Open questions for the founder (none blocks BUILD 3)
- F-M3b-1 to F-M3b-12: new open rows in `FOUNDER-QUEUE.md`, each with its default.
- F-M3a-1 to F-M3a-6: defaults stand (M3a spec); Workers Paid not enabled.

## Paused: D1
- D1 is paused, not closed; its Next step is on `d1/integration` (`docs/progress/HANDOFF.md` there). No commits to
  `d1/integration` or `main`.

## Gotchas
- Pushes: a plain `git push` hangs on Git Credential Manager. Use
  `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace <branches>`.
- commitlint runs on every commit and merge: header and body lines at most 100 characters.
- One pgTAP file runs alone in under a second through `docker exec -i supabase_db_trace psql` (steps in
  `HANDOFF-M3A-B2.md` on `m3a/integration`). The PC has about 2 GB of free RAM: nothing heavy side by side.
- Worktrees: `m3a-build2-lead-f70a2b` = `m3a/w1-merge`, `trace-m3a-build2-wave1-2db9bc` = `m3a/integration`, `m2-integration` =
  `m2/integration`, `m1-integration` = `m1/integration`. Git commands work only in the worktree the session is in.
- No staging deploy between the waves: the app and the edge must ship together (pre-flight G5).

## Verify first
`git fetch trace` · `git rev-parse --short trace/m3a/integration` (`3701a3d`) · `git status` · `docker ps` · CI on #14, #16, #20 ·
`pnpm audit` · `pnpm -s verify:fast`

## Prompt for the next chat (M3a BUILD 3)
```
Resume the Trace autopilot as the M3a lead. Task: M3a BUILD 3 (Wave 2 = C4, the candidate app), and nothing beyond it. C5 is already merged. Work with multiple agents at the same time where the files do not overlap.

READ FIRST: CLAUDE.md, docs/AUTOPILOT.md, then with `git show`: trace/m1/integration:docs/progress/HANDOFF.md (main handoff); trace/m3a/integration:docs/progress/m3a-wave2-preflight.md (the C4 pre-flight: lead items L1-L10, gaps G1-G5, risks); the close-out table at the end of trace/m3a/integration:docs/progress/m3a-wave1-review-findings.md; trace/m3a/integration:specs/m3a-session-authority.md sections 1.8 (W1-1 to W1-19), 3, 5, 7, 13.3, 13.4, 14.

VERIFY FIRST, report in 5 lines: trace tips as in HANDOFF "Where we are", CI on PRs 14, 16 and 20 of TraceHiring/TraceHiring, clean worktrees, Docker up (`docker desktop start` if down), local database at migration 20261211020000. The repo wins over any handoff; if a tip differs, find out why before changing anything. Keep the PC awake.

STEP 1, lead, on a new staging branch m3a/w2-merge cut from m3a/integration:
(a) Tests first: the sweep-memory migration of ruling W1-14 (private.sweep_marks, sweep_mark, sweep_pending) with the consents_guard FOR UPDATE change, pgTAP, db types, the workers/jobs sweep change, and the `reason` log field in queue/consumer.ts. Database-reviewer (Opus) and security-reviewer check it.
(b) The lead items C4 needs before it starts: L1 (IndexedDB in unit tests, two-week release-age rule), L2 and L3 (the two guard rulings, recorded in spec 1.8 so they are not read as weakened tests), L6, L9, L10 and the open rulings in pre-flight sections 5 and 6.
(c) Re-check the pre-flight against the merged C1 code: it was written before C1's fix round. New since then: a suspended session can answer a carry with 409 stream_closed; the app must drop that stream's buffer, not attach and carry again.

STEP 2: one Opus writer for C4 (apps/candidate/src/** except photo/**, spec 7 and 13.3) in its own worktree from m3a/w2-merge, tests first, one commit per item, with a self-contained brief. L4, L5, L7 and L8 (`n` and `nonce` required, edge `undefined` branch removed, fixtures, e2e types) land as one lead commit together with the C4 merge, so no commit has a required `n` and an app that omits it.

STEP 3: Opus first reviews of C4 (spec and security), fixes tests first, one fresh confirming re-review. Then merge, the affected package tests, jobs database tests, test:rls with raised floors, local e2e (scripts/e2e-local.mjs), one full serial pnpm verify, fast-forward m3a/integration, push, CI green on PR 20.

DONE WHEN: C4 and the sweep migration are merged, every finding is fixed or recorded with an owner, full verify and Linux CI are green, and m3a/integration equals m3a/w2-merge. Do not start BUILD 4.

AGENT RULES: at most 4 writers and 6 reviewers at once. If two agents need the same file, the lead edits it. An agent writes only in the worktree the lead was in at launch: EnterWorktree there, launch a fresh agent, then return. Give each agent exact files, spec rows and what done looks like. Check its diff and re-run its tests before believing its report. Only the lead runs supabase, db reset, test:rls, gen types and pnpm verify. Nothing heavy beside the full verify.

RULES (never break): CLAUDE.md rules 1-9. If something touching them is unclear: add a FOUNDER-QUEUE row, leave that part out, keep working. Never weaken or skip a test. D1 stays paused: no commits to d1/integration or main. No staging dispatch, no production, no Workers Paid. Never force-push, rewrite pushed history, or move or delete branches, tags or worktrees. Never use --no-verify. Never read .env* or secrets. Never merge Dependabot PRs or PRs 14, 16 and 20. The repo is public: no secrets or personal data. Conventional commits (header and body lines at most 100 characters), committed at every green step. Plain pushes of m1/integration, m2/integration, m3a/integration, m3a/w2-merge and the stream branches are approved (use the gh credential command in HANDOFF; a plain push hangs). Usage: work to 95% of the 5-hour window; start no new agent after 90%.

WRAP-UP: trace-handoff on m1/integration (HANDOFF, LOG row, RESUME-PROMPT line), scripts/backup.sh, the gitleaks scan, plain pushes, and print the prompt for M3a BUILD 4 (E2E and chaos).
```
