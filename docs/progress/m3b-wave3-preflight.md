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
