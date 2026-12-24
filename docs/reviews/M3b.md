# Milestone M3b review: Candidate experience
2026-12-24 · Lead: an Opus 5.6 session that wrote none of the M3b code (`trace-milestone-review`, second-opinion mode: the
local stack belongs to other chats tonight, so database, browser and full-suite gates rest on Linux CI). Five fresh Opus 5.6
reviewers worked read-only, each with one area: session object, voice and jobs; database; candidate app; api, tokens and
portal; acceptance tests and recruiter app. The lead ran the probes of both High findings and of three Medium ones again, and
read the code behind the others that are marked so. Range **`0c1c1572..765288dc`**: 788 files, about +100,500/−5,500. Spec
`specs/m3b-candidate-experience.md` revision 3; sections 1.9 and 1.10 win.

## Where it stands on 24 December
| Commit | Word |
| --- | --- |
| `765288dc`, the reviewed one | **BLOCK**, two High findings (below) |
| **`f8064e12`** and **`fba3f648`**, in the FIX round | **PASS WITH CONDITIONS**, for the start of M4 and M5: both High findings are closed. See "Confirmation 1". M4 started from `fba3f648` |
| `e77d8b6d`, the final candidate | **No verdict yet.** See "Confirmation 2, interrupted" |

## Verdict on `765288dc`: BLOCK (two High findings, both small to fix)
- **M3B-REV-1:** a spoken answer that was finished in time is cut when a short outage covers its start and the test or
  section ends soon after.
- **M3B-REV-2:** on the on-hold screen and on the status page nobody is told that recordings are still being sent; who
  closes the page there can lose them.

No rule 1 to 9 is broken in anything that was read, run or attacked. No withdrawal was lost, taken back or shown wrongly in
any tested order. The FIX round is small: 2 High and 9 Medium findings, none asks for a redesign. Two proofs were also still
missing (REV-9, REV-10). REV-9 has been given since ("Mutations", on 24 December); REV-10 needs a run on the final commit.

## Gates
| Gate | Result | Evidence |
| --- | --- | --- |
| G1 clean install | PASS | Run here on a fresh copy of `765288dc`, exit 0 |
| G2, G3, G4, G6 | PASS | CI run 51433080703, job `static`, on exactly `765288dc`. Its log: candidate 2,147, edge 1,331, api 1,348, jobs 1,305 tests, and the other packages |
| G5 database and RLS | PASS | The same run, job `rls`: 87 files, 6,448 rls and 180 catalog assertions |
| G7 browser | PASS | The same run, job `e2e-local`, log read: **60 passed, 2 skipped by design** (the bulk test with its own job; the smoke test). It ran; it is not a skipped job |
| G7, M3a chaos | **NOT RUN on M3b code** at the review | `e2e-m3a-chaos` was "skipped" in every M3b run found. First run on 24 December, 51489893076: Postgres passed, the network test did not. See REV-10 |
| G8 audit | PASS | Run here: no known vulnerabilities |
| G9 secrets | PASS | gitleaks here over the range: 432 commits, no leaks. Full history: job `security`, 2,330 commits |
| G10 skip, only | PASS | Only the environment switches of the browser files; no `.only`, `xit` or `todo` |
| G11 escape hatches | PASS | 89 to 100 hits; the new ones are fixtures of lint rules and prose |
| G12 coverage | PASS for lines, rest open | See "Coverage" below |
| G13 accessibility | PASS with a gap | axe and keyboard green in the same run; the screens it leaves out: REV-8 |
| G14 upload time | PASS | AT-M3b-01 green in the same run; its own limit is 120 s for each of the three cases |

## Exit gate (build-order.md)
| Item | Evidence | Would it fail if the product broke? | Status |
| --- | --- | --- | --- |
| Voice audio uploaded under 2 minutes after submit at 512 kbit/s | AT-M3b-01, `m3b-voice-gate.spec.ts`: 90 s of speech, sent while recording, after an outage, and with the test submitted at once | Yes: time, line speed, bytes and hashes are checked, and a case that fails is not hidden | Met on the measured path. **REV-1 and REV-2** are the paths it does not measure |
| No camera or microphone before a consent record | AT-M3b-02, four cases, every way to a device watched, the consent row read before the first call; source guards | Yes, shown in a browser | Met |
| Withdrawal only by the explicit action | AT-M3b-04: closed tab, crash, reload, outage in five situations; every withdrawal rule broken in units was caught, but for one that the SQL enforces too | Yes, units and browser | Met |
| axe clean on candidate screens | AT-M3b-06, English and Hindi, with a control test | Yes for what it visits | Met, gap REV-8 |
| Keyboard-only run | AT-M3b-07 | Yes, shown in a browser | Met |
| Extra time: automatic to +25 %, decided within 48 h above | AT-M3b-08, 09, 39: CHECK, guard, api, job and race cases | Yes | Met |
| Only four clauses deferred, each with a proxy | AT-M3b-14, 17, 18, 20 | Yes | Met; other rows: REV-11 |

All 43 acceptance rows have a test. Partial: 06 (REV-8); 14 (no listening exists before M4); 20 (the inventory against the
bucket is proved in the browser, not in the unit file the row names); 27 (REV-10).

## Findings
Owner of every row is the M3b FIX round unless it says otherwise.

### High
| # | Where | Problem | Proof | Smallest fix |
| --- | --- | --- | --- | --- |
| M3B-REV-1 | `workers/edge/src/session-core.ts:2333`, `session-voice.ts` (`start`, `finish`); spec B-19, W1-16, E3 | The edge counts the time a recording may take from the **arrival** of `voice.start`. E3 allows to record while offline. When the start arrives a minute or two late and the test or section ends soon, the allowance is shorter than the answer that was given in time: the manifest is refused, the end of the sound is thrown away, the row says incomplete, and no retake is offered. A typed answer in the same backlog is kept | Real session object, 90 s of speech finished before the end, run again by the lead. Offline 60 s: all 90 s kept. 95 s: 70 kept. 110 s: 55. 119 s: 45. In a section, 125 s offline keeps all 90, because then the outage is credited | Date the start of a live stream with the estimate the code already has (`minLag + t`, never before the last contact). Keep "open" and the save limit on arrival time, so nobody gains time. Amend B-19 and W1-16. The table becomes the regression test |
| M3B-REV-2 | `apps/candidate/src/steps/SuspendedStep.tsx`, `App.tsx` (cases `suspended`, `status`), `steps/SubmittedStep.tsx:24` | While recordings are still being sent, only the receipt says "Keep this page open" and warns before leaving. The on-hold screen does neither and says "Your answers so far are kept". On the receipt, one press on "Check your status or withdraw" takes both away. The pieces then leave the device only if the same link is opened in the same browser in time | The mounted app with a piece on its way, run again by the lead: hold: no line, no warning; receipt: both; receipt, then status page: neither | The upload line and the leave warning belong in `Flow`, for `submitted`, `suspended` and `status`. Fix CONF-2 with it: the status page can say "No spoken answer" while this page sends it |

### Medium
| # | Where | Problem | Proof | Smallest fix |
| --- | --- | --- | --- | --- |
| M3B-REV-3 | `voice/VoiceItem.tsx:125`, `test/Test.tsx` | The withdrawal dialog does not stop the preparation. The microphone opens by itself behind it, also after "Withdraw" was pressed and is not confirmed yet, and a piece is sent. "Stop and save" is out of reach. The same defect in the skip question was fixed as D7-SPEC-7 | Real app, store and uploader, run again by the lead: 0 microphone calls before, 1 after; then a voice request | No automatic start while the dialog is open or a withdrawal is unconfirmed; a running recording ends at the press |
| M3B-REV-4 | `voice/VoiceItem.tsx:86-94` | The fix of SPEC-N-2 sees a sleep only where the page's clock stands still during it. Where it goes on, as Windows browsers are said to do, the overdue timer opens the microphone at the wake-up without the lead-in. The fakes move only `Date` | Both clocks moved by 60 s, run again by the lead: recording 0.25 s after the wake-up. The behaviour of Windows itself was not measured | When the timer fires clearly late, show the lead-in first; let the fake move both clocks |
| M3B-REV-5 | `test/Test.module.css` (`.bar`), spec 4.6 | The bar with the time does not stay in view, although the spec asks for it. On a phone a long answer hides the time; the notices at 10, 5 and 1 minute are for screen readers only, and the answer locks at 00:00. Known to the lead as a Low; it is more | No `sticky` in any style of the app | A sticky bar that reserves its height; the keyboard test then checks what is behind it |
| M3B-REV-6 | `test/SectionBar.tsx:30` | The time of a section is never announced, only the time of the whole test. With timed sections the answer locks without a word to somebody who uses a screen reader | Section at 00:25, every live region empty; run again by the lead | The same announcements as the whole test's timer |
| M3B-REV-7 | `workers/jobs/src/integrity/handler.ts:99-180`; `integrity_cards_guard` | W0-24 says that the database refuses a band of a withdrawn candidate. It does so when a result is stored, not when a waiting card is finished later: a withdrawal that lands between the question and the write still gets flags and a finished card | A unit test of the reviewer; the lead read the handler and the three places that take the lock | `private.withdrawn_under_lock` in the card guard for any final state, one pgTAP case and one race |
| M3B-REV-8 | `e2e/tests/m3b-axe.spec.ts` | axe never visits `resolving`, `unavailable`, `error`, the bar "could not confirm your withdrawal", "leave this question?" and the "part could not be opened" screens, nor the three M2 screens to choose and move a time. The gate says "candidate screens", the summary "every candidate screen" | `flow.ts:38-88` against the visited states | Add the first group; reach the M2 screens or name them with an owner before M8 |
| M3B-REV-9 | the browser tests | No strict browser test has been shown to fail with its rule broken, and focus style and contrast are caught by nothing else (2,147 unit tests stay green) | Prepared here on three throw-away branches, see "Mutations" | **Closed** on 24 December: 22 of 23 broken rules caught, nothing to sharpen |
| M3B-REV-10 | `.github/workflows/ci.yml`, `e2e-m3a-chaos` | M3b changed the pause rule, the clocks, the last message and the mirror, but the tests of the M3a exit gate (20 minutes without a network, 30 minutes without Postgres) have not run since | List of all runs of the branch | One run on the final commit. The first, 51489893076 on the reviewed code: 30 minutes without Postgres **passed**; 20 minutes without a network **failed at its first check**, because the test did not know six buttons that M3b put beside the question on purpose. A fault of the test; `fecf405e` names the six exactly and stays as strict. What comes after that check is still unproved |
| M3B-REV-11 | `docs/milestones/M3b-summary.md` section 5 | Deferred without being allowed or named: NVDA to M8 (the gate lists four clauses, rule 6 adds only the external audit and TalkBack); the real delivery of the extra-time reminder; Safari; help windows as context (M4); spoken tests without a score until M5; "Preview as candidate" (M6) | Summary against `docs/build-order.md` | Add the rows with owner. NVDA: **settled**, the founder allowed it in M8, before the first real candidate (24 December 2026, passed on by the supervisor). It is no gap of the exit gate any more; the summary still has to name it with owner and date |

### Low
| # | Where | Problem and fix |
| --- | --- | --- |
| M3B-REV-12 | `services/api/src/modules/candidate/service.ts:519` | Rule 9: without the adult check in `sessionGrant` all 464 tests stay green. Other layers still refuse; add the one case |
| M3B-REV-13 | `packages/shared/src/notice-v2.ts:86` | "An unreadable setting counts as on" is not pinned: a changed comparison survives 21 tests, and the notice would then say too little. Test each signal alone |
| M3B-REV-14 | `consents_select_reviewer` | An assigned reviewer can read that and when a candidate withdrew, although W2-2 says that RLS prevents it. Rule on it; if W2-2 stands, filter the event and add the denied case |
| M3B-REV-15 | `private.extra_time_reminders` | Reminders also go out for a cancelled drive and for a link that is over. Ask for both |
| M3B-REV-16 | `supabase/tests` | No case fails without some constraints: `extra_time_auto`, the 0 to 25 CHECK, the constraints of `withdrawal_requests`, several workspace keys, `session_items_retake_of_fk`, the reminder outbox. A guard checks first in every case read: missing proof, no hole. The first two bullets now, the rest with the coverage list |
| M3B-REV-17 | `.github/workflows/ci.yml:310` | The migration of staging has no `lock_timeout`, though Wave 0 asked for one. **Before the first staging deploy** |
| M3B-REV-18 | edge entry routes | Whoever holds a link learns a little more about the state of an invitation than they need, before any code. Accept it in writing or change it; details went to the M3b notes, not here |
| M3B-REV-19 | summary section 8 | The deploy window costs more than it says: up to 10 minutes until a new code, a grant that blocks a move or a revoke for the length of the test, and nobody can log in to a running test again. Name it |
| M3B-REV-20 | `Test.tsx:1113`, `voice/uploader.ts` (`keep`) | With a full store the page says that answers are kept on this device while a recording is only in memory; a failed write is not tried again |
| M3B-REV-21 | `stale.ts`, `App.tsx` | A clock that was more than 5 minutes fast and is set right deletes unsent words and recordings at the next load, and nobody is told |
| M3B-REV-22 | `App.tsx` | After a crash with storage refused, a reload by hand drops words without a word. Fix with LAST-1 |
| M3B-REV-23 | texts, both languages | The receipt says "received" above "0 of 2 parts are saved"; the rules send the candidate to the recruiter for deletion and do not name the button; the full-screen nudge may not be read out |
| M3B-REV-24 | `NoticeSettingsPage.tsx:194`, `RequestsPage.tsx:203` | Recruiter: what is typed while a save runs is lost under "Saved."; a late refusal pulls the reader back to page 1 |
| M3B-REV-25 | tests of the edge and the browser | Not pinned: the upper bound of the 6 hours; the deletion of the key when the window closes (it is deleted later as well); a session stored by M3a in the new code (tried here, it works). The allow-list test counts every GET as a read; late pieces after a take-over are counted at once |
| M3B-REV-26 | spec row AT-M3b-01, summary section 3 | Both name the wrong file for the measurement, and the summary cites a run of an older commit: cite 51433080703 or later |

**The Lows that were open before:** LAST-1 to LAST-4, CONF-1, CONF-2 and W3-LOW-1 are Low. CONF-2 belongs to REV-2, LAST-1 to
REV-22. "The bar with the time" is a Medium (REV-5).

## Mutations
| Area | Broken | Caught |
| --- | --- | --- |
| Session object, voice, withdrawal, jobs | 51 | 48; two survivors are in REV-25, the third is enforced by the SQL as well |
| Candidate app | 23 | 23 |
| Api, tokens, portal, notices | 46 | 42; REV-12, REV-13, and one that a second comparison covers. The result of one more was not read |
| Acceptance tests and recruiter app | 53 | The survivors that matter are REV-9 and REV-13; the others are covered by a second test or a second guard |
| Browser | 23 | 22; see below |

The session object was also driven through 12,000 random orders of recordings, outages, holds, submits, withdrawals and storage
faults: no second, different final message, no lost withdrawal, no piece left behind.

**In the browser (REV-9), run on 24 December.** Every branch starts at `765288dc`, holds one broken rule per commit and is **never to
be merged**. The first three runs were red, but that was only half a proof: in 51489907030 two older tests failed first, so no M3b
test started, and in 51489897762 and 51489902269 one failure hid others. What was hidden ran again with at most one broken rule per
test (`m3b/review-mutations-4` to `-7`: 51505011224, 51505015056, 51505018921, 51505023018). In these four runs every M3b test
without a broken rule of its own passed, so the red ones are red for the rule.

| Broken rule | What noticed it |
| --- | --- |
| Practice opens the microphone | practice, and the consent gate (51489897762) |
| The camera opens without the tick | consent gate, "who does not agree" (51505011224) |
| A device list before the code is checked | consent gate; practice under 18 (51489902269) |
| Who comes back meets a device before the code is checked (new, no rule covered this test) | consent gate, "who comes back" (51505023018) |
| No track stops after a withdrawal | consent gate, "in the middle of a recording" (51505018921) |
| A withdrawal leaves the tracks to the screens | **Nothing: green** (51505015056), see below |
| The sound check leaves the device | network allow-list (51489897762) |
| Sound inside a JSON body | network allow-list (51489902269) |
| The photo leaves before it is used | network allow-list (51505015056) |
| Withdrawal offered before the consent; not confirmed counts as withdrawn; pieces stay after a withdrawal | withdrawal, each in a part of its own (51489897762) |
| "Cancel" withdraws | withdrawal and keyboard (51489902269) |
| A closed tab withdraws | `candidate-ui`, `d1-slice` (51489907030); the withdrawal test itself, in four situations (`-8`, 51506635771) |
| A score on the status page; the receipt forgotten; a blocked candidate may withdraw | status, each in a part of its own (51489897762) |
| An older login of the status page lives on | status (51489902269) |
| No visible focus; the dialog forgets who opened it | keyboard (51489897762, 51505015056) |
| A Hindi text in English; pale hints; a question without its language | axe, all three on the same run (51505011224) |

**22 of 23 are caught. The one that stayed green needs no sharper test:** the central stop of all tracks is a second guard behind the
screens, which stop their own. The microphone was off all the same, a unit test notices the change, and with both guards gone the
browser test fails.

**The same rules against the 2,147 unit tests of the candidate app, run here:** 11 patches (the eight new ones, and the lead's for a
closed tab that withdraws, "Cancel" that withdraws, and the focus after the dialog): **11 of 11 caught**, by 1 to 167 tests. So consent,
rule 8 and the withdrawal are guarded in every `pnpm verify`; the browser tests are the second line. Two limits: the
two uploads that were added are noticed only because `fetch` may stand in `api.ts` alone, so a leak written inside `api.ts` would be
the browser test's to find; and most of the 167 failures of "a device list before the code" are probably crashes in a page without
devices, not the rule itself. Focus style and contrast are caught by no unit test (the reviewer's run).

## Were tests or guards made weaker?
No. Every test case of the base whose name is gone was looked up: it moved, was renamed by a ruling, or belongs to the
messages from before M3a, which `8e40530d` refuses on purpose (OPEN-M3a-3). No pgTAP assertion was removed without a
replacement; fixture dates moved from 2026 to 2030.
- `candidate-guards.test.ts`: **stricter.** Before, any `lazy(() => import(…))` was allowed; now one file may load code, every
  part is listed with whether a test needs it, and who may ask for a part is pinned behind the consent. The early import of the
  voice code became one entry of that list.
- `security-hygiene.test.ts`: **equal.** The second rule in `_headers` is pinned to one line, a cache time for built files; the
  security headers still apply to every path.

## Coverage list and M3A-REV-10
The target of the skill, 90 % of the lines, is met: session authority 99 % of the statements, scoring 99 %, measured at
`fd0550fa`. Every one of the 256 policies was opened and closed, and every trigger dropped once.

Measured again here on the reviewed code `765288dc`, because the note's numbers are older than the merge: edge 3,101 of 3,131
statements, api 943 of 947, band engine 332 of 333, item delivery 150 of 150, every test green. The merge opened no new hole. The jobs
target was not repeated: it needs its scratch database.

What is open is missing proof and not a known hole: no role holds DELETE on the six tables of the open trigger events; six of the
eight rights without a case are plain columns of `drives` behind RLS, one is used by its job, and one (INSERT of `consents.id` for
`trace_worker`) is not needed and should be revoked. **Owner of the rest of the list: M3b lead, before the M8 review.**

## Conditions that M3a handed over
| Row | State |
| --- | --- |
| M3A-REV-10 coverage | Met; the rest as above |
| M3A-REV-17 | **Closed**: `e2e-local` runs on every pull request, every milestone push and every dispatch |
| M3A-REV-18 | **Closed**: the wording no longer says that such changes are lost |
| M3A-REV-21 closed page | **Built and proved** in units and in Chromium on Linux (`m3a-links.spec.ts`). Still open: the phone (DC-M3b-8) and the final limit, founder, **before any real candidate** |
| OPEN-M3a-3 | **Closed** `8e40530d` |
| C-63, Wave 0 commits nobody had reviewed | **Closed**: `a1f8923` and `8c49334` to `072fc40` were read tonight. All right; `703f0e4` leaves REV-15 |

## Product rules
- **1, 2, 3:** no path from an accommodation, nudge, diary entry, help window, retake, extra time or withdrawal to a score, a band
  or a rejection; a corrected nudge only takes a signal away. REV-7 is a card after a withdrawal, not a changed one. The recruiter
  app has no bulk action or export yet.
- **4, 6, 7:** not touched, nothing of the never-build list was added.
- **5:** no token, stored session, recording or status answer crosses candidates, also in one tab. REV-18 is about the link itself.
- **8:** only the start photo and recordings after an acknowledged start leave the device. REV-3 is a recording inside the test
  that the candidate did not expect.
- **9:** the block is set by the database and stays; a changed answer is refused. REV-12 is a missing test.

## Confirmation 1: the two High findings (`fba3f648`, 24 December)
Read: `090d719d` (REV-1), `e520c9a2`, `d1c848e9`, `d0846c6b` (REV-2, CONF-2). CI run 51502728115, same content as `fba3f648`: all five
jobs green, log read, 60 browser tests passed, 2 skipped by design.

**M3B-REV-1: closed.**
- The probe of the finding: 12 of 12 cases keep all 90 seconds; before, as few as 45.
- 1,500 random honest cases (length, outage up to 119 s, end of test or section, one or two batches): **0 lose anything; the old code
  loses something in 24 of the same cases**.
- A page that lies about its start: 792 cases. In contact it gets the arrival, as before; after a silence never a start before it.
- Each of 12 parts of the change was undone once in turn: an edge test failed every time.

**M3B-REV-2 and CONF-2: closed.**
- The on-hold screen, the receipt and the status page say "Keep this page open" and warn before the page goes, also while the code of
  the status page loads or does not come. The probe of the finding shows it on both ways to the status page.
- On hold the page no longer says "No spoken answer" about one that is still arriving.
- 9 parts in the app and 4 in the edge undone in turn: a test failed every time.

**Silent on purpose (run on `f8064e12`, the same edge code):** 500 pairs, one page silent for one to five silences that then claims an
early start, one that only sends its start early. The silent one never got more, never over 90 seconds, never an end later than the
deadline and the 60 seconds that everybody has.

**M3B-REV-27, Medium, OPEN, owner M3b FIX round: the withdrawal test hangs now and then.** `e2e/tests/m3b-withdrawal.spec.ts:440`,
"without a network", ran into its 8 minutes in 51489893076 (reviewed code) and in 51505005136 (`fba3f648`, where 51502728115 had been
green). `9314cc5b` calls it a crashed tab that does not close, and this reviewer first said the same: **that is wrong**, and the commit
does not cure it. In both runs the saved page shows the candidate offline before the recording, waiting for "I'm ready"; the
recording, the reload and the withdrawal that follow were not checked. **Cause, proved:** the test cuts the network as soon as the question's heading
is there; the question itself, loaded after it, never comes, and the test waits without a limit for a button on it. Run 51509191444
(`m3b/review-race`, the question four seconds late) hangs with the same saved page, the clock at 28:01 as in both red runs; run
51509195873 (`m3b/review-race-wait`, the same delay, and the test waits for "I'm ready" before it cuts the network) is green. So it is
a race in the test and no lost withdrawal. The fix is that wait, never a retry or a longer limit. What the app does at that moment is
M3B-REV-28.

**M3B-REV-28, Medium, OPEN, owner M3b FIX round: after a short outage a question that did not load stays away.** The line drops
after the heading of a question and before the question itself. Tried in the app's own code on `fba3f648` with outages of 30, 60, 90
and 130 seconds and 10 minutes (`apps/candidate/src/test/Test.tsx`, the effect that calls `loadItem`, and `setItemFailed`).
- **While the line is down** the page says "We could not load this question. Check your connection and try again." with "Try again",
  and "Offline: your answers are kept on this device". That is true.
- **Under 120 seconds:** the line above then says "Back online", but the question is not asked for again, 0 times in the 60 seconds
  measured, and the page still tells the candidate to check the connection. The button brings it; a reload is not needed. The time
  runs on, as in every outage of that length, now also after it.
- **From 120 seconds on:** right. The question comes by itself after the pause and the time is given back.
- No test shows any of this. Smallest fix: when the line is back, ask again for the question that failed. A case for a short and for a
  long outage.

**M3B-REV-29, Low, owner M3b FIX round (fix, or accept in the spec): the time to prepare can be over before the question was seen.**
When the edge has served a spoken question and only its answer was lost, a second request gets the first serve time (checked at the
edge). After 40 seconds the candidate sees the question for the first time with 5 seconds to prepare instead of 30. The spec counts
from the serve on purpose, because of reloads (B-16); this case is not named there.

**Two limits stay, both Low, written into spec FIX-1, owner M8 (the test on real phones):** several silences that together last over
120 seconds give back only the time of the last one; and what reaches the edge more than 60 seconds after the deadline is too late,
for spoken answers as for typed ones (the rule of M3a).

**The conditions, all owned by the M3b FIX round and due before M3b closes:** REV-3 to REV-8, REV-10 (a green chaos run on the final
commit), REV-27 to REV-29, REV-11, REV-17 before the first staging deploy, and the open Lows, each fixed or with an owner. They were **not**
judged here, nor was what the FIX round added besides. M4 and M5 build on a branch that still moves until then.

## Confirmation 2, interrupted (`e77d8b6d`, 24 December, 12:46 to 12:50)
Paused by the founder's wish to save the usage limit. **There is no verdict on `e77d8b6d` yet**; the last word is still the one on
`fba3f648`. Range: `fba3f648..e77d8b6d`, and what was not judged before.

**Judged so far, by single test files run here on `e77d8b6d`:**
| Finding | State |
| --- | --- |
| REV-1 | Still closed: 12 of 12 cases keep all 90 seconds |
| REV-2 | Still closed on the hold screen, the receipt and the status page |
| REV-3 | The probe is silent: 0 microphone calls before and after "Withdraw" with no answer. The larger rule after "Withdraw" (FIX-3) is **not judged** |
| REV-4, REV-6 | The probes that failed on `765288dc` pass |
| REV-20 | With a full store the page says "keep this page open so your answers can be sent" and no longer that they are kept |
| REV-21 | By reading: the session of this tab is left out when the clock was set right, for words and recordings |
| REV-28 | Closed: outages of 1, 5, 10, 14, 30, 60, 90, 115, 130 and 600 seconds, the question is there 2 to 9 seconds after the return, asked for once. On a line that never lets it through: at most 9 requests a minute, the limit is 60 |
| Tests weakened? | Every removed line in the tests since `fba3f648` was read. Candidate app, edge, browser tests: none weaker, several stricter. The tests of the CI scripts: not judged |

**Still open for the verdict:**
1. The rule after "Withdraw" (SR-M-1, SEC-1 to SEC-4, CL-1 to CL-5), in both directions: nothing records, and nobody honest is locked out.
2. REV-5, 7, 8, 12 to 17, 22 to 26, 29, LAST-2, LAST-3, CONF-1, FIX-5, the 2-minute limit of a closed page.
3. The migrations `20261224100000` to `20261224130000` were read once and gave no finding; `20261224140000`, `lock_timeout` in 14 files and its rule were not.
4. The report check for CI artifacts, the scanner rules, the wrangler patch, `run_e2e_staging`; section 5 of the summary against the exit gate.
5. CI run 51533488094 and outage run 51534189933 on `e77d8b6d`: started, **not read**. REV-10 closes with them.

**Three fresh reviewers** (app; database, edge and recruiter; scanner, CI and records) read for about three minutes each and stopped
at the pause. Nothing Blocking or High. **The lead has confirmed none of this yet**, so it carries no reference number:
- Medium: a "Start test" pressed before "Withdraw", whose code is still loading, is sent after "Go on with the test" (`App.tsx:683`):
  the clock would start without a new press. Perhaps also two starts at once.
- Medium: the staging browser job (R-41) is not closed off everywhere. Where and how is in the shared notes, not here.
- Medium: summary section 5 gives R-41 to M8, the register of M8 gives it back to M3b. Nobody would do it.
- Low: a lost retake question waits for the button; the text while held does not say that the time goes on; a duplicated tab is not
  held; the job log is not checked as the reports are; three lines of the summary are out of date (REV-26); the lock rule does not
  look into `do` bodies; the card of a withdrawn candidate that waited stays "pending".
- Confirmed by their reading: REV-7, 12 to 17, 19, CONF-1, M2-48, LAST-2, LAST-3, the 2-minute limit, and that the report check
  refuses when in doubt. The rule after "Withdraw" held in every other order they tried, and nobody was locked out.

Their reports, with what each did not reach, are in the shared notes (`confirmation-2-partial-*.md`).

## Not verified, and why
- Phone, Safari, a device that really sleeps, a real screen reader: the founder and M8.
- Staging, real Hyperdrive, lock times on real tables, the deploy window.
- The database reviewer had no server: SQL was read, CI ran it.
- The Hindi was read by the reviewers and says the same as the English; it needs its native review before M8.
- "Deleted within 30 days" and the 72 hours to respond are promises of the notice that M7 and M6 have to keep.
- This is an AI review, not a penetration test. The external VAPT (ABH-75) is still required before paid pilots.

## What the verdict needs to change
1. REV-1 and REV-2 fixed, test first. Then M4 and M5 may start on PASS WITH CONDITIONS.
2. In the same FIX round: REV-3 to REV-8 and the rows of REV-11.
3. One proof on the final commit: the chaos run (REV-10). The runs with broken rules (REV-9) are read.
4. A Medium that stays open needs a name and an owner before M8. Only REV-8 (the M2 screens) looks fit for that.
   NVDA (REV-11) has its owner: M8, before the first real candidate (founder, 24 December 2026).

## For the founder (plain language)
**24 December: the two faults named below are repaired and checked. M4 and M5 can start; M3b itself is closed after the last check.**

Not ready to close yet, but close. The most important promises hold: no camera or microphone before consent, nobody under 18 gets
in, a closed tab never counts as a withdrawal, a withdrawal is never lost, and no candidate sees another one's data. Two faults
need fixing first, both about spoken answers on a bad connection. If the line drops for a minute or two just as someone starts to
speak near the end of a section, the end of their answer can be cut off, although they finished in time. And after the test is put
on hold, the page does not say that recordings are still being sent, so someone may close it too early. Both are small repairs.

**Nothing waits for you here.** The four test runs on GitHub were started on 24 December. You decided on the same day that the test
with the NVDA screen reader may be done in M8, before the first real candidate.
