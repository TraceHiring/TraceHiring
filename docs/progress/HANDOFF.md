# HANDOFF — 2026-12-09 23:45 IST (M2 BUILD 4 DONE; next: M2 REVIEW in a fresh chat)
Reason for stopping: phase done (M2 BUILD 4 = E2E and measurement). Founder answer 2026-12-09: the lead starts the
M2 REVIEW chat itself after BUILD 4 (done at the end of this chat). Max plan, 5-hour window ~40%, context ~70%.

## Where we are (verified this chat)
- **M2 · BUILD 4 = DONE.** `m2/integration` = **`784054a`** (fast-forward of `m2/b4-merge`; pushed). CI on
  TraceHiring/TraceHiring#16 for `784054a`: run 48369812704 (read its result first; the same code on `b6766ea`,
  docs-only difference, was green on every required job in dispatch 48367693434).
- **M1:** FIX done → CLOSE founder-gated. `m1/integration` = this handoff commit (on `bcbce37`, the cherry-picked
  minimatch ignore, and `984836d`).
- **Next phase: M2 REVIEW** — a fresh session that did not write the code, `trace-milestone-review` skill, writes
  `docs/reviews/M2.md`. `m2/integration` was cut from `m1/integration` @ `7c33f48` (2026-10-27, spec R5-1) and later
  merged M1 FIX work (`5cc9f5a`); the REVIEW picks its BASE explicitly (merge-base with `trace/m1/integration`).
  Draft summary: `docs/milestones/M2-summary.md` (§0 gaps G1-G5, G8, G9 closed in BUILD 4; read it first).
- **M3a BUILD 1 must NOT start in the REVIEW chat or alongside it** (same local database). Pre-flight
  `docs/progress/m3a-wave0-preflight.md`; spec on `m3a/spec` `62bac6b`.

## Paused: D1 (founder, 2026-10-22 paused; 2026-11-27 stays paused, not closed)
- `trace/d1/integration` = `2055494`; tag `cp/d1-12` = `2cc6df5`; `trace/main` = `da5380d`. Nothing from M1/M2 is
  committed to `d1/integration` or `main`. D1 waits only for founder actions (`d1/integration`
  `docs/milestones/D1-summary.md` §6): staging test-user password reset, then the AT-D2 capture; then its CLOSE merge.
- **No staging dispatch from M1/M2 without the founder's approval in chat.** A `ci` dispatch on an `m2/**` ref skips
  `deploy-staging` and `e2e-staging` (`.github/workflows/ci.yml:211`, `:398`; checked this chat).
- M1 and M2 merge to `main` only after the D1 CLOSE and with the founder's go-ahead. Workers Paid (OPEN-8a) "not yet".

## Done this chat (verified; all on `m2/b4-merge`, then `m2/integration` `784054a`)
| Ref | What |
| --- | --- |
| docker | Docker Desktop 4.76 crashed at start on stale AF_UNIX socket files; fixed by quitting it and moving `%LOCALAPPDATA%\Docker\run` and `%LOCALAPPDATA%\docker-secrets-engine` aside (`*.stale-20261209`), then relaunch |
| `m2/b4-cursor-fix` `d363941` | Opus first reviews: security PASS WITH FINDINGS (CF-SEC-1 Low, CF-SEC-2/3 Nit), database PASS WITH FINDINGS (CF-DB-1/2/4 Low, CF-DB-3 Nit); merged `chore: merge` on `m2/b4-merge` |
| `m2/b4-cursor-fix-1` `582cef8` | Opus fix writer, tests first (96d1519/3988216, 2fde806/e39252b, 5f60805/7499c7f, e104bf8/582cef8): strict invitation cursor + `pgTimeInRange` (400 not 500), SES time range, workers/jobs `$n::text::timestamptz` + its own guard, wider guard regex. Confirming Opus re-review: **PASS WITH FINDINGS, all CONFIRMED**; Nits CF-R-1, CF-R-2 deferred. Merged `69edceb` |
| `m2/b4-docs` `a8aaa29` | Sonnet docs writer: L11 N-1 Workers Paid note in `workers/jobs/wrangler.jsonc`, spec §8 DC-M2-3 result, build-notes row 2026-12-09, M2 summary gaps; merged |
| `e0b0722` | `osv-scanner.toml`: GHSA-3924-r96c-gp9w (minimatch 11.0.9, low) dated ignore until 2026-12-15 (new advisory failed CI security); cherry-picked to m1 as `bcbce37` |
| `b6766ea`, `784054a` | Final numbers in spec §8, build-notes, M2 summary (no `TBD-LEAD` left) |
| lead runs | `test:rls` OK x2 (64 files, catalog 153, **rls 4544**, floor unchanged). **AT-M2-01 local run 4** (idle, `69edceb`): 2000/2000 delivered, **418,671 ms**, 5.58 msg/s, `finished: true` (an earlier attempt under agent load: 1,690 by 722 s, red: local timing needs an idle machine). **AT-M2-28** local on `69edceb`: 30 passed, 2 skipped (smoke + bulk spec), 200 s |
| CI | Dispatch **48360182918** on `69edceb` (run_e2e + run_m2_bulk): **e2e-m2-bulk PASS = AT-M2-01 on Linux: 2000 delivered in 377,419 ms, 6.3 msg/s**; static, rls, migrations, e2e-local pass; security red on GHSA-3924 (fixed `e0b0722`). Dispatch **48367693434** on `b6766ea`: every required job green |
| verify | **Full serial `pnpm verify` on `b6766ea` green:** typecheck 54 s; 7,806 tests in 15 packages 169 s; lint + gitleaks OK; scripts 2,952 passed / 2 skipped 155 s; test:rls 135 s; build + bundle-size, headers, no-demo-outbox, scan-dist OK |

## Stream branches (all pushed; do not delete)
- `m2/b4-cursor-fix` `d363941` → `m2/b4-cursor-fix-1` `582cef8`; `m2/b4-docs` `a8aaa29`; `m2/b4-merge` `784054a`.
- Earlier: `m2/b4-harness` `bf9d256` → `-fix-1` `fce4c11`; `m2/w2m2-drift` `616dcc0` → `m2/w2m2-fix-1` `21efee0`.
- Writer worktrees (clean): `agent-a97ce1fe9886ac5ad` (cursor-fix), `agent-a6da230e6763789fb` (cursor-fix-1),
  `agent-a9957f0db5462746c` (docs). `m2/b4-trial` LOCAL only, unused, keep.

## In flight at handoff
- No agent, workflow or local run active except the M2 REVIEW session this chat starts. No uncommitted work in
  `m1-integration` or `m2-integration` (`m2-integration` is on `m2/integration`). No `.claude/allow-red`.
- CI run 48369812704 (#16, `784054a`) may still be running at the handoff commit.

## Next step (in order)
1. M2 REVIEW (fresh session, `trace-milestone-review`): verify CI 48369812704 green first; questions for it:
   - `store.ts` `markExpired` requires `session_id is null`, while R4-4/R3-3/R5-48 and the guard allow expiring a
     drive row with a session once `session_grant_exp` passed (pgTAP pins both). Not rules 1-9.
   - Deferred (build-notes 2026-12-09): DB-H-2 claim backpressure > ~5k invites, DB-H-3 miniflare ignores
     max_concurrency, DB-H-6 load-sim event race, W2M-2 N-1 Nit, owed pgTAP cases (markStarted, moveStatus,
     declareAdult, insertConsent), CF-DB-4 (real-DB paging db-test), CF-R-1 (guard: quoted schema, inferred types),
     CF-R-2 (`packages/shared` contracts-d1 `time()` accepts offsets > ±15:59).
2. **On/after 2026-12-12:** override `cross-spawn: 7.1.1` and delete the three cross-spawn ignores
   (`pnpm-workspace.yaml` auditConfig + `osv-scanner.toml`), on m1 and m2 alike. **On/after 2026-12-14:** move the
   `minimatch@^11` pin to 11.0.10 and delete the GHSA-3924 entry. Both expire in CI on 2026-12-13 / 2026-12-15.
3. After REVIEW → FIX → CLOSE (founder-gated, after D1 CLOSE): M3a BUILD 1 in its own chat.

## Decisions made this chat
- CF-DB-4, CF-R-1, CF-R-2 deferred to M2 REVIEW (Low/Nit; recorded in build-notes 2026-12-09 and M2 summary).
- Dated ignore for GHSA-3924-r96c-gp9w (same pattern as 2026-12-05).
- Linux CI dispatch run in parallel with local runs (no gate removed).

## Founder items
- Unchanged: D1 actions above, OPEN-8a (Workers Paid; also needed for batch 50 in real sends), Q-M2-1…4, F-2…F-5,
  `jobs_messaging_login` Hyperdrive config, M3a rows F-M3a-1..6 on `m3a/spec`.
- **Speed-up options (founder asked 2026-12-09; nothing changed, to be discussed):** a read-only investigation found
  (1) `scripts/verify-fast.mjs` diffs against `main`, so on m2 branches it always runs in full (6-8 min vs a <2 min
  target); (2) vitest starts CPUs-1 = 23 workers per package run (no `maxWorkers`), which overloads the 16 GB machine
  and causes the packages/config 5 s timeouts and OOMs; (3) `packages/config` has no vitest config (5 s default);
  (4) Linux CI could start in parallel with the local serial gate; (12) **bug:** `scripts/claude-stop-gate.sh` hashes
  `git diff HEAD` + untracked files, not HEAD, so after one green run later commits skip the Stop-hook check. Others:
  incremental tsc, one parallel ESLint run, split CI static, Dev Drive, `.wslconfig`.

## Gotchas
- Worktree guard: one plain git command per call; no `git -C`, `$(...)`, loops or chained git in one command.
- `e2e-local.mjs` and `test:rls` RESET the local database; only the lead runs them; no agent psql during them.
- **AT-M2-01 local timing needs an idle machine** (no agents running tests); Linux CI is the reference.
- Docker Desktop stale-socket crash: see the docker row above; never delete, move aside with a timestamp.
- `gh api` paths: no leading slash in Git Bash (MSYS rewrites it to a file path).

## Verify first
`git fetch trace` · `git log --oneline -3 m1/integration` · `git rev-parse --short trace/m2/integration` (`784054a`) ·
`git rev-parse --short trace/d1/integration` (`2055494`) · `git rev-parse --short trace/main` (`da5380d`) ·
`gh run view 48369812704 --repo TraceHiring/TraceHiring` · `git status` (both worktrees) · `docker ps` · `pnpm -s verify:fast`
