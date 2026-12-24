# S4: integrity jobs

**Branch** `m4/s4-jobs`. **Model and reviews:** **Opus**; first reviews by spec-reviewer, security-reviewer and database-reviewer, then one confirming re-review. **Documents** are on `m4/prep` and `m5/prep` until the leads merge them; written against M3b `80f5eda1`, so check line numbers.

## Goal
The jobs that turn a finished session into a band, for `b2` tests through their own queue and for old tests exactly as today: picture check, band with revisions, similarity in a drive, faster mirror, sweep.

## You own
`workers/jobs/src/{integrity,similarity,media-check,mirror,sweep}/**`; `workers/jobs/db-test/{m4-*,lab-mode,revision}.db.test.ts`.

**You do not touch:** `workers/jobs/src/queue/**`, `src/index.ts`, `wrangler.jsonc` (bridge), `workers/jobs/src/{quality,grading,transcribe}/**` (M5). Every other file has another owner: `docs/progress/m4-prep/ownership.md`.

## Read in full before you start
`CLAUDE.md` · `specs/m4-capture-integrity.md`: §1.4, §4.3 with its table, §4.7, §5.2, §5.3, §5.5, §5.6, §6.4, §9, §11 · `docs/progress/m4-prep/bridge.md` §2 to §5 · `docs/progress/m4-prep/spec-vs-code.md` (rulings) · the row of your stream in `docs/progress/m4-prep/preflight.md` §2. Rulings the supervisor has confirmed win over the spec text they name.

## Interfaces you build on, and those you must deliver
- **Registry:** `@trace/shared/stage-registry` (`IntegrityContext`: `db.run('integrity' | 'integrity_sweep', …)`, `evidence`, `send`, `pictures.delete`, `fingerprintKey`, `storedMirror`; the registration's hooks `afterMirror`, `afterProgress`; `sweep` is a list: old tests `mirror`, `b2` tests `own`), your `integrity/register.ts` (the bridge left today's behaviour in it).
- **Today:** `integrity/{handler,load,input-version,band-call,store}.ts`, `mirror/{handler,writes,draws,progress,withdrawn,evidence,pipeline}.ts`, `sweep/pending.ts`.
- **From S1:** `deriveSignals`, `coverageV2`, `engineFor`. **From S3:** `checkStill`, `checkFrames`, `checkStartPhoto`. **From shared:** `verifyChain`, `verifyEventLines`, `checkEditLines` (`@trace/shared/evidence-check`), `sessionPositionOf`, `wordsOf`, `phrases-v1`.
- **Database:** migrations M4-a to c are merged: `private.integrity_scope`, `private.sweep_pending_integrity` (old tests, `mirror`) and `private.sweep_pending_integrity_b2` (`own`), `integrity.input_checks`, `media_checks`, `match_keys`, `pair_facts`.
- **M5 calls you** with `integrity_band`, cause `quality` or `fact`; it may come before, during and after your own run, and twice.

## Rulings that apply to you
M4-2, M4-7 (a), M4-18, M4-22 to M4-26, M4-33, M4-35 · B-1, B-2 (keep the `b1` path of the handler) · A4-1 with section 1a (pass on only the edits without salt; damage: alert, no band, never a flag; **always replay the opened edits against `final.json` after it**, with a test where an edit is disguised as a closed line, because the kind of a closed line is not proven; a seeded salt is found in no row, log or message), A4-24 (oval numbers as `params`), **A4-36** (copy `session_position` and `severity` of a flag into its timeline entry, both null for `matched_submission`: M6 needs them; a flag entry of that kind stores the constants `M4-MATCH` and `T1`, never the real rule), the check's `lastEventSeq` comes from `sessions.last_event_seq`, never from `mirror.json` (M4-35), A4-5, A4-23, A4-28 (keys per revision), A4-29 (suspended sessions' pictures), A4-30, A4-31. **A4-43** (`help_windows` becomes one `context` entry with `count` and `observed.duration_ms`, offset 0, no `signal_seqs`; test in `db-test/m4-help-windows.db.test.ts`), **A4-47** (one place, `erasing(tx, org, id, cls)` in `integrity/erased.ts`, `id` = invitation or session, answers no until M7; every job and your sweep ask it. "The same question is asked for a session or an invitation that cannot be found, and again right before every write to R2: `private.erasing(p_org, p_id, p_class)`, where `p_id` is the invitation id or the session id, knows an erased person for 90 days. Yes ends the message as done; no stays the error it is today." Tests in `integrity/erased.test.ts`).

## Acceptance tests
AT-M4-02 (`integrity/legacy.test.ts`), 07, 08 (`integrity/evidence-damage.test.ts`), 09, 14, 20, 22, 29, 35 (`mirror/round-trips.test.ts`). Every new statement runs in a `db-test` at least once: a fake database proves no SQL.

## Easy to get wrong
- Take the advisory lock **before** reading any fact. A revision is complete in itself; nothing joins a finished one.
- `match_keys` commits before it sends `match_compare`: that is why no lock is needed. Compare different candidates only.
- Nothing about the other side of a pair in a log, a card, a timeline entry or an error, not even a count.
- The `rejected` row commits first, then the object is deleted. A picture problem never delays the band.
- Damaged evidence gives **no** band and an alert, never a flag. A file that is missing because its class was erased is no damage: ask again before you say so (A4-47).
- `FINGERPRINT_KEY` missing: similarity fails closed, the band goes on.

## Added after the first reviews of Wave 0 (`spec-vs-code.md` section 5)
- Get the leaves with `chainLeaves(lines)`; null is damage. The mask of a still is the custom metadata `mask` of its R2 object (`decodeMask`), for a suspended session too.
- A card has at most `TIMELINE_ENTRIES_MAX` entries: the constant is shared with the reader.

## Testing bundle `b2`
`private.current_integrity_bundle()` answers `b1` until all six streams are merged (spec M4-2, 12.5). So test `b2` yourself: a fixture with bundle `b2` in unit tests, the function replaced inside the test in SQL and database tests. Never write `b1` or `b2` as the current bundle in code.

## Rules of this project (all of them apply to you)
- `CLAUDE.md` rules 1 to 9. If something that touches them is unclear, stop that part and ask the lead. Do not guess.
- You work in your own git worktree on branch **`m4/s4-jobs`**, cut from `m4/integration`. `pnpm install --frozen-lockfile` first.
- **Only the files under "You own".** For anything else write the exact text you need under "Lead asks" in your report.
- Tests first: see each new test fail for the right reason, then write the code. Never weaken, skip or delete a test, and never plan to. An old test changes only where this brief names it.
- Commit at every green step: conventional commits, every line at most 100 characters, last line `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Never `--no-verify`.
- Push only your own branch, plainly: `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace m4/s4-jobs`. Never force-push, rewrite pushed history, or move or delete a branch, tag or worktree. No merge into `main` or the integration branch: the lead merges. Never merge a Dependabot pull request.
- No production, no staging dispatch, no paid plan, no call to a real vendor. Never read `.env*` files or a secret.
- The repository is public: no secret, no personal data, no recipe for an open security finding. Synthetic data only.
- The shared database stack, Docker and a full `pnpm verify` belong to the lead. At most two test processes of yours at a time; run single files while you work.
- Logs, errors and test names hold ids, counts and constant codes: never an answer, a transcript, a quote, an address, or which accommodation was asked for.
- Check a fact in the code before you use it; the merged code wins over every document. Where the spec is silent on how, take the simplest way and report it.

## Done means
Your acceptance tests pass, and every test of the packages you touched; `tsc`, `eslint --max-warnings=0` and `prettier --check` are clean for them; `python docs/progress/m4-prep/ownership-check.py HEAD` finds no foreign file in your diff (compare with `git diff --stat m4/integration`); the tree is committed and pushed.
Report, at most 60 lines: branch and tip · what is built, by test id · tests with counts · old tests changed, with the reason · choices you made · lead asks with exact text · what is not proved and why. Say plainly what failed or was skipped.
