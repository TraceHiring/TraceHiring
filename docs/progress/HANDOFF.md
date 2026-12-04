# HANDOFF — 2026-11-28 23:05 IST (M2 BUILD 3 = Wave 2 DONE and merged locally; push + CI blocked on gh auth)
> **M2 update 2026-12-05 01:00 IST (M2 BUILD 4 session, stopped at 95% of the 5-hour window):** BUILD 4 is
> **in progress**, not done. See "Where we are" M2 line, "In flight" and "Next step" 2. Open findings and decisions:
> side-session notes `build4-lead-decisions.md` and `build4-open-findings.md` (also summarised below).
Reason for stopping: the chat's task is done (HANDOFF Next step 1-3 of 2026-10-31: CI bumps, DC-M2-5, Wave 2) and
the wrap-up is due. **The `gh` token in the keyring is invalid** (`gh auth status`: "The token in keyring is
invalid"), so the last push failed ("Invalid username or token") and CI could not be read. Start from
`docs/progress/RESUME-PROMPT.md` §4 on **`m1/integration`** (worktree `.claude/worktrees/m1-integration`); M2 work is
on **`m2/integration`** (worktree `.claude/worktrees/m2-integration`). The repo wins.

## Paused: D1 (founder, 2026-10-22 paused; 2026-11-27 stays paused, not closed)
D1's remaining steps belong to a D1 chat on `d1/integration` (worktree `.claude/worktrees/d1-integration`). Nothing is
committed to `d1/integration` or `main` from M1 or M2. State on 2026-11-27 (verified with `git fetch trace`):
- **`trace/d1/integration` = `2055494`** (D1 close part 1: dependency port, gitleaks fixture fix `2cc6df5`,
  `docs/milestones/D1-summary.md`). Tag **`cp/d1-12` = `2cc6df5`**. Staging dispatch **41370292621** on `2cc6df5`:
  all green; staging serves `2cc6df5`. `trace/main` is still `da5380d`.
- **D1 waits only for founder actions** (steps in `d1/integration` `docs/milestones/D1-summary.md` §6): finish the
  staging test-user password reset, then the AT-D2 screen capture (`pnpm e2e:record` against staging serving
  `2cc6df5`; send file name, SHA-256, `recordedMs`, run id). Then its approved **CLOSE merge to `main`** (no skip-ci
  marker), in a D1 chat, with the founder's go-ahead. At the merge the founder adds `e2e-local` back to ruleset
  25633431's required checks.
- **No staging dispatch from M1/M2 without the founder's approval in chat:** a dispatch would redeploy staging away
  from `2cc6df5`, which the AT-D2 capture needs.
- M1 and M2 merge to `main` only after the D1 CLOSE and with the founder's go-ahead.
- Other D1 founder items: Workers Paid (OPEN-8a) "not yet", decide before any load test (M3a); Dependabot PRs not
  merged blind.


## Where we are (verified this chat)
- **M1 · Test authoring:** FIX done → **CLOSE founder-gated** (D1 CLOSE + go-ahead). `m1/integration` = this handoff
  commit on `9116d5c` (dependency bumps). CI on draft PR TraceHiring/TraceHiring#14 for `9116d5c`: static, rls,
  security, migrations **pass** (run 46047870437).
- **M2 · Scheduling & invites: BUILD 4 = E2E and measurement IN PROGRESS (2026-12-05).** `m2/integration` =
  **`fa78ab2`** on trace. Linux CI green on `b57672b` (run 47400902792: static, rls, security, migrations) after
  the BUILD 4 CI fixes: `a1b960f` (react-router 8.5.2, typescript-eslint 8.73.0 + `minimatch@^11` 11.0.9,
  cross-spawn ignores until 2026-12-13), `30ed5d6` (ws 8.23.0), `b57672b` (scan-dist false positive in the outbox
  adapter). CI run 47406895934 on `fa78ab2` was pending at the stop: read it first. Merged since: `m2/b4-summary`
  (summary draft, placeholders `TBD-LEAD`), m1 `5cc9f5a`, `m2/b5-paging-fix-1` (recruiter results/queue paging,
  Opus first review PASS WITH FINDINGS → fixed → re-review PASS; recruiter 1289). **Full serial `pnpm verify` and
  `test:rls` not run in BUILD 4 yet** (only verify:fast green on `a1b960f`, 328 s).
- Full serial gate on `e139b64`'s tree: typecheck 0, `pnpm lint` 0, unit tests every package green (two serial runs:
  api 875, edge 592, recruiter 1270, candidate 360, jobs 736, vendors 399, shared 2232+, …), scripts 2880 + 2 skipped,
  `pnpm test:rls` OK (64 files, catalog 153, rls **4517**, db-types current), build 0.
- **M3a SPEC done** in a parallel chat: `m3a/spec` @ `62bac6b` on trace (spec revision 3 approved by autopilot
  reviewers; `docs/progress/HANDOFF-M3A.md`; FOUNDER-QUEUE rows F-M3a-1..6 on that branch only; F-M3a-3 staging load
  test is an M3a exit-gate item). M3a BUILD starts after M2 Wave 2 is on trace and CI-green.

## Done this chat
| Commit | What |
| --- | --- |
| `cc22ab0` (m1) | "Paused: D1" updated to d1 `2055494`, `cp/d1-12` = `2cc6df5`, staging 41370292621 |
| `9116d5c` (m1) | hono 4.13.18 (5 advisories of 2026-11-12), happy-dom 21.0.4, fast-uri override 3.1.9; osv ignores deleted; minimatch ignore → 2026-12-14 |
| `2961b63` (m2) | merge m1 (lockfile rebuilt, frozen install clean) |
| `5a023c7` (m2) | DC-M2-5 measured: protect ~22 ms wall / 33-42 ms CPU per 200 rows; reveal ~14 / 22-24 ms (spec §8) |
| `c2cd9d0`, `b322147` (m2) | Wave 2 pre-flight decisions (a)-(i), amended (d); pii-crypto TextDecoder `ignoreBOM` |
| `m2/w2-merge` → `e139b64` | lead part, B6, B3, B2 merged; lead merge work `8a443fb`, `ab8f50e`, `b7838fb`, `7b67453`, `6231ccc`, `e139b64` |

## Stream branches (M2 Wave 2; all merged into m2/integration locally; do not delete)
- Lead part: `m2/w2-lead` `9f0ed3e` → `-fix-1` `3795b92` → `-fix-2` `6e85e01` → `-fix-3` `dae82bf` (database first
  review BLOCK; every finding CONFIRMED or DEFERRED in re-reviews; leftovers PASS).
- B6 candidate: `m2/b6-candidate` `089be16` → `-fix-1` `e665cdf` (re-review: 3 CONFIRMED, SEC-B6-1 server half → B2, done).
- B3 jobs: `m2/b3-jobs` `17e80fa` → `-fix-1` `5cd1644` → `-fix-2` `d4f4050` (re-review PASS).
- B2 api: `m2/b2-api` `f2bbc18` → `-fix-1` `3a7e3ba` (re-review BLOCK only on NEW-B2-1, closed by the lead in
  `ab8f50e`); confirming review of the lead merge commits: PASS WITH FINDINGS, W2M-1/3/4 fixed, W2M-2 noted.
- `m2/w2-merge` `e139b64` (merge staging branch; keep). On trace already: all stream branches above; `m2/w2-merge`
  on trace is `7b67453` (push it again).
- Wave 1 and M1 stream branches unchanged.

## In flight at handoff
- **No agent or workflow is running.** No uncommitted work in `m1-integration` or `m2-integration`. No `.claude/allow-red`.
- **Update 2026-12-04 (CI fixed):** GitHub Actions created no `ci` run after `b322147` because that run was stuck
  `queued` (a ghost: the runs list showed it, GET by id answered 404). `POST .../actions/runs/46145169472/cancel`
  cleared it; the next push (`m2/integration` `0a2f055`) started run 47397804638 at once. If runs stop again:
  `gh api "repos/TraceHiring/TraceHiring/actions/runs?status=queued"`, cancel the stuck one, push again.
- **M2 BUILD 4 session stopped at 95% (2026-12-05 ~01:00 IST).** No agent is running now. **Writer A**
  (Opus, `m2/b4-harness` in worktree `.claude/worktrees/agent-a00fd58913b0eeece`): lead decisions L1-L9 (local
  `KEY_MANAGER_DEV_KEK` per run, loadsim in the harness, `MESSAGING_LOADSIM_PROFILE=transient_only` dev-only,
  `max_concurrency: 1` on the jobs messages consumer, spec filter + `E2E_TEST_SCHEDULED`, `M2_BULK` user,
  `e2e/tests/m2-bulk-2000.spec.ts`, candidate COPY helpers). **It finished after the stop: `m2/b4-harness` =
  `bf9d256` (pushed; 711543c L3/L4, 46303a6 L1/L2/L5/L6, 248c533 AT-M2-01 spec + `e2e/support/m2-bulk.ts`, bf9d256
  L9); typecheck, lint, jobs 753, scripts tests green; NOT reviewed, NOT run against the stack.** Its risks for the
  first real run: explorer-route response parsing, pool-drawn test publish path, drive create → slots → publish
  order, throughput with `max_concurrency: 1` (batch 10, 500 claims/tick) inside 600 s, CSV slot-time matching,
  DB-vs-host clock skew, upload reaching "Invited: 2000" within 300 s. Reclaim count = invite messages with more
  than one `message.queued` audit row (or queued_at ≠ first one); duplicate-send count = extra delivery events per
  message + loadsim `message_events_unmatched` rows; Queue ops = claimed + reclaims + sum(attempts) + delivered
  (lower bound).
- **W2M-2** (`m2/w2m2-drift` `616dcc0`, pushed, NOT merged): Opus database first review PASS WITH FINDINGS
  (W2D-1..3 Medium, W2D-4/5 Low, W2D-6 Nit), fix round owed (Opus writer, tests first) + re-review, then merge:
  W2D-1 `notCopied` in `sql-statements.snapshot.json` is an open escape hatch (freeze its keys, store and compare its
  text, correct the reasons, log owed cases for markStarted/moveStatus/declareAdult/insertConsent); W2D-2
  `scripts/test/api-sql-drift.test.mjs` links cases only by label (fail on unparsable labels and on a statement head
  without its label); W2D-3 cross-org "denied" cases (pgTAP :549, :556, :575) never reach RLS (bind org B + bi1
  under api(A), expect 0 rows, prove red by altering the UPDATE policy in the transaction); W2D-4 parameter order
  unchecked (fake-tx tests); W2D-5 thin resolve/markExpired cases; W2D-6 pgTAP header names the wrong file.
- The local Supabase stack (docker) is up; m2-integration worktree is clean.
- Workflow worktrees `.claude/worktrees/wf_*` hold the stream branches (clean); leave them.

## Next step (one precise action list)
1. Founder: `gh auth refresh -h github.com` (or `gh auth login`). Then `git push trace m1/integration m2/integration
   m2/w2-merge` and `git push trace --tags`; read `gh pr checks 16 --repo TraceHiring/TraceHiring` for `e139b64`
   (static, rls, security, migrations must pass); fix Linux CI failures before other work.
2. **M2 BUILD 4 (continue, in `.claude/worktrees/m2-integration`; lead decisions L1-L10 in build-notes 2026-12-05):**
   (a) read CI on #16 for `fa78ab2`; (b) writer A's `m2/b4-harness`: finish/verify, Opus first reviews (spec,
   security, database for jobs/wrangler), fixes test first, re-review, merge; (c) W2M-2 fix round W2D-1..6 on
   `m2/w2m2-drift`, re-review, merge (lead runs `test:rls`; plan(38), raise the rls floor); (d) lead runs
   `node scripts/e2e-local.mjs` (AT-M2-28: D1 + M1 specs green) and `node scripts/e2e-local.mjs --test-scheduled`
   (AT-M2-01 + DC-M2-3: `e2e/test-results/m2-at01.json`), then a `workflow_dispatch` of `ci` with
   `run_m2_bulk=true` on m2/integration for the Linux run (local stack in CI; NOT a staging dispatch); record the
   numbers in spec §8, build-notes and `docs/milestones/M2-summary.md` (replace `TBD-LEAD`, close its §0 gaps);
   (e) full serial `pnpm verify` (root `pnpm build` incl. scan-dist) and Linux CI green on #16. Open REVIEW question:
   `store.ts:206` `markExpired` requires `session_id is null`, so the api never uses the R4-4/R5-48 drive-row
   relaxation that R5-6 seems to expect (check the spec before any change).
3. **M3a BUILD 1** (in parallel only where directories don't overlap; `m3a/spec` HANDOFF-M3A.md) after step 1.
4. M1 and M2 CLOSE stay founder-gated (D1 CLOSE first).

## Decisions made this chat (lead, AUTOPILOT §4; build-notes rows 2026-11-27 and 2026-11-28)
- Release-age rule kept: hono 4.13.18 (newest past 14 days); minimatch fix waits for typescript-eslint 8.73.0
  (passes the rule 2026-11-30).
- Wave 2 decisions (a)-(i); (d) amended: jobs accepts an http loopback candidate origin only when TRACE_ENV = dev.
- M2 migrations are not on main (R5-3), so `20261027050000` was edited in place (NEW-B2-1 grant, DB-B2-3 guard).
- `PortalRpcSchemas` (+ `portalCheck`) merged into `CandidateRpcSchemas`; `nextCursor` required.

## Founder items
- **gh auth refresh** (blocks push and CI). Open product questions (not rules 1-9, build-notes 2026-11-28 item 4):
  hide the manage entry on `lobby_open`; hide the reschedule offer while a session grant is live.
- Unchanged: Q-M2-1…Q-M2-4, F-2…F-5, the `jobs_messaging_login` Hyperdrive config, M1 staging items, OPEN-8a; M3a
  rows F-M3a-1..6 on `m3a/spec`.

## Gotchas
- Writers: Agent/Workflow isolation "worktree"; a writer stopped by a usage limit or app restart leaves commits (and
  sometimes uncommitted files) in its `wf_*` worktree: enter it (EnterWorktree path), commit or verify, then relaunch
  fresh from that SHA on a new branch name.
- Worktree guard: no `-c credential.helper`, `git -C`, `$(...)`, compound git commands; one plain git per call.
- In `node -e` edits, `$$` in a String.replace replacement becomes `$`; write a script file for SQL with `$$`.
- pgTAP bodies live in `docs/progress/m2-wave0-drafts/pgtap/bodies/` → `node .../gen.mjs . <name>`; quick check:
  prepend `create extension if not exists pgtap;` after `begin;` and pipe into `docker exec -i supabase_db_trace psql`.
- Slow machine: serial gate only; `test:rls` and `db-types.mjs` RESET the local database; heavy fakes must not be
  quadratic (the results_page fake was 6.4 s).

## Verify first
`git fetch trace` · `git log --oneline -3 m1/integration` · `git rev-parse --short m2/integration` (`e139b64`) ·
`git rev-parse --short trace/m2/integration` (`b322147` until pushed) · `git status` (both worktrees) ·
`git rev-parse --short trace/d1/integration` (`2055494`) · `git rev-parse --short trace/main` (`da5380d`) ·
`gh auth status` · `pnpm -s verify:fast` · CI on #16 (`e139b64`) and #14 (`9116d5c`)
