# M2 summary: scheduling and invites

Completed at the M2 CLOSE (2026-12-22; close record in §10, which wins over older status lines). Drafted 2026-12-05 at the end of M2 BUILD 4 from `m2/integration` @ `ee5a362` (a read-only agent's evidence map, to be checked and updated by the lead). The REVIEW session reads it; the lead completes it at CLOSE. Sections follow `docs/AUTOPILOT.md` §2 CLOSE (built, deferred and why, Deferred gates table, autopilot decisions, how to demo), in the house format of `docs/milestones/M1-summary.md`. Evidence rule: every claim cites a path, a commit SHA or a CI run id. **Nothing was run while writing this draft.** Test files were checked to exist; test names were not executed. Where this draft says "in verify", the status is checked by the lead at the BUILD 4 gate. All data is synthetic.

## 0. Gaps the lead must look at first

| # | Item | Finding |
| --- | --- | --- |
| G1 | AT-M2-01 (exit gate, 2,000 invites in under 10 minutes) | **Closed (BUILD 4): local and Linux CI runs green.** The spec and harness now exist: `e2e/tests/m2-bulk-2000.spec.ts` (writes `m2-at01.json`), `e2e/support/m2-bulk.ts`, `scripts/e2e-local.mjs --test-scheduled` (fails the run without a finished `m2-at01.json`; `BULK_MEASUREMENT`), CI job `e2e-m2-bulk` (`.github/workflows/ci.yml`, dispatch only). Merged in `e1c7087` (`m2/b4-harness-fix-1`, L1-L11). Numbers: run 3 (2026-12-08, local, Windows, on `m2/b4-merge` `e1c7087`, `e2e/test-results/m2-at01.json`): elapsed_ms 442294 (limit 600000), 2000 invitations, 2000 delivered, 0 lost, finished true, 7 cron ticks all ok, claims 500 x 4, 5.23 msg/s, 49 retries, reclaim 0 (structural), duplicates 0, unmatched 0, still_queued 0, db clock offset 20 ms. Final run 4 (2026-12-09, Windows, idle machine, `69edceb`): 2,000 of 2,000 delivered, 0 lost, elapsed 418,671 ms, 6 ticks all ok, claims 500 x 4, 5.58 msg/s, 38 retries, reclaim 0, duplicates 0, unmatched 0, still queued 0, about 6,038 Queue operations (3.02 per message), db clock offset 1 ms, finished true (e2e-local OK in 492 s); an earlier attempt on the same jobs code while agents ran tests delivered only 1,690 by 722,817 ms (2.55 msg/s, finished false), so local timing needs an idle machine. CI run 48360182918 job `e2e-m2-bulk` on `69edceb` (Linux, the reference): 2,000 of 2,000 delivered, elapsed 377,419 ms, 6 ticks all ok, 6.3 msg/s, 36 retries, reclaim 0, duplicates 0, unmatched 0, still queued 0, about 6,036 Queue operations (3.02 per message), finished true. Local miniflare does not enforce `max_concurrency` (DB-H-3), so Linux CI is the reference. |
| G2 | DC-M2-3 (cron plus Queue throughput for 2,000 messages) | **Closed (BUILD 4) locally and on Linux CI; staging half waits for OPEN-8a.** Recorded in spec §8 (`specs/m2-scheduling-invites.md`, "Result DC-M2-3"): same run 3 as G1; Queue operations about 6,049 (3.02 per message, a lower bound; spec estimate 2,000 x 3); run 2 at batch 10 delivered 1,998 of 2,000 at 2.57 msg/s (L11 raised the batch to 50). Final run 4 (Windows, `69edceb`): 418,671 ms, 2,000 delivered, 5.58 msg/s; Linux CI run 48360182918: 377,419 ms, 2,000 delivered, 6.3 msg/s. Staging half waits for OPEN-8a. |
| G3 | AT-M2-28 E2E half (D1 and M1 specs green in the same e2e run) | **Closed (BUILD 4).** Local `e2e-local` run on `1ace22e` (without `--test-scheduled`): PASS, 30 passed, 1 skipped (smoke), 162 s (lead's record, BUILD 4; the log is not in the repo). Re-run on `69edceb` (2026-12-09): PASS, 30 passed, 2 skipped (smoke; the AT-M2-01 bulk spec, which runs only with `--test-scheduled`, L5), 200 s; Linux CI run 48360182918 job `e2e-local` passed. The pgTAP half is covered by the unchanged `rls_d1_*` and `rls_m1_*` files plus the named list. |
| G4 | Recruiter paging UI for results and the review queue (R5-61, B5 scope; build-notes 2026-11-28 owed item 2; L10) | **Closed (BUILD 4), checked in the repo.** `apps/recruiter/src/review/ResultsPage.tsx` now follows the cursor (grep finds `cursor` there and in `ReviewQueuePage.tsx`), and `apps/recruiter/src/review/ResultsPaging.test.tsx` exists. Commits `2bc6d7b` (feat: page the results list and review queue), then fixes `bedee38` (b5p-1), `4e37e88` (b5p-2), `3880f8c` (b5p-3), `08288a1` (b5p-4); merged by `fa78ab2` (`m2/b5-paging-fix-1`, which contains `m2/b5-paging`). The api side stays covered by AT-M2-29. The cursor bug of build-notes 2026-12-09 (microsecond truncation) also breaks "Next page" for more than 100 invites from one ingest; fix on `m2/b4-cursor-fix` `d363941` plus fix round `582cef8`, reviewed (see §6). I did not run the paging tests. |
| G5 | W2M-2 (build-notes 2026-11-28 owed item 1) | **Closed (BUILD 4); the confirming re-review PASS is the lead's report, not a file in the repo (lead to verify).** `m2/w2m2-drift` `616dcc0` (drift test) and `m2/w2m2-fix-1` `21efee0` merged in `ca1a164`. The header of `supabase/tests/rls_m2_api_statements.test.sql` now names the drift tests `services/api/src/modules/candidate/sql-drift.test.ts`, `scripts/test/api-sql-drift.test.mjs` and the snapshot `sql-statements.snapshot.json` (all three exist), and mentions the `resolve` and `markExpired` cases (W2M-2, W2D-5). Remaining Nit and owed pgTAP cases: build-notes 2026-12-09. |
| G6 | Drive-candidate UI E2E (L9) | **No local seam, so none exists.** Candidate schedule, manage and reschedule helpers are added, but no M2 E2E exercises them: the invite link is stored as a token hash only, and the load-sim adapter drops mail. The candidate screens are covered by unit tests only (`apps/candidate/src/schedule/schedule.test.tsx`, `apps/candidate/src/reschedule/reschedule.test.tsx`). See §5 gate 9. |
| G7 | No `docs/reviews/M2.md` and no per-stream review files | Stream reviews (spec, security, database; Opus) are recorded only as build-notes rows 2026-10-31 to 2026-11-28. **Resolved:** `docs/reviews/M2.md` (REVIEW 2026-12-09/10, FIX addendum 2026-12-10). Review verdicts quoted here are the build-notes wording, not a file the REVIEW can open. |
| G8 | `docs/progress/HANDOFF.md` is stale for M2 | **Closed per the lead:** the handoff now lives on `m1/integration` (the SessionStart hook reads the newest `*/integration` branch). The copy on this branch is not authoritative; lead to verify its content. |
| G9 | Full serial verify and CI on the BUILD 4 tip | **Closed (BUILD 4):** full serial `pnpm verify` on `b6766ea` (2026-12-09, Windows, idle): typecheck 54 s; tests 7,806 in 15 packages (169 s); lint with gitleaks OK; scripts 2,952 passed, 2 skipped (155 s); `test:rls` OK (64 files, catalog 153, rls 4544; 135 s); build, check-bundle-size, check-headers, check-no-demo-outbox, scan-dist OK. CI run 48367693434 on `b6766ea` green (static, rls, security, migrations, e2e-local); run 48360182918 on `69edceb` green except security (new GHSA-3924-r96c-gp9w, dated ignore `e0b0722`), with `e2e-m2-bulk` (AT-M2-01 on Linux) passing. CI run 47406895934 on `fa78ab2` green (static, rls, security, migrations); dispatch 48066261783 on `1ace22e`: e2e-local, rls, migrations pass, security failed on GHSA-w3gc-668g-rf8f (fixed by the dated ignore `2c8bb94`). Draft-time status: Last recorded CI: run 47397804638 on `0a2f055` failed `security` and `static`; fixes `a1b960f`, `30ed5d6`, `b57672b` (build-notes 2026-12-05) are newer than that run. Status of the later run is checked by the lead. The rls floor after Wave 2 is 4517 (`e139b64`). |
| G10 | Provisional migration timestamps (R5-3) | The four M2 migrations are provisional until the D1 CLOSE, the M1 CLOSE and the merge of `main` into `m2/integration`; they are then re-timestamped and the replaced guards re-derived. No `staging-applied-*` tag for M2. **Resolved at CLOSE (R6-12):** no rename and no re-derivation were needed. |
| G11 | Open questions not decided (build-notes 2026-11-28 item 4) | Two product questions are open (see §5 gate 10). Safe defaults are built. Not rules 1-9. |

## 1. Header

| Field | Value |
| --- | --- |
| Milestone branch | `m2/integration` @ `ee5a362` at this draft (cut from `m1/integration` @ `7c33f48`, 2026-10-27, spec R5-1; 162 commits after `trace/m1/integration`) |
| Spec | `specs/m2-scheduling-invites.md` revision 5, binding rows R5-1 ... R6-12 (approved by autopilot reviewers 2026-10-27; last line of §14) |
| Dates | SPEC refresh 2026-10-27; Wave 0a 2026-10-27; Wave 0b 2026-10-30 and 2026-10-31; Wave 1 2026-10-31; Wave 2 2026-11-28; BUILD 4 2026-12-05 |
| Pull request | TraceHiring/TraceHiring#16 (`m2/integration` to `main`, CI only, never merged before CLOSE; build-notes 2026-10-27 item 1) |
| Review | `docs/reviews/M2.md`: **PASS WITH CONDITIONS** (2026-12-10; 0 Critical, 0 High), all nine Mediums fixed and re-reviewed in M2 FIX. Stream reviews are in build-notes rows (G7) |
| CI evidence | PR #16 run 41159721836 on `e9df567` (failed `security`, fixed 2026-10-31); run 47397804638 on `0a2f055` (failed `security` and `static`, fixed 2026-12-05); run 47406895934 on `fa78ab2` green (static, rls, security, migrations); dispatch 48066261783 on `1ace22e`: e2e-local, rls, migrations pass, security failed on GHSA-w3gc-668g-rf8f (fixed by the dated ignore `2c8bb94`). Final tip: full serial `pnpm verify` on `b6766ea` (2026-12-09, Windows, idle): typecheck 54 s; tests 7,806 in 15 packages (169 s); lint with gitleaks OK; scripts 2,952 passed, 2 skipped (155 s); `test:rls` OK (64 files, catalog 153, rls 4544; 135 s); build, check-bundle-size, check-headers, check-no-demo-outbox, scan-dist OK. CI run 48367693434 on `b6766ea` green (static, rls, security, migrations, e2e-local); run 48360182918 on `69edceb` green except security (new GHSA-3924-r96c-gp9w, dated ignore `e0b0722`), with `e2e-m2-bulk` (AT-M2-01 on Linux) passing |
| Migrations | 4 files: `supabase/migrations/20261027040000_m2_contacts.sql` (M2-a), `20261027050000_m2_drives.sql` (M2-b), `20261027060000_m2_messaging.sql` (M2-c), `20261027070000_m2_wave2_reads.sql` (Wave 2 lead part). Provisional timestamps (G10) |
| pgTAP | 12 files `supabase/tests/rls_m2_*.test.sql`: `api_statements`, `candidate_denied`, `candidates`, `contacts`, `drives`, `invitations`, `keys`, `messages`, `reschedule`, `results`, `slots`, `uploads`. rls floor 4517 (`e139b64`) |
| Full verify | `pnpm verify` is the gate; status checked by the lead at the BUILD 4 gate (G9) |

## 2. What was built

Streams per `specs/m2-scheduling-invites.md` §11.3. Each stream was reviewed by spec and security reviewers (database too where the stream touched SQL), fixed test first, and merged with `git merge --no-ff`.

| Area | What exists | Main spec rows | Commits and evidence |
| --- | --- | --- | --- |
| Wave 0a, lead: contacts, drives, slots, invitations | M2-a: messaging worker role, org keys, candidates with encrypted contacts and blind indexes. M2-b: drives, slots, invite uploads, invitations v2, MT-15, raised floors | M2-3, M2-5, M2-8, M2-17, M2-18, R5-3, R5-8 | `981ae4f` (red pgTAP), `f938032` (M2-a), `2bbcb67` (M2-b), `4979752`, `2d5d98a` (ADR-034, ADR-030 amendment 1); `rls_m2_contacts`, `_candidates`, `_keys`, `_drives`, `_slots`, `_invitations`, `_uploads` |
| Wave 0b, lead: messaging, contracts, wiring | M2-c: `outbound_messages`, `message_events`, claim with `FOR UPDATE SKIP LOCKED`, `message_send_context`, `record_send_failure`, `rotate_link_for_send`; contracts `./contracts/m2`; candidate contract changes; jobs login, queue and cron wiring; CI job `e2e-m2-bulk`; `e2e-local.mjs --test-scheduled`; DC-M2-4 live scenario | M2-14, M2-20, R5-9, R5-23, R5-27, R5-28, R5-36, R5-37 | `0387440`, `83185ff` (M2-c), `c3c00e2`, `937da1b`, `498e35d`, `69b58fb`, `9b1ae14`, `ddfa1d8`, `ae94348`, `ac1ebec`, `fa0e7cf`, `494ab5a` (last-seat race, AT-M2-08); `rls_m2_messages`; `scripts/test-concurrency-local.mjs` |
| B1 crypto and vendors | `packages/pii-crypto` (normalise, AES-GCM field encryption, per-org blind indexes, hints); `KeyManager` with dev and KMS adapters, cache, factory; `Messaging` v2 with SES (SigV4 through `aws4fetch`), load-sim, outbox and phone mocks, factory with production refusals | M2-3, M2-4, M2-16, R5-22, R5-36 | `8195741` (red), `54dac33`, `7dd9e4b`, `970436c`, merge `19f930a` (fix round `m2/b1-fix-1`: `984421d`, `f65b5ac`, `632f99d`, `b4ac50e`, `64f2b4c`, `55b8b21`, `2207566`); `packages/pii-crypto/src/*.test.ts`, `packages/vendors/src/messaging-*.test.ts`, `key-manager-factory.test.ts`; DC-M2-5 `5a023c7` |
| B4 edge | OTP purpose (`lobby`, `manage`), portal routes, token caps, start-window checks in the Durable Object and at lobby, route inventory, log hygiene | M2-9, M2-10, M2-11, R5-19, R5-24, R5-63, R5-66 | `4610f87` (red), `c378cef`, `1d58963`, `b32bb69`, `bb155fd`, merge `a708f07` (fix round: `dceedd0`, `9cd9dce`, `06c1990`, `e3e45ef`, `b4fb901`); `workers/edge/src/{otp-purpose,portal,lobby-window,start-path,route-inventory}.test.ts` |
| B5 recruiter drives | Drive list, new drive, drive page with slots and per-slot reminder plan, CSV upload with browser parsing, plain-word row errors, held-row confirmation, invitation list with pages | M2-6, M2-7, M2-13, R5-20, R5-59, R5-61 (partly, G4) | `1196bcd` (red), `7553f8f`, `01f74de`, merge `5977902` (fix round: `a59a89e`, `6a48494`, `e1cdb5f`, `82edbb0`, `fac092a`); `apps/recruiter/src/drives/**` |
| B3 jobs messaging | Messaging claim stage on the every-minute cron, consumer, renderer (IST times), link-token rotation, per-org send rate limit, failure rules (8 attempts), event ordering and lease | M2-12, M2-13, M2-14, M2-20, R3-5, R3-6, R4-7 | `1b34587` (tests), `1f58827`, `4723dad`, `1f92383`, `8a443fb`, merge `8f38ee5` and `ed653f2` (fix rounds: `4b26691`, `5c6180d`, `a351d46`, `a3b740b`, `d4f4050`); `workers/jobs/src/{messaging,scheduler}/**` |
| B6 candidate app | Schedule phases after `state`, slot pick, `outside_start_window` and `lobby_closed` copy, portal self-reschedule screens | M2-9, M2-10, M2-11, R5-23, R5-63, R5-64 b | `2b28d49`, merge `557a5f4` (fix round: `3935c16`, `c02a6e8`, `7ec281c`, `089be16`, `e665cdf`); `apps/candidate/src/{schedule,reschedule}/**` |
| Wave 2 lead part | `invitation_window` widened, `results_page` (score-first, millisecond order), page contracts, outbox kinds, jobs `CANDIDATE_APP_ORIGIN` | R5-31, R5-44, R5-56, R5-65 b | `9f0ed3e` (M2 wave 2 reads), `4441d1e`, `3795b92`, `1d49a1e`, `b9616ac`; `rls_m2_results`; database first review BLOCK, all findings closed |
| B2 api | Drive, slot, upload and drive-invitation routes; SES webhook with SNS signature check; candidate and portal methods for drive rows; paged results and reviewer queue; outbox with four purposes; resend invite; key manager once per isolate | M2-5, M2-15, M2-16, R5-5, R5-18, R5-31, R5-37 | `6ccd1b8`, `82535ce`, `13f0a9b`, `f2bbc18`, `eccf96f`, merge `874c7cf` (fix round: `5fdf5c2`, `4a650ac`, `1fba46e`, `fdfe6bc`, `fdc5681`); `services/api/src/modules/{drives,slots,uploads,candidates,messages,webhooks}/**` |
| Wave 2 merge and BUILD 4 so far | B2 routes mounted (74 org routes), route inventory, `rls_m2_api_statements`, db-types for `results_page`, floor 4517; CI fixes; BUILD 4 decisions L1-L10 | R5-37 | `b7838fb`, `7b67453`, `ab8f50e`, `6231ccc`, `e139b64`, `a1b960f`, `30ed5d6`, `b57672b`, `ee5a362` |

## 3. Exit gate and plan "Done when" lines

| Line | Evidence | Status |
| --- | --- | --- |
| Exit: 2,000 invites queued and delivered (sandbox) in under 10 min with per-candidate status | AT-M2-01 (load-sim, MEASURE) and AT-M2-02 | **PASS: Linux CI run 48360182918, 2,000 delivered in 377 s; local run 4, 419 s (G1).** AT-M2-02 in verify |
| Exit: duplicate rows rejected with reasons | AT-M2-03, AT-M2-04 | In verify (status checked by the lead at the BUILD 4 gate) |
| Exit: reminders fire at the right times in a time-travel test | AT-M2-05 (`workers/jobs/src/scheduler/time-travel.test.ts`, `rls_m2_messages`) | In verify |
| ABH-13: 2,000 in under 10 min, status per candidate, duplicates removed | AT-M2-01, 02, 03, 04 | AT-M2-01 PASS locally and on Linux CI (G1); staging half and real SES deferred (§5) |
| ABH-14: 20k start within 60 s, no OTP load in the start minute | Mechanism at small scale: AT-M2-09, AT-M2-10, AT-M2-36 | Mechanism in verify; 20k measurement deferred to M8 (§5 gate 1) |
| ABH-15: configurable per drive | AT-M2-05, 06, 07 | In verify |
| Messaging: email via SES first; SMS and WhatsApp behind flags | AT-M2-11, 13, 23 (local); AT-M2-12 (STAGING) | Local in verify; staging deferred |
| ABH-10 with M1: pool at least 10x at scheduling | AT-M2-14 (`rls_m2_drives`) | In verify |
| D1 lists past 500 rows | AT-M2-29 (api and database) | API in verify; recruiter paging UI built and merged (G4, `fa78ab2`) |

## 4. AT evidence (spec §12)

Kinds: **verify** = runs in `pnpm verify` (unit, `pnpm test:rls` or build). **E2E** = Playwright on the local stack. **MEASURE** = number recorded. **STAGING** = needs staging. "In verify" means the file exists and the status is checked by the lead at the BUILD 4 gate. Paths are repo-relative. pgTAP files are in `supabase/tests/`.

| AT | Evidence (file) | Kind | Status |
| --- | --- | --- | --- |
| 01 | `e2e/tests/m2-bulk-2000.spec.ts`; `e2e/support/m2-bulk.ts`; job `e2e-m2-bulk` in `.github/workflows/ci.yml`; `scripts/e2e-local.mjs --test-scheduled`; times to `e2e/test-results/m2-at01.json`. Local run 3 (2026-12-08, `e1c7087`): `elapsed_ms` 442294 of 600000; reclaim count 0 (structural); duplicate-send count 0; 2000 delivered, 0 lost; final run 4 (Windows, `69edceb`): 418,671 ms, 2,000 delivered, 5.58 msg/s; Linux CI run 48360182918: 377,419 ms, 2,000 delivered, 6.3 msg/s | MEASURE + E2E | **PASS (G1): local and Linux CI** |
| 02 | `services/api/src/modules/messages/status.test.ts`; `rls_m2_messages` | verify | In verify |
| 03 | `services/api/src/modules/uploads/rows.test.ts`; `rls_m2_invitations`; `rls_m2_uploads` | verify | In verify |
| 04 | `rls_m2_invitations`; `rls_m2_uploads`; `services/api/src/modules/uploads/confirm.test.ts` | verify | In verify |
| 05 | `workers/jobs/src/scheduler/time-travel.test.ts`; `rls_m2_messages` | verify | In verify |
| 06 | `rls_m2_drives`; `rls_m2_messages`; `services/api/src/modules/drives/create.test.ts` | verify | In verify |
| 07 | `rls_m2_reschedule`; `services/api/src/modules/candidate/portal.test.ts` | verify | In verify |
| 08 | `rls_m2_slots`; `scripts/test-concurrency-local.mjs` (last-seat race, `494ab5a`) | verify | In verify |
| 09 | `workers/edge/src/lobby-window.test.ts`; `services/api/src/modules/candidate/schedule.test.ts` | verify | In verify |
| 10 | `workers/edge/src/start-path.test.ts` | verify | In verify (Postgres calls at the start and the 20k run go to M8) |
| 11 | `packages/vendors/src/messaging-ses.test.ts`; `messaging-factory.test.ts` | verify | In verify |
| 12 | Staging smoke route in `workers/jobs` and a `workflow_dispatch` input: not built (needs F-2 to F-4) | STAGING | **Deferred** (§5 gate 4) |
| 13 | `services/api/src/modules/webhooks/ses.test.ts` | verify | In verify |
| 14 | `rls_m2_drives` | verify | In verify |
| 15 | `packages/pii-crypto/src/{cipher,blind-index,contact,normalise,index}.test.ts`; `rls_m2_candidates`; `rls_m2_contacts`; MT-15 | verify | In verify |
| 16 | `services/api/src/modules/uploads/rows.test.ts`; `rls_m2_uploads`; browser refusal `apps/recruiter/src/drives/csv.test.ts` | verify | In verify |
| 17 | `rls_m2_drives`; `rls_m2_invitations` | verify | In verify |
| 18 | All 12 `rls_m2_*` files; floors rls 4517, catalog per `scripts/gen-catalog-tests.mjs --check` | verify | In verify |
| 19 | `services/api/src/log-hygiene.test.ts`; `workers/edge/src/log-hygiene.test.ts`; `workers/jobs/src/messaging/log-hygiene.test.ts`; `rls_m2_messages` column scan | verify | In verify |
| 20 | `workers/jobs/src/messaging/link-token.test.ts`; `rls_m2_invitations`; `workers/edge/src/otp-purpose.test.ts` (old link is `invalid_link` 404, decision d) | verify | In verify |
| 21 | `services/api/src/modules/candidate/portal.test.ts`; `rls_m2_candidate_denied`; `rls_m2_reschedule` | verify | In verify |
| 22 | `services/api/src/route-inventory.test.ts`; `workers/edge/src/route-inventory.test.ts`; `apps/recruiter/src/drives/m2-guards.test.tsx` | verify | In verify |
| 23 | `packages/vendors/src/messaging-factory.test.ts`; `messaging-ses.test.ts` | verify | In verify |
| 24 | `workers/jobs/src/messaging/failures.test.ts`; `rls_m2_messages` | verify | In verify |
| 25 | `services/api/src/modules/candidate/token.test.ts`; `workers/edge/src/lobby-window.test.ts` | verify | In verify |
| 26 | `workers/jobs/src/messaging/event-order.test.ts`; `rls_m2_messages` | verify | In verify |
| 27 | `rls_m2_invitations` (revoke and expire guard, grant expiry backfill, CHECK) | verify | In verify |
| 28 | pgTAP half: unchanged `rls_d1_*` and `rls_m1_*` plus the named list (`rls_m2_invitations` has AT-M2-28 cases); `apps/candidate/src/session-resume.test.tsx`; E2E half: `e2e/tests/d1-slice.spec.ts` and `e2e/tests/m1-*.spec.ts` in one `e2e-local` run on the BUILD 4 tip | verify + E2E | pgTAP in verify; **E2E run not recorded (G3)** |
| 29 | `services/api/src/modules/reports/results-paging.test.ts`; `services/api/src/modules/drives/invitations-paging.test.ts`; `services/api/src/modules/invitations/invitation.test.ts`; `rls_m2_results`; `rls_m2_messages` (cursor) | verify | In verify; UI half not built (G4) |
| 30 | `workers/jobs/src/messaging/rate-limit.test.ts`; `rls_m2_messages` | verify | In verify |
| 31 | `workers/jobs/src/messaging/render.test.ts` | verify | In verify |
| 32 | `apps/recruiter/src/drives/upload/errors.test.tsx` | verify | In verify |
| 33 | `services/api/src/modules/uploads/crypto-unavailable.test.ts`; `packages/vendors/src/key-manager-factory.test.ts` | verify | In verify |
| 34 | `workers/edge/src/otp-purpose.test.ts`; `workers/edge/src/portal.test.ts` | verify | In verify |
| 35 | `rls_m2_drives` (`close_due_drives`); `workers/jobs/src/scheduler/claim-stage.test.ts` | verify | In verify |
| 36 | `workers/edge/src/start-path.test.ts` | verify | In verify |

Day-one checks (spec §8):

| Check | Result | Status |
| --- | --- | --- |
| DC-M2-1 SigV4 to SES and KMS from a Worker | Local half: AT-M2-11 | STAGING half deferred |
| DC-M2-2 SNS subscription and event round trip | Local half: AT-M2-13 | STAGING half deferred |
| DC-M2-3 cron plus Queue throughput for 2,000 messages | Run 3 (2026-12-08): 442,294 ms; about 6,049 Queue operations (3.02 per message, lower bound); reclaim 0; 5.23 msg/s (spec §8). Final run 4 (Windows, `69edceb`): 418,671 ms, 2,000 delivered, 5.58 msg/s; Linux CI run 48360182918: 377,419 ms, 2,000 delivered, 6.3 msg/s | **Local recorded (G2); staging half deferred** |
| DC-M2-4 claim race (`SKIP LOCKED`) | Passing scenario recorded 2026-10-31 (spec §8); `scripts/test-concurrency-local.mjs` "two messaging claims at once" | Recorded |
| DC-M2-5 crypto cost for a 200-row batch | 2026-11-27: protect 21.7-22.3 ms wall, 33.5-42.3 ms process CPU; reveal 13.7-14.6 ms wall (spec §8; `packages/pii-crypto/src/dc-m2-5.measure.test.ts`) | Recorded; staging half deferred |
| DC-M2-6 scheduled route reaches jobs in the multi-config session | 2026-10-31, wrangler 4.149.0: `POST /cdn-cgi/local/explorer/api/local/scheduled?worker=trace-jobs-dev`; Linux CI confirmation comes with AT-M2-01 | Recorded; CI half open (G1) |

## 5. Deferred and why; Deferred gates table

M2 stays inside the build-order exit gate; G1 to G3 are closed in BUILD 4. Nothing deferred touches rules 1-9. Rows 1-6 are spec §13, copied; rows 7-12 are added.

| # | Gate | Proxy that closes M2 | Why deferred | Owner |
| --- | --- | --- | --- | --- |
| 1 | ABH-14: 20k candidates start within 60 s | AT-M2-09, AT-M2-10, AT-M2-36 | Needs a load test. About 2 x 20k Postgres writes in the start minute (`sessionGrant`, `sessionStarted`) plus ADR-032's 300 per 10 s per location on the link routes during the lobby burst | M8 load test (Q21); link-route limit owner M3a (R5-35) |
| 2 | ABH-13 on real SES (production access, real send rate) | AT-M2-01 (load-sim) and AT-M2-12 (simulator, STAGING) | SES sandbox sends about 1 message per second to verified addresses only | M8 (SES production access, F-5, founder requests it) |
| 3 | 2,000 invites in 10 min on the staging plan (Workers Free CPU, Queue operations) | AT-M2-01 on the local stack; DC-M2-3 and DC-M2-5 measured locally (R5-29) | Needs OPEN-8a (Workers Paid "not yet"). A 200-row ingest call exceeds the Free 10 ms CPU limit (DC-M2-5) | M8 (Q21) |
| 4 | AT-M2-12, DC-M2-1, DC-M2-2 staging halves | AT-M2-11, AT-M2-13 | Need F-2 to F-4, the `jobs_messaging_login` Hyperdrive config and a staging go-ahead after the M1 CLOSE | M2 staging dispatch; at the latest M8 |
| 5 | SMS (DLT) and WhatsApp real adapters | Mocks behind flags (AT-M2-11) | Needs ABH-83 and a provider ADR | M8 by default (Q-M2-3) |
| 6 | XLSX invite files | CSV only (R5-20, AT-M2-32) | Founder Q-M2-4; the M1 zip-reader residual risk was accepted only for bank files | Founder; else M8 with the zip-reader hardening |
| 7 | AT-M2-01 numbers and DC-M2-3 | The BUILD 4 local run | Done: run 4 (Windows, `69edceb`): 418,671 ms, 2,000 delivered, 5.58 msg/s; Linux CI run 48360182918: 377,419 ms, 2,000 delivered, 6.3 msg/s | Lead, BUILD 4 |
| 8 | AT-M2-28 E2E half | One `e2e-local` run on the tip | Done: local PASS on `69edceb` (30 passed, 2 skipped, 200 s) and CI `e2e-local` green (G3) | Lead, BUILD 4 |
| 9 | **Drive-candidate UI E2E** (schedule, manage and reschedule screens through a real browser) | Unit tests of the screens plus AT-M2-09, 10, 20, 34, 36 | No local link seam. The invite link is stored as a token hash only and the load-sim adapter drops mail, so a test cannot learn the link. Adding a seam would add an api write or read surface for a test | **M3a (candidate runtime) or a REVIEW decision** |
| 10 | Two open product questions (build-notes 2026-11-28 item 4): (a) hide the manage entry while the lobby is open, because the self-reschedule can never succeed there (SEC-B6-1); (b) show no reschedule offer while a session grant is live (DB-B2-3 user experience) | Server refuses both cases already (409 `too_late_to_reschedule`, grant guard) | Copy and flow decision, not a rule 1-9 matter | Founder or REVIEW decision; else M3b (status page) |
| 11 | DB-B2-6: the reviewer queue fails closed after about 5,050 hidden sessions per chunk (`QUEUE_ROUNDS` = 50) | AT-M2-29 reviewer-queue paging on 2,001 rows | Accepted for M2; revisit with a SECURITY INVOKER queue function if seen | M6 (review queue) or when seen |
| 12 | W2M-2 drift check and recruiter results paging UI (G4, G5) | AT-M2-29 api half | Closed in BUILD 4 (G4, G5); Nit and owed pgTAP cases in build-notes 2026-12-09 | Lead in BUILD 4, or REVIEW decision |
| 13 | M2 CLOSE order (R5-1, R5-3, R5-30) | D1 CLOSE, M1 CLOSE, `main` merged into `m2/integration`, re-timestamp and re-derive, full verify, REVIEW with explicit BASE, FIX, CLOSE PR | M2 merges only after D1 and M1 | Founder and lead |
| 14 | Founder-default questions Q-M2-1 to Q-M2-4 | Safe defaults built: refuse a DOB column, reminders carry no link, SMS and WhatsApp owner M8, CSV only | Answers pending; a different answer is a FIX item | Founder, before M2 CLOSE |
| 15 | Staging prerequisites F-2 to F-5 and the staging Hyperdrive config | Not needed for BUILD or CLOSE | Founder actions; F-5 (SES production access) can be requested any time | Founder |

## 6. Autopilot decisions

Grouped. Dates are `docs/build-notes.md` "Autopilot changes" rows unless marked. None touches rules 1-9.

**ADRs**
- ADR-034 `aws4fetch` for SigV4 to SES and KMS (`docs/adr/ADR-034-aws4fetch-sigv4.md`, 2026-10-27).
- ADR-030 amendment 1: lobby verifier cap 5,460 s with a mint-side drive-row limit, portal 1,800 s, no `sw` claim (`docs/adr/ADR-030-candidate-token.md`, 2026-10-27; spec R5-21 as narrowed by R5-63).
- ADRs 016, 017, 023, 025, 027, 029, 031 (amendment 1), 032 and 033 are used as written; `docs/adr/README.md` row for ADR-034 added in `2d5d98a`.

**Spec and Wave 0 (2026-10-27, 2026-10-30, 2026-10-31)**
- R5-1: branch `m2/integration`; draft PR #16. R5-20: invite files are CSV only. Wave 0 split into 0a and 0b. Naming in M2-b: `rows_refused` (not `rows_rejected`), `upload_row_no`, `private.portal_slots`.
- M2-c decisions (2026-10-30): the messaging worker touches only its org keys plus two functions; `rotate_link_for_send` and `record_send` take the claim id; `claim_due_messages` returns `reclaimed`; the planner fires on `invite_resend_no`; a cancelled drive cancels planned messages.
- Wave 0b wiring (2026-10-31): consumer `max_batch_size` 10 and `max_retries` 7; smoke secret `JOBS_SMOKE_TOKEN`; AWS secret names; boundaries element `pii-crypto`; route inventory guard.
- DC-M2-4 is a live scenario in every `pnpm test:rls`; DC-M2-3 and DC-M2-5 moved to the waves that build the measured code.

**Wave 1 (2026-10-31)**
- Lead part: blind-index key as a `CryptoKey`; `pii-crypto` takes keys as parameters; Messaging v2 beside D1; `email_hint` without a migration; env names and values (KMS in staging fails closed until F-2).
- B1 reviews: v2 outbox accepts all four purposes; OTP over SES carries only the org tag; KeyManager signature as built; DevKeyManager KEK secret `KEY_MANAGER_DEV_KEK`; SES message id bound 255.
- B4 reviews: a live DO session counts as started on resolve and portal; the DO window check comes before `closePhotos`; no pending-code oracle; old link after rotation is `invalid_link`.
- B5: an age column is refused like a DOB column; the browser refuses `18_or_older = no` as `minor` and never posts it; one "mark as different people" button per held row; the reminder plan is computed in the page.

**Wave 2 (2026-11-27, 2026-11-28)**
- Owed bumps and hono advisories (2026-11-27). DC-M2-5 measured (2026-11-27).
- Pre-flight decisions (a) to (i): no shared provider enum; outbox provider has no jobs store and fails closed; lead swaps the consumer stub; jobs `CANDIDATE_APP_ORIGIN`; manage entry shown for every schedule phase except `closed`.
- Decision (d) amended: loopback `http` origin accepted only when `TRACE_ENV = dev`.
- Wave 2 merge: lead part, B6, B3, B2 merged on `m2/w2-merge`; confirming review PASS WITH FINDINGS (W2M-1, -3, -4 fixed). Owed list in §0 and §5.

**BUILD 4 (2026-12-05)**
- CI fixes: react-router 8.5.2, typescript-eslint 8.73.0 with a `minimatch@^11` pin, cross-spawn advisories ignored until 2026-12-13, `ws` override 8.23.0, outbox adapter local renamed so scan-dist stays clean. The local gate must run the root `pnpm build`.
- L1: the harness generates `KEY_MANAGER_DEV_KEK` per run (never a literal). L2: the local harness runs jobs with `MESSAGING_EMAIL_PROVIDER=loadsim`; repo config keeps `outbox`. L3: `MESSAGING_LOADSIM_PROFILE=transient_only`, honoured only in `TRACE_ENV = dev`. L4: `max_concurrency: 1` on the messages consumer. L5: with `--test-scheduled` only `m2-bulk-2000.spec.ts` runs; otherwise it skips and the D1 and M1 specs run. L6: an `M2_BULK` e2e user. L7: the AT-M2-01 clock starts at the UI upload; reclaim and duplicate-send counts come from read-only DB columns. L8: DC-M2-3 is measured from the same run. L9: candidate helpers added, no M2 E2E exercises them. L10: results and review-queue pages follow `nextCursor` in server order (not yet built, G4).

**BUILD 4 parts 2-4 (2026-12-08/09, build-notes 2026-12-09)**
- L11: the messages consumer `max_batch_size` goes 10 to 50 in dev and staging (at 10, 2.57 msg/s and 2 messages lost to the lease; at 50, 5.23 msg/s); `BATCH_CONCURRENCY` stays 4; no compatibility flag; needs Workers Paid for real sends (OPEN-8a; re-review N-1, `workers/jobs/wrangler.jsonc`). L10 is built (G4).
- Cursor bug: postgres.js 3.4.9 truncates timestamptz cursors to milliseconds, so ties re-admit page 1; fix branch `m2/b4-cursor-fix` `d363941` (`$N::text::timestamptz`, guard test `services/api/src/sql-params.test.ts`). Review: Opus first reviews of `2c8bb94..d363941`: security PASS WITH FINDINGS (CF-SEC-1 Low: an offset beyond +-15:59 or year 0000 in a crafted cursor gave 500 instead of 400; CF-SEC-2, CF-SEC-3 Nits), database PASS WITH FINDINGS (CF-DB-1 Low = CF-SEC-1; CF-DB-2 Low: workers/jobs still bound bare `$n::timestamptz` and had no guard; CF-DB-3 Nit; CF-DB-4 Low, a real-database paging test, deferred: AT-M2-01 covers the round trip). Opus fix round `m2/b4-cursor-fix-1` `582cef8`, tests first (96d1519/3988216, 2fde806/e39252b, 5f60805/7499c7f, e104bf8/582cef8). Confirming Opus re-review: PASS WITH FINDINGS, all CONFIRMED; deferred Nits CF-R-1 (the guard misses a quoted schema and context-inferred types; none exist today) and CF-R-2 (`packages/shared` contracts-d1 `time()` accepts offsets Postgres rejects; producers emit Z only). Merged in `69edceb`.
- GHSA-w3gc-668g-rf8f (cross-spawn) ignored until 2026-12-13 (`2c8bb94`); from 2026-12-12 override to 7.1.1 and delete the ignores.

## 7. How to demo

Commands below are read from `package.json`, `scripts/e2e-local.mjs` and `apps/*/package.json`. Docker must be running. Windows may reserve the local stack's ports after a reboot (build-notes 2026-10-30 (g)).

1. **Full gate:** `pnpm verify` (typecheck, lint, tests, `pnpm test:rls`, root `pnpm build`).
2. **Database tests only:** `pnpm test:rls` (all `rls_m2_*` files and the DC-M2-4 claim scenario).
3. **Local end-to-end stack:** `node scripts/e2e-local.mjs` (D1 and M1 specs; AT-M2-28 E2E half). Add `--ci` for the CI manifest, `--stop` to stop Supabase at the end.
4. **The 2,000-invite run (AT-M2-01), (spec landed, G1):** `node scripts/e2e-local.mjs --test-scheduled` (CI: dispatch with `run_m2_bulk`, job `e2e-m2-bulk`). Read `e2e/test-results/m2-at01.json`. Final and Linux numbers: see G1.
5. **Recruiter drive pages:** run the stack, then open the recruiter app (Vite preview on port 5174 in the harness; `pnpm --filter @trace/recruiter dev` for a dev server). Routes (`apps/recruiter/src/routes.tsx`): `/drives`, `/drives/new`, `/drives/:driveId` (slots and reminder plan, invitation list), `/drives/:driveId/upload` (CSV upload and row errors). Sign in as a staff member.
6. **Candidate schedule and manage screens:** `pnpm --filter @trace/candidate dev` (port 5173 in the harness). No local link seam exists for drive invitations (G6, §5 gate 9), so demo these through the unit tests: `pnpm --filter @trace/candidate test` (`src/schedule/schedule.test.tsx`, `src/reschedule/reschedule.test.tsx`).
7. **Time travel for reminders:** `pnpm --filter @trace/jobs test` (check the package name in `workers/jobs/package.json`), file `src/scheduler/time-travel.test.ts`.

## 8. Open founder items

From `docs/progress/FOUNDER-QUEUE.md` (2026-10-27 rows), none blocks BUILD or CLOSE:

- **Q-M2-1** date of birth in the invite file (rule 9, Q37). Default built: refuse the column.
- **Q-M2-2** test link in reminder emails (Q32). Default built: reminders carry no link.
- **Q-M2-3** owner of real SMS (DLT) and WhatsApp. Default: M8.
- **Q-M2-4** Excel invite files. Default built: CSV only.
- **F-5** request SES production access (ap-south-1, transactional, `tracehiring.tech`); can be done now.
- **F-2, F-3, F-4** AWS keys for the Workers, IAM policy scope, SES configuration set with SNS topic; staging only, after the M1 CLOSE and a staging go-ahead. Never paste values in chat.
- **Hyperdrive config** for `jobs_messaging_login` after the M2 migrations reach staging.
- **OPEN-8a** Workers Paid ("not yet"): decides whether DC-M2-3 and DC-M2-5 can pass on staging.
- **Two product questions** from build-notes 2026-11-28 item 4 (§5 gate 10).
- **Drive-candidate UI E2E owner** (§5 gate 9): M3a or a REVIEW decision.
- **CLOSE:** founder go-ahead for the PR merge, after the D1 and M1 CLOSEs.

## 9. Linear and close record

Linear is not connected, so the changes are listed here for the lead to apply (AUTOPILOT §2 CLOSE):

- ABH-13 (bulk invite): move to "Done" only when AT-M2-01 passes; until then "In review", with the real-SES half in M8.
- ABH-14 (drives, slots, start window): mechanism done (AT-M2-09, 10, 36); 20k measurement moved to M8.
- ABH-15 (reminders, one self-reschedule): done (AT-M2-05, 06, 07), pending REVIEW.
- ABH-10 (pool ratio): enforcement at scheduling done (AT-M2-14).
- New issues to open: drive-candidate UI E2E (owner M3a); recruiter results and review-queue paging UI (G4); W2M-2 drift check (G5); DB-B2-6 queue limit (M6); XLSX invite files (Q-M2-4); SMS and WhatsApp adapters (M8, with ABH-83); staging halves of AT-M2-12, DC-M2-1, DC-M2-2.
- Close record: §10.

## 10. Close record (2026-12-22)
**Conditions of the review** (`docs/reviews/M2.md`, PASS WITH CONDITIONS):
| Condition | State |
| --- | --- |
| 1. M2-REV-1 to -9 fixed and re-reviewed | Met: M2 FIX, commits per finding in the `M2.md` addendum; confirming Opus re-reviews A PASS, B PASS WITH FINDINGS (Lows), C PASS, D PASS WITH FINDINGS (Lows) |
| 2. D1 and M1 CLOSE merged, `main` merged into `m2/integration`, migrations settled, full verify, Linux CI | Met for the merges: D1 closed (`dcf2ac6`), M1 closed (`006421f`, `m1-reviewed`), `main` merged in; migrations settled by R6-12. Verify and CI: the gates record at the end |
| 3. Founder go-ahead | Asked in chat with the PR and the commit |
| Every open Medium has an owner | M2-FIX-N2 (a deadline extension times out between 10,000 and 20,000 live invitations) and DB-H-6 (load-sim event race) → **M8** |

**Code since the FIX tip `861bbf4`:** dependency versions and D1's gitleaks test-fixture fix only (`git diff --stat 861bbf4 HEAD -- .
':(exclude)docs' ':(exclude)specs'`). No product code, migration or workflow changed, so the review still covers the tip.

**Known Highs from D1, already on `main`** (M2 neither adds nor fixes them; synthetic data only until M8): W2-17 (rule 5) → M3a;
audit A-001 (rule 6) → M4, spec row M4-32. Details: `docs/milestones/M1-summary.md` §9.

**What the merge into `main` does.** CI, then `deploy-staging` applies the four M2 migrations and stops red at "Check the Hyperdrive
bindings" (`JOBS_AUTHORING_DB`, `JOBS_ADMIN_DB`, `JOBS_MESSAGING_DB`). One run of M2's `scripts/ops/staging-worker-secrets.mjs` creates
all three configs, so the founder runs it once, after M2, not after M1. Staging refuses to wrap contact keys until F-2
(`KMS_KEY_ARN` empty), and no email leaves staging (`MESSAGING_EMAIL_PROVIDER` = `outbox`).

**Gates on the merged tip `86b01f7` (2026-12-22):** every stage of `pnpm verify` exit 0 on Windows in 427 s (typecheck and lint ran
beside `test:rls`, everything else one at a time): workspace tests 8,015 in 15 packages, scripts 2,965 passed and 2 platform skips,
`test:rls` 66 files, rls 4,837 (floor 4,837), catalog 153, db-types current, build with the bundle, header, outbox and `scan-dist`
checks. `pnpm audit --prod`: no known vulnerabilities. Linux CI by dispatch, run 51089924802: static, rls, security, migrations green.
**Upgrade rehearsal:** the 22 M1 and 4 M2 migrations applied to 12 synthetic D1 datasets (the `rls_d1_*` files committed instead of
rolled back, one throwaway database each): all applied, no candidate row lost. CLOSE PR: TraceHiring/TraceHiring#16, whose required
checks run again on the final head.
