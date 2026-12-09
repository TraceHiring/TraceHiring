# HANDOFF — 2026-12-10 01:45 IST (M2 FIX part 1: all streams built + first-reviewed; fix rounds running)
Reason for stopping: founder asked to pause (all writers stopped cleanly at a green commit; nothing running); lead context ~78% (hand off before auto-compaction). Max plan, 5-hour window ~20-25% (reset
05:50 IST). Session: side session started by the M2 REVIEW chat. Phase **M2 FIX** continues in the next chat.

## Where we are (verified this chat)
- Verify-first OK at 00:15: m1 `f11f477`, m2 `f9010f3`, d1 `2055494`, main `da5380d`; clean; CI 48376484242 (#16,
  `f9010f3`) green; docker `supabase_db_trace` healthy; `pnpm -s verify:fast` exit 0 (380 s) on `f9010f3`.
- **Staging branch `m2/fix-merge`** (checked out in worktree `.claude/worktrees/m2-integration`; `m2/integration`
  itself is NOT checked out anywhere now and still = `f9010f3`). Lead commits on it: `a96dca1` (M2-REV-15, spec rev 6
  §1.9 row R6-1), `7793dbc` (spec R6-2 + §3.4 cell: `invite_upload_errors` held-only delete). Nothing merged yet.
- **Four writer streams**, each in its own agent worktree, cut from `f9010f3`, one commit per finding, test first:
| Stream | Branch (tip at handoff) | Worktree `.claude/worktrees/…` | Findings | State |
| --- | --- | --- | --- | --- |
| A lifecycle (Opus) | `m2/fix-lifecycle` `5830f43` | `agent-a3e878c2183caf330` | REV-2, -9, -1, -17, -20, **M2-FIX-N1** (new: opposite-reschedule deadlock) | fix round 1 **PAUSED**: done sec F1 `8bca60a`, sec F2 `50aad1e`, db F3 `5830f43`; db F2 red test only in `m2-fix-A-wip.patch`; NOT started: db F1 (re-plan off request path; 5,000 inv = 22.3 s), F2 fix, item 6 tests |
| B send (Opus) | `m2/fix-send` `74fd25f` | `agent-af9bdb7debd9cbaec` | REV-4, -19, -5, -22 | fix round 1 **DONE** (items 1-5, 7; E17 text in report); B also edited D's drift snapshot + `rls_m2_api_statements` copies (resolve at merge) |
| C tests (Sonnet) | `m2/fix-tests` `db1bd44` | `agent-ab5149741af4d01ce` | REV-3, -6, -7, -8, -11, -16, -25 | 2 first reviews + **fix round 1 DONE**; needs confirming re-review |
| D edge (Opus) | `m2/fix-edge` `6be9bec` | `agent-af710de2cc2187338` | REV-10, -12, -13, -14 | fix round 1 **PAUSED**: items 1-5 done (`2301f41` `92c9b79` `25c93e2` `004bdcc` `6be9bec`, api 971/971); NOT started: items 6 (pgTAP), 7 (real-savepoint db-test or owed), 8 (`ages?`) |
- All plans, briefs, pre-flight facts, writer reports, every review and the lead's running log are in the side-session
  notes folder (outside the repo, this machine only):
  `C:\Users\artra\AppData\Local\Claude-Data\claude_pzs8sxrjxfjjc\side-session-notes\local_07e40742-d51c-4805-b191-bba22d2344d8\`
  — `m2-fix-plan.md` (ownership, lead decisions), `m2-fix-preflight.md`, `m2-fix-writer-protocol.md`,
  `m2-fix-{A,B,C,D}-report.md` (each gets a "Fix round 1" section), `m2-fix-{A,B,C,D}-review-*.md`,
  `m2-fix-lead-status.md`, `m2-fix-D-library-test.patch`.

## Lead decisions this chat
- Migrations are provisional (spec R5-3): FIX edits `20261027050000_m2_drives.sql` / `..060000_m2_messaging.sql`
  **in place**, at the newest definition, per-function ownership (A vs B). No new migration files.
- REV-2 fixed in the DB (both AFTER triggers also fire on `adult_self_declared`). REV-20 fixed (re-plan), not accepted.
- REV-5 conservative: `timeout` = may-have-sent, no auto retry, no second rotate; staff see "may have been delivered".
- REV-10: align api with binding spec (savepoint maps only the guard's live-grant 42501 to "not expired").
- Specs/docs/floors/db-types are lead-only; writers propose spec text in their reports.

## Review findings sent to fix rounds (details in the review files)
- **A:** db F1 Medium REV-20 re-plan times out on big drives (5.7 s/2,000 inv under 8 s timeout) → move off request
  path; db F2 reminder lost on key collision; db F3 lock invitations in `drives_cancel_messages`; sec F1 GUARD_TEXTS
  409; sec F2 slot-lock drive filter; tests for blocked_age re-plan and closed-drive refusals.
- **B:** same-claim redelivery still rotates+sends (both reviewers, Medium) → `send already started` guard; staff UI
  `deliveryUncertain` + resend confirmation (sec Medium; touches `contracts-m2` status hunk + recruiter drives UI);
  `provider_bad_response`→`timeout`, distinct exhausted code; late `record_send` on failed/timeout; missing pgTAP;
  item 7: `rotate_link_for_send` requires a scheduled drive (from A sec F3).
- **D:** library test patch + comment (api suite red until applied); SNS cache keyed on normalized href + capped
  (Medium); 503 on transient cert fetch; UTC-instant bounds in `pgTimeInRange`; refine other time schemas
  (results/drives cursors, contracts-tenancy expires_at); more markExpired pgTAP; db-test of real savepoint (or owed);
  `ages?` pattern.

## Next step (in order)
1. Finish the paused fix rounds: a fresh **Opus** fix writer in worktree `agent-a3e878c2183caf330` (branch
   `m2/fix-lifecycle` @ `5830f43`; apply `m2-fix-A-wip.patch` first) for A db F1, db F2, item 6; a fresh Opus fix writer in
   `agent-af710de2cc2187338` (`m2/fix-edge` @ `6be9bec`) for D items 6-8. Briefs: `m2-fix-writer-protocol.md`, the
   "Fix round 1" item lists in the lead log/messages = the A/D review files, and each report's "(paused)" section.
2. **Confirming Opus re-reviews** (one agent may cover two streams, separate verdicts): C fix round (`578543b..db1bd44`),
   then A, B, D fix rounds. Fix anything Blocking/Medium test first; Lows may be recorded with an owner.
3. Lead merges into `m2/fix-merge` with `--no-ff`, order **A, B, D, C** (A+B both edit 060000/consumer/store/fakes in
   separate hunks; `git merge-tree` showed A∪B clean before the fix rounds). Then lead items:
   - `supabase/tests/rls-min-count`: raise by the reported deltas (C 96, A 65+, B 26+, D +1+; recount from the run).
   - `rls_roles.test.sql:198` add `trace_messaging_worker` → `mark_send_started`; `rls_m2_candidate_denied`
     `m2_functions()` add `private.mark_send_started` (+ any new fn from fix rounds).
   - db-types regen (B's new `outbound_messages` columns `reclaims`, `send_claim_id`; any contract column).
   - Spec rows R6-3… (E17 from B report; REV-10 markExpired row from D/spec review; REV-20 + Q2/Q3; §4/E24 closed and
     draft drives; R2-22 "not every slot deadlock is gone" + org_keys race owed; REV-8 phone race serialized by the
     tests-row lock, not `:834`).
   - `docs/reviews/M2.md`: append a "FIX addendum" (each REV → commit, new M2-FIX-N1, deferred items with owners:
     REV-18 M3a, REV-21/23 M8, sec F4 claim throttling → M2-REV-21, REV-24 CLOSE).
4. Lead runs `pnpm test:rls` (resets DB; includes `scripts/test-concurrency-local.mjs`: the new opposite-reschedule
   race must be green with A's N1 and was expected red without it), the jobs db-test, then full serial `pnpm verify`.
5. Push `m2/fix-merge`, open nothing new: fast-forward `m2/integration` to it only after verify green, push, CI green
   on TraceHiring/TraceHiring#16. Do not tag `m2-reviewed`, do not merge into `main`, do not start M3a BUILD 1.

## Unchanged
- D1 paused (`trace/d1/integration` `2055494`); M1 FIX done → CLOSE founder-gated; M2 CLOSE after D1 and M1 CLOSEs.
- **On/after 2026-12-12:** override `cross-spawn: 7.1.1`, delete the three cross-spawn ignores (m1 and m2). **On/after
  2026-12-14:** `minimatch@^11` → 11.0.10, delete GHSA-3924 entry. They expire in CI 2026-12-13 / 2026-12-15.
- Founder items unchanged (D1 actions, OPEN-8a, Q-M2-1…4, F-2…F-5, Hyperdrive config, F-M3a-1..6). No new one.

## Gotchas
- Writers' pgTAP runs created the `pgtap` extension inside each rolled-back transaction (the shared DB has none
  installed outside `supabase test db`).
- `scripts/test-concurrency-local.mjs` COMMITS `org-conc-*` data and claims every due message: lead only, quiet DB.
- A's jobs db-test `messaging-stages.db.test.ts` is red (`c.drive_status does not exist`) until the edited 060000 is
  applied by the lead's reset.
- Worktree guard: one plain git command per call; `cd` into a notes folder moves the session cwd out of git.
- `e2e-local.mjs` / `test:rls` reset the DB: no agent psql during them.

## Verify first
`git fetch trace` · `git branch --list "m2/fix-*" -v` · `git log --oneline -3 m2/fix-merge` (`7793dbc`) ·
`git rev-parse --short m2/integration` (`f9010f3`) · `git status` (m1-integration, m2-integration) · `docker ps` ·
read `m2-fix-lead-status.md` and the four reports' "Fix round 1" sections in the notes folder.
