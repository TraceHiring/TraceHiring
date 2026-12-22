# M3a BUILD 2 — first-review findings (for the fix rounds)

## C2 (m3a/c2-api-gateway @ 80a777a)
### security: PASS WITH FINDINGS
- MEDIUM candidate-rpc.ts:83,148-156 — `linkInFlight` slot leaks if the request is cancelled (client disconnect:
  pending promise never settles, `finally` never runs); 8 leaks → link methods 503 for the isolate's life. Fix: slots
  expire (Map<symbol, startedMs>, drop entries older than ~30 s before checking the cap; delete own in finally); test
  with a never-resolving run() and a fake clock.
- LOW candidate-gateway/index.ts:181,214,239 — public exports take `runtime: Partial<GatewayRuntime>` (could pass a
  past `now` to accept an expired token). Fix: move runtime-taking impls to internal `steps.ts`; index.ts exports
  3-arg wrappers with DEFAULT_RUNTIME; tests import steps.ts (boundaries.js allows only index from outside).
- Notes: consents_guard checks only notice_version_id (could add test_version_id/ruleset check — DB, lead, later);
  API_CANDIDATE_DB/API_LINK_DB pending (F-M3a-4) → staging fails closed.
### spec: PASS WITH FINDINGS
- MEDIUM candidate-rpc.ts:227-235 routesFromEnv().gateway untested past token verification (a swapped handler or
  `adult` hard-wired true would pass). Fix: optional 3rd param gateway runtime on routesFromEnv (re-export the
  GatewayRuntime type from candidate-gateway/index.ts), test dispatch through routesFromEnv: ageDeclare{adult:false}
  → blocked, declareAge bound [ORG, inv, false]; noticeGet shape; consentRecord carries shown notice id + hash.
  (Conflicts with the security LOW fix: reconcile — keep runtime off the public gateway exports; routesFromEnv
  can take an internal steps-level runtime only in tests via a non-exported path, or accept a runtime only in a
  test-helper factory.)
- MEDIUM gateway SQL never runs on Postgres (double matches by identity). Fix (lead, supabase/**): gateway statement
  snapshot + api drift test + verbatim pgTAP copies as trace_candidate (own row, foreign row, replay, minor →
  blocked_age, expired → 42501). Lead-owned; at minimum record as owed before C2 merge.
- LOW sql.test.ts:163-173 "a binding wins" asserts less than its title.
- Rulings: accepted `now >= expires_at`, consent-without-session-id → unavailable, unreachable step_required.
### database: PASS WITH FINDINGS (all statements predicted to work as trace_candidate)
- MEDIUM (= spec M2) no test runs the gateway's exact SQL on Postgres; pgTAP cage/csql differ ($n params, ON CONFLICT
  on a real first insert, `adult_self_declared is null`, returning); rls_m3a_gateway :774 claims a statement the
  gateway lacks. Lead: gateway SQL snapshot + drift check + pgTAP `prepare g_x(...) as <text>; execute` as
  trace_candidate: invitation read; cand_lobby; declareAge adult/minor/repeat→0 rows; first insertConsent→1 row +
  session id minted; replay→0 rows.
- MEDIUM index.ts:145-150, candidate-rpc.ts:113-120 — refusedWrite maps EVERY 42501 (grant drift, RLS drift,
  `no start window`) to a candidate code, logged nothing. Fix: refusal only when code 42501 AND message starts
  `TRACE_GUARD:` (excluding `no start window`); else rethrow → unavailable + sqlstate logged. Test with a
  gatewayFaults `{code:'42501', message:'permission denied for table invitations'}` → unavailable + log line.
- LOW (Wave 0 migration, lead, next migration) consents_guard FOR NO KEY UPDATE then consent_mints_session updates
  key column session_id → lock upgrade; use FOR UPDATE in the trace_candidate branch. Record as residual.
- LOW candidate.test-helpers.ts:400-407 double doesn't release seat / cancel plans on a minor drive row.
- LOW candidate.test-helpers.ts:611-617 double checks RLS before the guard (Postgres: trigger first).
- Info: double-click age loser → unavailable (D1 same); consent without session id stays unavailable.

## C3 (m3a/c3-jobs @ 512b7b0)
### security: PASS WITH FINDINGS
- MEDIUM sweep.ts:115-154, handler.ts:163-179, writes.ts:376-382, migration sessions :334-339 — sweep re-enqueues
  stuck finals every minute forever (final w/o authority after progress → 42501; final over in_progress with
  seq >= msg or over suspended → mirror_session_not_final); each failure after the full R2 read; 50 oldest stuck rows
  fill the sweep slots so healthy lost finals never replay. Fix: (1) fail fast in runMirrorUnsafe — read stored row
  right after the key check, before readAnswers/verifiedPhoto; refuse suspended / in_progress with seq >= msg / no
  authority when a row exists; (2) sweep memory: per (session, stage) enqueue mark with 2 h expiry (e.g.
  idempotency_keys scope `sweep_enqueue`) so a stuck row neither multiplies nor holds a slot. ((2) may need DB = lead.)
- LOW pipeline.ts:46-52 — postgres.js client programming errors (UNDEFINED_VALUE, MAX_PARAMETERS_EXCEEDED,
  NOT_TAGGED_CALL, UNSAFE_TRANSACTION) and TypeError/RangeError classified db_unavailable. Fix: stage_failed for
  those; keep no-code wrangler errors and CONNECTION_*/CONNECT_TIMEOUT as outages; tests.
- Notes: stale comment workers/jobs/wrangler.jsonc:79-80 (lead); C1 must never emit an outage with to<=from or
  credited+endedBy suspend (final would DLQ on the CHECK).
### spec: (pending)  ### database: (pending)

### C3 spec: PASS WITH FINDINGS (no Blocking/High)
- MEDIUM writes.ts:157-178,376-382 — final without authority over a progress row → guard 42501, DLQ, unreadable reason,
  untested. Fix: refuse first with constant `mirror_authority_missing` when authority undefined and a row exists (+test).
- LOW writes.ts:385-400 — validate outages before writing (to > from; credited ⇒ endedBy contact) in both stages,
  `mirror_bad_message`/`progress_bad_message` (+tests); lead may add a contract refinement.
- LOW writes.ts:76,219 — message outage `seconds` ignored: refuse when != floor((to−from)/1000) or test the override.
- LOW pipeline.ts:82-96 — own-error passthrough in runStage untested (direct test with fn rejecting
  'Network connection lost.' outside tx → same error back).
- LOW pipeline.ts:44-54 — classification edge cases (exempt only known constant codes; driver TypeError in tx.query).
- LOW fake-db.test-helpers.ts:122-147 — fake hard-codes the UPDATE conditions; progress.test.ts:173 weak `<= 1`;
  real guard is db-test/progress.db.test.ts → MUST run green before merge.
- LOW progress.test.ts:290-300 — tautological rendered_sha256 assertion.
- db tests read as correct against the migration.

## C2 fix round: DONE on m3a/c2-api-gateway (3aaf85f..4f060d5, 6 commits; api 1038 tests, boundaries OK per writer;
   not yet re-run by the lead). Lead follow-up: deny `../candidate-gateway/steps(.js)` in
   packages/config/test/gateway-boundary.test.ts; commitlint warning on 46fdda5 (footer), not rewritten.

## C1 (m3a/c1-edge @ 5b013d2; edge 673 pass, 3 expected lead-file fails, verified by lead)
### security: PASS WITH FINDINGS (no Critical/High)
- MEDIUM session-core.ts:1771-1774 with :831 — #retire freezes tMaxAcked only if the stream has tLast; an empty
  stream gets edge = +Infinity, so carried answers on it are never refused (modified client: attach, go offline,
  answer 30 min, carry; honest: drop right after attach). Fix: anchor the edge to the first carried event's t when
  tLast undefined (freeze on first carry); app sends a heartbeat on stream open (C4). Test in
  session-do.paused-edits.test.ts: empty stream, outage, carry past edge → refused + counted.
- LOW session-core.ts:1718-1727 — #tail checks only session tailWindowEnd, not the stream's carryUntil: a stream
  retired by an earlier credited outage (window closed) becomes carryable again once suspended. Fix: also refuse
  stream_closed when now > (origin.carryUntil ?? origin.retiredAt).
- LOW session-core.ts:1952 — after an accepted batch `#sync(current, now)` uses real now; use #clockNow (suspended v2
  tail carry can draw sections that open after the pause).
- LOW session-core.ts:241,:1294 — grantIat optional; δ check skipped when missing; make required (now or with C4).
### spec: PASS WITH FINDINGS (2 Medium, 7 Low; arithmetic correct)
- MEDIUM M-1 session-core.ts:687-689,782-788 — pre-M3a stored meta (no conn/chain/progress/mirrorSeq) throws on
  every request and alarm; pending pre-M3a final fails (NaN seq). Fix: lazy meta upgrade in #meta() (initialConn,
  chainStart, mirrorSeq 0, EMPTY_OUTBOX, …) + test with a hand-written D1 meta; or a recorded "no live sessions at
  the C1 deploy" rule plus a clean refusal.
- MEDIUM M-2 session-connectivity.property.test.ts:77-113 — random sequences lack re-logins/amnesty (SR2-5): add
  start steps with random amnesty; model consume = !credited && resumes < max && !amnesty; compare reloginCount,
  amnestyRelogins.
- LOW L-1 routes await the progress send / R2 rewrite (A-14 "no route waits"); mirror-progress.test.ts:71-72 comment
  wrong. Deliver from the alarm, or lead records the D1 precedent; fix the test either way.
- LOW L-2 S formula makes the tail window end L + 45 min + 999 ms: lead records a §1.8 ruling (C3/C4/E2E use it).
- LOW L-3 grantIat optional (= security LOW): make required.
- LOW L-4 bufferKey 6/min limit and tail-grant attach are not in the spec: record in §1.8 or remove.
- LOW L-5 session-evidence.ts:205-221 events.ndjson hand-built, not evidenceLineOf: switch, or test every signal kind.
- LOW L-6 session-core.ts:2422-2432 suspend.json vs chain.ndjson can disagree after a failed tail send: write chain
  lines only up to latest.authority.chainLength.
- LOW L-7 give-up sets evidenceSeq = mirrorSeq (suspend.json never rewritten); silent-stream edge (= security MEDIUM).

## Close-out (2026-12-22, lead): all four streams merged into `m3a/w1-merge`
Confirming re-reviews: C3, C2, C1 and the gateway SQL each PASS WITH FINDINGS (Low, or test and wording gaps); C5 passed
earlier. Every finding above is fixed, except the ones listed here.

| Open item | Severity | Owner, when |
|---|---|---|
| Sweep memory: `private.sweep_marks` (spec W1-14, full wording from the database review) | Medium | lead, first migration of BUILD 3, before any staging or real drive |
| `consents_guard`: take `FOR UPDATE` in the `trace_candidate` branch (lock upgrade when the consent mints `session_id`) | Low | lead, same migration |
| `workers/jobs/src/queue/consumer.ts`: log a `reason` for known stage codes (never set `err.code`) | Low | lead, BUILD 3 |
| 24 h give-up of a suspended session with R2 down (W1-19): runbook line and alert on `session.mirror_failed` | Low | lead, BUILD 4, before any real drive |
| `verifyEventLines` for a session upgraded while running (W1-18) | Note | M4 consumer |
| The app must drop a stream's buffer on 409 `stream_closed`, on a suspended session too; heartbeat on stream open; send `n` | Note | C4, BUILD 3 (`m3a-wave2-preflight.md`) |
| The upgrade (W1-13) ran only on the fake KV, not on a real SQLite-backed object | Not checked | BUILD 4 chaos run |
| Two concurrent consents; the gateway statements through postgres.js and Hyperdrive | Not checked | BUILD 4 E2E; F-M3a-4 for staging |

C1 re-review N-1 (an evidence line that throws killed the alarm) was fixed test-first in `4b0ca83`, after the re-review, with the
fix the reviewer had tried; the lead checked it with the full edge suite.
