# D1: edge session and lobby record (branch `m3b/d1-edge`, no database)

Read `common.md` first, and M3a's spec `specs/m3a-*.md` §1.8 (rows FX-*) and §3: its session rules stay. You merge last, on top of
D3 and D2.

## Files
Yours: `workers/edge/src/{session-core,session-core-v2,session-do,session-evidence,session-connectivity,session-chain-do,
mirror-progress,routes-session,route-support,http,token,routes-lobby,otp-do,otp-core,app,lobby-record}.ts`, every `session*.ts` and
`session*.test.ts`, `start*`, `mirror*`, `lobby*`, `token`, `log-hygiene`, `route-inventory` tests, `*.test-helpers.ts`, new
`routes-voice*`. Not yours: `routes-invite`, `routes-portal`, `routes-photo`, `rpc` (stream D4), `wrangler.jsonc`.

## Build, in this order (commit each)
1. **Flips (pre-flight §2).** `ClientEvent`, `EventBatchReq`, `SessionState`, `ServedItemV2`, the views, `SessionStartRes`, and the
   package: a `v: 3` package parses as v1 today. v1 and v2 packages are served exactly as before.
2. **Start (§3.4).** Pin extra time, flags, device and support in meta at the first start; a re-login never changes them. The
   deadline follows B-12; timed sections take the scaled seconds. The token cap becomes 18,000 s together with api's.
3. **Lobby record (W0-14, W0-15, W0-22)** as `lobby-record.ts` fixes it. The first flags win. A proposal is stored before the api
   call and confirmed by its answer or by `accommodationsDeclared: true`. While `withdrawal` stands, every lobby route and a lobby OTP
   answer 409 `withdrawn`, whatever Postgres says. Routes of §7.1 with their body limits.
4. **Withdrawal (§3.6).** `withdrawBeforeStart()` with its tombstone, `withdraw()`, `withdrawAfterEnd()`; each idempotent. The alarm
   repeats a pending one with a fresh token from `portalMint` (purpose `status`) and stores none; a final refusal stops it, logs ids
   only and keeps the record. `over` needs a portal token first. A withdrawn session's last message is `session_withdrawn`.
5. **Voice (B-16 to B-20, §7.3, W0-17, W0-20).** Attempts, chunk bounds, the manifest that binds the chunks, reservation before the
   R2 put, assembly, the settle window, the retake. `routes-voice.ts` for the PUT. Keys only through `voiceObjectKey` and
   `voicePartKey`: the draw position, not the wire's.
6. **Other events.** Scratchpad (cap, `scratchpad.json`, no evidence line), diary (50), help, nudges only where `captureSignals` has
   `fullscreen_exit` (W0-25). The chain leaf of `scratch.text` and `answer.voice` is salted with the session's leaf key.
7. **Mirrors and evidence (§3.4).** Every message carries extra time, `accommodationApplied` and `device`; the additions of `suspend`,
   `tail` and the final one. `suspend` and `tail` also carry `photo` (W1-9). The jobs read the page's own clock in `t` and the event
   order in `gseq` (B-39): keep both meanings for the help and nudge events. The final mirror waits for the settle window and is written once.

## Tests that must exist
`session-{extra-time,start-device,accommodations,voice,voice-retake,settle,scratch,diary,help,nudge,package-v3,withdraw,
withdraw-before-start,withdraw-after-end}.test.ts`, `lobby-{record,withdraw,withdraw-race}.test.ts`, `token.test.ts` (18,000 accepted,
18,001 refused), the property test of the upload deadline (AT-M3b-31), `log-hygiene.test.ts` and `session-accommodations.test.ts` over
the **real** mirror, evidence and log output of a session with `no_camera` and `no_voice`. Contents: spec §14 and pre-flight §4. Race
tests drive the real object interleavings, not a mock that already serialises them. Chunks go to R2, never into
the object's storage (one stored value is at most 2 MB).
