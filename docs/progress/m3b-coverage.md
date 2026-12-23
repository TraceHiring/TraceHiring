# M3b: what no test runs in the critical modules (M3A-REV-10, gate G12)

**State: interim, 2026-12-23.** The TypeScript part is done. The SQL part (policies, grants, database guards) is **not started**; see "Not measured yet" and "How to go on". Branch `m3b/coverage`, measured at `fd0550fa`. Line numbers are of that commit.

There is no threshold (ADR-043). Coverage shows that code ran, not that a test would notice a mistake: most new tests were therefore also run with their rule undone, and had to fail. Where one did not fail, it was made sharper, or the place is named below as equivalent.

## The command
`pnpm coverage` (all targets, about 5 minutes) or `pnpm coverage <edge|api|jobs|band-engine|item-delivery>`. It prints every uncovered statement and branch by file and writes the merged data to `coverage/<name>/` (ignored by git). It fails when a run fails or when a listed file is missing from the result. `jobs` also runs its database tests and needs `JOBS_TEST_DB_URL`; without it the command stops before it starts, and it never uses the shared local stack. Code: `scripts/coverage.mjs`, tests: `scripts/test/coverage.test.mjs`.

## Numbers
Before: the tests of `6e41ca69`. After: `fd0550fa`, all targets in one run, every test passed.

| Area | Target | Statements before | after | Branches before | after | Tests after |
| --- | --- | --- | --- | --- | --- | --- |
| Session authority | edge | 3001/3115 | 3085/3115 | 2256/2466 | 2364/2466 | 1308 |
| Session authority | api (candidate, candidate-gateway) | 881/942 | 937/942 | 550/615 | 604/615 | 1346 |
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
| `packages/band-engine/src/refusals.test.ts`, `packages/item-delivery/src/prng.test.ts` | Input and rules of another kind; the rejection step of the uniform draw |

Not every new test was mutated: in the edge and api files one rule per behaviour was undone, not every assertion.

## Not run, and why
**A. The type allows it, the code before it excludes it.** Fallbacks (`?? x`) and checks the compiler asks for. Each was read against its callers.

| File | Lines | Why it cannot happen |
| --- | --- | --- |
| `edge/src/lobby-core.ts` | 82 | The route verified the token, so it has three parts |
| | 236, 296 | The pending entry and the record are written and removed together, in one synchronous block |
| | 254 | Whoever carried the request through counted `#latest` on, so this try is no longer the newest and left one line earlier |
| | 262 | `over` was just answered, and a session that is over never runs again |
| `otp-core.ts` | 276, 278 | The issue writes its entry and the challenge in one block |
| `routes-session.ts` | 87, 90, 394 | The object always sends `ackSeq` with these codes; the router matched the parameter |
| `routes-voice.ts` | 21 | The router matched the three parameters |
| `session-chain-do.ts` | 72 | Called only for a batch that stored something (`session-core.ts` 2453 ff.) |
| `session-core-v2.ts` | 126, 331 | The contract wants at least one variant; section timers are all or none |
| | 199 | A stored seed is never empty |
| | 237 | The seed is written with the session; the same check at the first draw is tested (`session-damage.test.ts`) |
| | 263 | The replacement is chosen from the section's own items |
| | 395 | Every caller found the section first |
| `session-core.ts` | 642, 926, 1162, 2516, 2539 | A package v2 session has a clock per section, `finishes` from its start, and a limit in each timed section |
| | 678, 1091, 2437, 2899 | A retired stream always has its times (`#retire`) |
| | 747, 751, 925, 1041, 1318, 2991, 3054, 3214 | Only an ended session gets there, and its end time is written with its state |
| | 905 | The answers are read once for each position; the cache serves repeats |
| | 975, 976, 1352, 1400, 2075 | Only a session on hold has no active stream, and it is answered before |
| | 1011 | An ended session keeps the hash of its last token |
| | 1052, 1180, 1222, 2120, 3216 | The suspension writes the window's end; `#settle` closes a window that is over before the batch is looked at |
| | 1166 | The credit is never less than the outage just measured, which is over two minutes |
| | 1590, 2857, 2878, 3042, 3154 | Nothing deletes a session's meta |
| | 1938, 1991, 2239, 2330, 2358, 2407, 2550 | A served position has a drawn question of this test; a voice question went its own way above |
| | 2419 | An event moves the mark only together with the stamp |
| | 2894 | A recording that was started has its stream |
| | 2949, 3220, 3223 | Read again in the same step; an outbox with something in it has its time |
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
| | 554 | The request was just updated, and no role may delete one |
| `api/.../service.ts` | 534 | `windowOf` has thrown already for a drive row without a window |
| `jobs/src/integrity/handler.ts` | 164 | Both ways to a missing quality card have returned above |
| `jobs/src/mirror/draws.ts` | 106 | `checkMirrorV2` refused a retake without its original first |
| `jobs/src/mirror/handler.ts`, `writes.ts` | 101, 298; 683 | Attempt 1 is the default of the contract; the stored rows were compared with the served ones just before |
| `jobs/src/quality/handler.ts` | 221 | An answer is found only through its stored question |
| `band-engine/src/band.ts` | 208, 209 | `seq` is unique, checked before the sort |

**B. The default of an argument that production always, or never, uses.** `edge/src/lobby-core.ts` 124, `otp-core.ts` 155 (the object passes its own clock and parts); `api/.../steps.ts` 320, 353, 382, 461, 493, 539, 575, 615 (`index.ts` passes `DEFAULT_RUNTIME` each time); `db.ts` 86 (the real id source; the steps run with a counter).

**C. A net under a parser of hostile bytes.** `edge/src/session-voice-duration.ts` 25, 99, 122, 176: the length was checked one step before. 160, 162: only a fragment header that stands last and is cut off; the value used is that of a fragment without one, which is tested. 193: nothing inside is known to throw; property tests with random edits, and every cut, found no case.

**D. Nothing calls it.** `edge/src/session-core.ts` 2524 and 2525 (`has`, `captures` of the navigator), `session-voice-desk.ts` 113 (`delete` of the timed bucket), `api/.../candidate-rpc.ts` 244 (`newId` of the service), `service.ts` 315 (`orgKey` of the first-use key writer, which only its type asks for). Harmless; product code, so left to the lead.

**E. Open.** `edge/src/session-core.ts` 2898: a recording cut off by an outage when no work was counted yet, which needs a first question served by the very request that ended an earlier outage. It falls back to "nothing worked on", which is true then; no test does it. `api/.../candidate-rpc.ts` 235: no unit test sends a drive invitation's code through the wiring of the Worker's own env; the mailer itself is tested in `otp-mail.test.ts`. Whether an E2E covers it was not checked.

## Not measured yet
1. **Policies and grants.** 256 policies on the scratch server. For none was it checked, one by one, that an allowed and a denied case exist.
2. **Guards and definer functions** (sessions, consents, withdrawal, media, extra time, results) with `plpgsql_check` 2.8. It is available in the image and was not installed or run.
3. **pgTAP.** No file of `supabase/tests` and neither count file was changed. The suite was not run for this work.
4. The migration `20261223100000_m3b_lobby_own_maximum.sql` is newer than this branch.

The database tests of the jobs **are** measured (141, in the numbers above).

## How to go on
On any computer with the repo, Node 22, pnpm and Docker. Never use a `supabase_*` container for this. One test process at a time.

1. `git switch m3b/coverage`, `pnpm install --frozen-lockfile`. If `m3b/integration` has moved on, merge it first.
2. The scratch server: `docker ps` must show `m3b_jobs`. On another computer make it once, with the local Supabase stack running (only its empty schemas are copied): `node docs/progress/m3b-wave0-drafts/scratch.mjs base jobs 54401`.
3. `node docs/progress/m3b-wave0-drafts/scratch.mjs reset jobs`; it must end with "migrations applied".
4. Check the state: `JOBS_TEST_DB_URL="postgresql://postgres:scratch@127.0.0.1:54401/work" pnpm coverage`. Compare with the table above. New code gets a test or a line here.
5. **Policies.** List them: `echo "select schemaname, tablename, policyname, cmd, roles, qual, with_check from pg_policies order by 1,2,3" | node docs/progress/m3b-wave0-drafts/scratch.mjs psql jobs`. Then for one policy after the other, by a small script outside the repo: note its expression; widen `using` to `true`, run the pgTAP files that name the table (`scratch.mjs test jobs <file> ...`), a denied case must fail; put it back; the same for `with check`; then narrow it to `false`, and an allowed case must fail. A change that no file notices is a missing case. For a grant: revoke it, and an allowed case must fail. `reset jobs` at the end.
6. **Functions.** In the scratch database only: `create extension plpgsql_check`. The profiler keeps its data in the session unless it is preloaded, so each pgTAP file runs in one session with `load 'plpgsql_check'; set plpgsql_check.profiler = on;` before its `begin`, and its coverage functions are read after the file's `rollback`. Check the function names in the extension's own documentation; this has not been tried yet. Add the results of all files, then list what no file runs. Never enable the extension in a migration or a test file. `reset jobs` afterwards.
7. New pgTAP cases go into the file of their table, or a new `supabase/tests/rls_m3b_*.test.sql`; raise its `plan` and `supabase/tests/rls-min-count` by the number of new assertions. The lead runs `pnpm test:rls` on the real stack.
8. Add the entries here in the same way: a test by name, or a reason that was checked. Then change "interim" at the top.
