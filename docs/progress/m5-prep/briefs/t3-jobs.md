# T3: scoring jobs

**Branch** `m5/t3-jobs`. **Model and reviews:** **Opus**; first reviews by spec-reviewer, security-reviewer and database-reviewer, then one confirming re-review. **Documents** are on `m4/prep` and `m5/prep` until the leads merge them; written against M3b `80f5eda1`, so check line numbers.

## Goal
The chain `scoring_fast` → `transcribe` → `grade` → `scoring_final` on its own queue, with two side jobs that can neither delay nor change a score. Slow calls run outside any transaction, a failure is never a zero, and an old test is scored as today.

## You own
`workers/jobs/src/{quality,grading,transcribe}/**`; `workers/jobs/db-test/{m5-*,scoring}.db.test.ts`.

**You do not touch:** `workers/jobs/src/queue/**`, `src/index.ts`, `wrangler.jsonc` (bridge: ask), `workers/jobs/src/{mirror,sweep,integrity,similarity,media-check}/**` (M4), `src/{drafting,members}/**` (your lead). Every other file has another owner: `docs/progress/m4-prep/ownership.md`.

## Read in full before you start
`CLAUDE.md` · `specs/m5-scoring.md`: §1.4, §2, §3 in full, §4.1 to §4.5, §4.8, §5.2 to §5.4, §6, §8, §10 · `docs/progress/m4-prep/bridge.md` §2 to §5 · `docs/progress/m5-prep/spec-vs-code.md` (rulings) · the row of your stream in `docs/progress/m5-prep/preflight.md` §2. Rulings the supervisor has confirmed win over the spec text they name.

## Interfaces you build on, and those you must deliver
- **Registry:** `@trace/shared/stage-registry` (`QualityContext`: `db.run('quality' | 'scoring_sweep', …)`, `evidence`, `transcripts`, `send(message, { delaySeconds })`, `notifyIntegrity(ids, 'quality' | 'fact')`), `sweep` is a list: `mirror` (`private.sweep_pending_scoring`) for tests without a scoring version, `own` (`private.sweep_pending_scoring_m5`) for yours; your `quality/register.ts` (the bridge left today's stage in `afterMirror`; `graderFor` lives there and `MockLlmGrader` may be named only there).
- **Messages:** `ScoringQueueMessage` in `@trace/shared/contracts/m5`. A handler answers `{ done: true }` or `{ again: { delaySeconds } }`; a throw is a retry.
- **From T1:** all of `packages/scoring`, `checkReason` among it (A5-32): call it before a reason is stored; when it refuses, store the constant and log only `issue`. **From T2:** adapters, mocks, `VendorError`.
- **From M4 on the mirror and in the database:** `session_items.assessable`, `responses.active_ms`, `sessions.probe_answered`, `probe.json` (`ProbeFileV1`). They are null for older sessions: null assessable reads as true.
- **Shared:** `sessionPositionOf`, `SessionFact`, `sideJobKey`, `session-layout`.
- `quality/fake-db.test-helpers.ts` is imported by M4's tests: keep its exports.

## Rulings that apply to you
M5-1 to M5-5, M5-7 to M5-12, M5-16, M5-19, M5-22 · B-1, B-2, B-4 · A5-2 (old voice tests stay pending), A5-6 (retakes), A5-15 (budget), **A5-41** (budget used up: the message is sent again later, the age clock stands still, no hold, no score; a named test in `grading/limits.test.ts`), A5-39 (`probe_check` writes 2 with the mock; the fact stays context), A5-16 (fixed share per invocation), **A5-38** (your db-test `m5-limits`: 20 rubrics in one score; keep the refusal above that), **A5-44** (a scoring version you do not know: report, send again after an hour, write nothing, never guess; one closed list, no default branch; `afterMirror` runs today's stage for null, `d1-scoring-v1` and `m1-scoring-v1` and sends `scoring_fast` for every other; the sweep gets your list; tests `quality/unknown-version.test.ts` and `db-test/m5-unknown-version.db.test.ts`), **A5-45** (one place, `erasing(tx, org, id, cls)` in `quality/erased.ts`, `id` = invitation or session, answers no until M7; ask it before the vendor call too, and when a recording is missing. "The same question is asked for a session or an invitation that cannot be found, and again right before every write to R2: `private.erasing(p_org, p_id, p_class)`, where `p_id` is the invitation id or the session id, knows an erased person for 90 days. Yes ends the message as done; no stays the error it is today." But the vendor's copies are deleted all the same; tests in `quality/erased.test.ts`), A5-43 (you read the stored version, never `private.current_scoring_version()`), A5-17 to A5-20, A5-24, A5-25, A5-31 (you may read `attempt`, neither `retake_of` nor a reason; it only selects the recording and reaches no grader, total, reason or text. Two tests: both attempts are one slot; the same recording as attempt 1 and as attempt 2 gives the same score), A5-32, A5-34 (an old voice test is never scored and never listed), A5-36 (`private.notice_covers(p_org uuid, p_session uuid, p_purpose text)`: pass the message's org; another org than the job's, an unknown purpose or a missing consent answers false, and false means no real vendor and no fact) · RC-22, RC-24 of `rechecks.md` (closed, read them): choose the attempt after the settle window, never before, because the first can become complete later than the second. Two tests in `quality/voice-selection.test.ts`: "two complete attempts: the newest counts, whichever became complete last" and "an interrupted, complete attempt 1 counts when attempt 2 has no complete recording".

## Acceptance tests
AT-M5-01 (`quality/round-trips.test.ts`), 02 (`transcribe/*.test.ts`), 05 (refusals), 07 (`grading/injection.test.ts`), 13 (`grading/handler.test.ts`, `db-test/scoring.db.test.ts`), 14 (`grading/errors.test.ts`), 16 (`quality/voice-selection.test.ts`), 21 (`grading/probe-check.test.ts`), 23 (`transcribe/vendor-jobs.test.ts`), 24, 25 (`grading/limits.test.ts`).

## Easy to get wrong
- Read inputs and commit → call → write with `on conflict do nothing`. A test must prove that no transaction is open during a call.
- The last-piece check takes the lock first and asks in a **separate** statement. Two last pieces → one `scoring_final`.
- Ask `private.session_withdrawn` before the call and before the write.
- `session_facts` cannot be read by your role: insert with `on conflict do nothing`, no target, no `returning`.
- Never `ctx.send` inside an open transaction. A redelivered message whose row exists checks again and sends again.
- `needs_attention` is a settled piece, never a zero, never a score. One candidate's odd text can never stop the lane.
- Delete the vendor's copy on success, on failure and on withdrawal; the row of `vendor_jobs` exists before the submit call.

## Rules of this project (all of them apply to you)
- `CLAUDE.md` rules 1 to 9. If something that touches them is unclear, stop that part and ask the lead. Do not guess.
- You work in your own git worktree on branch **`m5/t3-jobs`**, cut from `m5/integration`. `pnpm install --frozen-lockfile` first.
- **Only the files under "You own".** For anything else write the exact text you need under "Lead asks" in your report.
- Tests first: see each new test fail for the right reason, then write the code. Never weaken, skip or delete a test, and never plan to. An old test changes only where this brief names it.
- Commit at every green step: conventional commits, every line at most 100 characters, last line `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Never `--no-verify`.
- Push only your own branch, plainly: `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace m5/t3-jobs`. Never force-push, rewrite pushed history, or move or delete a branch, tag or worktree. No merge into `main` or the integration branch: the lead merges. Never merge a Dependabot pull request.
- No production, no staging dispatch, no paid plan, no call to a real vendor. Never read `.env*` files or a secret.
- The repository is public: no secret, no personal data, no recipe for an open security finding. Synthetic data only.
- The shared database stack, Docker and a full `pnpm verify` belong to the lead. At most two test processes of yours at a time; run single files while you work.
- Logs, errors and test names hold ids, counts and constant codes: never an answer, a transcript, a quote, an address, or which accommodation was asked for.
- Check a fact in the code before you use it; the merged code wins over every document. Where the spec is silent on how, take the simplest way and report it.

## Done means
Your acceptance tests pass, and every test of the packages you touched; `tsc`, `eslint --max-warnings=0` and `prettier --check` are clean for them; `python docs/progress/m4-prep/ownership-check.py HEAD` finds no foreign file in your diff (compare with `git diff --stat m5/integration`); the tree is committed and pushed.
Report, at most 60 lines: branch and tip · what is built, by test id · tests with counts · old tests changed, with the reason · choices you made · lead asks with exact text · what is not proved and why. Say plainly what failed or was skipped.
