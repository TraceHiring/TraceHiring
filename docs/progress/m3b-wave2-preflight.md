# M3b Wave 2 pre-flight: what Wave 1 leaves for later streams

Kept by the lead. From the reports of streams D1, D2 and D3 (2026-12-23). The spec and the rulings win.

## D4 (edge link, portal, photo)
- `otp/verify`: join api's `lobby` with the flags of the lobby record. When `lobby.accommodationsDeclared` is true, call `otp.confirmDeclaration()`; otherwise take `flagsInForce(await otp.lobbyRecord())`.
- Mint a **portal** token for purpose `status` too, then let `OtpRequestReq` take `status` (the contract refuses it until then, because every purpose but `manage` mints a lobby token today).
- A lobby one-time code after a withdrawal answers 409 `withdrawn` (W0-14).
- `refuseState`: `revoked` and `blocked_age` clear the declared flags; **`expired` does not**: a longer drive moves `expires_at`
  (`20261027050000_m2_drives.sql:283`). Spec E15 ("nothing extends the invitation") speaks only of the accommodation decision.
- Photo route: refuse early with 409 `conflict` when `flagsInForce(record)?.cameraOff`; `takePhotoSlot` refuses it already.
- `POST /v1/portal/withdraw`: `portalAuth(c, deps, 'portal_withdraw')`, then `withdrawInvitation(c, claims, portalToken)`. The status route uses bucket `portal_status`.
- `consentWithdraw`: `conflict`, `step_required`, `not_eligible` and `token_invalid` are final; `token_expired` means "ask for a fresh token".

- `confirmDeclaration` takes the declaration's id (optional), `dropProposal` requires it (`lobby-record.ts`).
- Set the grievance contact of the orgs on staging before the first M3b deploy, else nothing can be published there (lead).

## D5 (recruiter)
- `notice_contact_missing` on publishing: link it to `/settings/candidate-info`.
- The list of extra-time requests is the page `/accommodations` (W1-6). A grant answers the decided row; a lost race is 409.
- "Withdrawn by the candidate" comes from `withdrawal_requests` by `invitation_id`, label and time, in **both** places (W2-5): the
  report row where a test had ended, and the invitation lists always. The status `withdrawn` alone misses three: a suspended session
  (no report row, status `started`), and an invitation that was `expired` or `revoked` before its candidate withdrew.
- A voice test's result is "not ready" (W1-1): the api has no state for it yet. D5 adds it with the withdrawal time.
- No screen puts "accommodation applied" next to "no start photo" (pre-flight §4).
- The voice editor; `item-form.ts` and `editor-v2-model.ts` carry the kind already.

## Rulings for Wave 2 (lead)
| Ref | Ruling |
| --- | --- |
| W2-1 | While the lobby record holds a withdrawal that api's status answer does not show yet, the edge answers `progress: 'withdrawn'` and `withdrawal: { status: 'recorded', requestedAt }` |
| W2-2 | "Withdrawn" and "not scored yet" are neutral states of a report row: no score, no integrity word, no reason or filter for a bulk action. A reviewer does not read the withdrawal in the requests nor, since M3B-REV-14, in the consents; the state of the session and of the invitation still tell an assigned one, until M6 closes both (M6-40); M6 decides what the review queue does with it |
| W2-3 | `OtpVerifyRes.lobby` stays optional: api leaves it out when a started test is resumed without its second login |
| W2-5 | (Spec re-review of the fix round) The invitation lists of the api carry `withdrawnAt` from `withdrawal_requests`, for staff only by RLS, whatever the invitation's status says. The status itself is not changed |
| W2-4 | The report and the results show nothing about accommodations or extra time in M3b (W0-19) |
| W2-6 | The status page also asks the session object (read only) when api shows no withdrawal: one it holds is shown with its time; a request that is only pending is shown once the session object holds the mark that no test may start; before that it may still be answered `conflict`. No report date is shown next to a withdrawal |
| W2-7 | On a link that is over, every refusal of a code is the link's own answer (410), whatever the reason: it tells least. The app asked for that code, so it words it as "That code did not work. Check it, or ask for a new one" (D6) |
| W2-8 | `accommodationsDeclared: true` with `flags: null` means that a session has them: the edge answers `next: 'start'`, and the app never opens a camera on that pair |
| W2-9 | `expired` keeps the declared flags on every route. For the link routes this only avoids a second rule: a stored `expired` is final in the database, and a longer drive moves live invitations only. A `link_expired` of a gateway step can be unstored, and there it matters. M7 deletes the lobby record |
| W2-10 | For a withdrawn candidate the api sends no score and no cutoff mark in a list (to staff; a reviewer cannot see the request and gets the row as before, W2-2): `quality: { state: 'withheld', reason: 'withdrawn' }`. The two card routes are not changed; the page does not call them. The opaque cursor of the results list still holds the key of its last row, for staff only; like the row's place, accepted. Whoever builds a bulk action or an export (M6) leaves out rows with `withdrawnAt` |
| W2-11 | The integrity card of a voice test without a quality card is `{ state: 'not_ready', reason: 'voice_answers' }`: rule 6 shows integrity only after the score. It stays after M5 for older test versions (W2-14) |
| W2-12 | `ExtraTimeRequestRow` has no `invitationId`: a decision needs a percentage and a due time only |
| W2-13 | (Supervisor, 2026-12-23) The settings screen is called "Candidate information and support", route `/settings/candidate-info`. No label and no path of the recruiter app says "notice": the guards keep that word for the message about a confirmed flag (M6), and nobody may mix the two up. The guard tests stay as they were |
| W2-14 | (Supervisor; M5's A5-29) `not_scored` and `not_ready` are not removed by M5: a voice test published before it has no `scoring_version` and is never scored. The recruiter's text promises no later score |
| W2-15 | The status page words the state from `withdrawal` first and from `progress` second: for a test that had ended, `progress` is `withdrawn` while only the edge knows of the withdrawal and `submitted` once api does. The candidate reads "You withdrew" both times |

## Wave 3 (lead, D6, D7)
- A consent answered with 409 `conflict`: the employer changed its details, or another tab agreed to another text. The page reads
  the notice again; it is not a fault (RE-SPEC-7).
- `next` after the declaration check: the edge line that answers `deviceCheck` (B-43) belongs to the lead, together with the app.
- On `accommodationsDeclared` with `flags: null` no camera opens (W2-8). A 410 at verify after the app asked for a `status` code is
  worded as W2-7 says, and the form blocks a double submit.
- The app asks for a retake with `?retake=1`, only after the candidate chose it (W1-19).
- `next` after the consent is still `photo` from api: the edge derives `deviceCheck` (B-43).
- The app sends `help.close` when a page attaches, so a help window never spans a reload.
- The closed test page (spec W1-8, AT-M3b-43).
- Refused starts, skips, nudges, diary and scratch edits are acknowledged and not stored; `voice[]` in the ack shows the attempt.

## M7 (deletion inventory)
- Delete by the R2 prefix of a request's `session_id`, not only from `media_objects`: messages refused before the withdrawal leave no row.
- A start photo uploaded before a lobby withdrawal stays at `start_photo.upload.jpg`: the lobby does not know the session id.
- New storage keys. SessionDO: `voice:*`, `voicetrash:*`, `scratch`, `notes`, `withdrawn:before_start`. InviteOtpDO: `lobby:*`, `portal:purpose`. R2: `scratchpad.json`, `voice-parts/`.

## M4 and M8
- M4: help windows as review context (W1-10); a reconnect closes a help window, look at it before the `tab_hidden` rule is validated.
- M5: which voice attempt counts, W1-19; D5's states `not_scored` and `not_ready` stay for test versions published before M5 (A5-29).
- M8: a runbook entry for `withdrawal.unrecorded` (W1-22); an alert on `extra_time.reminder_not_sent`, `withdrawal.unrecorded` and `session.voice_lost`; real recordings of Chrome, Firefox and Safari through the duration reader.

## Conditions of the M3a verdict that M3b carries
- **REV-10:** a coverage run for session authority, scoring and RLS, before the M3b REVIEW.
- **REV-21:** built (`boot.ts`, `session-store.ts`; W1-8, AT-M3b-43). Real devices are left: DC-M3b-8. iOS gives no sign that it threw a
  page out of memory, so such a page may ask for the code after a minute.
- **REV-17, REV-18 (Low):** done (`270a35e7`, `59151bb5`). Until M3b is on `main`, a pull request of another milestone still skips
  `e2e-local`: show a dispatched run at its CLOSE.
- `e2e-local` and the outage tests are heavy: run them on GitHub, not on the shared PC.

## Before the beta (people's work)
- The BPO Voice template needs voice questions in the bank before a test from it can be published; the Trace library has none (ABH-84).
