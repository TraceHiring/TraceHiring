# M3a BUILD 1 (Wave 0) pre-flight, read-only, on `trace/m2/integration` @ a1b960f (2026-12-05)

## 1. Summary
- 86 items surveyed: **PRESENT 8 · PARTIAL 20 · MISSING 49 · CONFLICT 9**. The three areas break down as DB 6/15/11/4, contracts 2/2/14/5 and wiring 0/3/24/0.
- Spot-checks confirmed the claims below. They also corrected two anchors: `KID_RE` is at `scripts/check-deploy-vars.mjs:65`, not ~:95, and `sweep_pending` starts at `20261014151833_d1_results.sql:1092`.
- **Risk 1, the DB-16 cap is tight.** 46 D1 fixture deadlines sit exactly on the cap: 10:00→11:00 is 3600 s, which equals 1800 s + 1800 s of credit. So the guard has to use `<=`, read the pinned version's `total_time_seconds`, and `conn_policy('conn-v1')` must return 1800.
- **Risk 2, §12's "nothing else changes" is false.** `rls_d1_consents.test.sql:326,:488` and `rls_d1_candidate_denied.test.sql:167-168` also flip. Separately, MT-16's "no proconfig" rule would fail MT-7's required `search_path=""`.
- **Risk 3, silent loss and a staging abort.**
  - `workers/jobs/src/queue/consumer.ts:152-156` acks and drops any body that does not parse, so progress messages would be lost.
  - `scripts/ops/staging-worker-secrets.mjs:373,378` raises TR001 every time once two logins map to `trace_api`.
- **Risk 4, `pnpm verify` cannot stay green in Wave 0.** The strict contract changes (`n`, `nonce`, `ackStreamId`, `connectivity`) break fixtures owned by C1, C4 and E2E. This needs a ruling before contracts land.

## 2. Ordered Wave 0 checklist (tests first)
### 0a: survey, migrations, pgTAP, catalog, floors
1. **Branch setup (§13.1).** Cut `m3a/integration` from `trace/m2/integration` a1b960f, then merge `m3a/spec`. The F-M3a rows are not on the branch yet: `docs/progress/FOUNDER-QUEUE.md` has no F-M3a row.
2. **Fixture survey record (DB-16, §13.2).** Record this survey in `docs/progress/m3a-wave0-drafts/`, which does not exist yet.
   - D1 deadlines at the cap: `rls_d1_sessions` (27 + the helper at :136), `media` 5, `media_view` 5, `age` 3, `responses` 3, `consents` 2, `invitations` 1. All use `total_time_seconds` 1800 (`rls_d1_sessions.test.sql:95-101`).
   - The only over-cap row is the negative case `rls_d1_sessions.test.sql:548`.
   - jobs db-test deadlines are `started + 1800 s` (`workers/jobs/db-test/fixtures.ts:266`), inside the cap.
3. **pgTAP generator (§12).** Create `docs/progress/m3a-wave0-drafts/pgtap/{gen.mjs,preamble.sql,run.mjs}` by copying `docs/progress/m2-wave0-drafts/pgtap/*`.
4. **Red new tests (§12, `.claude/allow-red`).** Write `supabase/tests/rls_m3a_{sessions,disconnects,items_nonce,gateway,candidate_denied,sweep}.test.sql`. None exists today; the `rls_` prefix counts toward the floor (`scripts/test-rls.mjs:139`).
   - `rls_m3a_sessions` must include at-cap and over-cap cases.
   - `rls_m3a_gateway` must exercise the real `trace_candidate` path. The `trace_api` fixtures cannot catch a failure of the guard arm at `m2_drives.sql:914-915`.
5. **Existing assertions that change (true list, see §3 C2).**
   - `rls_roles.test.sql:149`, and `:198` (add the five `cand_*` entries for `trace_candidate`; keep `trace_worker.mirror_session`).
   - `rls_d1_candidate_denied.test.sql:111,113,114,148,150,167-168`, plus `:110` if consents SELECT is granted table-wide.
   - `rls_d1_consents.test.sql:326,488`.
   - The `rls_d1_sessions` CHECK cases.
   - The `rls_d1_invariants` login lists (cosmetic).
   - Keep each file's `plan(N)` in sync. `:199` needs no edit: it counts by `proname`.
6. **Catalog checks red (§4.4).**
   - New `supabase/catalog-checks/MT-16.sql` plus its `manifest.json` entry and `mt_16_*` fixtures. Today the manifest has MT-1..15 only.
   - In `MT-11.sql:160`, add `cand_org_id`, `cand_invitation_id`, `cand_candidate_id`, `cand_typ` to the allow-list, with fixtures.
7. **Migration M3a-a (§4.1-4.3).** Timestamp after `20261027070000_m2_wave2_reads.sql`; `scripts/check-migrations.mjs:21` already accepts `m3a`.
   - **`sessions` columns:** add the new columns with defaults (table at `d1_invites_sessions.sql:132-168`).
   - **CHECKs:** assert `pg_get_constraintdef`, then drop and replace the state/kind CHECKs (:141, :164-167). Keep `server_deadline_at > started_at` and `submitted_at >= started_at`.
   - **Unique key:** add `unique (org_id, id, workspace_id)`. Today only :155-157 exist.
   - **Column grants:** revoke the table-wide SELECT (:1015) from `authenticated` and `trace_integrity_worker`, and re-grant column lists without the five counters. Extend `trace_worker`'s INSERT/UPDATE lists (:1020-1023), including UPDATE `server_deadline_at`.
   - **`session_disconnects`:** new table, append-only with ENABLE ALWAYS. Separate `trace_worker` SELECT and INSERT policies on `job_org_id()` (DB2-4).
   - **`session_items.nonce_sha256`:** add the column, plus a second INSERT grant like `m1_tests.sql:1545`.
   - **`private.conn_policy`:** IMMUTABLE, `'conn-v1'`→(1800, 3), any other id raises 42501. Revoke from public, anon, authenticated and service_role (DB2-5).
   - **`private.sessions_guard`:** `create or replace` from `d1_invites_sessions.sql:558-620`. Use an inclusive cap and keep the 42501 `TRACE_GUARD` text, which `rls_d1_sessions.test.sql:547-548` needs.
   - **`private.sweep_pending(p_limit int)`:** re-derive (`d1_results.sql:1092-1135`). Change the 30 min at :1108-1112 to creditMax + 60 s + 15 min, and the state filters at :1115-1122 to `submitted`/`auto_submitted`. Add the partial index. Keep `rls_d1_sweep.test.sql:230-237,289` green.
   - **`private.mirror_session`:** leave unchanged (§1.7 DB2-1 overrides §1.6 DB-5).
8. **Migration M3a-b (§4.3-4.4).**
   - **`private.audit`:** drop the 10-argument version (`m0b_tenancy.sql:330-376`) and create one with `p_candidate_id` as the last parameter, then revoke. `audit_log.candidate_id` already exists (:173).
   - **`cand_*` readers:** four INVOKER readers plus `cand_lobby` (DEFINER, must not reach quality or integrity, MT-5c).
   - **`consent_grant_exp`:** a DEFINER function with an explicit org. Do not call `invitation_window` (`m2_wave2_reads.sql:51` filters on `api_org_id()`). Its result must be `<= now()+16200 s` (`m2_drives.sql:911`).
   - **`invitations_guard`:** re-derive from `m2_drives.sql:855-1083`. Add `trace_candidate` arms (a) and (b), which are column-bounded per DB2-3. Relax the check at :914-915 only for the formula value with `old.session_id is null`. Leave the `trace_api` arm byte-identical.
   - **`consents_guard`:** add a `trace_candidate` branch (`d1_invites_sessions.sql:478-531`) with own-invitation and `typ` checks before the replay no-op at :501, `FOR NO KEY UPDATE`, and an audit row as `candidate`.
   - **`consent_mints_session`:** AFTER INSERT, gated on `role = 'trace_candidate'` (A-18).
   - **`trace_candidate` grants:** USAGE on `private`, its EXECUTE set, and column grants on `invitations` and `consents`. Decide table-level or column-level SELECT on `consents` up front. Add per-operation policies.
   - **`outbound_messages_audit`:** change `m2_messaging.sql:192` (see §3 C3).
9. **Generated files.** Regenerate `supabase/tests/catalog_meta.test.sql` (`scripts/gen-catalog-tests.mjs`) and `packages/db-types/src/database.ts`.
10. **Floors.** Raise `supabase/tests/rls-min-count` (now **4517**) and `catalog-min-count` (now **153**) only to the actual new counts. The ratchet is at `scripts/gen-catalog-tests.mjs:26-27` and `scripts/test-rls.mjs:138-139`.
11. **jobs db-test.** Run `workers/jobs/db-test` against M3a-a; its insert at `workers/jobs/src/mirror/writes.ts:37-40` now goes through the new guard. C3 owns these files and the lead only runs them. `harness.ts:240-285` cleanup is catalog-driven, so no edit is needed.

### 0b: contracts, shared modules, wiring, ADRs, scripts, CI job, harness, DCs
12. **Contract tests first (§5),** in `packages/shared/src/contracts-candidate.test.ts`:
    - the 16 answer cases (`n`);
    - the ack cases at :1206-1212;
    - the error-status map at :440-462;
    - invert the `mirrorSeq 2` case at :674;
    - new tests for BufferKey, suspended start, the progress message and the authority mirror.
13. **Contracts (§5),** in `packages/shared/src/contracts-candidate.ts`:
    - `SessionState` (:46) gains the suspended literal;
    - `answer.text` and `answer.choice` (:277-290) gain `n`;
    - `ServedItem` (:153) and `ServedItemV2` (:712) gain `nonce`;
    - `EventBatchReq` (:356) gains `origin`;
    - `EventBatchAck` (:364) gains `ackStreamId` and `connectivity`;
    - `SessionView` (:174) and `SessionViewV2` (:741) gain `connectivity`, with a superRefine for the suspended view;
    - the start/attach unions (:212-216, :806-811) gain the suspended member;
    - add `BufferKeyReq`/`BufferKeyRes` and the two codes in `CANDIDATE_ERROR_STATUS` (:384);
    - `mirrorSeq` (:833) becomes an integer `>= 1`; add optional `authority`, `nonceSha256` in both `served` shapes (:849, :900), and optional `chainKey`/`chainSha256`;
    - add `SessionAuthorityMirror` (resolve the `total` key first, §3 C5; include `amnestyRelogins` per §1.7 SR2-5) and `SessionProgressMessage`;
    - add a new top-level union, `MirrorQueueMessage`.
14. **Shared modules, tests first.** None of the three new files exists today.
    - `packages/shared/src/sha256-sync.ts`: CAVP vectors plus a fast-check comparison with `node:crypto`.
    - `session-chain.ts`: genesis/link, `ChainEntry`, `ChainTransitionData` that refuses `ip`/`ua`/`userAgent`/`cf`, a leaf built with `nSha256`, and `verifyChain`.
    - `connectivity-policy.ts`: `CONNECTIVITY_POLICY_V1`, with a test pinning (1800, 3).
    - Add new vectors to `canonical-json` without changing existing ones; put the integer-only rule in the chain layer (§3 C6).
    - Add the export entries to `packages/shared/package.json:7-23`.
15. **Fixture strategy (ruling needed).** Choose between transitional optional fields in Wave 0, tightened in Wave 1, or lead-patched fixtures in files C1 and C4 own. Affected fixtures:
    - `apps/candidate/src/fixtures.test-helpers.ts:90`
    - `apps/candidate/src/test/*`
    - `workers/edge/src/{session.test-helpers,start.test,session-do.*.test,log-hygiene.test}.ts`
    - `e2e/support/candidate-ui.ts`
    - `workers/jobs/src/integrity/load.test.ts`
16. **Edge, lead-owned files.**
    - `workers/edge/src/route-inventory.test.ts`: add `POST /v1/session/buffer-key`. Keep `PUT /v1/lobby/photo` (:17).
    - `edge.test-helpers.ts` (SR2-6). The `StartInput` fields `amnesty`/`grantIat` live in `session-core.ts:157-175`, which is C1's; the lead adds them to the interface and a stub only.
17. **Queue wiring (§3.7).**
    - `workers/jobs/src/queue/stage-db.ts`: add a `progress` stage mapped to `JOBS_MIRROR_DB`/`trace_worker`, like `sweep`.
    - `workers/jobs/src/queue/wiring.ts`: hand over a progress stage.
    - Stub the dispatch seam. Pointing `consumer.ts:152` and `sweep.ts:113` at `MirrorQueueMessage` is C3's work (§13.3).
18. **Wrangler config (§13.2).**
    - `workers/jobs/wrangler.jsonc:75,131`: `max_retries` 5→15. Update `scripts/test/wrangler-bindings.test.mjs:104,328`.
    - `workers/edge/wrangler.jsonc:77,112`: LINK_LIMITER 300→1000. Update the test at :54.
    - `RELOGIN_AMNESTY_UNTIL: "0"` in the edge vars and the test at :52. Also thread it through `scripts/check-workflows.mjs` `WORKER_DEPLOYS` (:774-783), `PUBLIC_DEPLOY_ENV` (:728-737), `.github/workflows/ci.yml:340-346` and the fixture `ci.yml`; otherwise each deploy resets it.
19. **Logins (§13.2).**
    - `scripts/lib/e2e-local-secrets.mjs:8-21` (7 entries today): add `candidate_gateway_login` and `api_link_login`. Add `API_CANDIDATE_DB_URL` and `API_LINK_DB_URL` to `workerSecrets().api` (:117-142).
    - **Dedupe the role list** at `scripts/ops/staging-worker-secrets.mjs:373`.
    - `scripts/lib/hyperdrive.mjs`: two plan entries, both bindings in `PENDING_BINDINGS` (:70), and a per-entry origin limit of 5 for the gateway and **3** for the link config (SEC2-6) in place of the single constant at :90.
    - Add both `_URL` names to `RETIRED_SECRETS.api` (`staging-worker-secrets.mjs:132-146`); leave the `check-staging-secrets.mjs` ALLOW_LIST alone.
    - Update the count tests: `e2e-local-secrets.test.mjs:32,59`, `staging-worker-secrets.test.mjs:363-364,421,440,922`, `hyperdrive-plan.test.mjs:85,89,93,126`.
    - Do **not** commit the staging bindings in `services/api/wrangler.jsonc` before the founder sends the ids.
20. **Keys (A-20, SEC2-3).**
    - Widen the kid regex in `check-deploy-vars.mjs:65`, `e2e-local-secrets.mjs:27` and `scripts/ops/candidate-token-key.mjs:38`. The two verifiers belong to C1 (`workers/edge/src/token.ts:32`) and C2 (`services/api/.../token.ts:32`).
    - `/health` reports `kids` (`packages/shared/src/health.ts`).
    - New `scripts/ops/candidate-key-probe.mjs` and `candidate-key-new.mjs` (stdin only, no file), each with tests.
21. **ESLint.**
    - Gateway category in `packages/config/eslint/boundaries.js:81-105`.
    - New rule `trace/gateway-constant-sql` (`rules/index.js`, `eslint/index.js:70-76`) with tests.
    - Verifier vs signer: `services/api/src/modules/candidate/token.ts:82,117,146` share one file, so either split it (C2) or use `importNames`.
22. **ADRs and docs.**
    - `docs/adr/ADR-030-candidate-token.md`: amendment 2, and flip the status at :3.
    - ADR-031: amendment 2 (9 of 10 configs, link pool 3).
    - ADR-032: amendment 1 (1,000 per 10 s, the negative cache, the residual risk).
    - Rows `docs/adr/README.md:36-38`.
    - New runbook `docs/infra/candidate-token-keys.md`.
23. **CI chaos job.**
    - Input `run_m3a_chaos` and job `e2e-m3a-chaos` (120 min) in `ci.yml`.
    - `check-workflows.mjs`: constants next to :580-583, `LOCAL_STACK_JOBS`, the "exactly two" rule at :1931, the list at :1489, plus tests at `check-workflows.test.mjs:157,170-176,2405-2502`.
    - `scripts/lib/pg-fault-proxy.mjs` and the `--pg-fault-proxy` flag (`scripts/e2e-local.mjs:596`).
    - A Playwright project split (`e2e/playwright.config.ts:28-37`), so the long specs stay out of the 25-min job.
24. **Day-one checks (local halves).**
    - DC-M3a-1: SET ROLE through `candidate_gateway_login`, after step 19.
    - DC-M3a-4: after `sha256-sync`.
    - DC-M3a-5: after the proxy, as a 60 s smoke first.
    - DC-M3a-6: `caches.default` under `wrangler dev`.
    - DC-M3a-3: plan estimate.
    - Record results in spec §10 and ADR-030.
25. **Close-out.** Full serial verify, CI green, then the Wave 1 pre-flight.

## 3. CONFLICT items and resolution within the spec
- **C1, floors.** The spec says 4401 at `5977902`; the branch has 4517 (`supabase/tests/rls-min-count:1`). Use 4517 as the baseline. Catalog stays 153.
- **C2, §12 named list incomplete.**
  - Missing: `rls_d1_consents.test.sql:326` (insert expects `permission denied`), `:488` (select expects `permission denied`, will return `OK 0`), and `rls_d1_candidate_denied.test.sql:167-168` (the controls will also list the `cand_*` functions).
  - Mis-cited anchors: `:109-113` is really `:110-114`. `rls_roles.test.sql:198` changes for the `cand_*` entries; DB2-1 withdrew only its `mirror_session` part. `:199` needs no edit.
  - Resolve with the M2 R5-8 pattern: name these lines in the BUILD 1 brief and add replacement assertions.
- **C3, `outbound_messages`.** `outbound_messages_guard` (`m2_messaging.sql:147-181`) has no role gate. Only `outbound_messages_audit` (:192) is gated, to `trace_messaging_worker` and `trace_api`. Add `trace_candidate` there with actor `candidate` and its `candidate_id`. Keep `system` for the others (`rls_m2_messages`).
- **C4, MT-16.**
  - Every DEFINER must carry exactly `search_path=""` (`MT-7.sql:105`), so MT-16 must exempt that one setting and flag any other.
  - More `set_config` callers exist than the spec's three: `m0b_tenancy.sql:980,990,1016,1020,1048,1052` and the second lines at `m0b_staff_grant_checks:47`, `m1_tests:919`, `m1_members:416`. Prove each one unreachable or allow-list it with a reason (§1.6 DB-15).
- **C5, rule-1 sweep vs `outageSecondsTotal`.** `contracts-candidate.test.ts:1117` matches `/total/i`. Rename the key (e.g. `outageSecondsSum`) before C1/C3 copy it. Do not loosen a rule-1 guard.
- **C6, canonical-json is not new.** It accepts fractions: `canonical-json.test.ts:32` asserts `-1.5`, and band-engine has a pinned copy. Keep it and enforce integers in `session-chain.ts`.
- **C7, mirror V1/V2.** `mirrorSeq: z.literal(1)` (:833) is pinned by test :674. Change it to `>= 1` and invert that case. `chainKey`/`chainSha256` must be optional, or the existing `mirror.json` files fail `sweep.ts:113`.
- **C8, names.** `SessionStartInput` is really `StartInput` (`workers/edge/src/session-core.ts:157`). The photo route is `PUT` (`route-inventory.test.ts:17`). `route-inventory.test.ts` pins only method and path, not `typ` (typ checks are at `route-support.ts:98,122` and `routes-session.ts:85`). Either add a typ map assertion or treat §6.1 as documentation.
- **C9, link pool size.** A-21(a) and E24 say 2, but §1.7 SEC2-6 (binding) says **3**.

## 4. FOUNDER-QUEUE items
- **F-M3a-4:** run `scripts/ops/staging-worker-secrets.mjs` for the two new logins. It creates the passwords and Hyperdrive configs `trace-staging-candidate-gateway-login` and `trace-staging-api-link-login` (needs `--ca-certificate-id`), then send the ids back. The lead then empties `PENDING_BINDINGS` (`scripts/ops/README.md:228-249`). Run it only after the TR001 dedupe.
- **DC-M3a-2:** after F-M3a-4, confirm SET LOCAL ROLE works through the staging Hyperdrive for both logins (STAGING).
- **F-M3a-3:** confirm the Cloudflare account plan, request and DO limits against the AT-M3a-27 estimate, and give a go-ahead for the staging load test.
- **Staging keys:** a `wrangler secret put` for `CANDIDATE_TOKEN_PRIVATE_JWK` via `candidate-key-new.mjs` (CLOUDFLARE_API_TOKEN), plus setting the GitHub vars `CANDIDATE_TOKEN_KID`/`PUBLIC_JWK` and `RELOGIN_AMNESTY_UNTIL`.
- **DC-M3a-6 staging half:** Cache API on `*.workers.dev`; a deployed Worker needs the founder's go-ahead.
- **F-M3a-5 and F-M3a-6** (from the spec) arrive with the `m3a/spec` merge.

## 5. Product-rule questions (CLAUDE.md on the branch)
1. Rule 1 (`CLAUDE.md:8`): "No code path may combine them". Can the progress stage sit in the neutral `mirror/` and `queue/` folders? And should the integrity handler get a narrowed type (a `Pick` without `authority`), since `workers/jobs/src/integrity/load.ts` takes the full `SessionMirrorMessage`?
2. Rule 2 (`:9`): "No automatic rejection anywhere." `suspended_awaiting_reschedule` is terminal with no recruiter action until M6 (A-23), and the sweep skips it. Is an indefinite suspension acceptable, and will the candidate copy never read as an outcome?
3. Rule 3 (`:10`): "Detectors not yet validated ... run as context only." The integrity worker is still granted `outage_count`, `outage_seconds_total`, `credited_seconds`, `credited_resumes` and `stream_count` (§4.2); only the five counters are denied. Does that fit A-8 and E29?
4. Rule 4 (`:11`): "Enforced in the database, not only the UI." `RELOGIN_AMNESTY_UNTIL` changes credited resumes but is only a deploy-checked plain var. Does setting it need an audit entry?
5. Rule 5 (`:12`): "Never show a candidate another candidate's content, identity, device or IP." `trace_candidate` reads `invitations.candidate_id`/`drive_id` and its own consent row. Confirm `drive_id` allows no cross-candidate join, and that NULL or malformed claims (E23) are pgTAP cells.
6. Rule 7 (`:14`): "IP/ASN as a flag in India" is never built. Are the chain `data` refusal of `ip`/`ua`/`cf` and the never-build sweep enough? Should `bufferKey`, `n` and `nonce` be added to the `packages/shared/src/log/redact.ts` key list? Not inspected, so unknown.
7. Rule 9 (`:16`): "Under-18 candidates are blocked". The `trace_candidate` arm must keep the self-declared-false → `blocked_age` rewrite (`m2_drives.sql:981-989`) and leave the `sessions_guard` adult check unchanged (`d1_invites_sessions.sql:582-585`). Confirm.

## 6. Facts that changed since the spec was written
- **Floors:** `rls-min-count` 4401 → **4517**; `catalog-min-count` is still 153. The branch tip is a1b960f, not `5977902`.
- **nextCursor is required:** the key must be present with a nullable value (`contracts-m2.ts:311,317,351`; `contracts-d1.ts:275,286`).
- **`CandidateRpcSchemas`** = D1 + `PortalRpcSchemas`, including `portalCheck` (`contracts-candidate.ts:1150-1173`). The 13 keys are pinned by test :820-831; keep the names when moving calls to the gateway.
- **`invitation_window`** was dropped and recreated in M2 Wave 2 (`20261027070000_m2_wave2_reads.sql:24-57`), bound to `api_org_id()`. The last migration on the branch is that file.
- **Lobby cap 5,460 s is already landed:** `services/api/src/modules/candidate/token.ts:17` and `workers/edge/src/token.ts:17`. This settles the open §13.1 question.
- **`sweep_pending`** is defined at `d1_results.sql:1092`; the spec cites 1100-1125.
- **`private.mirror_session` stays** with EXECUTE for `trace_worker` (`rls_roles.test.sql:198`), per §1.7 DB2-1 overriding §1.6 DB-5.
- **Already exists:** `canonical-json.ts` and its export (`packages/shared/package.json:17`). `audit_log.candidate_id` and the `candidate` actor already exist too (`m0b_tenancy.sql:21,173`).
- **Kid regexes** sit in 5 files: `check-deploy-vars.mjs:65`, `e2e-local-secrets.mjs:27`, `candidate-token-key.mjs:38`, edge `token.ts:32`, api `token.ts:32`. All use the old pattern.
- **Retry counts:** `trace-session-mirror` has `max_retries` 5. The jobs file also pins 5 on two more queues (:82/88, :137/143), so change only the `trace-session-mirror` entries.
- **`checkRunE2eInput`** requires exactly two dispatch inputs (`check-workflows.mjs:1911-1931`).
