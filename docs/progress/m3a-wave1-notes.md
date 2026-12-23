# M3a Wave 1: notes from Wave 0 (2026-12-11)
Input for the Wave 1 pre-flight and the writer briefs. The spec (§1.8 first) wins over this file.

## C1 (edge, SessionDO)
- Emit **no progress mirror before C3 lands**: today's consumer has `on conflict do nothing` (`workers/jobs/src/mirror/writes.ts:40`), so a progress row would make the final mirror a no-op; the Wave 0 progress stage always rejects (retry, then DLQ). Deploy C1 and C3 together.
- Remove the Wave 0 line that answers 400 to a batch with `origin` (`routes-session.ts`) only when origin carry works.
- Whole-second credit (§1.8). Test the DO's arithmetic against the database cap: three outages of 600.4 s must still mirror.
- Build `events.ndjson` with `evidenceLineOf` and leaves with `eventLeaf` from `packages/shared/src/session-chain.ts`. A refused signal or heartbeat is acknowledged and counted, **never stored** (`eventLeaf` throws on it).
- A transition's `data` names must be in the literal allow-list of `session-chain.ts`; add names there first.
- Thinned heartbeats must not consume a `gseq` (a chain batch needs one leaf per gseq).
- `n` (the nonce wire key) is not redacted by the shared logger: add an exact-key rule before storing it (AT-M3a-28).
- An empty `RELOGIN_AMNESTY_UNTIL` means off.
- Remove the Wave 0 casts `unlessSuspended` / `NotYetSuspended` and the attach casts.
- Synchronous SHA-256 costs about 2 to 3.5 ms per typical batch, 31 ms for the largest (DC-M3a-4).

## C2 (api, candidate gateway)
- The gateway may import only its own files, `candidate/{token,encoding,errors}`, shared, workers-http and db-types; one login per file; constant SQL from the frozen `SQL` of `./sql.js`; `unsafe` only in `db.ts`; no lint-disable comments.
- The consent replay needs `on conflict do nothing`; the database refuses an expired invitation with the same message as one outside the claims.

## C3 (jobs)
- Replace `PROGRESS_NOT_IMPLEMENTED` (`mirror/pipeline.ts`) with the real stage; add the A-24 delay to every `retry()` in `consumer.ts` (today none).
- `db_unavailable`: no stable error code. New connection during a cut: `Error "Network connection lost."`; closed port: `"proxy request failed, cannot connect to the specified address"`; live connection cut: `db_connect_refused`. Classify only errors of the connection or transaction itself, never a stage's own.
- Quality and integrity handlers must accept only `submitted` / `auto_submitted` (today they refuse only `in_progress`: `quality/handler.ts:160`, `integrity/handler.ts:94`).
- `session_disconnects.seq` = index in `authority.outages` + 1; `workspace_id`, `test_id`, `label` are not supplied.

## C4 (candidate app)
- Today's hand-written guards (`apps/candidate/src/api.ts`) reject a suspended view as a failed response, and `App.tsx` then clears the stored session token: handle `suspended` before that.

## BUILD 4 (chaos)
- The specs are `e2e/tests/m3a-chaos-{network,postgres}.spec.ts`; each needs a passed test or the job fails. They read `E2E_PG_FAULT_URL` (POST `/fail`, `/pass`, GET `/state`) and run only with `E2E_M3A_CHAOS=1`.
- The runner proves that a cut happened, not how long it lasted: the Postgres spec must assert 30 minutes.

## Low findings left open
- The rule 9 block (`blocked_age`) writes no audit row of its own (DB-S-10).

## From the confirming re-reviews
- **C3, must do:** `insertSession` (`workers/jobs/src/mirror/writes.ts:35-40, 76-78`) is `on conflict do nothing`. Once a progress mirror has stored an `in_progress` row, the final mirror leaves it so, and the invitation update then raises 42501 (it needs a submitted session). It fails closed, but every such session would be stuck: the final needs an update path, as in `private.mirror_session`.
- **C2:** `rows[i]` and any other computed name fails lint in gateway files; read the one row with a literal index.
- **Staging (F-M3a-4), unverified:** the TEMP revoke only warns if the migrating role does not own the hosted database (MT-16 `temp_privilege` would report it), and Supabase's CLI login role may be a member of `postgres`, which MT-16 `candidate_set_role` would report.
