# D4: edge link, portal, photo (branch `m3b/d4-edge-link`, no database)

Read `docs/progress/m3b-wave1-briefs/common.md` and `common.md` next to this file first (their rules hold), then spec §1.9, §1.10 (W0-14, W0-15,
W0-22, W0-27), B-9, B-10, B-14, B-27, B-29, B-43, §3.6, §7, §9 (E14, E18 to E21), §11, AT-M3b-14, 20, 36, 37, 42, and
`docs/progress/m3b-wave2-preflight.md`. M2's portal rules stay: `specs/m2-scheduling-invites.md` R5-19, R5-23, R5-24, R5-53, R5-66 c.

## Files
Yours: `workers/edge/src/{routes-invite,routes-portal,routes-photo,rpc}.ts` and their tests: `otp-purpose`, `otp-manage`, `portal`,
`photo`, `rpc`, `lobby-window`, `route-inventory` (two added rows), new `routes-invite.status`, `routes-photo.accommodation`,
`portal-status`, `portal-withdraw` `.test.ts`; `log-hygiene.test.ts` (added cases only).
Lent by the lead, these lines only, in one commit of their own: in `packages/shared/src/contracts-candidate.ts` `OtpRequestReq.purpose`
takes `status` (with its comment and the case at `contracts-candidate.test.ts:2075`), and the two comments on `lobby` ("makes it
required") say why it stays optional: api leaves it out when a started test is resumed without its second login.
Not yours: `lobby-core`, `lobby-record`, `otp-core`, `otp-do`, `route-support`, `session*`, `routes-lobby`, `routes-session`,
`*.test-helpers.ts` (ask, or build your fake inside your test file), `apps/**`, `services/**`.

## Interfaces that exist (check them, do not change them)
- `otpFor(c, id)`: `issue(purpose)`, `verify(code, allowed?)`, `lobbyRecord()`, `confirmDeclaration(id?)`, `clearFlags()`,
  `takePhotoSlot()`. `flagsInForce(record)` in `lobby-core.ts`. `portalAuth(c, deps, 'portal_status' | 'portal_withdraw')`: a `status`
  login is refused on slots and reschedule by the object already.
- `withdrawInvitation(c, claims, token)` in `lobby-withdraw.ts` does every stage of §3.6, the alarm included.
- api over `rpc()`: `portalCheck` and `portalMint` take `purpose: 'status'`; `statusGet({ portalToken })` answers `PortalStatusRes`.
- `verify(code, allowed)` compares the code first: a wrong one is `otp_wrong` and counted; a right one of another purpose is
  `lobby_closed` and is not used up. Keep that: no answer may tell whether a code is pending.

## Build, a commit each
1. **`otp/verify` answers `lobby` (B-43).** When api sent `lobby`, answer it with `flags`: `accommodationsDeclared` true →
   `await otp.confirmDeclaration()`; else `flagsInForce(await otp.lobbyRecord())`. When api sent none, leave the field out. No kind
   appears anywhere. A failed object call is `unavailable`, never "no flags": the app would open the camera again.
2. **Purpose `status` (B-29, SR-5).** `otp/request`: `portalCheck` with the purpose, before `otp.issue`, as for `manage`. Send with
   the purpose. `otp/verify`: a `status` code mints a portal token with `purpose: 'status'`, never a lobby token; when the lobby is
   closed, `manage` and `status` may verify. `manage` answers byte for byte what it does today, and its RPC input gains no field.
3. **Links that are over (W0-27, §3.6).** For purpose `status`, `expired` and `revoked` do not stop the request: api's `portalCheck`
   decides (it needs a granted consent). `blocked_age` always stops. At verify, on an `expired` or `revoked` link only `status` is
   allowed, and every other answer stays what it is today: a right code of another purpose, or no `status` challenge, gives
   `link_expired` or `link_revoked`. If the interface cannot tell "no status challenge" from "wrong code" without an oracle, choose
   the answer that tells least and report it. `submitted` and `withdrawn` work for `status`.
4. **Flags of an invitation that is over (D1-SEC-6).** `revoked` and `blocked_age` call `otp.clearFlags()`. **Not `expired`**: such
   a link can be extended: a longer drive moves `expires_at` (`20261027050000_m2_drives.sql:283`). Spec E15 ("nothing extends the
   invitation") speaks only of the accommodation decision. (Supervisor, 2026-12-23; the older pre-flight line is withdrawn.)
5. **`GET /v1/portal/status`.** `portalAuth('portal_status')`, `statusGet`, answer rebuilt field by field as `portal/slots` does.
   Ruling W2-1: while the lobby record holds a withdrawal and api's answer has `withdrawal: null`, answer
   `withdrawal: { status: 'recorded', requestedAt }` from the record and `progress: 'withdrawn'`, so nobody who withdrew reads
   "not started" while Postgres is behind. No error path shows more than its constant code.
6. **`POST /v1/portal/withdraw`.** `capBody(LOBBY_BODY_LIMIT)`, `portalAuth('portal_withdraw')`, `readJson(c, WithdrawReq)`,
   `withdrawInvitation(c, claims, portalToken)`. `status` and `manage` logins both work. Nothing else can withdraw.
7. **Photo (B-9).** Right after authentication, before the body is read: `flagsInForce(record)?.cameraOff` → 409 `conflict`, nothing
   stored, no slot used, api not asked. The slot check stays as the final gate.
8. Route inventory: the two new rows; neither matches FORBIDDEN.

## Tests that must exist
- `routes-invite.status.test.ts`: mints for `started`, `submitted`, `withdrawn`, `expired` and `revoked` when api allows; api's refusal
  sends no code and uses no send budget; `blocked_age` refused; works while the lobby is closed; `manage` unchanged; a status
  token is refused on slots, reschedule and every lobby and session route; a lobby code never gives a portal token, or the reverse.
- `otp/verify`: flags confirmed after a lost answer (W0-22); the union of several unanswered declarations; none declared; a
  resume without `lobby`; a failing object call.
- `portal-status.test.ts`: fields copied, an extra api field never passes, W2-1 in each state of the record, no key matching
  `score|band|flag|integrity|quality|reviewer|not_used|outcome|decision|reject|shortlist|rank|percentile`.
- `portal-withdraw.test.ts` through the real `OtpCore`, `LobbyCore` and session core: never started; `submitted`, settling and
  suspended (after the end: windows closed, the final message carries it); a running test → 409 `conflict` and nothing withdrawn;
  api down; the body without the literal; a repeated call.
- `routes-photo.accommodation.test.ts`: refused under a confirmed and under an unanswered declaration; nothing in R2.
- Flags over an expiry: declared "no camera"; the link expires and every link route is called; the drive moves the end, so api answers
  `otp_verified` again; `otp/verify` still answers the flags and the photo is still refused. `revoked` and `blocked_age` clear them.
- Log hygiene over the new routes: no code, token, kind, title or contact.
