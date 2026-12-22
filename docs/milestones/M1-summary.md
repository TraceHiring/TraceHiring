# M1 summary: test authoring

Completed at the M1 CLOSE (2026-12-22; close record in §9). Drafted 2026-10-27 at the end of M1 BUILD 5 from `m1/integration` (a read-only agent's evidence map, checked and
updated by the lead); the REVIEW session reads it with `docs/reviews/M1.md`, and the lead completes it at CLOSE. Sections follow `docs/AUTOPILOT.md` §2 CLOSE (built, deferred and why, Deferred gates table, autopilot decisions, how to demo), in the house format of `docs/milestones/M0b-summary.md`. Evidence rule: every claim cites a path, a commit SHA or a CI run id. Nothing was run while writing; test names were read, not executed. All data is synthetic.

## 0. Gaps the lead must look at first (judged "partial" or "not found")
| # | Item | Finding |
| --- | --- | --- |
| G1 | R5-71 d/e api half and template paging (R5-63 f) | **Resolved:** `m1/a9-bank-rpc` (`a585f41`, review PASS) and `m1/a8-fix-1` (`88557c1`, on `m1/a8-templates-rpc` `701df43`; review PASS WITH FIXES, fixed) merged into `m1/integration`; M1-s answered the M1-q reviews; R5-71 i widened `skippedSections`. |
| G2 | rls floor and full verify after BUILD 5 | **Resolved:** BUILD 5 raised the floor to 3893 (`rls_m1_rpcs` `plan(60)`); the full serial gate ran green on `5d6f37b` and again in the REVIEW on `21ba378` (`docs/reviews/M1.md` G2-G6). M1 FIX raised it again (§1 "Full verify"). |
| G3 | R5-27 CI job `e2e-m1` (40 min) | **Resolved by R5-71 h (amends R5-27):** the M1 specs stay in `e2e-local` (about 4 minutes of its 25 in run 40372592727). Original finding: not found. `.github/workflows/ci.yml` has only `e2e-local` (25 min; runs on dispatch with `run_e2e` or on a PR whose head starts `d1/`). The M1 specs run inside `e2e-local` by dispatch (runs 40344843041, 40368988267, 40372592727); PR #14 (`m1/integration`) does not start it. Record as a deviation or add the job. |
| G4 | AT-M1-01 / AT-M1-30 proxy limit | Partial by design (spec §8): the local stack has no library content, so the from-template library copy is not exercised; pools publish at 12/12/10/3, below the 10x rule for drives. E2E library seeding is a deferred gate (BUILD 5 decision 2d). |
| G5 | Plan "Done when" ABH-5 (5 recruiters, median 5 min) | Proxy only (AT-M1-01, 170,943 ms with a modelled human pace); real measurement is a deferred gate, owner at most M8 (Q21). |
| G6 | Plan "Done when" ABH-7 (>=40% of quant items vary; empirical difficulty +-0.1) | Mechanism and metric covered (AT-M1-04/05/06); the content target and the empirical check are deferred (spec §13). |
| G7 | Plan "Done when" ABH-6 (every item expert-reviewed), ABH-10 (10x enforced at scheduling) | Constraints and function covered (AT-M1-02/03/12); real library content (ABH-84) and the M2 drive-trigger call (M2 AT-M2-14) are deferred. |
| G8 | Day-one checks (spec §8) | DC-M1-1 local PASS (`scripts/test-auth-local.mjs` step 5); `trace-dev` half not run. DC-M1-2: no recorded result (indirect: AT-M1-10 runs the worker path in the built app). DC-M1-3: `workers/edge/src/session-do.package-v2.real.test.ts` proves a ~5 MB / 5,000-item package stores, draws and serves on the real DO; the "<200 ms from R2" figure is not measured. DC-M1-4 (Workers CPU): no local measurement recorded. DC-M1-5, DC-M1-6: not run (need staging). |
| G9 | Carried items of spec §1.5 | FR-1 (MT-11) done (`b811408`); D1-LEAD-1 done (`1d44139`); B2-SEC-1/-4/-5 pinned by `apps/recruiter/src/auth/carried-m1.test.tsx`. Partial or not found: D1-SEC-3 (c) pin test and (d) failing-on-purpose fixture (only `scripts/test/e2e-playwright-config.test.mjs` found); `newOtp` exists (`e2e/support/outbox.ts:40`) but `e2e/tests/candidate-store.spec.ts:327,525,560` still call `nextOtp`; "no flake seen" for the `concurrency: deploy-staging` race cannot be stated (no M1 staging dispatch happened). |
| G10 | Review and merge state | `docs/reviews/M1.md` (`e25b12f`): PASS WITH CONDITIONS; M1 FIX fixed M1-REV-1, -2, -6, -7, -8 and carried -3 (M10), -4 and -5 (M5) (spec R5-72). **Resolved at CLOSE (R5-73):** the D1 CLOSE changed no file under `supabase/`, so the 22 migrations keep their names (they already sort after the newest D1 file) and the seven replaced guards already derive from the newest D1 bodies. No `staging-applied-*` tag for M1 yet. |

## 1. Header
| Field | Value |
| --- | --- |
| Milestone branch | `m1/integration` @ `21ba378` at the REVIEW (cut from `d1/integration` @ `1547fd0`, founder 2026-10-22, spec R5-1; 388 commits after `1547fd0`), then the M1 FIX commits (`1a61e89` …). `trace/main` = `da5380d` and `trace/d1/integration` = `1547fd0` at the last HANDOFF (re-check) |
| Spec | `specs/m1-test-authoring.md` revision 5, binding rows R2-1 ... R5-72 (approved by autopilot reviewers 2026-10-23, last line of §14; R5-72 = M1 FIX) |
| Review | `docs/reviews/M1.md` (`e25b12f`, fresh session, `trace-milestone-review`): **PASS WITH CONDITIONS**, no Critical/High, no rule 1-9 breach; M1 FIX and its confirming re-review are appended there. First reviews per stream: `docs/reviews/M1-wave2-first-reviews.md`, `M1-wave3-first-reviews.md`, `M1-build5-reviews.md`; none reports a rule 1-9 breach |
| CI evidence | PR #14 (`m1/integration` to `main`, CI only) green on `eaba02a`, `9c1bdb0` and `acceb02` (run 40436871364); e2e-local dispatches green: 40344843041 (`b54091e`), 40368988267 (`62215c1`), 40372592727 (`57973f1`), **40436931164 (`acceb02`, final BUILD tip: every local spec incl. D1 slice 54/54)** (`HANDOFF.md`, spec §8) |
| Full verify | Serial, green on `0a7199f`, `985febc`, `eaba02a` and `3fcafcc` (893 s; typecheck, eslint, prettier, boundaries, workflows, catalog, migrations, gitleaks, package tests, scripts, `test:rls` 49 files / rls 3784 / catalog 150, build). After BUILD 5: see G2. **M1 FIX tip `3cfbea8` (2026-10-27): serial typecheck, lint, workspace tests, scripts (2832 passed, 2 platform skips), `test:rls` (52 files, rls 3919 = new floor, catalog 150, db-types current), serial build, all exit 0; Linux CI PR run 40443964937 green (static, migrations, security, rls)** |
| Migrations | 22 files: 19 from BUILD, `supabase/migrations/20261023010000_m1_bank.sql` ... `20261026210000_m1_rpc_fixes.sql` (M1-a ... M1-s), and 3 from M1 FIX, `20261027010000_m1_worker_columns.sql`, `20261027020000_m1_retired_copy.sql`, `20261027030000_m1_invite_lookup_note.sql` (M1-t, M1-u, M1-v) |
| pgTAP | 20 files `supabase/tests/rls_m1_*.test.sql` (M1 FIX added `rls_m1_review_fixes`) (sources in `docs/progress/m1-wave0-drafts/pgtap/bodies/`; never hand-edit the generated files) |

## 2. What was built
| Area | What exists | Main spec rows | Evidence |
| --- | --- | --- | --- |
| Bank and lifecycle (ABH-6) | `items`, `item_versions` as immutable versions for bank and inline rows, status `draft/in_review/approved/not_approved/retired`, approver rules, self-approval audited, library org with expert and key review, append-only exposure events and `v_item_exposure` | M1-1..M1-6, R2-1..R2-10, R5-22, R5-37, R5-40 | M1-a `..010000_m1_bank.sql`; `rls_m1_bank`, `rls_m1_keys`, `rls_m1_pools` |
| Variants (ABH-7) | Parser, exact rationals, seeded generator; variants pre-generated and stored with keys; difficulty +-0.10 in DB; quant-share view and `GET .../bank/stats` | M1-7, R5-52 b, R5-57 c, d | `packages/item-variants/**`; `rls_m1_variants`; `services/api/src/modules/bank/stats.ts` |
| Publish and immutability (Q20) | Publish guard v2, `section_pool_snapshot`, `min_pool_ratio`, `assert_drive_pool_ratio`, snapshot digest with retry on 40001, one-call `publish_source_v2`, "Edit as new version" | M1-11, M1-12, R3-3, R5-33, R5-56 d, R5-57, R5-60, R5-65 | M1-b, M1-e, M1-f, M1-o; `rls_m1_snapshot`, `rls_m1_publish_v2`, `rls_m1_publish_source` |
| Presets, locks, settings (screen 04) | Versioned catalog `m1-settings-v1`, 3 presets, admin locks, always-locked keys, derived `signal_settings`, `renderCandidateSummary` | M1-13, M1-14, R5-34, R5-39 | `rls_m1_settings`; `packages/shared/src/candidate-summary.ts`; `apps/recruiter/src/settings/**` |
| Band engine switch (rule 3) | `band-engine-2` with `signalSettings`; disabled kind becomes context only; DB guard refuses a flag whose rule kinds are all off | R5-5, R5-7, R5-23, R5-31 | `packages/band-engine/src/{band,settings.property.test}.ts`; `rls_m1_settings` (R5-5 case) |
| Templates and JD blueprint (ABH-5) | Role templates BPO Voice and Customer Support, deterministic JD matcher (JD text not stored), from-template with library copies, wizard in D1's `tests/new` | M1-16, M1-17, R5-29, R5-69 | `rls_m1_templates_jobs`, `rls_m1_rpcs`; `services/api/src/modules/templates/**`; `apps/recruiter/src/authoring/**` |
| Import (ABH-9) | Browser Web Worker with `fflate` streaming unzip, per-row api validation in batches of 100, error codes without cell values, images content-addressed in R2 | M1-9, R2-19, R5-48, ADR-033 | `apps/recruiter/src/bank/import/**`; `services/api/src/modules/imports/**`; `rls_m1_imports` |
| AI drafting (ABH-8) | `LlmDrafter` interface + `MockLlmDrafter`, queue job, duplicate and readability checks, drafts land `in_review` only, DB CHECK and serving gate need an approver | M1-8, M1-19, R5-3, R5-35, R5-61 | `packages/vendors/src/llm-drafter*.ts`; `workers/jobs/src/drafting/**`; `rls_m1_ai_drafts` |
| Delivery (ABH-10) | Stratified weighted seeded draw, per-section timers, navigation, server-side draw stored in the DO, image route, package v2, mirror v2 and scoring of draws | M1-10, M1-12, R5-9, R5-10, R5-19, R5-20, R5-42, R5-45, R5-59 | `packages/item-delivery/**`; `workers/edge/src/{session-*,item-media*}`; `workers/jobs/src/{mirror,quality,integrity}/**`; `rls_m1_serving` |
| Candidate app v2 | Section deadlines from the server, closed sections read-only, forward-only, served option order, images as `data:` URLs, refused answers undone, signals kept across section hand-over | R5-9, R5-24, R5-66..68 | `apps/candidate/src/test/**` |
| Recruiter app | `bank`, `approvals`, `pools`, `import`, `ai-drafts`, `library`, `settings/integrity`, `settings/members`; "Approve" and "Send back" wording; no checkbox or selection | R5-15, R5-22, R5-25, R5-54, R5-55, R5-69, R5-70 | `apps/recruiter/src/{bank,library,settings,authoring}/**`; `src/tests/m1-guards.test.tsx` |
| Member invitations (carried D16a) | Invites by HMAC of the address; `workers/jobs` creates the Auth user and an `invited` membership; invitee accepts own row | M1-20, R2-14, R2-15, R5-35, R5-51 a, R5-61 a, R5-62 a | M1-d, M1-g, M1-h, M1-j; `rls_m1_members`; `workers/jobs/src/members/**` |
| Atomic writes (BUILD 5) | D1 shape re-checked under the row lock, derived paste rule and navigation, no client job ids, `create_test_from_template` and `save_bank_draft` RPCs, one lock order | R5-71 a-f | M1-p, M1-q, M1-r; `rls_m1_atomic`, `rls_m1_rpcs`; `scripts/test-concurrency-local.mjs` ("draft save during a settings write") |
| Infra wiring | Two worker roles/logins, Hyperdrive plan, secrets allow-list, queues and DLQs, `ITEM_MEDIA` bucket, audit actions | R5-11..R5-14 | `scripts/lib/e2e-local-secrets.mjs`; `scripts/check-staging-secrets.mjs`; `packages/shared/src/contracts-tenancy.ts` |

## 3. Exit gate and plan "Done when" lines
| Line | Evidence | Status |
| --- | --- | --- |
| Exit: ABH-5/7/8/9/10 "Done when" tests pass (ABH-5 measurement may be deferred) | rows below | Met with the deferred gates of section 5 |
| Exit: AI-drafted item cannot be served without an approver ID (DB constraint + test) | CHECK `item_versions` (M1-a); `session_items_a_ai_gate`; `rls_m1_ai_drafts` ("AT-M1-07: an AI draft cannot become approved without its approver, even on the operator path (CHECK)"), `rls_m1_serving` ("AT-M1-08: the mirror cannot serve an AI draft without its approver (session_items_a_ai_gate)") | Met |
| Exit: editing a published version is rejected by the database | `rls_m1_publish_v2` `frozen_probe()` UPDATE, DELETE and INSERT probes (incl. snapshot-referenced bank rows) run as 11 personas, "AT-M1-13: ... changes nothing" (10 roles + operator) | Met |
| Exit: 500-item import with images < 5 min (measured) | AT-M1-10 on the final BUILD tip: `elapsed_ms` **11,700** (run 40436931164 on `acceb02`; earlier 14,899 in 40344843041 and 10,002 in 40368988267) against 300,000; 500 rows, 500 images, 0 row errors (spec §8) | Met on Linux CI local stack; staging half deferred |
| ABH-5 median <= 5 min | AT-M1-01 `elapsed_ms` **171,048** (limit 300,000, run 40436931164) | Proxy met; real gate deferred (G5) |
| ABH-6 expert-reviewed, tagged, exposure counter | AT-M1-02, AT-M1-03 | Met for constraints; content deferred (G7) |
| ABH-7 >=40% vary, difficulty +-0.1 | AT-M1-04, 05, 06 | Mechanism met; content and empirical check deferred (G6) |
| ABH-8 no AI item without approver | AT-M1-07, 08, 09 | Met |
| ABH-9 500 items < 5 min; error per bad row | AT-M1-10, AT-M1-11 | Met |
| ABH-10 pool >= 10x for drives | AT-M1-12 (function); caller is M2 | Met for M1; enforcement at scheduling is M2 |

## 4. AT evidence (spec §12)
Paths are repo-relative. "pgTAP" names are the assertion text prefixes in `supabase/tests/`.
| AT | Evidence (file: test name) | Status |
| --- | --- | --- |
| 01 | `e2e/tests/m1-template-publish.spec.ts`: "AT-M1-01: sign-in to a published Customer Support test within 300 s at human pace"; `e2e/support/m1-pace.ts`; 171,048 ms on the final BUILD tip (run 40436931164; spec §8) | Covered (proxy limit G4) |
| 02 | `rls_m1_bank`: "AT-M1-02: an approved bank item needs a difficulty (CHECK)"; `rls_m1_review_fixes` (M1 FIX, M1-REV-7): "AT-M1-02: an approved bank item needs its approver (CHECK, operator path)", "... needs its skill (CHECK alone, guard off)"; "library: the author cannot be the reviewer", "(SEC-M1-4) the author cannot review their own key"; approval audit with `self_approved` | Covered |
| 03 | `rls_m1_serving`: "AT-M1-03: a served item writes exactly one exposure event", "the refused duplicate counted nothing", "(R2-7) a library copy", "(R5-41) a drawn, unserved row writes no event", "v_item_exposure counts the served item" | Covered |
| 04 | `packages/item-variants/src/{expr,rational,generate}.test.ts`; `generate.property.test.ts` "every variant satisfies its constraints and its key is one of its options" | Covered |
| 05 | `rls_m1_variants`: "AT-M1-05: a variant 0.11 away is refused", "0.10 above/below is accepted"; `packages/item-variants/src/difficulty.test.ts` "refuses an author value 0.11 away" | Covered |
| 06 | `services/api/src/modules/bank/stats.test.ts` "GET .../bank/stats (AT-M1-06)"; `rls_m1_bank` "AT-M1-06: workspace A1 has 3 approved quant items, 1 parameterised ..." | Covered (content target deferred) |
| 07 | `rls_m1_ai_drafts` (spec §12 names `rls_m1_bank`; the cases live in `rls_m1_ai_drafts`, the correct file): "AT-M1-07: an AI draft cannot become approved without its approver, even on the operator path (CHECK)", "the authoring worker cannot move a draft past in_review", "an in-review AI draft cannot be retired" | Covered |
| 08 | `rls_m1_serving`: "AT-M1-08: the mirror cannot serve an AI draft ...", "the gate is ENABLE ALWAYS", "(R5-43) nor store it as drawn but unserved", "(R2-16) first BEFORE trigger by name"; `rls_m1_publish_v2`: "AT-M1-08: every snapshotted item is ..." | Covered |
| 09 | `rls_m1_ai_drafts` "AT-M1-09: the reviewer approves the AI draft" + denied cases; `workers/jobs/src/drafting/handler.test.ts` "AT-M1-09 ... stores count passing drafts in_review, never approved"; `packages/vendors/src/llm-drafter.mock.test.ts` "production guard (R5-3, AT-M1-09)" | Covered |
| 10 | `e2e/tests/m1-import-500.spec.ts` "AT-M1-10: 500 items with 500 distinct images import in under 300 s"; 11,700 ms on the final BUILD tip (run 40436931164; earlier 14,899 / 10,002 ms; spec §8) | Covered (measured) |
| 11 | `services/api/src/modules/imports/rows.test.ts` "answers each §4.3 row code from its fixture row ..."; `apps/recruiter/src/bank/import/{errors,errors-pages,parse}.test.ts(x)`; `rls_m1_imports` | Covered |
| 12 | `rls_m1_snapshot`: "publish: min_pool_ratio 10.00", "9.90", "pool ratio: 9.9x raises", "an inline-only version raises", "10x passes", "no app role may call it" | Covered |
| 13 | `rls_m1_publish_v2`: "AT-M1-13: <role> changes nothing" for owner, admin, recruiter, reviewer, `trace_api`, `trace_worker`, `trace_quality_worker`, `trace_integrity_worker`, `trace_authoring_worker`, `trace_admin_worker`, operator; "R5-33: publish -> retire keeps min_pool_ratio / package_version / role_template_version_id frozen" | Covered |
| 14 | `services/api/src/modules/tests/versions.test.ts` "clones the published version into draft 2 ..."; `rls_m1_publish_v2` "AT-M1-14 (Q20): an invitation keeps the version it was sent with" | Covered |
| 15 | `rls_m1_settings`: "preset: Strict/Standard/Open-book matches §6.6", "derive: ..." vectors; `apps/recruiter/src/settings/integrity-model.test.ts` "presets (AT-M1-15)"; `services/api/src/modules/integrity-settings/integrity-settings.test.ts` | Covered |
| 16 | `rls_m1_settings`: "locks I: an admin at aal1 cannot lock", "a recruiter cannot lock", "settings U (I-M1-6): a locked setting with another value is refused", "E16: ... cannot be published against it", "(AT-M1-16) accommodations is always on", "integrity review scope is only shortlist_only"; `apps/recruiter/src/settings/IntegrityLocks.test.tsx` | Covered |
| 17 | `workers/jobs/src/integrity/context-only.test.ts` "AT-M1-17: a band-disabled paste is context only (R3-9)"; `packages/band-engine/src/settings.property.test.ts` "(i) all enabled = band-engine-1 except engineVersion", "(ii) disabling never gives a higher rank", "(iii) never above the band without unvalidated rules"; `rls_m1_settings` "R5-5: a paste flag on a Standard session (paste switched off) is refused for the integrity worker" | Covered |
| 18 | `packages/item-delivery/src/draw.property.test.ts` "drawSection properties (AT-M1-18)", "spread" (chi-squared, 10,000 fixed seeds) | Covered |
| 19 | `workers/edge/src/session-do.draw.test.ts` "the draw (AT-M1-19)" (stored draw, reload, timed/untimed), "section.finish and section deadlines", "forward-only navigation (R5-20, R5-45)", "the served-item cap at start"; `session-do.v2-routes.test.ts` (409 `out_of_order`, 410 `section_closed`) | Covered |
| 20 | `packages/shared/src/contracts-candidate.test.ts` "AT-M1-20: no key-like field at any depth"; `services/api/src/modules/tests/package.test.ts` "builds v2 ... holds no key"; `session-do.draw.test.ts` "nothing sent to the candidate carries a key ..." | Covered |
| 21 | `workers/jobs/src/mirror/{handler,pipeline}-v2.test.ts`; `workers/jobs/src/queue/consumer.test.ts` "v1 and v2 (spec m1 R5-8)" (v1 `mirror.json` parses; broken v2 retried then DLQ); `workers/jobs/src/quality/{score,handler-v2}.test.ts` "package v2 scored item set (AT-M1-21)"; `workers/jobs/db-test/stages-v2.db.test.ts`; `rls_m1_serving` "The quality worker reads the whole draw" | Covered |
| 22 | `rls_m1_keys` "AT-M1-22: the quality worker reads the library-sourced keys ..." + every org role reads 0; `packages/shared/src/contracts-m1.test.ts` "AT-M1-22: no key field exists anywhere in the type"; `services/api/src/modules/library/{library,source}.test.ts` | Covered |
| 23 | `workers/edge/src/item-media.test.ts` "GET /v1/session/media/:hash (AT-M1-23)" (unserved/undrawn/unknown same 404, closed section, forward-only, token only) | Covered |
| 24 | `services/api/src/route-inventory.test.ts` (M1 routes added, forbidden-word scan); `.../modules/{bank,tests}/m1-*routes-mount.test.ts`; `apps/recruiter/src/tests/m1-guards.test.tsx` "M1 screens never show what the product never builds (AT-M1-24)"; `d1-guards.test.tsx` route list only; `packages/config/test/never-build.test.ts` (now also scans `apps/candidate/src/test/**`, `ecb53c0`) | Covered |
| 25 | `rls_m1_bank` "AT-M1-25: every item transition carries exactly item_version_id, from, to, self_approved"; `rls_m1_ai_drafts`, `rls_m1_imports`, `rls_m1_members` AT-M1-25 cases; `packages/shared/src/contracts-tenancy.test.ts` | Covered |
| 26 | `rls_m1_members`; `workers/jobs/src/members/provision.test.ts` "handleInviteMessage: provisioning (AT-M1-26)"; `workers/jobs/db-test/members.db.test.ts`; `services/api/src/modules/members/members.test.ts` | Covered |
| 27 | `apps/recruiter/src/auth/carried-m1.test.tsx` (http only in dev, auth events end the signed-in UI, same copy for any address) | Covered (GoTrue direct `/otp` difference stays recorded in `docs/reviews/M0b-B2-B4-review.md`) |
| 28 | `git diff 1547fd0..HEAD -- supabase/tests` changes only `rls_d1_idempotency` (1 line), `rls_d1_invariants` (14), `rls_memberships` (2), `rls_roles` (19) outside `rls_m1_*`, the R5-28/R5-50 list; `rls_m1_serving` "v1 (AT-M1-28)", `rls_m1_snapshot`, `rls_m1_carried`; D1 slice E2E green in run 40372592727 | Covered |
| 29 | `services/api/src/modules/tests/package.test.ts` "package v2 (AT-M1-20, AT-M1-29)", "the frozen rebuild differs after the update (AT-M1-29 ...)" | Covered |
| 30 | `e2e/tests/m1-template-publish.spec.ts` "AT-M1-30: the BPO Voice template ..."; 133,499 ms on the final BUILD tip (run 40436931164; spec §8) | Covered (proxy limit G4) |
| 31 | `packages/shared/src/candidate-summary.test.ts` "pinned summary per preset (R2-20)" Strict, Standard, Open-book | Covered |
| 32 | `apps/candidate/src/test/TestV2.test.tsx` "AT-M1-32 candidate app v2" (deadline, closed read-only, forward-only, option order, `data:` images, refusedSeqs, 410 move-on, paste rule, `afterSeq` retry, v1 as D1); `outbox.test.ts`; `media.test.ts`; `apps/candidate/src/api.test.ts` | Covered |

## 5. Deferred and why; Deferred gates table
M1 stays within the build-order exit gate. The items below are deferred with an owner. None touches rules 1-9.
| # | Gate | Why deferred | Owner | Tracked in |
| --- | --- | --- | --- | --- |
| 1 | ABH-5: 5 real recruiters, median <= 5 min | Needs real recruiters; proxy AT-M1-01 | <= M8 (Q21) | spec §13; §1.2 |
| 2 | ABH-7: >=40% of library quant items parameterised | Needs the library content (ABH-84) | <= M8 | spec §13; `GET .../bank/stats` metric |
| 3 | ABH-7: empirical difficulty within +-0.1 | Needs response data | M10 if founder confirms Q58, else M8 | Q-M1-3, `docs/progress/FOUNDER-QUEUE.md` |
| 4 | ABH-10: 10x rule when a drive is scheduled | M2's drive trigger calls `private.assert_drive_pool_ratio` | M2 (AT-M2-14) | spec §13, R5-27 |
| 5 | ABH-6: every library item expert-reviewed (real content) | Content is a human task (ABH-84) | <= M8 | spec §13 |
| 6 | Real Bedrock drafting adapter | Model picked at M5 (ABH-87) | M5 | spec §13, R5-3 |
| 7 | Staging halves: DC-M1-1 (`trace-dev`), DC-M1-5, DC-M1-6, DC-M1-4 CPU, AT-M1-10 on staging (Hyperdrive, Workers limits) | Need a founder-approved staging dispatch after the D1 CLOSE; the first deploy of M1 is the push to `main` at CLOSE, which stops at "Check the Hyperdrive bindings" (§9) | Founder item "M1 staging" | FOUNDER-QUEUE 2026-10-23 (two Hyperdrive configs, `MEMBER_INVITE_PEPPER` >= 32 bytes on api and jobs, `SUPABASE_SECRET_KEY_JOBS`, jobs `SUPABASE_URL`) |
| 8 | A2b Low 2: staging check that R2 `uploadedBefore` / `onlyIf` behaves as the fake assumes on a missing object | Needs staging | Same staging dispatch | `docs/reviews/M1-wave2-first-reviews.md`; HANDOFF "Next step" 5 |
| 9 | E2E library seeding (BUILD 5 decision 2d) | A local seeding route would add an api write surface for a test; copy path is covered by `rls_m1_rpcs`, `rls_m1_templates_jobs`, api from-template tests | Staging E2E with seeded library content | `docs/reviews/M1-build5-reviews.md`; spec §8 known limit |
| 10 | Browser `.docx/.xlsx` zip reader hardening (crafted archive can show a different part than Office) | Failed three Sonnet security re-reviews (AUTOPILOT §3.5); founder answered (b) in chat 2026-10-23: accept residual risk for M1; only the recruiter's own upload is affected | M8, before real candidate data | FOUNDER-QUEUE 2026-10-23; unmerged `m1/a5a-fix-2/-3/-4` |
| 11 | Carried Info (BUILD 5 decision 2e): A7 hand-over ~127 s worst case; uncapped `Retry-After` on outbox 429 and item-GET 429; integrity PUT "invalid body + stale version" test | Low, none touches rules 1-9 | M1 REVIEW | `docs/reviews/M1-build5-reviews.md`; `M1-wave3-first-reviews.md` |
| 12 | Random per-session draw salt | Seed is derivable from session and section ids; audit-replayable by design | M8 | R5-59 f |
| 13 | Digest does not cover section settings (draw count, navigation, time limits) | Same gap as D1 `content_sha256` | M1 REVIEW | R5-60 f |
| 14 | Indexed normalised-stem hash for the duplicate check; lease against two isolates drafting one job | Cost/performance only | M1 REVIEW | R5-61 h |
| 15 | Abandoned open import has no sweep; no `open -> failed` route; no pool archive route | Spec R5-64 k | M1 REVIEW / later | R5-64 k |
| 16 | A2a security notes: advisory hash/variant checks in INVOKER RPCs, header-only image sniff, no per-job image cap, no ai-drafts rate limit (cost exposure once a real LLM lands) | Notes | Before ABH-87 lands (M5) | `docs/reviews/M1-wave2-first-reviews.md` (A2a) |
| 17 | DLQ retention of admin messages carrying the plaintext address | Retention and deletion work | M7 retention | A3b security note |
| 18 | Dependency bumps: vitest, undici, fast-uri, happy-dom | **Done** (2026-10-31, 2026-11-27, 2026-12-05, 2026-12-22); no osv ignore is left | Lead | `docs/build-notes.md` Autopilot changes 2026-10-24; HANDOFF |
| 19 | M1 CLOSE PR | **Done up to the founder's yes:** D1 closed 2026-12-22, `main` merged in, R5-30 settled by R5-73; see §9 | Founder + lead | R5-1, R5-30, R5-73 |
| 20a | Database check that a named preset carries exactly its catalog values (M1-q security review 1) | Pre-existing gap; the api refuses a mislabelled preset on every path; the check would rewrite 23 settings fixtures | M1 REVIEW | `docs/reviews/M1-build5-reviews.md` |
| 20b | A direct PostgREST section write reads the settings without a lock (M1-p re-review N1) | Fails closed at publish (DB-M1-1); a lock would bring back a deadlock with `save_test_draft`; the api never writes sections directly | Accepted; M1 REVIEW | `docs/reviews/M1-build5-reviews.md` |
| 20c | The largest from-template call under the 8 s statement timeout (M1-q database review 2) | Needs staging (locally 1,200 copies + 2,000 pool items took 2.6 s; calls capped at 2,000 ids) | Staging dispatch | `docs/reviews/M1-build5-reviews.md` |
| 21 | Founder-default questions Q-M1-1 ... Q-M1-4 | Safe defaults are built; a different answer is a FIX item | Founder, before M1 CLOSE | `docs/progress/SPEC-M1-M2.md` §2; FOUNDER-QUEUE 2026-10-19 |
| 22 | M1-REV-3 (Medium): candidates receive authored option ids, the same in every variant and session (relay defence, plan §8) | Content-security work; M1-7 chose parent ids on purpose; needs devtools | **M10** (ABH-39) | spec R5-72 f; `docs/reviews/M1.md` |
| 23 | M1-REV-4 (Low): `authenticated` INSERT (id) on `items`, `pools`, `library_copy_requests`, `org_integrity_locks` | Not cheap in FIX: about 15 pgTAP fixtures and the jobs db-tests choose these ids and move to `pg_temp.next_id` first | **M5**, before ABH-87 | spec R5-72 g |
| 24 | M1-REV-5 (Low): a drafting job left `running` after a failed last delivery; no `retry_delay` on the authoring/admin consumers | Recovery path with the real drafter | **M5** (with ABH-87) | spec R5-72 g |
| 25 | M1 FIX re-review Lows: a retire racing a copy request can pass the daily copy cap by one request and skew the audit counts; retire-and-copy churn grows copies without a bound beyond the daily cap | Needs a two-connection test first; storage and retention only, no PII, no rule 1-9 | **M5** | `docs/reviews/M1.md` "M1 FIX" |

## 6. Autopilot decisions (grouped; ADR and spec rows)
ADR: only **ADR-033** (`docs/adr/ADR-033-fflate-import-parsing.md`) is "Accepted (autopilot)" in M1 (2026-10-23, amended same day; README row). ADR-032 predates M1 (D1). No other ADR was added.
- **Branching and process.** R5-1: M1 builds alone on `m1/integration` before `d1-reviewed`; never commits to `d1/integration` or `main`. R5-30: provisional migration timestamps until the D1 CLOSE, then re-derive seven replaced guards. R5-2/ADR-033: `fflate` in a recruiter Web Worker (R5-48: streaming `Unzip` only, `DOMParser` on the page). R5-4: all items, templates and fixtures are synthetic and labelled `[synthetic]`; no library content in migrations or seeds (R5-28).
- **Vendor and scope.** R5-3: `LlmDrafter` next to `LlmGrader`, mock only, no AWS call. R5-56 e: written AI drafts are discarded until the founder answers (no rubric drafting). M1-15 "shared-device" line left out (word ban on `device`). M1-17: JD to blueprint is deterministic, JD text never stored.
- **Rule 3 and the band.** R5-5/R5-31: DB refuses a flag whose rule kinds are all switched off. R5-7/R5-23/R5-52 e,f: `band-engine-2` with `signalSettings`, frozen `band-engine-1` oracle, a switch can only lower or keep a band. R3-1: D1 rulesets untouched unless settings are written. Q-M1-1 default: an allowed paste is captured and shown as context, never a band input (R5-24 corrects the candidate rules text). R5-39 d: settings switch their mapped D1 signals whatever their `runs from`.
- **Draw (deviation, logged).** R2-13/R3-10/R5-52 c: stratified weighted random draw (weight 1/(1+exposure frozen at publish)) instead of Q24's literal "lowest exposure first"; one exported weight function; logged in `docs/build-notes.md` Autopilot changes 2026-10-23; stays a deviation until Q-M1-4 is answered.
- **Database design.** R5-28/R5-50: explicit supersession list of D1 pgTAP assertions (add-only); `origin` stays text; R2-1/R2-2/R2-9: D1-compatible columns and fence-preserving keys; R5-33: immutability covers every row a snapshot references; R5-35/R5-36/R5-38: worker fences and tenancy on approval; R5-41/R5-42: exposure only for served rows, one mirror row per drawn item; R5-49: item hashes exclude answer keys; R5-51/R5-61/R5-62: invite re-checks, E26 lookup, drafting outcome trigger, layout read grant; R5-57..R5-60, R5-65: digest, `publish_source_v2`, two-decimal difficulty CHECK; R5-64 a-e: one open version per item, key must name a current option, pool counts view; R5-71 / M1-p, q, r: atomic writes and one lock order (ruleset, then version). R5-72 / M1-t, u, v (M1 FIX): the drafting worker's column-list SELECT, one live library copy (retired copies never reused), the E26 lookup's corrected comment; summary copy `candidate-summary-2`; M1-REV-3 to M10, M1-REV-4 and -5 to M5.
- **Delivery and candidate.** R5-19/R5-47: scored set is the candidate's own draw (inline as D1, pool by `draw_count` slots); R5-20/R5-45/R5-67: refused events acknowledged, never a refused batch, `afterSeq` for forward-only; R5-59: two positions (session-wide vs draw), answers only to served positions, `captureSignals` minimisation; R5-9/R5-10: candidate app in M1, image route `GET /v1/session/media/:hash` as `data:` URLs under the unchanged CSP; R5-66/R5-68: section hand-over keeps every signal, image retry rules.
- **Recruiter UI.** R5-22: "Approve" / "Send back", state `not_approved`, D1 word lists unchanged; R5-6: screen 04 copy follows the plan (30 days, 72 hours, 5 business days); R5-54/R5-55: A5 split into A5-0/a/b/c, no selection controls, template choice inside D1's `tests/new`; R5-69/R5-70: A5d wizard wiring, `?version=` guard on draft and integrity PUTs, `IntegritySettingsView.stored`.
- **Api.** R5-53/R5-56 f: `TestDraftView` on all draft reads/writes, stream split A2a/A2b/A3a/A3b, lead mounts routers; R5-63: conditional put for the package, pepper rule >= 32 bytes, locks on from-template; R5-64 h: library key-review route; R5-64 g / R5-71 c: client cannot choose job ids.
- **Infra wiring.** R5-11..R5-14: two new logins with Hyperdrive bindings, secrets allow-list change, queues `trace-authoring/admin-<env>` with DLQs, bucket `trace-item-media-<env>`, closed audit-action list extended (R5-26).
- **HOW changes in `docs/build-notes.md`.** 2026-10-23 (two rows): M1 Wave 0 splits at the migration boundary and runs with parallel writers (founder in chat, 2026-10-23). 2026-10-24: zod 4.6.6 release-age exception (GHSA-mrhx-c7xc-m3w5); dated dev-tooling osv ignores for undici, fast-uri, happy-dom.
- **Founder decisions in chat used by M1.** 2026-10-22: D1 paused, M1 starts before `d1-reviewed`; repo public. 2026-10-23: parallel writers; zip reader option (b). 2026-10-22 21:20: Workers Paid "not yet" (OPEN-8a).

## 7. How to demo
Run in a clone with Docker up and `pnpm install` done; none of this was run while drafting.
| Show | Command | Source |
| --- | --- | --- |
| Every M1 database rule (immutability, approver, keys, settings, atomic writes) | `pnpm test:rls` (resets the local database; prints catalog and rls counts; floors in G2) | `scripts/test-rls.mjs` |
| One pgTAP file | `node docs/progress/m1-wave0-drafts/pgtap/run.mjs <name>` after `gen.mjs` (HANDOFF Gotchas) | `docs/progress/m1-wave0-drafts/pgtap/` |
| Apply a new migration without a reset | `pnpm exec supabase migration up --local` | HANDOFF Gotchas |
| Whole local stack: Supabase, three Workers, both apps, Playwright incl. the M1 specs | `node scripts/e2e-local.mjs` (`--ci`, `--stop`; no spec filter; limit 25 min) | `scripts/e2e-local.mjs`; `e2e/tests/` |
| Template to published test (AT-M1-01, AT-M1-30) | the two cases of `e2e/tests/m1-template-publish.spec.ts`; times in ``test-results/m1-at01.json` of the run artifact`, `m1-at30.json` | spec §8 |
| 500-item import with images (AT-M1-10) | `e2e/tests/m1-import-500.spec.ts`; `m1-at10.json` | spec §8 |
| D1 slice still works (AT-M1-28) | `e2e/tests/d1-slice.spec.ts` (project `local`) in the same run | HANDOFF |
| Pure packages | `pnpm --filter ./packages/item-variants exec vitest run --maxWorkers=1`; same for `item-delivery`, `band-engine` | HANDOFF Gotchas |
| Edge, jobs, api, apps | `pnpm --filter ./workers/edge exec vitest run --maxWorkers=1`; `./workers/jobs`, `./services/api`, `./apps/candidate`, `./apps/recruiter` | HANDOFF Gotchas |
| Whole gate (serial on a small machine) | `pnpm -r --workspace-concurrency=1 typecheck`, `lint`, per-package vitest, `pnpm exec vitest run --root scripts --maxWorkers=1`, `pnpm test:rls`, serial build (about 14 min) | HANDOFF Gotchas |
| CI dispatch of the E2E | `gh workflow run` with `run_e2e` on an `m1/**` branch; no staging job runs from `m1/**` | HANDOFF Gotchas |
No M1 build is on staging: `https://trace-recruiter-staging.pages.dev` still serves D1 code (`docs/infra/environments.md`).

## 8. Open founder items (all with a built default; none blocks the M1 build)
| Item | Default built | Source |
| --- | --- | --- |
| Q-M1-1 logged paste may never raise the band; Q-M1-2 D1 notice until M3b; Q-M1-3 Q58 owner of ABH-7 empirical check; Q-M1-4 weighted draw instead of "lowest exposure first" | Safe defaults in `docs/progress/SPEC-M1-M2.md` §2 | FOUNDER-QUEUE 2026-10-19 |
| Coverage when "fullscreen / tab focus" is off (band evidence strength) | (a) keep D1's computation | FOUNDER-QUEUE 2026-10-23, R5-59 c |
| D1 integrity job re-delivered after M1 (`band-engine-1` result vs `band-engine-2`) | (a) DLQ, never overwrite | FOUNDER-QUEUE 2026-10-23, R5-52 f |
| M1-15 "Lab / shared-device mode: set per drive" vs the `device` word ban | (a) leave the line out | FOUNDER-QUEUE 2026-10-23 |
| Written AI drafts: also draft a rubric? | (a) off; recruiter sees `no_draft_passed` | FOUNDER-QUEUE 2026-10-23 |
| Import cancel keeps rows already imported? | (a) keep | FOUNDER-QUEUE 2026-10-23 |
| M1 staging: Hyperdrive configs, `MEMBER_INVITE_PEPPER`, `SUPABASE_SECRET_KEY_JOBS`, jobs `SUPABASE_URL`; DC-M1-1/5/6 | After D1 CLOSE and a staging go-ahead | FOUNDER-QUEUE 2026-10-23 |
| Zip reader residual risk | Answered (b), owner M8 | FOUNDER-QUEUE 2026-10-23 |
| OPEN-8a Workers Paid (DC-M1-4 CPU failure would be a founder gate) | "not yet" (2026-10-22) | FOUNDER-QUEUE 2026-10-14 |
| The go-ahead for the M1 CLOSE PR | D1 closed 2026-12-22 (`dcf2ac6`, `d1-reviewed`) | §9; R5-1 |
| Answer Quality cutoff location (rule 6), validated signals beyond D1 | Not changed by M1 (§6.8) | FOUNDER-QUEUE 2026-10-15 recs 2, 5 |

## 9. Linear and close record
Linear is not connected (as in M0b). Changes to list at CLOSE: ABH-5, 6, 7, 8, 9, 10 built with the deferred gates above; ABH-84 (content) and ABH-87 (Bedrock) stay open. Close record to fill: review verdict, final CI run id on the PR head, full `pnpm verify` on the merge tip, merge commit and tag `m1-reviewed` (after PASS or PASS WITH CONDITIONS with an owner for each Medium; `docs/AUTOPILOT.md` §2).

## 9. Close record (2026-12-22)
**Conditions of the review** (`docs/reviews/M1.md`, PASS WITH CONDITIONS):
| Condition | State |
| --- | --- |
| 1. M1-REV-1 and -2 fixed and re-reviewed | Met: `1a61e89`, `2817949`; both CONFIRMED by two fresh Opus re-reviews (`M1.md` "M1 FIX") |
| 2. D1 CLOSE merged, `main` merged into `m1/integration` | Met: `main` = `dcf2ac6` merged in `26a5b57`; R5-30 settled by R5-73 |
| 3. Founder go-ahead | Asked in chat with the PR and the commit |
| Every open Medium has an owner | M1-REV-3 → M10 (ABH-39). Lows: M1-REV-4, -5 and the re-review Lows → M5 |

**Code since the reviewed FIX tip `3cfbea8`:** dependency versions (`pnpm-workspace.yaml`, `pnpm-lock.yaml`, `osv-scanner.toml`) and D1's
gitleaks test-fixture fix only (`git diff --stat 3cfbea8 26a5b57 -- . ':(exclude)docs'`: 5 files). No product code, migration or
workflow changed, so the review still covers the tip.

**Known Highs that come from D1 and are already on `main`** (M1 neither adds nor fixes them; staging holds synthetic data only and
no real candidate comes before M8):
| Finding | Rule | Owner |
| --- | --- | --- |
| W2-17: a stored session wins over another candidate's link in the same tab | 5 | M3a: fixed on `m3a/integration`, reaches `main` with the M3a CLOSE |
| A-001 (audit 2026-11-28): the api and `private.media_viewer_check` give an assigned viewer the start photo of a candidate whose integrity card is not reviewed (below the cutoff, or waiting); only the recruiter app hides it. Every view is audited | 6 | M4: spec row M4-32 (`m4/spec`). The D1 close record does not name it |

**What the merge into `main` does.** The push runs CI and then `deploy-staging`: it builds, applies the 22 M1 migrations to staging,
runs the catalog checks, and stops red at "Check the Hyperdrive bindings", because the ids of `JOBS_AUTHORING_DB` and
`JOBS_ADMIN_DB` cannot exist before the migrations have created their roles (§5 row 7, FOUNDER-QUEUE 2026-10-23). No Worker and no
page is deployed until the founder has run `scripts/ops/staging-worker-secrets.mjs` and the ids are committed; until then staging
keeps serving the D1 code on the M1 schema.

**Gates on the merged tip `fd6fd13` (2026-12-22):** every stage of `pnpm verify` exit 0 on Windows in 424 s (typecheck and lint ran
beside `test:rls`, everything else one at a time): workspace tests 6,417 in 14 packages, scripts 2,835 passed and 2 platform skips,
`test:rls` 52 files, rls 3,919 (floor 3,919), catalog 150, db-types current, build with the bundle, header, outbox and `scan-dist`
checks. `pnpm audit --prod`: no known vulnerabilities. Linux CI by dispatch, run 51085659467: static, rls, security, migrations green.
CLOSE PR: TraceHiring/TraceHiring#14, whose required checks run again on the final head.
