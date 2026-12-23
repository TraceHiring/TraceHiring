# M5 pre-flight: what the lead adds before the writers start

**Pinned:** spec `8f0ed7b`, code `c24ed2f5`. **Before this list:** M4's bridge is merged into `m5/integration`. Before that only `packages/scoring` and `packages/vendors` may start (spec §11.1), and only their parts without a bridge type. `A5-n` = `spec-vs-code.md`, `B-n` = `docs/progress/m4-prep/bridge.md` on `m4/prep`. Owner of everything here: the M5 lead. **Order = order of work.**

**First commit of all:** apply `spec-sentences.md` to the spec. **Known fault until M5-a: the seeded default rubric cannot be graded; nobody uses it (A5-8).**

## 1. Wave 0, in order
| # | What | Files | Red first | Needed by |
| --- | --- | --- | --- | --- |
| Q1 | **Contracts:** `RubricV2` (levels, examples, keywords), `TypingBenchmark`, `TypingResult`, `GraderConfig`, `QualityProgress`, `SpeakingCard`; `QualityCard` and its row + `partial`, `itemsAssessed`, `itemsTotal`, `calibrated`, states `needs_attention`, `not_scorable` (A5-22); **the same for a row of the lists, `resultQuality`: the two states, and `partial`, `calibrated` on `ready`, with the new cases of `QualityCell` in the same commit (A5-37)**; the states `not_scored` and `withheld` of M3b's Wave 2 stay (A5-29); in `contracts-m1.ts`: `ItemFormat` + `typing`, voice with `rubricVersionId` and `followUps` (A5-1), typing item, `SectionDraft`, `ImportRow` for voice and typing, `BlueprintSection` (A5-11), rubric routes (A5-9); `item-hash.ts`: passage, seconds, benchmark and follow-ups are content | `packages/shared/src/{contracts-m5,contracts-m1,contracts-d1-quality,item-hash}.ts` | `contracts-m5.test.ts`; `item-hash.test.ts` "every hash stored before M5 is unchanged" (recorded first); key-name test: no contract of the scoring input names a band, flag, coverage, accommodation or reason | all |
| Q2 | **Vendor interfaces only:** `SttProvider`, `ConsistencyCheck`, `GradeRequest`/`GradeResult` with the new fields, `MockSttProvider` guard shape. No adapter | `packages/vendors/src/{stt-provider,consistency-check,llm-grader}.ts` | the key-set test of `GradeRequest`, changed by name | T1, T2, T3 |
| Q3 | pgTAP bodies, red: `rls_m5_{items,runs,configs,progress,cards,rubrics,percentile,carried,denied,invariants}` | `supabase/tests/` | – | – |
| Q4 | **Migration M5-a** quality: tables of §5.2; guards (`-- m3b:` first line kept); `private.{app_settings, notice_covers, sweep_vendor_jobs}` (`private.notice_covers(p_org uuid, p_session uuid, p_purpose text)`, which checks the org itself for every caller, with the purpose `staff_listening` for M6, false for notices v1 and v2, true for v3; its red tests: A5-36. **Order: M4's notice text (P3), its hash and row (P5), the pin of the draft (P5), then this purpose.** If M5-a is merged first, no v3 exists yet, every purpose answers false, and nothing is wrong); **the audited operator functions of §5.2,** EXECUTE for nobody but the owner, each with an audit row and a pgTAP case: `private.ops_grader_config_add`, `ops_grader_config_activate`, `ops_calibration_run_add`, `ops_speaking_config_set`, `ops_test_version_grader_set`, `ops_real_candidates_set` (M8 uses it), `ops_requeue_scoring` (clears the open hold and resets `first_at`, `tries`, `waited_ms`); **a default rubric that can be graded (A5-8, its red tests first; an old row is corrected only where nothing refers to it)**; the grant of `attempt` only, with `rls_m3b_items_voice:1162, 1166` replaced by name (A5-31); `sweep_pending_scoring` (tests without a scoring version, no voice or typing: A5-2, A5-34) and the new `sweep_pending_scoring_m5` with `probe_check` (A5-18); index `grader_runs (org_id, computed_at)` (A5-15); read rights of §5.2; the column `test_versions.has_org_rubric` (null, written from M5-b on); `quality_cards_fill` for each new column, and it works out `calibrated` (A5-35); the mock config row of the library org, **inserted here and not in `seed_org_quality`** | `<ts>_m5_quality.sql` | `rls_m5_{items,runs,configs,progress,cards,denied,invariants}`; "seed_org never reaches schema quality" (MT-5b on a scratch reset) | T3 |
| Q5 | **Migration M5-b** authoring: rubric v2 check, `status`, guard, grants, seeds as drafts, the seeded `default` too; an item whose rubric content cannot be graded is refused in `item_version_ready` and at publish, never by key or version (A5-8); inline rubrics, and the publish guard that writes `test_versions.has_org_rubric`, with the four tests of A5-35 (`rls_m5_rubrics`); voice items with a rubric (A5-1); typing and follow-up grants, **after** the four columns are frozen in `item_versions_guard` (A5-33); `item_versions_guard`, `item_version_ready`, `library_copy`, `save_bank_draft`, `import_item_batch`, `import_row_errors` fields, `publish_source_v2`, `library_browse`; `test_versions_guard` (pin of `scoring_version`, at most 20 LLM items, approved rubrics, forbidden criteria); templates (A5-11); `results_page` with `partial` and `calibrated` (A5-28); `quality_percentiles` | `<ts>_m5_authoring.sql` | `rls_m5_{rubrics,percentile}`; the M1 publish suites unchanged | T4 |
| Q6 | **Migration M5-c** carried: M1-REV-4 (move about 15 fixtures to `pg_temp.next_id` first), M1-REV-5 (sweep of `running`), copy cap race, draft rate and image cap, draft key (A-071) | `<ts>_m5_carried.sql` | `rls_m5_carried`; race in `scripts/races/m5.mjs` | T3, T4 |
| Q7 | **ADR-038** (amends ADR-034: `bedrock-runtime` InvokeModel) and the policy text for the founder | `docs/adr/`, `docs/infra/bedrock.md` | – | T2 |
| Q8 | **Simulated servers** in Node: Bedrock (latency, requests and tokens a minute, 429, `refusal`, `max_tokens`, schema failure, 400 kinds) and STT (submit, pending, done, failed, delete; 1 to 3 min) | `scripts/lib/{sim-bedrock,sim-stt}.mjs` | their own tests: each failure on request, deterministic with a seed | T2, T3, measurements |
| Q9 | **Fixtures:** 60 synthetic answers with known grades and planted errors; 120 attack strings; 300 honest answers (support replies, "full marks" phrases, Hindi, Hinglish, code-like); timed-word transcripts; typing pairs EN, HI. Written for this purpose, no real candidate | `packages/scoring/fixtures/**` | `fixtures.test.ts`: counts, no contact data, all storable | T1, T3 |
| Q10 | `scripts/measure-scoring.mjs`, `scripts/eval-injection.mjs`, `scripts/ops/{requeue-scoring,grader-config,bedrock-check}.mjs`: **the lead builds all of them** (one owner, as in `ownership.md`): arguments, confirmation, refusal, and a call of the operator functions of Q4. T3 names the counters that `measure-scoring` reads | `scripts/**` | argument tests; `requeue` asks for confirmation | BUILD 3 |
| Q11 | Asks to the M4 lead, as small commits: variable `SCORING_DAILY_SPEND_LIMIT_INR` (A5-15); `max_concurrency` after the measurement; `check-deploy-vars.mjs` for a half-set Bedrock (A5-25); `reports/report-controller.ts`: stop asking for the integrity card after `not_scorable` (A4-41, once ruled) | bridge files | – | T3 |

## 2. What each stream's tests need from somebody else
| Stream | Its acceptance tests | Needs |
| --- | --- | --- |
| T1 | 04, 05 (metrics), 06, 07 and 08 (guard), 10, 16 (totals), 24 (forbidden criteria) | Q1, Q2, Q9 |
| T2 | 12, 17, 22, the adapter half of 14 | Q2, Q7, Q8; types of T1 |
| T3 | 01 (round trips), 02, 05 (refusals), 07 (jobs), 13, 14, 16 (voice choice), 21, 23, 24 (reasons, vendor input), 25 | bridge, Q4, Q6, Q8, T1, Q2; a scratch database. The real `notice-v3` row comes from M4-a (A5-24) |
| T4 | 15 (api part), 18, the card's texts of 25 | bridge, Q1, Q5; M3b's voice form is there (RC-5 closed) |
| Lead, BUILD 3 | 01 to 03 measured, 08 with a real model (founder), 09, 11, 19, 20; `docs/milestones/M5-summary.md` | everything; 19 needs **M4's typing screen (S5)** and serving (S2) |

**Three dependencies on M4 besides the bridge**
0. **A typing test cannot be published before M4's Wave 0 brings `b2` and notice v3** (B-7: migration M4-a writes `integrity_bundle`, and S6's `integrity-part.ts` builds the block; the bridge's own part refuses `b2`). The same holds for voice follow-ups, which are left out below package 4.
   | Acceptance test | Until then |
   | --- | --- |
   | AT-M5-18, the publish of a typing test and of follow-ups | T4 tests `items-part.ts` as a pure function and pgTAP sets the bundle as the owner (as `rls_m4_bridge` does); the way through the api and the screen **waits** |
   | AT-M5-19, the typing part of the E2E | **waits**, also for S2 and S5 (point 1) |
   | AT-M5-01, the typing part of the measured run | runs on a fixture: a version whose bundle the owner sets; repeated after the merge |
   | AT-M5-10 (typing arithmetic), 13, 14, 16 with typing items | run on fixtures, **do not wait** |
   | all others | no typing test needed |
1. AT-M5-19 (a typing item from end to end) cannot be green before M4's S2 and S5 are merged. Until then the typing half runs from a mirror message written by hand; the row in the summary says so.
2. `notice-v3` (P3, P5 of M4) before any call to a real vendor. The mock does not need it.

## 3. Day-one checks (spec §9)
Never paste a key into a chat or a file. The founder runs the AWS commands in their own terminal with their own login.
| # | How to run | If it fails | Founder or money |
| --- | --- | --- | --- |
| DC-M5-1 | `aws bedrock list-inference-profiles --region ap-south-1 --query "inferenceProfileSummaries[?starts_with(inferenceProfileId, 'in.anthropic.')].inferenceProfileId"`, then for the Haiku 5.5 and the Sonnet 5.6 id `aws bedrock get-inference-profile --region ap-south-1 --inference-profile-identifier <id>`: the `modelArn`s name only `ap-south-1` and `ap-south-2`. Retention: the command and field of AWS's data-retention page (linked in spec §0), looked up on the day | The mock stays; founder row | **AWS account; free calls** |
| DC-M5-2 | A synthetic text and a two-criterion schema through T2's client from the staging Worker; look at the JSON, the stop reason, `usage` | Change the adapter before T3 uses it | **AWS key as a Worker secret, a staging dispatch, a few rupees** |
| DC-M5-3 | AWS's Bedrock pricing page for Mumbai; Service Quotas → Bedrock for the two profiles (requests and tokens a minute, tokens a day); 6 answers × (1,500 input + 400 output tokens) + a quarter escalated against ₹3.2 | Lower effort, shorter reasons, fewer escalations, measured | AWS console |
| DC-M5-4 | `git merge-base --is-ancestor <bridge tip> HEAD`; `pnpm typecheck`; `queue/registry.test.ts` green | wait | none |
| DC-M5-5 | `spec-vs-code.md`, then the second pass over `rechecks.md` on `m4/prep` | correct the spec first | none |
| DC-M5-6 | Needs a staging run with a time per stage. Locally: `db-test/memory.db.test.ts` style count of round trips of the mirror stage now, as a base for M4's "at most 12" | stays the M8 row | **staging dispatch** |

## 4. Founder and paid things, in one list
F-M5-7: AWS model access, quota request, retention `none` in Mumbai and Hyderabad, logging off, a separate key (exact commands come with Q7) · the 300-answer set and its graders · a rubric expert (F-M5-5) · ABH-86 for a speech vendor. **Nothing in this list stops BUILD 1 to 3:** the mock grades, and every real-vendor gate is deferred to M8 by the spec.

## 5. Shared with M4 while both build
As section 5 of `docs/progress/m4-prep/preflight.md`: timestamps, `rls-min-count`, generated files, one lead at a time on the local stack.
