# Spec — M8 part 1 · Register of deferred gates

Part of `specs/m8-beta-gate.md`. **Nothing that a milestone from M0a to M7 postponed may be lost.** Four working papers in
`docs/progress/m8-spec/` hold all 408 collected rows with their source lines: `rows-a.md` (M0a, M0b, D1, audit; 118),
`rows-b.md` (M1, M2; 93), `rows-c.md` (M3a, M3b; 102), `rows-d.md` (M4 to M7; 95). This file joins what belongs together, gives every piece **one owner**,
and says what closes it. §8 proves that each of the 408 ids is here.

**How it was collected (2026-12-23).** Read in full: all milestone summaries, the main reviews of M0a to M3a, the specs of M4 to M7, the M3a spec, the
handoffs and findings of M3a and M3b, the prep papers of M4 and M5. Searched by at least 22 patterns with counted hits: every other review, the specs of M0 to
M3b, all ADRs, `scripts/ops/README.md`, LOG, FOUNDER-QUEUE, build-notes, the audit of 2026-11-28 (each paper has its log). Not proved: that a document
nobody named holds one more. M8 BUILD 1 repeats the search on the merged documents (AT-M8-R1), because M3b to M7 will add rows.

**Words.** *Gate* = M8 cannot pass while it is open. *Choice* = the plan asks for it, but it needs people or time that may not be there: the founder decides
(row in `m8-beta-gate.md` §8). *Record* = must be written down or answered; it does not hold the gate. *Later* = the founder moved it on 2026-12-24 (§8.1 there); the row names until when. *Way (a)* = holds the gate only if Claude grades the written answers (§7.5 there); else it is closed as "not used" and opens again with the switch. Owners: **L** load, **O** operations, **S** security
and fixes, **D** database, **R** release and production, **U** devices and accessibility (streams of `m8-beta-gate.md` §6), **F** founder, **P** outside people.

## 1. Load and speed
| Id | What must be proved | How, and the evidence | Needs, waits for | Owner | Class | From |
| --- | --- | --- | --- | --- | --- | --- |
| R-01 | 20,000 at once, 20,000 starts in 60 s, 5,000 and 15,000 batches a second, a full lobby without a refusal for honest people | AT-M8-L11, two green runs | paid plans, all of M4 to M7 merged | L | Gate | C-01 C-08 M2-01 M2-40 A-D1-29 DG-X-14 |
| R-02 | The postponed run AT-M3a-27 with 2,000 sessions, and its script | AT-M8-L10 | Workers Paid | L | Gate | C-02 C-03 |
| R-03 | 50,000 over the platform | AT-M8-L16, run L8 | budget | L, F | Later: M13 (F-M8-2) | DG-X-02 |
| R-04 | Band, MCQ and typing results in under 30 s p95 on staging; the slow result of D1 (72.1 s) is gone | runs L2, L4, L6 with time per stage | R-06 | L | Gate | A-D1-03 DG-M4-16 DG-M4-17 DG-M5-06 |
| R-05 | Every database login works through Hyperdrive on staging, no stage asks for more connections than it has, the pooler carries the sum | one candidate flow and one job per login; connections per login in L2 to L6 | staging run | L, D | Gate | A-D1-10 A-D1-11 A-D1-32 A-M0b-22 C-05 C-07 M1-12 M2-07 |
| R-06 | The Cloudflare plan carries the real processor time of every Worker | CPU per job kind in the report, at most half of the limit | Workers Paid | F, L | Gate | A-D1-04 C-04 M1-10 M2-03 DG-M4-15 DG-M6-06 |
| R-07 | Queries, locks, the sweep and a deadline change stay fast with 20,000 people in one drive | plans and times on the filled database; the deadline change of 20,000 invitations under 8 s (10.9 s today) | L4 data | D | Gate | A-D1-28 C-32 M2-17 M2-22 DG-M4-12 |
| R-08 | The largest accepted session fits into memory in the jobs and in the session object | both measured at the cap on staging | M4 merged | S | Gate | A-D1-19 |
| R-09 | Loading a 5,000-item package, the largest template call and the 500-item import hold on staging | three measurements | staging | L | Gate | M1-09 M1-13 M1-16 |
| R-10 | Similar answers for a whole drive in time; 60 real sessions from one address in lab mode give no address or device flag | L-T15: AT-M8-L13, L17 | M4 | L | Gate | DG-M4-18 DG-M4-19 |
| R-11 | The live monitor shows a stuck person within 60 s in a drive of 20,000 | L-T14: 200 people stuck on purpose, AT-M8-L17 | M6 | L | Gate | DG-M6-10 |
| R-12 | 50 PDFs with Hindi in 5 min on staging | AT-M7-11 on staging | Workers Paid | L | Gate | DG-M6-05 |
| R-13 | Claude's grades in time with the real service (speech to text: later, with the vendor); drives above 5,000 in 2 h | 200 sessions on staging with the real model, invented answers; for more, the granted quota on paper. The requested quota needs about 140 min for 20,000 people | ABH-86, ABH-87 | L, F | Way (a) for grades (F-M8-5); speech Later: before paid pilots (F-M8-7) | DG-M5-07 DG-M5-08 DG-M5-09 |
| R-14 | The test page opens in under 3 s p95 on 4G | L1 in a throttled browser and once on a phone | M4 | U | Gate | DG-X-03 |
| R-15 | A test costs what the plan assumes | L-T17: cost table per format, AT-M8-L17 | L4 | L | Gate | DG-X-07 DG-M5-16 |
| R-16 | A short database fault at the start costs no test time; after an outage the sweep brings back what the queue lost; a broken connection leaves nothing half written | L7 with faults; the sweep handles 50 rows a minute today, so 20,000 lost results would take 6.7 hours. Target 30 min (L-T16), with parallel reads and its query under the 15 s limit | M8 fix | S, D | Gate | C-39 A-AUD-17 C-33 A-D1-34 |
| R-17 | **2,000 invitations in under 10 min** on staging and at the granted rate; mail is slowed before work is claimed, one org cannot hold up another, one consumer stays one | AT-M8-L15, and a bulk run above 5,000 invitations | M2 fix, SES | S | Gate | M2-02 M2-19 M2-20 M2-21 |
| R-18 | A booked drive is prepared by a written list and one rehearsal: database size, quotas, daily limits, bandwidth of the site | `docs/runbooks/drive-day.md`, rehearsed before L4 | M7 | O | Gate | DG-X-08 M2-39 |
| R-19 | A 90 s voice answer arrives in under 2 min from a real cheap phone on staging | phone on a slow line, three times | M3b on staging | U | Gate | C-45 |

## 2. Recovery, alerts, incidents
| Id | What must be proved | How, and the evidence | Needs, waits for | Owner | Class | From |
| --- | --- | --- | --- | --- | --- | --- |
| R-20 | Database back within 2 h with at most 2 min lost; deletions, withdrawals, under-18 marks and revoked rights in force before it serves anybody | restore drill, `m8-operations.md` §2 | Supabase paid plan with recovery window | O, F | Gate | A-M0a-05 A-M0b-06 DG-M7-01 |
| R-21 | The daily copy of reports and decisions can be opened and read | part of the drill | M7 | O | Gate | DG-M7-16 |
| R-22 | Accepted evidence files are protected against deletion in their one place, and we say openly that there is only one | loss test with every login a Worker holds; the sentence in `restore.md`, the contract and G-13. No second copy for the beta (F-M8-9), decided again before paid pilots | M7 | O | Gate | DG-M7-17 |
| R-23 | A session object that gave up can be made to deliver again | operator tool and test, `m8-operations.md` §5 | none | O | Gate | C-10 |
| R-24 | An alert reaches the phone in under 2 min | timed failure, three times, one of them at night | alert service | F, O | Gate | A-M0a-06 DG-M7-02 |
| R-25 | A test error arrives in Sentry without personal data, and the two session alerts fire | event id and two test notices with date | founder reads Sentry | O, F | Gate | A-M0a-04 C-09 |
| R-26 | What only the edge log knows reaches a person: a late tail lost, a withdrawal not stored, a lost recording, a reminder not sent, many codes for one invitation | an alert on each event, fired once on purpose | channel for edge events | O | Gate | C-12 C-66 C-67 |
| R-27 | An operator can finish a withdrawal the api refused for good | runbook and one exercise | R-26 | O | Gate | C-65 |
| R-28 | The status page is live and availability is measured. A month's figure cannot exist at the gate | recorded outage on staging | Better Stack | O, F | Gate (page, measurement and alarm); the figure Later: from the first real drive on (F-M8-18) | DG-M7-07 DG-X-04 |
| R-29 | No personal data of candidates in any log | planted names, mails, phones, answers; scan of Workers Logs, Sentry and CI after L2 and L4 | L2 | S | Gate | A-M0a-07 A-M0a-14 A-AUD-23 DG-M7-22 |
| R-30 | The team can handle an incident and a breach | tabletop, `m8-operations.md` §4 | runbooks | O, F | Gate | DG-M7-03 |
| R-31 | The support mailbox answers (it works, founder 2026-12-24), every org has a grievance contact, and Trace has a named grievance officer | one mail answered; query with zero rows; name in the notice | founder | F | Gate | C-50 C-51 DG-X-12 |

## 3. Security
| Id | What must be proved | How, and the evidence | Needs, waits for | Owner | Class | From |
| --- | --- | --- | --- | --- | --- | --- |
| R-32 | Nothing was left unread: the audit areas never reached, and an answer for each of the 88 Low findings nobody took | fresh reviewer per area; triage table | all merged | S | Gate | A-AUD-28 A-AUD-29 |
| R-33 | No M4 or M5 migration mixes quality and integrity by indirect ways; packed build output holds no secret | two reviewer lines by hand | M4, M5 merged | S | Gate | A-M0a-11 A-M0a-13 |
| R-34 | Settings of the repository, the actions, the tokens and the AWS rights are what our list says | settings read back, list of checksums | GitHub, Cloudflare, AWS settings | F, S | Gate | A-M0a-16 A-M0a-17 A-M0a-18 A-M0a-21 A-M0a-22 |
| R-35 | The ignored advisory is looked at again; Node 24 before Node 22 ends on 2027-04-30 | green CI | none | R | Gate | A-M0a-15 A-M0a-20 |
| R-36 | The api hardening the audit put at M8, and the open items M1-18, M1-27, M2-23 | one test each; the reader needs its own Opus security review | none | S | Gate | A-AUD-30 M1-18 M1-27 M2-23 M2-45 |
| R-37 | Staff sign-in: the open items, the same settings on every environment | tests, settings read back | Supabase paid plan | S, F | Gate | A-M0b-11 A-M0b-12 A-M0b-14 A-AUD-15 |
| R-38 | Database rights and slot functions: the open items of the reviews and the audit are closed; a table without tests turns the check red | pgTAP and catalog checks with a failing example each | none | D | Gate | A-M0b-07 A-M0b-10 A-M0b-13 A-AUD-09 A-AUD-10 A-AUD-13 C-35 C-93 M2-46 M2-48 |
| R-39 | Keys and contact data follow the design, and a rotation can be carried out | rehearsed rotation on staging | M7 | S, D | Gate | A-AUD-24 A-AUD-32 M2-32 M2-47 C-22 |
| R-40 | Operator scripts refuse a wrong project and check the server certificate; the import rule sees indirect ways | refusal tests | none | O | Gate | A-M0b-15 A-M0b-17 A-M0b-18 |
| R-41 | Scanner rules extended (A-AUD-22); hygiene of test reports (A-D1-14, M1-38) | rules with cases; tests. **Evidence so far:** full history of all refs searched on 2026-12-24, no real secret; record with the supervisor | none | **M3b fix round** (supervisor, 2026-12-24); M8 only checks | Gate | A-AUD-22 A-D1-14 M1-38 |
| R-42 | Lifetime of outbox entries on staging settled; no outbox in production | alarm with test, or a decision; `check-no-demo-outbox` on the production build | none | S | Gate | A-AUD-14 |
| R-43 | The open media items are closed; settings of the bucket read back | tests; bucket settings read back | M6 | S | Gate | A-D1-13 A-D1-20 A-D1-39 |
| R-44 | M1-22 and M1-33 (item delivery) are closed | tests. M1-33 was put at M10, which rule 6 does not allow | none | S | Gate | M1-22 M1-33 |
| R-45 | The model provider stores nothing, checked on a schedule | check runs, alert tested | ABH-87 | O | Way (a), and from the first call to the real model on | DG-M5-15 |
| R-46 | A customer's system can use the api and check a webhook on staging | small client | M7 | S | Gate | DG-M7-18 |

## 4. Small faults that nobody took
| Id | What must be proved | How, and the evidence | Owner | Class | From |
| --- | --- | --- | --- | --- | --- |
| R-47 | Mail before a real provider: early events are matched, an unclear answer never sends twice, one bad row holds up nobody, uncertain delivery is shown | one test each | S | Gate | M2-18 M2-24 M2-25 M2-26 M2-27 M2-28 M2-29 M2-30 |
| R-48 | Jobs and api on the database: timeouts set by the code and not only by a script, real savepoint, deadline change with a started person, paging, the helper item A-D1-33, outage entries with own numbers | one database test each | D | Gate | M2-31 M2-33 M2-34 M2-35 A-D1-27 A-D1-33 |
| R-49 | Authoring: hand-over between sections on a hung network, stale save, publish digest, duplicate check and lease of drafts, open imports, preset values, lists above 500, growth of copies, default rubric, results list with two cutoffs | one test each. **Only a dated answer of the founder may accept one without a fix** | S | Gate | M1-19 M1-21 M1-23 M1-24 M1-25 M1-29 M1-36 M2-38 A-D1-25 A-AUD-08 |
| R-50 | Team invitations work on staging, and A-022 is closed. **The deploy gives the jobs Worker no database address, so the founder's two secrets are not enough** | one invited member on staging | R, S, F | Gate | A-AUD-20 A-AUD-21 M1-11 M1-37 |
| R-51 | Test tools: no foreign codes, no deploy between a deploy and its test, changed extension functions are noticed, small open notes of D1 | tests; what stays open is listed in the summary with a reason | S | Record | A-D1-12 A-D1-15 A-D1-16 A-D1-18 A-D1-35 A-D1-40 M1-39 |
| R-52 | Day-one checks on the hosted services never recorded: rights of a caller, import worker under the real page rules, two publishers at once, library limit | four lines in the report | R | Gate | M1-07 M1-08 M1-14 M1-17 |

## 5. Staging as a whole, devices, accessibility
| Id | What must be proved | How, and the evidence | Needs, waits for | Owner | Class | From |
| --- | --- | --- | --- | --- | --- | --- |
| R-53 | The whole flow works on staging on the release commit. **The last full run there is D1 code of 2026-11-02**, and a push to `main` never starts one | all browser suites of D1 to M7 against staging | workflow change | R | Gate | A-D1-02 DG-X-01 C-52 C-53 C-64 M1-15 M2-12 DG-M6-11 |
| R-54 | Deleting an attempt on staging leaves nothing in database, files, objects and logs | AT-M7-01 on staging; again with 20,000 (AT-M8-L14) | M7 | O | Gate | DG-M7-04 C-17 C-89 |
| R-55 | Real mail: sending, delivery and bounce events, the smoke test that was never written, sign-in codes for recruiters, the notice clock of rule 4 | AT-M2-12; simulator round trip; one real invitation to the founder | SES approval, founder steps F-2 to F-5 | S, F | Gate | M2-04 M2-05 M2-06 DG-M6-07 C-70 A-M0b-19 |
| R-56 | A payment in test mode gives credits once and an invoice | end to end | Razorpay test keys | S, F | Gate | DG-M7-05 |
| R-57 | Real money, real invoices, the stop when credits run out | first live order, checked by the accountant | F-M8-10 | F | Later: before the first paying customer (F-M8-10) | DG-M7-06 DG-M7-13 DG-M7-21 |
| R-58 | Recordings are deleted at the real speech and message vendors | reference on the receipt | ABH-86 | S | Gate, once a vendor is used | DG-M7-08 |
| R-59 | Old audit months can be dropped | one run on staging | M7 | O | Gate | DG-M7-23 |
| R-60 | A blind person can take the test, read the report and answer, with NVDA, in English and Hindi | recorded checklist | NVDA, a tester | U, P | Gate, before the first real candidate (founder, 2026-12-24) | C-46 DG-X-05 |
| R-61 | Capture p99 under 50 ms and one look a second on a real 4 GB laptop, never blocking | 10 min on the device | the laptop | U, F | Gate | DG-M4-04 DG-M4-05 |
| R-62 | Firefox, Edge and Safari do what we promise, face detection and recordings included | table per browser | the borrowed iPhone (about 40 minutes) for Safari there; Safari on a laptop needs a Mac, still missing | U, F | Gate | C-68 C-69 DG-M4-13 |
| R-63 | A real phone and laptop: closed page, killed browser, hidden page against the 2-minute limit, Indian keyboards | table with times; on the iPhone the same list, in the same 40 minutes as R-62 | the founder's phone, the borrowed iPhone | U, F | Gate | C-25 C-31 C-34 C-54 C-55 DG-M4-14 |
| R-64 | A changed address on the deployed page, the link cache, the results file in real Excel | three short checks | staging | U | Gate | C-06 C-38 DG-M6-15 |

## 6. Production, release, people
| Id | What must be proved | How, and the evidence | Needs, waits for | Owner | Class | From |
| --- | --- | --- | --- | --- | --- | --- |
| R-65 | Production exists apart from staging, and no staging credential reaches it | `m8-production.md` §2 | second accounts | R, F | Gate | A-M0a-19 DG-X-13 |
| R-66 | No older commit over a newer one; production pages name production addresses; caching stays off on every database binding; passwords change without an outage | tests, smoke, rehearsal | none | R | Gate | A-M0a-08 A-AUD-31 A-D1-30 A-D1-31 |
| R-67 | **Production can send mail at all: today the code refuses every provider there. It stood in no list** | factory test, one real mail | SES approval | R | Gate | M2-36 |
| R-68 | The switch "real candidates" is on and refuses stand-ins; no test pinned to notice version 1, and no voice test from before M5 | audit row, refused run, query with zero rows | founder's yes | R, F | Gate, last step | DG-M5-14 C-47 C-40 |
| R-69 | A running test survives a release, and a rollback works after a migration | `m8-release.md` | none | R | Gate | supervisor, 2026-12-23; `rows-c.md` C-52 |
| R-70 | Counsel has read notice, reasons, one-year rule, legal hold, sentence on places, contract with customers, line about client packs | written answers | counsel | P, F | Gate | A-M0a-23 C-49 C-102 DG-M6-08 DG-M7-11 DG-M7-12 DG-M7-14 DG-M7-19 DG-X-10 |
| R-71 | Every Hindi sentence is right | no text left `pending` | native reader | P | Gate | C-48 DG-X-09 M2-41 |
| R-72 | The bank holds 250 reviewed questions for the first job, 40 % of the number questions vary, voice questions exist | counts from the bank | writers, reviewers | P | Gate for 250 (F-M8-8); the other 350 Later: during the beta | M1-02 M1-05 C-71 |
| R-73 | 5 recruiters publish from a template in a median of 5 min; the product has typing norms that fit | timed session | 5 outsiders | P, U | Gate | M1-01 DG-M5-19 |
| R-74 | 100 shortlisted people in 15 active minutes; 2,000 in a day | trial with real reviewers | design partner | P, U | Gate | DG-M6-01 DG-M6-02 |
| R-75 | Claude's grades of written answers are within 10 points of people on 85 % of 300 answers, for each rubric; attacks on the real model fail; access, places and retention are right | calibration run of the configuration on the release commit, designed as in `m8-people.md` §6 (thresholds beside the 85 % are a proposal that M5 checks; a second person for 100 answers is recommended, not confirmed) | 300 answers, AWS steps | P, F, S | Way (a) (F-M8-5). Until it passes, people grade: R-94 | DG-M5-01 DG-M5-10 DG-M5-13 DG-M5-17 |
| R-76 | Rubrics are approved by an expert | `approved_by` on each | expert | P | Gate for Trace's templates | DG-M5-11 |
| R-77 | **At the gate:** a spoken answer without a vendor goes to a person, who listens and grades, and the score is finished (AT-M6-28, 29 on staging). **Later:** a vendor, its adapter (**no milestone builds it**), error by accent, speaking level, speaker count, spoken attacks | run on staging; later trial, ADR, measurements | vendor, raters | F, P, S | Gate for the way by a person; the vendor Later: before paid pilots (F-M8-7) | DG-M5-02 DG-M5-03 DG-M5-04 DG-M5-05 DG-M5-12 DG-M4-09 |
| R-78 | The study of 500 sessions: precision 90 %, false alarms under 5 %, no group gap above 1.25, and everything that waits for it: clips, the rules on typing and similarity, and the side-by-side view of similar answers, which M6 does not build (owner M11, with the rule) | study report | 500 consenting adults | P, F | Later: before paid customers (F-M8-6) | A-D1-36 DG-M4-01 DG-M4-02 DG-M4-03 DG-M4-06 DG-M4-07 DG-M4-08 DG-M4-10 DG-M4-11 DG-M6-03 DG-M6-04 DG-X-06 |
| R-79 | SMS, WhatsApp, Excel invitations | adapters after registration | DLT, WhatsApp, ADR | F | Later: when a partner needs it (F-M8-4) | M2-08 M2-09 DG-M6-13 |
| R-80 | Each task of a person has an owner and a date; one partner has signed | `m8-people.md` | founder | F | Gate | A-D1-38 |
| R-81 | Things to watch in the first drives: replies within 5 working days (measured, F-M8-18), answers with a wide spread of grades, how often accommodations are declared, retuning every two weeks, the employer's check of people without a camera at the next interview (F-M8-16; the notice says so), hours of grading for each person, every flag looked at by a person (F-M8-6), minutes of listening for each person | one page "first drives" in `drive-day.md` with a name for each | partner | O, F | Gate (page, and the measurement of the 5 days with its alarm) | DG-M4-20 DG-M4-21 DG-M4-22 DG-M5-20 DG-M6-12 |
| R-82 | The EU AI Act file is started | skeleton in `docs/legal/` | none | O | Record | DG-X-11 |

**Found while this spec was written; no earlier document names them:**
| Id | What must be proved | How, and the evidence | Owner | Class |
| --- | --- | --- | --- | --- |
| R-83 | Security logs are kept 180 days in a locked store of their own in India and then end by themselves; the period is a setting; no text promises that a deletion reaches them; the 6-hour report is in the runbook | ADR-047, AT-M8-O12, `m8-operations.md` §3.1 and §4; counsel, `m8-people.md` §2 questions 6 and 7 | O builds (BUILD 2); lead connects the Workers; D the read of the sign-in log; P | Gate |
| R-84 | The sentence on where data are is true: answers of a running test lie mostly in Singapore | DC-M8-3; notice and contract say it, counsel has read it | P, F | Gate (F-M8-3: accepted on these two conditions) |
| R-85 | An open page survives a release although its later files are gone | `m8-release.md` V-9 | R | Gate |
| R-86 | After a restore, withdrawals of the lost minutes are in force before staff can sign in, and no mail goes out twice | `m8-operations.md` §2.4 steps 7 and 8 | O, D | Gate |
| R-87 | Backups end within the promised 30 days: recovery window and daily copy at most 14 days each | AT-M8-O11 | O | Gate |

| R-92 | The AWS account has left the Free plan. That plan ends after six months or when the credits are used up; AWS then closes the account, with our encryption key and mail identity in it, and deletes it 90 days later. The account existed on 2026-10-11 | end date and credits read now; plan read back after the upgrade; budget alert set | F | Gate (G-15): before the first real candidate, **and in any case before 2027-04-11** |
| R-93 | We know whether DPDP Rule 8(3) lets us delete a candidate's data within a year, and M7 can change every period without a rebuild | counsel's written answer to questions 1 and 2 (`m8-people.md` §2); a changed period on staging | P, F; M7 for the settings | Gate for the answer. A longer period is a founder row of its own |
| R-94 | People can grade a whole drive: written and spoken answers reach a person at once, in English and Hindi, the score is finished, no model is called, and the graders of the first drive are named | way (b) of `m8-beta-gate.md` §7.5, run on staging with 200 people's answers in the queue | S, U; F, P for the names | Gate in way (b); the spoken part always (R-77) |

R-87 takes over DG-M7-15.

**Defects found by M3b's browser tests in the night to 2026-12-24** (reported by the supervisor). Fixed by M3b; M8 checks them on staging and on real phones (stream U, with R-63).
| Id | What must be proved | How, and the evidence | Owner | Class |
| --- | --- | --- | --- | --- |
| R-88 | The test page and a voice recording survive a jump of the device clock | clock set forward and back in a test, on a phone and a laptop | M3b; check U | Gate |
| R-89 | No recording is left on the device after a slow reload | slow line, reload during the upload, then the store of the browser is empty | M3b; check U | Gate |
| R-90 | The code for the status page is really sent (missing since M2) | one status login on staging with a mailed code | M3b; check U | Gate |

**Accepted for the beta, looked at again before M8** (supervisor, 2026-12-24). No detail here; it is in the notes of M3b.
| Id | What must be proved | How, and the evidence | Owner | Class |
| --- | --- | --- | --- | --- |
| R-91 | M3B-REV-18 (Low, edge) was looked at again, and it is either changed or accepted once more in writing | dated line in the security record | S | Gate: the look, not a change |

**Answers only the founder can give, already in the queue.** **Before the gate**, open: DG-M5-18. **Answered on 2026-12-24 at noon:** A-D1-37 with C-36 (a later "under 18" before the start always wins and blocks; **M4 builds it with M4-b**, M8 attacks it in the security pass) · M2-44 (said by mistake: stays blocked in that drive for the beta) · M2-16 (date of birth in an invite file: stays refused).
Others (Record; a default is built): A-AUD-04 A-AUD-25 C-26 C-27 C-28 C-29 C-88 C-98 DG-M4-23 M1-31 M1-40 M1-41 M2-13.
**A check for the lead with access to Linear**, on day one: DG-M6-14, together with the lines of ABH-80 and ABH-81 (DC-M8-9 of the main file).

## 7. Not M8's work
**Built or tested by a milestone that is still open.** M8 only checks that its summary closes the row:
- **M3b:** A-D1-07 A-D1-09 C-21 C-23 C-56 C-57 C-58 C-59 C-60 C-61 C-62 C-63 C-94 M1-32
- **M4:** A-AUD-01 A-AUD-02 A-AUD-03 A-AUD-05 A-AUD-06 A-AUD-07 A-AUD-16 A-D1-21 A-D1-26 C-41 C-43 C-78 C-79 C-80 C-81 M1-42 M2-42
- **M5:** A-D1-24 C-72 C-73 C-74 C-75 C-76 C-77 M1-06 M1-26 M1-34 M1-35
- **M6:** A-M0a-09 A-M0a-10 A-M0b-04 A-M0b-21 C-14 C-15 C-42 C-44 C-82 C-83 C-84 C-85 C-86 C-87 DG-M6-09 M2-14 M2-43
- **M7:** A-M0b-05 C-11 C-16 C-90 C-91 C-92 DG-M7-09 DG-M7-10 DG-M7-20 M1-28 M2-37

**Early hardening** (supervisor, 2026-12-24): M2-48 goes into the M3b fix round · M2-45 and A-M0b-11 become one small piece after it, owner the supervisor until a chat is named. M8 checks the result in R-36, R-37 and R-38.

**Hand-overs the receiver does not mention.** The exact sentence for each spec; the supervisor passed them on; revision 4 of the M7 spec (`dde97b19`) has taken in most of its row:
| To | Sentence (four more on releases: `m8-release.md` §7) |
| --- | --- |
| M4 | "Count and length of help windows are context for a reviewer (C-79)." · "Notice v3 names the storage region of answers in a test (F-M8-3)." · **New, 2026-12-24, noon; replaces the sentence of the morning:** "The notice says that Claude or a person grades written answers and that people listen to and grade spoken ones; both stay true when the way changes (F-M8-5, F-M8-7)." · "The notice says that the employer checks people without a camera at the next interview (F-M8-16)." · "The sentence on logs matches the list in `m8-operations.md` §3.1: a network address is kept only for staff sign-in and refused calls; the logs are kept 180 days and are gone at the latest after 190." |
| M5 | "The consistency check of the last question has its own deferred row, validated with the study (DG-M4-08)." · "Answers with a spread above 20 points are listed by an operator command (DG-M5-20)." · "Drives above 5,000: quota and daily budget are raised by `drive-day.md` (DG-M5-09)." · **New, 2026-12-24:** "With real candidates and no speech vendor, a voice item is held for a person at once (reason `vendor`): it calls no stand-in and waits for no age limit; written items of the same test are graded by the model meanwhile (F-M8-5, F-M8-7)." · **New, noon:** "With real candidates and no configuration that passed its calibration, a **written** item is held for a person at once as well: no call to a model, no stand-in, no wait for the age limit, no alert for each item. A test version whose first session was graded that way stays with people; the switch to Claude is an audited operator act and holds for versions nobody has graded yet and whose written items all use a rubric of the passed run (M5-7)." · "`quality_cards.calibrated` stays null, and nobody sees 'not calibrated', when only people graded the written items." · "M5 checks the thresholds of `m8-people.md` §6 and stores them with the run, for each rubric." |
| M6 | "The console shows prep time used, bytes received and contact beside the reason of a retake (C-82), and marks late, over-long and unverified recordings (C-83)." · "After a 503 the invitation list reloads before a resend is offered (C-87)." · "The results list shows the cutoff each person was measured against (A-AUD-08)." · **New, noon:** "The grading page stays usable when it holds every written and spoken answer of a drive of 200, not only single held ones, and shows how many are left." |
| M7 | "`cand_viewers()` leaves out console, integrity, cut, panel and picture views until the notice is sent, and includes `voice.play` afterwards." · "The data download lists everything that was recorded, unused flags included." · "`private.reply_window` and `release_due_reports` read the org's settings." · "A deletion covers every attempt of the group." · "The calibration set is in the inventory, 12 months after its last run." · "Notice version 4 names client packs." · "M0B-DB-1 is fixed as its review asked, not only named in the runbook (A-M0b-07)." · "A withdrawal reads the session's own state (C-92)." · "`org_close` has an operator-only way without the 30 days of grace: only for an org that was marked as a load org when it was made, and never in a database where `real_candidates` was ever on." · "The inventory and the scan know the prefix `journal/` (14 days) and the class `logs` (F-M8-17), which has its own end and is **not** searched by the scan: the scan proves that the link to the person is gone. No text promises that a deletion reaches the logs; the receipt names the day they end (`m8-operations.md` §3.1)." · "Every period is a setting, because DPDP Rule 8(3) may ask for a year from May 2027 (R-93)." · "The recovery window is at most 14 days." · "The last fixes of this spec are reviewed on day one (DG-M7-20)." · "`erase-invitation.mjs` records the withdrawal before it deletes." |

**The plan itself places these later** (build-order rule 6): external accessibility audit and TalkBack → Phase 2 · penetration test and security pack → M13 · wrong-variant
detection, item statistics, exposure caps → M10 · second camera, overturn dashboard, supervised re-attempt → M11 · client workspaces → M12 · code → M9 · video, phone mode, more
languages, parental consent, single sign-on → Phase 2. **M1-03** (difficulty of variants within 0.1) needs thousands of answers and cannot pass at M8: it moves to M10 (Q58, confirmed by the founder on 2026-12-24, F-M8-11).

**Done or accepted, with the record:** A-AUD-11 A-AUD-12 A-AUD-18 A-AUD-19 A-AUD-26 A-AUD-27 A-D1-01 A-D1-05 A-D1-06 A-D1-08 A-D1-17 A-D1-22 A-D1-23 A-M0a-01 A-M0a-02 A-M0a-03
A-M0a-12 A-M0a-24 A-M0b-01 A-M0b-02 A-M0b-03 A-M0b-08 A-M0b-09 A-M0b-16 A-M0b-20 C-13 C-18 C-19 C-20 C-24 C-30 C-37 C-95 C-96 C-97 C-99 C-100 C-101 M1-04 M1-20 M1-30 M1-43 M2-10 M2-11
M2-15 M2-49 M2-50.

## 8. Checks of this register
| AT | Proves |
| --- | --- |
| AT-M8-R1 | The search of 2026-12-23 repeated on the merged documents of M3b to M7: every new postponed check has a row |
| AT-M8-R2 | `scripts/check-register.mjs` (**new**): each collected id stands in this file exactly once, or in a row that names it as its second place; every Gate row has an owner, and at the gate a link to its evidence |
| AT-M8-R3 | At the review a fresh reader opens the evidence of every Gate row; "done" without evidence counts as open |
