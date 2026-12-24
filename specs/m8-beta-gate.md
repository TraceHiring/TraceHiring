# Spec — M8 · Closed-beta gate

- **Revision 1 (2026-12-24, docs-only M8 SPEC chat, branch `m8/spec`, base `trace/main` = `b87dc941`).** Status: superseded by revision 2.
- **Revision 2 (2026-12-24, same chat).** Applies the three first reviews of `41fa2dc7` (spec-reviewer **SR-n**, security-reviewer **SEC-n**, database-reviewer **DB-n**; all BLOCK); §11 maps findings to places. Status: superseded by revision 3.
- **Revision 3 (2026-12-24, same chat).** Applies the confirming re-review of `335b8658` (one fresh reviewer for all three sides, BLOCK: 1 Blocking, 4 High; **RR-n**). Status: superseded by revision 4.
- **Revision 4 (2026-12-24, same chat).** Records the founder's answers of 2026-12-24 (§8.1) and what they change. **Not reviewed again.**
- M4 to M7 are specs, M3b is in its test phase. Everything about them comes from their documents on 2026-12-23 and is **re-derived from the merged code in M8 BUILD 1**.
- **New** marks what does not exist yet. **[est]** marks our own arithmetic or experience, not a measurement.

| Part | File |
| --- | --- |
| 1 Register of deferred gates | `specs/m8-register.md`, working papers `docs/progress/m8-spec/rows-a.md` to `rows-d.md` |
| 2 Load test | `specs/m8-load-test.md` |
| 3, 4 Recovery, alerts, incidents, security, accessibility | `specs/m8-operations.md` |
| 3 Releases that a running test survives | `specs/m8-release.md` |
| 5 Production | `specs/m8-production.md` |
| 6 Work of people | `specs/m8-people.md` |
| 7 Decisions, streams, chats, gate, founder rows | this file |

## 0. Sources and precedence
CLAUDE.md rules 1–9 > founder answers (`docs/build-notes.md` §0 and `docs/progress/FOUNDER-QUEUE.md`, read at `trace/m1/integration` = `8f6b6791`) > `docs/plan-conflicts.md` (#11 to #16) > ADRs >
`docs/plan.md` (§5, §8.2, §9 to §12) > `docs/build-order.md` (M8, rules 3, 4, 6). Specs: M0a to M3b on `main` and `trace/m3b/integration` (`9e9bfa93`), M4 to M7 on `m4/spec` `7a151027`, `m5/spec` `8f0ed7bf`,
`m6/spec` `243bfd94`, `m7/spec` `4fccaa53` and revision 4 `dde97b19` (read for what changed); prep on `m4/prep`, `m5/prep`. Public pages: listed in each part with their date.

## 1. Scope
**Build order:** "ABH-81 20k-concurrent load test · DR restore drill · full security pass (`claude-security` plugin scan + `trace-milestone-review` at max depth) · accessibility pass · incident runbook tabletop." Hardening, **no new features**.
**Exit gate:** "plan §12 targets met for capacity, ingest, autosave, timer and reports on the load test; RPO/RTO proven in a drill; every deferred gate from M0a–M7 passes, except those rule 6 assigns to a
later phase; zero open Critical/High findings; review PASS → closed beta can start with real candidates."
**What M8 may build:** fixes of rows in the register, tools for operators and tests, the release and production path, alerts. **Not in M8:** SMS and WhatsApp adapters, Excel invitations (F-M8-4) · a speech adapter (F-M8-7: a small package of its own before paid pilots)
· anything of M9 to M13 · the external penetration test (M13) and accessibility audit (Phase 2).

## 2. Lead decisions
| # | Decision | Why |
| --- | --- | --- |
| M8-1 | **One owner for each postponed check**, and evidence as a file or a run id. "Done" without evidence is open | build-order rule 6; about 100 rows had no owner |
| M8-2 | **The load test runs on staging, with the plans, sizes and settings production will have.** Production sees only synthetic smoke before the gate | a spending stop or a fault of the test must not reach production; no stand-in may exist there |
| M8-3 | In-house load generator on rented computers in Mumbai, ADR-044 | `m8-load-test.md` §6 |
| M8-4 | The first load work is **L2 and L3 with the settings**, not the big run: by arithmetic today's database settings cannot start 20,000 people in 60 s | `m8-load-test.md` §2 |
| M8-5 | Releases: readers first, a switch for versions, tolerant reading only of answers, ADR-046 | `m8-release.md` §2 |
| M8-6 | Edge alerts over a queue; a **safety journal** outside the database for consents, withdrawals, under-18 answers and revoked rights, ADR-045. A longer log store only after F-M8-17 | `m8-operations.md` §2.3, §3 |
| M8-7 | **A freeze before L4.** The commit of L4 is the release candidate. A later change of the test path, a stage of the jobs, a migration or a limit repeats L4 and L6; any other change of product code repeats L2. **A change of model, prompt, grader adapter or a rubric of Trace repeats the calibration (R-75), as plan §7.1 says.** Documents, runbooks and settings of production alone repeat nothing | a proof belongs to one version |
| M8-8 | The order is fixes → staging whole → settings → **security reviews, plugin scan, accessibility and their fixes** → freeze → load, drills, tabletop → production → short security pass on the final commit → review → founder's yes | a late fix would repeat the load test |
| M8-9 | Every founder choice of §8 has a dated answer **before** the review. An unanswered row counts with the strict reading of the plan, so it blocks | rules and targets are not lowered by silence |
| M8-10 | A finding is written neutrally in this public repository, its detail goes to the supervisor until the fix is live | repo rule |

## 3. Conflicts between sources
| # | Conflict | Resolution |
| --- | --- | --- |
| K-1 | "No new features" against adapters, Excel files and tools handed to M8 | tools and fixes yes, features no: F-M8-4, F-M8-7 |
| K-2 | Load test: M3a "at the least 2,000", M8 20,000, plan §12 also 50,000 over the platform | 2,000 and 20,000 are runs of M8; 50,000 moved to M13 (founder, 2026-12-24, F-M8-2) |
| K-3 | AT-M3a-27 sends every 10 s, the app every 2 s while typing | L2 runs both |
| K-4 | Study of 500 sessions: plan §6 "before pilots end", specs M4 and M5 "M8", rule 6 does not name it | before paid customers (founder, 2026-12-24, F-M8-6) |
| K-5 | NVDA: M3b spec "Phase 2"; rule 6 excepts only the external audit and TalkBack | M8, before the first real candidate (founder, 2026-12-24; R-60) |
| K-6 | External accessibility audit: plan §5 "Phase 2", §12 a launch criterion | rule 6; its confirmation by the founder is still missing: F-M8-11 |
| K-7 | M1-REV-3 (Medium) was put at M10, rule 6 does not name it | fixed in M8 (R-44) |
| K-8 | Recovery time: plan 4 h, ABH-80 and plan-conflicts #16 2 h | 2 h |
| K-9 | M7 day-one check wants counsel "before code"; build order wants counsel for M8 | counsel starts now (`m8-people.md` §4) |
| K-10 | `ci.yml` deploys api, jobs, edge, apps; the M3b handoff says app, edge, api; the M4 table needs all directions at once | `m8-release.md` §5 for M8 and later; until then synthetic data |
| K-11 | The first M7 text refunded an attempt that waits 7 days for its result; in a beta graded by people that is normal work | settled in M7 revision 4: no refund while a person grades (F-M7-22) |
| K-12 | Plan §10.1 names 24 h and 72 h; the CERT-In directions in force ask for 6 h and 180 days of logs; the default of F-M7-1 (still open) builds no such store | 6 h goes into the runbook now; the logs are F-M8-17, with counsel (P-3) |
| K-13 | "Results do not blend" and a release that corrects wrong results | a correction is a new version with a notice; never silent (tabletop case 5) |

## 4. Entry conditions
M8 BUILD 1 starts when: M3b to M7 are on `main` with `m<N>-reviewed` tags, no open Medium without an M8 owner · one design partner has signed (plan-conflicts #14) ·
F-M8-1 is answered in full (the budget is, §8.1; the private place and the daily limit are not). BUILD 1 begins by repeating the register on the merged documents (AT-M8-R1). **Everything in `m8-people.md` §4 "Now" should have begun long before.** Work that needs none of this may begin earlier if a lead is free: the load generator (stream L), `check-register`, the texts of the runbooks.

**Day-one checks (BUILD 1, results recorded here)**
| # | Check | Otherwise |
| --- | --- | --- |
| DC-M8-1 | Plans, sizes and prices of `m8-load-test.md` §8 read again | new sum to the founder |
| DC-M8-2 | Round trips of a start, rows for a batch, time of each stage, counted on staging with 50 people | §2 and §7 of the load part corrected |
| DC-M8-3 | Where our session objects really live (their own answer, 100 objects from India) | sentence of F-M8-3 |
| DC-M8-4 | The four open questions of `m8-release.md` §8 on staging | rules V-8, V-10 |
| DC-M8-5 | Do database logins keep their passwords after a restore; how long does an empty restore take | drill steps |
| DC-M8-6 | Direct database address or pooler through Hyperdrive: which one gives 60 connections to one login. **Decided before L3** | ADR-031 amendment |
| DC-M8-7 | `claude-security` plugin installed and able to run | founder installs it; without it no PASS |
| DC-M8-8 | A call of the alert service rings on the founder's phone in India | other service |
| DC-M8-9 | Which switch closes the Data API so that it stays closed through a restore. In the same hour: the Linear lines of ABH-80, 81, 82, 89 and 91, compared with this spec | another lock outside the database; new rows |
| DC-M8-10 | Does `lock_timeout` inside a file hold under the command that applies migrations | set it on the login |

## 5. Order of work
```
 people, from now on: expert → questions and rubrics → 300 written answers → two graders each; AWS steps for Claude
 fixes (S, D), generator (L) → release path (R), journal, alerts, tools (O) → staging whole, mail, L1–L3, settings, drill 1
   → security reviews, scan, accessibility (S, U) and their fixes; CALIBRATION of Claude passed → FREEZE → L1, L2, L4–L7 twice, drills 2 and 3, tabletop, clean-up
   → production, rehearsal, wipe → short security pass on the final commit → REVIEW → FIX → REVIEW → founder's yes
```

## 6. Streams, files, chats
| Stream | Owns | Writer | Reviews |
| --- | --- | --- | --- |
| **L** load | `scripts/load/**`, ADR-044 | Opus | spec, security |
| **O** operations | `scripts/ops/**` but the three files of R; `docs/runbooks/**`; `docs/infra/**`; **new** folders `workers/jobs/src/{ops-alerts,ops-jobs,closed-mode}/**`, `workers/edge/src/ops/**`, `services/api/src/modules/{closed-mode,journal}/**`; ADR-045 | Opus | spec, security, database for the restore |
| **S** fixes, attack tests | `services/api/src/**` but O's folders; `packages/vendors/**` but the mail files; `workers/jobs/src/**` but O's folders and the lead's files; `apps/recruiter/src/bank/import/**`; `.gitleaks.toml` | Opus | spec, security, database where SQL |
| **D** database | `supabase/**`, `packages/db-types/**` | **lead only** | database, security |
| **R** release and production | `.github/**`; `scripts/{check-*,compat-e2e*,scan-*}`; `scripts/ops/{release-switch,release-preflight,auth-settings-check}.mjs`; wrangler files; `apps/*/public/**`; `apps/candidate/src/{api,main}*`; `apps/recruiter/src/api/**`; `packages/vendors/src/messaging-*`; ADR-046 | Opus | spec, security |
| **U** devices, accessibility | `e2e/tests/m8-*`; `apps/candidate/src/**` and `apps/recruiter/src/**` but the files of R and S; checklists | Sonnet writer, Opus review | spec |
**Lead only:** `packages/shared/**`, lockfile, root scripts, `workers/edge/src/*.ts` (R-08, R-44 and the lobby mark are small lead commits before the writers start; **all calls into the journal, in edge, api and jobs, are added by the lead after O's module is merged**), `workers/jobs/src/{index,app}.ts`, `workers/jobs/src/queue/{wiring,handlers}.ts`,
`services/api/src/index.ts`. O writes a switch as its own module; the lead puts the one call into the entry files. At most 3 writers and 3 reviewers at once; the local stack belongs to one lead at a time.

| Chat | Work | Done when |
| --- | --- | --- |
| **BUILD 1** | entry check; AT-M8-R1; day-one checks; lead: migrations of D, small edge commits; writers S and L | register §3 (database, api) and §4 closed or in review; AT-M8-L01 to L05; L0 |
| **BUILD 2** | writers R and O | release path, compat run, journal, closed mode, alerts, redelivery, restore tool merged; production files ready, nothing created |
| **BUILD 3** | staging whole (R-53), mail (R-55, L15), L1, L2, L3, settings; drill 1. First trial of Claude on staging with answers that are not part of the 300. Beside it: writer U | L2 green, settings fixed, first drill page |
| **BUILD 4** | security steps 1 to 6, 8 and 9; accessibility; all fixes; the calibration run and the attacks on the real model (R-75), the speed of real grades (R-13) | no open Medium or higher; calibration passed |
| **BUILD 5** | freeze; L1, L2, L4 to L7, the gate runs twice; drills 2 and 3; alerts; tabletop; clean-up | evidence complete |
| **BUILD 6** | production with the founder, rehearsal, wipe; security steps 2, 4, 5 and 7 on the final commit; summary | AT-M8-V09, R10 to R15 |
| **REVIEW** | fresh chat, `trace-milestone-review` at full depth, every Gate row opened | `docs/reviews/M8.md` |
| **FIX**, second **REVIEW** | each finding with a test; repeats by M8-7 | clean PASS |
| **CLOSE** | founder's yes, switch, tag `m8-reviewed`, first drive (§7.4) | |
BUILD 3 to 6 need the founder on some evenings: steps ✋ of `m8-production.md`, two drills, one tabletop, one night alert.

## 7. The gate
### 7.1 Exit checklist
Raw evidence lies in the private place of F-M8-1. `docs/milestones/M8-summary.md` holds pass or fail, date, commit and run id for each line, and no times of drives, names or open weaknesses.
| # | Condition | Evidence |
| --- | --- | --- |
| G-1 | Load targets L-T1 to L-T17, two green runs on the release candidate. Without L-T2: moved to M13 by the founder on 2026-12-24 (F-M8-2) | `load/*.json`, report |
| G-2 | Recovery ≤ 2 min lost, ≤ 2 h, twice; everybody of the gap in the right state; daily copy opened; backups end in time | drill pages |
| G-3 | Alert under 2 min, three times; every alert fired once | table of times |
| G-4 | No personal data in logs | scan output |
| G-5 | Register: every Gate row closed with evidence; every Choice row answered by the founder with a date and done accordingly | `check-register` green |
| G-6 | Security: list complete, no open Critical, High or Medium, attack tests in CI | `security.md` |
| G-7 | Accessibility: AA met, NVDA in both languages | records |
| G-8 | Tabletop passed, runbooks corrected | `tabletop.md` |
| G-9 | A release and a rollback with running tests; rehearsal on production | AT-M8-V08, V09 |
| G-10 | Production set up, separate, checked; empty of test data | R-65 to R-68 |
| G-11 | People: counsel's written answers and the DPDP check repeated in the last week (ABH-82), Hindi approved, partner signed, bank with 250 checked questions for one job (F-M8-8), rubrics approved by the expert, mailbox, officer, second person as F-M8-12 says | dated list |
| G-12 | `pnpm verify` green in CI, full browser run green on staging, on the release commit | run ids |
| G-13 | `docs/milestones/M8-summary.md`: what the product does **not** prove yet, in plain words | file |
| G-14 | **Grading (F-M8-5, F-M8-7).** Written: Claude's configuration of the release commit passed its calibration on at least 300 written answers graded by people, for the rubrics of the job, with no share under 85 % within 10 points (R-75); AWS steps done, attacks on the real model fail. Spoken: a person listens and grades, from the held item to the finished score, on staging (R-77). The notice says both | calibration run id, record of the attacks, run id |

### 7.2 What PASS means
**PASS** = G-1 to G-14 with evidence, nothing NOT RUN, no open finding of Medium or higher, and a review by a chat that built nothing. "Pass with conditions" does not exist here (build-order rule 3). A choice of the founder changes what a row
asks for; it is written beside the row, and the review checks that nothing else was softened. **PASS does not start the beta: the founder's explicit yes does**, given after reading G-13. The report also says: this
is no penetration test; that comes before paid pilots.

### 7.3 What stops the beta again
A person sees data of another · a rejection on integrity without the way of rule 4 · a lost answer · a recovery or alert that did not work when needed · any Critical or High. Then: no new invitations, running tests
finish, incident runbook. New real drives only after a fix, a review of it and the founder's yes.

### 7.4 The first drives
Founder, 2026-12-24 (F-M8-14): Trace's own people first, then at most 50, 200, 500 and 2,000 for each drive, with the founder's yes for each step. Each step needs a look at the drive before: lost answers, false alarms, support questions, hours of grading and review, replies within 5
working days, cost, open dead letters. One page for each drive, without names. Every flag of these drives is looked at by a person, because the study comes later (F-M8-6).

**Listening sets the pace.** No score is complete before a person has graded the spoken answers of **everybody**, not only of the shortlisted. At about 5 minutes for a person's two answers [est]: 50 people 4 hours, 200 people
17, 500 people 42, 2,000 people **about 170 hours**. The partner names the graders before a drive is booked, and the real minutes of the first drive replace this estimate. From 500 people on this is the first thing to ask before the yes; a connected speech vendor (F-M8-7) removes it.

## 8. Questions for the founder
Plain words. "If you say nothing" is what counts until you answer; where the plan sets a target, silence never lowers it. Costs before tax. The table of §8.2 is the text as it was before the answers; **§8.1 is what counts.**

### 8.1 Answers of the founder, 2026-12-24
Given by multiple choice in the supervisor's chat, on a summary in plain words, not on this text; passed on to this chat by the supervisor; also in build-notes §0. What must exist before the first candidate, in order: `m8-people.md` §4.1. The messages to counsel, Hindi reader, question writer and partner: "we will do it later".
| Row | Answer | What it changes |
| --- | --- | --- |
| F-M8-1 | **Budget: yes in principle; ask before each purchase** | Each purchase gets its own question with the sum. With F-M8-2 the tests cost up to 500 USD. **Not asked:** the private place for evidence, and the daily limit for machine grading, which Claude now needs from the first drive on. Both before BUILD 1 |
| F-M8-2 | The 50,000 test comes later, in M13 | L8, L-T2 and AT-M8-L16 leave M8 (R-03). 20,000 stays |
| F-M8-3 | Storage outside India during a test is acceptable **if the notice says so and counsel has read it** | Two conditions of the gate (R-84). The place is still to be measured (DC-M8-3); if it is another one, the sentence changes and counsel reads it again |
| F-M8-4 | E-mail only | R-79 waits for the first partner who needs more |
| **F-M8-5** | **Claude grades the written answers from day one; people grade the spoken ones.** Not what was recommended; confirmed by a second question | 300 written answers graded by people and a passed calibration become conditions of the gate (G-14, R-13, R-75). They cannot come from the study or the first drives any more, so they are written for this purpose (`m8-people.md` P-7). The expert, hired by the founder, grades them (a second grader is our proposal, not decided); this and the AWS steps go to the top of the waiting list |
| F-M8-6 | The study of 500 sessions before paid customers | R-78 leaves the gate, with everything the row names |
| F-M8-7 | Spoken answers in the beta, people listen and grade; choose a vendor meanwhile | R-77; hours of listening in §7.4; the adapter is a package of its own before pilots |
| F-M8-8 | 250 checked questions for one job first | R-72, `m8-people.md` §3. **Which job is not said yet**: the first partner decides it, and the expert needs it first |
| F-M8-10 | The beta is free of charge | R-57 waits for the first paying customer |
| F-M8-12 | One trusted person on the phone, in the hours of booked drives | the person must be named before the gate (P-13) |
| F-M8-14 | Drives in steps: own people, 50, 200, 500, 2,000 | §7.4 |
| NVDA (K-5) | In M8, before the first real candidate | R-60 |

**Default, not asked.** These rows were not named to the founder. The column "If you say nothing" counts, and each must still be asked, because M8-9 wants a dated answer before the review:
| Row | What the default means until then |
| --- | --- |
| F-M8-9 | a second copy of recordings, pictures and files **is built**, about one work package. Ask before BUILD 2, so that it is not built for nothing |
| F-M8-11 | the outside accessibility audit and the difficulty check **block the beta**. The difficulty check needs thousands of answers, so with this default the gate cannot pass |
| F-M8-13 | 30 seconds stay; asked only if L6 misses |
| F-M8-15 | no production account and no move of the name; BUILD 6 cannot start |
| F-M8-16 | Trace must find and train somebody for people without a camera |
| F-M8-17 | nothing is built; the gate needs counsel's written word |
| F-M8-18 | the two promises count as not met; **the gate stays closed** |

### 8.2 The questions as they were asked
| Row | Question | Why it matters | Recommendation | If you say nothing | Cost, waiting time |
| --- | --- | --- | --- | --- | --- |
| **F-M8-1** | May we spend money for M8 and the beta: paid plans at Cloudflare and Supabase, the alert service that phones you, the load test? And which private place holds our evidence and drive times (for example a private repository)? | The free plans stop after about 70 tests a day, keep no usable backup and cannot phone you. Our main repository is public | Yes: for the tests up to **500 USD once if F-M8-2 is a yes, else up to 850 USD**; about **175 to 300 USD a month**; a limit of your choice for machine grading (for example 2,000 rupees a day); a second, private repository | Nothing is bought, M8 does not start | as stated; minutes to switch on |
| **F-M8-2** | Must we also test 50,000 people at once over all customers? | The plan says so. The beta will have a few hundred | Move it to the second load test before paid pilots (M13). 20,000 stays | It is tested in M8, twice | about 200 to 350 USD more, two more evenings |
| **F-M8-3** | Cloudflare keeps the answers of people in India mostly in **Singapore**, from the test until their data are deleted, because it has no place for this in India. The database is in Mumbai. Is that acceptable if we say it openly? | Our notice says nothing about places today, and the plan names only the database and the files | Yes, and write all places into the notice and the contract; counsel reads it. The other way is rebuilding the heart of the test on another system | The gate stays closed until the sentence is written and approved | text: none. Rebuilding: months |
| **F-M8-4** | Is **e-mail alone** enough for the beta, without SMS, WhatsApp and Excel lists (CSV lists work)? | The plan wants all three at the start. Registration takes weeks, and M8 must not build new features | Yes; start the registration when the first partner needs it. Candidates without e-mail cannot be invited | M8 cannot pass until they exist | registration about 5,900 rupees, 2 to 3 weeks |
| **F-M8-5** | Who grades written answers in the beta: **a person**, or the machine after 300 answers were graded by people as a yardstick? | Without the yardstick the system refuses the machine with real people, rightly. 50 people with 4 such answers are about 10 hours of reading [est] | Begin with people in small drives; collect the 300 answers from the study and the first drives (with consent); switch the machine on when it passes | The machine must pass the yardstick before the beta | 30 to 40 hours of graders; the answers must exist first |
| **F-M8-6** | May the study with 500 test sessions finish **before paid pilots** instead of before the beta? A yes also moves: the proof that our three active rules (blocked paste, typing by a program, text aimed at the grader) are right often enough, the comparison between groups of people ("no group flagged more than 1.25 times as often"), short clips in the interview pack, and the side-by-side view of similar answers | Typing patterns, faces and similarity only inform until then. But the three active rules do raise the band without this proof, as you accepted in December (F-M4-1); a person checks each one, and nobody is rejected without 72 hours and a second reviewer | Yes. The plan's section 6 says "before pilots end". Start when M4 runs on staging; look at every flag of the first drives by hand | It must be finished before the beta | 6 to 10 weeks [est], payment for 500 people |
| **F-M8-7** | Shall the beta have **spoken answers**, and who turns them into text? No vendor is chosen and nobody has the job to connect one | For call-centre jobs speech matters most. Without a vendor a person must listen to every answer; the product can do that | Beta with spoken answers, graded by people who listen; choose the vendor now and connect it as a small work package of its own before pilots | A vendor must be connected and measured before the beta | about 35 rupees an hour of speech; 2 to 4 weeks for the contract [est] |
| **F-M8-8** | How many checked questions must exist: about **600** for both jobs, or **250 for one** job? | Without questions there is no test. This may take longer than the rest of the code | Start with one job, 250; the other 350 during the beta | 600 | 4 to 8 weeks [est]; ask for offers |
| **F-M8-9** | Shall we keep a **second copy** of recordings, pictures and answer files in another place? | They have one place today. A mistake of ours or the loss of the account would destroy them. A second copy also means a second place to delete from | For the beta: protect the one place against deleting, no second copy, and say so. Decide again before pilots | The plan's "nothing accepted is lost" must be met: a second copy is built | small in money; about one work package |
| **F-M8-10** | Is the beta **free** for the first customers? | Real payment needs your tax number, an accountant and a live payment account | Yes, free; credits are counted, no money moves | Payment must work for real before the beta | about a week for the accounts |
| **F-M8-11** | Do you confirm the two exceptions of the build order: the outside accessibility audit in Phase 2, and the check of question difficulty in M10? (open since October, Q58) | Both cannot be done before the beta: one is a company's job, the other needs thousands of answers | Yes to both. We test with a screen reader ourselves before the beta | Both would block the beta | none |
| **F-M8-12** | Who answers the phone when you sleep, fly or are ill? | A test at 9 in the morning with 200 people cannot wait. This person must be able to stop a drive and tell the customer; no technical work | One trusted person, only in the hours of booked drives; no drives at other times | The gate stays closed: a second person is part of it | an evening to explain |
| **F-M8-13** | Only if the test shows it: when 20,000 people finish in the same minute, results may take some minutes instead of 30 seconds. Accept that, or pay for a larger database on such days? | The plan says 30 seconds without exception | Wait for the measurement; then I bring you the two numbers | 30 seconds stay | the larger size: some 10 USD a day |
| **F-M8-14** | Shall the first drives grow in steps: own people, 50, 200, 500, 2,000? | A mistake then meets few people | Yes, with your yes for each step | Steps as written | – |
| **F-M8-15** | May we open the separate accounts for production and move `tracehiring.tech` there? You decided the separate accounts in October; the move of the name is new | Our own address works only in the account that holds the name. During the move the demo page and mail records need care | Yes, at the beginning of BUILD 6; a second cheap name for staging | Not before you say yes | 10 to 15 USD a year for the second name; the move takes up to some days |
| **F-M8-16** | The plan promises people without a camera a check by a person, "a woman on request". Who does that in the beta? | The product lets them go on without a camera and tells nobody to call | The employer does it at the next interview; the notice says so | We must find and train somebody | – |
| **F-M8-17** | A rule of the Indian cyber authority (2022, in force) asks companies to keep computer logs for **180 days**; the new data law asks for one year from May 2027. Shall we keep our logs that long? They hold no names, but numbers that belong to a person | Today they vanish after 7 days. We also promise that a deletion reaches the logs, so the two pull against each other. The M7 plan builds no such store as its default; you were not asked about it in these words | Let counsel answer first (question 5 and 6). If yes: 180 days now, and the deletion receipt says that such numbers remain in the logs until then | Nothing is built. The gate needs counsel's written word that this is allowed | about one small work package; storage is cheap |
| **F-M8-18** | Two promises of the plan can only be measured with real customers: "available 99.9 % of a month, and 99.95 % during booked drives" and "a decision within 5 working days". May they be measured from the first drive on, instead of before the beta? | Before the beta there is no month and no real case to measure | Yes. At the gate we prove that both are measured and that somebody is warned | They count as not met, and the gate stays closed | none |
**Older questions that must be answered before the gate** (already in the queue; the same list stands in the register, §6): may somebody who first said "I am an adult" still correct it to "under 18" (2026-10-18, rule 9) · what happens after
a mistaken "under 18" (rule 9) · may an invitation file hold a date of birth (Q-M2-1; built: refused) · do the patterns against tricks aimed at the grader stay public (F-M5-4; recommendation: yes for the beta) · with counsel: the one-year rule and the legal hold (F-M7-1, F-M7-14).

## 9. Risks
| Risk | Sign | Answer |
| --- | --- | --- |
| **Claude misses the 85 %** in the calibration, or AWS refuses the access or the quota | first trial in BUILD 3; quota answer | The gate stays closed. Better rubrics or prompts are tuned on other answers than the 300, then a full new run. If it still misses: back to the founder with F-M8-5, people grade written answers too. The target is not lowered |
| People's work is later than the code | no partner, writer or counsel by the end of M5 | `m8-people.md` §4 now; report in every handoff |
| M8 grows into a second build phase | more than the 91 rows, features among them | only rows of the register; everything else to the founder |
| 30 s for results after a common deadline are out of reach | L6 with 60 connections and R2 read outside the transaction still above | F-M8-13 with two numbers |
| The hot path needs another design to start 20,000 in 60 s | L3 bends early even with 60 connections and a large database | next step on paper: one transaction for a start, then the start recorded through the queue after the object has begun. It touches rule 9 and the window check, so it needs a spec of its own and a review |
| Costs run away | alerts at 50 and 80 % | stop rules, one shared stop file |
| A fix after the freeze | | M8-7 |
| Provider's 2 minutes are not kept | drill shows 2:10 | founder row; own replication is dearer and larger work |

## 10. Acceptance tests
Load AT-M8-L01 to L05 and L10 to L17 · register AT-M8-R1 to R3 · production AT-M8-R10 to R15 · operations AT-M8-O01 to O11, S01 to S03, U01, U02 · releases AT-M8-V01 to V09. Each stands in its part. Fixes of the register: one test for each
row, named in the pull request and in `check-register`.

## 11. Findings of the reviews → place
First reviews of `41fa2dc7`, 2026-12-24.
| Finding | Place |
| --- | --- |
| SR-1, SEC-15 | operations §3 "Logs", F-M8-17, K-12, people §2 |
| SR-2, SR-8 | F-M8-6, register R-78, people P-8 |
| SR-3, SR-14 | load L-T2, L-T13, L15, L16; G-1 |
| SR-4, SR-5, SR-13 | load §1, §3, §4, §6.3; register R-10, R-11, R-16 |
| SR-6, DB-10 | load §9 "Clean-up"; register §7, sentence for M7 |
| SR-7 | F-M8-18; register R-15, R-28 |
| SR-9 | operations §2.1, AT-M8-O11; register R-87 |
| SR-10, SR-11, SR-12 | §2 M8-7, M8-8; §4, §5, §6 |
| SR-15, SR-16, SR-17, SR-18, SR-19, SR-22, SR-23, SR-24, SR-25 | register R-36, R-38, R-49, R-51, §6; F-M8-3, F-M8-5, F-M8-12, G-11, DC-M8-9; load L10; release §7 |
| SR-20 | load §7, §9 |
| SR-21, SEC-19 | operations §3 |
| SEC-1, DB-1 | operations §2.3 "Closed mode", §2.4 steps 2 and 13, AT-M8-O06 |
| SEC-2, DB-2, DB-3, DB-5 | operations §2.3 journal, §2.4 steps 7 and 10, AT-M8-O05, O09, O10 |
| SEC-3 | working papers and register (neutral since `0aaa2b0f`); detail with the supervisor |
| SEC-4 | operations §3 "Private things", §7.1, F-M8-1 |
| SEC-5, SEC-6, DB-8, DB-9, DB-13 | release V-6, V-7, V-9 to V-11, §6; DC-M8-10 |
| SEC-7, SEC-9, SEC-10, SEC-11, SEC-12, SEC-21 | production §1, §2, §3, §5; AT-M8-R11, R15 |
| SEC-8 | release §2, V-2, AT-M8-V03 |
| SEC-13 | operations §5, AT-M8-O04 |
| SEC-14 | operations §2.4 steps 3 and 6 |
| SEC-16 | F-M8-3, production §1, people §2 |
| SEC-17 | operations §6 step 2 |
| SEC-18 | load §6.4, §6.5 |
| SEC-20 | operations §4.1, people §2 |
| DB-4 | operations §2.4 step 8, AT-M8-O09 |
| DB-6, DB-7, DB-15 | load §2, §7, §8; DC-M8-6 |
| DB-11, DB-14 | operations §2.4 step 9; load L-T16 |
| DB-12 | operations §2.4 step 5, §5; production AT-M8-R14 |

Confirming re-review of `335b8658`, 2026-12-24.
| Finding | Place |
| --- | --- |
| RR-1 | operations §2.4 step 7, drill persons, AT-M8-O09 |
| RR-2, RR-3 | operations §2.3 journal (a state for each invitation, written by its object), tools, §2.4 step 9, AT-M8-O10 |
| RR-4 | production §1 GitHub, §2 step 4; people P-17 |
| RR-5, RR-6, RR-7 | F-M8-1, F-M8-2, F-M8-5, F-M8-6, F-M8-17; K-11, K-12; operations §3 "Logs"; load §7 |
| RR-8, RR-9, RR-10 | operations §2.3 closed mode, §2.4 steps 8 and 13, AT-M8-O06 |
| RR-11, RR-16 | release V-7, V-11 |
| RR-12 | load §9, AT-M8-L14 |
| RR-13 | operations §5 |
| RR-14 | §6 |
| RR-15 | register §7, sentence for M7 |
| RR-17 | register R-03, R-86; F-M8-18; load §9 |
| Public wording | register and working papers |
| NF-1, NF-2, NF-4 to NF-7 (check of revision 3) | operations §2.3, §2.4 steps 5, 7, 12, AT-M8-O09, O10 |
| NF-3 | production §1 GitHub |

**Spec approved by autopilot reviewers** (2026-12-24, revision 3, `m8/spec`). First reviews of `41fa2dc7`: spec-reviewer **BLOCK** (1 Blocking, 8 High), security-reviewer **BLOCK** (2 Blocking, 5 High), database-reviewer **BLOCK** (3 Blocking, 7 High) → revision 2 `335b8658`.
Confirming re-review by one fresh reviewer for all three sides: **BLOCK** (1 Blocking, 4 High) → revision 3 `280a1b95`: **PASS WITH FINDINGS** (3 High, 3 Medium, 1 Low) → `ff860ae6`: **PASS**, with one Low note that is written in by the commit that records this line. The reviews read text and code; nothing
was run, measured or tried on a server. Open at that time: all founder rows F-M8-1 to F-M8-18, the older questions of §8, DC-M8-1 to DC-M8-10, everything marked [est], and the legal points, which need counsel.

**Plan approved by the founder** on 2026-12-24, by multiple choice on a summary in plain words, not on the text (passed on by the supervisor). Revision 4 records the answers (§8.1) and was **not reviewed again**. Still open: the seven rows "default, not asked", the two unasked parts of F-M8-1, the job of F-M8-8, the older questions of §8.2,
DC-M8-1 to DC-M8-10, everything marked [est], and counsel.
