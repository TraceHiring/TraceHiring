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
| O-T7 | A restore undoes no withdrawal, no under-18 block, no deletion, no reply to a notice | rules 4, 5, 9 |

## 2. Restore drill
### 2.1 What the plans can do
| | Supabase Free (today) | Pro with point-in-time recovery |
| --- | --- | --- |
| Backups | none that we may rely on: Supabase tells Free users to export by themselves | any moment of the last 7 days (about 100 USD a month). 14 or 28 days exist, but **we may not use more than 14**: primary data are gone by day 16 and our promise of deletion is 30 days, backups included (M7-7, R-87) |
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

### 2.3 What must exist first (**new**, built in M8 BUILD 1 and 2)
**M8-O3, the safety journal.** Some facts live only in the database, and some of them protect rules 5 and 9. A restore would silently undo them. They are therefore also kept in a locked, private R2 prefix `journal/` for 14 days, longer than the
recovery window of 7. M7's inventory gets the prefix. It holds ids, times and choices, never a name, a contact, a text or a date of birth.

**(a) One state for each invitation, not a diary.** The lobby object (there is one for each invitation) keeps the state below and writes the **whole state** each time it changes, as a new file with a rising number (`journal/{org}/{invitation}/{n}`), because a locked prefix lets nobody overwrite. The
highest number holds everything. **While the object waits for the api, other calls run in it.** So each answer is merged into the stored state in one step without waiting, and the number is given in that same step. Fields are only added: "withdrawn" and "under 18" never leave the state again, whatever a later answer of the api says.
| Field of the state | From |
| --- | --- |
| said "adult": yes, with policy version; or "under 18", which can never change back and which the object itself refuses to overwrite | answer of the api |
| consent: id, session id, version and hash of the notice, language, time | the api returns these ids to the edge (**new**; today only "ok") |
| accommodation declared, extra time: percentage granted, policy version | declaration; answer to the start |
| slot id | portal, start |
| withdrawn: time and stage, also during the test and after the end | lobby and session object |
**Never a gap between yes and line:** before the call the object notes "asked", after the yes it stores the state and "to write", and its alarm repeats the write until R2 has it. The object has one alarm, which a waiting withdrawal uses today: it is set to the earlier of the two next times, and cleared only when neither waits. If the Worker dies in between, the next contact or the alarm asks the api for the present state (**new** call, ids and choices only). A replay of the api
answers with the same ids and is written like the first answer. A failed write never stops the person; after 10 minutes it raises an alert.
**(b) One line for each act of staff or jobs,** under a key made from the act, so that a repeat writes the same line: member removed, key or client-pack link revoked, second factor reset · slot changed or extra time decided by staff · mail given to the provider (ids of message and invitation, purpose) · request to delete, export or correct · reply to
a notice (that it exists, not what it says). Slot and extra time can stand in (a) and (b): the later time wins.
**Deletion (M7 revision 6).** After `InviteOtpDO.purge` nothing is written under `journal/{org}/{invitation}/`; the last line ends 14 days later, inside M7's 30 days; a line by act may follow for the receipt mail, and it ends 14 days after it; and `restore-gap.mjs` skips whoever stands in the deletion ledger.

**Closed mode.** Candidate calls get the code `unavailable` (503) and nothing else: the lobby object repeats only such codes, and any other would turn a waiting withdrawal into a refused one for good. Not only writes: api refuses **every** read and write of staff, every candidate call (login, lobby, start, portal), the public API, client packs and exports; jobs claim nothing; queue delivery is paused. Staff pages also
read the database directly through Supabase's Data API with their own login, so **the Data API is switched off in the project settings, before the restored database can be reached.** A lock inside the database would not hold: the restore
brings back the state from before the lock (DC-M8-9 proves which switch survives). What goes on: a running test, its answers, its end and its withdrawal, all inside the session object. Somebody who must sign in again waits, and the time is given back.

**Tools:** `scripts/ops/restore-gap.mjs` does steps 6 to 9 in one run from the ledger, the journal and R2, prints counts, and can be started again. It uses new operator functions (DEFINER, operator only). The guards of consents, invitations, withdrawals and sessions refuse every role they do not know, so
each needs one new arm: **open only while a recovery is declared in the database, only for a named journal key, with an audit row that names it**; denied tests for every other role and outside a recovery. What a function writes must equal the journal state, and it never overwrites a newer row.

### 2.4 Steps
Before a drill: a staging project of realistic size, recovery switched on for at least 24 hours, a marker row every 10 seconds. Inside the last two minutes before the damage, one synthetic person each: gives consent · starts, with extra time · says "under 18" ·
**consents and withdraws, both in the gap** · withdraws in the lobby after an older consent · withdraws during the test · withdraws after the end · is invited by mail · is rescheduled · replies to a notice · is deleted · **asks for deletion just before the damage** · is invited and consents, both in the gap; one member is removed and one key revoked. Ten more are in a test. The founder does not know the minute.
| # | Step | Why in this place |
| --- | --- | --- |
| 1 | **Alert.** The 2 hours start when the phone rings | |
| 2 | **Close** (closed mode, Data API off), check it from outside with a login that is still valid | nobody may read or write a half-repaired database |
| 3 | Choose the moment, write it down. If the present state can be read, export it: encrypted, private bucket, founder only, deleted within 7 days with an audit row | it also holds people who are deleted later |
| 4 | **Restore.** Note begin and end | |
| 5 | **Declare the recovery** in the database (it opens the arms of §2.3). New passwords for all database logins, end every staff session. The ops script needs `--target-ref` for a restore into a new project | whether old passwords survive is not documented |
| 6 | **Delete again** what the deletion ledger names, on this and on every copy | first, so that nothing below brings it back |
| 7 | **Journal.** Rights taken away first. Then for each invitation **one transaction in this order:** adult or under 18 → consent with its session id → accommodation, extra time, slot → **withdrawal last**. People in the ledger are skipped. **A consent whose withdrawal cannot be recorded is not bound either, and the tool stops.** A state whose invitation is missing (it was made in the gap itself) is listed for its org, which invites again; the old link stays dead, **and once the session has ended, the object and the files of that person are erased by the ids in the state, with a line in the ledger**, because M7 finds people only through their invitation. **At the end the requests to delete, export and correct are entered again with their old time** | the database accepts a withdrawal only after a consent. The other way round the consent would stand and the withdrawal would be lost. Without consent, session id, adult answer and granted time the result of the person is refused for ever |
| 8 | **Mail:** every message that was claimed, or was due before the opening, is closed as "not known whether sent". **Later reminders stay planned.** Links mailed in the gap are dead: the journal names the people, staff send them **one** deliberate new mail | a claim after the restore gets a new number, so the provider would not notice a double |
| 9 | **Results:** queue every `mirror.json` and `suspend.json` again from 4 hours before the moment on, except for people in the ledger. **People who withdrew are included:** the job then reads no answers and only closes the session | a file written before the moment may have been read after it. A result already stored is skipped |
| 10 | **Notices:** every reply window that was open at the moment is extended by the closed time plus 72 hours, and these candidates are asked to send their reply again. **No integrity decision until then** | a notice survives, its reply may not (rule 4) |
| 11 | Payments: the hourly check of open orders. Work of staff in the gap (decisions, tests, invitations): a list for each org of who was signed in; they repeat it | the only things that are really lost |
| 12 | **Check, then end the recovery;** the opening is refused while it is on: catalog checks, role tests, counts against the daily copy, chain roots, the daily copy opened with the restore role (R-21), one full synthetic flow | |
| 13 | **Open:** queue on, closed mode off, Data API on. **Here the 2 hours end.** Members, keys and pack links that changed in the last day stay blocked until the owner of that org has confirmed them, which happens after the opening. Watch for 30 minutes | |
| 14 | Page of results: loss = damage minus last marker; time = step 1 to 13; what failed | |
Machine grades that were lost are made again and may differ by some points; staff are told.

**Twice** in place: soon after a full backup, and as long as possible after one, because Supabase says in one place that full backups are daily and in another that they are weekly. Then once into a new project. **Pass: both numbers in both
runs in place, and all persons of the gap in the right state.** A miss of the 2 minutes by the provider's own limit is a founder row, not a pass.

### 2.5 Other losses
| Loss | Proof |
| --- | --- |
| Evidence files (O-T4) | R2 has no versions and no second place. Test: overwrite and delete attempts with every credential a Worker holds; the locked parts refuse. A second copy is F-M8-9 |
| One session object | Cloudflare can take one object back to any moment of 30 days, only from inside its own code. **Not built:** the results are in R2 and the redelivery tool (§5) covers the rest; written down as a known limit |
| The Cloudflare account | code and settings from git in a second account, rehearsed by the production set-up itself (`m8-production.md` §2); files and objects would be lost, F-M8-9 |
| The founder's PC | `docs/progress/RESTORE.md`; try it once on another computer |

## 3. Alerts
**Path.** Better Stack on a paid licence checks every 30 seconds and can phone numbers in India: about 45 seconds and the ringing. Its free plan checks every 3 minutes and does
not phone, so it **cannot** meet the 2 minutes. Sentry stays for errors, by mail. Price about 34 USD a month (F-M8-1). It must not be the only path that a part of ours is
able to report: the check from outside also works when everything of ours is down.

**The edge has no way to report today**, on purpose: it holds no secret. **Decision M8-O1 (new):** it puts `{code, orgId, sessionId | invitationId}` on a small queue `trace-ops-alerts-<env>`; the
jobs Worker turns the message into an alert. The codes are a fixed list and the message is parsed strictly. Candidates can cause some of these events, so one code rings once in 10 minutes for each org, with a count. No secret on the edge, no personal data in the message. If the queue is down too, the check from outside and the sweep still speak.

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

**On-call cover:** F-M8-12.

**Private things stay private.** The repository is public. Times of drives, names and numbers of people on call, the production log and raw evidence (drill, load, tabletop, security) live in a private place that the founder chooses (F-M8-1). The
repository holds templates, pass or fail, and dates.

**Logs.** Workers Logs last 7 days, database logs 1 day on Free and 7 on Pro. The directions of CERT-In of 28 April 2022 ask for logs of the last **180 days**, in India or abroad if they can be produced in reasonable time; DPDP Rule 6 asks for
**one year** from May 2027. No document of ours names this. Against it stand the default of the M7 spec (F-M7-1, still open: "no one-year store is built") and our own promise that a deletion also reaches the logs. **So nothing is built before the founder
answers F-M8-17, with counsel's word.** If the answer is yes, M8 builds a daily copy of the redacted Worker logs and the sign-in logs: e-mail and network addresses of staff replaced by a keyed hash, own private prefix, own class `logs` in
M7's inventory and scan, named on the deletion receipt. An id is still personal data while it can be linked, and the text says so.

## 4. Incidents
### 4.1 Runbook
M7 writes `incident.md` and `breach.md`. M8 checks that they hold: levels, who decides, how to stop each part (closed mode, pause of the queue, closing a drive, switch of a lane), texts for
customers and candidates in English and Hindi, and a clock with **all** duties:
| Clock | Duty | Source |
| --- | --- | --- |
| **6 hours** from noticing | report to CERT-In (incident@cert-in.org.in, 1800-11-4949): data breach or leak, unauthorised access, attacks on servers and applications, and more. Send what is known, the rest later. **Missing in the plan and in M7** | CERT-In directions, 2022 |
| 24 hours | the customer (tenant) | plan §10.1 |
| without delay | the people concerned: what happened, what may follow, what we did, what they can do, a contact | DPDP Rule 7, from 13 May 2027; the plan wants it at the beta |
| without delay, details within 72 hours | the Data Protection Board | the same |
Trace is processor for its customers: the employer tells the people and the Board and Trace gives the facts, unless counsel says otherwise (P-3). CERT-In is told by whoever had the incident, so by us. Only the founder reports to authorities, customers or candidates. Claude prepares the text and never sends it.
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
No tool adds a public route. A script writes an audited job row; the jobs Worker reads it and calls the edge through a named entrypoint with the job id only, as M7's purge does.
| Duty | Today | M8 builds |
| --- | --- | --- |
| A session object gave up after 24 h | "a developer has to act: there is no tool yet" | `scripts/ops/session-redeliver.mjs`: the object sends again what it holds. It changes no answer, no time, no state. **Refused** for a session that is running, erased, marked for erasure or withdrawn. Test on a real object |
| A withdrawal the api refused for good | log line only; the page says "pending" for ever | **one** runbook, M7's `erase-by-operator.md`: find the reason, look whether a consent was given again since, then M7's audited command, which deletes and, by a sentence passed on to M7, records the withdrawal first. M8 adds the alert, the check and the exercise; it writes no second way. No SQL by hand |
| The 24 h pass before anybody looks | | the alert of §3 |
| An invitation that never became "started" | `session-recovery.md` | checked against the merged code; the sentence "never set it by hand" stays |
| Dead letters | M7: table, alert, replay | one replay of each kind on staging |
| Scoring limits, spending | M5: limits and an alarm | the amounts, and the line in `drive-day.md` |
| Passwords of the database logins | rotation breaks calls for tens of seconds | a second login for each role; the same binding is switched from A to B, one role at a time, then A may not sign in any more. Today's script changes all at once and the picture-link key too (R-66) |
| Drive day | M7: file without content | list for 48 h, 2 h, 15 min before and after: size of the database, quotas and daily limits, mail rate, link check with one phone, who is awake, sweep and dead letters at zero |
| Every operator action | | runs from one computer with the pinned project, checks the certificate (R-40), leaves an audit row that the customer can see where it touched their data |

## 6. Security pass
**What it is and is not.** An own review at full depth. It does not replace the test by a CERT-In-empanelled company, which comes before paid pilots (M13); the report says so.
**Frame:** OWASP ASVS 5.0, level 2 (253 checks), as the list; each line ends as met with evidence, not applicable with a reason, or finding. Tests are numbered as in OWASP WSTG 4.2.

| Step | What | By |
| --- | --- | --- |
| 1 | **Areas nobody has read** (R-32): spec against code for M0a, M0b, D1, M1, M2; shared packages; process papers. One fresh Opus reviewer for each area, at most 3 at a time | S |
| 2 | **Lines through the whole product:** candidate against candidate · customer against customer · staff without assignment · keys and webhooks of customers · **incoming** webhooks (payment, mail events) · public links of client packs · file readers (Word, Excel, CSV), the PDF maker, formulas in exports · text aimed at the grader · erase functions and entrypoints without a route · operator and staff of Trace · what leaves the device · **M8's own additions**: journal, closed mode, alert queue, redelivery, release switch, scripts, workflows, copies made for a restore | S, security-reviewer |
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
| AT-M8-O01 | Drill twice in place, once into a new project: loss ≤ 2 min, time ≤ 2 h; every person of the gap (§2.4) ends in the right state | STAGING, measured |
| AT-M8-O02 | Phone rings in under 2 min, three times | measured |
| AT-M8-O03 | Every alert of §3 fired once | STAGING |
| AT-M8-O04 | Redelivery of a real object that gave up: result arrives once, nothing else changes; wrong org, running, erased, marked or withdrawn sessions are refused | edge test, STAGING |
| AT-M8-O05 | A refused withdrawal is finished by the runbook at each stage (lobby, test, after the end); a consent given again is not overwritten | database test, STAGING |
| AT-M8-O06 | Closed mode: candidate calls get `unavailable` and a withdrawal that was waiting arrives after the opening; no read or write of staff, candidate calls, public API, packs; **a direct read through the Data API with a login that is still valid is refused**; no claim; running tests go on; health says "closed" | E2E, STAGING |
| AT-M8-O07 | Tabletop passed, runbooks changed | record |
| AT-M8-O08 | Log scan after L2, which runs with full logs: 0 planted values in Workers Logs, Sentry, CI and, if built, the log store | STAGING |
| AT-M8-O09 | On a database set back by hand: no **automatic** second mail for a row that exists after the restore, also for one claimed before and sent after the moment; withdrawals, under-18 marks and revoked rights of the gap are in force before opening; a person who consented in the gap keeps consent, session and result, also with extra time; **who consented and withdrew in the gap is withdrawn**; a request to delete of the gap is carried out; the opening is refused while the recovery is on | database test, drill |
| AT-M8-O10 | Journal: every field and every kind of line, ids only; Worker killed between yes and write, and between "asked" and yes: the state arrives by itself; a repeat writes the same; **a withdrawal that comes while the object waits for an older answer stays in the state**; a waiting write and a waiting withdrawal share the alarm and both arrive; a late write raises an alert and stops nobody; gone after 14 days; guard arms refused outside a recovery and for every other role; the lobby object refuses "adult" after "under 18" without the database | edge and api tests |
| AT-M8-O11 | Backups end in time: real recovery window at most 14 days, oldest daily copy at most 14, journal 14; sum with the 16 days of M7 at most 30 | read back, script |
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
