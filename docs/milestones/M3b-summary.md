# M3b summary: candidate experience (DRAFT, during BUILD 5; completed at CLOSE)

Begun 2026-12-23 by the lead of BUILD 6 on `m3b/integration`. The REVIEW session reads it; the lead completes it at CLOSE. House format of `docs/milestones/M3a-summary.md`. Every claim cites a path, a commit or a CI run; "open" means that it is not proved yet. All data is synthetic.

## 1. Header

| Field | Value |
| --- | --- |
| Milestone branch | `m3b/integration`, cut from `m3a/integration`, with `main` merged after the M3a close (`c5db9fb0`, `59d3ad47`) |
| Spec | `specs/m3b-candidate-experience.md` revision 3. The founder's answers (§1.9) and the rulings of §1.10, W1, W2 (`docs/progress/m3b-wave1-preflight.md`, `m3b-wave2-preflight.md`) and Wave 3 (`docs/progress/HANDOFF-M3B.md`) win over older text |
| Dates | SPEC 2026-12-12; BUILD Waves 0 to 3 2026-12-22 to 2026-12-23; BUILD 5 (browser tests) from 2026-12-23 |
| Pull request | TraceHiring/TraceHiring#21 (draft, CI only, never merged) |
| Reviews of the test phase | `docs/progress/m3b-build6-review-findings.md`: the product fixes and `m3b/parts` by two fresh reviewers, confirmed; the coverage list by one. All PASS, no open Blocking, High or Medium finding |
| Stream reviews | `docs/progress/m3b-wave0-review-findings.md` to `m3b-wave3-review-findings.md`. No open Blocking, High or Medium finding when Wave 3 closed (`80f5eda1`) |
| Proof when Wave 3 closed | `80f5eda1`: full serial `pnpm verify` exit 0 (15,289 unit tests, 6,389 pgTAP assertions, build; first load 113.9 of 150 kB); Linux CI 51384468364 green, `e2e-local` 43 passed, 2 skipped by design |
| **Final proof before REVIEW** | On `765288dc` (only documents changed after it): full serial `pnpm verify` exit 0, 2026-12-24 (15,731 unit tests, 2 skipped; 87 pgTAP files with 6,628 assertions; the jobs' tests on the real database; build; first load 116.8 of 150 kB). Linux CI 51433080703, all five jobs green: `e2e-local` 60 passed, 2 skipped by design (the bulk test with its own job, the browser smoke test) |
| Migrations | 9: `supabase/migrations/20261222100000` to `20261222150000`, `20261223100000` to `20261223120000` (`_m3b_*`) |
| Staging | Not deployed. Staging runs M3a (`b87dc941`). Order and cautions: section 8 |

## 2. What was built

| Area | What exists | Merge |
| --- | --- | --- |
| Wave 0: database, contracts | Voice items and attempts, accommodations, extra time with reminders, withdrawal requests, notices in English and Hindi, status reader; the grant revokes that M3a deferred; package v3 | `86f0f243`, `05da1bc4`, `a192778a` |
| D1 edge | Voice upload with bounds, retake and settle window; withdrawal by stage; scratchpad, diary, help, nudges; extra time in the clocks | `adf860f8`, `70184001` |
| D2 api | Notice per language with a server recompute, accommodations and extra-time decisions, status, voice authoring and publishing | `ae5c1309` |
| D3 jobs | Voice rows and withdrawals in the mirror, extra-time deadline and reminder, scoring stopped for withdrawn candidates | `87cf76c7` |
| D4 edge link and portal | Status and withdrawal over the same link, portal tokens, photo rule under "no camera" | `5b303fc3` |
| D5 recruiter | Extra-time requests, candidate information settings, voice questions in the bank, neutral "withdrawn" and "not scored" states | `8d97aeaa` |
| D6 lobby, help, status | Age, notice in cards, rules and accommodations, help panel, status page, withdrawal dialog | `3380f09a` |
| D7 voice, practice, device check | Recorder, sealed store, uploader, practice test, device check, test screen with scratchpad and diary | `aae516dd`, `8c572167` |
| Closed test page (M3A-REV-21) | A page closed longer than one constant (`SEEN_LIMIT_MS`, 2 minutes, founder 2026-12-24) asks for the link and a new code | W1-8, `apps/candidate/src/boot.ts` |

## 3. Exit gate and "Done when" lines

| Line | Proof (spec §14) | Status |
| --- | --- | --- |
| Voice audio uploaded within 2 minutes after submit at 512 kbit/s | AT-M3b-01 `e2e/tests/m3b-voice-gate.spec.ts`; 15, 16 | green on Linux (51524317311 on `8ccd2dab`; the final run: close record); units in verify. Numbers: section 4 |
| No camera or microphone before a consent record | AT-M3b-02 `m3b-consent-gate.spec.ts`; 03 | green on Linux (51414578513), four cases; guard in verify |
| Withdrawal only through the explicit action | AT-M3b-04 `m3b-withdrawal.spec.ts`; 05 | green on Linux (51414578513), also on hold and during an upload; units in verify |
| axe clean on every candidate screen, English and Hindi | AT-M3b-06 `m3b-axe.spec.ts` | green on Linux (51414578513): 45 states, each in English and Hindi, no finding |
| Keyboard-only run | AT-M3b-07 `m3b-keyboard.spec.ts` | green on Linux (51414578513) |
| Extra time: automatic up to +25 %, decided within 48 h above | AT-M3b-08, 09, 39 | verify |
| Practice mirrors the test, counts nothing (ABH-17) | AT-M3b-10 | green on Linux (51414578513); unit in verify |
| Device check never blocks (ABH-18) | AT-M3b-11 | verify |
| Notice per language, hash per session (ABH-19); age check (rule 9) | AT-M3b-12, 13, 38 | verify |
| A spoken answer from the microphone to the bucket and the database | first test of `m3b-voice-upload.spec.ts` | green on Linux (51414578513) |
| Retake only on a failure the server saw | AT-M3b-21, 22, 30 | green on Linux (51414578513); units in verify |
| Rule 8 allow-list of what leaves the device | AT-M3b-25 `m3b-network-allowlist.spec.ts` | green on Linux (51414578513) |
| Status page | AT-M3b-20, 37 `m3b-status.spec.ts` | green on Linux (51414578513); units in verify |
| Settle window over a reload | AT-M3b-31 | green on Linux (51414578513); unit in verify |
| Scratchpad, help, prep timer, receipt, withdrawal by stage, languages, logs | AT-M3b-24, 28, 32 to 36 | verify |
| Critical-module coverage list (M3A-REV-10, gate G12) | `docs/progress/m3b-coverage.md` (ADR-043) | Merged and reviewed (PASS). TypeScript, all 256 policies (590 changes, 46 missing proofs closed, no hole) and the guard functions (202 of 204 places taken out) are measured. **Open, named in the note, first after the review:** single events and conditions of the triggers (137 of 189; the 181 triggers themselves are done), the 942 grants (277 done, 8 rights without a case yet), the TypeScript run on the merged code; CHECKs, foreign keys and unique indexes are not measured |

Day-one checks (spec §10): DC-M3b-1, 2, 4 to 7 pass. **DC-M3b-3 and DC-M3b-8 need the founder's phone** and are not done; everything for them is prepared in `docs/progress/m3b-phone-test.md`.

## 4. Measurements

| What | Limit | Result |
| --- | --- | --- |
| Upload after "Stop and save", pieces streamed | 120 s | **1.4 s** |
| Upload after "Stop and save", recorded offline | 120 s | **15.9 s** |
| Upload after "Submit", recorded offline | 120 s | **15.8 s** |
| The line itself: 1 MiB at 64,000 bytes a second, to the local edge (DC-M3b-1) | 16.4 s ± 20 % | 16.4 s |
| First load of the candidate app (gzip) | 150 kB | 121.6 kB (`9a3cd41c`) |
| Font for Hindi, two weights | 120 kB | 103 kB (DC-M3b-5) |

A 90 second answer has 369 kB in 18 pieces; 5.8 s is the shortest time possible for it on that line. The rest of B and C is the wait until the page tries again after the outage. Run 51414578513, `test-results/m3b-voice-upload.json` in its artifact.

**Shown to fail when the rule is broken:** every fix of section 6 in unit tests, and in a browser 22 of 23 broken rules (consent gate, allow-list, withdrawal, status page, axe, keyboard; the REVIEW chat, runs in `docs/progress/m3b-fix-round.md`, row REV-9). The last one is a second guard behind the screens, which unit tests notice.

## 5. Deferred gates

| Check | Proxy that closes M3b | Owner |
| --- | --- | --- |
| "Signal suppression is instant" (ABH-20) | AT-M3b-14 | M4 |
| "Diary entries appear on the reviewer timeline" (ABH-22) | AT-M3b-17 | M6 |
| "A nudge the candidate corrects is never a flag" (ABH-23) | AT-M3b-18 | M4 |
| "The candidate can see every stored image and clip" (ABH-24) | AT-M3b-20 | M6 |
| External accessibility audit, TalkBack (ABH-25) | AT-M3b-06, 07 | Phase 2 |
| NVDA (ABH-25) | AT-M3b-06, 07 | M8, before the first real candidate (founder's word, 2026-12-24) |
| An assigned reviewer can still read that a candidate withdrew, by the policies `sessions_select_reviewer` (state, time) and `invitations_select_reviewer` (status); the consent is filtered since `20261224120000` (M3B-REV-14) | `rls_m3b_withdrawal`; asked of the database on 2026-12-24: 6 of 6 sessions, 12 of 12 invitations | M6 (M6-40, AT-M6-46), closed before M8 |
| Whoever holds a candidate's link can learn a little about the state of that invitation (M3B-REV-18) | Accepted for the beta | M8, looked at again before it |
| Voice upload on a low-end phone and on staging | AT-M3b-01 and DC-M3b-3 | M8 load test |
| Nudges for signals other than a full-screen exit | AT-M3b-18 | M4 |
| A rule about phones in the test (plan §3.2 names one, no source says which) | The rules say what holds today | Founder, with M4 or M6 |
| The reminder of an open extra-time request really arrives (M3B-REV-11) | AT-M3b-08 and `workers/jobs/src/extra-time-sla/sla.test.ts`: the reminder is due, written and queued once; no real mail | M8, with the real mail sender |
| Safari, on iPhone and Mac (M3B-REV-11) | Chromium on Linux; the recorder's choice of a format in units | M8, before the first real candidate |
| Time in the help panel as context for a signal (M3B-REV-11) | The page sends when help opens and closes | M4 |
| A spoken answer has no score yet, and a test with spoken questions no result for that part (M3B-REV-11) | Recordings are stored whole, with their hashes | M5 |
| "Preview as candidate" for a recruiter (M3B-REV-11) | None | M6 |
| W3-LOW-1: the edge's list of recordings names a place in the test, not whose recording it is | Accepted for the beta (supervisor 2, 2026-12-24): the pieces are the same candidate's, and the edge refuses the wrong ones by their hash | M4, which changes the edge and the contracts anyway |
| LAST-1: after a crash of the test screen and a login that has run out, words that were only in the memory of the page are gone | Accepted (supervisor 2): the browser asks before the page goes (M3B-REV-22) | none |
| LAST-4: with a full store, words that came back can still be counted as lost | Accepted (supervisor 2): it errs on the safe side | none |
| 14 rights in the database that no code uses (`docs/progress/m3b-coverage.md`) | Kept (supervisor 2): none opens the rows of another workspace | M8, security stream |
| `private.mirror_session`, which no role may run and many tests use | Kept | M7 |
| M3B-REV-29: after an outage a spoken question can have less time to prepare than it says in the rules, because the edge counts from its first serve | Accepted for the beta (supervisor 2); spec FIX-8 | M8, looked at again on real phones |
| The three M2 screens to choose and move a time, with axe against the real server (M3B-REV-8) | The screens themselves, on answers made up in the browser | M8, on staging, where the mail brings a real link, before the first real candidate |
| The check of the browser reports for secrets covers the local job only, not `e2e-staging` (M8 register R-41) | Local job covered in M3b | M8: its own small change with a security review, **before the next run of that job** |
| Recruiter, requests page: after a change of the filter, a request whose decision is still awaited has buttons in the new list (found with REV-24) | Accepted (supervisor 2). The server takes one decision only, so nothing wrong is stored; whoever presses again reads "This request was already decided or has ended", also about their own decision | M6, which builds this page anew |
| Native review of every Hindi text, counsel's of the notice | AT-M3b-24, every text marked `pending` | Founder, before M8 |

## 6. Defects that the test phase found in the product

| Found by | Defect | Fixed |
| --- | --- | --- |
| First browser test of the status page, runs 51390905753 and 51393136766 | **High. The code for the status page was never sent** (503), so nobody could see the status or withdraw after the end; the self-reschedule of M2 takes the same line, so it is broken since M2, on `main` and staging too. The api was called in a way that a service binding does not have; the fakes of the unit tests did | `aaa2d909`; the fake api now refuses what the runtime refuses, 29 tests failed with it |
| Browser test of a held recording, run 51393136766 | **Medium.** The page counted an outage from its last event, the edge from the last request: a recording could be cut off with "your time is paused", and then there was no time back and no new question | `d0908b2b`, four tests that failed first |
| First browser test of the status page, by reading | **Medium.** While the last message of a submitted test waited for a recording (up to 15 minutes), the status page said that the test is still open and that no photo and no spoken answer is stored | `29a0ae4b`, six tests that failed first; `m3b-status.spec.ts` |
| Browser test of the retake, run 51405077405 | **Medium.** After "record again" the old recording was still sent first, so on a bad line the answer that counts could miss the 15 minutes after the test | `50dd0172`, a test that failed first; `m3b-voice-upload.spec.ts` |
| Keyboard run, 51409396552 | **Medium.** Three buttons that leave when they are pressed took the focus with them; the notes field was partly outside the window | `0e6c529e`, tests for each |
| Upload measurement, run 51410134214 | **Low.** A submit right after an outage was refused without a try, next to "Back online" | `f7a363eb`, a test that failed first |
| The M8 chat, by reading | **High.** Help, the withdrawal dialog, the voice code and others were loaded on demand and nothing handled a failed load: on a bad line, or after a release, opening Help could take the running test away | merged in `8d8be8f0`; `m3b-withdrawal.spec.ts`, run 51426767024 |
| The two reviews of the test phase | **2 High, 5 Medium** and Lows, among them a clock jump that cut off a running recording, and recordings that were not sent when the voice code came late | `docs/progress/m3b-build6-review-findings.md`, all fixed and confirmed but for the Lows named there |
| Coverage list | A withdrawal before the test could stay at "refused" in the lobby record although the api held it, when two tries overlapped | `59a80dc1`, two tests that failed first |
| D1 slice, CI run 51389001982 | **High, since D1 (also on `main` and staging today).** When the device's clock jumped forward while the test was open, for example a wrong clock set right by the network, the page submitted the test by itself with time left | `cae76638`: the page asks the edge for the time first; four tests, two of them failed first |
| Coverage list | A test with more than 20 different rubrics can be published and never scored; older than M3b | Not here: owner M5 |

**Older open Lows closed here:** D1-DB-2, the id of a media link is used once for good in the database too, not only for 330 seconds (`20261223120000_m3b_media_link_once.sql`, four cases in `rls_d1_media_view`).

### Rows of the M8 register that M3b closes (`specs/m8-register.md` section 7, branch `m8/spec`)

| Row | What | State |
| --- | --- | --- |
| A-D1-07, C-23 | The browser tests run on every pull request to `main`, and a skipped run does not count | Workflow done (`270a35e7`), closes with the M3b merge. The setting "branches up to date" of the ruleset is the founder's |
| A-D1-09 | A second candidate's link in one tab never opens the first one's test; a closed page asks again | `e2e/tests/m3a-links.spec.ts`, green on Linux; real devices: DC-M3b-8, founder |
| C-21 | Critical-module coverage list | Section 3: done but for triggers, grants and the last TypeScript run |
| C-56, C-62 | Voice upload at 512 kbit/s; the throttle checked against the local edge | AT-M3b-01 `m3b-voice-gate.spec.ts`, green on Linux (51524317311), section 4 |
| C-57, C-58, C-59, C-60, C-61 | Consent gate; withdrawal; axe and keyboard; rule 8 allow-list; practice, status page, reload during a late upload | AT-M3b-02, 04, 06, 07, 25, 10, 20, 31, 37, green on Linux (51414578513) |
| C-63 | Wave 0 code that no reviewer saw (`a1f8923`, and `8c49334` to `072fc40`) | Read and closed by the M3b REVIEW |
| C-94 | W3-LOW-1 | Accepted for the beta, section 5 |
| M1-32 | The notice lists exactly what the test's settings record | AT-M3b-12 (`packages/shared/src/notice-v2.test.ts`, `notice.test.ts` of the candidate gateway), in verify |

## 7. Autopilot decisions

- ADR-035 (axe-core as a test tool, a self-hosted Devanagari font) and ADR-043 (coverage tool); ADR-030 amended (longer candidate tokens for extra time).
- Rulings W0-1 to W0-27, W1-1 to W1-22 and W2-1 to W2-17; those a reader needs first are in spec §1.10.
- Wave 3 (`docs/progress/HANDOFF-M3B.md`): a refused start of a recording is listed; a second recording counts when it arrived in full; on hold is no withdrawal.
- Accepted risks approved by the founder: F-M3b-8, 9 and 10 (spec §16).

## 8. First staging deploy of M3b

Read from the code and from the times of earlier deploy jobs (runs 51260358317, 51077961781); not run.

- **Keep CI's order: api, jobs, edge, pages.** The order noted earlier (app, edge, api) is worse: staging's edge refuses the new app's consent and start, the new edge refuses the old api's answers, and jobs that are older than the edge drop final messages with new fields.
- **What breaks with CI's order:** between api and edge (11 and 21 seconds in those runs; the time Cloudflare needs to spread a version comes on top and is not known) every check of a one-time code and every start of a test fails with a network error, because the edge that still runs checks the api's answers strictly (`workers/edge/src/rpc.ts`). A code used then is spent; a new one can be asked for after 30 seconds. A running test goes on: its requests never reach the api.
- Until the pages are out (18 to 26 seconds more), the lists in a recruiter tab that is already open show an error until it is loaded again, and a candidate after the consent opens the link again.
- **It costs a candidate more than those seconds (M3B-REV-19).** Whoever used a code in the window can wait up to 10 minutes for the next one that works. A start whose answer was lost has given its grant: until that has run out, the length of the test, the time can be neither moved nor the invitation revoked. Nobody can log in again to a test that runs, so a page that is closed in the window stays out until the edge is new.
- No case was found in which an answer is lost.
- **Before it:** a grievance contact for every org (without it nobody can consent to a new test), no open lobby or test. If the job stops between api and edge, run it again at once.
- **No start of the staging browser job** before the check of the reports covers it (section 5, R-41): its input `run_e2e_staging` is off by default. The deploy itself does not need it.
- **If the migration step stops with a lock timeout, start the job again;** nothing is half applied. Each of the 14 M3b migrations gives up after 5 seconds of waiting for a lock (M3B-REV-17), because one that waits behind a long transaction would hold every candidate behind itself. Staging was last deployed from `main` at `b87dc941` (run 51260358317); the newest migration there is `20261222090000`, so none of the 14 has been applied.
- **A small tolerant change** (drop unknown fields of an answer instead of refusing it, in that file and in `apps/recruiter/src/api/client.ts`) does not help this deploy, because the strict reader is the one that runs already. It would make later deploys harmless and matters from production's second one on. It loosens a check that a security review asked for, so it needs one: proposed for M8, not built.

## 9. How to demo

1. Everything but the browser: `pnpm verify` (Docker running).
2. The browser tests: `node scripts/e2e-local.mjs`, or one file with `--spec=<file>`.
3. A test on a real phone: `node scripts/e2e-local.mjs --phone`, steps in `docs/progress/m3b-phone-test.md`.

## 10. Open items

| Item | Owner and when |
| --- | --- |
| The mailbox `support@tracehiring.tech`; the line stays hidden until it is confirmed | Founder |
| No real candidate on a test pinned to notice version 1: publish such tests again | M8 condition |
| `withdrawal.unrecorded` and `session.voice_lost` are only log lines of the edge today: nobody is alerted. An alert on each, on `extra_time.reminder_not_sent` and on many codes for one invitation, and the runbook of the first (W1-22, LAST-2) | M8 |
| A resend that can answer 503 after it was done (W2R-SEC-4) | M6 |
| Deletion by the R2 prefix of a session; the stage label of a late withdrawal (RE-DB-3) | M7 |
| Whoever deletes the start photo of somebody who never started, without a withdrawal (retention), also clears `photo:uploads` in the InviteOtpDO: the status page reads it | M7 |
| The language of each question for screen readers in a mixed test | M5 |
| A help window that a reconnect closes (Wave 1, D3) | M4 |

## 11. Close record
**Not closed yet.** What the close needs, and where it stands on 2026-12-24:

| Step | State |
| --- | --- |
| Review | `docs/reviews/M3b.md` on `m3b/review`: BLOCK on `765288dc`, then "Confirmation 1" on `f8064e12`: PASS WITH CONDITIONS, both High findings closed |
| FIX round | Every finding has a fix or a ruling: `docs/progress/m3b-fix-round.md` |
| Fresh reviews of everything after `d1c848e9` | Database, spec and security: PASS WITH FINDINGS, none Blocking or High; three Mediums and the Lows are fixed, with a confirming look |
| Full serial `pnpm verify` | Exit 0 on `9a3cd41c`, 2026-12-24 12:28 to 12:40: 16,135 unit tests passed, 2 skipped by design; 6,527 rls and 180 catalog assertions on a fresh database with every race; no secret in five builds |
| Linux CI and the outage run on the tip | After `9a3cd41c` only documents changed. The runs are named to the supervisor and written here with the close |
| "Confirmation 2" of the REVIEW chat | After those runs |
| Merge into `main`, staging | The supervisor, once all of that is green (the founder allowed it); section 8 first |
| Before M8 | The deferred rows of section 5, the phone test, the native review of the Hindi texts |
