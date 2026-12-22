# M3b Wave 0: review findings and what no reviewer has seen

Kept by the lead. A finding leaves this file only as "fixed in <commit>" or "recorded, owner <who>".

## Findings

### Shared lane, security review of `2395a1a..a6689e9` (Opus): PASS WITH FINDINGS
| Ref | Finding | Outcome |
| --- | --- | --- |
| H1 | The notice left out the sound check of the device check, the phone number an employer may upload, and repeated logins | Fixed: three phrases per language, pinned by a test |
| H2 | `voice.skip.reason` in `events.ndjson` and the photo-skip reason in the mirrors named the accommodation | Fixed: W0-19; the reason stays in the session object, there is no `accommodation` skip reason |
| M1 | A stored withdrawal token could outlive its verification key | Fixed by design: W0-14 asks for a fresh token at each try and stores none |
| M2 | While a withdrawal is pending, a new login could open the camera again | Fixed in the interface (`lobby-record.ts`): every lobby route and a lobby OTP answer 409. Test owed by stream D1 |
| M3 | A client could claim the `accommodation` skip reason | Fixed with H2 |
| M4 | The ciphertext's length gave the kinds away | Fixed: `encodeDeclaration`, always 31 characters, with a test. Stream D2 uses it |
| L1 | Bidirectional marks passed the notice field check | Fixed: `notice-field.ts`; the database CHECKs follow in `m3b_candidate` |
| L2 | A replayed declaration could change the pinned flags | Fixed in the interface: the first flags stay and are what is answered. Test owed by stream D1 |

### Shared lane, spec review of `2395a1a..2899350` (Opus): PASS WITH FINDINGS (4 High, 4 Medium, 4 Low)
| Ref | Finding | Outcome |
| --- | --- | --- |
| H1 | The edge and the database would have named a recording by two different positions, so the insert of most voice answers would fail | Fixed: W0-20, one key builder with a test |
| H2 | Suspended and withdrawn messages had no draws, so the jobs could not place their rows | Fixed: W0-20, `servedRowsOf` with tests |
| H3 | The help panel had no source for the employer's contact | Fixed: W0-21; the two readers' columns are in `m3b_candidate` |
| H4 | W0-19 changes the wording of a default the founder approved (F-M3b-3: "skipped with reason `accommodation`") | The private value is built; the founder is asked to confirm (F-M3b-3 follow-up) |
| M1 | A lost answer could lose the accommodation flags | Fixed in the interface: W0-22. Test owed by stream D1 |
| M2 | W1-1 (no result for a voice test before M5) left the sweep and the report date open, and a founder should know | Fixed: both in `m3b_candidate`; FOUNDER-QUEUE row F-M3b-13 |
| M3 | The RPC schemas escaped the rule sweep of the tests | Fixed: they are swept |
| M4 | An assertion on rules 1 and 2 could not fail | Fixed: a complete withdrawn message, parsed alone and refused as every other kind; full fixtures for four more contracts |
| L1 to L4 | Comments in `flow.ts`, the brief, the pre-flight's numbering, presets typed by hand in a test | Fixed; the preset test reads the seed |
| Spec lines | 13 lines contradicted a ruling | Corrected |

### Runtime schema, database review of `9829872..31e555a` (Opus): PASS WITH FINDINGS (3 Medium, 2 Low)
| Ref | Finding | Outcome |
| --- | --- | --- |
| M1 | A retake could ask another version of a question the session had already asked | Fixed `e1e7cee` |
| M2 | Publishing counted item versions, not questions, for the spare a retake needs | Fixed `f884d02` |
| M3 | BPO Voice template v2 missing | By ruling: the lead migration at D2's merge (pre-flight §4) |
| L1, L2 | Three assertions that pass without their code; two personas missing | Fixed `33e7597`, `4e004ac`, `70b0632` |

### Candidate schema, database and security reviews of `b19bbb3` (Opus): both PASS WITH FINDINGS (6 Medium, 10 Low)
| Ref | Finding | Outcome |
| --- | --- | --- |
| DB 1, SEC M1 | A candidate who withdrew at some stages still got messages, and their request still reminded staff | Fixed `27db94a` |
| DB 2 | A withdrawal during an outage could make the final mirror fail for good | Ruling: the final row is accepted when a request exists, and the request's stage is corrected: `59a4c7b`, `b2a377f`; also for an expired invitation `24f5d9a` |
| DB 3, SEC L4 | A policy edit between reading and consenting records the wrong policy version | Stream D2 compares after the insert (pre-flight §4). Harmless while the pin is on v1 |
| SEC M2 | The scoring workers could not see a withdrawal, so answers could reach the grader | W0-24: `session_withdrawn`, a guard on grader runs, a lock: `24b548d`, `b021106`, `c4addab`. Stream D3 calls it first |
| DB 6, SEC M3 | A `withdrawn` consent without a request stopped nothing | Fixed `a94adc4` |
| DB 4, 5, 7, 8, SEC L1, L5 | A lost reminder when nobody is eligible; approval after the start; a report date after a withdrawal; missing tests; a forgeable reschedule reason; banned members reminded | Fixed `cd579f2`, `d180b1c`, `06a84d1`, `27918c9`, `1a677a5`, `59a4c7b` |
| SEC L2 | `kinds_count` next to the ciphertext | Dropped: W0-23, `8371a84` |
| SEC L3 | `retake_reason` readable by the scoring workers and staff | Fixed `ffbdc6a` |
| DB, older cycle | A staff slot edit and a lobby withdrawal can deadlock | Stream D2: `consentWithdraw` retries a deadlock as `portalReschedule` does |

### Merged schema, spec review of `4bf1c90` (Opus): PASS WITH FINDINGS (1 Medium, 6 Low)
| Ref | Finding | Outcome |
| --- | --- | --- |
| 1 | 16 spec lines contradicted the SQL after the fix rounds | Corrected |
| 2, 3 | The contract took an org address, and an empty recording, that the tables refuse | Fixed; a test compares the two patterns |
| 4, 5, 7 | Missing claim and persona cases; a reminder after the test has started | Fixed on `m3b/w0-races`, `5ff7125` |
| 6 | Three justified test changes were not on section 12's list | Listed |

### From chat C (M4 spec, `m4/spec` c00eba2) and chat A
| Ref | Point | Outcome |
| --- | --- | --- |
| C1 | `photoSkippedReason: 'accommodation'` in the mirror named the accommodation | Fixed before it was reported (H2 above, `2899350`): the contract has no such value, and a contract test refuses it. A test over the real mirror, evidence files and logs is owed by stream D1 (AT-M3b-14, AT-M3b-28) |
| C2 | M4 will change three M3b rules by name: the settle grant's scope, a declaration during the test, `accommodation_applied` going from false to true | Recorded, owner M4. Nothing in Wave 0 blocks them: the settle grant is code, `accommodation_applied` is held by `sessions_guard` (a function M4 re-derives, no CHECK), and one declaration per invitation is a unique constraint that M4 can drop |
| A2 | From the M3a REVIEW (REV-5): a chain leaf over typed text without a secret lets a reader of the evidence file guess the text piece by piece. `scratch.text` has a leaf and no nonce, so M3a's fix alone does not cover it | Open, High until fixed; nothing writes such an event before stream D1. Owner lead: solved before D1 starts, with the secret M3a's fix introduces or one of our own |
| A1 | A second candidate in the same open page inherited the first one's consent proof | Fixed in `4943ab5`, with a test that failed before |

### Merged Wave 0, security re-review of `56f0687` (Opus, fresh): PASS WITH FINDINGS (4 Medium, 3 Low)
| Ref | Finding | Outcome |
| --- | --- | --- |
| M1 | The pre-flight did not carry the fixes that exist in an interface only | Fixed: a table with a named test for each (pre-flight §4) |
| M2 | An open-book test would have stored full-screen exits as nudges, which its notice does not say | Ruling W0-25, streams D1 and D7 |
| M3 | A candidate whose invitation was revoked could not withdraw the consent | Ruling W0-27, fixed `8c49334` |
| M4 | The notice left out two voice timings, and the device check sent a value worked out from camera frames | Fixed: both texts; `lowLight` is off the wire (W0-26) |
| L1 | A damaged link in an open page leaves the page's flow running, also for a second person | M3a's ruling W2-17 decides this on purpose (a stray address must not end a running test). Passed to chat A for the M3a REVIEW |
| L2 | `over` did not say that a portal token is needed | Fixed in the interface and the pre-flight |
| L3 | "Accommodation applied" next to "no start photo" lets an employer guess `no_camera` | Pre-flight, stream D5; added to the founder's F-M3b-3 follow-up and the counsel list |

### Merged schema, database re-review of `56f0687` (Opus, fresh): PASS WITH FINDINGS (2 Medium, 4 Low)
| Ref | Finding | Outcome |
| --- | --- | --- |
| 1 | The jobs' own statements would still refuse the late ended session that the guard now accepts | Stream D3: pre-flight §4, with a test through the real statements |
| 2, 3 | A withdrawal in the test whose messages were all lost could never be recorded once the invitation expired; its stage could stay `lobby` | Fixed `406de41`, `0ea08e9`, `7b7ab1b` |
| 4 | Staff were reminded about a request on an expired invitation | Fixed `703f0e4` |
| 5 | The fixture helper turned a "no" into a "yes" for an invitation whose link is over | Fixed `072fc40`: it raises |
| 6 | `reschedule_for_extra_time` shares the known slot deadlock | Stream D2: pre-flight §4 |
| Note | The files take exclusive locks on `sessions`, `invitations` and `consents` | Apply in a quiet window with a `lock_timeout`; owner lead, with the first staging deploy after Wave 3 |

### Left in place after the revokes of B-30 (no finding)
`trace_api` still reads six `invitations` columns and most `consents` columns that no statement uses; the policy `consents_insert_api`, two guard arms and `private.mirror_session` have no caller left. Harmless; owner lead, M3b FIX or M7.

## What no reviewer has seen (for the M3b REVIEW)
| Commits | What | Checked by |
| --- | --- | --- |
| `a1f8923` | the fixes of the security re-review: notice wording, `lowLight` off the wire, the pre-flight table | the lead, tests |
| `8c49334` to `072fc40` | the SQL of the last round: revoked and expired invitations, the stage helper, the fixture helper | the lead read the SQL; full pgTAP and races green |

## Unproven until later (not findings)
| What | Why | Owner, when |
| --- | --- | --- |
| Races run against hand-written SQL in the callers' roles (`scripts/test-concurrency-local.mjs`, 14 M3b scenarios), not against the gateway and jobs code | that code is Wave 1's | streams D2 and D3 |
| An integrity band against a withdrawal, a score first and then a withdrawal | not raced; the band uses the same lock function as the two raced writes | accepted |
| A session row inserted at the same moment as an approval is not seen by it (both lock `FOR SHARE`) | `sessionGrant` refuses a start while a request is pending | stream D2 |
| DC-M3b-1 against the local edge (it passed against a plain server) | needs `e2e/**` | lead, after BUILD 4 |
| Every Hindi text: catalog, notice v2, message templates | drafts until a native reviewer and counsel approve them (F-M3b-6) | founder, before M8 |
| The tier bounds of `DEVICE_TIER_POLICY_V1` | provisional until a real low-end phone is measured (DC-M3b-3) | BUILD 5; nothing reads the level before M4 |

## For counsel, with the notice v2 (F-M3b-6)
- The notice does not say that an AI model may help score written or spoken answers. Nothing does today; M5 needs that line and a new template version before it ships.
- It says "never which accommodation". An employer who sees "accommodation applied" and a missing start photo can guess `no_camera`, though anyone may decline the photo.
- It does not say where data is stored. Durable Object storage is not pinned to India (build-notes Q43), so "stored in India" would be untrue.
