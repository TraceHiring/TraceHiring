# HANDOFF — 2026-12-22 17:25 IST (M3a BUILD 3 = Wave 2 DONE; `m3a/integration` = `83f42a1`, CI on #20: green)
Reason for stopping: phase done (BUILD 3). Max plan; about 70% of one 5-hour window used, which has since reset.

## Where we are (verified this chat)
- **`m3a/integration` = `m3a/w2-merge` = `83f42a1` (pushed).** Merged: the sweep-memory migration and C4 (`c3b42b9`), built by two
  writers (founder, 2026-12-22): `m3a/c4-buffer` `eb8636b` (encrypted buffer, recovery) and `m3a/c4-app` `a8c6124` (screens).
- **Full serial `pnpm verify` on `83f42a1`: exit 0** (about 7 min): scripts 3,260 passed / 2 skipped (the same 2), api 1,046, jobs
  1,027, edge 749, shared 2,656, recruiter 1,303, candidate 656; test:rls OK (72 files; catalog 172; rls 5,408 = floor 5,408;
  jobs real-database tests and db-types included); build OK, candidate initial JS 93.4 kB gzip (budget 150).
- Local e2e on the same code: 30 passed, the usual 2 skipped (149 s).
- Linux CI on TraceHiring/TraceHiring#20 (draft, never merge) for `83f42a1`: run 51049455338, green.
- `m1/integration` (this branch), `m2/integration` `ad66a37`, `m3b/spec` `f9f5b6f`, `d1/integration` `2055494`, `trace/main`
  `da5380d`: no product change.

## Done this session (verified)
- Migration `20261222090000_m3a_sweep_marks.sql` (W1-14): `private.sweep_marks`, `sweep_mark`, `sweep_pending`; a candidate's
  consent locks `FOR UPDATE`; the jobs sweep marks every 10 sessions; the log field for a stage code is `failure` (the logger
  redacts `reason`). Database and security reviews PASS WITH FINDINGS, fixed.
- C4: offline buffer, recovery, pause, on-hold screen; `n`, `nonce`, `ackStreamId`, `connectivity` required (W2-4).
- Edge: `stream_closed` names its stream (W2-6), a misaddressed tail is `suspended` (W2-7), a carried edit never changes an answer
  its page never showed (W2-15), a held signal no longer anchors a stream (W1-17 amended).
- Reviews: first reviews of both halves (three BLOCKs), fix rounds, two fresh re-reviews of the merged wave (security BLOCK on two
  W2-17 leftovers, spec PASS WITH FINDINGS); all findings fixed test first or recorded with an owner in
  `docs/progress/m3a-wave2-review-findings.md` (on `m3a/integration`).
- Spec rulings W2-1 to W2-20 (`specs/m3a-session-authority.md` §1.8).

## In flight
- Nothing: no agent or writer is running, every worktree used is clean.

## Next step (in order)
1. **M3a BUILD 4 (E2E and chaos)** in a fresh chat: the prompt at the end of this file.
2. Then M3a REVIEW, FIX, CLOSE. **M3b BUILD** starts only when M3a is code-complete (BUILD 4 merged) and its spec is approved.

## Open items with owners
- **Rule 5 hole on `d1`, `m1` and `m2` (High, W2-17):** there a stored session still wins over another candidate's link in the same
  tab. Fixed on `m3a` only; closes with the M3a merge. No real candidate before then (M8 gate). Owner: lead.
- BUILD 4: a real-browser case for the back/forward cache; two concurrent consents; the lazy upgrade on a real SQLite object; the
  `session.mirror_failed` runbook line and alert (W1-19). F-M3a-4 (staging): postgres.js and Hyperdrive.
- M3a REVIEW: commits `15f5e68` and `83f42a1` (fixes of the last re-reviews) were checked by the lead only, not by a reviewer.

## Open questions for the founder (none blocks BUILD 4)
- **F-M3a-7 (new):** the wording of the rules line about the timer and lost connections. F-M3b-1 to 12 and F-M3a-1 to 6: defaults.

## Paused: D1
- D1 is paused, not closed; its Next step is on `d1/integration` (`docs/progress/HANDOFF.md` there). No commits to
  `d1/integration` or `main`.

## Gotchas
- Pushes: a plain `git push` hangs on Git Credential Manager. Use
  `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace <branches>`.
- commitlint runs on every commit and merge: a conventional header (`chore(m3a): merge …`), lines at most 100 characters.
- One pgTAP file runs alone in under a second: `docker exec -i supabase_db_trace psql` with `begin; create extension pgtap with
  schema extensions;` in front. The bodies in `m3a-wave0-drafts/pgtap` are current for `rls_m3a_sweep` only; edit the others in
  `supabase/tests` directly.
- Three or four vitest runs side by side are fine on this PC (3 GB free); nothing beside the full verify.
- Worktrees: `m3a-build2-lead-f70a2b` = `m3a/w2-merge`, `trace-m3a-build2-wave1-2db9bc` = `m3a/integration`, `m3a-c4-app`,
  `m3a-c4-buffer`, `m2-integration`, `m1-integration`.
- No staging deploy between the waves: the app and the edge must ship together (pre-flight G5).

## Verify first
`git fetch trace` · `git rev-parse --short trace/m3a/integration` (`83f42a1`) · `git status` · `docker ps` · CI on #14, #16, #20 ·
`pnpm audit` · `pnpm -s verify:fast`

## Prompt for the next chat (M3a BUILD 4)
```
Resume the Trace autopilot as the M3a lead. Task: M3a BUILD 4 (E2E and chaos), and nothing beyond it. Waves 0, 1 and 2 are merged. Work with multiple agents at the same time where the files do not overlap.

READ FIRST: CLAUDE.md, docs/AUTOPILOT.md, then with `git show`: trace/m1/integration:docs/progress/HANDOFF.md (main handoff); trace/m3a/integration:docs/progress/m3a-wave2-review-findings.md and the close-out table at the end of trace/m3a/integration:docs/progress/m3a-wave1-review-findings.md (what BUILD 4 owes); trace/m3a/integration:specs/m3a-session-authority.md sections 1.8 (all W1 and W2 rows; they win), 3, 7, 9, 10 (DC-M3a-5), 13.3, 13.4, 14, 15.

VERIFY FIRST, report in 5 lines: trace tips as in HANDOFF "Where we are", CI on PRs 14, 16 and 20 of TraceHiring/TraceHiring, clean worktrees, Docker up (`docker desktop start` if down), local database at migration 20261222090000. The repo wins over any handoff; if a tip differs, find out why before changing anything. Keep the PC awake: the chaos runs are in real time (20 and 30 minutes).

STEP 1, lead, on a new staging branch m3a/b4-merge cut from m3a/integration: read e2e/support/**, scripts/e2e-local.mjs (--pg-fault-proxy) and the e2e-m3a-chaos CI job; decide the shared helpers (offline switch, typing, reading final.json, chain.ndjson and suspend.json from local R2, reading `sessions` and `session_disconnects`) and commit them first. `net.acked` in e2e/support/candidate-ui.ts is no proof of storage: it ignores `origin` and `refusedSeqs`. Closing a Playwright context discards IndexedDB: close the page, or use a persistent context.

STEP 2: the specs of section 14, tests only, split over at most 4 writers by file: m3a-chaos-network (AT-M3a-01), m3a-chaos-postgres (AT-M3a-13), m3a-power-cut (AT-M3a-02, both variants), m3a-second-device (AT-M3a-14, 18), m3a-deadline (AT-M3a-15). Add: the browser's back/forward cache and a second candidate in one tab (W2-17, owed as a real-browser case); storage refused; two concurrent consents against the real database; the lazy upgrade (W1-13) on a real SQLite-backed object. A product fault found on the way is fixed test first by the lead, with an Opus review of the fix.

STEP 3: the runbook line and alert for `session.mirror_failed` on a suspended session (W1-19, before any real drive); docs/milestones/M3a-summary.md draft with the deferred gates of section 15.

STEP 4: run each spec locally at least twice; the chaos project with `node scripts/e2e-local.mjs --pg-fault-proxy`; then an Opus spec-reviewer on the diff (is each AT really proven, is any assertion vacuous), fixes, the default local e2e, one full serial pnpm verify, merge, fast-forward m3a/integration, push, CI green on PR 20, and the e2e-m3a-chaos job on Linux by workflow_dispatch from m3a/integration with run_m3a_chaos only (it uses no secret and no environment).

DONE WHEN: every non-STAGING acceptance test of section 14 is green locally and on Linux, every finding is fixed or recorded with an owner, and m3a/integration equals m3a/b4-merge. Do not start M3a REVIEW, M3b or CLOSE.

AGENT RULES: at most 4 writers and 6 reviewers at once. If two agents need the same file, the lead edits it. An agent writes only in the worktree the lead was in at launch: EnterWorktree there, launch a fresh agent, then return. Give each agent exact files, spec rows and what done looks like. Check its diff and re-run its tests before believing its report. Only the lead runs supabase, db reset, test:rls, gen types, e2e-local and pnpm verify (the local stack and its ports are shared). Nothing heavy beside the full verify or a chaos run.

RULES (never break): CLAUDE.md rules 1-9. If something touching them is unclear: add a FOUNDER-QUEUE row, leave that part out, keep working. Never weaken or skip a test. D1 stays paused: no commits to d1/integration or main. No staging dispatch (deploy_staging and e2e_staging stay off), no production, no Workers Paid. Never force-push, rewrite pushed history, or move or delete branches, tags or worktrees. Never use --no-verify. Never read .env* or secrets. Never merge Dependabot PRs or PRs 14, 16 and 20. The repo is public: no secrets or personal data. Conventional commits (header and body lines at most 100 characters), committed at every green step. Plain pushes of m1/integration, m2/integration, m3a/integration, m3a/b4-merge and the stream branches are approved (use the gh credential command in HANDOFF; a plain push hangs). Usage: work to 95% of the 5-hour window; start no new agent after 90%.

WRAP-UP: trace-handoff on m1/integration (HANDOFF, LOG row, RESUME-PROMPT line), scripts/backup.sh, the gitleaks scan, plain pushes, and print the prompt for M3a REVIEW (fresh chat, trace-milestone-review skill, the M3a row).
```
