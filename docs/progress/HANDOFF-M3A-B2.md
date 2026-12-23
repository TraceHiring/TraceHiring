# HANDOFF — M3a BUILD 2 (Wave 1), 2026-12-13

Reason for stopping: usage guard (5-hour window shared with two other sessions).

## Where we are
- Milestone **M3a**, phase **BUILD 2 = Wave 1** (C1 edge, C2 api gateway, C3 jobs) **plus C5** (edge link + OTP
  tests) as a 4th writer (spec §1.8 W1-9; build-notes Autopilot changes 2026-12-12).
- Staging branch **`m3a/w1-merge`**: cut from `trace/m3a/integration` `167fb13` (BUILD 1 merged, no code change), plus
  the lead commits `63c2e19` (redact log key `n`, AT-M3a-28), `4e719e5` (chain allow-list `retiredStreamIds`,
  `activeStreamId`, `resumeConsumed`), `4827203` (spec §1.8 W1-1..W1-9, build-notes row), and this handoff.
  **No stream is merged yet.** `m3a/integration` is still `167fb13`.
- **G2 (database) was still closed** at the last check: spec §10 on `trace/m3a/integration` showed no DC-M3a-5
  **Result** and the BUILD 1 session (`local_133fa091…`) had not said it was finished. No database test, test:rls or
  `pnpm verify` has been run by BUILD 2.
- Draft CI PR `m3a/integration → main` is TraceHiring/TraceHiring#20 (opened by BUILD 1; static, rls, security,
  migrations green on `167fb13`).

## Streams (branch, worktree `.claude/worktrees/m3a-<stream>`, state)
| Stream | Branch @ tip | First reviews | Fix round | Re-review | Next |
| --- | --- | --- | --- | --- | --- |
| C5 edge link | `m3a/c5-edge-link` @ `0e7b4f8` | spec PASS WITH FINDINGS; security BLOCK (test isolation) | done (5 writer commits + lead `0e7b4f8`: per-harness link-cache store in `app.ts`/`edge.test-helpers.ts`/`no-error-reporter.test.ts`) | **PASS** | merge last (after C3, C1, C2) |
| C3 jobs | `m3a/c3-jobs` (writer tip `512b7b0`; fix commits on top) | spec, security, database: all PASS WITH FINDINGS | **done** `e9633ab..9f2d0dc` (9 commits; 1001 jobs unit tests per writer, re-run them). Writer deviations to approve at the re-review: authority-missing refused only over a non-final row (a keyless replay over its own final row still lands); progress reads pins before its UPDATE | to do (+ run `npx vitest run -c vitest.db.config.ts` in workers/jobs after G2) | run db tests (`workers/jobs`: `npx vitest run -c vitest.db.config.ts`) once G2 opens; confirming re-review; merge FIRST |
| C2 api gateway | `m3a/c2-api-gateway` (writer tip `80a777a`; fix commits on top) | spec, security, database: all PASS WITH FINDINGS (no Blocking/High) | **done** `3aaf85f..4f060d5` (6 commits; 1038 api tests per writer, re-run them) | to do | lead SQL drift + pgTAP copies, then re-review; merge 3rd | fix round (Opus) from the notes file; lead adds gateway SQL drift + verbatim pgTAP copies (spec review M2); merge 3rd |
| C1 edge authority | `m3a/c1-edge` @ `5b013d2` (edge 673 pass; 3 expected lead-file fails, re-run by lead) | security PASS WITH FINDINGS (1 Medium: empty retired stream has no paused-edit edge; 3 Low); spec PASS WITH FINDINGS (2 Medium: pre-M3a meta upgrade, property test lacks re-logins/amnesty; 7 Low) | not started (Opus, from the C1 worktree) | — | fix round after the spec review; merge 2nd |

All review findings, with file:line and fixes: `docs/progress/m3a-wave1-review-findings.md` (copy of the session notes file; C1's spec review included).

## Known red on `m3a/w1-merge` (lead's own regression, fix lands with C1)
- `63c2e19` redacts the exact log key `n`; `workers/edge/src/session-core.ts:1520` logs `session.mirror_failed` with
  `n: failedNow`, so 3 edge tests fail: `mirror.test.ts` x2 (C1 owns; C1 was asked to rename the field to `failures`)
  and `log-hygiene.test.ts` x1 (lead: change `n` → `failures` in `LOG_FIELDS` and the `mirror_failed` case in C1's
  merge). Nothing else known red; `pnpm verify:fast` was green on `167fb13` (3247 tests).

## Lead work owed at the merges
- C1 merge: `route-inventory.test.ts` + `'POST /v1/session/buffer-key'`; `log-hygiene.test.ts` `n` → `failures` and any
  cases C1 reports (nonce, buffer key, answer text, claims).
- C2 merge: `supabase/tests/rls_m2_api_statements.test.sql:657-659` drop the three `setSessionId` cases, `plan(60)` →
  57, header (l.3) and bi2 comment (l.554); fixture i8 still needs `session_id` + `session_grant_exp ≈ now()+1h`;
  relabel the readback at ~661. `services/api/src/log-hygiene.test.ts` AT-M3a-28 cases (C2's report). Gateway
  statement snapshot + drift test + verbatim pgTAP copies as `trace_candidate` (C2 spec review M2).
- C3: stale comment `workers/jobs/wrangler.jsonc:79-80`; sweep enqueue memory (security M, part 2) needs a key scope
  or table: decide (lead) — deferred, not in the C3 fix round.
- Floors: raise `rls-min-count` / `catalog-min-count` from today's values after test:rls.
- Then: one full serial `pnpm verify` on `m3a/w1-merge`, fast-forward `m3a/integration`, push, Linux CI on #20.

## Lessons (this session)
- Resuming a subagent with SendMessage pins it to the lead's CURRENT worktree, not its own: for a fix round,
  EnterWorktree into the stream worktree and launch a FRESH agent there.
- Writers and reviewers launched from inside the stream worktree can run git and tests there.
- The C5 cache leaked across workerd test rows via the real `caches.default`: inject per-app stores in tests.

## Update after the stop (2026-12-13, from the BUILD 1 session)
- **G2 is OPEN:** BUILD 1 finished DC-M3a-5; the local database and e2e ports are free for BUILD 2.
  `trace/m3a/integration` = `1651d18` (167fb13 + the DC-M3a-5 result in §10); CI green on #20 (do not open another).
- BUILD 1 will merge `trace/m2/integration` (dated cross-spawn 7.1.1 override: lockfile + osv-scanner only) into
  `m3a/integration` at about 04:41–05:15 IST and push; this session told it to go ahead (BUILD 2 does not hold
  `m3a/integration`).
- Therefore, before the final fast-forward: `git merge --no-ff trace/m3a/integration` into `m3a/w1-merge`
  ("chore: merge m3a/integration into m3a/w1-merge"; expect the lockfile change → `pnpm install --frozen-lockfile`),
  so `m3a/integration` can fast-forward to `m3a/w1-merge`.

## Next step (exact)
1. G2 is open (see the update above): the database is BUILD 2's. Merge `trace/m3a/integration` into
   `m3a/w1-merge` first.
2. Collect the C3 and C2 fix rounds and C1's spec review (branch logs; findings file in the notes folder; re-run
   each package's tests yourself), run C1's fix round (Opus, from the C1 worktree), then one confirming re-review
   per stream (two streams may share one agent, separate verdicts).
3. Merge into `m3a/w1-merge` in order C3, C1, C2, C5 (`git merge --no-ff`, "chore: merge …"), with the lead fixes
   above, db tests + test:rls after G2, then full serial `pnpm verify`, ff `m3a/integration`, push, CI on #20.

## Live state, 2026-12-22: Wave 1 is finished
- C3 `513783e`, C1 `a750611`, C2 `4adc136`, C5 `aa20ea5` are merged into `m3a/w1-merge`, with the lead edits owed at the merges.
- Deps (cross-spawn 7.1.1, minimatch 11.0.10, vite 8.3.8, semver 6.3.2 and 7.8.6) are on m1, m2 and m3a integration, CI green.
- Rulings W1-10 to W1-19 are in spec §1.8. BUILD 3 pre-flight: `m3a-wave2-preflight.md`. Open items with owners: the close-out
  table at the end of `m3a-wave1-review-findings.md`.
- The older sections above are history. The current handoff is `docs/progress/HANDOFF.md` on `m1/integration`.
- Local checks: `docker exec -i supabase_db_trace psql` with `begin; create extension pgtap with schema extensions;` in front of a
  test file runs it alone in under a second. RAM is tight (under 2 GB free): nothing heavy side by side.
