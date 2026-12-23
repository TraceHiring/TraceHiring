# M8 register, collected rows C: M3a and M3b

> Collected on 2026-12-23 by a read-only helper and read by the M8 spec chat. Working paper: owner and decision are in `specs/m8-register.md`.
> Rows are written neutrally, because the repo is public. Text only; nothing was run.

Collected read-only on 2026-12-23. Base of the copies: `scratchpad/src`. Code facts were read with `git show`/`git grep` from `trace/m3b/integration` @ `9e9bfa93` (two commits newer than the copy of the handoff); nothing was run, built or tested.

**Short names.** SPEC-A = `m3b/specs/m3a-session-authority.md` · SPEC-B = `m3b/specs/m3b-candidate-experience.md` · SUM-A = `m1i/docs/milestones/M3a-summary.md` · REV-A = `m3b/docs/reviews/M3a.md` · HO-B = `m3b/docs/progress/HANDOFF-M3B.md` · HO-M = `m1i/docs/progress/HANDOFF.md` · F0/F1/F2/F3 = `m3b/docs/progress/m3b-wave{0,1,2,3}-review-findings.md` · P1/P2/P3 = `m3b-wave{1,2,3}-preflight.md` · FA1/FA2/FA4 = `m3a-wave1-`, `m3a-wave2-`, `m3a-build4-review-findings.md` · FQ = `m1i/docs/progress/FOUNDER-QUEUE.md` · BN = `m1i/docs/build-notes.md` · REC = `docs/infra/session-recovery.md` · KEYS = `docs/infra/candidate-token-keys.md` · COV = `docs/progress/m3b-coverage.md` on branch `m3b/coverage` (not in the copies) · S4..S7 = specs of M4..M7 · 4P/5P = `m4p`, `m5p` prep notes. A number after a colon is a line.

**Status words.** open · done (closed by a later document, cited) · accepted by Mx (the receiving spec or its prep note names it; still to be built there) · receiver silent (handed over, the receiving spec does not mention it).
**M3b has no summary yet** (`docs/milestones/M3b-summary.md` does not exist, HO-B:11). Its only deferred-gates table is SPEC-B §15 with 8 lines; most M3b rows below are not in it and must be copied when the summary is written.

## 1. Register

| id | source | what must be proved | how | who | needs | waits for | evidence that closes it | owner named | source line | status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C-01 | M3a (M2, ABH-14) | 20,000 candidates start within 60 s with no one-time-code load in the start minute | Load test | Claude; founder for spend | Staging or prod with Workers Paid, larger database plan, load generator | M8 | Start p50/p95/p99 and errors at 20k | M8 | SPEC-A:509; SUM-A:72; build-order M8 | open |
| C-02 | M3a | AT-M3a-27: 2,000 sessions on staging, exact text in section 3 | MEASURE on staging | Claude; founder go-ahead for the run | Workers Paid, staging, synthetic invitations | C-03, C-04, C-05 | `test-results/m3a-load.json` and the summary | M8 | SPEC-A:499, 510, 217; SUM-A:51, 73, 111; FQ:133 | open; exit-gate item, "Accepted as a deferred gate by the founder" |
| C-03 | M3a | The load script `scripts/load/m3a-sessions.mjs` exists and measures what AT-M3a-27 lists | Write and test it; bring its pace in line with the app (section 3) | Claude | – | M8 start | File, unit test, a small dry run | M8 (lead) | SPEC-A:510; FA4:36; SUM-A:111 | open; no `scripts/load/` on the M3b tip |
| C-04 | M3a | The Cloudflare plan carries the load run and any real drive ("any real drive needs Workers Paid too") | Enable the plan, read the limits, then run | Founder | Workers Paid, 5 USD a month | before C-02 | Plan shown, date noted in `environments.md` | founder / M8 | SPEC-A:431; FQ:33; S7:374 (F-M7-8) | open; the DC-M3a-3 figures are an estimate, "not measured" |
| C-05 | M3a | DC-M3a-2: gateway and link logins work through Hyperdrive on staging (set local role, bound claims, one transaction) | One candidate flow and one link flow on staging | Claude | Staging | F-M3a-4 (done 2026-12-23, FQ:135) | Result written into SPEC-A §10 | M3a staging dispatch, "at the latest M8" | SPEC-A:430, 511; SUM-A:74, 112; REV-A:135 | open, no longer blocked: nine configs exist, staging deploy 51260358317 green; no result line for DC-M3a-2 found |
| C-06 | M3a | DC-M3a-6, staging half: does the negative link cache work on `*.workers.dev`, or is it a no-op | Two requests with one unknown token | Claude | Staging | – | Hit/miss recorded in SPEC-A §10 | nobody (founder-gated) | SPEC-A:434; SUM-A:60; ADR-032:44 | open; a no-op is accepted in advance |
| C-07 | M3a | The Supabase session pooler takes nine pools of 5 (45 connections) at once | Read the plan limit, watch connections in the load run | Claude | Staging / prod database plan | C-02 | Connections per config in the load report | DC-M3a-2 / AT-M3a-27 | ADR-031:73-75; ADR-032:37 | open, "not yet checked" |
| C-08 | M3a | The deployed link limit is right for a real drive, and it is decided whether signed link tokens are needed | Load test on the link routes; honest burst beside unknown tokens | Claude | Staging | C-02 | Refusals per route in the report, decision in ADR-032 | M8 ("if the load test needs it") | SPEC-A:89; ADR-032:51-54 | open |
| C-09 | M3a | Two Sentry alerts (`SessionStrandedError` on every event, `SweepEnqueueError` 5 an hour) reach the person on call | Create both, send test notifications | Founder and lead | Sentry project `trace-workers`, on-call mail | "before any real drive" | Date noted in `docs/infra/environments.md` | M3a staging dispatch | REC:35-43; SUM-A:113 | open; `environments.md` has no such date; S7 does not name them |
| C-10 | M3a | A session object that gave up after 24 h can be made to deliver again | Build an operator tool, test it on a real SQLite-backed object | Claude | – | "before the first real drive" | Tool, test, REC step 4 rewritten | M8 at the latest | SPEC-A:216 (B4-3); REC:59-61; SUM-A:114; FA4:37 | open; S7:191 replays "from `mirror.json` in R2", which does not help when R2 holds nothing |
| C-11 | M3a | Messages in the mirror dead-letter queue are seen and handled | Consumer that stores id and code, alerts, replays | Claude | – | M7 | AT-M7-22 | nobody in M3a; M7 takes it | REC:73-76 ("That queue has no consumer"); S7:191, 349 | accepted by M7 |
| C-12 | M3a | A late tail lost after a hold is noticed: only the edge log line `session.mirror_failed` says it | Log alert or log query for that event | Claude; founder for the channel | An alert on Workers Logs | before a real drive | Alert fired once in a test | nobody (REC lists it as not covered) | REC:32, 83-84; SPEC-A:192 | open, unowned |
| C-13 | M3a | W1-18: event lines stored before the chain are labelled "stored before M3a", never read as tampering | Check in the M4 consumer | Claude | – | M4 | Test in M4 | M4 | SPEC-A:191; SUM-A:115; FA1:118 | closed by ruling: "Cannot occur" for `b2` sessions (4P `spec-vs-code.md`:61, `spec-sentences.md`:30); old bundles are not read |
| C-14 | M3a | A recruiter can give a held candidate a new attempt (Q42, F-M3a-2) | Build and test | Claude | – | M6 | AT-M6-25 | M6 | SPEC-A:77; SUM-A:123; FQ:32 | accepted by M6 (S6:53, 97, 733). Until then a hold is a dead end for the candidate |
| C-15 | M3a | Reviewers see outages and context counters only through an audited function, for shortlisted people | Build and test | Claude | – | M6 | AT-M6-22 | M6 | SPEC-A:62, 89 | accepted by M6 (S6:53, 365, 730) |
| C-16 | M3a | Daily chain roots and retention classes | Build and test | Claude | locked bucket | M7 | AT-M7-16, 21 | M7 | SPEC-A:86, 513; SUM-A:75; FQ:35 | accepted by M7 (S7:59, 82); the founder's yes to F-M3a-6 is still a queue row (S7:380) |
| C-17 | M3a (REV-5, FX-5) | Erasing a session deletes the object's storage and `mirror.json`, not only rows | Deletion with scan | Claude | staging for DC-M7-2 | M7; proof on real stores M8 | AT-M7-01, 03; DC-M7-2 | M7 | SUM-A:120; SPEC-A:221; REV-A:182 | accepted by M7 (S7:156-157); deletion on staging with real R2 and objects is M7's own M8 gate (S7:360) |
| C-18 | M3a | Session token outlives a moved deadline | Token maths | Claude | – | M3b | AT-M3b-09 | M3b | SPEC-A:514; SUM-A:77 | done: no re-issue is needed (SPEC-B B-14:89, K-13:138; ADR-030 amendment 3) |
| C-19 | M3a | `trace_api` loses the age and consent grants, `trace_worker` loses `mirror_session` | Migration and pgTAP | Claude | – | M3b | `rls_m3b_grant_revokes` | M3b | SPEC-A:512; SUM-A:76 | done on `m3b/integration` (`20261222130000_m3b_grant_revokes.sql`, F0:91) |
| C-20 | M3a | The final message without `authority` is refused (OPEN-M3a-3) | Code and test | Claude | – | M3a close | commit | lead | SPEC-A:519; SUM-A:129 | done `8e40530d` on `m3b/integration` (m3b copy of the summary:129) |
| C-21 | M3a (REV-10, G12) | No untested part in session authority, scoring and row-level security | Coverage run plus one-by-one check of 256 policies, grants, guards | Claude | scratch database | "before the M3b review" | COV without "interim" | M3b | REV-A:90, 163, 185; HO-B:23; P2:70 | half done: TypeScript measured (edge 3085/3115 statements); "The SQL part … is not started" (COV:3, 103-106) |
| C-22 | M3a (REV-16) | The key tool works when the api has no usable key; runbook says "replace, never delete" | Change `candidate-key-new.mjs`, add the runbook entry, test | Claude | – | "before the first key rotation" | Test and runbook text | nobody by milestone (lead) | REV-A:100, 188; SUM-A:118; SPEC-A:228 | open; the script still stops when the live state cannot be read, and the runbook has no such entry |
| C-23 | M3a (REV-17) | Browser tests run on every pull request to `main`, and a skipped run cannot count as passed | CI change; GitHub setting "branches up to date" | Claude; founder for the setting | GitHub ruleset | M3b on `main` | Setting shown; run on the PR head | M3b; founder | REV-A:101, 189; F1:178; P2:73; FQ:74 | code done `270a35e7`; setting open; until M3b is on `main` dispatch by hand at each CLOSE |
| C-24 | M3a (REV-18) | Softer words when an answer was lost on its way | Text | Claude | – | M3b | commit | M3b | REV-A:102 | done `59151bb5` |
| C-25 | M3a (REV-21), M3b | A closed test page asks for link and code again, and the limit (1 or 2 minutes) is final | Tests on real devices, then one constant `SEEN_LIMIT_MS` | Founder decides, Claude sets | Phone and desktop (C-55) | phone test | DC-M3b-8 table filled, founder's answer | M3b, "before any real candidate" | REV-A:194-200; SUM-A:119; SPEC-B:234, 263; P3:61-69; HO-B:37 | built (AT-M3b-43); value open: 60 s in code, recommendation 2 minutes |
| C-26 | M3a | Founder decision F-M3a-1: live revoke of a running test (default: not built) | Answer | Founder | – | – | Queue row resolved | founder | SPEC-A:76; SUM-A:122; FQ:31 | open, default stands |
| C-27 | M3a | Founder has seen the accepted risk F-M3a-5 ("silence earns time"), with its widening by FX-2 | Answer or a tighter rule | Founder | – | – | Queue row resolved | founder (FYI) | SPEC-A:82, 219; REV-A:202-206; FQ:34 | open, "No action needed if you accept" |
| C-28 | M3a | Wording of the rules line about the timer is accepted (F-M3a-7) | Read | Founder | – | with C-56 | Queue row resolved | founder | SPEC-A:207; SUM-A:128; FQ:38 | open, default built; must be checked again if C-25 changes to 2 minutes (P3:67-68 says it then fits) |
| C-29 | M3a | The "Done when" line of ABH-30 is known | Copy from Linear | Founder | Linear | – | Line in the repo | founder | SPEC-A:24, 517; SUM-A:130 | open; default is the exit gate |
| C-30 | M3a (W2-17) | A link never opens another candidate's session, also on `main` | Merge M3a | Claude | – | M3a merge | merge commit | M3a merge | SUM-A:121; REV-A:131 | done: PR 20 merged as `0c1c157` (SUM-A:138) |
| C-31 | M3a | Real devices and a really killed browser process keep the answers | Power cut on a phone and a laptop | Claude and founder | Phone, laptop | with C-55 | Result noted | nobody | REV-A:137; FA4:34 ("not a killed process … accepted") | open, unowned; the proxy is a closed browser on the same profile |
| C-32 | M3a | Lock time and sweep cost stay small on large tables | Measure `sweep_pending` and the mirror locks at drive size | Claude | Seeded large database | C-01 | Query plans and times | nobody (review: "real load (M8)") | REV-A:137 | open |
| C-33 | M3a | After a database outage the cron sweep recovers what the queue did not | Outage test with the cron running | Claude | Staging | M8 | Rows land once | nobody ("accepted; unit and database tests cover it") | FA4:35 | accepted; not proved end to end |
| C-34 | M3a | A test page in a background tab still counts as in contact (heartbeat 10 s against 120 s) | Real browser, tab hidden for more than 5 minutes; phone locked | Claude | Desktop and phone | with C-55 | Measured gap | nobody | `m3a-wave2-preflight.md`:97 ("not verified against the 120 s threshold") | open, unowned, found in no later document |
| C-35 | M3a (DB-S-10) | The under-18 block leaves an audit row of its own | Decide, then migration and pgTAP | Claude | – | – | pgTAP | nobody | `m3a-wave1-notes.md`:34 ("Low findings left open") | open, unowned, never mentioned again |
| C-36 | D1, handed to M3a | Rule 9: what happens when somebody who said "adult" says "under 18" later | Founder answer | Founder | – | "M3a (not blocking D1)" | Queue row resolved | M3a | FQ:19 (2026-10-18) | open; M3a closed without it; no later spec names it. M3b only added one confirming question after a "No" |
| C-37 | M3a | PUBLIC has no TEMP right on hosted Supabase | Catalog check in the staging deploy | Claude | Staging | M3a on `main` | Green check | M3a staging | REV-A:136; `m3a-wave1-notes.md`:39 | done: run 51245264202 (HO-M:29-30) |
| C-38 | M3a | The deployed candidate page answers a changed address as the local one does | Open changed addresses on Pages | Claude | Staging | – | Result noted | nobody | REV-A:135 | open, unowned |
| C-39 | M3a (audit A-019) | A short database fault at the start does not cost the candidate test time | Fault at start under load; decide on a fix | Claude | Local proxy, then staging | C-01 | Test, or a recorded acceptance | nobody | `audit/2026-11-28-full-audit.md`:88, 122 | open; no M3a or later document names A-019; the start still waits for `sessionGrant` and `sessionStarted` (SPEC-A:69) |
| C-40 | M3a | Every real candidate comes after M8 (the lead's reading of the postponed load test) | Policy check at every staging or prod step | Founder and lead | – | M8 | M8 PASS | M8 | SPEC-A:217 (B4-4); HO-M:47 | open condition |
| C-41 | M3b (ABH-20) | Signal suppression after an accommodation is instant | AT-M4-27 | Claude | – | M4 | Test | M4 | SPEC-B:605 | accepted by M4 (S4:58, 532) |
| C-42 | M3b (ABH-22) | Diary entries appear on the reviewer's timeline | AT-M6-22 | Claude | – | M6 | Test | M6 | SPEC-B:606 | accepted by M6 (S6:50, 730) |
| C-43 | M3b (ABH-23) | A nudge the candidate corrects is never a flag; nudges for the other signals | AT-M4-28 | Claude | – | M4 | Test | M4 | SPEC-B:607, 611 | accepted by M4 (S4:59, 533) |
| C-44 | M3b (ABH-24) | The candidate can see every stored image and clip | AT-M6-23 | Claude | – | M6 | Test | M6 | SPEC-B:608 | accepted by M6 (S6:51, 731) |
| C-45 | M3b | Voice upload works in time on a real low-end phone and on staging | Record 90 s, throttled line, time to complete | Claude and founder | Low-end Android, staging | M8 | Times against < 2 min | M8 (load test) | SPEC-B:610 | open |
| C-46 | M3b (ABH-25) | A screen-reader user can take the test with NVDA | "NVDA as a recorded manual checklist" (BN:226) | Outside person or founder with a checklist | NVDA on Windows | M8 accessibility pass | Recorded checklist | documents disagree: Phase 2 (SPEC-B) against M3/M8 (BN, rule 6) | SPEC-B:40, 108, 609; BN:226, 393-397; `build-order.md` rule 6; `docs/plan.md`:198 | open; see section 6, item 1 |
| C-47 | M3b | No real candidate meets a test pinned to notice version 1 (it does not name everything recorded) | List such tests, publish them again | Claude | Staging / prod data | "M8 condition" | Query with zero rows | M8 | HO-B:40 | open |
| C-48 | M3b | The Hindi texts of app, notice and mails are right | Native review of every string; `review: 'pending'` becomes `approved` | Outside person | Native Hindi reviewer | before M8 | Catalog without `pending` | founder, before M8 | SPEC-B:80, 612, 622; HO-B:39; F0:107; BN:339 | open |
| C-49 | M3b (ABH-89) | Counsel accepts the notice, with three named points: AI help in scoring is not said; "never which accommodation" can be guessed; where data is stored is not said | Legal review, new notice version if needed | Outside person (counsel) | Counsel | before M8 | Written answer, approved version | founder, before M8 | F0:110-113; SPEC-B:612; HO-B:39 | open; the AI line is taken by M4 `notice-v3` and M5-22 (S5:71) |
| C-50 | M3b (F-M3b-7) | `support@tracehiring.tech` receives mail and somebody answers | Send and answer one mail, then set `VITE_TRACE_SUPPORT_EMAIL` | Founder | Mailbox | M8 | "the support mailbox works" in chat | founder, M8 | SPEC-B:230; HO-B:38; FQ:39 | open; line hidden |
| C-51 | M3b | Every org has a grievance contact, else it cannot publish | Set it for the staging orgs before the first deploy; for each real org at creation | Lead; founder for real orgs | Staging access | first M3b staging deploy | Query with zero missing | lead, at that deploy | HO-B:41; F1:48; P2:16 | open |
| C-52 | M3b | The first M3b deploy keeps running pages working | Deploy in the stated order, then a full flow | Lead | Staging | after M3b close | Smoke and one real flow | lead, at that deploy | HO-B:47 | open; the order contradicts CI (section 6, item 2) |
| C-53 | M3b | The M3b migrations do not block a live system: they take exclusive locks on `sessions`, `invitations`, `consents` | Quiet window with a `lock_timeout` | Lead | Staging, later prod | first deploy | Times noted | lead, first staging deploy | F0:89 | open |
| C-54 | M3b | DC-M3b-3: a real low-end Android records the expected type and size, finds the first sound, asks for the microphone as expected; the device-tier limits hold | `node scripts/e2e-local.mjs` phone mode over adb | Founder with a step list, Claude reads | Phone on USB | after the browser specs | Table in SPEC-B §10 with the Chrome version | M3b BUILD 5 | SPEC-B:482; HO-B:29-31; F0:108; 4P `rechecks.md`:21 | open; run mode added `9e9bfa93`; M4 starts to use the tier limits (60 and 180 ms) |
| C-55 | M3b | DC-M3b-8: reload, reload after sleep, discarded tab, "Back" and a long outage go on without a code; a page closed longer asks | Manual test on phone and desktop | Founder and Claude | Phone, desktop, an iPhone for the known iOS case | after the browser specs | Times recorded, limit fixed | M3b BUILD 5; unclear cases go to the founder | SPEC-B:487; F2:60; P2:71 | open |
| C-56 | M3b | Exit gate: voice audio complete < 2 min after submit at 512 kbit/s, three cases (AT-M3b-01) | E2E MEASURE with throttle | Claude | GitHub runner | M3b test phase | `test-results/m3b-voice-upload.json` | M3b | SPEC-B:558; HO-B:25, 28 | open; `m3b/e2e-media` has a first commit, no result found |
| C-57 | M3b | Exit gate: no camera or microphone call before a stored consent, four cases (AT-M3b-02) | E2E | Claude | GitHub runner | M3b test phase | Green Linux run | M3b | SPEC-B:559 | open (unit half AT-M3b-03 green) |
| C-58 | M3b | Exit gate: nothing but the explicit action withdraws (AT-M3b-04) | E2E | Claude | GitHub runner | M3b test phase | Green Linux run | M3b | SPEC-B:561 | open |
| C-59 | M3b | Exit gate: axe clean in every state of §4.6, English and Hindi (AT-M3b-06), and one full keyboard-only run (AT-M3b-07) | E2E | Claude | GitHub runner | M3b test phase | Green Linux run | M3b | SPEC-B:563-564; HO-B:26 | open; 13 older states passed in Wave 0 (SPEC-B:494) |
| C-60 | M3b | Rule 8: in a full run only the photo and voice pieces carry media (AT-M3b-25) | E2E network log | Claude | GitHub runner | M3b test phase | Green Linux run | M3b | SPEC-B:582 | open |
| C-61 | M3b | Practice sends nothing (10), the status page lists exactly what is stored, on hold too (20), a reload during late upload (31), status after submit (37) | E2E | Claude | GitHub runner | M3b test phase | Green Linux run | M3b | SPEC-B:567, 577, 588, 594; F1:124 | open |
| C-62 | M3b | DC-M3b-1 against the local edge (it passed against a plain server) | Repeat with the E2E | Claude | – | C-56 | Line in SPEC-B §10 | lead, after BUILD 4 | F0:106; SPEC-B:492 | open |
| C-63 | M3b | Code no reviewer saw in Wave 0 is read | M3b REVIEW, `a1f8923` and `8c49334` to `072fc40` | Claude, fresh chat | – | M3b REVIEW | `docs/reviews/M3b.md` | M3b REVIEW | F0:94-98 | open |
| C-64 | M3b | The M3b app runs on staging at all: "staging runs M3a" | First deploy, then a browser flow with voice | Lead; founder go-ahead | Staging; a branch name that may dispatch `run_e2e` | after M3b close | Green staging run | lead | HO-B:12; P1:78 | open; `e2e-staging` runs only from `d1/**` or `milestone/**` (`ci.yml`:441) |
| C-65 | M3b (W1-22, LAST-2) | An operator can finish a withdrawal the api refused for good | Runbook with steps; "look for a consent again before closing the alert" | Claude | – | M8 | Runbook, exercised once | M8 | P1:101; F1:65, 88, 179; HO-B:45 | open; S7 lists its runbooks (S7:193) without it |
| C-66 | M3b | Somebody is told of `withdrawal.unrecorded`, `session.voice_lost` and `extra_time.reminder_not_sent` | Alerts, each fired once in a test | Claude; founder for the channel | Alert channel for Workers Logs | M8 | Three test alerts | M8 | P2:67; F1:36 | open; the first two are edge log lines and the edge "has no error reporter by design" (REC:32), so a Sentry alert cannot see them |
| C-67 | M3b (D4-SEC-5) | Many code requests for one invitation are noticed | Alert | Claude | as C-66 | M8 | Test alert | M8 | F2:15 | open |
| C-68 | M3b | The duration reader understands real recordings of Chrome, Firefox and Safari | Record on each, run through the reader | Claude; a person with a Mac or iPhone | Firefox, Safari device | M8 | Fixtures with results | M8 | P2:67 | open |
| C-69 | M3b (OPEN-M3b-6) | The candidate app works on the browsers it promises ("latest 2 versions", Safari best effort) | Full flow by hand or by Playwright on each | Claude; person with Apple device | Firefox, Edge, Safari | – | Table per browser | nobody | SPEC-B:636, 68 | open, unowned; every browser test is Chromium only |
| C-70 | M3b (W1-2) | The extra-time reminder really reaches a recruiter | One request on staging, wait 24 h or move the clock | Claude; founder for SES | SES production access | with M2's email gate | Delivered mail | "deferred gate with M2's email" | P1:84 | open |
| C-71 | M3b (ABH-84) | A BPO Voice test can be published: the bank has voice questions | Write and approve questions | Outside person (item writers) | Content | "Before the beta" | Published test | people / founder | P2:77-78; SPEC-B:90 | open |
| C-72 | M3b (F-M3b-13) | A test with spoken answers gets a score | M5 | Claude | speech vendor (ABH-86) | M5, M8 | AT-M5 | M5 | P1:83; SPEC-B:233 | accepted by M5; voice tests published before M5 are "never scored" (P2:44), so publish them again |
| C-73 | M3b | Which recording counts when there are two | M5-12 | Claude | – | M5 | Test | M5 | P1:98; P2:66 | accepted by M5 (S5:63), played by M6 (S6:417) |
| C-74 | M3b | A test with more than 20 different rubrics cannot be published and then never scored | Refuse at publish | Claude | – | M5 | AT in M5 | M5 | HO-B:42 | accepted by M5 (5P `spec-vs-code.md`:46, A5-38) |
| C-75 | M3b | A Hindi question in an English test is read aloud as Hindi | Language per item in the package | Claude | – | M5 | Test | M5 | F1:130 | accepted by M5 (5P `spec-vs-code.md`:38, A5-30) |
| C-76 | M3b (B-8, F-M3b-5) | A skipped voice item is scored fairly and names no accommodation | M5-11, M5-12 | Claude | – | M5 | Test | M5 | SPEC-B:83, 621 | accepted by M5 (S5:62-63) |
| C-77 | M3b | People with extra time are left out of percentiles | AT-M5-11 | Claude | – | M5 | Test | M5 | SPEC-B:121 | accepted by M5 (S5:42) |
| C-78 | M3b | A reconnect while the help panel is open does not turn an honest look at WhatsApp into a signal | M4 deriver | Claude | – | "before that rule is validated" | Test | M4 | F1:37; P2:65 | accepted by M4 (4P `spec-vs-code.md`:42, A4-34) |
| C-79 | M3b (W1-10) | Count and length of help windows are shown as context to a reviewer | Build | Claude | – | M4 | Test | M4 | P1:90 | handed over, receiver silent on the display (S4:239 only keeps the 10 min cap) |
| C-80 | M3b (OPEN-M3b-2) | An accommodation can be declared during the test | M4-29 | Claude | – | M4 | AT-M4-27 | M4 | SPEC-B:632; F0:66 | accepted by M4 (S4:96) |
| C-81 | M3b (B-40) | A weak reported device or an open help panel never lowers a server-side signal | M4 | Claude | – | M4 | Test | M4 | SPEC-B:115 | accepted by M4 (S4:192) |
| C-82 | M3b (F-M3b-8) | A reviewer sees why a voice question was asked twice: "reason, prep used, bytes received, contact" | M6 console | Claude | – | M6 | AT-M6-22 | M6 | SPEC-B:92, 624 | accepted in part: M6 names "retake reasons" only (S6:730); prep, bytes and contact: receiver silent |
| C-83 | M3b (F-M3b-9) | Late and over-long recordings are visible as context (`chunksAfterEnd`, `overLength`, `durationUnverified`) | Show in M6, or decide that nobody needs it | Claude; founder accepted the risk with this context | – | M6 | Test | nobody by name | SPEC-B:94-95, 625 | handed over, receiver silent: none of the three names occurs in S4 to S7 |
| C-84 | M3b (F-M3b-12) | "Preview as candidate" | M6 | Claude | – | M6 | AT-M6-24 | M6 | SPEC-B:140, 628 | accepted by M6 (S6:406-407) |
| C-85 | M3b (B-23) | Scratchpad replay for reviewers, audited | M6 | Claude | – | M6 | AT-M6-22 | M6 | SPEC-B:98 | accepted by M6 (S6:374) |
| C-86 | M3b | A new attempt, a bulk action or an export never includes a withdrawn candidate | M6 | Claude | – | M6 | Tests | M6 | SPEC-B:308; P2:40 | accepted by M6 (S6:107, 262) |
| C-87 | M3b (W2R-SEC-4) | A recruiter does not send an invitation twice after a 503 that followed a done resend | Reload the list after a 503 | Claude | – | M6 | Test | M6 | F2:58; HO-B:45 | handed over, receiver silent |
| C-88 | M3b (D6-SPEC-3) | The rule about phones in the test is decided and shown to the candidate | Founder answer, then text | Founder | – | "with M4 or M6"; must go to the summary's deferred list | Text in both languages | founder, with M4 or M6 | HO-B:44; F3:69 | open, receivers silent; plan §3.2 names a phone rule, no source says which |
| C-89 | M3b | A withdrawal leads to deletion within 30 days, `recorded` to `done` | AT-M7-03 | Claude | – | M7, real stores M8 | Test and receipt | M7 | SPEC-B:102, 620 | accepted by M7 (S7:50, 71) |
| C-90 | M3b | Deletion goes by the R2 prefix of the session and covers the new storage keys and the early photo copy | M7 | Claude | – | M7 | Scan | M7 | F1:14; P2:59-62; SPEC-B:85 | accepted by M7 (S7:156-157) |
| C-91 | M3b (B-35) | Consent IP and retention tags | M7 | Claude | – | M7 | Tests | M7 | SPEC-B:110 | accepted by M7 (S7:59, 183) |
| C-92 | M3b (RE-DB-3) | A withdrawal recorded with the wrong stage label does no harm | M7 "reads the session's own state" | Claude | – | M7 | Test | M7 | F1:50 | handed over, receiver silent (S7 does not mention the label) |
| C-93 | M3b | Read rights and code paths left over after the revokes are removed | Migration | Claude | – | – | pgTAP | "lead, M3b FIX or M7" | F0:91-92 | open; M7 silent; "Low" |
| C-94 | M3b (W3-LOW-1) | The edge's list of recordings says whose recording it is | Name the start's stream in the list | Claude | – | M3b FIX | Test | M3b FIX | F3:110; HO-B:46 | open, Low, accepted until then |
| C-95 | M3b | Two overlapping tries of one withdrawal never leave the lobby record at "refused" | Code and test | Claude | – | M3b FIX | commit | M3b FIX or M6 | HO-B:43 | apparently done: `59a80dc1` on the M3b tip, with a test (handoff not updated) |
| C-96 | M3b | Races are proved with the real gateway and jobs code, not only with hand-written SQL | Concurrency tests | Claude | – | Wave 1 | Races green | streams D2, D3 | F0:103, 105; SPEC-B:246 | done: 17 two-connection pairs, 130 rounds (F1:45), two pairs with the api's own statement (F1:52) |
| C-97 | M3b | Band against withdrawal at the same moment | Race test | Claude | – | – | – | accepted | F0:104 | accepted, not raced |
| C-98 | M3b (F-M3b-11) | A mistaken "under 18" can be put right: a new invitation, in another drive | Tell recruiters; founder may widen the index | Founder | – | – | Help text | accepted default | SPEC-B:231, 627 | open as an operator instruction; the founder answer keeps the index |
| C-99 | M3b (B-42) | The invitation tells of the practice test | Template version 3 | Claude | – | practice page | migration | lead | P1:34; P3:81 | done: `20261223110000_m3b_invite_practice.sql`, Hindi still a draft (C-48) |
| C-100 | M3b (P11, REV-5) | The scratchpad's chain leaf is salted before anything writes one | Code and test | Claude | – | before D1 | Test | lead | F0:67; P1:18 | done in the code: `packages/shared/src/session-chain.ts`:204, 228 (every event without a line is salted) |
| C-101 | M3b | The key-rotation wait is 18,060 s wherever a two-hour test with 100 % extra time can run | Runbook and script | Claude | – | M3b on `main` | `candidate-key-new.test.mjs` | lead | SPEC-B:89, 635; KEYS:58 | done on `m3b/integration`; the runbook on `main` still says 10,860 s |
| C-102 | M3b | The residency sentence for candidates and customers is true (object storage is not pinned to India) | Counsel and sub-processor list | Counsel, founder | – | M7 / M8 | Text approved | counsel | F0:113; SPEC-B:85 | accepted in part by M7 (S7:308 list of processors); the notice sentence is open |

**Counts (102 rows, by the owner that acts next).** M8: 17 (C-01 to 04, 07, 08, 10, 40, 45, 47 to 50, 65 to 68; three of them are founder or outside work) · M3b, its test phase, review or fix round: 23, nine of them done (C-18 to 21, 23 to 25, 54 to 63, 94 to 96, 99 to 101) · first M3b staging deploy, lead: 4 (C-51 to 53, 64) · M3a staging dispatch: 3, one done (C-05, 09, 37) · M4: 7, one closed (C-13, 41, 43, 78 to 81) · M5: 6 (C-72 to 77) · M6: 9 (C-14, 15, 42, 44, 82, 84 to 87) · M7: 7 (C-11, 16, 17, 89 to 92) · founder answer or people: 8 (C-26 to 29, 71, 88, 98, 102) · M3a itself: 2, one done (C-30, 36) · M2's email gate: 1 (C-70) · nobody or unclear: 13 (C-06, 12, 22, 31 to 35, 38, 39, 69, 83, 93) · disputed: 1 (C-46) · accepted without work: 1 (C-97).

## 2. Search log

Matching lines (`grep -ciE`) per file group. G1 = M3a summary and review · G2 = HANDOFF, HANDOFF-M3A, HANDOFF-M3A-B2, HANDOFF-M3B · G3 = `m3a-*.md` in progress · G4 = `m3b-*.md`, wave briefs, wave 0 drafts · G5 = the two specs · G6 = `docs/infra`, `docs/adr` · G7 = LOG, FOUNDER-QUEUE, SESSION-PLAN, build-notes (m1i, all milestones) · G8 = notes of the sibling session.

| pattern | G1 | G2 | G3 | G4 | G5 | G6 | G7 | G8 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `deferred gate` | 1 | 1 | 0 | 1 | 4 | 0 | 8 | 0 |
| `defer` | 7 | 3 | 0 | 4 | 26 | 1 | 23 | 0 |
| `M8` | 13 | 6 | 2 | 11 | 12 | 8 | 39 | 0 |
| `before any real` | 5 | 0 | 1 | 1 | 2 | 1 | 3 | 0 |
| `real candidate` | 7 | 2 | 0 | 3 | 3 | 1 | 6 | 0 |
| `before the beta` | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |
| `closed beta` | 0 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| `later milestone` | 0 | 0 | 0 | 0 | 0 | 1 | 2 | 0 |
| `owner` | 5 | 3 | 7 | 28 | 33 | 5 | 35 | 1 |
| `known gap` | 0 | 0 | 0 | 0 | 0 | 0 | 5 | 0 |
| `accepted` | 7 | 2 | 8 | 15 | 41 | 62 | 27 | 0 |
| `not met` | 0 | 0 | 0 | 0 | 0 | 0 | 2 | 0 |
| `not measured` | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 1 |
| `not proven` | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 0 |
| `not run` | 7 | 0 | 2 | 2 | 0 | 1 | 5 | 0 |
| `still open` | 4 | 0 | 0 | 1 | 3 | 1 | 3 | 0 |
| `residual` | 0 | 0 | 2 | 0 | 4 | 2 | 7 | 0 |
| `manual` | 0 | 0 | 0 | 0 | 1 | 0 | 4 | 0 |
| `by hand` | 1 | 0 | 0 | 1 | 1 | 3 | 4 | 2 |
| `real device` | 4 | 0 | 0 | 3 | 2 | 0 | 2 | 0 |
| `phone` | 0 | 8 | 0 | 14 | 15 | 0 | 15 | 3 |
| `NVDA` | 0 | 0 | 0 | 0 | 4 | 0 | 1 | 0 |
| `TalkBack` | 0 | 0 | 0 | 0 | 4 | 0 | 3 | 0 |
| `production` | 1 | 2 | 0 | 1 | 6 | 7 | 10 | 3 |
| `prod ` | 1 | 0 | 0 | 0 | 0 | 1 | 12 | 0 |
| `TODO` | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| `until` | 4 | 5 | 11 | 29 | 49 | 22 | 69 | 1 |
| `F-M3[ab]-` | 21 | 9 | 9 | 13 | 70 | 5 | 22 | 1 |
| `DC-M3` | 4 | 6 | 8 | 7 | 32 | 8 | 3 | 1 |
| `AT-M3[ab]-` | 41 | 7 | 9 | 21 | 190 | 1 | 5 | 11 |
| `K-[0-9]` | 0 | 0 | 0 | 0 | 16 | 0 | 2 | 0 |
| `deploy order` | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 0 |
| `owed` | 1 | 3 | 6 | 15 | 27 | 13 | 45 | 4 |
| `unproven` | 0 | 0 | 0 | 1 | 1 | 1 | 1 | 0 |
| `not checked` | 0 | 0 | 7 | 2 | 0 | 0 | 1 | 1 |
| `not verified` | 2 | 0 | 1 | 0 | 1 | 0 | 0 | 0 |
| `runbook` | 5 | 1 | 5 | 5 | 6 | 1 | 2 | 0 |
| `alert` | 3 | 1 | 3 | 6 | 3 | 5 | 5 | 0 |
| `counsel` | 0 | 2 | 0 | 3 | 3 | 2 | 8 | 0 |
| `provisional` | 0 | 0 | 0 | 1 | 3 | 0 | 3 | 0 |
| `before M8` | 1 | 3 | 0 | 2 | 4 | 0 | 9 | 0 |
| `OPEN-M3` | 2 | 1 | 0 | 1 | 20 | 1 | 0 | 0 |

`owed` also matches "followed" and "allowed"; `phone` also matches phone numbers.

**Read in full:** SUM-A, REV-A, HO-B, HO-M, HANDOFF.md (m3b), HANDOFF-M3A, HANDOFF-M3A-B2, F0 to F3, P1 to P3, FA1, FA2, FA4, `m3a-wave0-preflight`, `m3a-wave1-preflight`, `m3a-wave1-notes`, SPEC-A, REC, KEYS, ADR-027 (to line 57), 031, 032, `build-order.md`, COV, the notes of the sibling session. SPEC-B in full but for lines 151 to 185 (a changelog of older findings; its last rows were seen). **By pattern only:** `m3a-wave2-preflight`, `m3a-wave2-brief-c4`, the wave briefs, wave 0 drafts, `environments.md` (partly cut in the output), other ADRs, LOG, FOUNDER-QUEUE, SESSION-PLAN, build-notes, S4 to S7, 4P, 5P, the audit. The D1 to M2 reviews in the copy were not searched for M3 items.

## 3. Load-test facts

### 3.1 Exact texts
- **AT-M3a-27** (SPEC-A:499): "**Exit: small-scale load test recorded** | MEASURE **STAGING** `scripts/load/m3a-sessions.mjs` (in-house, Node `fetch`; synthetic `@loadsim.test` invitations via the M2 path on a published ≥ 10× pool version): 2,000 sessions start over 10 min, a batch every 10 s and items for 30 min, then submit; start p50/p95/p99, ack p95 (target < 300 ms within India), errors per code, mirror lag, Postgres connections per config; `test-results/m3a-load.json` and the summary. Needs F-M3a-3, F-M3a-4". It must also report "link-pool queueing and 503s per route" (SPEC-A:152; ADR-031:74).
- **Its deferral** (SPEC-A:510): "The M8 load test covers it, at 2,000 sessions as written here at the least; `scripts/load/m3a-sessions.mjs` is written there".
- **DC-M3a-3** (SPEC-A:431): "Cloudflare plan check (ADR-027): Workers Free daily request and Durable Object limits vs the AT-M3a-27 estimate (≈ 0.8 M edge requests plus DO requests per run); reported (F-M3a-3). **Result (2026-12-11, estimate against Cloudflare’s published limits): Workers Free is too small.** 2,000 sessions × 30 min with a batch every 10 s ≈ 210 edge and ≈ 210 Durable Object requests per session, so ≈ 0.42 M of each per run against 100,000 a day of each on Free. SQLite-backed objects are tighter still: a batch writes ≈ 8 rows (events, answer state, rate, meta, alarm, chain), ≈ 1,500 per session, ≈ 3 M per run against 100,000 rows written a day, so Free carries only about **70 half-hour sessions a day**. Workers Paid (5 USD a month, 10 M requests, 1 M Durable Object requests and 50 M rows included) carries the run at about the base price. The per-batch row count is read from the code, not measured."
- No source gives an estimate for storage size, queue messages or R2 operations. The next tables are read from the code.

### 3.2 The pace in AT-M3a-27 is not the pace of the app
| Fact | Value | Where |
| --- | --- | --- |
| Outbox sends every | 2 s while anything is queued, at least 250 ms apart, ≤ 100 events, ≤ 60,000 bytes | `apps/candidate/src/test/outbox.ts`:50-58, 665 |
| Heartbeat | 10 s, fixed in the contract | `packages/shared/src/contracts-candidate.ts`:318; `workers/edge/src/session-core.ts`:1359 |
| Batches a minute | 6 when idle, up to 30 while typing (derived) | – |
| Half-hour session | 180 batches idle, up to 900 while typing, against 180 in the estimate (derived) | – |
| Rows for a writer | up to about 7,200 at 8 rows a batch, against 1,500 (derived, not measured) | – |
| Batches a second, 2,000 sessions | 200 at 10 s, up to 1,000 at 2 s (derived) | – |
| Batches a second, 20,000 sessions | 2,000 at 10 s, up to 10,000 at 2 s (derived); plan target "5k event batches/s sustained, 15k burst; acknowledgement p95 <300 ms within India" | `docs/plan.md`:587 |
The estimate also predates M3b: voice pieces, notes, diary, status and withdrawal routes are not in it, nor M4's stills and tickets, nor M6's object alarm every 40 s for 20,000 sessions (S6:646).

### 3.3 Transport and storage
- Plain HTTP requests; no WebSocket and no hibernation API in the product. The candidate app forbids WebSocket by a guard (`apps/candidate/src/candidate-guards.test.ts`:114); no `acceptWebSocket` in `workers/`. No polling in the test: time and state come back in each ack. After a withdrawal that could not be confirmed the page asks again after 3, 6, 12, 30 s (`help/WithdrawDialog.tsx`:22).
- One Durable Object per session and one per invitation, SQLite-backed (`workers/edge/wrangler.jsonc`:58-64). One alarm slot per session object (SPEC-A:254).
- Retry of the app offline: 1, 2, 4, 8, then every 10 s (`outbox.ts`:57); request timeout 30 s (`api.ts`:760).
- Body limits: events 64 KiB, photo 512,000 bytes, voice piece 262,144, network check 65,536, lobby 4 KiB (`workers/edge/src/http.ts`:23-29). Package ≤ 256 KB (v1), 5 MiB (v2) (`session-core.ts`:156; `session-core-v2.ts`:28).
- Caps per session: 50,000 stored events, 20 MB (`session-core.ts`:169-170). Heartbeats are thinned to one stored per 5 s after a burst of 12 (:177-178).
- CPU of the chain per 100-event batch: 2.1 ms (20 characters), 3.4 ms (500), 31 ms (10,000 in each event); "the worst case needs the Paid plan’s 30 s"; wall time on one desktop (SPEC-A:432).
- R2 writes at the end of a session: `final.json`, `events.ndjson`, `chain.ndjson`, `mirror.json`, and `scratchpad.json` when there are notes (`session-core.ts`:3037-3046). A session on hold rewrites chain, events and `suspend.json`, at most once a minute (:3147-3153, :196). Start photo: working copy, pinned copy, delete (`routes-photo.ts`:78; `routes-session.ts`:200). Voice: one part per 5 s, then read again, joined into one object, parts deleted (SPEC-B:94): about 20 writes for a 90 s answer (derived).
- Queue messages per session: one at the start, one at each section close, one at a hold and at most one a minute for its tail, one final (SPEC-A:68, 281-282).

### 3.4 Limits a load test meets
| Limit | Value | Scope | Where |
| --- | --- | --- | --- |
| `LINK_LIMITER` | 1,000 per 10 s, then 429 with `Retry-After: 10`; fails closed with 503 | per route (resolve, otp request, otp verify) and Cloudflare location; **never per IP, link or org** | `workers/edge/wrangler.jsonc`:112-118; ADR-032:10-14, 31 |
| Sizing behind it | 20k drive, last 5 min of the lobby: 67 resolves/s; one location with 60 %: 400 per 10 s; × 2.5 | – | SPEC-A:75; ADR-032:31-33 |
| Link calls in the api | 8 in flight per isolate, 30 s each at most, else 503 | isolate | `services/api/src/modules/candidate/candidate-rpc.ts`:91, 98 |
| Unknown link cached | 300 s | location | `workers/edge/src/link-cache.ts`:16 |
| One-time codes | 3 per 10 min, resend after 30 s, valid 10 min, 5 wrong then 15 min lock | invitation | `workers/edge/src/otp-core.ts`:26-32 |
| Lobby steps | age, notice, consent, photo, accommodations, extra time 10/min; start 6/min; withdraw 6/min; netcheck 3 per 10 min; 3 photo uploads | invitation | `otp-core.ts`:33-48; `lobby-core.ts`:29-30 |
| Portal | status and slots 10/min, reschedule and withdraw 6/min | invitation | `otp-core.ts`:55-60 |
| Session | events 5/s; items 60/min; attach, submit, buffer key, withdraw 6/min; images and voice 240/min | session | `session-core.ts`:181-193 |
| Voice | piece every 5 s, ≤ 4 bodies at once in the object, recording ≤ 5 MiB, late upload 900 s | session | `voice-policy.ts`:17-22; `session-voice-desk.ts`:51 |
| Recruiter library reads | 60/min | user | `services/api/wrangler.jsonc`:98-103 |
| Token life | lobby 1,800 s (drive 5,460 s), portal 1,800 s, session ≤ 18,000 s; start at most 60 s after its grant | – | `candidate/token.ts`:12-22; `session-core.ts`:301 |
| Per org | no request limit on the candidate path was found | – | – |

One generator in one location is itself held to 1,000 calls per 10 s on each link route; 20,000 logins from one location need at least 200 s per route (derived).

### 3.5 Database, queues, sweep
- Nine Hyperdrive configs, `origin_connection_limit` 5 each, at most 45 connections, caching off (ADR-031:41, 59-75; `scripts/lib/hyperdrive.mjs`:100). A tenth is the last on the Free plan and M7 wants it (S7:299).
- The start waits for two api transactions, `sessionGrant` and `sessionStarted` (SPEC-A:69), "About 2 x 20k Postgres writes in the start minute" (`M2-summary.md`:126). Derived: 667 transactions a second through the 5 connections of `api_login`, 7.5 ms each at the most.
- Mirror queue: batch 10, 15 retries of 30, 60, 120, 240, 480, 600 … s (6,930 s, about 115 min), then the dead-letter queue; no `max_concurrency` set (`workers/jobs/wrangler.jsonc`:142-146; `queue/consumer.ts`:76-87; SPEC-A:78).
- Mail queue: batch 50, 7 retries, `max_concurrency` 1, 4 at a time; "needs Workers Paid for real sends (Free: 50 subrequests, 10 ms CPU)" (:159-168); claim 500 a minute (`scheduler/claim-stage.ts`:26); 5.23 mails a second measured (BN:679). Drafting and member queues: batch 1, 5 retries.
- Cron every minute (:171). Sweep: 50 rows a run over all three stages together (`queue/sweep.ts`:22; SQL `limit`, `20261222120000_m3b_candidate.sql`:2449-2528), marks every 10 sessions, a marked row waits 3 h. Derived: at most 50 rows a minute, so 2,000 lost finals need 40 min or more, 20,000 need 6.7 h or more.
- The sweep lists a session 15 min + 60 s + 30 min of credit + 900 s of voice settling after its deadline (same file:2460-2477): about 61 minutes with M3b, 46 minutes on M3a (REC:17).
- Object to queue: 5 s, 15 s, 60 s, then every 5 min for 24 h (`session-core.ts`:158-160).
- Extra time: 500 requests a transaction, 10 transactions a tick; 25 reminders a tick (`extra-time-sla/job.ts`:23-29).
- Measured in the outage test: after 30 min without Postgres the results landed 339 s and 155 s after recovery, two candidates only (REV-A:56).

### 3.6 Start window and lobby
Slot: capacity 1 to 20,000; start window default 15 min (5 to 30); lobby opens default 30 min before (15 to 60) (`specs/m2-scheduling-invites.md`:41, 232). The code is entered in the lobby; the start needs none. Credit policy `conn-v1`: pause after 120 s, 1,800 s and 3 resumes at the most, tail 900 s (SPEC-A:84).

### 3.7 Getting codes and links for synthetic candidates
The staging outbox keeps 200 entries per org and lists 50 (`services/api/src/modules/outbox/outbox-store.ts`:71-72), so a run with one org loses codes that are not read in time. The load-sim adapter drops the mail (`M2-summary.md`:134). The script needs its own way to a code: undecided.

## 4. Operator duties

| Duty | When | Source |
| --- | --- | --- |
| Set the two Sentry alerts, send test notifications, note the date | Once per environment, before any real drive | REC:35-43 |
| Look at the size of `trace-session-mirror-dlq-<env>`: no consumer, messages expire | Every day with a drive, until M7 | REC:74-76 |
| `sweep.mirror_missing`: check R2, the queue and `session.mirror_failed`; wait 15 min; else a developer acts, "no tool yet" | On `SessionStrandedError` | REC:49-61 |
| `sweep.mirror_invalid` / `_mismatch`: "do not edit or delete" the R2 file | On that event | REC:56-58 |
| "never delete or migrate the `SessionDO` namespace, which holds the complete copy" | Always | REC:60-61 |
| "Never set the invitation to `started` by hand." Decide nothing about the candidate from a missing result; send a new invitation | Stranded start | REC:62, 80-82 |
| Withdrawal the api refused for good (`withdrawal.unrecorded`): the lobby stays closed, the app says "pending"; an operator finishes it; look for a consent again before closing. **No steps are written.** Manual SQL is not allowed or described anywhere | On that log line | P1:101; F1:88, 179 |
| Alerts to set up: `withdrawal.unrecorded`, `session.voice_lost` (edge logs), `extra_time.reminder_not_sent` (jobs log, warn), many codes for one invitation, `session.mirror_failed` | M8 | P2:67; F1:36; F2:15; REC:30 |
| Grievance contact for every org before the first M3b deploy, else publishing answers 422 `notice_contact_missing` | First staging deploy; each new org | HO-B:41; F1:48 |
| Order of the first M3b deploy: "app, then edge, then api" (CI does the opposite, section 6) | First staging deploy | HO-B:47 |
| Apply the M3b migrations "in a quiet window with a `lock_timeout`" | First staging deploy | F0:89 |
| Planned key rotation: list first, then the key; list check; wait **18,060 s** once M3b is live (10,860 s before); no drive running | Each rotation | KEYS:41-62 |
| Exposed key: `[old, new]`, new key, `[new]` at once with `RELOGIN_AMNESTY_UNTIL` ≤ 3 h; never list an exposed key again; set the amnesty back to 0 | Emergency | KEYS:64-100 |
| Run `candidate-key-probe.mjs` "after every staging deploy, every rollback … and every key change"; one real candidate login is the final proof | Each deploy | KEYS:28-31 |
| Prefer a new deploy of an older commit to a dashboard rollback | Rollback | KEYS:113-115 |
| Publish tests again that are pinned to notice version 1, and voice tests from before M5 | Before real candidates | HO-B:40; P2:44 |
| A new invitation in **another drive** after a mistaken "under 18" | On request | SPEC-B:627 |
| Dispatch `e2e-local` by hand on the head of a pull request until M3b is on `main` | Each merge | HO-M:52; F1:178 |
| Use a new Hyperdrive config only after a plan check: 9 of 10 are taken | New login | ADR-031:67 |
| Tests on the shared database only through `scripts/test-rls.mjs` (an incident with five runs is recorded) | Always | F1:95-96 |

## 5. Items the plan or build order places after M8
| Item | Later phase | Line |
| --- | --- | --- |
| External accessibility audit (ABH-25) | Phase 2 | `docs/plan.md`:198 "External audit before launch (Phase 2)"; `build-order.md` rule 6 |
| TalkBack (needs phone mode) | Phase 2 | `build-order.md` rule 6; BN:394. The confirmation of Q58 is "Open" (BN:392) |
| Phone mode, low-data mode, more languages, parental consent | Phase 2 | SPEC-B:121; `docs/plan.md`:105, 199, 513-514 |
| Video answers | Phase 2 | ADR-012; `docs/plan.md`:154 |
| Lockdown | Phase 3 | ADR-024; SPEC-B:121 |
| External penetration test (ABH-75) | M13 | REV-A:140 "still required before paid pilots"; `build-order.md` M13 |
| Client workspaces, second camera, overturn dashboard | M11, M12 | `build-order.md` |
NVDA is **not** in this list: see the next section.

## 6. Documents that disagree
1. **NVDA.** SPEC-B:40, 108, 609 put "NVDA, TalkBack and the external audit" into Phase 2 and cite rule 6 and Q58. Rule 6 and Q58 (BN:394) name only the audit and TalkBack, and BN:226 wants "NVDA as a recorded manual checklist". By rule 6 NVDA is due by M8.
2. **Order of the first M3b deploy.** HO-B:47 "app, then edge, then api". CI deploys api, jobs, edge, then the pages (`ci.yml`:344-412), and `workers/edge/wrangler.jsonc`:10 asks for the same order. P1:78 merges jobs, api, edge because "the jobs accept the new messages … before the edge sends any, and the edge needs D2's grant fields". The handoff's order does not mention the jobs Worker, and the workflow cannot carry it out.
3. **Load estimate.** "≈ 0.8 M edge requests" (SPEC-A:431, FQ:33) against 0.42 M in the result of the same line; "a batch every 10 s" against 2 s in the app (section 3.2).
4. **Size of the load test.** SPEC-A:510 "at 2,000 sessions … at the least"; build order M8 and plan §12 want 20,000 at once.
5. **F-M3a-4.** Done on 2026-12-23 (FQ:135, `main` `b87dc941`); still open in SUM-A:112, 125, 139, HO-M:37, SPEC-A:520, the queue copy on `m3b/integration` and the comment in `services/api/wrangler.jsonc`:8-9.
6. **Link pool size.** 2 connections (SPEC-A E24:420), 3 (SPEC-A:152), 5 (SPEC-A:162, ADR-031:69). Five wins.
7. **Limit of the link routes.** README of the ADRs and ADR-032 decision 1 say 300, amendment 1 and the config 1,000. 1,000 wins.
8. **Closed page.** 1 minute (founder's example, code) against 2 minutes (recommendation, P3:67). Open question to the founder.
9. **Key rotation wait.** 10,860 s on `main`, 18,060 s on `m3b/integration` (KEYS:58).
10. **Local store purge.** 4 h (SPEC-A:149) and 6 h (SPEC-B:89, code). 6 h wins.
11. **HO-B:43** still lists the overlapping withdrawal tries as open; the newer commit `59a80dc1` fixes them.
12. **"The alert `withdrawal.unrecorded`"** (P1:101, F1:88) is a log line of a Worker without an error reporter (REC:32). No alert exists.
13. **AT-M3a-15** says a 2-minute test (SPEC-A:487); ruling B4-1 makes it 5 minutes.
14. **Spec §15 and handoff of M3b** list different sets of deferred items: spec §15 has 8 lines, HO-B:35-47 has 11 rows, most of them others.

## 7. Unowned or receiver-silent
**No owner in any source:** C-06 (link cache on staging) · C-12 (lost tail after a hold) · C-31 (killed browser, real devices) · C-32 (locks and sweep on large tables) · C-33 (sweep in an outage, accepted) · C-34 (background tab against the 120 s limit) · C-35 (audit row of the under-18 block) · C-38 (changed address on Pages) · C-39 (database fault at the start, audit A-019) · C-69 (other browsers) · C-83 (late-recording labels) · C-22 has a trigger ("before the first rotation") but no milestone.
**Handed over, receiver silent:** C-79 (help windows as context, M4) · C-82 in part (retake context, M6) · C-83 (M6) · C-87 (resend after 503, M6) · C-88 (phone rule, M4 or M6) · C-92 (stage label, M7) · C-93 (left-over rights, M7) · C-65 and C-66 (runbook and alerts: M8 is named, M7's runbook list does not have them) · C-36 (rule 9 question, was for M3a).
**Audit rows about this code that no M3a, M3b or later document names:** A-010/A-013 (exemption in a catalog check), A-016 (staging outbox has no expiry), A-019, A-025 (log guard; M3a and M3b extended the tests without naming it), A-041, A-043. A-020 is answered by the sweep marks (SPEC-A:187), A-048 by M3b's voice answers, A-018 and A-003 by M4, A-044 by M7; A-046 is C-36, A-047 is C-98.
