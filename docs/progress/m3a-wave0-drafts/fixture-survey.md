# M3a Wave 0: fixture survey (DB-16) and the pgTAP assertions that change, at `861bbf4` (2026-12-11)

Read-only, by reading and not by running. Bare names are `supabase/tests/<name>.test.sql`.

## A. Deadline cap (DB-16)
Every fixture version has `total_time_seconds = 1800`, so the cap is start + 3,600 s. **No positive fixture is over it;
48 sit exactly on it, so the guard refuses only `>`.** At the cap: `rls_d1_{age,consents,invitations,media,media_view,
responses,sessions}` (10:00 → 11:00), `rls_d1_reports:62`, `rls_m2_invitations:623-627`. Over: only the negative case
`rls_d1_sessions:548`. Everything else is 30-31 min, under the cap. Production sends start + total.

No fixture breaks on state, `mirror_seq`, role or delete. No test pins an auto-named CHECK (`rls_d1_invariants:329` pins
`CHECK (adult_confirmed_at_start)`; keep it). No reader uses a whole sessions row. The new column grants must still cover:
`results_page` W2:134 (org_id, id, submitted_at, invitation_id); api `reports/results.ts:129,246,322` (id, test_id,
invitation_id, submitted_at), `report-meta.ts:41`; jobs `integrity/store.ts:17` (id, ruleset_version_id, state),
`quality/store.ts:13`, `mirror/writes.ts:43`; and every column an RLS policy reads.

**Ordering trap:** `rls_d1_sessions:472-479` expect `^23514` from CHECKs. A BEFORE INSERT guard that raises 42501 first
would flip them, so leave those cases to the CHECKs.

## B. Assertions that change (the complete named list; nothing else may change)
| Place | Change |
| --- | --- |
| `rls_roles:149` | 0 → 2 (candidate column grants on invitations, consents) |
| `rls_roles:166` | `trace_worker`'s table list gains `session_disconnects` |
| `rls_roles:198` | EXECUTE list gains `trace_candidate.cand_{candidate_id,invitation_id,lobby,org_id,typ}`; keep `trace_worker.mirror_session` |
| `rls_d1_candidate_denied:111, 113, 114, 168` | column privileges; the five `cand_*`; `{private:USAGE}`; five `cand_*` + `sweep_pending` |
| `rls_d1_candidate_denied:148` | `^42501 permission denied` → `^42501 TRACE_GUARD` |
| `rls_d1_candidate_denied:150` | `… schema private` → `… function resolve_invitation_by_hash` |
| `rls_d1_candidate_denied:110, 167` | unchanged (ruling L7: column-level SELECT on consents) |
| `rls_d1_consents:326`, `:488` | permission denied → `^42501 TRACE_GUARD`; permission denied → `^OK 0` |
| `rls_d1_sessions:548` | still refused; its label becomes false, so relabel it |
| `rls_d1_invariants:23, 236, 248` | + `candidate_gateway_login` (trace_candidate_gateway), `api_link_login` (trace_api) |
| `MT-11.sql:160` and its copy `catalog_probe:349-1333` (list :509) | + four `cand_*`, byte-identical |
| `scripts/test/staging-catalog-checks.test.mjs:78, 98, 216, ~222, 239, 384` | 19 → 20, + MT-16 (owner w0-db) |
| `packages/db-types/src/index.test.ts:~47-104` | + `session_disconnects` (owner: lead) |
| wiring tests | 7 → 9 logins (owner w0-wiring) |

Must stay green unchanged: `rls_d1_sweep:236` and `rls_d1_invariants:181` (no `quality.`/`integrity.` text in the sweep
body, comments included), `rls_m2_messages:692, 760`, `rls_m2_fix_lifecycle:776, 846, 852`, `rls_m2_fix_send:589, 648,
665`, `rls_roles:139-148, 161-163, 174, 199`.

## Lead rulings
- **L6** The sessions guard accepts an INSERT in `suspended_awaiting_reschedule` (with `suspended_at` set), as well as
  `in_progress` and the final states: a suspend message, or the sweep's replay of `suspend.json`, can be the first to
  reach Postgres. §3.7's insert covers every progress kind; §4.3's shorter list is read with it.
- **L7** "`trace_candidate` SELECT on `consents` (all columns)" is a column-level grant naming every current column, so a
  later column is not exposed by default.

## Notes for Wave 1
- `mirror/writes.ts:40` is `on conflict do nothing`: once progress rows exist, the final mirror would leave the row
  `in_progress` and still write its idempotency key until C3 changes it. C1 must not emit progress before C3 lands.
- `quality/handler.ts:160` and `integrity/handler.ts:94` refuse only `in_progress` today (C3).
- `invitations_reschedule_event` treats only `trace_api` as a candidate (fine while the candidate UPDATE grant is
  `adult_self_declared` only).
- `api-sql-drift.test.mjs` binds the api's statement snapshot to `rls_m2_api_statements` both ways (C2).
