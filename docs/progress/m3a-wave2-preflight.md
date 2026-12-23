# M3a BUILD 3 pre-flight: C4 candidate app

> **Re-checked against the merged C1 (`3701a3d`), 2026-12-22.** Its open questions are settled by spec §1.8 W2-1 to W2-14, and
> the writer works from `m3a-wave2-brief-c4.md`. Wrong or incomplete below: the heartbeat belongs after `hold()`, not in
> `createOutbox` (§3); compaction loses the edits of a long outage and goes (W2-9); a carry's `stream_closed` has two causes
> (W2-6); L4 also needs `text()` and `choice()` in `workers/edge/src/session.test-helpers.ts`, whose cast hides a missing `n`
> from the type checker; the server-side stream anchor of §3 is fixed (W1-17).

Read-only report on `m3a/w1-merge` @ `2f70bbb`. Nothing was run or changed. Edge behaviour is quoted from `m3a/c1-edge` @ `5b013d2`, where a fix round is running.
Short paths: `app/` = `apps/candidate/src/`, `contracts` = `packages/shared/src/contracts-candidate.ts`, `spec` = `specs/m3a-session-authority.md`, `edge core` = `workers/edge/src/session-core.ts`.

## 1. What is ready
- The §5 contract shapes exist: `n`, `nonce`, `origin`, `ackStreamId`, `connectivity`, `bufferKey`, `BufferKeyReq/Res`, `SuspendedStart`, `StreamClosedBody` (contracts:178-546). `CONNECTIVITY_POLICY_V1` exists (`packages/shared/src/connectivity-policy.ts:21`).
- The app already lists `suspended` and `stream_closed` in `ERROR_STATUS` (`app/api.ts:74-75`).
- The edge at `5b013d2` sends nonce, `ackStreamId`, `connectivity`, `bufferKey` beside the view, the suspended members and `POST /v1/session/buffer-key` (`routes-session.ts`).
- WebCrypto is available in tests: happy-dom 21.0.4 exposes Node `webcrypto` (`happy-dom/lib/window/BrowserWindow.js:656`), and the runtime is Node 22.
- CSP does not govern IndexedDB or WebCrypto, so `public/_headers` and `scripts/check-headers.mjs:21-69` need no change. `crypto.subtle` needs https or localhost.
- Bundle: initial JS was 86.1 kB gzip against 150 kB (`scripts/check-bundle-size.mjs:22`). This is from stale builds in other worktrees (`m2-integration`, 2026-12-11), not from this branch. The `Test` chunk (9.8 kB) is lazy and not counted.
- **Not ready:** IndexedDB in unit tests, two candidate guard tests that forbid what C4 must do, and the rulings in §2 and §5.

## 2. Lead must add or rule before C4 starts
| # | Item | File:line | Why | Exact change | AT |
|---|---|---|---|---|---|
| L1 | IndexedDB in unit tests | `apps/candidate/package.json:18-30` | happy-dom 21.0.4 has no IndexedDB (no match in its `lib`), Node 22 has none, and `fake-indexeddb` is not in `pnpm-lock.yaml` | Lead decision. Suggested: add `fake-indexeddb` as a dev dependency (catalog, two-week release-age rule, lockfile). Alternative: a `BufferStore` interface with a memory double, which leaves the real adapter untested until E2E | 31, 02 |
| L2 | Guard forbids IndexedDB | `app/candidate-guards.test.ts:171-175` | `where(/localStorage\|indexedDB\|caches\s*\./)` must be empty | Ruling: allow `indexedDB` in one named module (e.g. `app/buffer/store.ts`) only, keep `localStorage` and `caches` banned everywhere, and add an assertion that only ciphertext is written. Record it so it is not read as weakening a test | 31, 02 |
| L3 | How the app gets 120 s | `app/candidate-guards.test.ts:95-96, 218-224`; `connectivity-policy.ts:2` | The view carries no `pauseAfterSeconds` (contracts:192-198). Importing `@trace/shared/connectivity-policy` fails both guards, although that file says the app bundles it | Ruling: allow that one import in both assertions (recommended, no hardcoded copy) | 31, 01 |
| L4 | `n` and `nonce` required | contracts:375, 383, 178, 836; edge core `wrongNonce` in `#accept` (`if (n === undefined) return false`) | W1-1 | Make them required and delete the edge's `undefined` branch **in the same merge as the app sends `n`** | 09, E12 |
| L5 | Other Wave 1 optionals | contracts:230, 859 (view `connectivity`), 467, 469 (ack) | L1/W1-2 | Make required. The edge already sends them | 31 |
| L6 | Casts: decide the shape before dropping them | contracts:205, 231-262, 860-895, 298-302, 1407-1409; edge core:269-270 | Edge `View = z.input<typeof SessionView>`. Removing `unlessSuspended` makes `streamId`, `items` and `answers` optional in that type and likely breaks `view.items` and similar uses in about 25 edge test files (inferred, not compiled) | Suggested: export narrowed `LiveSessionView` types (fields required) plus the suspended types, make attach and start parse to the union, and drop `NotYetSuspended`. Edge `View` then points at the live type | 29 |
| L7 | `e2e` sends answers without `n` | `e2e/tests/candidate-store.spec.ts:456-480`; type at `e2e/support/candidate.ts:21` | Would be 400 once L4 lands | Add `nonce` to the local type and send `n: served.nonce`. `candidate-ui.spec.ts` only reads the app's own batches | 29 |
| L8 | Contract fixtures | `packages/shared/src/contracts-candidate.test.ts` (answer and view cases) | Expect optional fields today | Update with L4 to L6 | 09 |
| L9 | No `sessionId` on two answers | contracts:279-285 (suspended start), 295 (submitted start) | The store is per session and the AAD starts with `sessionId` (A-12) | Suspended: C4 calls `attach` with the tail token (allowed, W1-12) to get `sessionId`; no contract change. Submitted: see §5 G3 | 02, 31 |
| L10 | Rules copy becomes false | `app/copy.ts:121` | It says the timer "keeps running even if you lose your connection or close the page" | Founder or lead to approve new wording (candidate-facing promise; C4 owns the file). Spec §7 is silent | 01 |

Also lead-run, after L4: `pnpm typecheck` over edge tests that build answer events (`session.test-helpers.ts`, `start.test.ts`, `session-do.draw.test.ts`, `log-hygiene.test.ts`, `session-do.nonce.test.ts`, `session-do.paused-edits.test.ts`, `session-chain-do.test.ts`). Some may rely on an omitted `n`; `log-hygiene.test.ts` is lead-owned. api and jobs appear unaffected (the only jobs hit is `integrity/load.test.ts`, one line; unverified).

## 3. Contracts and bindings
| Contract field | Today | C4 needs | App today |
|---|---|---|---|
| answer `n` | optional (contracts:375, 383) | required | never sent |
| item `nonce` | optional (:178, :836) | required | ignored; fixtures `MCQ_ITEM`, `WRITTEN_ITEM`, `mcqItemV2`, `writtenItemV2` lack it (`app/fixtures.test-helpers.ts`) |
| ack `ackStreamId`, `connectivity` | optional (:467, :469) | required | not checked (`app/api.ts:423-429`) |
| view `connectivity` | optional (:230, :859) | required | not checked (`app/api.ts:282-369`) |
| `origin` on a batch | optional by design (:454) | used for carry | none |
| `bufferKey` on start, attach, tail | optional for good (:283, :293, :301) | read; re-post if absent | ignored |
| `BufferKeyReq/Res` | ready (:305-308) | new method in `CandidateApi` (`app/api.ts:489-513`) and in the doubles `test/Test.test.tsx:74`, `test/TestV2.test.tsx` | missing |
| suspended start member | in the union (:296), hidden from the app type (:1407-1408) | handled | rejected (`app/api.ts:375-378`) |
| suspended attach view | type cast (:300) | handled | rejected (`app/api.ts:289, 345, 380`) |
| `StreamClosedBody.ackSeq` | ready (:542-545) | read | dropped by `failureOf` (`app/api.ts:455-464`) |
| state `suspended_awaiting_reschedule` | in `SessionState` (:61) | accepted | `isSessionState` lacks it (`app/api.ts:166`), so tail-carry acks on a suspended session would read as `unexpected` |
| bindings, wrangler, CSP | none needed | none | n/a |

### Today's behaviour against a suspended or retired session (from code, not run)
- **Events:** `stream_closed` and `suspended` are not in `ENDS` (`app/test/outbox.ts:140-151`), so they reach `goOffline()` and retry forever (:465-467).
- **Boot attach:** a suspended view fails the guard as `unexpected`, which `isOffline` counts, so the app shows the network error with retry (`app/App.tsx:62-65`). The wave-1 notes (`m3a-wave1-notes.md:27`) say the token is cleared; on this path it is not (`App.tsx:67` is not reached).
- **Start:** a suspended answer shows the network copy (`app/steps/RulesStep.tsx:97`).
- **Submit:** `suspended` falls through to the 5 s retry loop when automatic (`app/test/Test.tsx:361-376`).

### Items inside C4's own files that the writer brief must name
- **Heartbeat on stream open** (owed from the C1 security finding, `m3a-wave1-review-findings.md:79-83`): the beat is interval-only (`app/test/outbox.ts:474`), first after 10 s. Queue one in `createOutbox`. This shifts `seq` expectations in `outbox.test.ts` (and possibly others). The server-side anchor fix is still needed, since a modified client can skip it.
- **`timeUp` latches:** only `setTimeUp(true)` exists (`Test.tsx:465`), and `applyView` (:166-179) does not reset it. A client offline past its stale deadline would auto-submit after being credited. The timer must not expire while paused, and a moved deadline must clear it.
- **Section-deadline timer** (`Test.tsx:268-277`) closes sections from the stale clock; suppress it while paused (§3.1).
- **Pause test:** spec §7 writes `performance.now() > tMaxAcked + 120 s`, but `t` counts from `originMono` (`Test.tsx:228`, `outbox.ts:183`). Compare `now - originMono`.
- **Numbering:** `seq` is assigned only when a batch is built (`outbox.ts:311`) and removed again on a refused batch (:339); 10-minute compaction rewrites edits (:353-374). The buffer needs a `seq` for unsent events (AAD and contiguous carry), so persisted records must be renumbered or rewritten in step with the queue.
- **Carry rules (edge core `#running`, `#tail`):** running session: `streamId` = the new active stream, `origin` = the old one, `ackSeq` counts the origin. Suspended: `streamId` = `origin.streamId`, and only inside the tail window. `attach` and `buffer-key` are limited to 6 a minute (`SESSION_LIMITS`).
- **Session store:** never pass `bufferKey` into `saveSession`; its spread keeps any extra key (`app/session-store.ts:34-37`).

## 4. Acceptance tests
| AT | Kind, owner | Readiness |
|---|---|---|
| 01 | E2E chaos, BUILD 4 | App behaviour is C4's (hide item, lock, keep typing after attach). Needs L3, L4. Runner and job exist (`e2e/playwright.config.ts:21-55`); the spec file does not |
| 02 | E2E, BUILD 4 | Needs L1, L2, L9. Note for BUILD 4: closing a Playwright **context** discards IndexedDB, so close the page, or use a persistent context |
| 09 | edge and pgTAP | DO half exists (`session-do.nonce.test.ts`); "missing n → 400" lands with L4. App must echo the nonce |
| 14 | E2E, BUILD 4 | Flow exists: `started` → OTP → `next: 'start'` → rules step (`app/flow.ts`). Second device posts its own key and must adopt the answer (E25) |
| 15 | edge and E2E | No app change beyond not breaking auto-submit; see the `timeUp` item |
| 29 | all | `app/session-resume.test.tsx:64-108` mocks an ack without `ackStreamId`/`connectivity` and a view without `connectivity`; add the fields |
| 30 | edge | DO file exists. Its client half ("no key → re-post") needs a case in `app/buffer/buffer.test.ts` |
| 31 | app units | `app/buffer/buffer.test.ts`, `app/test/pause.test.tsx`, `app/steps/suspended.test.tsx` do not exist; all inside C4's row. Needs L1-L3. `security-hygiene.test.ts` gets the no-`bufferKey`-in-sessionStorage case |
| 16, 18, 19 | not C4 | 18's E2E assertion rides `m3a-second-device.spec.ts` |

Tests that pin today's behaviour: the two guards (L2, L3); `outbox.test.ts` (seq numbers, offline handling); `api.test.ts:700-790` (guard tables need suspended and new-field cases); `Test.test.tsx`, `TestV2.test.tsx` (API doubles); `fixtures.test-helpers.ts` (type errors after L4, L5); `session-resume.test.tsx`; `session-store.test.ts` (unchanged unless `StoredSession` changes).

Copy (rule 2): spec §7 gives the paused, suspended and "time was paused" strings (spec:340-341). `SEAT_OR_REJECT` also scans `copy.ts` (`candidate-guards.test.ts:188-205`), so avoid "N left" and "reject". `suspended.test.tsx` must assert no outcome words.

## 5. Ownership gaps and suggested rulings
- **G1.** C4's row is `apps/candidate/src/**` except `photo/**` (spec:415), so `main.tsx` and `config.ts` are included. `apps/candidate/package.json` is not: **lead** edits it with the lockfile (L1).
- **G2.** `packages/shared`, `e2e/**` and the edge `n` branch are lead. Do L4 to L8 as one lead commit merged with C4, so no commit has a required `n` and an app that omits it.
- **G3.** A finished session found through start or resolve gives no `sessionId` (contracts:295), so "delete the store of a session the server reports finished" (R3 SEC2-2) is possible only on the receipt and attach paths. Suggested: rely on the 4 h sweep for the others and record it in §1.8. Do not delete all stores, since another candidate may share the browser.
- **G4.** `ServedItem`, `EventBatchAck` and view guards are hand-written (`app/api.ts`); C4 must add the new checks. Nothing compiles them against the contract.
- **G5.** Deploy order: an old app against a required-`n` edge gets 400 and drops edits. Keep the "no staging deploy between waves" rule (`m3a-wave1-preflight.md:53`) until app and edge ship together.

## 6. Risks and open questions
1. `5b013d2` is moving. Re-check after the C1 fix round: empty-stream edge anchoring, the `carryUntil` check on suspended tails, and the lazy meta upgrade (W1-13).
2. Spec §7 asks for every unacknowledged event to be stored before sending. Encryption is async while `outbox.text()` is sync (`outbox.ts:477-485`), so a tab closed mid-write can lose the last keystrokes. The brief should set the ordering rule.
3. Before the first ack there is no `tMaxAcked`; rule what the lock uses (suggested: stream open time).
4. The key is per session, but the app posts it only after it has a session token. Edits typed before the post answers have no key; rule whether input waits.
5. Background-tab timer throttling could stretch the 10 s heartbeat; not verified against the 120 s threshold.
6. Not checked: app ESLint rules for new globals, `scripts/scan-dist.mjs` against the new bundle, the Timer's `useNow` internals, and whether the E2E support's captured batches (`e2e/support/candidate-ui.ts:145-148`) are affected by carry batches.
