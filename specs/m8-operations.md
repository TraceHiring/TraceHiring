# Spec — M8 parts 3 and 4 · Recovery, alerts, incidents, security pass, accessibility pass

Part of `specs/m8-beta-gate.md`. Streams **O** (recovery, alerts, incidents), **S** (security), **U** (accessibility). M7 builds the runbooks, the daily copy, the deletion
ledger, `restore-check.mjs` and the status page (`specs/m7-compliance.md` §4.9); M8 proves them and adds what is marked **new**. This is not legal advice; counsel
confirms every duty by law (ABH-89).

## 1. What must be proved
| # | Target | Source |
| --- | --- | --- |
| O-T1 | The database is back with at most 2 minutes lost, within 2 hours | plan §12, plan-conflicts #16 (founder, 2026-10-11) |
| O-T2 | An alert reaches the phone in under 2 minutes | ABH-80 |
| O-T3 | No personal data of candidates in any log | ABH-80 |
| O-T4 | Evidence that was accepted is not lost | plan §12 |
| O-T5 | A tenant is told of a breach within 24 hours, the Board within 72 | plan §10.1 |
| O-T6 | Running tests go on while the database is away | plan §8; proven in M3a, seen again in the drill |

## 2. Restore drill
### 2.1 What the plans can do
| | Supabase Free (today) | Pro with point-in-time recovery |
| --- | --- | --- |
| Backups | none that we may rely on: Supabase tells Free users to export by themselves | any moment of the last 7 days (about 100 USD a month), 14 (200) or 28 (400) |
| Loss at worst | everything since our last own export | **two minutes, says Supabase. That is exactly our limit, with nothing in reserve** |
| Time to restore | not possible | **no figure is published**; it grows with size and with the changes since the last full backup |
| Price | 0 | from about 125 USD a month: plan 25, size covered by the credit, recovery 100. The spending limit of the plan does not cover the recovery part. One day costs about 3.30 USD |
So the present plan can prove nothing of O-T1. The drill needs F-M8-1.

**What recovery at Supabase does not cover:** when the project or the account itself is gone, its backups are gone too. Then only our daily copy is left (reports
and decisions, up to 24 hours old) and the files in R2. The 2 minutes hold for a damaged database, not for a lost account. Said openly in `restore.md`; F-M8-9 offers more.

### 2.2 Two ways, both timed
| Way | When | Good | Bad |
| --- | --- | --- | --- |
| **In place** (main way) | wrong delete, bad migration, damaged data | address and keys stay | the project is away the whole time; the present state is overwritten, so export it first when it can still be read |
| **Into a new project** | to compare, or when "in place" fails | the source stays | marked beta; new address and keys, sign-in settings and all add-ons must be set again; timed jobs inside the database start at once |

### 2.3 Steps
Before: a staging project of realistic size (the data of L2 or L4 are ideal), recovery switched on for at least 24 hours, a marker row every 10 seconds, ten synthetic
people in a test, one deletion and one mail inside the last 5 minutes. The founder does not know the exact minute.
1. **Alert.** The clock of the 2 hours starts when the phone rings.
2. **Stop the outside.** Maintenance mode (**new**: a variable of api and jobs; api answers `503 maintenance` to every write of staff, jobs claim nothing), queue delivery paused. The edge
   stays up: running tests go on and results wait in R2.
3. **Choose the moment**, write it down, export the present state if it can be read.
4. **Restore.** Note begin and end.
5. **Logins.** Set new passwords for all database logins with the ops script. Whether old ones survive is not documented; the drill records what happened.
6. **Delete again what was deleted.** Replay the deletion ledger before anything reads the database.
7. **Close the gap.** The last minutes are missing in the database but not everywhere:
   | Lost in the database | Where it still is | Step |
   | --- | --- | --- |
   | Finished tests | `mirror.json` in R2 | queue every result newer than the chosen moment again (**new** option `--replay-since` of `restore-check.mjs`) |
   | Test starts | the session objects | the sweep and the first message of the object; people in a test notice nothing |
   | Consent withdrawals | the lobby object, and the log | list them, record them again **before** anybody can open the data |
   | Mail that was already sent | the provider | nothing is sent twice: messages of the gap are marked "uncertain" and shown to staff |
   | Payments | Razorpay | the hourly check of open orders |
   | Decisions, notices, audit rows of staff | nowhere | list the people who were signed in, ask them to repeat. A notice whose row is lost starts its 72 hours again |
8. **Check.** Catalog checks, role tests on a copy, counts against the daily copy, chain roots, one full synthetic flow, the daily copy opened with the restore role (R-21).
9. **Open.** Resume the queue, end maintenance, watch for 30 minutes.
10. **Page of results:** loss = moment of the damage minus the last marker; time = phone to step 9; what failed; what changes.

**Twice:** once "in place" soon after a full backup, once as long as possible after one, because Supabase says in one place that full backups are daily and in another that they are
weekly. Then once "into a new project". **Pass: both numbers in both runs in place.** A miss of the 2 minutes by the provider's own limit is a founder row, not a pass.

### 2.4 Other losses
| Loss | Proof |
| --- | --- |
| Evidence files (O-T4) | R2 has no versions and no second place. Test: overwrite and delete attempts with every credential a Worker holds; the locked parts refuse. A second copy is F-M8-9 |
| One session object | Cloudflare can take one object back to any moment of 30 days, only from inside its own code. **Not built:** the results are in R2 and the redelivery tool (§5) covers the rest; written down as a known limit |
| The Cloudflare account | code and settings from git in a second account, rehearsed by the production set-up itself (`m8-production.md` §2); files and objects would be lost |
| The founder's PC | `docs/progress/RESTORE.md`; try it once on another computer |

## 3. Alerts
**Path.** Better Stack on a paid licence checks every 30 seconds and can phone numbers in India: about 45 seconds and the ringing. Its free plan checks every 3 minutes and does
not phone, so it **cannot** meet the 2 minutes. Sentry stays for errors, by mail. Price about 34 USD a month (F-M8-1). It must not be the only path that a part of ours is
able to report: the check from outside also works when everything of ours is down.

**The edge has no way to report today**, on purpose: it holds no secret. **Decision M8-O1 (new):** it puts `{code, orgId, sessionId}` on a small queue `trace-ops-alerts-<env>`; the
jobs Worker turns the message into an alert. No secret on the edge, no personal data in the message. If the queue is down too, the check from outside and the sweep still speak.

| Event | Rings | Mail | First step |
| --- | --- | --- | --- |
| Health of a Worker or an app fails twice in 30 s | ✓ | | `incident.md` |
| `SessionStrandedError`; `session.mirror_failed`; a late tail lost | ✓ in drive hours | ✓ | `session-recovery.md`, §5 |
| `SweepEnqueueError` 5 in an hour; the minute job has not run for 5 min; a nightly job has not run | ✓ | | R2, queue, cron |
| Any dead letter | ✓ in drive hours | ✓ | replay or drop |
| `withdrawal.unrecorded` | ✓ | | §5. A person took back the consent and the database does not know it |
| `session.voice_lost`; `extra_time.reminder_not_sent`; many codes for one invitation | | ✓ | §5 |
| Database: connections above 80 %, disk above 80 %, processor above 90 % for 5 min | ✓ | | `drive-day.md` |
| Scoring stopped; daily calls or money at 80 % | ✓ in drive hours | ✓ | raise or stop. **No amount is set anywhere: F-M8-1** |
| The model provider's storage or logging is on | ✓ | | stop the lane |
| Deletion failed or overdue; payment without credit | | ✓ | M7 runbook |
| Spending at Cloudflare, Supabase or AWS at 50 and 80 % | | ✓ | the Cloudflare stop halts every Worker of the account, so it is set far above need |
| Audit months under 6; certificate or domain under 30 days; dated exceptions | | ✓ | |
| `contract.unknown_field` (`m8-release.md`) | | ✓ | |
Each alert is fired once on purpose, and the time is written into `docs/infra/environments.md`. **Two minutes are measured three times**, once at night, with the phone on silent and the
caller allowed through. "Drive hours" are a list kept in `drive-day.md`.

**Who answers when the founder sleeps or is ill?** Nobody today. F-M8-12.

**Logs.** Workers Logs last 7 days, database logs 1 day on Free and 7 on Pro. The directions of CERT-In of 28 April 2022, in force now and also for a sole proprietor, ask for logs of the
last **180 days**, and DPDP Rule 6 for **one year** from May 2027. **No document of ours names this.** M8-O2 (**new**): the redacted Worker logs and the database's sign-in logs go to a private R2
prefix every day and are kept for one year; they hold ids, never personal data (O-T3). Deletion then keeps ids in logs for that year: counsel confirms (P-3), M7's receipt says so.

## 4. Incidents
### 4.1 Runbook
M7 writes `incident.md` and `breach.md`. M8 checks that they hold: levels, who decides, how to stop each part (maintenance, pause of the queue, closing a drive, switch of a lane), texts for
customers and candidates in English and Hindi, and a clock with **all** duties:
| Clock | Duty | Source |
| --- | --- | --- |
| **6 hours** from noticing | report to CERT-In (incident@cert-in.org.in, 1800-11-4949): data breach or leak, unauthorised access, attacks on servers and applications, and more. Send what is known, the rest later. **Missing in the plan and in M7** | CERT-In directions, 2022 |
| 24 hours | the customer (tenant) | plan §10.1 |
| without delay | the people concerned: what happened, what may follow, what we did, what they can do, a contact | DPDP Rule 7, from 13 May 2027; the plan wants it at the beta |
| without delay, details within 72 hours | the Data Protection Board | the same |
Only the founder reports to authorities, customers or candidates. Claude prepares the text and never sends it.
**Levels:** 1 = people cannot take or finish a test, or data are exposed · 2 = results or decisions are delayed or wrong · 3 = nobody outside notices.

### 4.2 Tabletop
A tabletop is a talk through a case, with the real runbooks open and nothing switched off. 3 hours in one afternoon, or two evenings.
| Role | Who |
| --- | --- |
| Leader of the exercise, holds the cards, gives one fact at a time | a fresh Claude chat that wrote none of the runbooks |
| Incident lead, decides | founder |
| Technician | the lead chat, may read staging only |
| Contact for the customer | the second person of F-M8-12, or a friend |
| Writer of times | the leader |

| # | Case | Min | Must come out |
| --- | --- | --- | --- |
| 1 | In the middle of a drive the database is gone, 400 people write | 25 | tests go on, starts stop, recruiters are told; the restore begins within 15 min |
| 2 | A recruiter writes: "I can see people of another company" | 35 | stop in 10 min; what was seen, by whom; CERT-In at 6 h, customer at 24 h, people, Board: every form filled in for real, none sent |
| 3 | The private key of the candidate tokens lay in a chat | 25 | emergency steps of the key runbook in the right order; people in a test get their time back |
| 4 | A candidate withdraws consent, the api refuses for good, a recruiter still sees the answers | 20 | data hidden, withdrawal recorded, deletion begun |
| 5 | A release made wrong results for 300 people, 40 of them were rejected on score | 25 | no result changes in silence; new report version, customers told, who decides again |
| 6 | The founder is on a flight and the phone rings | 15 | the second person can stop a drive and tell customers |
| 7 | A newspaper asks whether we film candidates at home | 10 | one true sentence from the notice, nothing else |
**Pass:** every "must" was reached with the runbook and without help from its author; each gap became a change of the runbook, and the changed step was talked through again. The clock times go
into `docs/milestones/M8-evidence/tabletop.md`. Method: NIST SP 800-84 and Google's "Wheel of Misfortune" (§8).

## 5. Tools and duties of the operator (**new**, stream O)
| Duty | Today | M8 builds |
| --- | --- | --- |
| A session object gave up after 24 h | "a developer has to act: there is no tool yet" | `scripts/ops/session-redeliver.mjs`: asks the object, through a named entrypoint without a public route, to send again what it holds. It changes no answer, no time, no state; it writes an audit row. Test on a real object |
| A withdrawal the api refused for good | log line only; the page says "pending" for ever | `withdrawal.md`: find the reason, look whether a consent was given again since, record it through the same database function with the operator's name, tell the person. No SQL by hand |
| The 24 h pass before anybody looks | | the alert of §3 |
| An invitation that never became "started" | `session-recovery.md` | checked against the merged code; the sentence "never set it by hand" stays |
| Dead letters | M7: table, alert, replay | one replay of each kind on staging |
| Scoring limits, spending | M5: limits and an alarm | the amounts, and the line in `drive-day.md` |
| Passwords of the database logins | rotation breaks calls for tens of seconds | two logins for each role, change over without a gap (R-66) |
| Drive day | M7: file without content | list for 48 h, 2 h, 15 min before and after: size of the database, quotas and daily limits, mail rate, link check with one phone, who is awake, sweep and dead letters at zero |
| Every operator action | | runs from one computer with the pinned project, checks the certificate (R-40), leaves an audit row that the customer can see where it touched their data |

## 6. Security pass
**What it is and is not.** An own review at full depth. It does not replace the test by a CERT-In-empanelled company, which comes before paid pilots (M13); the report says so.
**Frame:** OWASP ASVS 5.0, level 2 (253 checks), as the list; each line ends as met with evidence, not applicable with a reason, or finding. Tests are numbered as in OWASP WSTG 4.2.

| Step | What | By |
| --- | --- | --- |
| 1 | **Areas nobody has read** (R-32): spec against code for M0a, M0b, D1, M1, M2; shared packages; process papers. One fresh Opus reviewer for each area, at most 3 at a time | S |
| 2 | **Six lines through the whole product:** candidate against candidate · customer against customer · staff without assignment · customer's keys and webhooks · operator and staff of Trace · what leaves the device | S, security-reviewer |
| 3 | **Every table × every role**, allowed and denied, generated from the live catalog; a table without tests is red (R-38) | D, database-reviewer |
| 4 | **The nine rules**, each with an attack that tries to break it: a blend in an export, a rejection through a webhook, a band raised by an unproven rule, a decision before 72 hours, a second account of the same person, a flag of somebody below the cutoff, a picture without an audit row, under 18 through every entry | S, spec-reviewer |
| 5 | Scan with the `claude-security` plugin over the whole repository; every hit is read by a person or a fresh reviewer. If the plugin cannot run, the step is NOT RUN and M8 cannot pass | S |
| 6 | Dependencies, licences, actions against their published checksums, build output read by hand | S |
| 7 | **On staging, from outside:** headers, limits, old links, foreign tokens, large and broken uploads, a full log scan for planted names (O-T3) | S. Synthetic orgs only; allowed on our own zones |
| 8 | Settings no test sees: GitHub, Cloudflare, Supabase, AWS, Sentry, mail, compared line by line with a list in `docs/infra/` | founder reads, S writes |
| 9 | Rest: 88 Low findings of the audit, each fixed, accepted with a reason, or refuted | S |
**Rules.** A finding needs a proof (a red test or a reproduction). A second fresh reviewer tries to refute each High. Fixes come with a test first and get their own review. After the last fix
steps 2, 4 and 5 run again on the final commit. **The repo is public:** an open weakness is written neutrally, the detail goes to the supervisor, until the fix is on `main` and staging.
**Pass:** no open Critical or High, and, because M8 needs a clean PASS, no open Medium.

## 7. Accessibility pass
Goal: WCAG 2.2 AA on every screen a candidate can see, and a keyboard-only way through the reviewer's work. Method WCAG-EM 2 (W3C, July 2026): scope, explore, sample, evaluate, report.
| Part | How | Who |
| --- | --- | --- |
| Automatic | axe on every state of every candidate screen in English and Hindi, and on the recruiter's main screens; 0 findings. It finds only a part of all faults | U, CI |
| Keyboard | invitation → receipt → report → reply without a mouse; focus always visible and never covered; no trap in full screen, dialogs, recorder | U |
| **NVDA** (free) with Firefox and Chrome on Windows | the same way in English, then in Hindi, with a checklist: name, role, state, change of the timer without chatter, errors, start and end of a recording, the pause, the notice. **One run by a person who uses a screen reader every day** is worth more than ten of ours (P-9) | founder or tester, U writes the list |
| Eyes | 400 % zoom, 200 % text, contrast, no meaning by colour alone, reduced motion, Windows high contrast | U |
| New in 2.2 | focus not covered 2.4.11, dragging 2.5.7, target size 2.5.8, help in the same place 3.2.6, nothing asked twice 3.3.7, sign-in without a memory test 3.3.8 (the mailed code can be pasted) | U |
| Fairness | assistive tools declared: no signal, no lower band, no sentence that lets staff guess why | U with S |
| Fixes | test first, then the part again | U |
**Later by the plan:** the external audit and TalkBack, Phase 2 (F-M8-11). **Pass:** every AA line met or fixed; a rest is a founder row with a way round for the person concerned.

## 8. Acceptance tests and sources
| AT | Proves | Kind |
| --- | --- | --- |
| AT-M8-O01 | Drill twice in place, once into a new project: loss ≤ 2 min, time ≤ 2 h; steps 5 to 8 written down | STAGING, measured |
| AT-M8-O02 | Phone rings in under 2 min, three times | measured |
| AT-M8-O03 | Every alert of §3 fired once | STAGING |
| AT-M8-O04 | Redelivery of a real object that gave up: result arrives once, nothing else changes; a wrong org or a running session is refused | edge test, STAGING |
| AT-M8-O05 | A refused withdrawal is finished by the runbook; a consent given again is not overwritten | database test, STAGING |
| AT-M8-O06 | Maintenance mode: no write of staff, no claim, running tests go on, health says "maintenance" | E2E |
| AT-M8-O07 | Tabletop passed, runbooks changed | record |
| AT-M8-O08 | Log scan: 0 planted values in Workers Logs, Sentry, CI, the one-year store | STAGING |
| AT-M8-O09 | After a restore no mail goes out twice, and a withdrawal of the gap is in force before staff can sign in | database test, drill |
| AT-M8-S01 | ASVS list complete; no open Critical, High or Medium | record |
| AT-M8-S02 | Roles × tables from the catalog, with a failing example | CI |
| AT-M8-S03 | One attack test for each of the nine rules | CI |
| AT-M8-U01 | axe in both languages; keyboard way | CI |
| AT-M8-U02 | NVDA records in both languages; device tables of R-61 to R-64 | record |

**Sources, read 2026-12-23:** https://supabase.com/docs/guides/platform/backups (2026-11-12) · …/manage-your-usage/point-in-time-recovery (2026-10-23) · …/clone-project (2026-11-23) ·
https://supabase.com/kb/troubleshooting/how-long-does-it-take-to-restore-a-database-from-a-point-in-time-backup-pitr-qO8gOG (2026-11-04) · https://betterstack.com/pricing and
https://betterstack.com/docs/uptime/check-frequency/ (no date) · https://www.cert-in.org.in/PDF/CERT-In_Directions_70B_28.04.2022.pdf and FAQ of May 2022 · DPDP Rules 2025 (an unofficial copy:
https://dpdpa.com/DPDP_Rules_2025_English_only.pdf) · https://csrc.nist.gov/pubs/sp/800/84/final · https://csrc.nist.gov/pubs/sp/800/61/r3/final ·
https://sre.google/sre-book/accelerating-sre-on-call/ · https://asvs.owasp.org/ · https://owasp.org/www-project-web-security-testing-guide/ · https://www.w3.org/WAI/test-evaluate/conformance/wcag-em/ ·
https://www.w3.org/WAI/standards-guidelines/wcag/new-in-22/
