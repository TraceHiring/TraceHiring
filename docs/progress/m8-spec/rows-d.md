# M8 register, collected rows D: M4 to M7

> Collected on 2026-12-23 by a read-only helper and read by the M8 spec chat. Working paper: owner and decision are in `specs/m8-register.md`.
> Rows are written neutrally, because the repo is public. Text only; nothing was run.

Read on 2026-12-23 from the extracted copies. Short names: **m4** = `specs/m4-capture-integrity.md` (rev 3), **m5** = `specs/m5-scoring.md` (rev 3), **m6** = `specs/m6-report-review.md` (rev 5), **m7** = `specs/m7-compliance.md` (rev 3, with the correction of M7-9 from M6), **p4** = `docs/progress/m4-prep/*`, **p5** = `docs/progress/m5-prep/*`, **bo** = `docs/build-order.md`, **plan** = `docs/plan.md`, **FQ** = `FOUNDER-QUEUE.md`, **bn** = `docs/build-notes.md`, **pc** = `docs/plan-conflicts.md`.

**None of the four milestones is built.** Everything below is what the approved specs say, not what runs.
- "owner" = the owner the source names. "nobody" = no document I read gives this check an owner, or a spec narrowed it without a deferred-gate row. Where bo's M8 text covers it only in general words ("plan section 12 targets ... on the load test"), the owner is still "nobody" and the note says so.
- "[calc]" = my own arithmetic from the spec's numbers.

**Count: 95 rows.** By owner the source names: M8 or before M8 42; nobody 30; founder, study or operator, no milestone 8; a BUILD 1 day-one check 8; counsel or accountant 4; M11 2; disputed (Phase 2 / M8) 1.
By who does the work: founder and Claude 39; Claude 24; outside person needed 21; founder 11.
Owner "nobody": DG-M4-05, DG-M4-06, DG-M4-16, DG-M4-18, DG-M4-19, DG-M4-21, DG-M4-22, DG-M4-23, DG-M5-05, DG-M5-09, DG-M5-19, DG-M5-20, DG-M6-10, DG-M6-12, DG-M6-15, DG-M7-16, DG-M7-17, DG-M7-18, DG-M7-19, DG-M7-20, DG-M7-21, DG-M7-22, DG-X-01, DG-X-02, DG-X-03, DG-X-04, DG-X-07, DG-X-08, DG-X-10, DG-X-12.

---

## 1. Rows

`id | source milestone | what must be proved | how | who | needs | waits for | evidence that closes it | owner named by the source | source | note`

### 1.1 M4, capture and integrity

| id | source | what must be proved | how | who | needs | waits for | evidence that closes it | owner | source | note |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| DG-M4-01 | M4 | Each detector is right in at least 90 % of its hits and wrong in under 5 % of honest sessions, else it stays context | 500 or more labelled sessions, seven conditions (plan section 6) | founder runs it; outside people take part; Claude computes | consenting adults, study notice, devices, staging with M4, Workers Paid | M4 on staging (F-M4-11) | study report with id; a new `band_rule_versions` row whose `validation_ref` names it | "founder study; recorded at M8" | m4 section 14; F-M4-11; bo M4 | Proxy: AT-M4-04, 17 ("nothing unvalidated can raise"). Plan section 6 says "before **pilots end**": see 5.2, D-1. If the study does not pass by M8, M8 can only record "all stay context" |
| DG-M4-02 | M4 | Nonce and clock anomalies have no honest cause | chaos suite plus the study | founder, Claude | as 01 | as 01 | both rules validated by data, or a written decision to keep them context | study (no milestone) | m4 M4-9, section 5.4 | Plan section 6 calls both hard evidence |
| DG-M4-03 | M4 | Error rates do not differ between groups (skin tone, lighting, head covering, device) | split of the study results | founder, outside people | enough sessions per group; self-declared group data with consent | DG-M4-01 | split table in the study report | "M8 study, M11 per release" | m4 section 14 | m4 leaves out **gender, glasses and native language**, which plan sections 6 and 12 list; see DG-X-06 |
| DG-M4-04 | M4 | Event capture takes under 50 ms p99 on a real 4 GB laptop | AT-M4-11 repeated on the device, 10 min typing, face detection on | founder supplies it, Claude measures | one real 4 GB laptop | M4 BUILD 4 | recorded run with device name, browser, p99 | M8 | m4 section 14; F-M4-11 | The proxy throttles the CPU 6x; the memory flag "covers JavaScript only" (p4 preflight section 2) |
| DG-M4-05 | M4 | On a real weak device face detection drops to 1 fps and never blocks the test | same run as 04, read the sampling rate | founder, Claude | same laptop | as 04 | recorded sampling rate and long tasks | nobody | plan section 5 D row 2; m4 section 1.2 | Spec proves it only with a simulated slow worker (AT-M4-16); no deferred row |
| DG-M4-06 | M4 | A replay mismatch is hard evidence for a real test, not only in a fixture | validated rule on a shipped ruleset, or a written decision never to do it | founder decides after the study | study data; detail with the supervisor | DG-M4-01 | new ruleset version, or a dated decision | nobody | bo M4 exit gate; m4 section 1.2, M4-8, section 5.4 | Quietly narrowed clause: "proven with a fixture ruleset ... on `m4-v1` it is context only". Founder agreed for "before the study" (F-M4-1), so it needs a row |
| DG-M4-07 | M4 | The copied-typing-record rule is right often enough to switch on | study, or founder answer to F-M4-1 | founder | study data | DG-M4-01 and DG-M6-04 | validated row or decision | "study or F-M4-1" | m4 section 5.4 | M6-34 refuses `validated: true` for it until a comparison view exists |
| DG-M4-08 | M4 | The machine check of the last question (does the explanation fit the answer) is reliable | study with the real model | founder, Claude | AWS access, study sessions | ABH-87, DG-M4-01 | agreement figure in the study report | "M5 adapter, validation at M8" | m4 section 14 | M5's own deferred list (m5 section 13) does **not** name it: see 4, H-3. Until then always "not assessed" |
| DG-M4-09 | M4 | The number of speakers in a voice answer is counted correctly on real recordings | labelled two-speaker recordings through the real vendor | founder, Claude | speech vendor contract and adapter | ABH-86 | measured error on labelled files | "ABH-86, M8" | m4 section 14 | Fixture facts until then. The adapter has no builder: DG-M5-05 |
| DG-M4-10 | M4 | A blurred still or 10 s clip around a flag event works for real, from device to report | full run with a validated camera rule | Claude after the study | validated `second_face` or `face_absent` rule | DG-M4-01 | a session on staging with a clip in report and pack | "after the study, M8" (named by M6) | m4 M4-16, F-M4-3; m6 section 14 | Built and tested with a fixture ruleset; `m4-v1` uploads none, so beta reports have none |
| DG-M4-11 | M4 | A warm-up that was faked on purpose is noticed by comparing with other people | cohort check on real baselines | Claude | study data | DG-M4-01 | cohort rule with numbers from data | "study, M8" | m4 OPEN-M4-2, E17 | Second baseline in the same test is built. Changed baselines are a register item (plan section 11 no. 26) |
| DG-M4-12 | M4 | Whether signals and flags need monthly partitions | row counts and query times from the load test | Claude | load test | M8 load test | decision with numbers | M8 | m4 OPEN-M4-1 | Plan section 9.1 "partitioned by month at scale" |
| DG-M4-13 | M4 | Face detection and the picture check work in real Safari | DC-M4-2 page on an Apple device | founder | a Mac or an iPhone | M4 BUILD 1 | recorded result per browser | M8 (p4 only) | p4 preflight section 3 DC-M4-2, section 4 | m4 section 14 has no row; Playwright's WebKit "is not Safari" |
| DG-M4-14 | M4 | Indian input methods on real devices never look like cheating | DC-M4-6: Gboard Hindi, swipe, dictation, Windows Hindi, Google Input Tools | founder (phone, 20 min, one browser extension), Claude | the founder's phone over adb | M4 BUILD 1 | filled table of `inputType` values, new recorded logs | M4 BUILD 1 | m4 section 10; plan section 5 D row 1 | AT-M4-15 runs on **recorded** logs. If the phone run does not happen it becomes an unowned gate |
| DG-M4-15 | M4 | Picture checks and similarity stay inside the CPU allowance of the paid plan | CPU time per job in the Worker's metrics on staging | founder pays, Claude measures | Workers Paid (Free allows 10 ms) | F-M4-10, staging deploy | recorded CPU per job kind | founder gate F-M4-10 | m4 DC-M4-9 | "Local measurements only until decided" |
| DG-M4-16 | M4 | The band of a real session is ready under 30 s p95 after the last evidence, on the deployed system | AT-M4-35 on staging and inside the load test | Claude | staging, Workers Paid | M8 load test | p95 on staging, with the grader blocked | nobody | m4 AT-35 (MEASURE, local); plan section 12 "Reports" | m4 section 14 has no row. bo M8 covers "reports" in general words. m5 section 13 defers only the scoring half |
| DG-M4-17 | M4, M5 | The slow result on staging (72.1 s total, 25 s mirror, n = 4) is gone | time per stage on staging, mirror stage at most 12 round trips | Claude | staging dispatch | M4 S4, M5 T3 merged | per-stage times on staging | M8 ("M8 owner row stays") | m5 section 1.2, DC-M5-6; m4 section 4.3 (AT-D17) | Carried from D1. Local proof counts round trips only |
| DG-M4-18 | M4 | Finding similar answers works for a whole drive at once | DC-M4-7: 20,000 sessions x 6 answers in 10 min; p95 at most 300 ms, at most 400 MB, recall at least 90 % | Claude | scratch database, about an hour | M4 BUILD 1; repeat on staging | recorded run; then the same inside the load test | nobody for staging (M4 BUILD 1 local) | m4 DC-M4-7, section 4.3 | Also reports its own misses |
| DG-M4-19 | M4 | 60 real sessions from one address in lab mode give no address or device flag | 60 parallel sessions from one address in a lab drive on staging | Claude | staging | load test | zero flags and zero tags in the database | nobody | bo M4 exit gate; m4 AT-14 | Proxy is a database test with tags "forced into the input file"; the load generator could prove it cheaply |
| DG-M4-20 | M4 | How often people declare an accommodation in a drive is watched | accommodation rate per drive in analytics | Claude | real drives | M11 | figure in the drive analytics | M11 (m4 only) | m4 E16, F-M4-12; plan section 11 no. 25 | bo M11 does not name it. No M4 to M7 screen shows it, so nobody watches it during the beta |
| DG-M4-21 | M4 | A person without a camera can choose a live human check ("female verifier on request") | process with a named person | founder | staff | beta | written process and copy | nobody | plan section 11 no. 2, section 10.2 | m4 replaces it by the last question and "Continue without the camera"; m6 leaves identity to the interviewer (ADR-015). Not named as a departure |
| DG-M4-22 | M4 | Rules are retuned every two weeks from overturn rates, each change published | first retuning cycle, changelog | founder, Claude | real decisions | real drives | second ruleset version with changelog | nobody (dashboard M11, trust page Phase 2) | plan section 6 no. 5 | No M4 to M7 text; at beta there is no process |
| DG-M4-23 | M4 | The spoken form of the last question | not to be built in the beta | founder decided | a change of rule 8's list | after the beta | new decision | nobody ("no owner") | F-M4-9; p4 spec-sentences no. 34 | Plan section 5 D row "typed or spoken" is Phase 0: accepted narrowing, needs a line in the register |

### 1.2 M5, scoring

| id | source | what must be proved | how | who | needs | waits for | evidence that closes it | owner | source | note |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| DG-M5-01 | M5 | The machine's points are within 10 of a person's on at least 85 % of 300 answers | calibration run: one-pass, three-pass and escalation path, **each** at least 850 per mille | outside graders; founder; Claude runs it | 300 human-graded answers, approved rubrics, AWS access | ABH-87, the set, DG-M5-11 | `calibration_runs` row with `passed` | "founder set + ABH-87, before M8" | m5 section 13, section 5.2 | **Blocks machine grading in the beta:** with `real_candidates` on, the database refuses mock and uncalibrated graders (M5-7). Must be repeated for every rubric or model change |
| DG-M5-02 | M5 | The speaking level agrees with human raters (correlation at least 0.8) | raters score recordings, compare | outside raters, founder | recordings with consent, raters, speech vendor | ABH-86 | validated `speaking_configs` row | "ABH-86 + raters, before M8" | m5 section 13; F-M5-3 | Number of raters and recordings: **not specified anywhere**. Level hidden and outside the score until then |
| DG-M5-03 | M5 | How many words the speech recognition gets wrong, per accent | word error rate on the study recordings | founder, Claude | reference transcripts by region | ABH-86, study | table per accent | "M8 study" (section 1.2) and "before M8" (section 13) | m5 sections 1.2, 13; plan section 5 E | The harness is AT-M5-06 |
| DG-M5-04 | M5 | Pronunciation can be measured without a gap by region, or stays out | study tool | founder, Claude | as 03 | ABH-86, study | gap by region, or the decision to leave it out | study (no milestone) | m5 M5-14 | Plan section 7.1 has pronunciation as a sub-score; not in the product |
| DG-M5-05 | M5 | A real speech-to-text adapter exists, with known hosting place, retention and deletion | vendor trial, ADR, adapter, tests | founder chooses; Claude builds | contract, key, answers on hosting and retention ("not found") | ABH-86 | adapter merged, vendor answers on file | nobody | m5 M5-15, section 0; bo M5 (H) | "no vendor adapter is written before ABH-86"; no milestone is named to write it. Without it voice answers in the beta can only be graded by a person who listens (m6 section 4.13) |
| DG-M5-06 | M5 | Simple scores are ready under 30 s p95 after submit, on the deployed system | AT-M5-01 on staging and in the load test | Claude | staging, Workers Paid | M8 load test | staging p95 | M8 load test | m5 section 13 | Local: 200 sessions |
| DG-M5-07 | M5 | Speech to text is ready under 5 min p95 with the real vendor | real run at drive volume | Claude, founder pays | vendor, quota | ABH-86 | measured p95 | M8 load test | m5 section 13 | Proxy: simulated vendor (1 to 3 min) |
| DG-M5-08 | M5 | Machine grades are ready under 15 min p95 with real quotas | 2,000 sessions x 6 answers against the real service | Claude, founder pays | quotas of section 4.8, budget | ABH-87 | measured p95, number of 429 answers | M8 load test | m5 section 13 | Proxy: simulated service with both quotas |
| DG-M5-09 | M5 | A booked drive of 5,000 or more is graded within 2 hours | queue run at 5,000 and 20,000 people | Claude, founder | larger quotas booked 48 h ahead | ABH-87 | measured time, or an approved lower limit for the beta | nobody | plan sections 7.1, 12; m5 section 4.8 ("operational note; no code") | [calc] 20,000 people x 6 answers at the requested quotas: 120,000 first passes / 1,330 = 90 min, plus 60,000 / 1,200 = 50 min, together about 140 min. See (d) |
| DG-M5-10 | M5 | Text aimed at the grader does not move the grade of the real model | AT-M5-08 staging half, `scripts/eval-injection.mjs` | founder releases, Claude runs | AWS access, a few rupees | ABH-87 | paraphrased attacks move the grade no more than its normal spread | "with ABH-87, before M8" | m5 section 13 | Detail with the supervisor |
| DG-M5-11 | M5 | Trace's rubrics are approved by a person with assessment experience | expert reads and approves each seeded rubric and the Hindi patterns | outside expert | expert (with ABH-84) | F-M5-5 | `approved_by` on each rubric | founder | m5 F-M5-5; p5 A5-8 | Until then "not usable in a published test": seeded templates cannot be published. An org's own rubric works, marked "not calibrated" |
| DG-M5-12 | M5 | An instruction to the grader that is spoken in a voice answer may raise Review | study measures how often a recognition error looks like one | founder, Claude | vendor, study recordings | ABH-86, study | measured error, then a decision | "study, M8" | m5 section 13, section 4.4 | bo's clause "raises a Review signal" is met for typed answers only; the item is held for a person |
| DG-M5-13 | M5 | Grades do not differ by the writer's native language | split of calibration and study results | founder, outside people | native-language data with consent | DG-M5-01, study | table per language | "M8 study, M11 per release" | m5 section 13 | |
| DG-M5-14 | M5 | The switch "real candidates are on" is set, and mock or uncalibrated graders are then refused | `private.ops_real_candidates_set`, then a refused mock run | Claude prepares, founder says yes | production project | M8 gate passed | audit row, failing mock run | M8 ("an operator function that M8 uses") | m5 section 5.2, M5-7; p5 preflight Q4 | m6 and m7 do not mention the switch. It should be a step of the M8 go-live list |
| DG-M5-15 | M5 | Nobody has switched on storage or logging of prompts at the model provider | scheduled check of both settings with alert | Claude, founder (AWS rights) | a role that may read account settings | real candidates | check runs, alert tested | M8 | p5 A5-26, spec-sentences no. 10 | m5 section 10 promised a daily job; replaced by a script the founder runs once |
| DG-M5-16 | M5 | A written test costs at most 3.2 rupees to grade | DC-M5-3 with real token counts | Claude, founder (console) | AWS price page, real run | ABH-87 | cost per test from stored tokens | M5 BUILD 1 | m5 section 9; plan section 13 | Plan sections 12 and 13 also give MCQ 0.6 and voice 10.5 rupees: DG-X-07 |
| DG-M5-17 | M5 | The model is reachable only through Mumbai and Hyderabad and keeps nothing | DC-M5-1 and DC-M5-2 on the founder's account | founder | AWS model access, key, retention `none`, logging off | F-M5-7 (ABH-87) | saved command output, one valid answer from the staging Worker | founder row F-M5-7 | m5 section 9; p5 preflight section 3 | bo lists it as a human prerequisite **of M5**; it moved behind M5 |
| DG-M5-18 | M5 | Whether injection patterns and prompts stay in the public repository | founder decision | founder | none | M8 | dated decision | M8 ("decide at M8") | F-M5-4 | |
| DG-M5-19 | M5 | The typing norms of the two beta roles fit reality | compare with real typists or the partner's norm | founder, design partner | typing results | beta | confirmed or changed values | nobody | F-M5-6 | "a starting value, not a researched norm" |
| DG-M5-20 | M5 | Answers whose three grades differ by more than 20 points are looked at | a person reads the list | outside grader or founder | calibrated grader | after go-live | list with decisions | nobody | m5 E8 "listed for calibration review" | No screen, no command, no reader named in m5 or m6 |

### 1.3 M6, report, review, recruiter work

| id | source | what must be proved | how | who | needs | waits for | evidence that closes it | owner | source | note |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| DG-M6-01 | M6 | A reviewer clears 100 shortlisted people in at most 15 active minutes (median) | real reviewers on a drive with 100 shortlisted, `active_ms` | design-partner reviewers | several reviewers, synthetic or study sessions | ABH-91, M6 on staging | recorded median with number of reviewers | "M8, with design-partner reviewers" | m6 section 14; plan sections 5 G, 12 | Proxy AT-M6-14 measures page speed, not people. The number of reviewers is not stated |
| DG-M6-02 | M6 | A drive of 2,000 people is closed in one working day by one reviewer | same trial | design partner | 2,000 sessions, one recruiter, one reviewer | as 01 | recorded day | M8 | m6 section 14 | An integrity-based "not advanced" always needs a second person, so the plan's sentence holds only for the first review |
| DG-M6-03 | M6 | The interview pack shows a 10 s clip | as DG-M4-10 | Claude | validated camera rule | study | pack with a clip | "after the study, M8" | m6 section 14; plan section 5 F | Until then stored pictures |
| DG-M6-04 | M6 | A reviewer can compare two similar answers side by side without learning who wrote the other | build the view, then validate the rule | Claude | study data | the change that validates the rule | view with leak tests | "the change that validates it (M8 study, M11)" | m6 M6-34, section 14 | m4 section 1.3 gave this view to M6: see 4, H-1 |
| DG-M6-05 | M6 | PDFs are made on staging: 10 pages with Hindi, at most 5 s each, no request leaves, 50 in 5 min | DC-M6-2 and AT-M7-11 on staging | founder pays, Claude measures | Workers Paid (Free: 10 browser minutes a day) | F-M6-8 | timings, sample PDF with Devanagari | "M8 or an approved staging run" | m6 section 14 | "Until the paid plan exists only a few PDFs a day". May render outside India |
| DG-M6-06 | M6 | Drawing the viewer's name into a picture works within the CPU allowance on staging | DC-M6-3 on staging: still at most 40 ms, 20-frame clip at most 600 ms | Claude | Workers Paid | staging | CPU per request | "M8 or an approved staging run" | m6 section 14 | Local workerd only |
| DG-M6-07 | M6 | The mail provider really reports "delivered" and late bounces, so the 72 hours start correctly | DC-M6-9 | founder sets SES events, Claude tests | SES configuration set, step F-4 | FQ 2026-10-27 | both events received on staging | "before real candidates" / M8 | m6 section 10 DC-M6-9, section 14, E38 | Without it the clock starts only when the candidate opens the portal, so no integrity decision can follow for people who never open it |
| DG-M6-08 | M6 | The words of the notice, the reasons and the result are legally sound in both languages | counsel reads them; native Hindi reviewer | outside: counsel, Hindi reviewer | texts from M6 | ABH-89 | signed-off texts, `review` no longer `pending` | "ABH-89, before real candidates" | m6 section 14 | |
| DG-M6-09 | M6 | The last 13 fixes of the approved spec are right | fresh reviewer reads the diff `f595e61f..c15fe2b7` | Claude | none | M6 BUILD 1, first step | review verdict | M6 BUILD 1 | m6 DC-M6-10 | "which nobody has reviewed" |
| DG-M6-10 | M6 | The live monitor shows a stuck person within 60 s in a drive of 20,000 | board under the load test; DC-M6-7 cost and alarm effect | Claude | staging, load test | M8 load test | time to "stuck" at 20,000, cost per drive | nobody | m6 AT-18 (2,000 sessions), DC-M6-7; plan section 5 H | Not in m6 section 14. A 40 s alarm per session adds load to the main test path |
| DG-M6-11 | M6 | Staging lets the api call the edge while the edge calls the api | DC-M6-5, first deploy order | Claude | staging dispatch | M6 BUILD 1 | both bindings resolve | M6 BUILD 1 | m6 section 10 | |
| DG-M6-12 | M6 | A candidate gets a decision within 5 business days after replying | measured in the first drives | founder, partner reviewers | real cases | beta | report of due and overdue cases | nobody | plan sections 3.3, 12 "Appeals"; m6 section 4.3 "Due dates" | Built: reminders and overdue marks. Nobody measures or enforces it. Holidays are not counted (OPEN-M6-3) |
| DG-M6-13 | M6 | Messages also go out by SMS and WhatsApp | adapters with real templates | founder registers, Claude builds | DLT, WhatsApp Business, provider | ABH-83 | delivered test messages | M8 (ABH-83; Q-M2-3) | m6 section 1.3 | The integrity notice goes by mail only in the specs |
| DG-M6-14 | M6 | "Done when" lines in Linear say the same as plan section 5 | read the Linear issues | Claude | Linear access | M6 BUILD 1 | list of differences | M6 BUILD 1 | m6 OPEN-M6-1 | The same doubt applies to M4, M5 and M7 (ABH-80 already differed, pc 16) |
| DG-M6-15 | M6 | The results file opens in real Excel with correct Hindi and Tamil names | open the file in Excel on Windows | founder (2 minutes) | Excel | M6 BUILD 4 | screenshot | nobody | plan section 5 H; m6 AT-19 | Spec: "opened by a second parser" |

### 1.4 M7, commercial and compliance

| id | source | what must be proved | how | who | needs | waits for | evidence that closes it | owner | source | note |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| DG-M7-01 | M7 | After a disaster the database is back with at most 2 minutes lost and within 2 hours | restore drill with `restore.md` and `restore-check.mjs` | Claude, founder | paid Supabase plan with recovery window | F-M7-8, production or staging project | drill log with times | M8 | m7 section 13; pc 16 | The drill must include the replay of the deletion ledger **before** the database serves traffic (M7-8) |
| DG-M7-02 | M7 | An alert reaches the founder's phone in under 2 minutes | cause a failure, stop the clock | founder | Better Stack account, phone | F-M7-7 | time stamp of alert and phone | M8 | m7 section 13; pc 16 | |
| DG-M7-03 | M7 | The team can handle a data breach: tenant within 24 h, facts for the Board within 72 h | tabletop with `breach.md` and `incident.md` | founder, Claude; counsel for the texts | runbooks | M7 BUILD 2 | written record of the exercise | M8 | m7 section 13; plan section 10.1 "rehearsed before beta" | |
| DG-M7-04 | M7 | Deleting a seeded attempt on staging leaves nothing in the database, files, session objects and logs | AT-M7-01 on staging with the independent scan | Claude | staging, logs API | M7 BUILD 4 | clean scan and receipt | M8 | m7 section 13 | Locally the log is "a captured log file" |
| DG-M7-05 | M7 | A payment in Razorpay's test mode gives credits once and an invoice | end-to-end with test keys | founder keys, Claude | Razorpay account | F-M7-4 | paid test order, ledger row, invoice | "founder keys; M8 at the latest" | m7 section 13 | Simulated server until then |
| DG-M7-06 | M7 | Real money can be taken | live key, first real order, live webhook | founder | Razorpay live approval, GSTIN, legal name, price list flag | M8 | first live payment and invoice | M8 (named out of scope of M7) | m7 section 1.3, M7-17 | The adapter refuses a non-test key "until M8". Whether the beta charges at all is not stated anywhere |
| DG-M7-07 | M7 | The public status page is live and shows a real outage | connect the checks, cause an outage | founder account, Claude | Better Stack | F-M7-7 | page address, one recorded incident | "F-M7-7, M8" | m7 section 13 | |
| DG-M7-08 | M7 | A recording is deleted at the real speech vendor, and message records at the real message vendor | deletion call plus vendor's answer | Claude, founder | vendors | ABH-86, ABH-83 | vendor reference on the receipt | "ABH-86, M8" | m7 section 13 | Where a provider offers no deletion "the receipt names the provider's own period": that text needs the real periods |
| DG-M7-09 | M7 | A purged session object cannot come back through the 30-day restore | DC-M7-2: test on staging or a written answer of Cloudflare | Claude, founder (support ticket) | staging | M7 BUILD 1 | test result or answer | M7 BUILD 1 | m7 M7-7, DC-M7-2 | If it can: "encrypts its content with a key held in Postgres that the job destroys first". [calc] day 16 + 30 = day 46, over the 30-day promise |
| DG-M7-10 | M7 | The logs can be searched for an id | DC-M7-3 | Claude | logs API token | M7 BUILD 1 | working query | M7 BUILD 1 | m7 section 9 | |
| DG-M7-11 | M7 | Whether the law forces Trace to keep data for one year although the product deletes earlier | counsel's written answer | outside: counsel | the question F-M7-1 | ABH-89, before real customers | written answer; a new store if yes | counsel | m7 M7-11, K-1 | "If counsel wants it, it is new work before real customers", with no milestone: a possible late blocker of M8 |
| DG-M7-12 | M7 | The legal and tax facts marked with a dagger are true | a person reads DPDP Rules 6, 7, 8, 14 and CGST Rules 46, 53 | outside: counsel, accountant | official texts | DC-M7-5, M7 BUILD 1 | confirmed table | M7 BUILD 1 | m7 section 0, DC-M7-5 | It says "change section 4.1, 4.4 **before code**", while counsel is a prerequisite of M8 only: see D-8 |
| DG-M7-13 | M7 | Invoices are correct: layout, signature, number series, credit notes, 8-year period | accountant checks a sample | outside: accountant | GSTIN, legal name, address, SAC, tax rate | F-M7-4, F-M7-5 | approved sample invoice | accountant | m7 F-M7-5 | Until then invoices are marked "TEST" |
| DG-M7-14 | M7 | What happens to data when somebody withdraws during a legal hold | counsel's answer | outside: counsel | F-M7-14 | ABH-89 | written answer | counsel | m7 M7-13 | |
| DG-M7-15 | M7 | Backups really expire within the promised 30 days | DC-M7-4: real recovery window; age of the oldest daily copy | Claude, founder | paid plan | F-M7-8 | window noted, oldest copy at most 14 days | "deferred -> M8" (restore replay drill) | m7 section 1.2, M7-7 | Provider pages "disagree on 7 or 14" days; 16 + 14 = 30 leaves no margin [calc] |
| DG-M7-16 | M7 | The daily copy can be opened and read by a person with the restore role | unwrap a day's key, read one report and one decision | founder (KMS role), Claude | KMS key, restore role | M7 BUILD 2 | record of the read | nobody | m7 M7-25 | The M8 drill row names only the database. Quality and integrity lie in two files |
| DG-M7-17 | M7 | Stored evidence is never lost once accepted | loss test, or a copy of the evidence bucket | Claude | staging | M8 | test record or a decision on a second copy | nobody | plan section 12 "evidence RPO 0"; m7 section 4.9 | m7 backs up the database, reports and decisions, **not** the evidence files. bo M8 says "RPO/RTO proven" in general |
| DG-M7-18 | M7 | A customer's system can use the public interface and gets signed webhooks on staging | a small client against staging, one real endpoint | Claude | staging, a public endpoint | M7 BUILD 3 | log of calls and verified signatures | nobody | plan section 5 K; m7 AT-12 to 14 | Unit and database tests only |
| DG-M7-19 | M7 | The notice tells candidates that a client of the employer may receive a pack | notice version 4 with that line, in both languages, checked by counsel | Claude writes, counsel checks | none | before the first client pack | version 4 seeded, new drafts pinned to it | nobody | m7 section 10 "(template v4, counsel)" | Named once; in no migration, stream, test or deferred row of m7. M4 fixes the text of version 3 for good |
| DG-M7-20 | M7 | The last fixes of the approved spec are right | short review of the final commit | Claude | none | M7 BUILD 1 | verdict | nobody | m7 last lines; HANDOFF-SPECS "were not reviewed again" | M6 has a day-one check for the same situation, M7 has none |
| DG-M7-21 | M7 | New invitations stop when credits run out | switch the flag on after every org has its account | Claude, founder | M7-b backfill | go-live | flag on, refused invite | nobody (flag "per environment") | m7 section 4.4 | |
| DG-M7-22 | M7 | No personal data of candidates is in any log | scan of staging logs for planted names, mails, phones, answers | Claude | staging run | M8 | clean scan | nobody in M4 to M7 (pc 16 gives the line to ABH-80) | pc 16; m7 section 4.3 | M7's scan looks for **ids** of an erased person, not for personal data |
| DG-M7-23 | M7 | Monthly dropping of old audit months works | run `audit-partitions.mjs` once on staging | founder or Claude as operator | migration owner login | M8 | log of the run | operator (no milestone) | m7 section 4.9 | Nightly job only measures and alerts under 6 months |

### 1.5 Checks that belong to no single spec

| id | source | what must be proved | how | who | needs | waits for | evidence that closes it | owner | source | note |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| DG-X-01 | M4 to M7 | The full flow works on the deployed system, not only on a developer's machine | the four end-to-end suites against staging | Claude | staging, `FINGERPRINT_KEY`, founder's yes | each milestone's close | green run with commit id | nobody | m4 AT-12, m5 AT-19, m6 AT-09, m7 AT-01 | Only D1's gate asked for staging. p4 deploy order: "first `b2` test is published only after app, edge, jobs and api all run the new version" |
| DG-X-02 | plan section 12 | 50,000 people at once over all customers | load test above one drive | Claude, founder pays | budget | M8 | measured run, or a founder-approved smaller number | nobody | plan section 12; bo M8 names "20k-concurrent" | |
| DG-X-03 | plan section 12 | The test page opens in under 3 s p95 on 4G | throttled run on the built app, then a phone on 4G | Claude, founder | staging | M4 S5 merged | p95 of page load | nobody | plan section 12 "Capture"; m4 section 7 | M4 puts up to 12 MB of model files "outside the 150 kB initial budget"; they are loaded by the invite page |
| DG-X-04 | plan section 12 | The service is up 99.9 % a month and 99.95 % in booked windows | count outages from the status page | founder, Claude | Better Stack | after go-live | first monthly figure | nobody | plan section 12 | A one-month figure cannot exist at the M8 gate: M8 can only prove that it is measured |
| DG-X-05 | M3b to M7 | A blind user can take the test, read the report and reply, with NVDA | recorded manual run, EN and HI | founder or outside tester | NVDA (free), a Windows PC | M7 merged | checklist with date | Phase 2 (m3b section 15); M8 by bo rule 6 | plan section 5 C; bn Q21 | See D-3. No M4, M6 or M7 screen has a screen-reader check, only axe and keyboard |
| DG-X-06 | plan section 12 | No group is flagged or overturned more than 1.25 times as often as another; else no release | ratio per group from the study, later from real decisions | Claude, founder | group data | study; real decisions | table with ratios | M11 (per release); M8 study without the number | plan section 12; bo M11; m4, m5 deferred rows | No spec states the 1.25 limit for the beta release. Overturn rates need real decisions, so they cannot pass at M8 |
| DG-X-07 | plan section 12 | A test costs what the plan assumes (MCQ 0.6, voice 10.5 rupees) | cost from usage of a load test | Claude | prices of all services | M8 load test | cost table per format | nobody | plan sections 12, 13 | Only the written test is checked (DG-M5-16). M6 adds PDFs, watermarks and alarms that the plan did not price |
| DG-X-08 | plan section 8.2 | A booked drive is prepared: bigger database 48 h before, quotas and daily limits raised, bandwidth of the site checked | `drive-day.md` written and rehearsed once | Claude, founder | M7 runbooks | M8 | rehearsal record | nobody (file M7, content nobody) | plan section 8.2 no. 5; m7 section 4.9 | m5 needs its call budget and quota raised, m7 its invite limits (10,000 a day per org). See (a) |
| DG-X-09 | M3b to M7 | Every Hindi sentence a candidate reads is good Hindi | native reviewer goes through the catalog | outside: Hindi reviewer | list of strings with `review: 'pending'` | M7 merged | no string left `pending` | "before M8 (founder)" for M3b; M6 "before real candidates"; M4 and M7: nobody | m3b section 15; m4 section 3.5; m6 section 3.3; m7 AT-24 | M4 adds warm-up, pause, last question and notice v3; M6 the report; M7 the data page. Only M3b and M6 have a row |
| DG-X-10 | plan section 10.3 | The papers for customers exist at the beta: contract for data processing, list of sub-processors, published residency statement | drafts, then counsel | Claude drafts, counsel checks | none | ABH-89 | signed or published documents | nobody (security pack M13) | plan sections 8.2 no. 6, 10.3 ("Ready at beta": "DPA naming Trace as processor") | m7 writes only `docs/legal/subprocessors.md`. Plan section 5 L puts the pack in Phase 1 "before the first paid pilot" |
| DG-X-11 | plan section 10.3 | The EU AI Act technical file is started | skeleton (ABH-90) | Claude drafts, founder | none | "starts in Phase 0" | file in the repository | founder-only list (ABH-90), no milestone | plan sections 8.3, 10.3; bo last section | No M4 to M7 spec mentions it |
| DG-X-12 | M7 | A grievance officer is named and answers | a named person, tested mailbox | founder | person, mailbox | before the notice is shown to real people | name in the notice, test mail | nobody | plan section 10.3; m7 sections 0, 4.10, OPEN-M7-3 | m7 uses a "grievance contact" of the employer; FQ checks only the support mailbox (M8) |
| DG-X-13 | M7, M8 | A separate production environment exists with every queue, secret, key and binding of M4 to M7 | set-up list, deploy, smoke test | founder creates accounts, Claude configures | second Cloudflare account, Supabase production | M8 (Q55) | production answers health checks | M8 | bn Q4, Q55; m7 OPEN-M7-1 | New since these specs: 4 queues, browser binding, `FINGERPRINT_KEY`, Bedrock key, Razorpay keys, KMS wrap key, locked bucket, status checks |
| DG-X-14 | plan section 12 | 5,000 event batches a second (15,000 in bursts), answered in under 300 ms p95 in India | load test, generator in India | Claude, founder pays | load generator, budget | M8 | measured run | M8 (bo exit gate: "ingest") | bo M8 | M4 raises the event volume: `face.stat` and `speech.stat` every 30 s, input class per edit, tickets. The plan's number was set without them |

---

## 2. Reverse check: exit-gate clauses of build-order

| Milestone | Clause | Covered by | Result |
| --- | --- | --- | --- |
| M4 | determinism | AT-01, 02 | covered |
| M4 | T3 never above Review, two exceptions | AT-03 | covered |
| M4 | unvalidated detectors never raise the band | AT-04 | covered |
| M4 | coverage below the floor -> Insufficient evidence, never Clear | AT-05 | **narrowed** by M4-5 ("unless a validated flag raises it"); founder's answer of 2026-10-14, no gate needed |
| M4 | explain probe alone never raises | AT-06 | covered |
| M4 | replay mismatch produces T1 hard evidence | AT-07 with a fixture ruleset | **narrowed, no deferred row: DG-M4-06** |
| M4 | similarity flag shows no counterpart | AT-09, 10 | covered as a context line; a similarity *flag* cannot exist before DG-M6-04 |
| M4 | capture p99 on a throttled 4 GB profile | AT-11 | covered; memory limit is partial; real laptop DG-M4-04 |
| M4 | network-log test of the media list | AT-12, 13 | covered locally; staging DG-X-01 |
| M4 | lab mode, 60 sessions on one address | AT-14 | **proxy only, no row: DG-M4-19** |
| M4 (scope line) | 10 s clips, speaker count, duplicates | fixtures | DG-M4-09, 10; duplicates are "identical files only" (F-M4-6) |
| M5 | deterministic p95 under 30 s | AT-01 | deferred DG-M5-06 |
| M5 | STT p95 under 5 min | AT-02 | deferred DG-M5-07 |
| M5 | LLM p95 15 min | AT-03 | deferred DG-M5-08 |
| M5 | 3 passes only within 5 points | AT-04 | covered (in the job, "not by the database", I-M5-3) |
| M5 | within 10 of human on 85 % | AT-05 | deferred DG-M5-01 |
| M5 | speaking level 0.8 | AT-06 | deferred DG-M5-02 |
| M5 | injection suite raises Review and never changes the score | AT-07, 08 | typed: covered with a simulated grader; real model DG-M5-10; **voice raises no signal** DG-M5-12 |
| M5 | integrity code cannot touch scoring | AT-09 | covered |
| M6 | second-reviewer rule in the database | AT-01 | covered |
| M6 | no endpoint rejects on integrity | AT-02, 03 | covered |
| M6 | candidate reads no other candidate's row | AT-04, 05 | covered |
| M6 | every flag links to time, rule, value, evidence | AT-06 | covered |
| M6 | 5-minute links, every view audited | AT-07, 08, 44 | covered; the **sound has no watermark** (founder's exception to rule 8, F-M6-3a) |
| M6 | Playwright loop | AT-09 | covered locally; staging DG-X-01 |
| M7 | deletion from Postgres, R2, logs, vendor stores, with scan | AT-01 to 03 | deferred DG-M7-04, 08 |
| M7 | Razorpay signature, replay | AT-05 | covered against a simulated server; DG-M7-05 |
| M7 | credit rule | AT-06 | covered; code section only as arithmetic (code comes in M9) |
| M7 | no auto-renew | AT-07 | covered |
| M7 | buyer's GSTIN | AT-08 | covered; real seller data DG-M7-13 |
| M7 | auto-refund | AT-09 | covered |
| M7 | client pack masks contacts, links expire | AT-10, 11 | covered; it also shows no integrity result and no CV (F-M7-3, K-4), less than plan section 2 "CV, both scores" |
| M7 | API keys scoped and rotatable | AT-12 | covered |
| M7 (scope line) | status page, backups, DR runbook | AT-20 "artefacts" | DG-M7-01, 02, 07, 16, 17 |
| M8 | ABH-81, DR drill, security pass, accessibility pass, tabletop | no spec yet | rows above feed it |

## 3. Reverse check: plan

### 3.1 Section 5, Phase 0 rows, modules C to M

| Row | Spec | Result |
| --- | --- | --- |
| C practice test; device check; transparency screen; timer and buffer; scratchpad and diary | M3a, M3b (not my part) | diary on the reviewer timeline arrives in M6 (AT-22) |
| C accommodations, "suppression is instant" | M4 AT-27 | covered |
| C nudges, "corrected is never a flag" | M4 AT-28 | covered; a corrected paste nudge "never removes the paste" by design |
| C receipt, report view, response flow, "every stored image and clip" | M6 AT-23 | covered; rejected pictures are left out, replies are text only |
| C WCAG, NVDA, TalkBack, keyboard | M3b, M4 AT-39, M6 AT-39, M7 AT-24 | **NVDA: nobody before Phase 2** (DG-X-05) |
| D capture SDK, "Indian input methods" | M4 AT-11, 15 | DG-M4-04, 14 |
| D on-device face and voice, 1 fps on low-tier devices | M4 AT-16 | **DG-M4-05 nobody** |
| D typing provenance, "validated on the 500-session study" | M4 | DG-M4-01 |
| D editor replay, mismatch = hard evidence | M4 AT-07 | **DG-M4-06 nobody** |
| D band engine | M4 AT-01, 02 | covered |
| D coverage meter, Strict minimum | M4 AT-05, 18 | covered; plan section 6 "pauses the test **until fixed**" became at most 5 minutes with "Continue without" (F-M4-7) |
| D explain probe, typed or spoken, "can lower concern" | M4 AT-06, 30 | typed only; lowering is **shown, not computed**; DG-M4-23 |
| D flag clips | M4 AT-12, 19, 20 | DG-M4-10 |
| E quality scoring | M5 | DG-M5-01 |
| E injection guard | M5 | DG-M5-10, 12 |
| E speech to text, level, word errors per accent | M5 | DG-M5-02, 03, 05 |
| E typing | M5 AT-10 | covered; norm DG-M5-19 |
| F two cards | M6 AT-10 | covered |
| F signals, curve, replay, flag cards, audit trail | M6 AT-06, 37 | covered; no "transcription-like" tint (unvalidated) |
| F candidate projection | M6 AT-04 | covered |
| F dictionary, 6 to 8 curves | M6 AT-11 | covered with 8 synthetic curves |
| F carry-forward pack with 10 s clip | M6 AT-12 | DG-M6-03 |
| F PDF/HTML | M6 AT-13 | PDFs hold no pictures by decision; DG-M6-05 |
| G inbox and console, 15 min per 100 | M6 AT-14 | DG-M6-01 |
| G confirm/overturn, notice, second reviewer | M6 AT-01, 15, 16 | covered; real delivery events DG-M6-07 |
| H triage, 2,000 in a day | M6 AT-14, 17 | DG-M6-02 |
| H live monitor, 60 s | M6 AT-18 | DG-M6-10 for 20,000 |
| H export | M6 AT-19 | DG-M6-15 |
| I client pack, 50 PDFs in one click | M7 AT-10, 11 | DG-M6-05 on staging |
| J start photo, grid, duplicates | M4 AT-21, 22 | covered |
| J lab mode | M4 AT-14 | DG-M4-19 |
| K webhooks and REST API | M7 AT-12 to 14 | **narrowed with founder's yes** (three of eight events dropped); DG-M7-18 |
| L roles, teams, defaults, audit | M7 AT-19 | covered |
| L consent ledger, retention, receipts, requests, 30 days with backups | M7 AT-01 to 04, 15 to 17 | DG-M7-04, 09, 15 |
| M credits, Razorpay, GST, no auto-renew | M7 AT-05 to 09 | DG-M7-05, 06, 13 |

### 3.2 Section 12, every row

| Area | Who proves it | Result |
| --- | --- | --- |
| Capacity | M8 (20k); 50k: **nobody** | DG-X-02 |
| Ingest | M8 by build-order words | DG-X-14 |
| Capture p99; page load on 4G | M4; page load: **nobody** | DG-M4-04, DG-X-03 |
| Autosave, timer | M3a, M8 load test | not my part; M4 adds up to 300 s of Strict pause credit to the timer |
| Code | M9 | after M8 |
| Reports | M4, M5 locally; staging: M5 -> M8, M4 half **nobody**; "2 h for 5k+": **nobody** | DG-M4-16, DG-M5-06 to 09 |
| Evidence upload | audio M3b; video Phase 2 | stills, clips and the follow-up recording have **no target** on 512 kbps |
| Availability | **nobody** | DG-X-04 |
| Recovery | M8; evidence files **nobody** | DG-M7-01, 17 |
| Security: links, token, breach notice | M6, M3a, M8 tabletop | DG-M7-03 |
| Deletion | M7, M8 | DG-M7-04, 15 |
| Appeals: 72 h, 5 business days | 72 h M6; the SLA: **nobody** measures | DG-M6-12 |
| Reviewer load | M8 | DG-M6-01 |
| Accuracy | study | DG-M4-01 |
| Grading | before M8 | DG-M5-01, 02 |
| Fairness, 1.25 | M11; at M8 **no number named** | DG-X-06 |
| Accessibility | external audit Phase 2; NVDA disputed | DG-X-05 |
| Cost | written only; rest **nobody** | DG-X-07 |

---

## 4. Hand-overs between these specs

| # | From -> to | Item | State in the receiving document |
| --- | --- | --- | --- |
| H-1 | M4 -> M6 | side-by-side view of similar answers (m4 section 1.3 "(**M6**)") | M6 refuses it (M6-34) and names "the change that validates the rule (M8 study, M11)". bo M11 does not mention it: in effect unowned |
| H-2 | M4 -> M11 | accommodation rate per drive | not in bo M11 (DG-M4-20) |
| H-3 | M4 -> M5 | validation of the consistency check | m5 section 7 builds the adapter, m5 section 13 has no deferred row for its validation (DG-M4-08) |
| H-4 | M4 -> M7 | `edits.ndjson`: delete with the answers, "not part of a data export" (p4 A4-1, spec-sentences no. 43) | m7 deletes the whole session prefix, but names neither the file nor the export rule |
| H-5 | M5 -> M7 | calibration set in its own private bucket, "deleted 12 months after its last run" | not in m7's inventory, retention classes or nightly jobs; nobody deletes it |
| H-6 | M5 -> M6 | answers with a spread over 20 points "listed for calibration review" | not in m6 (DG-M5-20) |
| H-7 | M5 -> M8 | `real_candidates` switch, two runbook lines (calls, spend limit), scheduled Bedrock check, F-M5-4 | no M8 spec yet; M7's `drive-day.md` does not mention the two lines |
| H-8 | M6 -> M7 | which audit rows the candidate may see at once and which only after a notice (m6 section 11: `evidence.console`, `integrity`, `cuts`, `panel`, `media.view`) | m7 section 5 `cand_viewers()` and AT-18 know no such filter. |
| H-9 | M6 -> M7 | audit action `voice.play` in the list of viewers | not in m7 |
| H-10 | M6 -> M7 | "The list of what was recorded is in the candidate's data download (M7)" (m6 section 1.6 no. 6), including flags that were not used | m7 section 10 lists answers, recordings, consents, "own report projection", viewer roles. The projection shows **no** unused flags, so the promise is met nowhere |
| H-11 | M6 -> M7 | policies behind `reply_window` and the release days | m7 has the settings (section 4.8), but its function list does not re-derive `private.reply_window` or `release_due_reports`; without it the settings do nothing |
| H-12 | M6 -> M7 | a deletion covers every attempt of the group; new tables `invitation_links`, `preview_links`, the live board (48 h) | m7 section 14 names the attempt group for billing only; the inventory test MT-17 will catch tables and object classes, not the "whole group" rule |
| H-13 | M6 -> M7 | the PDF service in the sub-processor list and the residency statement (m6 section 11) | m7's list has Cloudflare in general, no browser service, and no residency statement at all |
| H-14 | M6 -> M4, M5 | one line in notice v3, `session_position` and `severity` on timeline entries, `checkReason`, `staff_listening` | **not in the spec texts** I have; accepted in the prep (p4 A4-36, A4-40; p5 A5-32, A5-36) as "first commit" of each BUILD. If that commit is forgotten, "no voice answer can be played" |
| H-15 | M7 -> M4 or nobody | notice version 4 for the client pack | DG-M7-19 |
| H-16 | M4 -> M6 | watermark, new pictures, decided flags, low coverage, snapshot grid | taken over (AT-M6-07, 26, 27) |
| H-17 | M5 -> M6 | manual grading, partial results out of bulk acts, reasons, percentiles, cuts | taken over (AT-M6-17, 28, 29) |
| H-18 | M5 -> M7 | vendor copies, transcripts, `needs_attention` refunds | taken over (m7 section 4.2 steps 3 and 4, section 4.4) |
| H-19 | M6 -> M7 | recourse holds, `session_stage`, `review_finished` | taken over (M7-9, corrected 2026-12-23) |
| H-20 | M7 -> M8 | drill, phone alert, tabletop, staging deletion, test payment, live status page, vendor deletion, live payments | named; M8 has no spec yet |

**An effect between M5 and M7 to decide before the beta:** with real candidates on and no calibrated grader, every written and voice answer waits for a person (m5 M5-7, M5-22). m7 section 4.4 refunds an attempt when scoring is "still `needs_attention` after 7 days". A slow manual grading would refund paid attempts by itself.

---

## 5. After M8, and disagreements

### 5.1 Items the plan itself places after M8
| Item | Plan line | Named by |
| --- | --- | --- |
| External accessibility audit; TalkBack; phone mode; more languages; low-data mode | section 5 C, "(Phase 2)" rows | bo rule 6 (Q58 still "pending founder confirmation") |
| Phone as second camera; wrong-variant detection, preknowledge statistics | section 5 D, Phase 1 | m4 section 1.3 (M10, M11) |
| Liveness prompts, video answers, spoken code word | section 5 D, section 4, Phase 2 | m5 section 1.3 |
| Secure Mode, Safe Exam Browser | section 5 D, Phase 3 | m4 section 1.3 |
| Code scoring | section 5 E, Phase 1 | m5 section 1.3 (M9) |
| Supervised re-attempt; overturn dashboard | section 5 G, Phase 1 | m6 section 1.3 (M11) |
| Trust and Safety appeal desk | section 5 G, Phase 2 | m6 section 1.3 |
| Drive analytics | section 5 H, Phase 1 | m6 section 1.3 (M11) |
| Client workspaces and re-billing; full white label | section 5 I, Phase 1, Phase 2 | m7 section 1.3 (M12) |
| DigiLocker, ID and selfie | section 5 J, Phase 2 | m4 section 1.3 |
| Zoho, Naukri; later ATS | section 5 K, Phase 1 to 3 | m7 section 1.3 (M12) |
| Security pack and outside penetration test; SSO, residency offer | section 5 L, Phase 1, Phase 2 | m7 section 1.3 (M13) |
| Stripe | section 5 M, Phase 3 | - |
| Public trust page with precision per detector | section 5 N, Phase 2 | - |
| Item statistics, discrimination, "retire poor items" | section 5 A, Phase 1; section 7.1 | m5 section 1.3 (M10) |
| Accuracy study | section 6 no. 2: "**before pilots end**" | the specs say M8: D-1 |

**Moved later by a founder's answer, not by the plan:** self-serve sign-up (F-M7-9, "after the beta, before M13", in no milestone of bo); product statistics (F-M6-9); spoken last question and spoken replies (F-M4-9, F-M6-3b); pictures around context events (F-M4-3).

### 5.2 Where two documents disagree
| # | Subject | One says | The other says |
| --- | --- | --- | --- |
| D-1 | When the 500-session study must pass | plan section 6: "before pilots end" (Phase 1); bo M4: unvalidated detectors run as context "until the accuracy study passes them" | m4 section 14, m5 section 13: M8; bo rule 6: every deferred gate by M8. Not listed among rule 6's exceptions. Needs a founder's line, because nothing in the beta depends on it (all stays context) |
| D-2 | Fairness | plan section 12: "any gap above 1.25x blocks the release" (every release) | bo M11 is the first gate with the number; m4, m5: "M8 study" without it |
| D-3 | NVDA | m3b section 15: Phase 2 | bo rule 6 exempts only "external accessibility audit and TalkBack"; bn Q21 (recommendation, answered "yes"): "NVDA as a recorded manual checklist". By rule 6 it falls due at M8 |
| D-4 | Phone typing in the study | plan section 6: one of seven conditions | plan section 5 C and pc 10: phone mode is Phase 2, so this condition cannot be recorded before |
| D-5 | Canary phrases | p4 departures no. 31: "nothing in the build order asks for it" | bo M10: ABH-12 "canary phrases"; plan section 5 A, Phase 1 |
| D-6 | Side-by-side similarity view | m4 section 1.3: M6 | m6 M6-34: not in M6 |
| D-7 | Machine prerequisites of M5 | bo M5 (H): Bedrock access and the 300-answer set before M5 | m5: both after M5, "before M8"; m5 section 11.4: "at the latest in M8" |
| D-8 | Counsel | bo M8 (H): review done before M8 | m7 DC-M7-5: a day-one check of M7 BUILD 1, "change ... before code" |
| D-9 | Recovery time | plan section 12: 4 h | pc 16 and m7 K-6: 2 h. **Settled**; plan text is old |
| D-10 | Size of a drive | plan section 12, bo M8: 20,000 | m5 section 4.8 sizes quotas for 2,000 and a daily budget of 20,000 calls; m6 AT-18 measures 2,000 |
| D-11 | Bedrock settings | m5 section 10: "a daily job reads both settings" | p5 A5-26: no daily job; script now, scheduled check in M8 |
| D-12 | Token bucket | m5 section 4.8: "a token bucket per model" | p4 bridge section 6, p5 A5-16: fixed share per invocation |
| D-13 | Room sweep in Strict | plan section 11 no. 19: a fix "this plan builds", no phase | m4 section 1.3: "Phase 3 / not built" |
| D-14 | One-year retention | plan section 10.3: "1-year log retention", "Ready at beta" | plan section 10.2 and m7: media 30 days, erasure on request; conflict with DPDP Rule 8(3) left to counsel (K-1) |
| D-15 | Item library at the beta | plan section 5 A: about 3,000 items in Phase 0 | pc 13: about 600 reviewed items for two roles |
| D-16 | Evidence copy | plan section 12: evidence RPO 0 | m7 section 4.9: no second copy of evidence files |
| D-17 | Who sees the band first | F-M4-2 row in FQ is still open with "other workspace staff see the band only" | F-M6-11: nobody before the shortlist. Settled by m6 K-11; the FQ row is out of date |
| D-18 | Founder rows | FQ lists F-M4, F-M5, F-M7 rows | the 14 other F-M6 rows are only in m6 section 15 and one "answered" line of FQ |

---

## 6. (a) Operator duties and alerts

| Duty or alert | Trigger and number | What the person does | Source | Gap |
| --- | --- | --- | --- | --- |
| Scoring: daily calls per org | default 20,000 a day (`SCORING_ORG_DAILY_CALLS`), "raised for booked drives" | raise it before a drive; waiting stops the age clock | m5 section 4.8; bridge section 6 | the count is "a brake and not an exact meter"; runbook line promised for M8 |
| Scoring: money | alarm at 80 % of `SCORING_DAILY_SPEND_LIMIT_INR`; 0 = no alarm | look, stop or raise | p5 A5-15 | **no value is set anywhere** |
| Scoring: limits | 20 machine-graded questions per candidate; at most 3 x items + 5 calls per session | none | m5 section 4.8 | - |
| Scoring stopped ("lane") | unknown model, access denied, retention mode; a fixed test request also fails | fix the AWS setting; one alert | m5 section 4.3 | - |
| Answers waiting for a person | after retries; grade older than 3 h, transcript 2 h, 5 submissions | `scripts/ops/requeue-scoring.mjs`, or a person grades (M6) | m5 section 4.3; m6 section 4.13 | - |
| Vendor copy without reference | after 24 h closed as `no_reference`, reported once | ask the vendor | m5 section 5.2 | - |
| Bedrock storage and logging off | script before the first real call; scheduled check from M8 | founder runs `bedrock-check.mjs` | p5 A5-26 | DG-M5-15 |
| Grader configs, calibration runs, binding a test to a config | audited operator functions | Claude or founder as operator | m5 section 2; p5 Q4 | - |
| Evidence damaged | 15 retries, then dead-letter queue and error report; report says "not available yet" | find the cause; attempt is refunded | m4 section 4.3; m7 section 4.4 | - |
| `FINGERPRINT_KEY` missing | similarity "fails closed" | founder sets it per environment | bridge section 6; p4 preflight section 4 | rotation of the key is not described |
| Deploy order | app, edge, jobs, api per table; no `b2` test before all four run it | lead follows it | p4 preflight section 5 | - |
| Integrity cases: due dates | 5 working days; mail one day before and after; overdue on top of the recruiter's list | reviewers act | m6 section 4.3 | DG-M6-12 |
| Notice not delivered | bounce or failure; resend at most 3 a day | recruiter resends | m6 section 4.4 | contact change only with M7 |
| One reviewer only | console warns | admin adds a second person | m6 section 4.3 | without one, a confirmed case waits for ever (F-M6-4) |
| List "Reasons after a shortlist" | every other-reason after a shortlist | owners and admins read it | m6 section 4.1 | no reminder to read it |
| Dead-letter queues | one consumer stores id, queue, code, age and alerts | replay session messages from `mirror.json`; member invites are dropped, sent again by the admin | m7 section 4.9, AT-22 | must cover the two new queues of M4 and M5 |
| Deletion job failed | 3 tries, or a scan hit; "never silently closed"; overdue alert | fix, restart the step | m7 section 4.2, AT-04 | - |
| Stalled review | 30 days: org admins; 60 days: Trace's operator | F-M7-13: may the operator end it after 90 days? open | m7 M7-9 | no answer yet |
| Legal hold over 180 days | only Trace's operator extends, on a written ground | decide | m7 M7-9 | - |
| Billing | order without payment checked hourly for 24 h; amount mismatch gives no credit; debt mails the owner; manual adjustment by the operator, audited | adjust, refund | m7 section 4.4, E10 to E16 | **no alert for a failed payment job or a gap between Razorpay and the ledger is named**; only the dead-letter alert |
| Outage window | operator declares it; covered attempts are refunded | `incident.md` | m7 section 4.4 (c) | - |
| Customer webhook down | disabled after three days, admin mailed | admin fixes | m7 section 4.6 | - |
| Audit months | alert when under 6 months are prepared; monthly by hand | `audit-partitions.mjs` as the migration owner | m7 section 4.9 | DG-M7-23 |
| Nightly jobs | retention, ledger and roots, daily copy, grants, expiry, keys, cleanup | read alerts | m7 section 4.9 | an alert "the nightly job did not run" is not named |
| Backups | point-in-time recovery, daily copy, `restore-check.mjs` | drill | m7 section 4.9 | DG-M7-01, 16 |
| Status page | `/health` of three Workers and both apps every minute | connect, answer the phone | m7 section 4.9 | who is on call when the founder is not? nobody |
| Breach | tenant within 24 h, Board within 72 h | `breach.md` | m7 section 4.9 | DG-M7-03 |
| Drive day | quotas, budgets, invite limits (2,000 a day per key, 10,000 per org), database size | `drive-day.md` | m7 sections 4.6, 4.9 | content not specified (DG-X-08) |
| Prices, plan changes, new orgs | operator script, audited | operator | m7 M7-27, section 1.3 | - |
| Requests for data, correction, complaints | 30 days, never above 90 | org admin; employer files for a candidate who lost the link | m7 sections 4.10, 5 | DG-X-12 |

## 7. (b) Backup, recovery, runbooks, status page

| Element | M7 builds | Left to M8 or to nobody |
| --- | --- | --- |
| Database recovery | text of `restore.md` (replica mode, warnings of M0B-DB-1) | paid plan (founder, F-M7-8); drill: at most 2 min lost, 2 h to be back (M8) |
| Replay of deletions after a restore | ledger in a locked bucket, two lines per deletion; `restore-check.mjs` replays it and compares counts; local test AT-04 | real drill M8 |
| Daily copy | reports and decisions to R2, 14 days, two files, key wrapped by KMS; AT-25 | opening it with the restore role: **nobody** (DG-M7-16) |
| Evidence files (R2) | nothing | second copy or loss test: **nobody** (DG-M7-17) |
| Session objects | purge and tombstone | whether the 30-day restore brings data back: DC-M7-2 in BUILD 1 |
| Chain roots | nightly Merkle root, 12 months in the locked bucket, path per session | - |
| Runbooks | `restore`, `incident`, `breach`, `key-rotation`, `drive-day`; AT-20 checks "exist and their commands run on the local stack" | tabletop M8; rehearsal of `drive-day` and `key-rotation`: **nobody** |
| Status page | list of checks and four components, ADR-040 | account and connection F-M7-7; live page and phone alert M8 |
| Availability figure | nothing | **nobody** (DG-X-04) |
| Audit partitions | horizon alert, operator script | first monthly run: operator |
| Dead letters | consumer, table, alert, replay command | first use on staging: not named |
| Production names | runbooks use variables (OPEN-M7-1) | M8 creates the environment |

## 8. (c) People's tasks

| Task | Number | Owner | What the spec says works without it | What the product shows meanwhile | Source |
| --- | --- | --- | --- | --- | --- |
| Human-graded answers | 300 (`n >= 300`), graded against Trace's rubrics; repeated use for every rubric or model change; synthetic stand-in of 60 | founder, with graders (ABH-84 people or others) | M5 builds and closes on the mock; harness AT-05 | with real candidates on: no machine grade at all, "Score not available yet", a person grades each answer (M6). Own rubrics: "Not calibrated" | m5 M5-7, section 13 |
| Raters for the speaking level | **no number given**, for raters or recordings | founder, "ABH-86 + raters" | everything else of voice; the level "enters no total" | level hidden from everybody | m5 M5-13, F-M5-3 |
| Study sessions | 500 or more, seven conditions; consenting adults, study notice; one real 4 GB laptop | founder (F-M4-11), "Not started" | whole M4: only blocked paste, synthetic input and text aimed at the grader raise the band | all other signals as information; no clips; similarity as a neutral line | m4 M4-3, section 14 |
| Reviewers for the pace trial | not given | design partner (ABH-91) | M6 closes on AT-14 | - | m6 section 14 |
| Item writers and item reviewers | about 600 reviewed items for the beta (pc 13); 3,000 then 6,500 by the plan | founder, ABH-84 | tooling works with synthetic items | nothing can be drawn from an empty bank | pc 13; m4 F-M4-8 |
| Follow-up questions for voice | 3 to 10 per voice item | founder with ABH-84 (F-M4-8) | "items without any have no follow-up", left out without a word | no follow-up; it is recorded for people, never scored | m4 M4-28; m5 section 4.5 |
| Rubric expert | seeded rubrics and Hindi patterns; number not given | founder (F-M5-5, with ABH-84) | org-written rubrics can be published | Trace's rubrics are drafts, "not usable in a published test"; so the seeded written and voice templates cannot be published | m5 F-M5-5; p5 A5-8 |
| Hindi reviewer | every string marked `review: 'pending'`; notice v3; result texts | founder (F-M3b-6) | all screens work with drafts | drafts, invisible to candidates as such | m3b section 15; m4 3.5; m6 3.3 |
| Counsel | notices v2, v3 (and v4), one-year rule, withdrawal under a hold, notice to a candidate, reasons, breach texts, DPA | founder, ABH-89, "before real candidates" | product follows the plan's periods | copy marked `pending` | m7 F-M7-1, 14; m6 section 14 |
| Accountant | layout, signature, series, credit notes, 8 years, SAC and rate | founder (F-M7-4, F-M7-5) | simulated payments | invoices marked "TEST" | m7 section 13 |
| Design partner | at least one signed letter | founder, ABH-91 | M4 to M7 | M8 may not start | pc 14; FQ 2026-12-22 |
| Speech vendor | one, with Hinglish and speaker separation | founder, ABH-86 | mock; people grade by listening (M6) | no transcript: "a person needs to grade part of this test" | m5 M5-15; m6 section 4.13 |
| AWS steps | model access, quotas, retention, logging, separate key | founder, F-M5-7 (ABH-87) | mock | as "Human-graded answers" | m5 section 14 |
| Accounts and money | Workers Paid (F-M4-10, F-M6-8, F-M7-8), Supabase paid plan (F-M7-8), Better Stack (F-M7-7), Razorpay (F-M7-4) | founder | local proof only | no status page; a few PDFs a day | FQ |
| Second reviewer in each customer org | 2 reviewers and 1 recruiter; two people in all are enough when the reviewer who did not confirm is also recruiter | the customer | first review works | "Another reviewer must make the final call" | m6 section 4.3 |
| Grievance officer | one person | **nobody** | requests go to a contact | contact in the notice | DG-X-12 |

Founder rows still open with a default (FQ): F-M4-2 to 8 and 10 to 14 (12), F-M5-3 to 11 (9), F-M7-1, 2, 4 to 8 and 10 to 14 (12). Those that need an **act**, not only a word: F-M4-8, 10, 11; F-M5-4, 5, 7; F-M7-1, 4, 5, 7, 8, 14.

## 9. (d) Numbers for the load test

**Messages and jobs per finished session (from the specs; sums are [calc])**
| Queue or job | Per session | Source |
| --- | --- | --- |
| mirror | start, section changes, final (as today) | plan section 8; bridge section 5 |
| `trace-integrity` | `media_check` 1 (one more after a suspension), `integrity_band` 1 at the end, again for the quality card and each new fact, pair or picture result; `match_keys` 1 and `match_compare` 1 in a drive | m4 section 4.3 |
| `trace-scoring` | `scoring_fast` 1, `transcribe` 1 per voice item and again while pending, `grade` 1 or 3 per machine-graded item, `probe_check` 0 or 1, `speaking` 0 or 1, `scoring_final` 1 | m5 section 3 |
| M6 | `replay_build` 1; a state message to the live board per change; alarm at last contact + 40 s | m6 sections 4.7, 4.12 |
| M7 | `billing_charge` 1; up to 5 webhook events per endpoint | m7 sections 4.4, 4.6 |
| Example: 6 written answers, drive, one pass / three passes | about 14 / 26 queue messages without retries [calc: 1 mirror final, 1 media, 2 band, 2 match, 1 fast, 6 or 18 grades, 1 final = 14 / 26] | - |

**Work per job**
| What | Number | Source |
| --- | --- | --- |
| Picture check | at most 50 ms CPU per still; 9 pictures a session (photo, 6 grid, 2 random) give about 450 ms [calc] | DC-M4-3, m4 section 4.2 |
| Similarity | compare at most 300 ms p95 per session; at most 50 sessions per shared key; about 16 rows per answer; 1.9 million rows, 300 to 350 MB for 20,000 x 6 | m4 section 5.2, DC-M4-7 |
| Free plan CPU | 10 ms | DC-M4-9 |
| Watermark | still 40 ms, clip 600 ms | DC-M6-3 |
| PDF | 5 s each, 50 in 5 min; free 10 browser minutes a day | DC-M6-2 |
| Database round trips | mirror stage at most 12, `scoring_fast` at most 10 | m4 4.3, m5 4.8 |
| Triage | 2,000 in 5 s; 20,000 in 5 min | DC-M6-6 |
| Consumers | batch 10, 15 retries; scoring `max_concurrency` 40, 3 calls each | bridge section 6 |
| Evidence per session | at most 20 MB of events; still at most 80 kB, clip 500 kB; `edits.ndjson` about 180 bytes more per line; replay file at most 1 MiB per answer | m4 sections 4.2, 5.2; p4 A4-21; m6 4.7 |
| Uploads allowed | 20 per 10 min; caps 6 grid, 2 random, 6 event stills, 3 clips | m4 section 4.2 |
| Extra events | `face.stat` and `speech.stat` every 30 s, heartbeat every 10 s | m4 sections 4.6, 6.2 |

**Calls to the language model**
| What | Number | Source |
| --- | --- | --- |
| One call | about 1,500 tokens in, 400 out; output counts tenfold for quota: 5,500 quota tokens (Haiku) | m5 section 4.8 |
| Drive of 2,000 x 6 answers | 12,000 first passes in 9 min; a quarter near the cutoff: 6,000 more in 5 min | m5 section 4.8 |
| **Quotas to request (ABH-87)** | Haiku **1,330 requests and 7.3 million quota tokens a minute**; Sonnet **1,200 requests a minute**, token figure open (DC-M5-3) | m5 section 4.8 |
| Limits | 65 calls per session at most (3 x 20 + 5); 20,000 a day per org; drafting 10 a minute | m5 4.8; bridge 6 |
| Limits against one drive of 2,000 | 18,000 calls = 90 % of the daily budget, before last-question checks and repeats [calc] | - |
| Drive of 5,000 | 45,000 calls: 2.25 times the budget; stops until it is raised [calc] | - |
| Drive of 20,000 | 180,000 calls: 9 times the budget; about 140 min at the requested quotas, over the plan's 2 h [calc] | - |
| Cost | at most 3.2 rupees per written test | DC-M5-3 |

What the specs measure themselves: 200 sessions (m5 AT-01), 2,000 x 6 against a simulated service (m5 AT-03), 2,000 on the board and 2,000 results (m6 AT-14, 18), 20,000 people in triage (m6 AT-17), 20,000 x 6 answers for similarity on a scratch database (DC-M4-7). None is on staging.

---
