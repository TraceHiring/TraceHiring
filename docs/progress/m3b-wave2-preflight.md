# M3b Wave 2 pre-flight: what Wave 1 leaves for later streams

Kept by the lead. From the reports of streams D1, D2 and D3 (2026-12-23). The spec and the rulings win.

## D4 (edge link, portal, photo)
- `otp/verify`: join api's `lobby` with the flags of the lobby record. When `lobby.accommodationsDeclared` is true, call `otp.confirmDeclaration()`; otherwise take `flagsInForce(await otp.lobbyRecord())`.
- Mint a **portal** token for purpose `status` too, then let `OtpRequestReq` take `status` (the contract refuses it until then, because every purpose but `manage` mints a lobby token today).
- A lobby one-time code after a withdrawal answers 409 `withdrawn` (W0-14).
- `refuseState`: on `expired`, call `otp.clearFlags()`.
- Photo route: refuse early with 409 `conflict` when `flagsInForce(record)?.cameraOff`; `takePhotoSlot` refuses it already.
- `POST /v1/portal/withdraw`: `portalAuth(c, deps, 'portal_withdraw')`, then `withdrawInvitation(c, deps, claims, portalToken)`. The status route uses bucket `portal_status`.
- `consentWithdraw`: `conflict`, `step_required`, `not_eligible` and `token_invalid` are final; `token_expired` means "ask for a fresh token".

## D5 (recruiter)
- The list of extra-time requests is the page `/accommodations` (W1-6). A grant answers the decided row; a lost race is 409.
- "Withdrawn by the candidate" comes from `withdrawal_requests` (W1-12): such a candidate has a report row and never a result.
- No screen puts "accommodation applied" next to "no start photo" (pre-flight §4).
- The voice editor; `item-form.ts` and `editor-v2-model.ts` carry the kind already.

## Wave 3 (lead, D6, D7)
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
- M8: an alert on `extra_time.reminder_not_sent`, `withdrawal.unrecorded` and `session.voice_lost`; real recordings of Chrome, Firefox and Safari through the duration reader.
