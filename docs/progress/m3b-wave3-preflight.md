# M3b Wave 3 pre-flight: the candidate app

Kept by the lead. The spec (§1.9, §1.10), the rulings W0 to W2 and the code win over this file. Order: the lead's files first, merged and
green, then D6 and D7 side by side. The app's initial JavaScript stays under 150 kB gzip (D3): Hindi texts, practice, device check,
voice and status are lazy chunks. Measure it after the lead's part (`node scripts/check-bundle-size.mjs` after a build).

## Done early
- The closed test page (W1-8, AT-M3b-43): `boot.ts`, `session-store.ts`, an E2E case. Real devices: DC-M3b-8.
- `media/{consent,permissions}.ts`, `voice/sink.ts`, `i18n/{define,catalog}.ts`, the font files (Wave 0).

## The lead's part, tests first, one commit each
| # | What | Files |
| --- | --- | --- |
| L0 | The three Low findings W2L-1 to W2L-3 of `m3b-wave2-review-findings.md` | `link.test.tsx`, `boot.test.ts`, `workers/edge/src/routes-lobby.ts` |
| L1 | **Language.** `LanguageProvider` and `useCopy()` over `say`; the choice in memory and `sessionStorage['lang']`; `lang` on `<html>`; the Hindi font only when Hindi is on; the switch in the header of every step. `COPY` of `copy.ts` moves key by key to `CATALOG`; an area file per stream (`lobby/copy.ts`, `status/copy.ts`, `help/copy.ts`, `test/copy.ts`, `voice/copy.ts`, `practice/copy.ts`, `device-check/copy.ts`), empty at first, so no stream touches `catalog.ts` | `i18n/**`, `copy.ts`, `ui.tsx`, `index.css`, `App.tsx` |
| L2 | **api client.** Hand checks for the new answers: `lobby` of otp/verify (absent is allowed, W2-3), purpose `status` and `portal/status`, `portal/withdraw`, `lobby/{netcheck,accommodations,withdraw,extra-time/start-now}`, `notice?language=`, `session/withdraw`, `items/:pos?retake=1`, the voice PUT, `SessionViewV3`, `ServedItemV3`, start answers `withdrawn` and `settle`, `voice[]` in the ack. Flip `ClientEvent`, `SessionState`, `ServedItemV2`, `SessionStartAnswer` to their M3b names (pre-flight of Wave 1, §2) | `api.ts`, contracts |
| L3 | **Steps** as in §3.1: `deviceCheck`, `extraTimePending`, `status`, `withdrawn`, `practice`; routing of B-29 (`submitted`, `withdrawn` and a closed lobby go to the status code; `started` keeps the lobby code); the settle receipt. The edge answers `next: 'deviceCheck'` after the consent until the declaration was made (`routes-invite.ts`, B-43) in the same commit as the app | `flow.ts`, `App.tsx`, `workers/edge/src/routes-invite.ts` |
| L4 | **Consent proof.** From the consent, the lobby answer, a running session (`proofFromSession`); dropped on a withdrawal and for the next candidate. `accommodationsDeclared: true` with `flags: null` opens no camera (W2-8) | `App.tsx`, `candidate-guards.test.ts` |
| L5 | **Shell.** Header with language, help button in one place on every step (WCAG 3.2.6), skip link; the slots that D6 (help, withdraw) and D7 (test, practice, device check) fill, each a lazy component behind a fixed interface, with a stub | `App.tsx`, `ui.tsx` |
| L6 | **Guards.** The module list of B-22, the import graph of SEC-13 (`practice/**` and `device-check/**` reach no api, uploader, store or buffer), no unload handler near a withdrawal, banned words in both languages | `candidate-guards.test.ts`, `security-hygiene.test.ts` |
| L7 | **Purge after 6 h** instead of 4 h (B-14), with the voice store | with D7 in `buffer/**`; the constant is the lead's |

Interfaces the lead fixes in L5, so that D6 and D7 never wait for each other: `HelpPanel` (D6) gets `{ where, support, canWithdraw,
onOpen, onClose, onWithdraw }`, and the test passes `help.open` and `help.close` through it; `WithdrawDialog` (D6) gets `withdraw():
Promise<Result>` and runs the lead's `endHere()`, which stops tracks, drops the proof and wipes both stores; `DeviceCheck` (D7)
answers a `DeviceCheckSummary`; `Practice` (D7) gets `{ from, onLeave }`; the receipt (D6) gets the upload state from D7's store.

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
| Withdraw: 503 | **the request stands and is tried again** | "We could not confirm it yet. Your request is kept; check again", and asks again; never "it did not work" |
| 409 `withdrawn` from any lobby or session route | | the withdrawn screen |

Ways in that no screen has yet (L3): "Check your status or withdraw" on the expired and the revoked link (W0-27: resolve does not say whether a
consent exists, so the button is always there and a refusal is worded kindly); "Check status" on the suspended and the settling screen.
Owners of two test files: `flow.test.ts` (AT-M3b-37) and `media/accommodations.test.ts` (AT-M3b-14) are the lead's. L2 also sends `language` with
the consent and `device` with the start.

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
- While the page is offline a reload would leave the browser's own error page and, after a minute, cost the candidate a code: warn before it
  (`beforeunload`, only while offline and in the test; it names no withdrawal, B-27). Lead, with L5.
- No staging deploy before Wave 3 is merged: today's app still purges after 4 h and knows none of the new steps.
