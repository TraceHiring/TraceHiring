# M8 register, collected rows B: M1 and M2

> Collected on 2026-12-23 by a read-only helper and read by the M8 spec chat. Working paper: owner and decision are in `specs/m8-register.md`.
> Rows are written neutrally, because the repo is public. Text only; nothing was run.

Collected 2026-12-23, read-only. No build, test, database or network command was run. 93 rows.
Rule: every postponed check must pass by M8 unless its own plan line places it later (build-order rule 6).

**Short names of the sources** (folder `m3b/docs` of the extracted copies unless stated):
M1S = `milestones/M1-summary.md` · M2S = `milestones/M2-summary.md` · M1R = `reviews/M1.md` · M2R = `reviews/M2.md` · M1W2, M1W3, M1B5 = `reviews/M1-wave2-first-reviews.md`, `-wave3-first-reviews.md`, `M1-build5-reviews.md` · M1SPEC = `specs/m1-test-authoring.md` · M2SPEC = `specs/m2-scheduling-invites.md` · BO = `build-order.md` · PC = `plan-conflicts.md` · BN = `m1i/docs/build-notes.md` · FQ = `m1i/docs/progress/FOUNDER-QUEUE.md` · SP2 = `m1i/docs/progress/SPEC-M1-M2.md` · AUD = `audit/2026-11-28-full-audit.md` (partial audit; single reader unless "confirmed").

"Checked in code" means read with `git grep` / `git show` on `m3b/integration` `9e9bfa93` (2026-12-23), nothing executed.
"M3a silent" means: no hit for the item in the M3a spec, the M3a review, the M3a summary, the M3a and M3b progress files or the M3b spec.

## 1. Rows
| id-suggestion | source milestone | what must be proved | how | who | needs | waits for | evidence that closes it | owner named by the source | source | status verified |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M1-01 | M1 | Real recruiters can publish a test from a template quickly (ABH-5: "5 recruiters each publish a test from a template in a median of ≤5 min"). | Timed session with 5 people who did not build the product, same start and end points as AT-M1-01 (sign-in → published) | founder + 5 outside recruiters | staging with the current build, 5 accounts, library or seeded items | staging deploy; library content (M1-05) for a fair run | a table with 5 times, the median, date, commit | M8 ("≤ M8", Q21) | M1S §5 row 1; M1SPEC §13; BN Q21 | open; proxy AT-M1-01 171 s with a modelled pace |
| M1-02 | M1 | At least 40% of the quant items in the library vary per candidate (ABH-7). | `GET …/bank/stats` share metric on the real library | outside item writers, Claude runs the metric | item library (ABH-84) | library delivery | metric output ≥ 0.40 on the beta library | M8 ("≤ M8") | M1S §5 row 2; M1SPEC §13 | open; mechanism AT-M1-04/05/06 green |
| M1-03 | M1 | The measured difficulty of a variant stays within ±0.1 of its parent item (ABH-7). | Item statistics on real responses | Claude | response data (thousands of answers) | calibration after real use | item-stat report per parent and variant | M10 if the founder confirms Q58, otherwise M8 | M1S §5 row 3; M1SPEC §13, OPEN-M1-3; BO rule 6; BN Q58 | open; **Q58 is still unanswered** ("proposed exception, pending founder confirmation"); cannot be met at M8, because it needs data from after M8 |
| M1-04 | M1 | A scheduled drive refuses a test whose pool is below 10 times the draw (ABH-10). | pgTAP on the drives guard | Claude | — | M2 | AT-M2-14 green | M2 | M1S §5 row 4; M1SPEC §13 | **done** in M2: M2S §3 last ABH-10 row, §4 AT 14 (`rls_m2_drives`) |
| M1-05 | M1 | Every library item was reviewed by an expert who is not its author, tagged by skill and difficulty (ABH-6). | Content delivery plus a query: approved rows with `reviewed_by`, `key_reviewed_by` ≠ `created_by`, skill, difficulty | outside person (writers and reviewers), founder hires | ABH-84 people and budget; about 600 items for BPO Voice and Customer Support | ABH-84 | count per role and skill, 0 rows that miss a reviewer | M8 ("≤ M8") | M1S §5 row 5; M1SPEC §13; PC #13 | open; the library is empty (synthetic placeholders only, R5-28) |
| M1-06 | M1 | AI drafting works with the real model behind the `LlmDrafter` interface. | Adapter contract tests, then a run on Bedrock with review of the drafts | Claude; founder for access | ABH-87 (Bedrock India access, quota), AWS key | M5 | adapter tests and one recorded real drafting job | M5 | M1S §5 row 6; M1SPEC §13, R5-3 | open; **M5 accepts it** (m5-scoring.md:44, :237, AT-M5-22) |
| M1-07 | M1 | PostgREST calls an invoker function with the caller's JWT on hosted Supabase (DC-M1-1, `trace-dev` half). | Run `scripts/test-auth-local.mjs` step 5 against the hosted project | Claude, founder go-ahead | staging or dev project | staging go-ahead | recorded result in M1SPEC §8 | founder item "M1 staging" (no milestone named) | M1S §5 row 7, §0 G8; M1SPEC §8 | open; local half PASS |
| M1-08 | M1 | The import worker runs in the built recruiter app under its real CSP (DC-M1-2). | Import one `.xlsx` and one `.docx` in the deployed app; check for CSP violations | Claude | deployed recruiter app | staging deploy | recorded result | nobody | M1S §0 G8 ("no recorded result, indirect: AT-M1-10"); M1SPEC §8 | open; only indirect evidence (xlsx path in AT-M1-10) |
| M1-09 | M1 | A 5,000-item test package loads from R2 in under 200 ms at section start (DC-M1-3). | Measure in a deployed Durable Object with real R2 | Claude | staging | staging deploy | p50/p95 figure in M1SPEC §8 or the load-test report | nobody | M1S §0 G8 ("the <200 ms from R2 figure is not measured"); M1SPEC §8 | open; store/draw/serve of ~5 MB proven locally |
| M1-10 | M1 | Import batches and variant generation stay inside the Workers CPU limit (DC-M1-4). | CPU per invocation on staging | Claude | Workers Paid (OPEN-8a) | founder answer on Workers Paid | CPU figures per route | founder ("a failure is a founder gate") | M1S §5 row 7, §8; M1SPEC §8, OPEN-M1-4 | open; no local figure was recorded either, although §8 says "measured locally and recorded" |
| M1-11 | M1 | Member invitation creates the sign-in user from the jobs Worker on staging (DC-M1-5). | Invite one synthetic member on staging and accept | Claude + founder (secrets) | `MEMBER_INVITE_PEPPER` (≥ 32 bytes, api and jobs), `SUPABASE_SECRET_KEY_JOBS`, **`SUPABASE_URL` for the jobs Worker** | staging go-ahead | one provisioned membership, log line `members.invite_provisioned` | founder item "M1 staging" | M1S §5 row 7; M1SPEC §8, R5-61 h; FQ 2026-10-23; AUD A-023 | open. FQ asks for two secrets only; the jobs deploy step passes no `SUPABASE_URL` (checked on `m3b/integration` `9e9bfa93`, ci.yml "Deploy the jobs Worker"), so it cannot pass today |
| M1-12 | M1 | The authoring and admin logins reach staging Postgres through Hyperdrive (DC-M1-6). | One drafting job and one invite job on staging | Claude | ids committed | staging deploy | jobs finish; no `stage_db_unavailable` | founder item "M1 staging" | M1S §5 row 7; M1SPEC §8 | partly done: nine configs exist, ids on `main` (FQ 2026-12-23; `40f6d362`); no run through these two logins is recorded |
| M1-13 | M1 | 500 items with images import in under 5 minutes on staging (AT-M1-10 staging half). | `m1-import-500.spec.ts` against staging | Claude | staging, probably Workers Paid | staging go-ahead | `m1-at10.json` from staging | founder item "M1 staging" | M1S §3, §5 row 7; M1SPEC §8 | open; local Linux 11.7 s against 300 s |
| M1-14 | M1 | The conditional write of the test package to real R2 behaves as the test fake assumes when the object is missing. | Two publishers at once against staging R2 (`uploadedBefore` / `onlyIf`) | Claude | staging R2 | staging go-ahead | recorded result | same staging dispatch (no milestone named) | M1S §5 row 8; M1W2 "A2b fix round 1" Low 2 | open |
| M1-15 | M1 | The from-template flow works end to end with real library content. | Browser E2E on staging with seeded library items | Claude | seeded library items on staging | library content or a seed; staging | green E2E with library copies made | "Staging E2E with seeded library content" (no milestone named) | M1S §5 row 9, §0 G4; M1SPEC §8 "Known limits"; M1B5 2d | open; the timed proxy never exercises the copy path |
| M1-16 | M1 | The largest from-template call finishes inside the 8 s statement timeout. | Call with 2,000 ids on staging | Claude | staging | staging go-ahead | time recorded | staging dispatch (no milestone named) | M1S §5 row 20c; M1B5 "DB 2 measurement" | open; local 2.6 s for 1,200 copies + 2,000 pool items |
| M1-17 | M1 | The library rate limiter is really active on staging. | Exceed 60 calls in 60 s | Claude | staging | staging deploy | 429 observed | "the next staging dispatch" | M1W2 "Lead migrations M1-k → M1-l" Info 3; ADR-032 | open, no result found |
| M1-18 | M1 | An uploaded Word or Excel file is read the same way by Trace and by Office (reader hardening). | Strict directory parsing, crafted-file corpus, Opus security review | Claude | start from `m1/a5a-fix-4` `b67f73c` | "before real candidate data" | merged fix, corpus tests, review PASS | M8 (founder answer (b), 2026-10-23) | M1S §5 row 10; FQ 2026-10-23; ADR-033 | open; the three fix branches are unmerged |
| M1-19 | M1 | The hand-over between two sections cannot hold a candidate for up to ~127 s on a hung network. | Total time budget in the app and a test; or an accepted figure | Claude | — | — | test or decision row | "M1 REVIEW" (the review did not take it up) | M1S §5 row 11; M1W3 "A7 fix round 2"; M1B5 2e | open, unowned |
| M1-20 | M1 | A server wait time (`Retry-After`) is capped on every retry path of the candidate app. | Unit tests for the outbox 429 and item-GET 429 paths | Claude | — | — | capped values tested | "M1 REVIEW" (not taken up) | M1S §5 row 11; M1W3 | **done** in the code of `m3b/integration` `9e9bfa93`: `buffer/retry-after.ts` caps at 60 s and `outbox.ts:645`, `Test.tsx:734` and `media.ts:74` use it; no document says so |
| M1-21 | M1 | An integrity-settings save with an invalid body and a stale version writes nothing. | One api test | Claude | — | — | test green | "M1 REVIEW" (not taken up) | M1S §5 row 11; M1W3 "A5d fix round 2" | open, unowned (Info) |
| M1-22 | M1 | The item draw uses its own stored random value. | Random per-session salt in the draw seed, stored for replay | Claude | — | M8 | edge test: same ids, different salt → different draw; replay still works | M8 | M1S §5 row 12; M1SPEC R5-59 f | open |
| M1-23 | M1 | The publish digest notices a change of section settings (draw count, navigation, time limits). | Extend the digest; pgTAP race case | Claude | — | — | test: a setting changed between build and publish is refused | "M1 REVIEW" (not taken up) | M1S §5 row 13; M1SPEC R5-60 f; M1W2 M1-e no. 5 | open, unowned |
| M1-24 | M1 | The duplicate check of AI drafts stays fast on a large bank, and one job is never drafted twice at once. | Indexed stem hash; lease on the job | Claude | — | before the real drafter | query plan and two-isolate test | "M1 REVIEW" (not taken up) | M1S §5 row 14; M1SPEC R5-61 h | open; M5 takes "draft idempotency key (A-071)", not the hash or the lease by name |
| M1-25 | M1 | An import that a recruiter leaves open is closed after a while; an old pool can be archived. | Sweep, `open → failed` route, archive route | Claude | — | — | tests | "M1 REVIEW / later" | M1S §5 row 15; M1SPEC R5-64 k | open, unowned; no receiving spec mentions it |
| M1-26 | M1 | AI drafting has a rate limit and item images have a cap per job. | api tests | Claude | — | before ABH-87 | tests green | M5 ("before ABH-87 lands") | M1S §5 row 16; M1W2 A2a notes | open; **M5 accepts** the draft rate and image cap (m5-scoring.md:324) |
| M1-27 | M1 | Item images are checked beyond the header and the hash/variant checks hold for direct database calls too. | Decode or strip metadata; decide on the advisory checks in the invoker RPCs | Claude | — | before real recruiter content | tests or a decision row | M5 (same summary row) | M1S §5 row 16; M1W2 A2a notes; AUD A-077 | handed over, receiver silent on these two parts |
| M1-28 | M1 | Failed member-invite messages do not keep a plaintext address in a dead-letter queue. | Dead-letter consumer that stores no body | Claude | — | M7 | `nightly/dead-letters.test.ts` | M7 retention | M1S §5 row 17; M1W2 A3b note; AUD A-106 | open; **M7 accepts it** (m7-compliance.md:191, AT-M7-22) |
| M1-29 | M1 | The database itself checks that a named preset carries exactly the preset's values. | CHECK or trigger plus 23 fixtures rewritten | Claude | — | — | pgTAP denied case | "M1 REVIEW" (not taken up) | M1S §5 row 20a; M1B5 SEC 1 | open, unowned; the api refuses it on every path |
| M1-30 | M1 | A direct section write that reads settings without a lock cannot be published in a wrong state. | — | Claude | — | — | existing publish refusal test | accepted | M1S §5 row 20b; M1B5 N1 | accepted by design (fails closed at publish) |
| M1-31 | M1 | Recruiter decisions Q-M1-1 (logged paste never raises the band) and Q-M1-4 (weighted draw instead of "lowest exposure first") are confirmed. | Founder answer in chat | founder | — | was "before M1 CLOSE" | answer in FQ "Resolved" | founder | M1S §5 row 21, §8; M1SPEC §14; SP2 §2; FQ 2026-10-19 | open; M1 closed with the defaults; M4 builds on Q-M1-1's default (m4 spec:336) |
| M1-32 | M1 | The consent notice lists exactly what the test's settings record (Q-M1-2). | Notice rendered per ruleset | Claude | — | M3b | AT-M3b-12 | M3b | M1S §5 row 21; SP2 Q-M1-2 | built in M3b (m3b spec B-3, §4.2, W0 text at :249; HANDOFF-M3B: Waves 0-3 closed); M3b review still to come |
| M1-33 | M1 | Option ids are separate for each session (M1-REV-3, Medium). | Test with two sessions | Claude | — | M10 (ABH-39) | test green | M10 | M1R M1-REV-3; M1S §5 row 22; M1SPEC R5-72 f | open; placed after M8 without being one of the exceptions in BO rule 6 (see contradictions) |
| M1-34 | M1 | The carried column-right fix of M1-REV-4 is in. | Revoke the column grants; pgTAP | Claude | — | before ABH-87 | `rls_m5_carried` | M5 | M1R M1-REV-4; M1S §5 row 23 | open; **M5 accepts it** (m5-scoring.md:44, :197, :324) |
| M1-35 | M1 | A drafting job never stays "running" for ever; authoring and admin queues wait before a retry (M1-REV-5). | Sweep of old running jobs; `retry_delay`; db-test | Claude | — | with ABH-87 | db-test, wrangler pin | M5 | M1R M1-REV-5; M1S §5 row 24; AUD A-105 | open; **M5 accepts it** (:44, :292, :324); no `retry_delay` in `workers/jobs/wrangler.jsonc` today |
| M1-36 | M1 | The daily limit of library copies holds when a retire and a copy run together; copies do not grow without bound. | Two-connection test, then the fix | Claude | — | M5 | `test-concurrency-local.mjs` scenario | M5 | M1R "M1 FIX"; M1S §5 row 25 | cap race: **M5 accepts it** (:324). Copy growth (up to 2,000 rows per org per day, storage and retention): handed over, receiver silent |
| M1-37 | M1 | A member invitation that fails leaves no sign-in user with the person's address behind. | Trim and check the name before the Auth call; clean-up on failure; test | Claude | — | before real members are invited | test: refused invite leaves no `auth.users` row | nobody (audit only) | AUD A-022 (second reader: partly confirmed, Medium); m1 R5-62 a | open; no spec M4-M7 names A-022 |
| M1-38 | M1 | A failing staging browser test never writes a password into the report (failing-on-purpose fixture, D1-SEC-3 d). | Fixture spec that fails on purpose; scan the report | Claude | — | was M1 BUILD 4 | fixture and scan green | nobody (was "Lead, BUILD 4") | M1S §0 G9; M1SPEC §1.5 | open; part (c) looks covered by `scripts/test/e2e-playwright-config.test.mjs`; no fixture for (d) was found |
| M1-39 | M1 | The local E2E never picks another candidate's code, and the staging deploy race does not flake. | Switch `nextOtp` to `newOtp`; watch several staging dispatches | Claude | staging dispatches | — | no `nextOtp` caller; note "no flake seen" | nobody (was "Lead, BUILD 4") | M1S §0 G9; M1SPEC §1.5 last two rows | open; `candidate-store.spec.ts:327, 527, 563` still call `nextOtp` (`9e9bfa93`); test-only risk |
| M1-40 | M1 | Four product defaults of M1 are confirmed: coverage when focus signals are off, re-delivered D1 band jobs, the lab-mode line, rubric for written drafts, rows kept after an import cancel. | Founder answers | founder | — | — | rows moved to FQ "Resolved" | founder | M1S §8; FQ 2026-10-23 (five rows) | open; defaults built. The re-delivered D1 jobs (rule 3) concern staging data only |
| M1-41 | M1 | The Answer Quality cutoff is set where the plan says (at triage), and signals beyond D1 are ruled validated or not. | Founder ruling; M6 build | founder + Claude | — | M6 / M4 | M6 AT, FQ row resolved | founder (FQ rec. 2 and 5) | M1S §8 last row; M1SPEC §6.8; FQ 2026-10-15 | cutoff: taken by M6 (m6 spec M6-2: "The recruiter sets the cutoff at triage"), FQ row still open; signals: M4 |
| M1-42 | M1 | The known High on the start photo (A-001, rule 6), open on `main` when M1 closed, is fixed. | Forward migration, pgTAP, api test, E2E | Claude | — | M4, "before any real candidate" | M4-32 tests | M4 | M1S §9; M2S §10; FQ 2026-12-05 | open on every branch; accepted by M4 (spec row M4-32). Origin D1, listed here because the M1 and M2 close records carry it |
| M1-43 | M1 | A candidate cannot take over another candidate's stored test in the same browser tab (W2-17, rule 5). | E2E on two candidates in one tab | Claude | — | M3a merge | `m3a-links.spec.ts` | M3a | M1S §9; M1R CLOSE | **done**: fixed in M3a, on `main` with `0c1c157`; follow-up M3A-REV-21 is an M3b item |
| M2-01 | M2 | 20,000 candidates start within 60 s with no code (OTP) load in the start minute (ABH-14). | M8 load test: ~2 × 20k Postgres writes in the start minute, plus the lobby burst on the link routes | Claude; founder for cost | Workers Paid, Supabase compute, load generator, budget | M8 | load-test report against plan §12 | M8 | M2S §5 row 1; M2SPEC §13, R5-63/66 | open |
| M2-02 | M2 | Invites reach real recipients at the needed rate through SES with production access (ABH-13). | 2,000 messages at the granted rate (simulator addresses), then one small real send | founder (F-5), Claude | SES production access, granted rate of at least about 3.4 messages/s (2,000 in 10 min) | SES approval by AWS | quota screenshot, run record | M8 | M2S §5 row 2; M2SPEC §13; FQ F-5 | open; F-5 "**not yet requested**" |
| M2-03 | M2 | 2,000 invites go out in under 10 minutes on the staging plan (CPU, Queue operations). | AT-M2-01 on staging with load-sim or simulator | Claude | Workers Paid (batch 50 needs more than the Free plan's 50 subrequests and 10 ms CPU) | OPEN-8a | `m2-at01.json` from staging | M8 (Q21) | M2S §5 row 3, G2; M2SPEC §13, DC-M2-3, DC-M2-5; L11/N-1 | open; local Linux 377 s |
| M2-04 | M2 | Trace can send to SES and wrap keys with KMS from a Worker on staging (DC-M2-1). | SigV4 `SendEmail`, `GenerateDataKey`, `Decrypt` from the deployed Worker | Claude + founder | F-2 (AWS key pair), F-3 (IAM scope), `KMS_KEY_ARN`, `SES_FROM_ADDRESS` | staging go-ahead | recorded result in M2SPEC §8 | M2 staging dispatch, "at the latest M8" | M2S §5 row 4; M2SPEC DC-M2-1 | open; until then staging refuses to wrap contact keys, so by inference no drive invitation with contacts can be stored on staging |
| M2-05 | M2 | Delivery, bounce and complaint events come back from SES to the right invitation (DC-M2-2). | SNS subscription confirmed; mailbox-simulator round trip for delivery, bounce, complaint | Claude + founder | F-4 (configuration set, topic), `SES_SNS_TOPIC_ARN`, topic attribute `SignatureVersion=2` | staging go-ahead | three events matched in `message_events` | M2 staging dispatch, "at the latest M8" | M2S §5 row 4; M2SPEC DC-M2-2; M2R "Not verified" | open; without `SignatureVersion=2` "every event gets a 403" |
| M2-06 | M2 | The SES smoke test exists and passes (AT-M2-12). | Build the staging smoke route in `workers/jobs` and a `workflow_dispatch` input, then run it | Claude | F-2 to F-4, `JOBS_SMOKE_TOKEN`, `SES_TEST_RECIPIENT_HMAC_KEY` | staging go-ahead | green dispatch | M2 staging dispatch, "at the latest M8" | M2S §4 AT 12 ("not built"), §5 row 4; M2SPEC AT-M2-12 | open; **the route is not written**: only the secret names exist (`check-staging-secrets.mjs`, `queue/env.ts`) |
| M2-07 | M2 | The messaging login reaches staging Postgres through Hyperdrive and claims messages. | One claim tick on staging | Claude | id committed | staging deploy | cron log without `stage_db_unavailable` | M2 staging dispatch / founder | M2S §5 row 15, §8; M2SPEC OPEN-M2-2 | partly done: config and id exist (FQ 2026-12-23, `40f6d362`); no run recorded |
| M2-08 | M2 | Candidates can be reached by SMS and WhatsApp (real adapters). | DLT and WhatsApp registration, provider ADR, adapters, one real message each | founder (ABH-83), Claude | DLT entity and templates, WhatsApp Business account, provider contract | ABH-83 ("takes weeks") | provider ADR, delivered test messages | M8 by default (Q-M2-3) | M2S §5 row 5; M2SPEC §13, M2-2; BN Q29 | open; Q-M2-3 unanswered; building adapters inside M8 conflicts with "no new features" (see contradictions) |
| M2-09 | M2 | Recruiters can upload invite files from Excel. | Reuse the M1 reader after hardening; invite caps | Claude, founder decision | — | Q-M2-4 or M1-18 | AT-M2-32 replaced by an XLSX case | founder Q-M2-4, "else M8 with the zip-reader hardening" | M2S §5 row 6; M2SPEC §13, OPEN-M2-4; SP2 Q-M2-4 | open; CSV only today |
| M2-10 | M2 | The 2,000-invite run and queue throughput are measured (AT-M2-01, DC-M2-3 local). | `e2e-m2-bulk` | Claude | — | BUILD 4 | CI run 48360182918 | Lead, BUILD 4 | M2S §5 row 7 | **done** (377,419 ms on Linux) |
| M2-11 | M2 | D1 and M1 browser specs stay green with M2 (AT-M2-28). | One `e2e-local` run | Claude | — | BUILD 4 | CI `e2e-local` green | Lead, BUILD 4 | M2S §5 row 8, G3 | **done** |
| M2-12 | M2 | A candidate of a drive can schedule, change the time and enter the lobby in a real browser. | Playwright spec over schedule, manage and reschedule screens; needs a way for the test to learn the link | Claude | a link seam for tests (link is stored as a hash only) | — | green E2E | M3a ("candidate runtime") "or a REVIEW decision" | M2S §5 row 9, G6; M2R "Not verified" | open; **receiver silent**: no M3a spec, review or summary line; on `m3b/integration` only helpers exist (`e2e/support/candidate-ui.ts:570 ff.`), no spec uses them; M3a is closed |
| M2-13 | M2 | The "Can't make this time?" entry is not offered when it can only fail (lobby open; live session grant). | Product decision, then a screen test | founder | — | — | decision row and test | "Founder or REVIEW decision; else M3b (status page)" | M2S §5 row 10; BN 2026-11-28 (4); SEC-B6-1 | open; the app still shows the entry on every phase but `closed` (`App.tsx:940, 1024`); M3b B-29 only keeps the server rule |
| M2-14 | M2 | The reviewer queue does not stop after about 5,050 hidden sessions (DB-B2-6). | Keyset over `review_cases` | Claude | — | M6 | AT-M6-14, 31 | M6 "or when seen" | M2S §5 row 11 | open; **M6 accepts it** (m6-report-review.md:58, :476) |
| M2-15 | M2 | SQL in the database tests cannot drift from the api statements; recruiters can page results. | Drift tests; paging UI | Claude | — | BUILD 4 | `sql-drift.test.ts`, `ResultsPaging.test.tsx` | Lead, BUILD 4 | M2S §5 row 12, G4, G5 | **done** |
| M2-16 | M2 | Founder answers on Q-M2-1 (date of birth in the file, rule 9), Q-M2-2 (link in reminders), Q-M2-3, Q-M2-4. | Answer in chat | founder | — | was "before M2 CLOSE" | rows in FQ "Resolved" | founder | M2S §5 row 14; SP2 §2; FQ 2026-10-27 | open; M2 closed with the safe defaults |
| M2-17 | M2 | Extending the deadline of a drive with 20,000 invitations finishes inside the 8 s limit (M2-FIX-N2, Medium). | Move the update off the request or batch it; timing test at 20,000 | Claude | — | "before any drive above 10,000 invitations" | time under the limit at 20,000 | M8 | M2R "Still open"; M2S §10 | open; measured 10.9 s at 20,000 |
| M2-18 | M2 | An event that arrives before its message is recorded is still matched (DB-H-6, Medium). | Advisory lock on (provider, message id) in both functions; two-connection test | Claude | — | "before the SES webhook goes live" | test green | M8 | M2R "Deferred items"; M2S §10; BN 2026-12-09 | open; no such lock in the migrations of `m3b/integration` |
| M2-19 | M2 | Sending is throttled to the provider's rate before work is claimed; one org cannot delay another (M2-REV-21, DB-H-2). | Limiter before the database reads; claim per org by rate; load test above 5,000 invites | Claude | granted SES rate | before real SES sends | load run without lease churn | M8 | M2R M2-REV-21, DB-H-2, "Still open" | open |
| M2-20 | M2 | The one-consumer limit of the messages queue holds on real Cloudflare (DB-H-3). | Observe concurrency on staging Queues during a bulk run | Claude | staging Queues | M2-03 | log or metric | M8 (staging Queues) | M2R "Deferred items" | open; miniflare ignores `max_concurrency` |
| M2-21 | M2 | What Cloudflare does with the message timestamp on a retry is known (M2-REV-19). | Forced retry on staging | Claude | staging | M2-03 | recorded result | nobody | M2R "Not verified" | open; the database fence of R6-5 makes it safe, only the fact is unproven |
| M2-22 | M2 | Policy filters on messages, slots, uploads and reschedule events use an index (M2-REV-23). | Indexes on (org_id, workspace_id); plans in the load test | Claude | — | M8 load test | migration, `explain` output | M8 | M2R M2-REV-23, "Still open"; AUD A-055 | open |
| M2-23 | M2 | Certificate cache variants of one SNS URL stay harmless. | Normalise an empty `?` or `#` | Claude | — | M8 | unit test | M8 | M2R "Still open" | open (Low) |
| M2-24 | M2 | Staff see "uncertain delivery" for every relevant message, not only the newest invite or reschedule. | Widen the query; test | Claude | — | M8 | test | M8 | M2R "Still open" | open (Low) |
| M2-25 | M2 | An invitation inserted while its drive is being cancelled or extended is not missed. | Two-connection test, lock or re-check | Claude | — | M8 | test | M8 | M2R "Still open" | open (Low); the send-time drive check covers the cancel |
| M2-26 | M2 | An SES 500/502/503 cannot lead to two emails and a dead first link. | Decide which codes count as `timeout`; adapter test | Claude | — | "before real SES sends" | test | M8 | M2R "Still open"; M2SPEC R6-5 | open |
| M2-27 | M2 | A message known not to be sent (429/503) is retried although its failure record hits a database error. | Consumer test | Claude | — | M8 | test | M8 | M2R "Still open" | open (Low, safe direction) |
| M2-28 | M2 | An unexpected adapter error never counts as retryable. | Map to `timeout` | Claude | — | "before the next adapter is added" | test | M8 | M2R "Still open" | open (Low); must precede M2-08 |
| M2-29 | M2 | One invitation that always fails its re-plan does not hold back the reminders of its batch. | Isolate the failing row; test | Claude | — | M8 | test | M8 | M2R "Still open" | open (Low) |
| M2-30 | M2 | A cancel and a link rotation cannot deadlock without a retry, and the comment says so. | Reword; keep the 40P01 retry | Claude | — | M8 | comment, scenario | M8 | M2R "Still open" | open (Low) |
| M2-31 | M2 | Database timeouts hold everywhere the lease margin depends on them, not only through a staging script (M2-REV-18). | `set local` in the jobs database layer or a role setting; test | Claude | — | M3a ("jobs hardening") | test; production logins carry the values | M3a | M2R M2-REV-18, "Still open" | open; **receiver silent**: M3a closed without it; no `statement_timeout` in `workers/jobs/src` or the migrations (`9e9bfa93`) |
| M2-32 | M2 | Two first uploads of an org cannot create two encryption keys (R2-22 `org_keys` race). | Two-connection scenario | Claude | — | M3a | scenario in `test-concurrency-local.mjs` | M3a | M2R M2-REV-8, "Still open"; M2SPEC R6-11 | open; **receiver silent**; no `org_keys` case in the harness |
| M2-33 | M2 | An expired link with a running session answers `link_expired` and never a 500 (real postgres.js savepoint). | E2E: grant passed and a sessions row exists | Claude | — | M3a | E2E green | M3a | M2R "Still open" (M2-REV-10) | open; **receiver silent**; only a fake-driver unit test exists (`api-db.test.ts:85`) |
| M2-34 | M2 | Extending a deadline works on a drive that already has a started invitation. | pgTAP case | Claude | — | M3a | case green | M3a | M2R "Still open" | open; **receiver silent**; no such case found in `rls_m2_drives` or `rls_m2_messages` |
| M2-35 | M2 | Paging of the invitation list is proven against a real database (CF-DB-4); the SQL guard also sees quoted schemas (CF-R-1). | db-test; guard case | Claude | — | M3a ("first new jobs SQL") | tests | M3a | M2R "Deferred items"; M2S §6 | open; **receiver silent**. AT-M2-01 covers the paging round trip at volume |
| M2-36 | M2 | Production can send email at all: the adapter factory "refuses every provider … until M8". | Open `ses` for production; production SES, SNS, KMS, Hyperdrive and secrets in the separate account; recipient guard off only there | Claude + founder | production Cloudflare, Supabase and AWS setup (Q55) | M8, all other messaging rows | factory test for production; one real invite to the founder | M8 (code comment and spec §6.4: "production after M8") | M2SPEC §6.4; `messaging-factory.ts:7-8, 33`; ADR-034 no. 3; M2R verdict | open; **in no deferred-gates table** |
| M2-37 | M2 | A wrong name, email or phone of a candidate can be corrected (contacts are insert-once). | Erase-and-reinsert function | Claude | — | M7 | AT-M7-17 | nobody (M2SPEC R5-52 c says it is "listed in the M2 summary's deferred table"; it is not) | M2SPEC R5-52 c; AUD A-026 | open; M7 accepts it on its own (m7-compliance.md:243, OPEN-M7-2), for requests of the candidate |
| M2-38 | M2 | Lists of tests and assignments keep working past 500 rows. | Paging or a raised cap; test with 501 rows | Claude | — | — | test | nobody (M2SPEC R5-56 says "listed in the M2 summary's deferred table with an owner chosen at the M2 REVIEW"; neither happened) | M2SPEC R5-56; AUD A-072 | open; `MAX_LIST_ROWS = 500` fails closed (`org-context.ts:659`) |
| M2-39 | M2 | Capacity is booked 48 h before a large drive and the bandwidth budget per site is used. | Operations step for drives above 5,000; use of `drives.bandwidth_budget_kbps` | Claude + founder (cost) | paid compute | M8 load planning | runbook entry; one rehearsal | M8 ("M8 ops", "M8 load planning") | M2SPEC §1.4, M2-21; plan §9 "Load planning" | open; not in M2S §5; no spec M3b-M7 mentions the bandwidth budget |
| M2-40 | M2 | The rate limit on link routes lets a full lobby in. | 20k lobby burst in the load test; signed link tokens if it fails | Claude | — | M8 load test | no 429 for honest candidates | M3a, then M8 | M2SPEC R5-35; ADR-032 amendment 1 | limit resized in M3a (1,000 per 10 s, separate login); proof on staging and the residual risk stay open for M8 |
| M2-41 | M2 | Invite, reminder and reschedule messages exist in Hindi. | Templates in Hindi, date text in Hindi | Claude; native reviewer | native reader | M3b | M3b tests; founder review of texts | M3b | M2SPEC §1.4 | built in M3b (template version 3, HANDOFF-M3B); native review "founder, before M8" |
| M2-42 | M2 | Lab mode set on a drive changes what is collected. | 60 sessions on one IP → no IP or device flags | Claude | — | M4 | AT-M4-14 | M4 | M2SPEC M2-21, §1.4; M1SPEC M1-15 | open; **M4 accepts it** (M4-26, AT-M4-14) |
| M2-43 | M2 | Stuck candidates are visible and staff can send a fresh resume link. | Live monitor | Claude | — | M6 | AT-M6-18 | M6 | M2SPEC §1.4 | open; **M6 accepts it** (ABH-59) |
| M2-44 | M2 | A candidate who tapped "under 18" by mistake has a way back into the drive. | Decision (rule 9), then flow and test | founder | — | before real candidates | decision row; test | nobody (audit only) | AUD A-047 (Low); FQ 2026-10-18 (related) | partly eased: M3b asks once more before "No" is sent (m3b spec:313); the row stays terminal and blocks the same email in that drive |
| M2-45 | M2 | Member invites, imports and other write routes have a rate limit before real email is sent. | Per-user limiter; tests | Claude | — | before real SES | 429 test | nobody for member invites; M5 for drafts and images | AUD A-070 | open; only `LIBRARY_LIMITER` exists in the api config |
| M2-46 | M2 | A new table or policy without its own role tests fails a check, instead of relying on hand-kept lists. | Catalog meta-test | Claude | — | — | failing fixture, then green | nobody (audit only) | AUD A-015 (confirmed, Medium) | open; no spec names it |
| M2-47 | M2 | Stored contact data and keys are bound as tightly as the design says. | Unit tests, policy text | Claude + founder (F-3 scope) | — | before real contacts are stored | unit tests; IAM policy text | nobody (audit only) | AUD A-056, A-113, A-114 | open; three Low findings; detail with the supervisor |
| M2-48 | M2 | The one-time backfill function that switches a guard off is removed after it ran. | Forward migration that drops it | Claude | — | "M2 CLOSE" per the audit | function gone from the catalog | nobody (audit only) | AUD A-058 | open; still installed (`m2_drives.sql:707`); only the database owner can run it |
| M2-49 | M2 | The nine Mediums of the M2 review and the missing role tests (A-014) and send duplicates (A-021) are fixed. | M2 FIX | Claude | — | M2 CLOSE | M2R addendum | M2 FIX | M2R "FIX addendum"; M2S §10 | **done** (M2-REV-1 to 9, 10 to 17, 19, 20, 22, 25) |
| M2-50 | M2 | Migrations of M1 and M2 apply to a database that already holds data. | Upgrade rehearsal | Claude | — | M2 CLOSE | M2S §10 "Upgrade rehearsal" | lead | M2S §10 | **done** on synthetic D1 datasets and on staging (HANDOFF 2026-12-23: migrations applied); the tag rule after each dispatch is an operator duty |

## 2. Rows per owner
| Owner | Rows | Which |
| --- | --- | --- |
| M8 | 25 | M1-01, M1-02, M1-05, M1-18, M1-22, M2-01, M2-02, M2-03, M2-08, M2-17, M2-18, M2-19, M2-20, M2-22, M2-23, M2-24, M2-25, M2-26, M2-27, M2-28, M2-29, M2-30, M2-36, M2-39, M2-40 |
| nobody | 13 | M1-08, M1-09, M1-37, M1-38, M1-39, M2-21, M2-37, M2-38, M2-44, M2-45, M2-46, M2-47, M2-48 |
| a staging dispatch or founder item, no fixed milestone (M2 ones: "at the latest M8") | 12 | M1-07, M1-11, M1-12, M1-13, M1-14, M1-15, M1-16, M1-17, M2-04, M2-05, M2-06, M2-07 |
| closed already (done) | 8 | M1-04, M1-20, M1-43, M2-10, M2-11, M2-15, M2-49, M2-50 |
| founder | 7 | M1-10, M1-31, M1-40, M1-41, M2-09, M2-13, M2-16 |
| M5 | 6 | M1-06, M1-26, M1-27, M1-34, M1-35, M1-36 |
| "M1 REVIEW" (over, not taken up) | 6 | M1-19, M1-21, M1-23, M1-24, M1-25, M1-29 |
| M3A (closed, silent) | 6 | M2-12, M2-31, M2-32, M2-33, M2-34, M2-35 |
| M10 (one of them conditional on Q58) | 2 | M1-03, M1-33 |
| M3B | 2 | M1-32, M2-41 |
| M4 | 2 | M1-42, M2-42 |
| M6 | 2 | M2-14, M2-43 |
| M7 | 1 | M1-28 |
| accepted, no owner needed | 1 | M1-30 |
| **Total** | **93** | |

M1S and M2S say "none touches rules 1-9". Several open decisions do sit next to a rule: Q-M1-1 and the two band rows of 2026-10-23 (rule 3), Q-M2-1 and M2-44 (rule 9), M1-33 (relay between candidates, rule 5 nearby).

## 3. Search log
Files read in full: M1S, M2S, M1R, M2R, M1W2, M1W3, M1B5, SP2, SESSION-PLAN, BO, M3a summary §3 on, HANDOFF-M3B, HANDOFF, and in the two specs the sections 1.1-1.5, 6.7, 8, 9, 10, 13, 14 plus revision 6 of M2.
Read by pattern: the binding rows of both specs, FQ (all rows seen, long cells cut), build-notes (Q18-Q32, Q54-Q58, risks, rows 2026-10-23 to 2026-12-23), LOG (last 9 rows read, the rest searched), ADR 027 and 030-034, ops README to line 410, plan lines by pattern, the audit's tables, m4-m7 specs by pattern.
Hit counts (case-insensitive, number of matches, not lines):

| Pattern | Summaries M1, M2 | Reviews M1, M1-*, M2 | Specs m1, m2 | ADR 027-043 | LOG, FOUNDER-QUEUE, SPEC-M1-M2, SESSION-PLAN | build-notes | ops README |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `deferred gate` | 8 | 5 | 9 | 0 | 3 | 8 | 0 |
| `defer` | 34 | 21 | 23 | 1 | 11 | 20 | 0 |
| `\bM8\b` | 24 | 19 | 27 | 6 | 27 | 39 | 0 |
| `before any real` | 0 | 0 | 0 | 0 | 2 | 1 | 0 |
| `real candidate` | 2 | 0 | 0 | 0 | 6 | 1 | 0 |
| `before the beta` | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| `closed beta` | 0 | 0 | 0 | 0 | 1 | 0 | 0 |
| `later milestone` | 0 | 0 | 1 | 0 | 0 | 2 | 0 |
| `owner` | 16 | 12 | 51 | 3 | 25 | 31 | 6 |
| `known gap` | 0 | 0 | 0 | 0 | 5 | 1 | 0 |
| `accepted` | 6 | 18 | 49 | 28 | 18 | 13 | 0 |
| `not met` | 0 | 0 | 0 | 0 | 1 | 1 | 0 |
| `not measured` | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| `not proven` | 0 | 0 | 0 | 1 | 0 | 0 | 0 |
| `not run` | 3 | 1 | 1 | 1 | 2 | 3 | 1 |
| `still open` | 0 | 2 | 0 | 0 | 3 | 1 | 0 |
| `residual` | 3 | 2 | 3 | 1 | 7 | 2 | 0 |
| `manual` | 0 | 0 | 1 | 0 | 1 | 3 | 0 |
| `by hand` | 0 | 0 | 0 | 2 | 4 | 0 | 2 |
| `real device` | 0 | 0 | 0 | 0 | 1 | 1 | 0 |
| `production` | 6 | 3 | 20 | 3 | 11 | 5 | 1 |
| `prod ` | 0 | 2 | 0 | 2 | 1 | 11 | 0 |
| `TODO` | 0 | 3 | 0 | 0 | 0 | 0 | 0 |
| `until` | 13 | 4 | 42 | 12 | 39 | 43 | 4 |
| `Q-M[12]-` | 18 | 0 | 34 | 0 | 31 | 2 | 0 |
| `OPEN-` | 9 | 3 | 42 | 4 | 10 | 8 | 0 |
| `DC-M` | 39 | 8 | 48 | 14 | 20 | 13 | 0 |
| `F-[0-9]` | 14 | 3 | 45 | 2 | 27 | 5 | 1 |
| `owed` | 8 | 20 | 78 | 12 | 26 | 29 | 2 |
| `staging half` | 8 | 0 | 8 | 2 | 5 | 1 | 0 |
| `revisit` | 1 | 0 | 1 | 1 | 2 | 1 | 0 |

Receiver check in the M4, M5, M6, M7 specs (matching lines):

| Item handed on | M4 | M5 | M6 | M7 |
| --- | --- | --- | --- | --- |
| M1-REV-4 | 0 | 3 | 0 | 0 |
| M1-REV-5 | 0 | 4 | 0 | 0 |
| M1-REV-3 (owner M10, no spec yet) | 0 | 0 | 0 | 0 |
| `LlmDrafter` / drafting | 1 | 3 | 0 | 0 |
| DB-B2-6 / QUEUE_ROUNDS / 5,050 | 0 | 0 | 2 | 0 |
| lab mode | 12 | 0 | 0 | 0 |
| dead letters (`dead.letter`) | – | – | – | accepted, :191 |
| any `M2-REV-n`, `M2-FIX-n`, `DB-H-n` | 0 | 0 | 0 | 0 |
| draw salt | 0 | 0 | 0 | 0 |
| bandwidth | 0 | – | 0 | 0 |

## 4. Later-phase items (the plan or a document places them after M8)
| Item | Who says so | Is it the plan's own line? |
| --- | --- | --- |
| ABH-7 empirical difficulty (M1-03) → M10 | BO rule 6 "Known cases", build-notes Q58 | Partly. Plan §5 A (`plan.md:180`) says phase "0 → 1", "difficulty within ±0.1 of the parent item"; calibration is "on the first 5,000 responses" (plan §4). The exception waits for the founder |
| M1-REV-3 option ids (M1-33) → M10 | M1 review, M1SPEC R5-72 f | Indirectly: wrong-variant detection is phase 1 (`plan.md:211`). BO rule 6 does not name it |
| AI-solvability meter, canary phrases, exposure caps, drift report | plan §5 A, phase 1 (`plan.md:184-185`); M1SPEC §1.4 | Yes → M10 |
| Written and code variants of items | plan §5 A "quant, then written and code", 0 → 1; M1SPEC §1.4 | Yes → M10 (code M9) |
| Library v2 (about 6,500 items) and the full 3,000 | plan §5 A, 0 → 1; PC #13: beta needs about 600 items for two roles, 3,000 "before pilots" | Yes |
| Public test link with OTP | plan §5 B, phase 1 (`plan.md:189`) | Yes → M10 |
| ATS invites; org-level rubrics shared across client workspaces | BO M12; M1SPEC §1.5 first rows | Yes → M12 |
| Wrong-variant detection uses the stored variant ids of M1 | plan §5 D, phase 1 | Yes → M10 |

## 5. Contradictions between documents
1. **ABH-7 empirical check.** M1S and M1SPEC: "M10 if the founder confirms Q58, else M8". The question was due at the M1 CLOSE (FQ: "M1 CLOSE (defaults are built …)"); M1 closed without an answer. If nobody answers, M8 owns a check that it cannot pass, because it needs response data.
2. **M1-REV-3 is postponed past M8, but BO rule 6 names only two exceptions** (ABH-7 empirical, ABH-25). BO M8: "every deferred gate from M0a–M7 passes, except those rule 6 assigns to a later phase". It needs a named exception or an M8 fix.
3. **M8 is "hardening; no new features"** (BO), but M1 and M2 hand it things to build: SMS and WhatsApp adapters, Excel invite files, the reader hardening, the draw salt, signed link tokens (ADR-032), the SES smoke route.
4. **SMS and WhatsApp:** plan §5 B lists "Bulk invite (CSV/Excel) via email, SMS, WhatsApp" as phase 0, "Done when" 2,000 in < 10 min. M2SPEC ships mocks and names M8 "by default"; build-notes Q29 accepts that candidates without email cannot be invited. No one decided whether the beta needs them.
5. **Excel invite files:** plan and BO say "CSV/Excel"; M2 is CSV only until Q-M2-4.
6. **M2SPEC R5-52 c and R5-56 say two known limits are "listed in the M2 summary's deferred table"** (contact details are insert-once; tests and assignments lists capped at 500). M2S §5 has neither (rows M2-37, M2-38).
7. **Six rows of M1S §5 are owned by "M1 REVIEW"** (11, 13, 14, 15, 20a, 20b). M1R says such items "stay in summary §5 and are not re-reported here". So each document points to the other, and the milestone is closed.
8. **`SUPABASE_URL` for the jobs Worker:** M1S §5 row 7 says the FQ row covers it; the FQ row names two secrets only, and the jobs deploy step does not pass it.
9. **Where the member-provisioning key goes:** SP2 F-1: GitHub `staging` secret `SUPABASE_STAGING_SECRET_KEY_JOBS`; FQ 2026-10-23: `wrangler secret put SUPABASE_SECRET_KEY_JOBS` on `trace-jobs-staging`. The code reads the second name.
10. **Who sets `MEMBER_INVITE_PEPPER` and `SUPABASE_SECRET_KEY_JOBS`:** ops README: "The lead wires the generation and setting of these values in this script … together with those streams" (M1 Wave 2). M1 is closed, the script still does not set them.
11. **Link limit:** M2S §5 row 1 and M2SPEC §13 say "300 per 10 s per location"; ADR-032 amendment 1 (M3a) says 1,000 with a separate login.
12. **Staging state:** M1S §7 "No M1 build is on staging … still serves D1 code"; HANDOFF-M3B (2026-12-23) "staging runs M3a". The later file wins, so the M1 and M2 staging halves are no longer blocked by a missing deploy, only by secrets, AWS steps and Workers Paid.
13. **DC-M1-4:** M1SPEC §8 "measured locally and recorded"; M1S G8 "no local measurement recorded".
14. **Five M2 items were handed to M3a in the M2 FIX addendum** (rows M2-31 to M2-35, plus the drive-candidate E2E M2-12). M3a's documents never mention them, and M3a is closed with a review PASS.
15. **AWS services:** M2 needs SNS (F-4); ADR-027 and CLAUDE.md list only Bedrock, SES, KMS/Secrets Manager (AUD A-091).
16. **Audit Mediums:** FQ 2026-12-05 says "The autopilot triages the Mediums into owner milestones (build-notes 2026-12-05)"; that build-notes row handles A-027 only. A-015, A-022 and A-023 have no owner in any spec.
17. **BO M4 gate:** older texts ("M4 needs the design-partner LOI", SESSION-PLAN) are superseded by PC #14 (needed before M8).

## 6. Unowned or receiver-silent items
**Handed to a milestone that is closed and never mentioned them (M3a):** M2-12 (drive-candidate browser E2E), M2-31 (database timeouts), M2-32 (`org_keys` race), M2-33 (real savepoint), M2-34 (deadline extension with a started invitation), M2-35 (real-database paging, SQL guard).
**Handed to "M1 REVIEW", which did not take them:** M1-19, M1-21, M1-23, M1-24, M1-25, M1-29.
**Named receiver silent on part of it:** M1-27 (M5: image check beyond the header, advisory checks), M1-36 second half (M5: copy growth), M2-13 (M3b), M2-45 (M5 for member invites).
**No owner at all:** M1-08, M1-09, M1-37, M1-38, M1-39, M2-21, M2-37 (M7 picked it up without being asked), M2-38, M2-44, M2-46, M2-47, M2-48.
**Owner is only "a staging dispatch" or "founder item", with no milestone:** M1-07, M1-11 to M1-17.
**In no deferred-gates table although M8 cannot open without it:** M2-36 (production refuses every email provider), M2-39 (capacity booking).

## 7. Operator duties met along the way
Founder or operator, by hand; none of these values belongs in chat.
1. **SES production access (F-5):** SES console, ap-south-1, "Request production access (transactional, `tracehiring.tech`)". Not requested yet; AWS decides, so it has a waiting time.
2. **AWS keys for the Workers (F-2):** `wrangler secret put AWS_WORKERS_ACCESS_KEY_ID` and `AWS_WORKERS_SECRET_ACCESS_KEY` on `trace-api-staging` and `trace-jobs-staging`; never in GitHub.
3. **IAM policy (F-3):** only `ses:SendEmail` on the one identity and `kms:GenerateDataKey`, `kms:Decrypt` on the one key.
4. **SES events (F-4):** configuration set `trace-staging-events`, SNS topic, and the topic attribute `SignatureVersion=2`; then the HTTPS subscription and `SES_SNS_TOPIC_ARN`.
5. **M1 staging secrets:** `MEMBER_INVITE_PEPPER` (same value on api and jobs, at least 32 bytes), `SUPABASE_SECRET_KEY_JOBS` (jobs only); lead: `SUPABASE_URL` for jobs.
6. **M2 smoke secrets:** `JOBS_SMOKE_TOKEN`, `SES_TEST_RECIPIENT_HMAC_KEY` with the variable `SES_ALLOWED_TEST_RECIPIENT_HMAC`; variables `SES_FROM_ADDRESS`, `SES_CONFIGURATION_SET`, `KMS_KEY_ARN`, all empty today.
7. **Workers Paid (OPEN-8a):** "not yet" since 2026-10-22; blocks M1-10, M2-03 and in practice M2-01.
8. **DLT and WhatsApp registration (ABH-83):** weeks of lead time.
9. **Item writers and reviewers (ABH-84):** M1-02 and M1-05 depend on them; voice follow-ups and rubrics (M4, M5) need the same people.
10. **Five recruiters for a timed session** (M1-01).
11. **After every dispatch whose "Apply migrations" step passed:** tag `staging-applied-<run id>` and push the tag (ops README). **Apparently missed since M1:** the newest such tag in this clone is `staging-applied-41370292621` (2026-11-02, D1), although run 51245264202 applied the M3a migrations (HANDOFF 2026-12-23), and the M1 and M2 ones went before. Tags on the remote were not queried.
12. **Password rotation of the nine database logins:** a re-run of `staging-worker-secrets.mjs`; "Run it when no candidate is in a test" (tens of seconds of failed database calls). 9 of the 10 free Hyperdrive configs are used, so production needs its own account (Q55).
13. **Real recruiter email sign-in on staging:** SES SMTP credentials in Supabase and the `{{ .Token }}` template (FQ 2026-10-15); without it the email code of the recruiter app is not sent.
14. **Dated dependency entries:** the 2026-12-13 and 2026-12-15 ignores are closed (LOG 2026-12-22 15:03: "four ignores deleted").

## 8. Not checked
- No test name was executed and no CI run was opened; "done" rests on the cited documents.
- Whether staging today passes any of the staging halves by itself since the M3a deploy.
- Low findings of the audit outside M1 and M2, and the ones of D1 lists (A-009, A-038), are left to the other parts.
- The specs of M4 to M7 were searched by pattern, not read.
