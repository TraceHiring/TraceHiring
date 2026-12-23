# M3b Wave 3 pre-flight: the candidate app

Kept by the lead. The spec (§1.9, §1.10), the rulings W0 to W2 and the code win over this file. Order: the lead's files first, merged and
green, then D6 and D7 side by side. The app's initial JavaScript stays under 150 kB gzip (D3): Hindi texts, practice, device check,
voice and status are lazy chunks. Measure it after the lead's part (`node scripts/check-bundle-size.mjs` after a build).

## Done early
- The closed test page (W1-8, AT-M3b-43): `boot.ts`, `session-store.ts`, an E2E case. Real devices: DC-M3b-8.
- `media/{consent,permissions}.ts`, `voice/sink.ts`, `i18n/{define,catalog}.ts`, the font files (Wave 0).

## The lead's part (built 2026-12-23; its review: `m3b-wave3-review-findings.md`)
| # | Commit | What stands now |
| --- | --- | --- |
| L0 | `5a002f63` | W2L-1 to W2L-3 |
| L1 | `ae091a6c` | `useCopy(area)`: a screen takes its own area's texts, so a lazy screen brings them along and the first load stays small. `i18n/catalog.ts` lists the areas for the tests only. The switch is in the header |
| L2 | `bc560ba3` | Every route of §7.1 in `api.ts`; the app works on the M3b events, views and answers |
| L3 | `1e0fd57c` | The steps of §3.1; `refusal.ts`; the edge answers `deviceCheck` until the declaration was made (B-43). "Start test" stands at the end of the photo step, so the timer never starts with a photo |
| L4 | `2188a0b8` | The proof of a running session; `media/accommodations.ts` (W2-8) |
| L5 | `4f0a5d67` | `Shell.tsx`: help button, skip link; slots for help, withdrawal, practice; `withdraw.ts`; `leave-guard.ts` |
| L6 | `f60171eb` | The guards: B-22 by module, an import graph for SEC-13, B-27, Hindi only in area files |
| L7 | `32df2468` | 6 h (`buffer/stale.ts`), with a slot for the recordings |

The interfaces for D6 and D7 are in their briefs and next to the stubs. Different from the first plan: the header has the help button and D6 only the
panel; the practice test lies over a step instead of being one, so leaving it goes back to exactly that screen, also for a
candidate under 18; one dialog in `App.tsx` sends every withdrawal, and the status page hands it the way to do so.
First load after L7: 101.9 kB gzip of 150.

## What the status and withdrawal answers mean (for D6 and L3)
| Case | Answer | What the page does |
| --- | --- | --- |
| Status code asked, consent given, also on an expired, revoked, submitted or withdrawn link | 200 | asks for the code |
| The same without a consent | 403 `step_required`; on a link that is over 410; under 18 403 `not_eligible` | the screen of that link; no status |
| Status, session object or api away | 503 | "Try again", never "not withdrawn" |
| `withdrawal` set | whatever `progress` says | "You withdrew" with the time (W2-15) |
| `reportDueAt: null` | a voice test, a withdrawal, or not submitted | promises no report date |
| Withdraw: 200 | `pending: true` or `false` | recorded; with `true` "will be completed shortly" |
| Withdraw: 409 `conflict` | the test is running, nothing was withdrawn | on the test page the session route is used; on the status page: "Your test is still open. Withdraw on the test page" |
| Withdraw: 503, or no answer | the request may stand and be tried again, or may never have arrived: the page cannot tell (W3-SEC-1) | "We could not confirm it yet. Keep this page open, we are asking again", and asks again while the dialog is open; never "it did not work", never "it is kept" |
| 409 `withdrawn` from any lobby or session route | | the withdrawn screen |

Ways in (built in L3): "Check your status or withdraw" on the expired and the revoked link (W0-27: resolve does not say whether a
consent exists, so the button is always there and a refusal is worded kindly); "Check status" on the suspended and the settling screen.
It is also on a link whose time is over and after a missed start time (B-29, L9).
Owners of two test files: `flow.test.ts` (AT-M3b-37) and `media/accommodations.test.ts` (AT-M3b-14) are the lead's.

## A reload during an outage: resumes and time (REV-21; asked by the supervisor, 2026-12-23)
Read in `session-core.ts` (`#contact`, `#relogin`) and M3a A-3 to A-5; pinned by "E7: a re-login on a second device during a 5-minute outage is one
gap and one resume" and "a re-login without an outage consumes a resume while any is left" in `session-connectivity.test.ts`.

| Time since the edge last heard from the page, until the new login | Page went on without a code (as before REV-21) | New code |
| --- | --- | --- |
| up to 1 min | no resume, no time back | does not happen: the page goes on |
| **1 to 2 min** | no resume, no time back | **one resume, no time back** |
| over 2 min, inside the 30 min of credit | one resume, the whole time back | the same: one resume, the whole time back |
| no resume left | on hold after 2 min of silence | the login itself is allowed and suspends nothing; the same after that |

So a new code within a credited outage costs nothing extra. **Between one and two minutes it does:** three such reloads use up all three
resumes, and the next outage of more than 2 minutes puts the test on hold at once instead of giving up to 30 minutes back. Also, the time to fetch
and type the code counts as part of the outage: it is given back, but it uses up credit, and at the very end of the 30 minutes it can decide.

### Row for the founder (the supervisor asks it, together with the limit of REV-21)
- **Question:** after how long does a closed test page ask for the link and a new code again: 1 minute (today) or 2 minutes?
- **Numbers:** the timer pauses after 2 minutes of silence; 3 resumes; 30 minutes of credit. With 1 minute, a reload in an outage of 1 to 2 minutes
  costs a resume that the outage alone would not cost. With 2 minutes this cannot happen: whoever is asked for the code was silent for
  more than 2 minutes, and that outage takes its one resume anyway.
- **Price of 2 minutes:** on a shared computer the next person has two minutes instead of one to reopen a test page that was just closed.
- **Recommendation: 2 minutes** (`SEEN_LIMIT_MS` = `pauseAfterSeconds` of the connectivity policy, one constant). It also fits what the rules
  page tells the candidate already ("closed for more than 2 minutes, your time is paused"). To be confirmed on real phones (DC-M3b-8).
- **Until the answer:** 1 minute stays, as the founder ruled; no real candidate takes a test before M8.

## Easy to miss
- A withdrawal is offered only after the consent (RE-SEC-3). The app shows "Your withdrawal is recorded and will be completed shortly"
  for `pending: true`, also when the status page is a moment behind.
- A 409 `conflict` at the consent: read the notice again, say that it changed (RE-SPEC-7).
- A 410 at verify after the app asked for a `status` code: "That code did not work. Check it, or ask for a new one" (W2-7). Every code
  form blocks a double submit.
- A retake is asked for only when the candidate presses the button (W1-19). While one is offered, a plain read shows the first question.
- The app sends `help.close` when a page attaches. Under `cameraOff` it sends `declined` as the photo's skip reason (W0-19).
- A full-screen nudge only when `captureSignals` has `fullscreen_exit` (W0-25), at most three.
- `DeviceCheckSummary` has no light value (W0-26).
- The invite template with the practice link goes live after the practice page exists (lead, with M2's templates).
- No staging deploy before Wave 3 is merged: today's app still purges after 4 h and knows none of the new steps.
