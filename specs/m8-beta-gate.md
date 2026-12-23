# Spec — M8 · Closed-beta gate

- **Revision 1 (2026-12-24, docs-only M8 SPEC chat, branch `m8/spec`, base `trace/main` = `b87dc941`).** Status: draft, before the first reviews.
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
`m6/spec` `243bfd94`, `m7/spec` `4fccaa53`; prep on `m4/prep`, `m5/prep`. Public pages: listed in each part with their date.

## 1. Scope
**Build order:** "ABH-81 20k-concurrent load test · DR restore drill · full security pass (`claude-security` plugin scan + `trace-milestone-review` at max depth) · accessibility pass · incident runbook tabletop." Hardening, **no new features**.
**Exit gate:** "plan §12 targets met for capacity, ingest, autosave, timer and reports on the load test; RPO/RTO proven in a drill; every deferred gate from M0a–M7 passes, except those rule 6 assigns to a
later phase; zero open Critical/High findings; review PASS → closed beta can start with real candidates."
**What M8 may build:** fixes of rows in the register, tools for operators and tests, the release and production path, alerts. **Not in M8:** SMS and WhatsApp adapters, Excel invitations (F-M8-4) · a speech adapter, unless F-M8-7 says
so · anything of M9 to M13 · the external penetration test (M13) and accessibility audit (Phase 2).

## 2. Lead decisions
| # | Decision | Why |
| --- | --- | --- |
| M8-1 | **One owner for each postponed check**, and evidence as a file or a run id. "Done" without evidence is open | build-order rule 6; about 100 rows had no owner |
| M8-2 | **The load test runs on staging, with the plans, sizes and settings production will have.** Production sees only synthetic smoke before the gate | a spending stop or a fault of the test must not reach production; no stand-in may exist there |
| M8-3 | In-house load generator on rented computers in Mumbai, ADR-044 | `m8-load-test.md` §6 |
| M8-4 | The first load work is **L2 and L3 with the settings**, not the big run: by arithmetic today's database settings cannot start 20,000 people in 60 s | `m8-load-test.md` §2 |
| M8-5 | Releases: readers first, a switch for versions, tolerant reading only of answers, ADR-046 | `m8-release.md` §2 |
| M8-6 | Edge alerts over a queue; Worker logs without personal data kept for one year, ADR-045 | `m8-operations.md` §3 |
| M8-7 | **A freeze before L4.** The commit of L4 is the release candidate. A later change of the test path, a stage of the jobs, a migration or a limit repeats L4 or L6; any other change repeats L2 | a proof belongs to one version |
| M8-8 | The order is fixes → staging whole → settings → freeze → load, drills, passes → production → review → founder's yes | nothing is measured twice |
| M8-9 | Every founder choice of §8 has a dated answer **before** the review. An unanswered row counts with the strict reading of the plan, so it blocks | rules and targets are not lowered by silence |
| M8-10 | A finding is written neutrally in this public repository, its detail goes to the supervisor until the fix is live | repo rule |

## 3. Conflicts between sources
| # | Conflict | Resolution |
| --- | --- | --- |
| K-1 | "No new features" against adapters, Excel files and tools handed to M8 | tools and fixes yes, features no: F-M8-4, F-M8-7 |
| K-2 | Load test: M3a "at the least 2,000", M8 20,000, plan §12 also 50,000 over the platform | all three are runs; 50,000 is F-M8-2 |
| K-3 | AT-M3a-27 sends every 10 s, the app every 2 s while typing | L2 runs both |
| K-4 | Study of 500 sessions: plan §6 "before pilots end", specs M4 and M5 "M8", rule 6 does not name it | F-M8-6 |
| K-5 | NVDA: M3b spec "Phase 2"; rule 6 excepts only the external audit and TalkBack | due at M8 (R-60) |
| K-6 | External accessibility audit: plan §5 "Phase 2", §12 a launch criterion | rule 6; its confirmation by the founder is still missing: F-M8-11 |
| K-7 | M1-REV-3 (Medium) was put at M10, rule 6 does not name it | fixed in M8 (R-44) |
| K-8 | Recovery time: plan 4 h, ABH-80 and plan-conflicts #16 2 h | 2 h |
| K-9 | M7 day-one check wants counsel "before code"; build order wants counsel for M8 | counsel starts now (`m8-people.md` §4) |
| K-10 | `ci.yml` deploys api, jobs, edge, apps; the M3b handoff says app, edge, api; the M4 table needs all directions at once | `m8-release.md` §5 for M8 and later; until then synthetic data |
| K-11 | M7 refunds an attempt that is "still `needs_attention` after 7 days"; in a beta graded by people that is normal work | sentence for M7 in the register, §7 |
| K-12 | Plan §10.1 names 24 h and 72 h; the CERT-In directions in force ask for 6 h and 180 days of logs | the stricter one, after counsel (P-3) |
| K-13 | "Results do not blend" and a release that corrects wrong results | a correction is a new version with a notice; never silent (tabletop case 5) |

## 4. Entry conditions
M8 BUILD 1 starts when: M3b to M7 are on `main` with `m<N>-reviewed` tags, no open Medium without an M8 owner · one design partner has signed (plan-conflicts #14) · the register was repeated on the merged documents (AT-M8-R1) ·
F-M8-1 is answered. **Everything in `m8-people.md` §4 "Now" should have begun long before.** Work that needs none of this may begin earlier if a lead is free: the load generator (stream L), `check-register`, the texts of the runbooks.

**Day-one checks (BUILD 1, results recorded here)**
| # | Check | Otherwise |
| --- | --- | --- |
| DC-M8-1 | Plans, sizes and prices of `m8-load-test.md` §8 read again | new sum to the founder |
| DC-M8-2 | Round trips of a start, rows for a batch, time of each stage, counted on staging with 50 people | §2 and §7 of the load part corrected |
| DC-M8-3 | Where our session objects really live (their own answer, 100 objects from India) | sentence of F-M8-3 |
| DC-M8-4 | The four open questions of `m8-release.md` §8 on staging | rules V-8, V-10 |
| DC-M8-5 | Do database logins keep their passwords after a restore; how long does an empty restore take | drill steps |
| DC-M8-6 | Direct database address against the pooler through Hyperdrive | ADR-031 amendment |
| DC-M8-7 | `claude-security` plugin installed and able to run | founder installs it; without it no PASS |
| DC-M8-8 | A call of the alert service rings on the founder's phone in India | other service |

## 5. Order of work
```
 fixes (S, D) ─┐
 generator (L) ─┤→ staging whole (R) → L2, L3, settings → FREEZE → L4–L7 twice ─┐
 alerts, tools (O) ┘                    drill 1                      drill 2, 3   ├→ production, rehearsal → REVIEW → FIX → REVIEW → founder's yes
 release path (R)                       a11y, security reviews → fixes  tabletop ─┘
```

## 6. Streams, files, chats
| Stream | Owns | Writer | Reviews |
| --- | --- | --- | --- |
| **L** load | `scripts/load/**`, `docs/milestones/M8-evidence/load/**`, ADR-044 | Opus | spec, security |
| **O** operations | `scripts/ops/**` (new files), `docs/runbooks/**`, `workers/jobs/src/{ops-alerts,log-store}/**`, `workers/edge/src/{ops-alert,redeliver}*.ts`, ADR-045 | Opus | spec, security |
| **S** fixes and security | `services/api/src/**`, `workers/jobs/src/{messaging,members,drafting,queue}/**`, `apps/recruiter/src/bank/import/**`, `.gitleaks.toml`, attack tests | Opus | spec, security, database where SQL |
| **D** database | `supabase/**`, `packages/db-types/**` | **lead only** | database, security |
| **R** release and production | `.github/**`, `scripts/{check-*,compat-e2e*,scan-*}`, wrangler files, `apps/*/public/**`, `apps/candidate/src/{api,main}*`, `apps/recruiter/src/api/**`, `packages/vendors/src/messaging-*`, ADR-046 | Opus | spec, security |
| **U** devices, accessibility | `e2e/tests/m8-*`, styles and marks in `apps/candidate/src/**` except R's files, checklists | Sonnet writer, Opus review | spec |
Lead-only files: `packages/shared/**`, lockfile, root scripts, `workers/edge/src/{index,rpc,session-*}.ts`. At most 3 writers and 3 reviewers at once; the local stack belongs to one lead at a time.

| Chat | Work | Done when |
| --- | --- | --- |
| **BUILD 1** | entry check, register again, day-one checks; lead: migrations of D; writers S and L | rows of register §3 (database, api) and §4 closed or in review; generator passes L0, L1 locally |
| **BUILD 2** | writers R and O | release path, compat run, alerts, redelivery, maintenance mode merged; production files ready, nothing created |
| **BUILD 3** | staging whole (R-53), mail (R-55), L2, L3, settings; drill 1. Beside it: writer U | L2 green, settings fixed, first drill page |
| **BUILD 4** | security steps 1 to 3 and 9 with fresh reviewers; accessibility; fixes | no open Medium or higher |
| **BUILD 5** | freeze; L4 to L7 twice, clean-up; drills 2 and 3; alerts; tabletop | evidence folder complete |
| **BUILD 6** | production with the founder, rehearsal, wipe; security steps 4, 5, 7, 8 on the final commit; summary | AT-M8-V09, R10 to R15 |
| **REVIEW** | fresh chat, `trace-milestone-review` at full depth, every Gate row opened | `docs/reviews/M8.md` |
| **FIX**, second **REVIEW** | each finding with a test; repeats by M8-7 | clean PASS |
| **CLOSE** | founder's yes, switch, tag `m8-reviewed`, first drive (§7.4) | |
BUILD 3 to 6 need the founder on some evenings: steps ✋ of `m8-production.md`, two drills, one tabletop, one night alert.

## 7. The gate
### 7.1 Exit checklist
Evidence lies in `docs/milestones/M8-evidence/` (numbers, ids, times; no names, no secrets).
| # | Condition | Evidence |
| --- | --- | --- |
| G-1 | Load targets L-T1, L-T3 to L-T12, two green runs on the release candidate | `load/*.json`, report |
| G-2 | Recovery ≤ 2 min lost, ≤ 2 h, twice; deletions replayed; daily copy opened | drill pages |
| G-3 | Alert under 2 min, three times; every alert fired once | table of times |
| G-4 | No personal data in logs | scan output |
| G-5 | Register: every Gate row closed with evidence; every Choice row answered by the founder with a date and done accordingly | `check-register` green |
| G-6 | Security: list complete, no open Critical, High or Medium, attack tests in CI | `security.md` |
| G-7 | Accessibility: AA met, NVDA in both languages | records |
| G-8 | Tabletop passed, runbooks corrected | `tabletop.md` |
| G-9 | A release and a rollback with running tests; rehearsal on production | AT-M8-V08, V09 |
| G-10 | Production set up, separate, checked; empty of test data | R-65 to R-68 |
| G-11 | People: counsel's written answers, Hindi approved, partner signed, bank filled to the agreed size, mailbox, officer, second person | dated list |
| G-12 | `pnpm verify` green in CI, full browser run green on staging, on the release commit | run ids |
| G-13 | `docs/milestones/M8-summary.md`: what the product does **not** prove yet, in plain words | file |

### 7.2 What PASS means
**PASS** = G-1 to G-13 with evidence, nothing NOT RUN, no open finding of Medium or higher, and a review by a chat that built nothing. "Pass with conditions" does not exist here (build-order rule 3). A choice of the founder changes what a row
asks for; it is written beside the row, and the review checks that nothing else was softened. **PASS does not start the beta: the founder's explicit yes does**, given after reading G-13. The report also says: this
is no penetration test; that comes before paid pilots.

### 7.3 What stops the beta again
A person sees data of another · a rejection on integrity without the way of rule 4 · a lost answer · a recovery or alert that did not work when needed · any Critical or High. Then: no new invitations, running tests
finish, incident runbook. New real drives only after a fix, a review of it and the founder's yes.

### 7.4 The first drives
Proposal, F-M8-14: Trace's own people first, then at most 50, 200, 500 and 2,000 for each drive. Each step needs a look at the drive before: lost answers, false alarms, support questions, hours of grading and review, replies within 5
working days, cost, open dead letters. One page for each drive, without names.

## 8. Questions for the founder
Plain words. "If you say nothing" is what counts until you answer; where the plan sets a target, silence never lowers it. Costs before tax.
| Row | Question | Why it matters | Recommendation | If you say nothing | Cost, waiting time |
| --- | --- | --- | --- | --- | --- |
| **F-M8-1** | May we spend money for M8 and the beta: paid plans at Cloudflare and Supabase, the alert service that phones you, and the load test? | The free plans stop after about 70 tests a day, keep no usable backup and cannot phone you. Nothing of M8 can be proven on them | Yes: up to **500 USD once** for the tests, and about **175 to 300 USD a month**. A limit of your choice for machine grading, for example 2,000 rupees a day | Nothing is bought, M8 does not start | as stated; minutes to switch on |
| **F-M8-2** | Must we also test 50,000 people at once over all customers? | The plan says so. The beta will have a few hundred | Move it to the second load test before paid pilots (M13). 20,000 stays | It is tested in M8 | about 100 to 200 USD more, one more evening |
| **F-M8-3** | While somebody writes a test, the answers are stored in **Singapore** for that time, because Cloudflare has no place for this in India. The database is in Mumbai. Is that acceptable if we say it openly? | The plan and the notice speak only of Mumbai and "Asia-Pacific" files. A wrong sentence about data is worse than the fact | Yes, and write it into the notice and the contract; counsel reads it. The other way is rebuilding the heart of the test on another system | The gate stays closed: we do not publish a sentence we know to be incomplete | text: none. Rebuilding: months |
| **F-M8-4** | Is **e-mail alone** enough for the beta, without SMS, WhatsApp and Excel lists (CSV lists work)? | The plan wants all three at the start. Registration takes weeks, and M8 must not build new features | Yes; start the registration when the first partner needs it. Candidates without e-mail cannot be invited | M8 cannot pass until they exist | registration about 5,900 rupees, 2 to 3 weeks |
| **F-M8-5** | Who grades written answers in the beta: **a person**, or the machine after 300 answers were graded by people as a yardstick? | Without the yardstick the system refuses the machine with real people, rightly. 50 people with 4 such answers are about 10 hours of reading [est] | Begin with people in small drives; collect the 300 answers from the study and the first drives (with consent); switch the machine on when it passes | The machine must pass the yardstick before the beta | 30 to 40 hours of graders; the answers must exist first |
| **F-M8-6** | May the study with 500 test sessions finish **before paid pilots** instead of before the beta? | Until then typing patterns, faces and similarity are shown as information and raise nothing. Nobody is treated worse without it | Yes. That is also what the plan's section 6 says. Start it when M4 runs on staging | It must be finished before the beta | 6 to 10 weeks [est], payment for 500 people |
| **F-M8-7** | Shall the beta have **spoken answers**, and who turns them into text? No vendor is chosen and nobody has the job to connect one | For call-centre jobs speech matters most. Without a vendor a person must listen to every answer; the product can do that | Beta with spoken answers, graded by people who listen; choose the vendor now and connect it as a small work package of its own before pilots | A vendor must be connected and measured before the beta | about 35 rupees an hour of speech; 2 to 4 weeks for the contract [est] |
| **F-M8-8** | How many checked questions must exist: about **600** for both jobs, or **250 for one** job? | Without questions there is no test. This may take longer than the rest of the code | Start with one job, 250; the other 350 during the beta | 600 | 4 to 8 weeks [est]; ask for offers |
| **F-M8-9** | Shall we keep a **second copy** of recordings, pictures and answer files in another place? | They have one place today. A mistake of ours or the loss of the account would destroy them. A second copy also means a second place to delete from | For the beta: protect the one place against deleting, no second copy, and say so. Decide again before pilots | The plan's "nothing accepted is lost" must be met: a second copy is built | small in money; about one work package |
| **F-M8-10** | Is the beta **free** for the first customers? | Real payment needs your tax number, an accountant and a live payment account | Yes, free; credits are counted, no money moves | Payment must work for real before the beta | about a week for the accounts |
| **F-M8-11** | Do you confirm the two exceptions of the build order: the outside accessibility audit in Phase 2, and the check of question difficulty in M10? (open since October, Q58) | Both cannot be done before the beta: one is a company's job, the other needs thousands of answers | Yes to both. We test with a screen reader ourselves before the beta | Both would block the beta | none |
| **F-M8-12** | Who answers the phone when you sleep, fly or are ill? | A test at 9 in the morning with 200 people cannot wait. This person must be able to stop a drive and tell the customer; no technical work | One trusted person, only in the hours of booked drives; no drives at other times | Drives only when you are awake and reachable; the product then has no person in reserve, and the review will name it | an evening to explain |
| **F-M8-13** | Only if the test shows it: when 20,000 people finish in the same minute, results may take some minutes instead of 30 seconds. Accept that, or pay for a larger database on such days? | The plan says 30 seconds without exception | Wait for the measurement; then I bring you the two numbers | 30 seconds stay | the larger size: some 10 USD a day |
| **F-M8-14** | Shall the first drives grow in steps: own people, 50, 200, 500, 2,000? | A mistake then meets few people | Yes, with your yes for each step | Steps as written | – |
| **F-M8-15** | May we open the separate accounts for production and move `tracehiring.tech` there? You decided the separate accounts in October; the move of the name is new | Our own address works only in the account that holds the name. During the move the demo page and mail records need care | Yes, at the beginning of BUILD 6; a second cheap name for staging | Not before you say yes | 10 to 15 USD a year for the second name; the move takes up to some days |
| **F-M8-16** | The plan promises people without a camera a check by a person, "a woman on request". Who does that in the beta? | The product lets them go on without a camera and tells nobody to call | The employer does it at the next interview; the notice says so | We must find and train somebody | – |
**Older questions that must be answered before the gate** (already in the queue): may somebody who first said "I am an adult" still correct it to "under 18" (2026-10-18, rule 9) · the
one-year rule and the legal hold (F-M7-1, F-M7-14, counsel) · whether the patterns against tricks aimed at the grader stay public (F-M5-4; recommendation: yes for the beta).

## 9. Risks
| Risk | Sign | Answer |
| --- | --- | --- |
| People's work is later than the code | no partner, writer or counsel by the end of M5 | `m8-people.md` §4 now; report in every handoff |
| M8 grows into a second build phase | more than the 86 rows, features among them | only rows of the register; everything else to the founder |
| The hot path needs another design to start 20,000 in 60 s | L3 bends early even with 60 connections and a large database | next step on paper: one transaction for a start, then the start recorded through the queue after the object has begun. It touches rule 9 and the window check, so it needs a spec of its own and a review |
| Costs run away | alerts at 50 and 80 % | stop rules, one shared stop file |
| A fix after the freeze | | M8-7 |
| Provider's 2 minutes are not kept | drill shows 2:10 | founder row; own replication is dearer and larger work |

## 10. Acceptance tests
Load AT-M8-L01 to L14 · register AT-M8-R1 to R3 · production AT-M8-R10 to R15 · operations AT-M8-O01 to O09, S01 to S03, U01, U02 · releases AT-M8-V01 to V09. Each stands in its part. Fixes of the register: one test for each
row, named in the pull request and in `check-register`.

## 11. Findings of the reviews → place
Filled after the first reviews.
