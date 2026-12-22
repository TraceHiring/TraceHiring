# D2: api (branch `m3b/d2-api`, scratch server `api`)

Read `common.md` first. You merge second; D1 and D4 build on your RPC methods.

## Files
Yours: `services/api/src/modules/{candidate,candidate-gateway,bank,imports,templates,tests}/**`, `modules/pools/routes.ts`, new
`modules/{accommodations,org-policies}/**`, `src/app.ts` (mounts only), `src/route-inventory.test.ts`, `src/log-hygiene.test.ts`.
Not yours: the notice pin, the seeds, the BPO template migration, `scripts/ops/**`, and `sql-statements.snapshot.json` in its final
form (the lead regenerates both at the merge; keep them current on your branch).

## Build
1. **Gateway (§7.2).** `accommodationDeclare`, `extraTimeStartNow`, `consentWithdraw`, `statusGet` replace the refusing stubs;
   `noticeGet(language)` renders notice v2 with `renderer` as the pinned version asks (v1 stays as it is); `consentRecord` takes the
   language. After the consent insert, read `cand_lobby().org_policies_version` again and roll back when it is not the version the
   text was rendered from. No grievance contact: `notice_unavailable`. `cand_lobby()` now has more columns than `sql.ts` selects,
   and `candidate-rpc.ts` drops `language` today.
2. **Accommodations (B-10, W0-19, W0-23, W1-4).** The candidate module encrypts `encodeDeclaration(kinds, now)`, never JSON, with
   the org's contacts data key under the field `accommodations:<invitation id>`. Only the ciphertext and key version reach the
   gateway. The kinds appear in no log, error or answer; the answer has the three flags.
3. **Withdrawal and status (§3.6, W0-24, W0-27).** `consentWithdraw` writes the request first, then the consent, inside
   `retryDeadlock` as `portalReschedule` does; so does `reschedule_for_extra_time`. The database derives the stage. OTP purpose
   `status`: `portalCheck` and `portalMint` admit an invitation with a granted consent, a `revoked` one included; refused for
   blocked, or without a consent; `manage` is unchanged. `statusGet` carries no score, band, flag or outcome.
4. **Session grant and tokens (B-12, B-14).** `sessionGrant` returns `grantedPct`, `extraTimeSeconds`, the support contact and what
   the lobby needs (`LobbyMintRpcOut.lobby`, without `flags`: the edge adds them); refuses `withdrawn`, and 409 `conflict` while an
   extra-time request is pending. `exp` follows the inequality of B-14; the cap in `candidate/token.ts` becomes 18,000 s together
   with the edge's. `uses.voice` and `uses.microphone` as W1-5.
5. **Recruiter routes (§3.5, §7.1).** `modules/accommodations`: the list and the grant, which answers `ExtraTimeGrantRes`; a lost
   race is 409. `modules/org-policies`: GET and PUT with `version` (409 when it changed). Members only through RLS; no route name may
   match FORBIDDEN; the request row carries no candidate name, contact or reason.
6. **Voice authoring (B-15, B-41, W0-13).** The contracts are ready. Replace the lead's three temporary refusals (`bank/routes.ts`
   `contentOf`, `imports/routes.ts` `batchRowOf`, the format check in `imports/rows.ts`): `save_bank_draft` takes `prep_seconds`,
   `max_answer_seconds`, `language`; import rows need both times, so fill 30 and 90 (`VOICE_ITEM_LIMITS`) before the hash; three new
   import fields. `VERSION_COLS`, `VersionRow`, `detailOf`, the row schemas in `tests/authoring.ts`, `templates/reference.ts` and
   `PoolRow.format` in `pools/routes.ts` learn the kind. A voice question from an update without `language` keeps the stored one.
7. **Publishing.** A test with a voice section is published as `TestPackageV3`; every other test gives byte for byte the package it
   gives today (pin one). `publish_source_v2` sends the times for voice items only and the language only when it is not English.

## Tests that must exist
`candidate-gateway/{accommodation,consent-withdraw,status}.test.ts` and `notice.test.ts`; `candidate/{portal-status,grant-cap}.test.ts`
and `token.test.ts`; `accommodations/grant.test.ts`; `org-policies/*.test.ts`; `tests/publish-voice.test.ts`; import and bank tests
for voice; all 16 combinations of kinds give ciphertexts of one length, and another invitation's id does not decrypt; the drift
tests. Every new SQL statement is run once against your scratch server in the role that runs it (`trace_candidate`, `trace_api`,
`authenticated`); put the output in your report.
