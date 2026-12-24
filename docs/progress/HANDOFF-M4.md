# HANDOFF M4, BUILD 1b (2026-12-24)

**State:** BUILD 1b leads and is the only writer. The bridge is **built and reviewed**: three first reviews, one fix round, a confirming look on `8ffb3f58..c735ab29` with SPEC, SECURITY and DATABASE PASS. Open for M5's merge: Linux CI on that commit, `rls` and `e2e-local` read. The supervisor gives M5 its GO.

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

## Next steps, in order (supervisor, 2026-12-24)
1. Done: the last Low of the confirming look (`11ce1112`), B-14 (`bcb3de3d`), the answers of the supervisor in the spec (revision 5). What the reviews left for later stands with its owner in `bridge.md` 11a.
2. Contracts and small modules (P1, P2 of `preflight.md`), then notice v3 (P3) with a review **before** anything hashes its text. Claude grades written answers, people listen to and grade spoken ones; `STORAGE_PLACE_LINE` is null until DC-M8-3 has measured the place.
3. Engine 2 moved, outputs recorded before the move; `m4-v1` (P8).
4. **Waits for the final M3b commit, which the supervisor names:** merge it (list at the end of `m4-bridge-review.md` in the shared notes; add the two `rls-min-count` up), do the last section of `rechecks.md` again, then pgTAP red and M4-a to M4-c, one after the other. `integrity_cards_guard` from `20261224100000`.
5. Full serial `pnpm verify` when the supervisor gives the slot. The script test "stop and fail also end a client that stays half open" failed once under load: if it is red again, look for the cause; it is not a known failure.
6. Day-one checks 1 to 3, ADR-036 and 037, P9 to P15; a second writer for P12 and P15 only after a word of the supervisor. Three reviews, fixes, CI.
7. The page of DC-M4-2 also serves the founder's two checks (DC-M4-4 and 6; the steps for them are drafted in the shared notes, `m4-founder-checks-draft.md`): tell the supervisor when it is built.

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
Written when BUILD 1b hands over.
