# M3b Wave 1 pre-flight (survey of 2026-12-22 on `5deae31`, with the lead's rulings)

`cc` = `packages/shared/src/contracts-candidate.ts`, `m3b` = `packages/shared/src/contracts-m3b.ts`. Line numbers are of `5deae31`: check them before use.

## 1. The lead commit, before any writer starts
| # | What | Where |
| --- | --- | --- |
| P1 | Merge `M3bRpcSchemas` into `CandidateRpcSchemas`; answer the new methods with a refusing stub in `services/api/src/modules/candidate/candidate-rpc.ts` and in the edge's fake APIs | `m3b:337`, `cc:1648`, `candidate-rpc.ts:49-63`, `workers/edge/src/{edge,session}.test-helpers.ts` |
| P2 | `LobbyMintRpcOut.lobby = LobbyContext.omit({ flags: true }).optional()`; D2 fills it, D1 adds the flags from the lobby record | `cc:1506` |
| P3 | `OtpPurpose` gains `status`; `portalCheck` and `portalMint` gain an optional `purpose` (absent = `manage`) | `cc:143`, `cc:~1625` |
| P4 | `withdrawn` in the three recruiter-side `InvitationStatus` enums, else the lists stop parsing at the first withdrawal | `contracts-d1.ts:19`, `contracts-m2.ts:49`, `contracts-tenancy.ts:119` |
| P5 | `MirrorQueueMessage` gains `SessionWithdrawnMessage`; the jobs queue gets a `withdrawn` stage (like progress, never quality or integrity; a malformed one retries), `sweep.ts` `readStored` accepts it, `stage-db.ts` names it | `cc:1455`, `workers/jobs/src/queue/{consumer,sweep,stage-db}.ts` |
| P6 | A stub `extra-time-sla` export and its cron task | `queue/{handlers,wiring}.ts`, `index.ts` |
| P7 | Messaging purposes `extra_time` and `extra_time_reminder` (the reminder has no message row, so no `outboundMessageId`); `RECRUITER_APP_ORIGIN` in `workers/jobs/wrangler.jsonc` and the env typing | `packages/vendors/src/{messaging-v2.ts:13,messaging-ses.ts:165}`, `contracts-m2.ts:45`, `contracts-d1.ts:454` |
| P8 | Voice authoring contracts: item format, draft, detail, import row, item language; `item-hash.ts` hashes the two times of a voice item | `contracts-m1.ts:115,~310,940`, `contracts-tenancy.ts:131`, `item-hash.ts:15` |
| P9 | The 3-day lifecycle rule on `voice-parts/` | `scripts/ensure-staging-resources.mjs` |
| P10 | The extra-time grant answers `ExtraTimeRequestRow` | `m3b` |
| P11 | **Before D1:** the leaf of `scratch.text` is salted with the session's leaf key, as M3a's REV-5 fix does for every event without an evidence line (`eventLeaf(stored, leafKey)`; the key stays in the object's storage). Comes with the forward merge; add the test for `scratch.text` and `answer.voice` | `packages/shared/src/session-chain.ts` |

**Done on `m3b/integration`, 2026-12-22:** P4 `4e19185a`, P6 `000b4ae6`, P7 `8645aa08`, P8 `6d3eb9fb`, P9 `a05f31cb`, P10 `92466bc4`. The rest waits
for the M3a FIX round. The writers' briefs are in `docs/progress/m3b-wave1-briefs/`.

The M3a FIX round owns `session-chain.ts`, the start and attach contracts, `MT-16` and the `rls_m3a_*` assertions until it is merged: this commit comes after that merge. Compare every function its migration re-derives with ours of the same name, because our later files replace the body.

## 2. Flips of ruling W0-9, by stream
- **D1:** `ClientEvent` and `EventBatchReq` (`routes-session.ts:381`, `session-core.ts:34,310,1809,1836`, `session-evidence.ts:7,24`); `SessionState` (`session-core.ts:363`); `ServedItemV2` (`session-core.ts:316`, `routes-session.ts:371`); the views (`session-core.ts:273-276`); `SessionStartRes` (`routes-session.ts:309-345`); `TestPackageV3` (`session-core.ts:476,1256-1258`, where a `v: 3` package parses as v1 today, and `session-core-v2.ts:34`).
- **D3:** `EvidenceEventLine` at `integrity/load.ts:81` (else a session with a diary entry fails `integrity_bad_events`).
- **Wave 3, lead:** the app's hand checks and `SessionStartAnswer`.

## 3. Files no stream row names
- To **D1:** `workers/edge/src/{app,lobby-record,edge.test-helpers,token.test,log-hygiene.test}.ts`. To **D2:** `services/api/src/{app.ts,route-inventory.test.ts,log-hygiene.test.ts}` and `modules/pools/routes.ts` (`PoolRow.format` refuses a voice pool). `routes-photo.accommodation.test.ts`, AT-M3b-37 and the portal half of AT-M3b-36 are D4's.
- Lead, at D2's merge: the notice pin to v2 with the synthetic contact in the seeds (W0-2), the BPO Voice template v2, the gateway and api SQL-drift snapshots, `docs/infra/candidate-token-keys.md:58` and `scripts/ops/candidate-key-new.mjs:41,199` (the wait of 10,860 s becomes 18,060 s).
- Lead, with the candidate files of Wave 3: the rule for a closed test page (spec W1-8, AT-M3b-43), before any real candidate.
- Lead, after the practice page exists: the invite template with the practice link goes live.

## 4. Easy to miss inside a stream
- D2: `candidate-gateway/sql.ts:17` selects five `cand_lobby` columns, `:26` hard-codes `'en'`, `candidate-rpc.ts:263` drops `language`.
- D3: a package 3 session mirrors as `v: 2`, and `quality/store.ts:178-187` wants the same number (`quality_bad_package`): accept 3. `messaging/store.ts:13,159` and `render.ts:21` learn `extra_time`; the database already plans those messages.

- D2, from the runtime writer: `save_bank_draft` takes `prep_seconds`, `max_answer_seconds`, `language`; import rows take `prepSeconds`, `maxAnswerSeconds`, `language`, both times required (the api fills 30 and 90 before it hashes) and import errors gain the three names; `publish_source_v2` adds the times for voice items only and `language` only when it is not `en`; `library_browse` does not return the times.
- D2, from the candidate writer: after the consent insert, read `cand_lobby().org_policies_version` again and roll back when it is not the version the text was rendered from (a policy edit in between would record the wrong one); `scripts/ops/lib.mjs:271` must pass a grievance contact before an org can use notice v2; the pin is `n.version = 1` in `test_versions_ruleset_seed`.
- D2: `consentWithdraw` writes the request first, then the consent; it and `reschedule_for_extra_time` run inside `retryDeadlock`, as `portalReschedule` does (a staff slot edit locks the slot first); `sessionGrant` refuses a start while an extra-time request is pending.
- D3: both scoring stages call `private.session_withdrawn` before they load answers, so nothing of a withdrawn candidate reaches the grader (W0-24).
- D3, from the candidate writer: `starts_at_ist` and `deadline_ist` still render in English inside a Hindi email.
- D3, from the runtime writer: `mirror/progress.ts` treats a `withdrawn` invitation as a no-op, like `submitted`, else a late progress message is retried until it reaches the dead-letter queue.

### The lead migration at D2's merge: BPO Voice template v2 (tried on scratch)
In `private.blueprint_valid`, `not in ('mcq', 'written')` for an available section becomes `not in ('mcq', 'written', 'voice')`, then:
```sql
insert into public.role_templates (org_id, template_key, version, name, keywords, blueprint, preset_key, status, published_at)
  select t.org_id, t.template_key, 2, t.name, t.keywords,
    jsonb_set(t.blueprint, '{sections,3,available}', 'true'), t.preset_key, 'published', now()
  from public.role_templates as t
  where t.org_id = private.library_org_id() and t.template_key = 'bpo_voice' and t.version = 1;
update public.role_templates set status = 'retired'
  where org_id = private.library_org_id() and template_key = 'bpo_voice' and version = 1;
```
Two assertions of `rls_m1_templates_jobs` change with it: line 368 (the list gains the retired v1) and line 375 (an available voice section is valid; add that an available `typing` one is not).

### What Wave 0 fixed in an interface only: each needs its code and its test
| Stream | Rule | Test it must have |
| --- | --- | --- |
| D1 | While `withdrawal` stands in the lobby record, every lobby route (notice, consent, declaration, extra time, photo, netcheck, start) and an OTP with purpose `lobby` answer 409 `withdrawn`, whatever Postgres says (W0-14) | `lobby-withdraw.test.ts`: each route after a withdrawal that api has not committed; the photo route stores nothing |
| D1 | The first flags win; a proposal is stored before the api call and confirmed by the answer or by `accommodationsDeclared: true` in a later lobby answer (W0-22) | `lobby-record.test.ts`: a replay with other kinds; api stored it but the answer was lost, then a reload: `cameraOff` is still there and the photo is refused |
| D1 | Each retry of a pending withdrawal asks `portalMint` (purpose `status`) for a fresh token and stores none; a final refusal stops the alarm, logs ids only and keeps the record (W0-14) | `lobby-withdraw.test.ts`: an outage of two hours; a rotated key; the storage never holds a token |
| D1 | `withdrawBeforeStart()` answers `over`: mint a portal token first, the database refuses `after_end` under a lobby one | the same file: a withdrawal from an old lobby tab after the final mirror |
| D1 | No mirror, evidence file, chain entry or log says which accommodation was asked for, `voice.skip`'s reason included (W0-19) | `session-accommodations.test.ts` and `log-hygiene.test.ts` over the real files of a session with `no_camera` and `no_voice` |
| D1, D7 | Nudges only when `captureSignals` has `fullscreen_exit` (W0-25) | `session-nudge.test.ts` and `nudge.test.tsx` with the `open_book` preset: nothing shown, nothing stored |
| D2 | The kinds are encrypted as `encodeDeclaration(kinds, now)` under the field `accommodations:<invitation id>`, never as JSON: the length would name them (B-10) | `accommodation.test.ts`: all 16 combinations give ciphertexts of one length; another invitation's id does not decrypt |
| D2 | `portalCheck` and `portalMint` with purpose `status` admit a `revoked` invitation with a granted consent (W0-27) | `portal-status.test.ts` |
| D3 | The final mirror of an ended session whose invitation is `expired`, `revoked` or `withdrawn` and that has a withdrawal request: store the session, the request and the consent, **skip the invitation's status update** and start no result. Today `mirror/handler.ts:74,184` drops `expired` as dead and `writes.ts:122-124` raises on a terminal status, which rolls the session back too. The session row goes in before the request: the stage is derived from it | `mirror/withdrawn.test.ts` and a db-test, for each of the three states, through the real statements |
| D5 | No screen puts "accommodation applied" next to "no start photo" (the two together point to `no_camera`) | `requests.test.tsx` and the report view's test |

## 5. Tests that go red by design
Edge: `route-inventory.test.ts:9`, `token.test.ts:142,169`. Api: `candidate-rpc.test.ts:688` (13 methods), `token.test.ts:266,512`, `candidate.test-helpers.ts:225,380`, `schedule.test.ts:321`, the route inventory, `log-hygiene.test.ts:263`, both SQL-drift tests.

## 6. Order
Lead commit, then merge **D3, D2, D1**: the jobs accept the new messages and lines before the edge sends any, and the edge needs D2's grant fields. The two token caps move together (`token.ts:19` edge, `token.ts:21` api). No staging deploy until Wave 3 is merged: the app still purges its buffer after 4 h.

## 7. Rulings (lead, 2026-12-22)
| Ref | Ruling |
| --- | --- |
| W1-1 | **A test with a voice section gets no Answer Quality result before M5.** Nothing can score speech yet. Zero for a voice answer would lower the result, and leaving the section out would show a result for half a test; both could feed a cutoff (rule 2). The quality stage ends with a reason code and writes no card, the sweep leaves such sessions out, the status page names no report date, and the recruiter sees that the result is not ready. M5 ends all four for tests published from then on; a voice test published before it stays without a result (A5-29). Confirmed by the founder, 2026-12-22 (F-M3b-13). No real candidate meets it (M8 needs M5) |
| W1-2 | The reminder is proved with a fake `Messaging`. Where no provider is configured the claim is released as not sent, so nothing is marked as delivered; real delivery is a deferred gate with M2's email |
| W1-3 | `integrity.results.input_version` holds `d1-input-v2` (added in Wave 0) |
| W1-4 | The accommodation payload uses the org's data key for contacts, as M2's contact fields do |
| W1-8 | See spec §1.10 (a closed test page) |
| W1-9 | A suspended session's `suspend` and `tail` messages carry `photo`, so its start photo has a row and the status page lists it (AT-M3b-20). D1 sends it, D3's code stores it |
| W1-10 | B-39's "recorded as context" for help windows moves to M4, which owns the review context: no column holds it, and the evidence file has every event. The band input is unchanged by it |
| W1-11 | Lead SQL after D3: `message_send_context` leaves out an invitation with a withdrawal request; the final row of an ended session whose invitation closed before its after-end withdrawal was recorded can be stored with that request |
| W1-12 | The rows of a session that ended do not depend on which came first, the final message or the withdrawal: the final writes the `reports` row in both orders (no answers, score, band or card), so the recruiter sees "Withdrawn by the candidate" (B-27) and not a candidate who vanished. D5 reads it from `withdrawal_requests` |
| W1-13 | A recording that an outage interrupted keeps its failure label and its one retake, also when all its audio arrives later (B-17 d): the pause took the time to speak. For `no_audio` the offer goes away when the audio turns out complete, because nothing was lost |
| W1-14 | `no_audio` (B-17 a) is about the first piece, not about the state: it is also found after the manifest, while that piece is missing and the session is in progress |
| W1-15 | "One open attempt" (B-19) is per page: a recording whose page was replaced by a new attach no longer blocks the next one. Each keeps its own bounds, and after the end only the latest may still be sent |
| W1-16 | In a timed section a recording is capped by the section's deadline, as every other answer is: `A = min(max_answer_seconds, (the earlier of section and test deadline + 60 s) - startedAt)`. `startedAt` after a short outage: FIX-1 (spec §1.10) |
| W1-17 | A voice answer follows the rules of every other answer: its manifest is taken only while its question may be answered, a carried one at its stamp. An attempt without a manifest closes when the next question is served or its section closes; pieces of an acknowledged manifest may still arrive (B-20) |
| W1-18 | A lobby withdrawal is written down before anything else: the InviteOtpDO stores the request first, then the tombstone is set, then api is asked, and the alarm repeats whichever step is missing. A session that turns out to be in progress takes the request back (409 `conflict`) |
| W1-19 | (RE-SPEC-1) **A retake is served only when the candidate asks for it:** `GET /v1/session/items/:pos?retake=1`. Without it the position answers the attempt it is at, also while a retake is offered; with it and no offer, the same. Any other value of `retake` is 400; a key the route does not know is not read, as since D1. Served once, only while the session is in progress, enforced in the session object. **When the offer ends** (supervisor, 2026-12-23): for `no_audio` and `corrupt` when the audio is complete, because nothing was lost; for `interrupted` it stays (W1-13). **Which attempt counts** is M5's rule, M5-12 of `specs/m5-scoring.md`: the newest with `complete = true`; if none, the newest with at least 5 s of audio, labelled. Nothing reads it in M3b. **`complete` means that every piece arrived, not that the candidate could speak to the end** |
| W1-20 | (RE-SPEC-2) Taking the retake ends only a first attempt without a manifest. Pieces that an acknowledged manifest names are still taken, by the rules of that attempt, until the session's own end or window |
| W1-21 | (RE-SEC-2) A retake never takes a question that a section not yet drawn could still draw, in any version. Such a pool may leave none: then no retake (`retake_unavailable`) |
| W1-22 | (RE-SPEC-8) A withdrawal that api refused for good still answers `withdrawn, pending: true`: the lobby stays closed and an operator finishes it from the alert `withdrawal.unrecorded`. Owner M8: a runbook entry with the steps |
| W1-6 | The recruiter's list of extra-time requests is the page `/accommodations`; the reminder of stream D3 links to it and stream D5 builds it |
| W1-7 | Until D2 merges, the api refuses a voice item, a voice import row and a `language` (400 or `bad_format`), so none is dropped without a word |
| W1-5 | `uses.voice` is `has_voice_section` of `cand_lobby()`; `uses.microphone` is that or `mic_speech_presence` on. The gateway reads them when it mints the lobby token |
