# HANDOFF: M3b, Wave 1 merged, its last checks open (chat B, 2026-12-23, 10:40 IST)

Kept current on `m3b/integration` by the M3b lead. The repo wins over this file. Coordination: the chat "Trace M8 closed beta supervisor" (session `local_907943da-345d-4623-878b-bf6e5b6e23c5`) coordinates all chats; report to it with commit and CI run id.

## Where we are

- Phase **BUILD**. Wave 0 and the three streams of **Wave 1** (D1 edge, D2 api, D3 jobs) are merged into `m3b/integration` (code tip `94e1f6e4`, pushed); `main` with M1, M2 and M3a is merged in. Draft PR TraceHiring/TraceHiring#21 is never merged.
- **Wave 1 is not finished yet.** Open, in this order:
  1. The fresh **security and spec re-reviews** of the merged result (`94e1f6e4`). Their findings go into `docs/progress/m3b-wave1-review-findings.md`; if that file has no section for them, start both again (scope and questions: section "Re-review prompts" below).
  2. One fix round for their findings, and a confirming look at the fixes.
  3. A **full serial `pnpm verify`** on the shared stack. The last green one is on `a27e0e03`, before the streams were merged.
  4. **Linux CI** with `run_e2e=true`: run 51252284402 on `94e1f6e4` was running. The last green one with all browser tests (42 passed) is 51245196212 on `d63a1590`, before D1 was merged.
- No writer runs. The branches `m3b/d1-edge`, `m3b/d2-api` and `m3b/d3-jobs` are contained in `m3b/integration`; leave them and their worktrees alone.

## Proof so far (after the merge of D1)

Edge 1,044, shared 2,880, api 1,240, scripts for the changed files green; jobs unit 1,220 and db-tests 142 before the last small changes; pgTAP 6,387 on the scratch servers at the merge of D2 (floor 6,207 rls, 180 catalog); 16 M3b race pairs. These are single runs, not a verify.

## Read next

| File | What |
| --- | --- |
| `docs/progress/m3b-wave1-review-findings.md` | every finding of 11 reviews with its outcome |
| `docs/progress/m3b-wave1-preflight.md` §7 | rulings W1-1 to W1-18 |
| `docs/progress/m3b-wave2-preflight.md` | what D4, D5, D6, D7, M4, M7 and M8 inherit, and the conditions of the M3a verdict |
| `docs/progress/m3b-wave1-briefs/` | the briefs; `common.md` serves the next writers too |
| `specs/m3b-candidate-experience.md` §1.9, §1.10, §13.3, §14 | founder answers, rulings, streams, acceptance tests |

## Next steps after Wave 1

1. **Lead, early (founder, through the supervisor):**
   - Remove the final-mirror allowance without `authority` (OPEN-M3a-3): `contracts-candidate.ts` (three optional fields, near lines 1285 to 1297) and its legacy test (near 2668), `workers/jobs/src/mirror/{handler,writes}.ts`, `specs/m3a-session-authority.md` lines 282 and 519. It was owed as the first commit after the M3a close.
   - REV-17: `e2e-local` must really run on pull requests to `main` (`.github/workflows/ci.yml`, `scripts/check-workflows.mjs` and its test).
   - REV-10: the coverage run for session authority, scoring and RLS, before the M3b REVIEW. REV-18: `docs/reviews/M3a.md`.
2. **Wave 2:** D4 (edge link, portal, photo) and D5 (recruiter) can run side by side: no shared file. Sonnet writers, Opus reviews (spec §13.3). Write their two briefs first, from spec §13.3 and the Wave 2 pre-flight.
3. **Wave 3:** the lead's candidate files (with REV-21, spec W1-8, AT-M3b-43), then D6 and D7.
4. **BUILD 5:** E2E, measurements, the phone (DC-M3b-3, DC-M3b-8). Then REVIEW in a fresh chat.
5. Before the first staging deploy: a grievance contact for the orgs that exist there. No deploy before Wave 3 is merged. The supervisor will agree the files of a later Hyperdrive change (`scripts/lib/hyperdrive.mjs`, wrangler files); nobody on M3b is changing them.

## Slots and limits (supervisor, 2026-12-23)

M3b holds `supabase_db_trace` and the one full-verify slot until it says they are free. At most 2 code writers and 3 reviewers at once; the PC has about 1.5 GB free. Heavy checks and browser suites run on GitHub. Ignore the weekly limit; at 90 % of the 5-hour limit commit, push and start no new agent; hand over at 80 % of the context. M3b owns `supabase/**`, `packages/shared/**`, `packages/db-types/**`, the lockfile, `e2e/**`, `scripts/**`.

## Gotchas

- Push: `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace m3b/integration`. CI with browser tests: `gh workflow run ci.yml --repo TraceHiring/TraceHiring --ref m3b/integration -f run_e2e=true -f run_m2_bulk=false -f run_m3a_chaos=false`.
- Scratch databases: `node docs/progress/m3b-wave0-drafts/scratch.mjs reset jobs` (also `api`), then `test jobs[,api] [file ...]`, `psql jobs`. `m3b_jobs` listens on 127.0.0.1:54401.
- The jobs db-tests have no default database: `JOBS_TEST_DB_URL="postgresql://postgres:scratch@127.0.0.1:54401/work" npx vitest run -c vitest.db.config.ts` in `workers/jobs`. Races: `TRACE_RACE_DB=m3b_jobs/work node scripts/test-concurrency-local.mjs --scratch`; they commit rows, so reset before pgTAP.
- A function that a migration derives again needs its `-- m3b:<name>` line and a row in `rls_m3b_bodies_live`.
- New pgTAP fixtures: an org needs a grievance contact before a consent (notice v2); see the column default at the top of the older files.
- Subagents can stop at a permission prompt that only the user can answer. Two streams stood still for hours that way: say so to the user at once.
- Run `eslint` before a commit; the full verify stops at lint first. Never chain a commit to a test run without checking its result.
- Commit headers and body lines at most 100 characters.

## Re-review prompts (only if the reports are missing)

Two fresh reviewers (`security-reviewer`, `spec-reviewer`) on `git diff 06ba335a..HEAD`, read-only: the fix rounds nobody reviewed, and the seams edge to api and edge to jobs (build real messages with the edge's code and run them through the jobs' code in memory); every ruling W1-1 to W1-18 with the test that fails without it; whole flows with one part down. The database part is done (`c5db9fb0`, PASS WITH FINDINGS, closed).

## Prompt for the next chat (M3b lead)

```
Resume Trace as the M3b lead (chat B). Work in the worktree that has m3b/integration checked out; push only m3b/*.

READ FIRST: CLAUDE.md, docs/progress/HANDOFF-M3B.md (all of it), docs/progress/m3b-wave1-review-findings.md, docs/progress/m3b-wave1-preflight.md section 7, docs/progress/m3b-wave2-preflight.md, specs/m3b-candidate-experience.md sections 1.9, 1.10, 13.3, 14. The repo wins over any handoff.

VERIFY FIRST: tip of trace/m3b/integration, clean tree, the CI runs of that tip. Introduce yourself to the supervisor chat named in the handoff.

TASK: finish Wave 1 (open findings of the two fresh re-reviews, one fix round with tests first, a confirming look, full serial pnpm verify, Linux CI with run_e2e=true), report it with commit and run id; then the lead's early items (OPEN-M3a-3, REV-17), the briefs of D4 and D5, and Wave 2 to "merged, verify and CI green".

RULES: CLAUDE.md rules 1-9; tests first, never weaken or skip one. At most 2 writers and 3 reviewers. Writers use only their own scratch databases. No staging deploy, no production, no merge into main. Never force-push, never --no-verify, never read .env*. Hand over at 80 % of the context.
```
