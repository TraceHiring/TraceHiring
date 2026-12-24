# HANDOFF M4, BUILD 1b → BUILD 1c (2026-12-24)

**Why it stops:** context past 80 % (rule of the brief). The tree is clean, everything is pushed.
**State:** the bridge is built, reviewed and green on Linux (`c735ab29`, run 51524197062, all five jobs). Wave 0, steps 1 and 2 are written, reviewed once and fixed; **their confirming look is open, and the notice text may not be hashed before it.** Nobody else writes on `m4/integration`.

## State of BUILD 1c (2026-12-24, 13:05 IST; wins over the text below)
- Lead: BUILD 1c. CI green on `41bd185f` (run 51532152137, five jobs). R1 to R4 and the noon answers on the notice are built: `0555253d`, `3009159d`, `e8e748b6`. Type checks and wide test runs were not run here (memory below 1.5 GB): read CI on the tip.
- **Confirming look: SPEC says BLOCK, narrow. The notice may not be hashed.** Full findings with exact texts: `m4-wave0-confirming-spec.md` in the shared notes of supervisor 2 (`local_6dcf62fe-...`). None is fixed yet. The SECURITY word is still open.
- To fix in the notice: W0C-SPEC-1 (what is kept longer), 2 (same report; **words need the supervisor**), 3 (Trace support reads a report), 5 (similar texts), 6 (camera in the warm-up), 7 (assistive tools), 8 (contact details; M7 confirms first).
- To fix elsewhere: 4 (**supervisor and M5:** the percentile filter reads `accommodation_applied`, which M4-b takes from staff), 10 (S5's brief: app texts), 11 (card and row schemas for the kinds of `b2`), 12, 13, 14, and 9 (row for M7).
- DC-M4-1, first half, is in `preflight.md` section 3. P10 waits for the supervisor's word on the model card.
- Then: merge M5's `a0d57f68`; the final M3b commit, named by the supervisor; only after it the migrations.

## Where it stands
- Branch `m4/integration`, cut from the reviewed M3b commit `fba3f648`, with `m4/prep` merged. Draft pull request 23 (never merged) runs Linux CI on every push.
- Supervisor: "Trace supervisor 2: M3b to closed beta", `local_6dcf62fe-36fd-41e3-a528-74ecba47b571`. Report (a), the recheck, was sent. Report (c) Wave 0 is open.
- M3b's fix round goes on behind `fba3f648`. Merge `m3b/integration` forward only at commits the supervisor names; then do the last section of `docs/progress/m4-prep/rechecks.md` again. M3b was asked to keep new migrations at or below `20261224195959`.

## The bridge, commit by commit (`bridge.md` section 11)
| # | Commit | What |
| --- | --- | --- |
| – | `f736c52b` | spec revision 4 (`spec-sentences.md`, three sentences of the M8 register), briefs of S2 and S5 corrected, W3-LOW-1 in both |
| 1 | `9be4f4d5` | package bytes v1, v2, v3 recorded |
| 2 | `7d117329` | `contracts-d1` split, layout check in `@trace/shared/session-layout` |
| 3 | `da72f494` | four empty packages, boundaries, never-build words |
| 4 | `092f08e8` | registry types, facts, positions, m4 and m5 messages, package v4 |
| 5 | `94f634ac` | pgTAP, red |
| 6 | `43b54033` | migrations `20261224200000`, `20261224201000`, db types, `rls-min-count` 6704 |
| 7 | `8353dd04`, `fb249962` | mirror's new columns, package 4; registers, registry, sweeps, queues (7 and 8 of the list in one) |
| 9 | `eee422ae` | api: package core and two parts, 81 routes in lists by module |
| 10 | `34a52eb6` | recruiter: two card files |
| 11 | `737a6ed6` | race files, `measure` project, ADR numbers |

## Checked, with numbers
- pgTAP on a new scratch server: base 87 files, 6,653 assertions, 0 failed; with the bridge **93 files, 6,884, 0 failed**, MT-14 green.
- jobs: 1,361 unit tests and 142 database tests (the red test of B-2, two connections, among them); api 1,358; recruiter 1,422; scripts 3,351; config 898; shared 2,925.
- `ownership-check.py fba3f648`: 0 files without exactly one owner.
- The last runs of edge, candidate, all type checks, lint and the races: see "Result of the last checks" below.

## Built differently from `bridge.md`, on purpose (tell the reviewers)
1. `sideJobKey` also takes the job `integrity_band` and a part `r<n>` (A4-28 needs both; `jobs.ts` is a bridge file).
2. The three sweep lists are read **one after the other**, not at the same time: the cron already holds up to three other connections. A list that fails is logged (`sweep.list_failed`) and reported as `SweepListError`.
3. `afterProgress` runs after every progress message, also after a no-op: a message that is retried because the hook failed is one. S4's hook must bear being called twice.
4. `queue/consumer.ts` is unchanged but for two `export` words (`errorClassOf`, `failureOf`).
5. `ruleset_versions.integrity_bundle` is read by the api (`authoring.ts`, `RulesetRow`), so that `integrity-part.ts` gets it; `b2` is refused as `no_settings` until Wave 0.
6. Two old tests changed that section 10 did not name: `contracts-candidate.test.ts` (`probeAnswered`, now in section 10), and the file lists of three `rule1-separation.test.ts` in the api (`routes.inventory.ts`). In `wrangler-bindings.test.mjs` the retry and `max_concurrency` lists grew.
7. never-build also refuses `landmarker` and the plurals of the three template pairs.
8. `packages/db-types` was generated from the scratch server with `--db-url … ?sslmode=disable`, not from the shared stack. Linux CI (`rls`) compares it byte for byte.

## The fix round (2026-12-24, by BUILD 1 itself)
Three first reviews: PASS WITH FINDINGS, no Blocking or High. All of the list "Fix before M5 merges" is fixed, one commit each, tests first; what is left and who owns it: `bridge.md` section 11a.

**Results of the fix round** (code: `c735ab29`; database runs on a newly reset `m3b_api`)
| Run | Result | On |
| --- | --- | --- |
| pgTAP, whole set | 93 files, 6,891 assertions (6,711 rls, 180 catalog), 0 failed | `4e72a8c3`; no SQL changed since |
| Database races | 27 OK, 0 failed | `4e72a8c3`; no SQL changed since |
| Jobs database tests | 144 passed | `c735ab29` |
| Jobs unit tests | 1,370 passed | `c735ab29` |
| Generated db types | byte for byte the committed file | `4e72a8c3` |
| shared, api | 2,925 and 1,358 passed, package bytes among them | `4e72a8c3` |
| scripts | 3,350 passed, **1 failed under load** ("stop and fail also end a client that stays half open"); three times green alone, its code is not touched by the bridge | `4e72a8c3` |

Confirming look by one fresh Opus reviewer on `4e72a8c3`: SPEC, SECURITY, DATABASE each PASS WITH FINDINGS, 0 Blocking, 0 High; one Medium and two Lows, all fixed in `c735ab29`. **Open when this was written:** the reviewer's word on that last commit, and Linux CI on it with `e2e-local`. BUILD 1 passes both on by message.

## Wave 0 so far
| Commit | What |
| --- | --- |
| `11ce1112`, `bcb3de3d` | the last Low of the bridge; B-14 (a minute between deliveries of drafting and member messages) |
| `070a58fb`, `b4f3cd89` | spec revision 5; rulings and briefs after the reviews (`spec-vs-code.md` section 5) |
| `8a5ee468`, `d4220ca5` | P1, P2: `contracts-m4{,-media,-settings}.ts`, `contracts-d1-integrity.ts`, `signal-catalog.ts`, `session-chain.ts`, `evidence-check.ts`, `words`, `phrases-v1`, `photo-oval`, `ticket-limits` |
| `0e7c0b41`, `ff8c8217` | P3: notice v3 (`m4-prep/wave0/notice/*.txt`, `notice-v3.ts`) |
| `3ff0511d`, `56606847` | P8: 240 recorded answers of engine 2, its move to `engines/v2`, `rules/m4-v1.json` with its test against spec 5.4 |
| `1fe3159f` | what a `b1` test is answered, byte for byte, at the edge and in the api. Never record it again |

**First reviews** on `1dcd09c4..0e7c0b41`: SECURITY PASS WITH FINDINGS (3 High), SPEC BLOCK, narrow (6 High). All High, Medium and Low findings are fixed, but for these: W0-SEC-6 (R4 below, founder), W0-SPEC-21 (a sentence in S6's brief), the wording of the Hindi for a native reader.
**Asked of the supervisor, no answer when this was written; the proposals are built:** R1 a family suppressed by `inputAssist` counts as usable (spec 4.6) · R2 the warm-up is `left_out` when writing and copying do not apply (A4-37) · R3 the notice line names looking at pictures too (A4-40) · R4, for the founder: staff see "an accommodation was applied" beside the result, although the notice promises "never which". If a ruling differs, the places are: spec 4.6 and 11, `WarmupBeginRes`, the notice texts and their two hashes in `notice-v3.test.ts`, `spec-vs-code.md` section 5, the briefs of S1, S2 and S5.

**Tests on `d4220ca5` to `b4f3cd89`, 2026-12-24, on this machine:** shared 3,076 · config 898 · band-engine 183 · jobs 1,372 · api 1,361 · edge 1,353 · candidate 2,174 · recruiter 1,422 · scripts 3,353 (2 run on Linux only); types and lint clean. Linux CI green up to `56606847`; **on `b4f3cd89` it was running.** Not run: the serial `pnpm verify`, pgTAP and database tests (no SQL changed since the bridge).

## New since the reviews, not built yet (2026-12-24, noon; build-notes section 0, row "Noon answers", `722fc922`)
1. **Notice v3, before its confirming look:**
   - Who grades: "Claude or a person", in words that stay true in both cases. If Claude is not ready in time, people grade the written answers too. Today's line and its test name Claude alone.
   - Who cannot use a camera: the employer checks the person's identity at the next interview (F-M8-16).
   - Logs: "We keep security logs (random ids, times, status codes, IP address where it is recorded) for 180 days, because Indian cyber-security rules ask for it. They contain no name, e-mail or answer. A request for deletion does not shorten this." The number is a value that can be set, like `STORAGE_PLACE_LINE`. No sentence may promise that a deletion reaches the logs: read the line about withdrawal and "delete your data" again. The test that refuses the words "IP address" in the notice changes by name; no IP address enters an integrity input, as before. Hindi too; counsel reads both.
2. **Rule 9, with M4-b (P6):** before the start a later "under 18" always wins and blocks (`blocked_age`, for good), also after "adult". Today the first answer stands (about line 1938 of `20261222120000_m3b_candidate.sql`; derive from the newest body). Red first, in the database and in the api: adult then under 18 blocks; under 18 then adult changes nothing; no session, no photo and no consent goes on after it; M3b's confirming question before a "No" stays. Rows A-D1-37 and C-36. Somebody who said it by mistake stays blocked in that drive for the beta: nothing to build.
3. **M5's results contract:** merge `a0d57f68` (branch `m5/q0-results-contract`, cut from `c735ab29`, nothing else in it) before S6 starts, best now. Both sides changed `packages/shared`: run the shared tests after it.
4. **Migration ranges, agreed with M5:** M4 `20261225000000` to `055959` and `120000` to `235959`; M5 `060000` to `115959`. M4-a to M4-c take `000000`, `010000`, `020000`, so M4-a comes before M5-b, which calls `current_integrity_bundle()`. `check-migrations.mjs` refuses a version later than now + 1 day (UTC).
5. **Memory:** start nothing heavy until the supervisor says so (M3b's full verify is next): single test files only, wide runs on GitHub. `m3b_api` is stopped; `docker start m3b_api` brings it back with the bridge applied.

## Next steps, in order
1. Read CI on the tip. Read the supervisor's answer to R1 to R4.
2. The two notice points and the merge of the section above, then the **confirming look** by one fresh Opus reviewer on `git diff 0e7c0b41..<tip>` (spec and security, a word for each; W0-SPEC-1 to 22, W0-SEC-1 to 14; the notice sentence by sentence once more). Fix, then report "notice v3 is reviewed" and "steps 1 and 2 are closed" to the supervisor: M5 gets that commit.
3. **Waits for the final M3b commit, which the supervisor names:** merge it (list at the end of `m4-bridge-review.md` in the shared notes; add the two `rls-min-count` up), do the last section of `rechecks.md` again, then pgTAP red (P4) and M4-a to M4-c, one after the other. `integrity_cards_guard` from `20261224100000`. M4-a: `current_integrity_bundle()` answers `b1`; the seed gives `b1` to a draft without settings; `detector_params_valid` mirrors `DetectorParamsV1`; the seed of notice v3 is the two text files byte for byte, `{{storagePlace}}` included; `band-rules-sync.test.mjs` compares `m4-v1.json` with the seed. M4-b: the guard fills `lab_mode` from the drive.
4. Full serial `pnpm verify` when the supervisor gives the slot. The script test "stop and fail also end a client that stays half open" failed once under load on 2026-12-24 and passed in every run since: if it is red again, look for the cause; it is not a known failure.
5. Day-one checks 1 to 3, ADR-036 and 037, P9 to P15. `@mediapipe/tasks-vision` is Apache-2.0 by npm; the newest version older than two weeks on that day (1.3.0 on 2026-12-24); weights' licence, size and osv not checked. A second writer for P12 and P15 only after a word of the supervisor. Three reviews, fixes, CI.
6. The page of DC-M4-2 also serves the founder's two checks (DC-M4-4 and 6): the steps are drafted in `m4-founder-checks-draft.md` in the shared notes (`local_6dcf62fe-…`). Tell the supervisor when the page is built.

## Practical
- Scratch database: `node docs/progress/m3b-wave0-drafts/scratch.mjs reset api`, then `test api [files]`. The server has a local port now, 54471, database `work`; the jobs database tests run with `JOBS_TEST_DB_URL` on it (`npx vitest run -c vitest.db.config.ts` in `workers/jobs`).
- Git Bash: Python and node do not see `/tmp/...` inside a script; pass the path as an argument.
- Push: `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace m4/integration`.
- Rules of the brief still hold: no merge into `main`, no production, no staging dispatch, no force-push, never `--no-verify`; one code writer, up to three reviewers until the supervisor says more; free memory above 1.5 GB before a heavy step.

## Result of the last checks
On `737a6ed6`, 2026-12-24:
- Linux CI, pull request 23: `static`, `rls` (MT-14 and the comparison of the db types in it), `security` and `migrations` **green**. **`e2e-local` was still running when this was written:** read it on the tip.
- Here: edge 1,348, candidate 2,174, shared 2,925, config 898, band-engine 176, vendors 410, api 1,358 tests passed; type checks without an error.
- The database races on the scratch server: 27 OK, none failed.
- **Not run:** a full serial `pnpm verify` on this machine (the slot is M3b's), the browser suites locally, `E2E_MEASURE` (no such spec exists yet), any review.

**Asked by the supervisor after the bridge was built, done in the brief only:** S2 has a new condition about `nothingKept` (`briefs/s2-edge.md`); it comes with the final M3b commit.

## Prompt for the next chat
> You are the M4 lead of the Trace autopilot, chat BUILD 1c: close steps 1 and 2 of Wave 0, then the migrations M4-a to M4-c, the rest of Wave 0 and the day-one checks. The branch `m4/integration` is checked out in the existing worktree `.claude/worktrees/distracted-haibt-b3af67`; enter it with EnterWorktree and its path. Read `CLAUDE.md`, `docs/progress/HANDOFF-M4.md` in full, `docs/AUTOPILOT.md` on `trace/main`, `specs/m4-capture-integrity.md` (revision 5), and under `docs/progress/m4-prep/`: `preflight.md`, `spec-vs-code.md` (section 5 is new), `ownership.md`, `rechecks.md`, `bridge.md` 11a. The rulings there win over the spec text they name. Verify the repo state (git log, CI of pull request 23), tell the supervisor in one line that you lead ("Trace supervisor 2: M3b to closed beta", `local_6dcf62fe-36fd-41e3-a528-74ecba47b571`), then do "Next steps" in order. The rules and resources of the section "Practical" hold: tests first, one code writer (you), up to three reviewers, scratch server `m3b_api`, the full-verify slot from the supervisor. Report when notice v3 is confirmed, when Wave 0 is closed, and at once when you are blocked.
