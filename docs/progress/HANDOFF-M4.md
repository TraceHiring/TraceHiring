# HANDOFF M4, BUILD 1 → BUILD 1b (2026-12-24)

**Why it stops:** context at 80 % (rule of the brief). The bridge is **built and pushed, not reviewed**. M5 must not merge it yet.

## Where it stands
- Branch `m4/integration`, cut from the reviewed M3b commit `fba3f648`, with `m4/prep` merged. Draft pull request 23 (never merged) runs Linux CI on every push.
- Supervisor: "Trace supervisor 2: M3b to closed beta", `local_6dcf62fe-36fd-41e3-a528-74ecba47b571`. Report (a), the recheck, was sent. Reports (b) bridge and (c) Wave 0 are open.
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
Three first reviews: PASS WITH FINDINGS, no Blocking or High. All of the list "Fix before M5 merges" is fixed, one commit each, tests first; what is left and who owns it: `bridge.md` section 11a. Steps 1 to 4 below are done or in the supervisor's hands but for the full serial verify; BUILD 1b begins with that, then B-14 and Wave 0.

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

## Next steps, in order
1. Read the CI of pull request 23 on the tip. `e2e-local` must be green; if `m3b-withdrawal.spec.ts:440` runs into its limit, tell the supervisor the run and do not touch that file.
2. **Reviews of the bridge** by three fresh Opus reviewers: spec-reviewer, security-reviewer, database-reviewer, on `git diff f736c52b..HEAD`. Give them the list above. One fix round, tests first, then a confirming re-review.
3. Ask the supervisor for the verify slot; full serial `pnpm verify`.
4. Tell the supervisor the exact commit: M5 waits for it.
5. The separate commit B-14: `retry_delay: 60` for `trace-authoring` and `trace-admin` in dev and staging, with `wrangler-bindings.test.mjs`.
6. **Wave 0** in the order of `preflight.md` section 1 (P1 to P15). `integrity_cards_guard` from `20261224100000`. Notice v3: Claude grades written answers, people listen to and grade spoken ones; `STORAGE_PLACE_LINE` is null until DC-M8-3 has measured the place.
7. Day-one checks (`preflight.md` section 3), results into spec section 10.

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
> You are the M4 lead of the Trace autopilot, chat BUILD 1b: review and close the bridge, then Wave 0 and the day-one checks. Work on `m4/integration` in your own worktree. Read `CLAUDE.md`, `docs/progress/HANDOFF-M4.md` first and in full, then `docs/AUTOPILOT.md` on `trace/main`, `specs/m4-capture-integrity.md`, and under `docs/progress/m4-prep/`: `bridge.md`, `preflight.md`, `spec-vs-code.md`, `ownership.md`, `rechecks.md`, `departures.md`. The rulings there win over the spec text they name. Verify the repo state (git log, CI of pull request 23), then do "Next steps" of the handoff in order, beginning with the three reviews of the bridge. Report to "Trace supervisor 2: M3b to closed beta" (`local_6dcf62fe-36fd-41e3-a528-74ecba47b571`) when the bridge is reviewed and green on Linux, with the exact commit, because M5 waits for it; when Wave 0 is closed; and at once when you are blocked. The rules and resources of the handoff's section "Practical" hold.
