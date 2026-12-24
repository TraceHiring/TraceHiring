# M3b: what no test runs in the critical modules (M3A-REV-10, gate G12)

**State: 2026-12-24, complete.** `edge` and `api` were measured on the merged code (`m3b/integration` at `f4182342`, with the cases of this branch), and the line numbers of A to D are of that code; `jobs`, `band-engine` and `item-delivery` were measured at `fd0550fa`, and their code has not changed since. The database part is done: policies, guards and functions, triggers, grants. What is not measured stands at the end.

There is no threshold (ADR-043). Coverage shows that code ran, not that a test would notice a mistake: most new tests were therefore also run with their rule undone, and had to fail. Where one did not fail, it was made sharper, or the place is named below as equivalent.

## The command
`pnpm coverage` (all targets, about 5 minutes) or `pnpm coverage <edge|api|jobs|band-engine|item-delivery>`. It prints every uncovered statement and branch by file and writes the merged data to `coverage/<name>/` (ignored by git). It fails when a run fails or when a listed file is missing from the result. `jobs` also runs its database tests and needs `JOBS_TEST_DB_URL`; without it the command stops before it starts, and it never uses the shared local stack. Code: `scripts/coverage.mjs`, tests: `scripts/test/coverage.test.mjs`.

## Numbers
Before: the tests of `6e41ca69`. After: `edge` and `api` on the merged code, the other three at `fd0550fa`; every test passed. Every line that no test runs in `edge` and `api` was compared with the lists below: one was new, and has a test now.

| Area | Target | Statements before | after | Branches before | after | Tests after |
| --- | --- | --- | --- | --- | --- | --- |
| Session authority | edge | 3001/3115 | 3101/3131 | 2256/2466 | 2389/2490 | 1332 |
| Session authority | api (candidate, candidate-gateway) | 881/942 | 943/947 | 550/615 | 606/617 | 1348 |
| Scoring | jobs (quality, integrity, mirror; with database tests) | 1307/1375 | 1370/1375 | 853/929 | 923/929 | 1305 + 141 |
| Scoring | band-engine | 328/333 | 332/333 | 258/267 | 262/267 | 176 |
| Scoring | item-delivery | 150/150 | 150/150 | 78/79 | 79/79 | 55 |

Not in the targets on purpose: `packages/band-engine/src/oracle` (the older engine the property tests compare with; no product code imports it), and files of types only (`src/index.ts`, `src/types.ts` of the band engine, `modules/candidate/env.ts`).

## Tests added
| File | What nothing ran before |
| --- | --- |
| `workers/edge/src/session-refusals.test.ts` | Every session method with a token of another organisation, an unknown one, or without a session; the limits of items, media, withdraw, submit and carried batches; a start with other ids or a package of another shape; an internal fault that must not look like a bad request |
| `session-delivery.test.ts` | A last delivery attempt that ends after the 24 hours; a message built during a delivery; a missing stored message; a replay that no longer fits; an outage after the last section |
| `session-voice-leftovers.test.ts` | Lost parts, overlapping alarms, a withdrawal during an upload or on a session on hold, a start in the last moment |
| `session-voice-duration-forms.test.ts` | The other container forms; files cut off at every byte |
| `session-start-faults.test.ts` | R2 away at each step of a start; a grant for somebody else; refusals the routes pass on; a body longer than its header says |
| `session-damage.test.ts` | A stored test that lost a part; edges of answers, coverage, reminders and time limits; keys and signatures that only look right |
| `session-do.wiring.real.test.ts` | The methods of both real objects, and each missing binding |
| `lobby-withdraw-overlap.test.ts`, `otp-record.test.ts` | Two tries of one withdrawal; no photo slot with the camera off; a login stored before logins had a purpose |
| `services/api/src/modules/candidate/service-guards.test.ts` | No session token without consent, session id and verified code; lost races; missing window, recipient or key |
| `candidate/store-rows.test.ts` | Every row the store reads, to its value; guard refusals against failures |
| `candidate/entrypoint.test.ts` | Each RPC method by its name; keys, outbox and key service from the env |
| `candidate/api-db-wire.test.ts`, `candidate-gateway/db-wire.test.ts` | postgres.js itself against a small wire double (`pg-backend.test-helpers.ts`): role first, values beside the statement, rollback, savepoint, row count |
| `candidate-gateway/steps-faults.test.ts` | Refused writes, a missing notice text, a consent that is not there, the status of a test that was handed in |
| `workers/jobs/src/{quality,integrity,mirror}/refusals.test.ts` | Every constant code that ends a stage; nothing is stored then |
| `edge/src/session-voice.test.ts`, `candidate/entrypoint.test.ts` (two cases and one) | The two places that part E named: a recording cut off by an outage when no work was ever counted; a drive invitation's code through the Worker's own env. And a carried manifest of a recording that never began |
| `packages/band-engine/src/refusals.test.ts`, `packages/item-delivery/src/prng.test.ts` | Input and rules of another kind; the rejection step of the uniform draw |

Not every new test was mutated: in the edge and api files one rule per behaviour was undone, not every assertion.

## Not run, and why
**A. The type allows it, the code before it excludes it.** Fallbacks (`?? x`) and checks the compiler asks for. Each was read against its callers.

| File | Lines | Why it cannot happen |
| --- | --- | --- |
| `edge/src/lobby-core.ts` | 82 | The route verified the token, so it has three parts |
| | 247, 307 | The pending entry and the record are written and removed together, in one synchronous block |
| | 265 | Whoever carried the request through counted `#latest` on, so this try is no longer the newest and left one line earlier |
| | 273 | `over` was just answered, and a session that is over never runs again |
| `otp-core.ts` | 276, 278 | The issue writes its entry and the challenge in one block |
| `routes-session.ts` | 87, 90, 394 | The object always sends `ackSeq` with these codes; the router matched the parameter |
| `routes-voice.ts` | 21 | The router matched the three parameters |
| `session-chain-do.ts` | 72 | Called only for a batch that stored something (`session-core.ts` 2469 ff.) |
| `session-core-v2.ts` | 126, 331 | The contract wants at least one variant; section timers are all or none |
| | 199 | A stored seed is never empty |
| | 237 | The seed is written with the session; the same check at the first draw is tested (`session-damage.test.ts`) |
| | 263 | The replacement is chosen from the section's own items |
| | 395 | Every caller found the section first |
| `session-core.ts` | 652, 936, 1172, 2532, 2555 | A package v2 session has a clock per section, `finishes` from its start, and a limit in each timed section |
| | 688, 1101, 2453, 2920 | A retired stream always has its times (`#retire`) |
| | 757, 761, 935, 1051, 1328, 3012, 3075, 3235 | Only an ended session gets there, and its end time is written with its state |
| | 915 | The answers are read once for each position; the cache serves repeats |
| | 985, 986, 1362, 1410, 2085 | Only a session on hold has no active stream, and it is answered before |
| | 1021 | An ended session keeps the hash of its last token |
| | 1062, 1190, 1232, 2130, 3237 | The suspension writes the window's end; `#settle` closes a window that is over before the batch is looked at |
| | 1176 | The credit is never less than the outage just measured, which is over two minutes |
| | 1600, 2878, 2899, 3063, 3175 | Nothing deletes a session's meta |
| | 1948, 2001, 2249, 2344, 2374, 2423, 2566 | A served position has a drawn question of this test; a voice question went its own way above |
| | 2435 | An event moves the mark only together with the stamp |
| | 2915 | A recording that was started has its stream |
| | 2970, 3241, 3244 | Read again in the same step; an outbox with something in it has its time |
| `session-evidence.ts` | 231 | The loop goes over the map's own keys |
| `session-extras.ts` | 18 | The key is present only with a value |
| `session-last-message.ts` | 61, 185, 200, 202, 231 | Written at the end of the session, before the message is built |
| `session-notes.ts` | 118 | The contract allows numbers 1 to 3 only |
| `session-voice-desk.ts` | 142, 435, 461 | Attempts are never deleted, and the first one creates the voice entry |
| | 255, 256, 278, 291, 292 | The two lists of a draw have one length; the contract gives a voice question its two times |
| | 453 | Only a recording with its manifest is whole |
| `session-voice-store.ts` | 40, 67 | Only a started recording is put together, and a whole one has its manifest |
| `session-voice.ts` | 120, 148, 201, 246, 293, 425 | The same: started, with its type, inside a window that has an end |
| | 402 | One body per piece at a time (`hold`), and a stored piece is answered before |
| `api/.../steps.ts` | 284 | The column is `not null` |
| | 563 | The request was just updated, and no role may delete one |
| `api/.../service.ts` | 536 | `windowOf` has thrown already for a drive row without a window |
| `jobs/src/integrity/handler.ts` | 164 | Both ways to a missing quality card have returned above |
| `jobs/src/mirror/draws.ts` | 106 | `checkMirrorV2` refused a retake without its original first |
| `jobs/src/mirror/handler.ts`, `writes.ts` | 101, 298; 683 | Attempt 1 is the default of the contract; the stored rows were compared with the served ones just before |
| `jobs/src/quality/handler.ts` | 221 | An answer is found only through its stored question |
| `band-engine/src/band.ts` | 208, 209 | `seq` is unique, checked before the sort |

**B. The default of an argument that production always, or never, uses.** `edge/src/lobby-core.ts` 126, `otp-core.ts` 155 (the object passes its own clock and parts); `api/.../steps.ts` 320, 353, 382, 461, 502, 548, 584, 624 (`index.ts` passes `DEFAULT_RUNTIME` each time); `db.ts` 86 (the real id source; the steps run with a counter).

**C. A net under a parser of hostile bytes.** `edge/src/session-voice-duration.ts` 25, 99, 122, 176: the length was checked one step before. 160, 162: only a fragment header that stands last and is cut off; the value used is that of a fragment without one, which is tested. 193: nothing inside is known to throw; property tests with random edits, and every cut, found no case.

**D. Nothing calls it.** `edge/src/session-core.ts` 2540 and 2541 (`has`, `captures` of the navigator), `session-voice-desk.ts` 113 (`delete` of the timed bucket), `api/.../candidate-rpc.ts` 244 (`newId` of the service), `service.ts` 317 (`orgKey` of the first-use key writer, which only its type asks for). Harmless; product code, so left to the lead.

E, the two open places of the first version, is closed; see the tests above.

## Database
Measured on the scratch server `m3b_jobs` alone. The policies were changed one by one on the 49 migrations up to `20261223110000`; `20261223120000` changes no policy. All 85 `rls_*` files then ran once on all 50 migrations: 6,468 assertions, none failed. The two catalog files (`catalog_meta`, `catalog_probe`) were not run. The numbers of the real stack are the lead's run.

### Policies: 256, each changed in 2 or 4 ways
A `using` or `with check` was opened to `true` (a denied case must fail) and closed to `false` (an allowed case must fail); an UPDATE policy has both, so four changes. The change was made inside the test file's own transaction, right after its `begin`, so its rollback took it back. Only the files that name the table ran, until one noticed. An assertion that only compares the text of a policy does not count.

| 590 changes | |
| --- | --- |
| An assertion of the files that were there noticed | 504 |
| Only the new `rls_m3b_policy_alone.test.sql` notices | 46 |
| A file stops with the policy's own refusal, in its fixtures (`reports_insert_worker`, `quality_cards_insert_quality_worker`, closed) | 2 |
| Cannot matter, with the reason below | 38 |

**Why 46 were open.** The tables are guarded twice. A trigger refuses a foreign row before the policy is asked, often in the same words, and an UPDATE with a WHERE is filtered by the SELECT policy too. The new file takes the triggers, constraints and unique indexes of one table away, for its own transaction, and asks the policy alone, with an UPDATE that names no row and reads no column. This was a missing proof, not an open door: no policy was found wrong.

**What cannot matter.**
- 35 times the `with check` of an UPDATE policy, opened: it reads only columns that its role may not write (`org_id`, `workspace_id`, `user_id` ...), so a row cannot be moved out of what `using` allows. The first case of the new file pins this for every UPDATE policy; it fails when one such column is granted. The two states that are writable (`member_invites`, `memberships`) have cases of their own.
- `item_versions_update_staff`, `with check` closed: `item_versions_update_approver` allows the same rows to the same roles and more.
- `consents_insert_api`, both ways: a **leftover**. `trace_api` lost its INSERT on `consents` with B-30, so nobody reaches this policy. It is the only one of its kind. For the lead: drop it in a clean-up migration.

Also read from the catalog: no table of the four schemas is without RLS, and no role holds a table right for which it has no policy.

What this does not show: that each single condition inside a policy is needed. A policy was opened or closed as a whole; condition by condition only the INSERT policies of `accommodations`, `extra_time_requests` and `withdrawal_requests` were tried (org, invitation, candidate, purpose of the token): each of the 12 was taken out once and a case failed.

### Guards and functions
`plpgsql_check` 2.8 over all 85 files, in a second database of the scratch server: 186 functions in PL/pgSQL, 2,783 statements. Before: 2,574 run. Now: 2,770. The 50 functions in plain SQL have no statements to count; each was called at least once.

Nearly all of the missing ones were refusals that a grant, a policy or a check before them gives first. `rls_m3b_guards_alone.test.sql` (204 cases) asks the guard alone: as the owner of the table, with the role setting of the caller, as a DEFINER function with a mistake would. Among them: no start without the 18+ answer or a consent, no clear band below the coverage floor, a band that never changes, and the append-only tables against their own owner.

These were 204 places. Two are an `if` whose inner statement is on the list too; the other 202 were taken out of their function, one at a time, and the new file ran: it failed 184 times, 177 times with a failed assertion and 7 times because the file stopped with an error (`import_item_batch` 5, `drives_audit` and `member_invites_audit`). The others:

| Function | Why no case can notice |
| --- | --- |
| `mirror_session` (9 places) | A **leftover** of D1: only its owner may execute it, and the mirror job writes the rows itself. For the lead, as above |
| `media_link_grant`, `media_view_grant`: photo not found | `media_viewer_check` looked for the same row, with the same kind, one statement before |
| `media_view_grant`: no link id | Without this line the missing audit row of the link refuses it, in the same words |
| `memberships_isolation_guard` | pgTAP runs in one READ COMMITTED transaction; `scripts/test-concurrency-local.mjs` has the REPEATABLE READ case. Not run here |
| `item_versions_guard`, two row locks | They matter only between two sessions at once. The cases run them and cannot see the lock |
| `library_copy`: not an INSERT | Its trigger fires on INSERT only; `library_copy_requests_frozen` refuses the rest, and is tested |
| `test_versions_guard`: no such test | The guard of the ruleset it seeds refuses in the same words |
| `import_jobs_audit`: nothing changed | The rest of the function does nothing for an open job, and a finished one is frozen before |

What this does not show: a statement that runs is not a rule that is checked. Only these 202 places were taken out, not the other 2,574 statements; and for an `if` without `else` it was not counted whether it was ever false.

### Triggers: 181, each dropped once
179 on the tables of the four schemas (each month of the audit log has a truncate trigger of its own) and 2 on `auth.sessions`. The trigger was dropped inside the transaction of each file that names its table. An assertion of the files that were there failed for 155 of them. For 24 the case came with this measurement, and fails without the trigger: 20 against a truncate, and 4 others:

| Trigger | What was missing |
| --- | --- |
| 20 `*_no_truncate`, 15 of them on the audit log's partitions | One case empties each of the 44 tables with such a trigger, by its owner, with the right to do it |
| `invite_upload_errors_frozen`, `nudges_append_only` | An error of an upload is never changed, a nudge never deleted |
| `slots_follow_end_update` | A slot that is moved past the end of its drive keeps the invitation links alive |
| `message_events_label` | An event takes the workspace of its message; before, a file only stopped |

Two are not noticed: `audit_log_no_truncate` on the parent table (a truncate of it also fires the triggers of its months, which refuse in the same words), and `memberships_isolation_guard` (as above).

**Events and conditions: 189 changes.** A trigger with several events lost one of them, or its WHEN. The files that were there noticed 169, the new cases 15: that seven more tables keep their rows, that an org starts with an owner and with policy version 1, that a rubric names its author, that a draft has no digest, that teams and workspaces are added by the right role, and that a ruleset without settings changes no section. 5 cannot matter: the function returns the row as it is (`integrity_cards_fill` on UPDATE and DELETE, `org_integrity_locks_guard` and `pool_items_guard` on DELETE), and without its WHEN `memberships_isolation_guard` only asks more often.

### Grants: 942 rights, each revoked once
A table right, one column of a column right, or EXECUTE of one function, each for one role, was revoked inside the transaction of the files that name the table or the function; an allowed case must then fail.

| 942 rights | |
| --- | --- |
| An assertion that uses the right fails | 735 |
| A file stops with "permission denied" where it uses the right | 124 |
| Only an assertion that asks the server for the list of rights fails (`has_column_privilege` and the like) | 67 |
| Nothing failed | 16 |

A right too many shows in those lists only for the tables that have one; whether each table has one was not counted.

Four rights that the product uses had no case that uses them, and have one now, which fails without the right: `drives.self_reschedule_allowed` and `drives.lab_mode` on INSERT, `pools.skill_key` on UPDATE, and `message_template` for the messaging worker (the last was in a list).

**14 rights that no case uses and that I found no use for in `services/api`, `workers` or the apps.** For the lead: revoke them, or keep them for a later milestone. None opens another org's rows, because the policies and guards hold for them too.
- `authenticated`, INSERT: `drives.bandwidth_budget_kbps`, `slots.status`, `item_variants.id`.
- `authenticated`, UPDATE: `drives.bandwidth_budget_kbps`, `drives.expected_candidates`, `drives.lab_mode`, `drives.opens_at`, `slots.starts_at`, `slots.start_window_minutes`, `slots.lobby_opens_minutes`, `items.skill_key`, `role_templates.preset_key`.
- `trace_api`, SELECT: `test_versions.package_version`. `trace_worker`, INSERT: `consents.id`.

## Not measured yet
1. **CHECKs, foreign keys and unique indexes.** None was dropped to see whether a case fails.
2. **Single conditions inside a policy**, but for the three tables above; and single conditions inside a guard.
3. **The real stack, for the last 20 assertions.** The lead's `pnpm verify` of `ce0d24ee` was green with 6,448; the cases since then ran on the scratch server only. `scripts/test-concurrency-local.mjs` was not run for this work.

## How to repeat
On any computer with the repo, Node 22, pnpm and Docker. Never use a `supabase_*` container for this. One test process at a time.

1. TypeScript: `pnpm coverage` as above, with `JOBS_TEST_DB_URL="postgresql://postgres:scratch@127.0.0.1:54401/work"` for the jobs.
2. The scratch server: `docker start m3b_jobs`; on another computer `node docs/progress/m3b-wave0-drafts/scratch.mjs base jobs 54401`, with the local Supabase stack running (only its empty schemas are copied). Then `scratch.mjs reset jobs`.
3. Policies and grants: put `alter policy ...` or `revoke ...` right after the file's `begin;` and run it with `psql`. The rollback restores it, also after a crash. Do not count assertions that read `pg_policies` or `has_*_privilege`.
4. Functions: a second database, `create extension plpgsql_check` as `supabase_admin`, `alter database ... set plpgsql_check.profiler = on`. The image preloads the extension, so the counts of all sessions add up; read them with `plpgsql_profiler_function_statements_tb`. Never enable it in a migration or a test file.
5. A new table needs its row in both `*_alone` files, and `supabase/tests/rls-min-count` the number of new assertions.
