# HANDOFF — 2026-12-09 21:30 IST (M2 BUILD 4 part 3: paging root cause fixed on `m2/b4-cursor-fix`, NOT reviewed)
> **Update 2026-12-09 (newest; supersedes "Next step" below where they differ):** handoff a509757 pushed.
> (1) **GHSA-w3gc-668g-rf8f** (cross-spawn, high): dated ignore until 2026-12-13 in `pnpm-workspace.yaml` +
> `osv-scanner.toml` on m1 `62726be` (pushed) and cherry-picked to `m2/b4-merge` = **`2c8bb94`** (pushed); `pnpm audit
> --audit-level high` exit 0. On/after 2026-12-12 override `cross-spawn: 7.1.1` (not 7.1.0) and delete all three ignores.
> CI dispatch 48066261783 on `1ace22e`: everything else green (static, rls, migrations, e2e-local on Linux).
> (2) **The 100-page failure is a PRODUCT bug, not the harness:** postgres.js (`openApiDb`, `prepare: false`) describes
> params, gets type 1184 for `$N::timestamptz` and serialises the bound string with `new Date(x).toISOString()`
> (postgres@3.4.9 `src/types.js:29-31`), cutting µs to ms; bulk-upload invitations share one `created_at = now()`, so the
> keyset `(created_at, id) > (cursor)` re-admits the tie group and page 1 repeats (the recruiter "Next page" on any drive
> with > 100 invitations from one ingest is broken the same way). **Fix: `m2/b4-cursor-fix` = `d363941`** (pushed;
> worktree `agent-a97ce1fe9886ac5ad`; base `2c8bb94`): `c7f5f33` red tests (guard in `services/api/src/sql-params.test.ts`
> against bare `$N::timestamptz|date|time…`; behavioural tests via the real postgres.js serializer in drives/backend,
> library/source, templates/reference), `d363941` `$N::text::timestamptz` at drives/backend.ts:65, library/source.ts:39,
> templates/reference.ts:76, candidate/store.ts:204,205,209, webhooks/ses.ts:120; snapshot + pgTAP copies updated (plan
> stays 56; pgTAP NOT run: docker was down); api 911, drift 28 green. workers/jobs bindings left (ms values, not cursors).
> **Founder answers 2026-12-09:** fix this paging bug in BUILD 4 (tests first, Opus review, re-review) — done up to the
> review; and when BUILD 4 is done (m2/integration fast-forwarded, #16 green) the lead **starts the M2 REVIEW chat itself**.
> (3) Docker: the `docker-desktop` WSL distro stayed Stopped after Docker Desktop started; `wsl -d docker-desktop -e true`
> started it; then `supabase start -x …` (RESUME-PROMPT §3) **FAILED** (`DockerLifecycleInspectError`: the
> `dockerDesktopLinuxEngine` pipe vanished again). Docker Desktop is unstable on this machine: quit and restart Docker
> Desktop (or reboot), wait until `docker ps` answers, then run `supabase start -x …` again. No container is running.
> **Next (in order):** (a) Opus first review of `2c8bb94..d363941` (database + security focus: every binding, the guard's
> coverage, jobs left as is), fix round if needed, confirming re-review; (b) in m2-integration `git switch m2/b4-merge`,
> `git merge --no-ff m2/b4-cursor-fix`; (c) `pnpm test:rls` (pgTAP copies changed); (d) `node scripts/e2e-local.mjs
> --test-scheduled` (expect 20 list pages, green, `finished: true`) and `node scripts/e2e-local.mjs` (AT-M2-28);
> (e) then old "Next step" 3 (N-1 Workers Paid note only; the page-cap item is solved by the fix), 4, 5.
Reason for stopping: the founder asked to finish the current step and stop (5-hour window ~35%). BUILD 4 is **in
progress, not done**. Everything is committed and pushed; `m2/integration` has **not** moved (still `fa78ab2`).
Start from `docs/progress/RESUME-PROMPT.md` §4 on **`m1/integration`** (worktree `.claude/worktrees/m1-integration`);
M2 work is in worktree `.claude/worktrees/m2-integration` (checked out on `m2/integration`). The repo wins.

## Paused: D1 (founder, 2026-10-22 paused; 2026-11-27 stays paused, not closed)
D1's remaining steps belong to a D1 chat on `d1/integration` (worktree `.claude/worktrees/d1-integration`). Nothing is
committed to `d1/integration` or `main` from M1 or M2. State (verified 2026-12-08 with `git fetch trace`):
- **`trace/d1/integration` = `2055494`**; tag **`cp/d1-12` = `2cc6df5`**; staging dispatch 41370292621 on `2cc6df5`
  (staging serves `2cc6df5`). `trace/main` = `da5380d`.
- **D1 waits only for founder actions** (`d1/integration` `docs/milestones/D1-summary.md` §6): staging test-user
  password reset, then the AT-D2 capture (`pnpm e2e:record` against staging serving `2cc6df5`). Then its CLOSE merge
  to `main` (no skip-ci marker) in a D1 chat with the founder's go-ahead; the founder adds `e2e-local` back to ruleset
  25633431's required checks at that merge.
- **No staging dispatch from M1/M2 without the founder's approval in chat.** A `ci` dispatch on an `m2/**` ref skips
  `deploy-staging` and `e2e-staging` (both need a `d1/` or `milestone/` ref; `.github/workflows/ci.yml:211`, `:398`).
- M1 and M2 merge to `main` only after the D1 CLOSE and with the founder's go-ahead. Workers Paid (OPEN-8a) "not yet".

## Where we are (verified this chat)
- **M1:** FIX done → CLOSE founder-gated. `m1/integration` = this handoff commit on `70caa43`. #14 green on `5cc9f5a`.
- **M2 · BUILD 4 = E2E and measurement, IN PROGRESS.** `m2/integration` = **`fa78ab2`** (= trace; CI on #16 green:
  run 47406895934, static/rls/security/migrations pass). All BUILD 4 work since then sits on the staging branch
  **`m2/b4-merge` = `e1c7087`** (pushed), cut from `fa78ab2`:
  - `ca1a164` merge of `m2/w2m2-fix-1`, `6218ff9` rls floor 4517 → **4544**,
    `1ace22e` e2e key sets gain `nextCursor` (d1-slice step 7, candidate-store; both still exact + `toBeNull`),
    `e1c7087` merge of `m2/b4-harness-fix-1`.
  - `pnpm test:rls` on `m2/b4-merge` before the harness merge: OK (64 files, catalog 153, **rls 4544**, db-types current).
  - Local `node scripts/e2e-local.mjs` (AT-M2-28) on `1ace22e`: **PASS, 30 passed, 1 skipped (smoke), 162 s**. Not yet
    re-run on `e1c7087` (the harness merge changes `e2e-local.mjs`).
  - Local `--test-scheduled` (AT-M2-01) on `e1c7087`, Windows: **gate met but test red**. `e2e/test-results/m2-at01.json`:
    elapsed_ms **442294** (limit 600000), invitations 2000, delivered **2000**, lost 0, 7 ticks all `ok`, claims
    500×4, delivered_per_s **5.23**, retries 49, reclaim 0 (structural), duplicates 0, unmatched 0, still_queued 0,
    queue ops ≈ 6049 (3.02/msg, lower bound), db clock offset 20 ms, `finished: true`. Then the spec failed:
    **"the invitation list did not end within 100 pages"** (`e2e/support/m2-bulk.ts:336-349` `listInvitations`).
  - Linux CI dispatch **48066261783** on `m2/b4-merge` `1ace22e` (run_e2e, no bulk): e2e-local, rls, migrations
    **pass**; **security FAIL**: new advisory **GHSA-w3gc-668g-rf8f** (cross-spawn, high, Windows command injection,
    patched >= 7.1.1); static still running at the stop (read it).
- Full serial `pnpm verify` NOT run in BUILD 4 yet (verify:fast green on `fa78ab2` this chat, 367 s).

## Done this chat
| Ref | What |
| --- | --- |
| (a) | CI on #16 for `fa78ab2` read: green |
| `m2/b4-harness` `bf9d256` | Opus first reviews: security PASS; spec PASS WITH FINDINGS (SPEC-H-1..6); database PASS WITH FINDINGS (DB-H-1..6) |
| lead real runs | run 1: publish 422 `draft_incomplete` (no integrity settings); run 2: delivered 1998/2000 at **2.57 msg/s**, last send 836 s, 2 invites lost to the 12-min lease after a transient failure (retry behind the backlog), spec stuck on "Finish upload" (only shown with held rows) |
| `m2/b4-harness-fix-1` `fce4c11` | Opus fix writer: 9f8be58 messages consumer `max_batch_size` 10→**50** (lead decision **L11**), 60f8046 settings PUT, upload completion, tick outcome gate, one clock, diagnostics, fce4c11 `--test-scheduled` requires a finished `m2-at01.json`; jobs 753, scripts 250 green. Confirming Opus re-review: **PASS WITH FINDINGS**, all 10 CONFIRMED, N-1 Low (batch 50 assumes Workers Paid: Free = 50 subrequests / 10 ms CPU per invocation; note it in L11 + DC-M2-3) |
| `m2/w2m2-fix-1` `21efee0` | Opus fix writer W2D-1..6 (bedd0d7, 2f010a8, 7f218e1, f037b55, 3f4a67a, 563c52e, 21efee0); pgTAP plan(56) 56/56; api 908. Confirming Opus database re-review: **PASS** (all CONFIRMED by mutation), N-1 Nit (3 statements share the head `update public.invitations set status =`) |

## Stream branches (all pushed; do not delete)
- `m2/b4-harness` `bf9d256` → `m2/b4-harness-fix-1` `fce4c11` (merged into `m2/b4-merge` only).
- `m2/w2m2-drift` `616dcc0` → `m2/w2m2-fix-1` `21efee0` (merged into `m2/b4-merge` only).
- `m2/b4-merge` `e1c7087` (staging branch; fast-forward `m2/integration` to it when green).
- `m2/b4-trial` (LOCAL only, a throwaway merge of `bf9d256` for the first runs; unused, keep).
- Writer worktrees: `agent-a00fd58913b0eeece` (b4-harness), `agent-a84159565c534472f` (w2m2-fix-1),
  `agent-a32fed1c040a2c9d2` (b4-harness-fix-1); all clean. Earlier wave branches unchanged.

## In flight at handoff
- **No agent, workflow or local run is active.** No uncommitted work in `m1-integration` or `m2-integration`. No
  `.claude/allow-red`. Docker stack up (started this chat; Docker Desktop was down at the start).
- CI run 48066261783 may still be finishing `static`; result unknown at the stop.

## Next step (one precise action list, in `.claude/worktrees/m2-integration`)
1. Check out `m2/b4-merge` there (`git switch m2/b4-merge`; it is checked out nowhere else). Read CI run
   48066261783 (`gh run view 48066261783 --repo TraceHiring/TraceHiring`).
2. **Security (CI red on every branch now):** GHSA-w3gc-668g-rf8f, cross-spawn >= 7.1.1. Follow the 2026-12-05
   pattern (build-notes): bump if 7.1.1 passes the two-week release-age rule, else a dated ignore in pnpm audit and
   osv-scanner with the date it passes; fix on `m1/integration` and `m2/b4-merge` alike (cherry-pick) so merges stay clean.
3. **Harness bug (tests first, small, lead or a Sonnet fix writer):** `listInvitations` (`e2e/support/m2-bulk.ts:336`)
   caps at 100 pages. Check the api page size (`services/api/src/modules/drives/invitations.ts`, `LIST_CHUNK`, ~:355):
   if it is 20, 2000 rows need 100 full pages plus a last empty one; also check the cursor advances (fail if a page
   repeats a cursor). Bound the loop by rows/page + 2 with a progress check. Add N-1 (Workers Paid note) to the L11
   wrangler comment and DC-M2-3. Then re-run `node scripts/e2e-local.mjs --test-scheduled` (expect green, record
   numbers) and `node scripts/e2e-local.mjs` (AT-M2-28 on the merged harness).
4. Record the numbers in spec §8 (DC-M2-3: Windows run 3 above + the Linux run), build-notes (L11 + this chat's
   findings, deferred DB-H-2 claim backpressure > ~5k invites, DB-H-3 miniflare ignores max_concurrency, DB-H-6 loadsim
   event race, W2M-2 N-1, owed pgTAP cases markStarted/moveStatus/declareAdult/insertConsent) and
   `docs/milestones/M2-summary.md` (replace `TBD-LEAD`, close §0 gaps).
5. `gh workflow run ci --repo TraceHiring/TraceHiring --ref m2/b4-merge -f run_e2e=true -f run_m2_bulk=true` (Linux
   AT-M2-01; staging jobs skip on this ref). Then the full serial `pnpm verify` (`pnpm -r --workspace-concurrency=1`
   typecheck/test, `pnpm lint` in the background, `pnpm exec vitest run --root scripts --maxWorkers=1`, `pnpm test:rls`,
   root build checks: `pnpm -r --workspace-concurrency=1 build`, check-bundle-size, check-headers,
   check-no-demo-outbox, scan-dist). Then `git switch m2/integration`, `git merge --ff-only m2/b4-merge`, push, CI
   green on #16 → M2 BUILD 4 done; M2 REVIEW in a fresh chat.
6. M2 REVIEW question (spec vs code, not changed): api `store.ts` `markExpired` requires `session_id is null`, while
   R4-4/R3-3/R5-48 and the guard allow expiring a drive row with a session once `session_grant_exp` passed (pgTAP
   now pins both: statement `OK 0`, guard `OK 1`). Not rules 1-9.
7. M3a BUILD 1 (Wave 0) only after BUILD 4, in its own chat (same local database); pre-flight
   `docs/progress/m3a-wave0-preflight.md`.

## Decisions made this chat (lead, AUTOPILOT §4; to be written into build-notes in step 4)
- **L11:** the messages consumer's `max_batch_size` 10 → 50 (dev, staging): at 10, each invocation waited for the
  load-sim event under `waitUntil` (>= 1 s) and 4 workers × 0.6 s/message gave 2.57 msg/s; at 50, 5.23 msg/s.
  No compatibility flag; `BATCH_CONCURRENCY` 4 kept; needs Workers Paid for real sends (OPEN-8a).
- E2E key-set checks extended (never loosened) for M2's required `nextCursor`.
- Throughput fixes beyond L11 deferred: one DB connection per message (now 4), claim backpressure.

## Founder items
- Unchanged: D1 actions above, OPEN-8a (Workers Paid, now also needed for batch 50 in real sends), Q-M2-1…4,
  F-2…F-5, `jobs_messaging_login` Hyperdrive config, M3a rows F-M3a-1..6 on `m3a/spec`.

## Gotchas
- Worktree guard: one plain git command per call; no `git -C`, `$(...)`, loops or chained git in one command.
- `e2e-local.mjs` and `test:rls` RESET the local database; only the lead runs them; no agent psql during them.
- Playwright exits 0 when its only test skips; `--test-scheduled` now checks `m2-at01.json` `finished: true`.
- Local miniflare does not enforce `max_concurrency` (DB-H-3); Linux CI timing is the reference for AT-M2-01.
- Evidence of the runs is in git-ignored `e2e/test-results/` of the m2 worktree (overwritten by the next run).

## Verify first
`git fetch trace` · `git log --oneline -3 m1/integration` · `git rev-parse --short trace/m2/integration` (`fa78ab2`) ·
`git rev-parse --short trace/m2/b4-merge` (`e1c7087`) · `git rev-parse --short trace/d1/integration` (`2055494`) ·
`git rev-parse --short trace/main` (`da5380d`) · `git status` (both worktrees) · `docker ps` · `pnpm -s verify:fast`
