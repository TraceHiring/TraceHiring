# The M4 bridge commit, in exact content

**Pinned:** `trace/m3b/integration` @ `80f5eda1` (Waves 1 to 3 merged; first pinned at `94e1f6e4`, then `c24ed2f5`, moved on 2026-12-23). Line numbers are of that commit. **Specs:** M4 `7a15102` §12.2, §12.3, §5.1; M5 `8f0ed7b` §3, §5, §6, §11.2.
**Status:** draft for the M4 lead. The TypeScript drafts were typechecked in a scratch copy of the pinned commit (`packages/shared`, `workers/jobs`, `services/api`, `workers/edge`: clean at `80f5eda1`; the linter ran at `c24ed2f5`). **The SQL drafts were run on a scratch server on 2026-12-23 (section 13).** The drafts lie next to this file in `bridge/`. This is the only copy: M5's documents point here.
What the M3b FIX round can still change is collected in `rechecks.md`.

## 1. What the bridge is, in five lines
It makes, once, every place where M4 and M5 meet, and then nobody edits it from two sides. **It changes nothing a candidate, a recruiter, a test or a report sees.** M4's lead builds it first of all on `m4/integration`; M5 merges it before its own Wave 0. Later changes to a bridge file are small commits by the M4 lead, announced to M5 and merged by both.

## 2. Rulings the bridge needs
**Ruled by the supervisor, 2026-12-23: B-1, B-2, B-5, B-7, B-8, B-9 and B-14 are accepted,** with the additions written into the rows. **B-17 and the two sweep functions per side (section 4) are accepted too.** The rest are details inside the spec.
| # | Ruling | Why |
| --- | --- | --- |
| B-1 (ruled) | **Quality and integrity go on running inside the mirror consumer, one after the other, until each milestone switches its own side to its queue.** The bridge gives each side a hook `afterMirror`; today's stage sits in the hook. | The spec says "behaviour stays as today: the mirror stage enqueues both, a finished quality card enqueues `integrity_band`". Both halves cannot hold: today nothing is enqueued. `queue/consumer.ts:238-258` runs mirror → quality → integrity, retries the whole message when one fails, and `quality` takes the full mirror message, not ids. Enqueuing in the bridge would change order, retries and what a failed grader does to the band |
| B-2 (ruled) | **The integrity queue has a real `integrity_band` handler from the bridge on:** it loads the session's `mirror.json` and runs today's stage. | Otherwise M5 could not finish a card (`scoring_final` → `integrity_band`) before M4's stream S4 is merged. The stage does nothing when the card is final (`integrity/handler.ts:90,107`), so it is safe to send twice; the lock (`:93`) and the second look at the key (`:94`) cover two runs at the same time. **Red test (supervisor):** "the mirror consumer and the queue handler run one session at the same time: one card, one result" (`db-test/stages.db.test.ts`, two connections). For bundle `b1` it stays like this for good; M4-35's "never reads `mirror.json`" is about `b2` |
| B-3 | **The types of the registry live in `@trace/shared/stage-registry`**, not under `workers/jobs/src/queue`. | The rule 1 lint wall lets `quality/**` and `integrity/**` import only their own side and shared packages (`packages/config/eslint/boundaries.js`, `rule1()`; `rule1-separation.test.ts` refuses `quality → queue/consumer`) |
| B-4 | **M5 never names an integrity message.** It calls `ctx.notifyIntegrity(ids, 'quality' or 'fact')`. | Keeps the wall also in words: nothing under `quality/**` knows what the other side does |
| B-5 (ruled) | **`private.sweep_pending` is dropped, not kept as a wrapper.** The cron calls the three new functions and takes one row of each in turn, up to 50. | A function that calls both sides' sweeps would reach `quality.*` and `integrity.*` as soon as M4 and M5 extend them, which the catalogue check MT-5b refuses (rule 1). The merge in TypeScript gives the same rows in the same order as the old SQL (`order by rn, stage, age_at, …`), proved by `rls_m4_bridge_sweep`. **The same file says (supervisor):** every role denied on the old function is denied on each of the three |
| B-6 | **`trace_worker` keeps marking all three stages it marks today;** the quality and integrity roles may mark their own side's stages only. | The behaviour stays. Two assertions of `rls_m3a_sweep` (908, 910) that say "only `trace_worker` may mark" change by name (section 10) |
| B-7 (ruled) | **Package version 4 = bundle `b2`,** whatever the sections are. A typing section needs `b2`. A follow-up question of a bank item is left out of a package below v4. | The v2 and v3 schemas are strict and hold at most five signals (`contracts-candidate.ts`, `captureSignals … .max(5)`), so no `b2` test fits them. And a typing or follow-up answer without notice v3 would be processed without being named in the notice |
| B-8 (ruled) | **`ruleset_versions.integrity_bundle` moves from migration M4-a into the bridge** (column only, nobody can write it yet). | M5 owns the publish guard from the bridge on, and that guard must read the bundle. **Who decides it: `private.current_integrity_bundle()` alone, which comes with M4-a, not with the bridge (A4-45)** |
| B-9 (ruled) | **New column `sessions.probe_answered`** in the bridge. | M5's sweep cannot see that a `probe_check` message was lost: nothing in Postgres would say that a probe was answered. **Condition (supervisor):** a plain fact that no app role, recruiter or candidate may read; `rls_m4_bridge` asks each role |
| B-10 | **`contracts-d1.ts` is split** into a neutral file, `contracts-d1-quality.ts` and `contracts-d1-integrity.ts`; the old path re-exports both. | M4 spec §12.3 assumes it ("after the bridge has split the file"), §12.2 forgets it. 63 files import the old path |
| B-11 | **`quality/layout.ts` moves to `@trace/shared/session-layout`.** | Three files of `mirror/**` (M4) import it from `quality/**` (M5): `mirror/{handler,progress,withdrawn}.ts`, and `writes.ts` its types |
| B-12 | **Four empty packages** (`integrity-derive`, `capture`, `jpeg-check`, `scoring`) with their `package.json`, and the dependencies of `workers/jobs` and `services/api` on them. | The lockfile has one owner at a time; so M5 never touches it (it needs no npm package: `aws4fetch` is there since M2) |
| B-13 | **A body derived again keeps `-- m3b:<name>` as its first line** and gets `-- m4:<name>` (later `-- m5:<name>`) below it. | `rls_m3b_bodies_live` asks for the first line |
| B-14 (ruled) | **The retry delay of the authoring and admin queues (M1-REV-5) is not in the bridge** but in a commit of its own right after it (`retry_delay: 60`). | M5 spec §11.2 calls it a bridge change, but it changes behaviour, and the bridge must be able to say that it changes none |
| B-15 | **The edge keeps one route list;** only the api's is split by module. | Only M4 owns edge files, so there is nothing to share |
| B-16 | **`never-build` gets word pairs instead of the bare word `template`:** `face template`, `voice template`, `biometric template`. | The guard splits identifiers into words, and `role_templates`, `templateKey` and others would all fail |
| B-17 (ruled) | **`test_versions.scoring_version` moves from migration M5-a into the bridge** (column only). | M4 owns `private.cand_status`, which today hides the report date of every voice test (M3b W1-1). It must ask "voice section and no scoring version", so it is right whichever milestone lands first. **Who decides the value: `private.current_scoring_version()` alone, which comes with M5-b (A5-43)** |

## 3. Files: today → after the bridge → owner afterwards
### 3.1 `packages/shared` (all exports added to `package.json`)
| File | Today | After | Owner |
| --- | --- | --- | --- |
| `src/stage-registry.ts` | – | types only: `bridge/shared/stage-registry.ts.draft` | bridge (M4 lead) |
| `src/session-facts.ts` | – | `bridge/shared/session-facts.ts.draft` | bridge |
| `src/session-position.ts` | – | `bridge/shared/session-position.ts.draft` | bridge |
| `src/session-layout.ts` | `workers/jobs/src/quality/layout.ts` | moved unchanged (`git mv`), its header line about living under `quality/` corrected | bridge |
| `src/contracts-m4.ts` | – | `bridge/shared/contracts-m4.ts.draft` | **M4** (the parts marked shared: with a word to M5) |
| `src/contracts-m5.ts` | – | `bridge/shared/contracts-m5.ts.draft` | **M5** |
| `src/contracts-candidate.ts` | `PackageV3Fields`, `checkPackage` private (lines 894 and 913); served rows of the mirror without scoring inputs | the two exported; `checkPackageV4` added; `M3bServed` gains `assessable?: boolean`, `activeMs?: int ≥ 0`; `SessionMirrorMessageV1` gains `probeAnswered?: boolean`. All optional: today's edge sends none | **M4** |
| `src/contracts-d1.ts` | everything of D1 | authoring, invitations, results, report meta, media, outbox; re-exports the two files below | bridge |
| `src/contracts-d1-quality.ts` | – | `QualityCard`, `QualityCardRow` **and `resultQuality`** (the quality of a row in the results list and the review queue; `contracts-d1.ts` imports it for `ResultRow` and `ReviewQueueResponse`). The two cards move unchanged; `resultQuality` is exported and gets its own `percent()`, so the file imports nothing from `contracts-d1.ts` and no circle appears | **M5** |
| `src/contracts-d1-integrity.ts` | – | `IntegrityCard`, `IntegrityCardRow`, `IntegrityTimelineEntryRow`, `entryShapeOk`, moved unchanged | **M4** |
| `src/jobs.ts` | `JOB_NAMES` = 3 names; `jobKey` | `JOB_NAMES` unchanged; `SIDE_JOB_NAMES` = `media_check, match_keys, match_compare, scoring_fast, transcribe, grade, probe_check, speaking, scoring_final`; `sideJobKey(sessionId, job, version, ...parts)` = the parts joined by `:`; every part a uuid, a version name or a whole number, else `bad_job_key`. Built with two things more, for A4-28: the job may also be `integrity_band`, and a part may be a revision `r<n>` | bridge |

`JOB_NAMES` stays as it is because `idempotency_keys` holds keys built from it, and `PendingStage` (`queue/sweep.ts:28`) names the same three.

### 3.2 `workers/jobs`
| File | Today | After | Owner |
| --- | --- | --- | --- |
| `src/quality/{store,handler}.ts` | package 2 or 3; a voice test ends as `quality_voice_pending` | `loadContentV2` takes `[2, 3, 4]`; a test with a typing section ends as `quality_typing_pending`, like voice. **Without this no `b2` test would get a score while M4 is merged and M5 is not:** the stage throws `quality_bad_package` 15 times. New tests: "a b2 package without voice or typing is scored by today's rule", "a typing test waits" | **M5** after the bridge |
| `src/quality/register.ts` | – (`graderFor`, `GRADER_UNAVAILABLE`, the mock's allow-list are in `queue/wiring.ts:20-46`) | `bridge/jobs/quality-register.ts.draft` | **M5** |
| `src/integrity/register.ts` | – | `bridge/jobs/integrity-register.ts.draft` | **M4** |
| `src/queue/side-consumer.ts` | – | the consumer of both side queues: `bridge/jobs/side-consumer.ts.draft` | bridge |
| `src/queue/registry.ts` | – | builds the two contexts from `env` and calls `registerQuality`, `registerIntegrity`: the only file that imports both | bridge |
| `src/queue/wiring.ts` | `stagesFor`, `pendingStagesFor`, `graderFor`, four queue kinds | `stagesFor` = `stagesOf` with the hooks of the registry; `pendingStagesFor` = `takeInTurn` over the `mirror` sources; `QUEUE_KINDS` gains `trace-scoring: 'scoring'`, `trace-integrity: 'integrity'` | bridge |
| `src/queue/consumer.ts` | the three stages in order | **unchanged** | bridge |
| `src/queue/handlers.ts` | the cron's tasks | gains the two sources with `replay: 'own'` (none yet), run beside the others | bridge |
| `src/queue/sweep.ts` | `runSweep` over one list | unchanged | bridge |
| `src/queue/stage-db.ts` | 12 stages, 4 of them across orgs | + `scoring_sweep` (quality login), `integrity_sweep` (integrity login), both across orgs. **No new login:** nine of the ten Hyperdrive configurations are used (`scripts/lib/hyperdrive.mjs`), the last is M7's | bridge |
| `src/queue/evidence.ts` | read only | + `r2TranscriptStore`, `r2PictureEraser`: each refuses a key outside its own prefix before it touches the bucket | bridge |
| `src/queue/env.ts` | – | the names of §6 | bridge |
| `src/mirror/pipeline.ts` | imports `runQuality`, `runIntegrity` | new `stagesOf({ db, evidence, log, quality, integrity, afterProgress? })`; `createStages({ db, evidence, grader, log })` **keeps its signature** and calls it with today's two stages, so its eight test files prove the old behaviour unchanged. `runStage` and the outage rules stay and are used by the registry's `SideDb`. `afterProgress` is called after a progress message has committed, by nobody yet. If it throws, the progress message is retried, as after any failure; storing it again changes nothing | **M4** |
| `src/sweep/pending.ts` | `SWEEP_SQL` over `sweep_pending`; `markSwept` | `SWEEP_SQL` and `sweepPending` keep their names and read `sweep_pending_mirror`; new `takeInTurn(lists, limit)`; `markSwept` unchanged | **M4** |
| `src/mirror/writes.ts`, `draws.ts` | – | write `assessable`, `active_ms`, `probe_answered` when the message has them, else null | **M4** |
| `src/index.ts`, `worker-configuration.d.ts` | – | the two consumers in `dispatchQueue`; regenerated with `types:gen` | bridge |
| `wrangler.jsonc` | – | §6 | bridge |
| `src/{grading,transcribe}/`, `src/{similarity,media-check}/` | – | do not exist yet; the guards of §7 know them | M5, M4 |

`takeInTurn(lists, limit)`: the first row of each list, then the second of each, and so on; within one turn the stages in alphabetical order (`integrity_band`, `quality_score`, `session_mirror`), then cut to `limit`. That is `order by rn, stage` of the old function. **If one or two of the three reads fail, the rows of the others are still sent and marked, and each failure is reported.** In code: `pendingStagesFor` goes on answering a plain list. It gets one more optional argument, `onListFailed(error)`, which `index.ts` connects to the `ErrorReporter`; only when **all** reads fail does it reject, as today. So `queue/handlers.ts`, `queue/sweep.ts` and their tests do not change, and `wiring.test.ts:89` still expects a rejection. Else a fault of the quality login would stop the recovery of lost mirrors, which today needs the mirror login only. Red test: "one failed list does not hold back the others, and is reported".

### 3.3 `services/api`
| File | Today | After | Owner |
| --- | --- | --- | --- |
| `src/modules/tests/package/core.ts` | `tests/package-v2.ts` | moved; asks the two parts; picks v2, v3 or v4 | bridge, changed by M4's lead on request |
| `src/modules/tests/package/v1.ts` | `tests/package.ts` | moved, unchanged | bridge |
| `src/modules/tests/package/integrity-part.ts` | lines 258-263 of `package-v2.ts` | `bridge/api/package-parts.ts.draft` | **M4** |
| `src/modules/tests/package/items-part.ts` | the voice lines 275-278 and 372-374 | same draft | **M5** |
| `src/modules/tests/publish.ts` | imports the two old paths | the new paths | **M5** |
| `src/modules/<module>/routes.inventory.ts` | one literal in `route-inventory.test.ts` | one list per module (§8) | the module's owner |
| `src/route-inventory.test.ts` | the literal | joins the lists; the forbidden words and the media test stay word for word | bridge |
| `src/app.ts` | – | unchanged | bridge |

The package bytes of a v2 or v3 test do not change by one byte: `publish.test.ts`, `publish-voice.test.ts` and `package.test.ts` compare hashes.

### 3.4 `apps/recruiter/src/reports`
`Cards.tsx` splits into `CardShell.tsx` (`CardShell`, `Waiting`; bridge), `QualityCard.tsx` (**M5**) and `IntegrityCard.tsx` (**M4**); `Cards.tsx` stays with three re-export lines (imported by `ReportPage.tsx`, `RuleTable.test.tsx`, `d1-guards.test.tsx`, `review/result-states.test.tsx`). The style sheet `Report.module.css` stays with M4; M5 puts new styles into `QualityCard.module.css`. Wave 2 changed the file: the quality card's state `not_scored` (text `NOT_SCORED_TEXT` from `common/result-states.ts`) goes with `QualityCard.tsx`, the integrity card's `not_ready` (`NO_RESULT_TEXT`) with `IntegrityCard.tsx`. `ReportPage.tsx` draws no card before the header has answered, and none for a candidate who withdrew: keep that.

`apps/recruiter/src/review/ResultsPage.tsx`, `QualityCell` (the M4 lead, in commit 10): the cases are put in the order withdrawal, `ready`, `not_scored`, and **everything else reads "Scoring..."**; today everything else reads `quality.score`. Nothing changes on the screen, but a state that M5 adds can then never be shown as a number, and M5's contract compiles without a change of this file. Test: "an unknown state shows no number".

### 3.5 Scripts, e2e, ADRs, root
| File | After | Owner |
| --- | --- | --- |
| `scripts/ensure-staging-resources.mjs` | `QUEUES` + `trace-integrity-dlq-staging`, `trace-integrity-staging`, `trace-scoring-dlq-staging`, `trace-scoring-staging` (each DLQ first); the comment "there is no quality or integrity queue" goes | bridge |
| `scripts/check-staging-secrets.mjs` | `ALLOW_LIST.jobs` + `BEDROCK_AWS_ACCESS_KEY_ID`, `BEDROCK_AWS_SECRET_ACCESS_KEY`, `FINGERPRINT_KEY` | bridge |
| `scripts/check-boundaries.mjs:516` | rule 14: `MOCK_GRADER_ALLOWED_FILE = 'workers/jobs/src/quality/register.ts'` | bridge |
| `scripts/lib/hyperdrive.mjs` | unchanged: no new login. (Spec §12.2 lists the file; there is nothing to change) | – |
| `scripts/test-concurrency-local.mjs` | runs `M4_SCENARIOS` and `M5_SCENARIOS` too. New `scripts/races/m4.mjs` and `scripts/races/m5.mjs` export `(helpers) => []`; the helpers are passed in, so nothing is imported in a circle | bridge; the two files M4, M5 |
| `e2e/playwright.config.ts` | `M3A_SPECS` also matches `m4-` and `m5-`, but not the measuring specs; new project `measure` (one worker, only with `E2E_MEASURE=1`) for `m4-capture-latency`, `m4-band-latency`, `m5-fast-score`. M3b added no project: the fake camera and microphone are launch arguments (`FAKE_MEDIA`, `support/fake-speech.ts`) of the config and of `localM3a`; M4's fake camera file is one more argument there (`--use-file-for-fake-video-capture`) | bridge |
| `docs/adr/README.md` | numbers reserved: 036 face detector and CSP, 037 frame-sequence clip and no VAD model (M4); 038 Bedrock signing (M5). `m6/spec` must start at 039 | bridge |
| `package.json`, `pnpm-lock.yaml`, `packages/{integrity-derive,capture,jpeg-check,scoring}/{package.json,tsconfig.json,vitest.config.ts,src/index.ts,src/index.test.ts}` | shells as `packages/item-delivery`, the dev dependency `@vitest/coverage-istanbul` (`catalog:`, ADR-043) included; `packages/capture` also has an empty `src/signals.ts` with the export `./signals` (P11); `workers/jobs` depends on `@trace/{integrity-derive,jpeg-check,scoring}`, `services/api` on `@trace/scoring`. **Not here:** `@mediapipe/tasks-vision` (its version is the answer of DC-M4-1) and `apps/candidate` → `@trace/capture` (its own guard pins the list): both M4 Wave 0 | shells: bridge; then the package's owner |

## 4. Database objects: `bridge/1_m4_bridge_enums.sql.draft`, `bridge/2_m4_bridge.sql.draft`
| Object | Today | After | Owner |
| --- | --- | --- | --- |
| `section_format` | `written, mcq, voice` | + `typing` | – |
| `item_versions.{follow_ups, typing_passage, typing_seconds, typing_benchmark}`, shape CHECKs | – | columns and CHECKs; no app role can write them until M5-b grants it | **M5** |
| `sections_typing_forward_only` | – | as `sections_voice_forward_only` | M5 |
| `session_items.assessable`, `responses.active_ms` | – | nullable; written by `trace_worker`, read by `trace_quality_worker` | writes M4, reads M5 |
| `session_items` grants | **already a column list** since `20261222110000_m3b_runtime.sql:93-97` | `trace_quality_worker` + `assessable`. **Not `attempt`:** M3b keeps it from this role by a rule 1 assertion (`rls_m3b_items_voice:1166`); M5-a asks for it by name (A5-31). Nothing to revoke (spec §12.2 asks for a revoke M3b has done) | – |
| `sessions.probe_answered` (B-9) | – | as above | writes M4, reads M5 |
| `ruleset_versions.integrity_bundle` (B-8) | – | nullable, `b1` or `b2` | **M4** |
| `test_versions.scoring_version` (B-17) | – | nullable; nobody writes it before M5-b | writes M5, reads both |
| `public.session_facts` + guard + policies | – | new, insert-only | table: bridge |
| `private.seed_org` | seeds policy, notices, rule table, rubric | policy and notices v1, v2; calls the two below | bridge |
| `private.seed_org_integrity` / `private.seed_org_quality` | – | rule table `d1-v1` / default rubric. **`seed_org_quality` may never name `quality.*`**, because `seed_org` reaches both (MT-5b); library-only rows are inserted by their migration | **M4** / **M5** |
| `private.sweep_pending` | one function, `20261222120000:2433` | dropped | – |
| `private.sweep_pending_mirror` / `_integrity` / `_scoring` | – | the same rules, one stage each | **M4** / **M4** / **M5** |
| a second list per side, later | – | not in the bridge. **Ruled by the supervisor, 2026-12-23.** It changes M4 spec §5.3 (one `sweep_pending_integrity` for both bundles) and M5 spec §5.1 (one `sweep_pending_scoring` for all versions). **How old and new tests share a sweep:** each `SweepSource` has a function of its own, with its own limit. `sweep_pending_integrity` and `sweep_pending_scoring` keep today's rules for old tests (`mirror`; from M4-c and M5-a on they leave the new ones out), and the `own` source reads a new `private.sweep_pending_integrity_b2` (M4-c) and `private.sweep_pending_scoring_m5` (M5-a). So neither starves the other, and no new stage name reaches `queue/sweep.ts`, which knows three | **M4** / **M5** |
| `private.sweep_mark`, `sweep_marks_stage_check` | `trace_worker`; 3 stages | + two roles, each its own side's stages; 12 stages | bridge |
| four policies of `idempotency_keys` | `scope = '<one>'` | `scope in (…)` of the side | bridge |
| `private.responses_guard` | text ⇔ `written` | text ⇔ `written` or `typing` | bridge |
| `private.test_versions_guard`, `test_versions_package_version_check`, `private.test_versions_snapshot_digest` | pins immutable; versions 1 to 3 | the notice pin may move in a draft under a marker; v4 for `b2`; a typing section needs `b2` | **M5** |
| `packages/db-types` | – | regenerated | each lead after its own migration; never merged by hand |

Order of locks: unchanged everywhere. `session_facts_guard` takes the invitation `FOR SHARE` through `withdrawn_under_lock`, as the score and band guards do.

## 5. Who calls what: today, after the bridge, after each switch
```
today and after the bridge
  edge ─▶ trace-session-mirror ─▶ mirror ─▶ quality.afterMirror ─▶ integrity.afterMirror ─▶ ack, or retry of the whole message
  cron ─▶ three lists, one row of each in turn ─▶ mirror.json ─▶ trace-session-mirror
after M5's switch (sessions with scoring_version m5-…)
  quality.afterMirror ─▶ sends scoring_fast (and probe_check when probeAnswered) ─▶ trace-scoring ─▶ … ─▶ scoring_final ─▶ notifyIntegrity
after M4's switch (sessions of bundle b2)
  integrity.afterMirror ─▶ sends media_check and integrity_band ─▶ trace-integrity
```
- **M5 first:** the band of an old-bundle session is computed in the mirror consumer without a quality card and waits as `awaiting_quality`, as today when a grader fails; `scoring_final` calls `notifyIntegrity`, and the bridge's handler finishes the card.
- **M4 first:** the quality card of a `b2` test without voice or typing comes in the mirror consumer (package 4 is taken by today's rule, section 3.2) before the integrity message is even sent; its handler finds it. A test with voice or typing waits for M5, as a voice test does today. `quality.afterMirror` does **not** call `notifyIntegrity` in the bridge: the integrity hook runs right after it.
- **Withdrawal:** both hooks ask `private.session_withdrawn` first, as today.

## 6. Queues, variables, secrets
| Name | Where | Value |
| --- | --- | --- |
| `trace-integrity-<env>`, DLQ `trace-integrity-dlq-<env>` | consumer | `max_batch_size` 10, `max_retries` 15 (the back-off of A-24 comes from the code) |
| `trace-scoring-<env>`, DLQ `trace-scoring-dlq-<env>` | consumer | `max_batch_size` 10, `max_retries` 15, `max_concurrency` 40 (reason below) |
| `INTEGRITY_QUEUE`, `SCORING_QUEUE` | producers | in `env.dev` and `env.staging` |
| `GRADER_KIND` | var | `mock` in dev and staging; `bedrock` only with both secrets, else the Worker refuses to grade (M5 §7) |
| `GRADER_RPM`, `GRADER_TPM` | vars | requests and quota tokens a minute, as `<pass 1 model>,<passes 2 and 3 model>`, for example `1330,1200`; `0,0` with the mock |
| `DRAFTER_RPM` | var | `10` |
| `SCORING_ORG_DAILY_CALLS` | var | `20000` |
| `BEDROCK_AWS_ACCESS_KEY_ID`, `BEDROCK_AWS_SECRET_ACCESS_KEY` | jobs secrets | founder, F-M5-7; absent until then |
| `FINGERPRINT_KEY` | jobs secret | 32 random bytes, base64; M4's similarity fails closed without it. The local value, made per run by `scripts/lib/e2e-local-secrets.mjs`, comes with Wave 0 (pre-flight P14); until then it is absent locally too |

**The token bucket without a new binding.** One Worker invocation may hold six outgoing connections, and invocations share no memory. The M5 spec asks for a bucket per model but names no place for it. Proposal: the quota is divided by `max_concurrency`, and each invocation keeps to its share (the messaging worker does the same with a share of one). 1,330 calls a minute at about 4 s each are 90 at a time, which 40 invocations with 3 calls each can hold. AT-M5-03 measures it; the number is then changed in this one file.

## 7. Guard tests: folders and words
| Guard | Change |
| --- | --- |
| `packages/config/eslint/boundaries.js` | `workspacePackages` and `elements` + the four packages. Category `quality` + `workers/jobs/src/{grading,transcribe}/**`; category `integrity` + `workers/jobs/src/{similarity,media-check}/**`; new category `candidate-app` (`apps/candidate/**`). Allowed: `scoring` → `shared`; `integrity-derive` → `shared`, `band-engine`; `capture` → `shared`; `jpeg-check` → nothing (the two radii of the guide oval are handed in as `params`, A4-24); quality files and `services/api` → `scoring`; integrity files → `band-engine`, `integrity-derive`, `jpeg-check`; `candidate-app` → `capture`. Refused by name: quality files → `band-engine`, `integrity-derive`, `jpeg-check`; integrity files → `scoring` (also inside `services/api`) |
| `packages/config/test/rule1-separation.test.ts` | denied, each way: `grading → integrity`, `transcribe → similarity`, `similarity → grading`, `media-check → quality`, `grading → @trace/integrity-derive`, `grading → @trace/jpeg-check`, `similarity → @trace/scoring`, `report-integrity → @trace/scoring`, `quality/register → queue/registry`, `integrity/register → queue/wiring`, `queue/registry → @trace/scoring`. Allowed: `grading → quality`, `similarity → integrity`, `media-check → @trace/jpeg-check`, `quality/register → @trace/shared/stage-registry`, `queue/registry → quality/register` and `→ integrity/register`, `bank → @trace/scoring` |
| `packages/config/test/never-build.test.ts` | `FORBIDDEN_WORDS` + `stress`, `sentiment`, `sentiments`, `mood`, `embedding`, `embeddings`, `landmark`, `landmarks`, `face template`, `voice template`, `biometric template`, `speaker identity`, `speaker name`, `speaker embedding`, `accent score`. Checked at the pinned commit: no source file has one of them today. `FORBIDDEN_PACKAGE` + `@mediapipe/(holistic\|pose\|hands\|selfie_segmentation)`, `.*(?:speaker-?(?:id\|recogn\|verif)).*`; `@mediapipe/tasks-vision` stays allowed, its imports are limited by a guard of M4 Wave 0 |
| Log hygiene | new `workers/jobs/src/queue/side-consumer.test.ts` proves it for both queues. Each side adds its own words in its own folder: a file under `quality/**` cannot import a neutral test helper |
| `scripts/test/check-boundaries.test.mjs:890-935` | rule 14 names the new file; `queue/wiring.ts` is now refused |

## 8. Route lists of the api
Each `routes.inventory.ts` is `export const ROUTES: readonly string[] = [ … ]`, with the entries of today's literal. The test joins them with `import.meta.glob('./modules/*/routes.inventory.ts', { eager: true })` and `GET /health`, refuses a route in two lists, and compares with the running app. It also pins the **names** of the modules that have a list, so a new module is still a change to this file.
| Owner | Module: routes |
| --- | --- |
| **M4** | `report-integrity`: `GET …/reports/:p/integrity` · `media`: `POST …/reports/:p/start-photo-link`, `ALL /media/:p` · `integrity-settings`: `GET`, `PUT …/tests/:p/integrity`; `GET`, `POST …/settings/integrity-locks`; `DELETE …/settings/integrity-locks/:p` |
| **M5** | `report-quality`: `GET …/reports/:p/quality` · `reports`: `GET …/tests/:p/results`, `GET …/reports/:p`, `GET …/review/reports` · `tests`: the five test routes of D1, `PUT …/tests/:p/draft`, `POST …/tests/:p/versions` · `templates`: the three · `bank`: the ten · `pools`: the six · `library`: the two · `imports`: the six · `ai-drafts`: the two |
| neither (frozen for both) | `assignments`, `invitations`, `outbox`, `members`, `drives` (with `drives/invitations.ts`), `slots`, `uploads`, `webhooks`, `accommodations`, `org-policies` |

M4 will add `GET …/reports/:p/integrity/timeline`; M5 the rubric routes (A5-9). Wave 2 added no api route; the list is that of `80f5eda1`.

## 9. Red tests to write first, by name
The four pgTAP files `rls_m4_{facts,bridge,bridge_sweep,bodies_live}` are **written**: `bridge/tests/`, put together by `bridge/assemble_tests.py`. Of the first three it is known that they are red without the migrations (section 13).
| Test file | Names |
| --- | --- |
| `supabase/tests/rls_m4_facts.test.sql` | "the scoring worker inserts a fact for a submitted session of its job org" · "not for another org, a running, suspended or withdrawn session" · "a value outside its kind's range is refused, per kind at both ends" · "an unknown source is refused" · "the same fact twice is one row, with no right to read" · "a corrected fact is a new source and a higher ordinal" · "the integrity worker reads, and cannot write" · "no other role reads or writes, per role" · "no update or delete, the owner included; the triggers refuse all three" · "no column name holds score, points, percent or grade" |
| `rls_m4_bridge_sweep.test.sql` | "the three lists together are the old list" on the rows of rls_m3a_sweep (the old body as `pg_temp.old_sweep_pending`) · "taken in turn they give its order, at limits 1, 2, 3, 50" · "each is executable by its own role only" · "no function reaches both schemas" · "the scoring role marks no integrity stage, and the other way round" · "trace_worker marks what it marked" |
| `rls_m4_bridge.test.sql` | "seed_org gives a new org the rows it gave" (hash per table) and "run again it changes nothing" · "a typing item needs its passage, time and benchmark, and no other kind has them" · "a typing item is never inline" · "follow-ups are 3 to 10 texts on a voice item only" · "authenticated writes none of the new item columns" · "nobody writes integrity_bundle" · "a draft's notice moves only under the marker" · "a published version's never" · "setting the marker as authenticated moves nothing" · "a typing answer is text" · "assessable, active_ms and probe_answered: written by the mirror, read by the scoring worker, denied to every app role and the integrity worker" · "b2 publishes as 4, b1 as before" · "a typing section without b2 is refused" · "each job scope by its own role" |
| `rls_m4_bodies_live.test.sql` | as `rls_m3b_bodies_live`, for `-- m4:` |
| `rls_roles_m4.test.sql`, `rls_roles_m5.test.sql` | the assertions of `rls_roles` lines 162, 163, 166 and the parts of 198 for `trace_integrity_worker` and `trace_worker` (M4), `trace_quality_worker` (M5), with the new rights. `rls_roles` keeps every other role |
| `packages/shared/src/stage-registry.test-d.ts` or a type test | "a registration of one side does not fit the other's context" |
| `session-facts.test.ts` | "kinds, ranges and sources are those of the migration" (reads the SQL file) |
| `session-position.test.ts` | "pool, inline and mixed tests" · "a retake has its first attempt's number" · "property: agrees with checkServedLayout for every accepted message" |
| `contracts-m4.test.ts`, `contracts-m5.test.ts` | "v4 without integrity is refused" · "v2 and v3 parse as before and refuse the new fields" · "a typing item only in a typing section" · "each queue message refuses an unknown key" · "a grade names item and pass, a final neither" |
| `workers/jobs/src/queue/side-consumer.test.ts` | "a message that does not parse is retried, never acknowledged" · "a throw is retried with the mirror's delays" · "again sends first, then acknowledges" · "a failed resend retries" · "one session's messages in order, different ones side by side up to the limit" · "logs ids and constants only" |
| `workers/jobs/src/queue/registry.test.ts` | "quality.afterMirror opens the quality login, integrity.afterMirror the integrity login" · "notifyIntegrity sends ids and the cause, nothing else" · "without a queue binding both fail closed" · "a transcript key outside its prefix never reaches the bucket" · "nor a delete outside media/<org>/<session>" |
| `workers/jobs/src/integrity/register.test.ts` | "integrity_band finishes an awaiting card from mirror.json" · "twice is once" · "a missing or foreign mirror.json is retried" · "a withdrawn message writes nothing" · "the jobs of M4 are refused until built" |
| `workers/jobs/src/quality/register.test.ts` | the three grader tests of `queue/wiring.test.ts` ("evidence and grader fail closed"), moved word for word · "a scoring message is refused until M5" |
| `workers/jobs/src/sweep/take-in-turn.test.ts` | "property: equals sorting by (rank, stage) and cutting" |
| `services/api/.../tests/package/parts.test.ts` | "the bytes of v1, v2 and v3 packages are the recorded ones" (hashes recorded at the pinned commit, before the split) |
| `packages/config/test/*` | the rows of §7 |

## 10. Behaviour stays: the existing tests that prove it
**Unchanged and green:** `queue/{consumer,sweep,handlers}.test.ts` (order, retries, marks, one integrity stage at a time), `mirror/{pipeline,pipeline-v2,handler,handler-v2,withdrawn,suspend-voice,diary,log-hygiene,scratch-ignored}.test.ts` (because `createStages` keeps its signature), `sweep/sweep.test.ts`, `quality/*.test.ts` and `integrity/*.test.ts` but for the lines below, `workers/jobs/db-test/stages-v2`, `services/api/src/modules/tests/{publish,publish-voice,package,versions}.test.ts`, E2E `d1-slice`, `m1-template-publish`, `m3a-*`, and every pgTAP file that the next table does not name (run, section 13). For TypeScript this list comes from reading; only the first `pnpm verify` of the bridge proves it.

**Changed by name, nothing weakened.** The pgTAP part is exact and has run: `bridge/change_old_tests.py` holds every replacement and stops when a text is not found.
| Test | Change | Why |
| --- | --- | --- |
| `rls_d1_sweep:347-479` | the rights, volatility, path and "cannot call it" lines are asked of each of the three (+ 26 assertions); the rest reads `pg_temp.sweep_pending(n)`, the three lists taken in turn | B-5 |
| `rls_m3a_sweep:837-964` | the same helper; result type and rights asked of each of the three (+ 4) | B-5 |
| `rls_m3a_sweep:908, 910` | "only `trace_worker` may call `sweep_mark`" becomes the three roles; the two scoring roles leave the list of the refused (`rls_m4_bridge_sweep` pins what each may mark) | B-6 |
| `rls_m3b_status:1184`, `rls_m3b_withdrawal:1288, 1309` | the helper | B-5 |
| `rls_d1_candidate_denied:167, 169`, `rls_m3a_candidate_denied:841` (+ 2), `rls_d1_invariants:181` | name the new functions | B-5 |
| `rls_m3b_bodies_live:18, 30` | `private.sweep_pending` leaves the list; `m3b_candidate:15` becomes 14 | B-5; the file asks for exactly this |
| `rls_m3a_sessions:830, 1047, 1048, 1051, 1052` | `probe_answered` joins the exact column lists: the table, read by the scoring worker, read, inserted and updated by the mirror | B-9 |
| `rls_m3b_items_voice:1163` | staff read all earlier columns **but one**, `assessable` (0 becomes 1) | M5-11: closed on purpose |
| `rls_m3b_sessions:1089` | the two scoring roles execute four functions of `private`, not two | B-5, B-6 |
| `rls_m3b_sessions:1103` | a fourth guard, `session_facts_guard`, asks the one locking helper | section 4 |
| `rls_roles:162, 163, 197, 198` (166 only moves with the split) | `session_facts` for the two scoring roles; `authenticated` and `trace_authoring_worker` + the two CHECK helpers; the new sweep functions. Then the split into `rls_roles_m4` and `rls_roles_m5` (§9) | §9 |
| `queue/wiring.test.ts:88-92` ("runs the sweep as the sweep stage") | three stages are opened, with no org | B-5 |
| `queue/wiring.test.ts:95-107` ("passes the limit … as a bound parameter") | `[[7]]` becomes `[[7], [7], [7]]` | B-5 |
| `queue/wiring.test.ts` "names exactly the three queues …", `stage-db.test.ts:44, 244`, `index.test.ts` | the two new kinds and stages | §6 |
| `packages/shared/src/contracts-candidate.test.ts` (two "carries no … answer" tests; found while building, 2026-12-24) | `[]` becomes `['probeAnswered']`, and the field is checked to be a boolean | B-9 |
| `quality/voice-pending.test.ts:9` | the import path of the moved layout check | B-11 |
| `db-test/{stages.db.test.ts:260, m3b-mirror.db.test.ts:120, progress.db.test.ts:500}` | read the three lists, each as its own role, through one helper in `db-test/` | B-5 |
| `scripts/test/{ensure-staging-resources,wrangler-bindings,check-boundaries,check-staging-secrets}.test.mjs` | the new names; in `wrangler-bindings` also: 15 retries on three queues instead of one, `max_concurrency` on two instead of one | §3.5, §6 |
| `services/api/src/route-inventory.test.ts` | reads the lists | §8 |

## 11. Commits, in this order (each green on its own, but for 5, red on purpose, and 6 without 7)
1. `test(m4): record package bytes and the sweep order before the bridge` (hashes and `old_sweep_pending`; green on today's code)
2. `refactor(shared): split the d1 contracts, move the layout check`
3. `build(m4): four empty packages, boundaries and guard words` (lockfile once)
4. `feat(shared): stage registry, session facts, positions, m4 and m5 messages, package v4`
5. `test(m4): bridge pgtap, red` with `.claude/allow-red`
6. `feat(m4): bridge migrations` (then `pnpm db:types`)
7. `refactor(jobs): the two registers, three sweeps taken in turn`
8. `feat(jobs): queues for scoring and integrity` (wrangler, `types:gen`, staging scripts)
9. `refactor(api): package builder in a core and two parts, route lists by module`
10. `refactor(recruiter): the two result cards in files of their own`
11. `test(m4): race files and e2e projects by milestone`; `docs(adr): reserve 036 to 038`
12. Full `pnpm verify`, Linux CI, then tell M5. Then, on its own: `fix(jobs): a retry delay for drafting and members` (B-14).

Between 6 and 7 the cron of the code calls a dropped function: commits 6 and 7 go to CI together. On staging the migration runs before the Workers are deployed, so for a few minutes the old Worker's sweep fails and reports it; the next minute after the deploy it runs. No session is lost by it: the sweep only repeats.

## 11a. After the first reviews (2026-12-24, fix round; findings BR-n in the reviews' list)
**The code wins over sections 3, 4, 6 and 9 and over the drafts here.** What a stream has to know:
- `QualityContext.evidence` is `AnswerFiles`: recordings and `probe.json` of the session it names, nothing else (rule 1). `transcripts.{put,get}` and `pictures.delete` take the ids first; the eraser knows the kinds of picture by name. **A new kind of file is one line in `queue/evidence.ts`, asked from the M4 lead.**
- `registerQuality` gets `QualityEnv`, seven settings by name, never the env: no bucket, queue, login or key of anything else. Another setting is one line in `queue/registry.ts`, asked from the M4 lead.
- Both contexts have `report(error)`: an error that ends nothing.
- `afterProgress(ids, { outcome, pictures })`: only pictures with a row, none of a candidate who withdrew; it can be called twice.
- A register that throws fails its own side alone (`SideRegisterError`), integrity's work after a progress message included. If quality ever gets such a hook, its stand-in in `registry.ts` needs it too.
- `sweep_mark`: `trace_worker` marks its three stages, a new stage only its own side. `scoring_version` freezes with its version.
- Both migrations set a lock timeout of 5 s and check that they run as one transaction.

**Left, with an owner:** an index for the two sweeps over submitted sessions (BR-DB-4: M4-c and M5-a measure with EXPLAIN on a filled scratch database) · `private.library_copy` copies a list of columns, so a library voice item loses `follow_ups` and a typing item fails its CHECK (M5, before the library can hold either; one test each) · a new refusal of `sectionProblem` needs `PackageV2Problem` in `core.ts` (M5 asks the M4 lead) · the split of `contracts-d1` is held by a comment, not by a guard (M4 lead, guards of Wave 0) · the four new columns of `item_versions` are not frozen in `item_versions_guard` yet; nobody may write them (M5-b, before the grant: A5-33).

## 12. Checked from both sides
| M4 needs | Where | M5 needs | Where |
| --- | --- | --- | --- |
| to run its jobs without touching `queue/**` | `integrity/register.ts` | the same | `quality/register.ts` |
| to keep `b1` sessions byte for byte | `afterMirror`, `storedMirror` | to keep old scoring versions | `afterMirror` |
| facts without a score | `session_facts`, SELECT only | to write a fact and wake the band | INSERT, `notifyIntegrity(ids, 'fact')` |
| to know that a quality card came | cause `quality`, `quality_cards.meets_cutoff` | to end a card when M4 is not merged | B-2 |
| a picture deleted after its row | `ctx.pictures` | transcripts in R2 | `ctx.transcripts` |
| to move the notice of a draft | marker in `test_versions_guard` | to own that guard | from commit 6 on |
| its fields in the package | `integrity-part.ts`, `PackageIntegrityV4` | its fields | `items-part.ts`, `typing`, `followUps` |
| to serve typing and follow-ups | `TestPackageV4.items` | authoring of both; the benchmark stays in the database | `item_versions` columns |
| – | – | time and "could be answered" per item | `active_ms`, `assessable`, on the mirror's served rows |
| – | – | the probe's text | `ProbeFileV1`, `probeAnswered`, `probe_answered` |

**What neither may do after the bridge:** M4 does not edit `quality/**`, `test_versions_guard`, `items-part.ts`; M5 does not edit `queue/**`, `wrangler.jsonc`, `mirror/**`, `integrity/**`. The full ownership table is in `ownership.md`.

## 13. Run on a scratch server, 2026-12-23
Server `m3b_api` (Postgres 17.11.0.004, the image of the local stack), through `m3b-wave0-drafts/scratch.mjs`. Base `94e1f6e4`; the two migrations made by `bridge/assemble.py`, the tests by `assemble_tests.py` and `change_old_tests.py`.
| Run | Result |
| --- | --- |
| Baseline, nothing changed | 85 files, 6,386 assertions pass, **1 fails** |
| `rls_m4_{facts,bridge,bridge_sweep}` without the migrations | red: they stop at `session_facts`, `seed_org_integrity`, `sweep_pending_mirror`. `rls_m4_bodies_live` was not run at the base |
| Both migrations on a fresh database | applied without an error |
| Whole set, first try | 5 files failed: 1 as in the baseline, 4 showed mistakes of the draft or of section 10, now corrected |
| Whole set with the corrected migrations, the four new files and the changes of section 10 | **89 files, 6,614 assertions pass, 1 fails: the one of the baseline** |

- **The one failure of the first runs is not ours:** MT-14 in `catalog_meta`. On this server the login `postgres` is a member of the worker roles; roles outlive a reset. It failed before anything was changed. **Condition (supervisor): the bridge counts as proven only when MT-14 is green too, on a clean database and in Linux CI.**
- **Found by the run:** (1) `revoke … truncate … from postgres` on `session_facts` made `truncate consents cascade` end in a permission error (`rls_d1_consents:702, 706`): the owner keeps TRUNCATE and the trigger refuses it. (2) The right to read `attempt` and `retake_of` broke a rule 1 assertion of M3b: out of the bridge. (3) The assertions named above for `rls_m3a_sessions`, `rls_m3b_items_voice` and `rls_m3b_sessions`.
- **Proved:** `insert … on conflict do nothing` without a target works for a role without SELECT under RLS; with a named target or `returning` it is refused.
- `tests/seed_hash.txt` was taken at the unchanged base, twice with the same result, before the migrations were applied.
- **Third run, same day, on `c24ed2f5`, after `scratch.mjs base api` made the server new:**
  | Run | Result |
  | --- | --- |
  | Baseline of `c24ed2f5` | 85 files, **6,387 assertions pass, 0 fail; MT-14 is green** |
  | Both migrations, the four new files, the by-name changes of section 10 | 89 files, **6,616 assertions pass, 0 fail; MT-14 is green** |

  `supabase/**` is the same in `94e1f6e4` and `c24ed2f5`, so are the migrations made by `assemble.py`. After two full runs `postgres` still has only the admin option on the worker roles, so no test of ours leaves a right behind; the old fault of that server came from something else. Of the supervisor's condition, the clean database is met; **Linux CI is left.** `base` prints `schema "private" does not exist` twice: two triggers of the copied `auth` schema, which the migrations then create.
- **Short second run, same day** (documents of `9ba61cf4` with the one change below; the migrations are byte for byte those of the first run): `rls_m4_bridge` 61 of 61, `rls_m4_bridge_sweep` 73 of 73. Changed since the first run: "a typing item is never inline" uses a real typing section and names its constraint (before, it could pass for another reason), and a new line says that nobody writes `scoring_version`. **Proof that it fails for the right reason:** with `item_versions_typing_bank` dropped in the scratch database the inline item is stored (`OK 1`), and this test alone fails, 60 of 61. The full set was not run a second time. The server is back at the pin.
- **Fourth run, same day, on `80f5eda1` (M3b's Wave 3 closed), after `scratch.mjs base api` made the server new. This is the one that counts now:**
  | Run | Result |
  | --- | --- |
  | Baseline of `80f5eda1` | 85 files, **6,389 assertions pass, 0 fail; MT-14 is green** |
  | Both migrations (`20261224100000`, `20261224110000`), the four new files, the by-name changes of section 10 | 89 files, **6,618 assertions pass, 0 fail; MT-14 is green** |

  `catalog_meta` 158 of 158, `rls_m4_facts` 58, `rls_m4_bridge` 61, `rls_m4_bridge_sweep` 73, `rls_m4_bodies_live` 5. Both sets are two assertions larger than at `c24ed2f5`: M3b's own. The documents changed after this run, no migration and no test draft did.
- **Not run:** `db-test/**`, the concurrency races, `pnpm db:types`, the Workers and api tests.
- `rls-min-count` and `plan(n)`: the drafts count by `no_plan()`; the lead writes the numbers in (facts 58, bridge 61, bridge_sweep 73, bodies_live 5).
