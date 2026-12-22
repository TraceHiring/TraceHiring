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

### From chat C (M4 spec, `m4/spec` c00eba2) and chat A
| Ref | Point | Outcome |
| --- | --- | --- |
| C1 | `photoSkippedReason: 'accommodation'` in the mirror named the accommodation | Fixed before it was reported (H2 above, `2899350`): the contract has no such value, and a contract test refuses it. A test over the real mirror, evidence files and logs is owed by stream D1 (AT-M3b-14, AT-M3b-28) |
| C2 | M4 will change three M3b rules by name: the settle grant's scope, a declaration during the test, `accommodation_applied` going from false to true | Recorded, owner M4. Nothing in Wave 0 blocks them: the settle grant is code, `accommodation_applied` is held by `sessions_guard` (a function M4 re-derives, no CHECK), and one declaration per invitation is a unique constraint that M4 can drop |
| A1 | A second candidate in the same open page inherited the first one's consent proof | Fixed in `4943ab5`, with a test that failed before |

## Unproven until later (not findings)
| What | Why | Owner, when |
| --- | --- | --- |
| Lock orders of extra time (member, SLA job, start now), lobby withdrawal against start, withdrawal against mirror | the race harness is in `scripts/**` (W0-6) | lead, Wave 0 if chat A agrees, else after BUILD 4 |
| DC-M3b-4, the axe baseline of today's screens | needs `e2e/**` | lead, after BUILD 4 |
| DC-M3b-1 against the local edge (it passed against a plain server) | needs `e2e/**` | lead, after BUILD 4 |
| Every Hindi text: catalog, notice v2, message templates | drafts until a native reviewer and counsel approve them (F-M3b-6) | founder, before M8 |
| The tier bounds of `DEVICE_TIER_POLICY_V1` | provisional until a real low-end phone is measured (DC-M3b-3) | BUILD 5; nothing reads the level before M4 |

## For counsel, with the notice v2 (F-M3b-6)
- The notice does not say that an AI model may help score written or spoken answers. Nothing does today; M5 needs that line and a new template version before it ships.
- It does not say where data is stored. Durable Object storage is not pinned to India (build-notes Q43), so "stored in India" would be untrue.
