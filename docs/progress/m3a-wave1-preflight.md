# M3a Wave 1 pre-flight (`m3a/w0-merge`, `10a86c6`)

Read-only agent report (2026-12-11); read from code, nothing was run. The lead has not checked every line. Read `m3a-wave1-notes.md` first. **The stream table is §13.3, not §13.2: Wave 1 = C1, C2, C3. C4 is Wave 2 (with C5).**

## 1. Per writer

**C1 edge** (`workers/edge/src/`). New: `session-connectivity.ts`, `session-chain-do.ts`, `mirror-progress.ts`.
- `session-core.ts`:
  - **`finished()` :361 is `state !== 'in_progress'`. A suspended session would be answered a receipt everywhere.** Split it first.
  - `Meta.activeStreamId` becomes nullable (`#hw` :524).
  - `K` :339, `evidenceKeys` :363, `#times` :488, `#lazyFinalise` :563, `#view` :598, `start` :764, `attach` :866, `item` :889, `events` :1037, `#accept` :1067, `submit` :1276, `alarm` :1307, `#finalise` :1326, `#mirrorMessage` :1364 (`mirrorSeq: 1` at :1381), `#deliver` :1491, `#schedule` :1573.
  - `#accept` saves meta only when `hw` moved, so store `L` before calling it.
  - Thinned heartbeats already take no gseq. Refused signals need the same `hw = seq; continue`.
- `session-core-v2.ts` `sectionClocks` :242; `session-evidence.ts` `eventsNdjson` :205; `session-do.ts` :60 (send takes `MirrorQueueMessage`), :107; `http.ts` (`stream_closed` body); `routes-session.ts`.
- Calls:
  - `CONNECTIVITY_POLICY_V1`
  - `chainGenesis(sessionId)`, `chainLink(prev, entry)`, `chainLine(prev, entry)`
  - `eventLeaf(stored)`, `evidenceLineOf(stored)` (null for answers and finishes)
  - `sha256HexSync(string | Uint8Array)`
  - `SessionAuthorityMirror`, `SessionProgressMessage`, `StreamClosedBody`, `BufferKeyReq/Res`
- Transition `data`: at most 20 keys; its only fixed words are `contact`, `suspend` and the session states.

**C2 api** (`services/api/src/modules/`). New: `candidate-gateway/{index,db,sql}.ts` and tests, `candidate/store.test.ts`, `candidate/link-db.test.ts`.
- `candidate-rpc.ts`: `depsFromEnv` opens `API_DB` for every method. Split it: four link methods → `openApiDb({ API_DB: env.API_LINK_DB, API_DB_URL: env.API_LINK_DB_URL })`; three lobby methods → gateway, without opening `API_DB`. Pass the whole `env`; naming `API_CANDIDATE_DB` there fails lint.
- **Trap:** `runCandidateMethod` casts the service to a full method record. A method removed from the service still typechecks, then fails as `unavailable`.
- Remove `ageDeclare`, `noticeGet`, `consentRecord` (`service.ts:406-470`) and the store's `insertConsent`, `declareAdult`, `setSessionId`.
- Add the branded `VerifiedClaims` to `token.ts`: absent today, though §5 lists it and lint allows it.

**C3 jobs** (`workers/jobs/src/`). New: `mirror/progress.ts`, `mirror/progress.test.ts`, `mirror/log-hygiene.test.ts`.
- `mirror/pipeline.ts` `createStages`: `deps.db.run('progress', m.orgId, …)` is already wired (`stage-db.ts`: mirror login, `trace_worker`).
- `mirror/writes.ts` `insertSession`, `insertItems(V2)` (add `nonce_sha256`), `upsertSession`. UPDATE grants cover every column needed; never update `connectivity_policy` (the guard refuses a change).
- Insert `session_disconnects` after the session row; `seconds` must equal `floor(to − from)`.
- `queue/consumer.ts`: `attempt()` returns only a boolean, so the error is lost; return its class. `Message.attempts` starts at 1: a = attempts − 1.
- **Trap:** `constantError` (`mirror/handler.ts`) turns a mid-transaction "Network connection lost." into `mirror_failed`. Classify around `tx.query` and `db.run` in `pipeline.ts`.
- `queue/sweep.ts`: no `mirror.json` → try `suspend.json` (`MirrorQueueMessage`); widen `send` and `queueSender`. `handlers.ts` should need no edit.

**C4 app, Wave 2** (`apps/candidate/src/`). New: `buffer/**`.
- `api.ts`: `isSessionState`, `isSessionView` :282, `isSessionViewV2` :336, `isSessionStartRes` :375; `failureOf` drops `stream_closed`'s `ackSeq`.
- `App.tsx:63-67,117`; `outbox.ts:445-467`; `Test.tsx:154,283,359`; `session-store.ts` (its spread would keep a `bufferKey`).

## 2. Conflicts and order

| File | Wanted by | Owner |
| --- | --- | --- |
| `contracts-candidate.ts` (casts, required fields) | C1, C4 | lead |
| `session-chain.ts` allow-list; `log/redact.ts` (`n`) | C1 | lead, before C1 |
| `route-inventory.test.ts` (+ `POST /v1/session/buffer-key`) | C1 | lead, in C1's merge |
| `edge.test-helpers.ts:272` builds `SessionCore` | C1 | lead; C1 keeps new deps optional |
| `rls_m2_api_statements.test.sql:657-659`, `scripts/test/api-sql-drift.test.mjs:227` (`setSessionId`) | C2 | lead, in C2's merge |
| `queue/test-fixtures.ts`; `queue/wiring.test.ts:56-60` | C3 | C3 (no row names them) |
| `cross-session`, `receipt`, `clock` tests (edge) | C1 | C1 (no row names them) |

Merge **C3 → C1**; C2 any time. `ci.yml` deploys api → jobs → edge, the right order. **No staging deploy between waves:** today's app drops a batch's edits on 400 and loops offline on `stream_closed`. Staging is also refused until F-M3a-4 (`PENDING_BINDINGS`). Local URLs for both new logins exist (`e2e-local-secrets.mjs:185-186`).

## 3. Spec vs code

- §3.7 `outageSecondsTotal` → `outageSecondsSum`; add `amnestyRelogins`.
- §3.5 `verifyChain` takes an optional third argument, `expected`.
- A-20 kid pattern: done (`KID_RE`, `contracts.ts:7`). Nothing left for C1 in `token.ts`.
- §6.1 photo route is `PUT`.
- §6.2 gateway functions need an env argument.
- `cand_lobby()` inner-joins the notice: zero rows means "not yours" or "no notice". D1 separates `token_invalid` / `unavailable`; D1's age step needs no notice. Read `invitations` first.
- D1 `ageDeclare` ignored expiry; the guard now raises 42501 past `expires_at` or the drive grant.
- AT-M3a-26: `publish.test.ts` has no such case; C2 adds it.

## 4. Tests that break

- **C1:** A-31 replaces D1's auto-submit of a silent session, and jumps over 120 s now pause, credit and retire streams. Expect failures in `session-do.timer` (:91, :155, :179, :221, :311), `session-do.real:124`, the section clocks of `session-do.draw` (:185-254). Exact acks: `autosave:215`, `timer:86`, `limits:180`. Evidence order: `mirror.test:105,222`; single send: `real:129`.
  - On purpose: `autosave:182` (carry is 400), replace; `autosave:126-151` (superseded), keep.
- **C2:** `sql-drift.test.ts` and its snapshot (frozen list :40-49); `candidate-rpc.test.ts` (27 lines use the moved methods); `schedule.test-helpers.ts`; perhaps `expire-drive.test.ts:59` (lobby step writes `expired`).
  - On purpose: `candidate-rpc.test:784` (13 methods), keep.
- **C3:** `pipeline.test:82` and `wiring.test:56` pin the placeholder, replace. `fakeMessage.retry()` ignores its options; extend it. Keep `consumer.test:605-702`.
- **C4:** `api.test`, `session-resume.test` (not examined in detail).

## 5. Questions for the lead (defaults)

1. Make `n` required in Wave 1 (AT-M3a-09)? **No:** C1 accepts a missing `n`, refuses a wrong one; the lead flips it with C4.
2. A-24 delay on every `retry()` (notes) or only `db_unavailable` (§3.7)? **Every:** an unrecognised cut would otherwise burn 15 retries.
3. Gateway 42501 → which code? **`link_expired` if past `expires_at`; `step_required` if not `otp_verified`; else `closed`.**
4. Suspended start: call `sessionStarted`? **Yes,** as the `submitted` path does today.
5. List refused signals in `refusedSeqs`? **No,** answers only.

**Not checked:** error wrapping in quality/integrity, `max_retries` in wrangler, C5's files, `.dev.vars`, E2E impact.
