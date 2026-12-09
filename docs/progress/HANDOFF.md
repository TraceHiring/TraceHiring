# HANDOFF — 2026-12-10 00:15 IST (M2 REVIEW DONE: PASS WITH CONDITIONS; next: M2 FIX in a fresh chat)
Reason for stopping: phase done (M2 REVIEW, one AUTOPILOT §2 phase per session). Max plan, 5-hour window ~57%,
context ~65%. Session: side session started by the M2 BUILD 4 chat (founder ask 2026-12-09).

## Where we are (verified this chat)
- **M2 · REVIEW = DONE.** `docs/reviews/M2.md` committed on `m2/integration` = **`f9010f3`** (on `784054a`; pushed).
  Verdict **PASS WITH CONDITIONS**: no Critical/High; **9 Mediums M2-REV-1..9, all owner M2 FIX**; 16 Lows
  M2-REV-10..25 with owners. BASE `5cc9f5a` (merge-base with `trace/m1/integration`), 212 commits, 338 files.
- Gates on `784054a`: full serial `pnpm verify` **exit 0** (7 m 5 s; 7,806 package tests; scripts 2,952 passed / 2
  platform skips; test:rls 64 files, catalog 153, rls 4544; build + checks OK); audit 1 low (3 dated ignores);
  gitleaks clean; G10/G11 clean. CI #16 run 48369812704 (`784054a`) green; run **48376484242** (`f9010f3`, docs only)
  was in progress at handoff: read it first. AT-M2-01 evidence: Linux CI 48360182918 on code-identical `69edceb`.
- **M1:** FIX done → CLOSE founder-gated. `m1/integration` = this handoff commit (on `44ca504`).
- **Next phase: M2 FIX** — fresh session; fix M2-REV-1..9, one commit per finding, each with a regression test
  (AUTOPILOT §2 FIX); Opus fix writers for M2-REV-1, -2, -4, -5 (candidate data, sends); then a confirming Opus
  re-review. Lows marked "M2 FIX" in the review may ride along. **M3a BUILD 1 still must not run alongside it**
  (same local DB).

## Paused: D1 (founder, 2026-10-22 paused; 2026-11-27 stays paused, not closed)
- `trace/d1/integration` = `2055494`; tag `cp/d1-12` = `2cc6df5`; `trace/main` = `da5380d`. Nothing from M1/M2 is
  committed to `d1/integration` or `main`. D1 waits only for founder actions (`d1/integration`
  `docs/milestones/D1-summary.md` §6): staging test-user password reset, then the AT-D2 capture; then its CLOSE merge.
- **No staging dispatch from M1/M2 without the founder's approval in chat.** A `ci` dispatch on an `m2/**` ref skips
  `deploy-staging` and `e2e-staging` (`.github/workflows/ci.yml:211`, `:398`).
- M1 and M2 merge to `main` only after the D1 CLOSE and with the founder's go-ahead. Workers Paid (OPEN-8a) "not yet".

## Done this chat (verified)
| Ref | What |
| --- | --- |
| verify-first | `git fetch trace` OK; m1 `44ca504`, m2 `784054a`, d1 `2055494`, main `da5380d` matched; docker `supabase_db_trace` healthy; CI 48369812704 green |
| gates | `pnpm install --frozen-lockfile` OK; full serial `pnpm verify` on `784054a` exit 0 (numbers above) |
| reviewers | 5 Opus first reviewers, read-only (A server security, B edge/apps/CI, C database, D spec + rules + H1 table, E reliability + test health); 1 Opus adversarial verifier with rolled-back DB probes (`begin … rollback` only) |
| `f9010f3` (m2) | `docs/reviews/M2.md`: gates, exit gate (all MET), 25 findings, deferred-item opinions, R1–R15, founder section |

## M2 FIX list (from `docs/reviews/M2.md`; read the file, it has file:line, proof and fix for each)
- **M2-REV-1** cancelled drive still plans/sends on staff resend or move; DB `self_reschedule` lacks the drive check.
- **M2-REV-2** self-declared minor (api declareAdult sets only `adult_self_declared`) keeps the slot seat and planned
  messages: `invitations_book` / `invitations_schedule_messages` are `AFTER UPDATE OF slot_id, status` and do not see
  the guard's `status := 'blocked_age'` (probe-proven). Rule 9 holds (no entry, no email).
- **M2-REV-3** pgTAP: lagging-mirror sessions row blocks revoke/expire (guard clause never reached by any test).
- **M2-REV-4** reclaim never counts attempts (cap it; fake-clock test). **M2-REV-5** SES timeout after send retried as
  `provider_unavailable` → duplicate email + dead first link; fix spec E17 text.
- **M2-REV-6** `candidate_contacts` RLS cells (I reviewer/hm/b_admin denied, S/I admin allowed). **M2-REV-7** other
  §3.4 matrix cells (candidates, reschedule_events, invite_uploads/errors, drives/slots). **M2-REV-8** R2-22
  two-connection races (phone duplicate, opposite reschedules). **M2-REV-9** blocked_age/expired release seat and
  cancel planned messages (pgTAP).
- Lows owned by M2 FIX: -10 markExpired (lead's call: align with spec + map 42501), -11 results_page 500-row db-test,
  -12 contracts `time()` pgTimeInRange (+CF-R-2), -13 SNS cert path pin + topic check before verify, -14 shared DOB/age
  pattern, -15, -16, -17, -19, -20 (decision), -22, -25 optional. M3a: -18. M8: -21, -23. CLOSE: -24 summary refresh.

## Deferred (opinions in `docs/reviews/M2.md`)
DB-H-2 → M8 (before real SES); DB-H-3 → M8; **DB-H-6 Medium → M8** before the SES webhook goes live; W2M-2 N-1 Nit;
owed pgTAP: only declareAdult had a gap (= M2-REV-2); CF-DB-4 → M3a; CF-R-1 → M3a; CF-R-2 → M2-REV-12.

## In flight at handoff
- No agent, workflow or local run active. No uncommitted work in `m1-integration` or `m2-integration`.
  No `.claude/allow-red`. CI run 48376484242 (#16, `f9010f3`) may still be running.

## Next step (in order)
1. **M2 FIX** (fresh chat, lead): read `docs/reviews/M2.md` in full; pre-flight (AUTOPILOT §2 efficiency rules);
   fix M2-REV-1..9 test first (migrations are lead-only: M2-REV-1/2 touch `20261027050000_m2_drives.sql` /
   `..060000_m2_messaging.sql` — provisional timestamps, edit in place per R5-3 or add a new provisional migration;
   decide and record); confirming Opus re-review; full serial verify; CI on #16.
2. **On/after 2026-12-12:** override `cross-spawn: 7.1.1` and delete the three cross-spawn ignores
   (`pnpm-workspace.yaml` auditConfig + `osv-scanner.toml`), on m1 and m2 alike. **On/after 2026-12-14:** move the
   `minimatch@^11` pin to 11.0.10 and delete the GHSA-3924 entry. Both expire in CI on 2026-12-13 / 2026-12-15.
3. After FIX → CLOSE (founder-gated, after D1 CLOSE and M1 CLOSE): M3a BUILD 1 in its own chat.

## Decisions made this chat
- BASE for the M2 REVIEW = `5cc9f5a` (merge-base with `trace/m1/integration`), recorded in the review header.
- C-1 (High from the database reviewer) lowered to Medium M2-REV-6 after the probe showed a correct policy.
- markExpired: align the api with the binding spec rows (M2-REV-10), FIX may instead add a spec row.

## Founder items
- Unchanged: D1 actions above, OPEN-8a (Workers Paid; also needed for batch 50 in real sends), Q-M2-1…4, F-2…F-5,
  `jobs_messaging_login` Hyperdrive config, M3a rows F-M3a-1..6 on `m3a/spec`. No new founder item from the REVIEW.
- Speed-up options (founder asked 2026-12-09; not discussed yet): see the previous handoff `44ca504` "Founder items"
  (verify-fast diffs against `main`; vitest worker count; `claude-stop-gate.sh` hash bug).

## Gotchas
- Worktree guard: one plain git command per call; no `git -C`, `$(...)`, loops or chained git in one command.
  `gitleaks git ...` with a redirect is refused by the guard; run it plain.
- `e2e-local.mjs` and `test:rls` RESET the local database; only the lead runs them; no agent psql during them.
- AT-M2-01 local timing needs an idle machine; Linux CI is the reference.
- Docker Desktop stale-socket crash: move `%LOCALAPPDATA%\Docker\run` and `docker-secrets-engine` aside (timestamped).
- `gh api` paths: no leading slash in Git Bash.

## Verify first
`git fetch trace` · `git log --oneline -3 m1/integration` · `git rev-parse --short trace/m2/integration` (`f9010f3`) ·
`git rev-parse --short trace/d1/integration` (`2055494`) · `git rev-parse --short trace/main` (`da5380d`) ·
`gh run view 48376484242 --repo TraceHiring/TraceHiring` · `git status` (both worktrees) · `docker ps` · `pnpm -s verify:fast`
