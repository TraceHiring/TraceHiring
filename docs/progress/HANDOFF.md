# HANDOFF — 2026-11-28 23:05 IST (M2 BUILD 3 = Wave 2 DONE and merged locally; push + CI blocked on gh auth)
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
- **M2 · Scheduling & invites: BUILD 3 = Wave 2 DONE, merged LOCALLY.** Local `m2/integration` = **`e139b64`**
  (fast-forward of `m2/w2-merge`). **`trace/m2/integration` is still `b322147`**: push `m2/integration` and
  `m2/w2-merge` (`e139b64`) first, then read CI on #16. #16 for `5a023c7`: security + migrations pass, static/rls
  were pending when last read; not read since.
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
- **Update 2026-11-29:** gh auth refreshed (TraceHiring); everything is pushed: `m1/integration` `45bf54a`,
  `m2/integration` `9d5dcc0` (empty `ci: retrigger` commits on `e10381b` / `e139b64`), `m2/w2-merge` `e139b64`, tags.
  **GitHub Actions starts NO run for any push after `b322147`** (last runs: m2 `b322147` success 2026-11-28 12:32 UTC,
  m1 `9116d5c` success). PRs #14/#16 are MERGEABLE (BLOCKED only by the missing required checks), the `ci` workflow
  is active, Actions is enabled, githubstatus.com shows no incident. Likely cause: the account's Actions minutes or
  billing (not readable without the `user` scope). Founder: check GitHub → Settings → Billing (Actions usage /
  spending limit) and the repo's Actions tab; then push or re-run, and read CI on #14/#16 before any merge.
- Workflow worktrees `.claude/worktrees/wf_*` hold the stream branches (clean); leave them.

## Next step (one precise action list)
1. Founder: `gh auth refresh -h github.com` (or `gh auth login`). Then `git push trace m1/integration m2/integration
   m2/w2-merge` and `git push trace --tags`; read `gh pr checks 16 --repo TraceHiring/TraceHiring` for `e139b64`
   (static, rls, security, migrations must pass); fix Linux CI failures before other work.
2. **M2 BUILD 4 = E2E and measurement** (spec §11.4): `e2e/tests/m2-*.spec.ts`, AT-M2-01 on Linux CI
   (`e2e-m2-bulk`), AT-M2-28 D1 + M1 E2E, DC-M2-3 with B3's real claim stage and consumer, local
   `KEY_MANAGER_DEV_KEK`, `MESSAGING_EMAIL_PROVIDER=loadsim` in `scripts/e2e-local.mjs`, e2e helpers for the new
   candidate COPY keys, `docs/milestones/M2-summary.md` draft. Owed small items (build-notes 2026-11-28 merge row):
   W2M-2 drift check for `rls_m2_api_statements`; recruiter results/queue paging UI (B5 scope).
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
