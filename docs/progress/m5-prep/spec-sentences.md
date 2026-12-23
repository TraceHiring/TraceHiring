# M5: sentences of the spec that the rulings replace

For the M5 BUILD lead: **apply this list to the spec in your first commit** (`docs(specs): m5 rulings of the prep`), then delete nothing here. All rulings: supervisor, 2026-12-23. Base: M5 spec `8f0ed7b`. Each quoted text occurs exactly once in that file (checked by script). Founder answers of 2026-12-23: see the head of `departures.md`; the rows of §14 without an answer of their own keep their defaults.

## 1. Replace
| # | Where | The spec says | Write instead | Ruling |
| --- | --- | --- | --- | --- |
| 1 | §1.4 M5-13 | **Voice item score = content rubric on the transcript.** | Same, and: a voice item needs a rubric before it is approved and published (migration M5-b); older voice items without one stay as they are and cannot be published again. | A5-1 |
| 2 | §1.4 M5-12 | the newest attempt with `complete = true`; if none, the newest attempt with at least 5 s of audio, labelled. | Same, chosen after the settle window. `complete` means that every piece arrived; after an interruption two attempts can be complete, and the newest counts. | A5-6; M3b W1-13, W1-19, W1-20 |
| 3 | §1.4 M5-19 | Before storing, a check refuses words about authorship, | Before storing, the pure function `checkReason(text, rubricExamples)` of `packages/scoring`, which M6 uses too, refuses words about authorship, | A5-32 |
| 4 | §1.4 M5-22 | Checked in the database by `private.notice_covers(session, purpose)`. | Checked in the database by `private.notice_covers(session, purpose)`. It also knows the purpose `staff_listening`, which M6 asks before a voice answer is played: true only for a notice version that says that assigned people of the hiring team can listen, so for `notice-v3` and not for v1 or v2. | A5-36; M6 |
| 5 | §3 step 1 | The mirror stage commits a final session **[bridge]** and enqueues `scoring_fast`. | The mirror stage commits a final session; the hook `quality.afterMirror` sends `scoring_fast` for tests with `m5-scoring-v1` and runs today's stage for older ones. | A5-17, B-1 |
| 6 | §3 step 6 | (started by the mirror stage when `probe.json` holds an answer) | (sent by `quality.afterMirror` when the mirror says that the probe was answered; the sweep finds a lost one through `sessions.probe_answered`) | A5-18, B-9 |
| 7 | §4.1 | older versions keep `d1-scoring-v1` or `m1-scoring-v1` with their rules unchanged: | older versions keep `d1-scoring-v1` or `m1-scoring-v1` with their rules unchanged, today's check of the criteria included: | A5-2, A5-7, A5-29 |
| 8 | §8 E19 | Its pinned scoring version; written answers by the config bound to the test version | Its pinned scoring version; written answers by the config bound to the test version. An old test with voice has none and stays without a result ("not scored yet") | A5-2, A5-29 |
| 9 | §6, heading | created empty by the bridge) | created by the bridge with `ScoringQueueMessage` only) | bridge section 3.1 |
| 10 | §10 | a daily job reads both settings and stops the lane if they moved. | an ops script that the founder runs before the first real call reads both settings; a scheduled check comes with real candidates (M8). | A5-26 |
| 11 | §4.8 | a token bucket per model from vars `GRADER_RPM`, `GRADER_TPM`; | a fixed share per invocation (quota ÷ `max_concurrency`) of `GRADER_RPM` and `GRADER_TPM` per model; | A5-16 |
| 12 | §4.8 | a daily call budget per org (default 20,000, raised for booked drives); an alarm at 80 % of the daily spend limit. | a daily call budget per org (default 20,000, raised for booked drives), counted from the org's `grader_runs` of the Indian day; an alarm at 80 % of `SCORING_DAILY_SPEND_LIMIT_INR` (0 = none). Both numbers get a line in the M8 runbook. | A5-15 |
| 13 | §5.1 M5-a | and covers old scoring versions; it replaces the bridge's version of the same function) | and lists only versions with a `scoring_version`: its name is `private.sweep_pending_scoring_m5`. `private.sweep_pending_scoring` keeps today's rules for tests without one and leaves out voice and typing). A session whose test version has a voice section and no `scoring_version`, or one older than `m5-scoring-v1`, is never scored and never listed by `sweep_pending_scoring`. **Also in M5-a:** a default rubric that can be graded, for new and existing orgs | bridge section 4, A5-34, A5-8 |
| 14 | §5.1 M5-b | templates v3 with typing available; | templates `bpo_voice` 3 and `customer_support` 2 with typing available; the four typing and follow-up columns join the frozen content in `item_versions_guard`, above their grants; `results_page` with `partial`; | A5-11, A5-33, A5-28 |
| 15 | §5.2 `test_versions` | `text null` (null = the old rule by package version), frozen at publish. | `text null` (null = the old rule by package version), frozen at publish. The column comes with the bridge; M5-b pins it. | B-17, A5-4 |
| 16 | §5.2 `rubric_versions` | A published test needs approved rubrics. | A published test needs approved rubrics for its pool questions. The rubric of an inline question counts as written by the org and is checked for forbidden words; the publish guard refuses it when it is a seeded draft or has the same content as one. Whether a version uses an org-written rubric is stored with the version at publish and frozen; its results are "not calibrated" wherever the score is shown. | A5-35 |
| 17 | §5.2 read rights | `session_items (assessable, attempt, retake_of)`, | `session_items (assessable, attempt)` (`attempt` from M5-a on; never `retake_of` or `retake_reason`), | A5-31 |
| 18 | §11.2 | The retry delay of the authoring and admin queues (M1-REV-5) is a bridge change in `wrangler.jsonc`. | The retry delay of the authoring and admin queues (M1-REV-5) is a commit of its own by the M4 lead, right after the bridge. | B-14 |
| 19 | §11.2 | M4 owns the candidate app, the edge, the mirror and sweep, the integrity side and `authoring/`. | Same; the typing choice in the section editor is work of M4's stream S6. | A5-12 |

## 2. Add
| # | Where | Text | Ruling |
| --- | --- | --- | --- |
| 20 | §2 and §5.2 `rubric_versions` | Api routes and screens for rubrics: list, create, read, change a draft, `review {approve}`. | A5-9 |
| 21 | §7 "fails at start" | A Worker has no start: the registry throws a constant error for every scoring message, and the deploy check refuses half a configuration. | A5-25 |
| 22 | §1.4, new row | A test with a typing section can be published only from M4's Wave 0 on (`b2`, notice v3). | B-7 |
