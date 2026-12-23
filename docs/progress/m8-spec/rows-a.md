# M8 register, collected rows A: M0a, M0b, D1 and the audit of 2026-11-28

> Collected on 2026-12-23 by a read-only helper and read by the M8 spec chat. Working paper: owner and decision are in `specs/m8-register.md`.
> Rows are written neutrally, because the repo is public. Text only; nothing was run.

Collected 2026-12-23. 118 rows. nobody 44 · done 25 · M8 20 · M4 9 · founder 8 · M6 4 · M7 4 · M3b 2 · standing 1 · M5 1

**Short names.** S = scratchpad `src/`. `M0a-sum`, `M0b-sum`, `D1-sum`, `m1-sum`, `m3a-sum` = `S/m3b/docs/milestones/*-summary.md`; `rev/` = `S/m3b/docs/reviews/`; `m0-spec`, `m0b-spec`, `d1-spec`, `m1-spec`, `m3a-spec` = `S/m3b/specs/`; `FQ` = `S/m1i/docs/progress/FOUNDER-QUEUE.md`; `BN` = `S/m1i/docs/build-notes.md`; `audit` = `S/audit/2026-11-28-full-audit.md`; "m4 to m7 spec" = the specs under `S/m4` to `S/m7`. A number after a colon is a line. "m3b tip" = `trace/m3b/integration` `9e9bfa93`, "main" = `b87dc941`; both were read with `git show` and `git grep` only. No test, build, database or network command was run, so "done" means: a document or the code says so. "Owner today" is my reading; "nobody" = the named milestone is closed without it, or no source names one.

## 1. Rows

| id | source milestone | what must be proved | how | who | needs | waits for | evidence that closes it | owner named by the source | source | status I could verify | owner today |
|---|---|---|---|---|---|---|---|---|---|---|---|
| A-M0a-01 | M0a | CI blocks a merge into `main` when a check is red (AT-13). | One deliberately red PR | Claude | GitHub ruleset | - | PR 5 BLOCKED, run 39771691911 | M0a CLOSE | M0a-sum:34, 63; rev/M0a.md:84-86 | done at the M0a CLOSE | done |
| A-M0a-02 | M0a | A deploy of milestone code to staging runs from `main`: Workers and pages report the commit, catalog checks hold, secrets match the allow-list, headers are served (AT-11, 12, 15, 16, 18, 22-staging). | `deploy-staging` on a push to `main` | Claude | Staging, Hyperdrive ids | First deploy from `main` | Green run on `main` | D1 CLOSE | M0a-sum:64; M0b-sum:80; rev/M0a.md:97 | done, later than planned: the deploys from `main` after D1, M1, M2 and M3a stopped at the Hyperdrive check; first full pass = run 51260358317 on `main` `b87dc941`, "green, recruiter sign-in test included" (BN:68; I read the record, not the run) | done |
| A-M0a-03 | M0a | The candidate page may call the staging edge (SPEC-F3: `connect-src`). | `check-headers`, smoke | Claude | - | D1 merge | `_headers` names the staging edge | D1 | M0a-sum:65; rev/M0a.md:91 | done for staging (`apps/candidate/public/_headers`, m3b tip). Production origin: see A-AUD-31 | done |
| A-M0a-04 | M0a | Error reports reach Sentry scrubbed (AT-9-sentry, H6). | Scrubber tests; then one test error per app and Worker read in Sentry | Claude, founder reads Sentry | Sentry projects | D1 | Scrubber tests; a screenshot or event id of a synthetic event | D1 | M0a-sum:45, 67; D1-sum:37; m3a-sum:113 | code half done in D1. Live half open: no source records that an event arrived ("I cannot observe", audit:721); the M3a summary asks for two Sentry alerts "with test notifications, before any real drive" | nobody |
| A-M0a-05 | M0a (ABH-80) | A database restore loses at most 2 minutes and is back within 2 hours. | Timed restore drill | Claude + founder | Paid Supabase plan with point-in-time recovery, a scratch project | M7 runbook `restore.md` | Drill record with both times | M8 | M0a-sum:50, 68; plan-conflicts #16; build-order:92 | open; M7 writes the runbook and script (m7 spec:192-193, 359) | M8 |
| A-M0a-06 | M0a (ABH-80) | An on-call alert reaches the phone in under 2 minutes. | Trigger a synthetic failure, time the phone | Founder | Better Stack account, phone | M7 (F-M7-7) | Two timestamps | M8 | M0a-sum:50, 68; plan-conflicts #16 | open | M8 |
| A-M0a-07 | M0a (ABH-80) | No candidate personal data is in any log. | Pattern scan as in M0a, repeated on staging Workers Logs, Sentry and CI logs with the full product | Claude | Access to Workers Logs and Sentry | Feature-complete staging | Scan output with 0 hits | M0a (scan part) / M8 | M0a-sum:33; rev/M0a.md:37; BN:40; plan-conflicts #16 | done for verify output and CI logs of M0a and M0b only. No scan of staging Workers Logs or Sentry found, and later milestones add contacts, OTP and voice | M8 |
| A-M0a-08 | M0a (S3B-5, L9) | An older commit can never deploy over a newer one. | Guard step that reads the deployed version, with a test | Claude | - | "before any production deploy job" | Test and a refused out-of-order run | M8 | M0a-sum:51; rev/M0a-S3b:35, 58, 73; m0-spec:8 | open (ci.yml m3b tip: only `concurrency: deploy-staging`) | M8 |
| A-M0a-09 | M0a (D6) | The rule 1 catalog check follows a write into a table to that table's triggers and rules. | New closure edge with a violating fixture | Claude | - | before the first M6 migration | Fixture red, then green | M6 | M0a-sum:46; m0-spec:685; rev/M0a-S1.7-catalog-fixes:32 | open, planned (m6 spec:58, 665, 674; AT-M6-31) | M6 |
| A-M0a-10 | M0a (D8) | The same check follows chains of cascading foreign keys through a third table. | Recursive check with fixture | Claude | - | before the first M6 migration | Fixture red, then green | M6 | M0a-sum:46; m0-spec:688 | open, planned (m6 spec:665, 674) | M6 |
| A-M0a-11 | M0a (D6, D7, E1) | A person checks by hand that no M4 or M5 migration mixes quality and integrity through triggers, dynamic SQL, operators or crafted literals. | Database-reviewer checklist line, signed in the M4 and M5 reviews | Claude (reviewer) | - | M4 and M5 REVIEW | The checklist result in both review files | M4 and M5 reviewer checklist | M0a-sum:46-47; m0-spec:685-686 | open; neither the M4 nor the M5 spec mentions it (searched D6, D7) | nobody |
| A-M0a-12 | M0a (E3) | No policy sits on a Supabase system table. | Catalog check MT-11 `system_list_policy` | Claude | - | D1 CLOSE | Check on staging | M0b, built in D1 | M0a-sum:48; rev/M0a.md:105 | done (MT-11; staging catalog step green since D1) | done |
| A-M0a-13 | M0a (N11, N13) | No secret is hidden in packed or encrypted build output, or in a key over 8,192 bytes. | Reviewer reads the production `dist/` file list by hand | Claude (reviewer) | Production build | Every review; again at M8 | A line in the M8 review | M8 | M0a-sum:49, 69; m0-spec:987; rev/M0a.md:107 | open, "re-checked at M8" | M8 |
| A-M0a-14 | M0a | Known limits of the log redactor and `serializeError` do not hide a real leak. | Reviewer checklist of the M0a draft section 4.4 | Claude (reviewer) | - | "Next review of each area" | A line in a later review | next review (no milestone) | M0a-sum:52 | open; no later review found that names it | nobody |
| A-M0a-15 | M0a | The ignored `braces` advisory (High, lint time only) is reviewed again. | Look for a fixed release; delete the ignore | Claude | - | before 2027-01-11 and before M8 | Ignore removed or renewed with a date | M8 | M0a-sum:53; rev/M0a.md:106 | open: `pnpm-workspace.yaml:138-144` (m3b tip) still ignores it and has no expiry date; the dated entry in `osv-scanner.toml` was removed on 2026-10-24 | M8 |
| A-M0a-16 | M0a, D1 (S1, L1) | Repository settings for runs with secrets are read back. | Test or read-back | Founder | GitHub setting (free on a public repo) | - | Record with the supervisor | Founder (optional); re-check at M8 | M0a-sum:70; rev/M0a.md:108; FQ:11; rev/D1-sec-wave0-rest:12 | open; detail with the supervisor | M8 |
| A-M0a-17 | M0a | The merge rule also requires an up-to-date branch; fork PRs need approval; Dependabot security updates are on. | Ruleset 25633431 and repo settings read back | Founder | GitHub settings | first item: when M3b goes to `main` | Settings read back | Founder (optional) | M0a-sum:39, 105; rev/M0a.md:87; FQ:74 | open; only the up-to-date rule has a queue row | founder |
| A-M0a-18 | M0a | Repository settings for workflow changes are read back. | Test or read-back | Claude (reviewer) | - | every PR | Record with the supervisor | Standing reviewer item | M0a-sum:66; rev/M0a.md:87 | open; detail with the supervisor | standing |
| A-M0a-19 | M0a (Q55, D5) | Production lives in its own Cloudflare account and Supabase organisation; no staging credential reaches it. | Create both, repeat login roles, own Hyperdrive set, catalog checks, DC-4 and DC-9 there; try a staging credential and see it refused | Founder creates, Claude scripts | Second Cloudflare account, second Supabase org, paid plans | Founder yes | Catalog checks green on production; environment list | M8 | m0-spec:288, 1040; ADR-027:52; ADR-031:49; BN:38; environments.md:6 | open; no script or workflow for production exists (the ops script refuses anything but staging) | M8 |
| A-M0a-20 | M0a | The build runs on a supported Node version (22 leaves maintenance on 2027-04-30). | Upgrade to Node 24 in its own small PR, full verify | Claude | - | "before M8" | Green CI on Node 24 | M8 | BN:626 (risk 18) | open (`engines` = 22 on the m3b tip); no spec or summary carries it | M8 |
| A-M0a-21 | M0a | No long-lived AWS key is kept in GitHub. | OIDC role, or delete the two secrets if CI never calls AWS | Founder | AWS console | "the first milestone that calls Bedrock or SES from CI" | `gh secret list` without them | Founder | FQ:6; BN:58; environments.md (AWS) | open. M2 decided that CI never calls AWS (ADR-034:12), so the stored keys have no reader (none in ci.yml) | founder |
| A-M0a-22 | M0a | The pinned GitHub Actions are really the tagged versions; the Cloudflare token and the AWS policy have only the needed rights. | Compare each SHA with its tag upstream; read the token and policy pages | Claude (SHAs), founder (token, IAM) | Network; dashboards | - | A list in the M8 security pass | nobody (review section "Not verified") | rev/M0a.md:69-74 | open | nobody |
| A-M0a-23 | M0a (ADR-027) | The residency statement and the list of processors outside India are true and approved, before error tools reach the candidate app or edge. | Counsel reads the list | Outside person (counsel, ABH-89) | Counsel | before real candidates | Written approval | counsel (Q17); no milestone | ADR-027:43-50; BN:205; m0-spec:1015 | open; build-order puts the counsel review at M8 (H) | M8 |
| A-M0a-24 | M0a (K4) | The symlink case of `scan-dist` passes (skipped on Windows). | Linux CI | Claude | - | - | CI `static` | M0a | M0a-sum:77; BN:652 | done: every Linux run covers it | done |
| A-M0b-01 | M0b | The sign-in audit trigger and the operator check work on hosted Supabase (DC-4, DC-9). | `supabase db push` and one query on `trace-dev` | Founder | trace-dev | - | Output pasted | M0b CLOSE | M0b-sum:78-79, 85-108 | done for trace-dev; production repeat is in A-M0a-19 | done |
| A-M0b-02 | M0b | An org user signs in on staging, and migrations reach staging from CI only, on the code of `main` (AT-B9, AT-B10). | `deploy-staging` on `main` | Claude | Staging | First deploy from `main` | Green run | D1 CLOSE | M0b-sum:36-37, 80; rev/M0b.md:134-140 | done: run 51260358317 on `main` `b87dc941`, "green, recruiter sign-in test included" (BN:68; I read the record, not the run) | done |
| A-M0b-03 | M0b | Two owners cannot remove each other at the same moment (M0B-DB-5). | Two-session test | Claude | - | - | `scripts/test-concurrency-local.mjs` | M0b FIX | M0b-sum:81; rev/M0b.md:106 | done (`ccb584a`) | done |
| A-M0b-04 | M0b | Trace staff can read tenant data only through a path that writes an audit row the tenant sees. | Database and api tests | Claude | - | M6 | AT-M6-30 | M6 | M0b-sum:56, 82; m0b-spec:45 | open, planned (m6 spec:57, 738) | M6 |
| A-M0b-05 | M0b | Audit partitions exist ahead of time (they end at 2027-12). | Nightly horizon job with alert; operator script | Claude; founder runs it monthly | - | M7; "must run before 2027-09" | AT-M7-21 | M7 | M0b-sum:57, 82; m0b-spec:93 | open, planned (m7 spec:189, 348) | M7 |
| A-M0b-06 | M0b (E9) | A data-only restore in replica mode keeps the rules intact. | Runbook, then the M8 drill follows it | Claude | - | M7, M8 | `docs/runbooks/restore.md` used in the drill | M7 (ABH-80) | M0b-sum:58, 82; rev/M0b.md:151 | open, planned (m7 spec:193) | M7 |
| A-M0b-07 | M0b (M0B-DB-1) | One operator item (M0B-DB-1) is closed. | Test or read-back | Claude | - | M7 | Record with the supervisor | M7 | M0b-sum:59, 82; rev/M0b.md:46, 108; rev/D1.md:94 | open; detail with the supervisor | M7 |
| A-M0b-08 | M0b (FR-1) | The catalog check catches open access rules built with CASE, COALESCE, nested OR or a sub-select. | MT-11 with fixtures | Claude | - | before M1 tables | Fixtures | M1 | M0b-sum:51, 60; rev/M0b.md:114, 131; rev/D1.md:93 | done (`b811408`, m1-sum:17). MT-11 still names shapes it does not follow; "each table's rls_* tests remain the proof" | done |
| A-M0b-09 | M0b (B0-SP7 rest) | The candidate gateway role switch and a pure owner are tested in the database. | pgTAP | Claude | - | M1 | `rls_m1_carried` | M1 | M0b-sum:60; rev/M0b.md:65 | apparently done: the file exists; the M1 summary does not say so | done |
| A-M0b-10 | M0b (M0B-DB-3) | One catalog check (M0B-DB-3) is widened. | Test or read-back | Claude | - | M1 | Record with the supervisor | M1 | M0b-sum:62, 67; rev/M0b.md:47 | open; detail with the supervisor | nobody |
| A-M0b-11 | M0b (M0B-SEC-1) | One sign-in hardening item (M0B-SEC-1) is closed. | Test or read-back | Claude | Working e-mail codes (A-M0b-19) | M1 invite acceptance | Record with the supervisor | M1 | M0b-sum:62, 67; rev/M0b.md:50 | open; detail with the supervisor | nobody |
| A-M0b-12 | M0b (B0-SEC4) | Org sessions end after a fixed time and after inactivity. | Settings on hosted Auth; an expired session is refused | Founder | Supabase Pro | paid plan | Settings read back | Founder, "revisit with a paid plan" | M0b-sum:70, 83; FQ:98; rev/M0b.md:58 | open (`config.toml:287, 289` commented) | founder |
| A-M0b-13 | M0b (B0-DB3) | One change that both renames and archives, or removes and re-roles, leaves a complete audit trail. | pgTAP | Claude | - | M1 admin screens | Test | M1 | M0b-sum:67; rev/M0b.md:56 | open; no later document names it (behaviour not re-tested by me) | nobody |
| A-M0b-14 | M0b (B0-SEC5) | The repo pins the Auth rate limit, redirect addresses and SMS switch, and staging and production match. | Check in `check-boundaries`; dashboard comparison | Claude, founder | Dashboard | M1 | Check red on a changed value; list of hosted settings | M1 | M0b-sum:67; rev/M0b.md:59, 91; audit B-013 | open (`max_frequency = "1s"`, m3b tip). The hosted settings are "not visible from the repo" | nobody |
| A-M0b-15 | M0b (B0-SEC6) | The check behind review item "rule 10" sees indirect imports, not only the direct path. | Boundary test | Claude | - | M3a | Test | M3a | M0b-sum:68; rev/M0b.md:60, 157 | not found in any M3a document; the present state was not judged | nobody |
| A-M0b-16 | M0b (B0-SEC7) | Audit details hold ids and counts, never free text. | pgTAP | Claude | - | first free-value writer | AT-M1-25 | M1 | M0b-sum:67; rev/M0b.md:61 | done (m1-spec:71, 519); repeat the look for M4 to M7 writers | done |
| A-M0b-17 | M0b (B0-SEC8) | Operator scripts pin their target (B0-SEC8). | Test or read-back | Claude | - | M1 | Record with the supervisor | M1 | M0b-sum:67; rev/M0b.md:62 | open; detail with the supervisor | nobody |
| A-M0b-18 | M0b (B4-SEC-4, -5, -6), D1 (SEC I-2) | Operator sessions follow the rules of B4-SEC and SEC I-2. | Test or read-back | Claude | Supabase CA file | M8 (I-2), M1 (rest) | Record with the supervisor | M1; M8 for the certificate | M0b-sum:67; rev/M0b.md:66-68; rev/D1-chat-e3 "SEC I-2" | open; detail with the supervisor | M8 |
| A-M0b-19 | M0b (H8 part 2) | Recruiters get the six-digit sign-in code by e-mail. | Custom SMTP with the code template; sign in with a real mailbox | Founder, then Claude | SES out of the sandbox, SMTP credentials | SES production access (F-5) | One sign-in with a mailed code on staging | "Real recruiter email sign-in"; no milestone | M0b-sum:70; FQ:10; m0b-spec:52 | open | nobody |
| A-M0b-20 | M0b (B2-SEC-1, -4, -5) | The recruiter app refuses http outside dev, notices an ended session and hides whether an account exists. | Unit tests | Claude | - | M1 | `carried-m1.test.tsx` | M1 / founder "hide it" | M0b-sum:67; rev/M0b.md:69-71 | done (m1-sum:17) | done |
| A-M0b-21 | M0b (M0B-DB-4) | Changes to Trace staff records are audited. | Trigger and pgTAP | Claude | - | M6 | `platform_staff_audit` | M6 | M0b-sum:69; rev/M0b.md:48 | open, planned (m6 spec:57, 487, 738) | M6 |
| A-M0b-22 | M0b (ADR-030) | The candidate login chain works through Hyperdrive on hosted Supabase (DC-M3a-2), and a table says which route takes which token type. | Staging run with the gateway login; table in the ADR | Claude | Staging, Hyperdrive ids (done 2026-12-23) | a staging run of the candidate flow | A candidate run on staging; ADR text | M3a, "at the latest M8"; the table has no owner | ADR-030:3, 75-88; m3a-sum:74, 112 | open: the ids are committed and the Workers deployed, but no candidate flow has run on staging since D1 | M8 |
| A-D1-01 | D1 | The full recruiter, candidate and reviewer flow passes on staging on the closing commit (AT-D1). | `e2e-staging` | Claude | Staging | - | 55/55 steps | D1 CLOSE | D1-sum:26, 59; rev/D1.md:227 | done: run 41370292621 on `2cc6df5` | done |
| A-D1-02 | D1 | The same flow passes on staging with the code of M1 and later. | Run `e2e-staging`, or a successor, against what `main` deploys | Claude | Staging, smoke users; a workflow change (a push to `main` never runs it) | M8 at the latest | Green staging manifest on the release commit | nobody | ci.yml:248-253, 440-441 (m3b tip: only by dispatch from `d1/**` or `milestone/**`); m3a-sum:105 | open: the last end-to-end run on staging is D1 code of 2026-11-02 and the 2026-12-22 recording | nobody |
| A-D1-03 | D1 (AT-D17, D1R-SPEC-1) | Scores are ready within 30 seconds (95th percentile) after submit. | Time to ready on staging, then under load | Claude | Staging, Workers Paid | M5, then the load test | Measured p95 | M5 | D1-sum:60; rev/D1.md:200, 210; d1-spec:665 | open: max 72.1 s, n = 4. M5 measures locally and passes staging on to M8 (m5 spec:32, 271, 341) | M8 |
| A-D1-04 | D1 (OPEN-8a, DC-D8) | The Workers plan carries the real processor time. | Buy Workers Paid; repeat DC-D8 and the queue measurements | Founder, then Claude | Workers Paid (USD 5/month) | "before any load test" | DC-D8 table within the plan limit | Founder; decide before the M3a load test | D1-sum:61; rev/D1.md:201-202; FQ:8, 33, 51, 68 | open: FAIL against the free 10 ms (consumer 50-99 ms). The M3a load test that forced the choice moved to M8 | founder |
| A-D1-05 | D1 (DC-D7) | Workers reach hosted Postgres with a checked certificate. | AT-D1 through Hyperdrive | Claude | - | - | Green run | D1 | D1-sum:62; rev/D1.md:203 | done | done |
| A-D1-06 | D1 | The first staging deploy from `main` passes. | `deploy-staging` | Claude, founder yes | Hyperdrive ids | D1 CLOSE merge | Green run | D1 CLOSE | D1-sum:63 | done late: run 51260358317 on `main` `b87dc941`, "green, recruiter sign-in test included" (BN:68; I read the record, not the run) | done |
| A-D1-07 | D1; audit B-008, B-009 | The local end-to-end run blocks a merge. | Required check that really runs on every PR | Founder (setting), Claude (workflow) | Ruleset | after the D1 merge | A PR that shows the job ran | Founder | D1-sum:64; audit:70-71 | setting done (HANDOFF 2026-12-23). On `main` the job is skipped outside `d1/*` and GitHub counts that as passed; fixed on `m3b/integration` (ci.yml:135-142), closes with the M3b merge | M3b |
| A-D1-08 | D1 (AT-D2) | A five-minute recording shows the whole flow. | One full-screen capture of 270 to 330 s | Founder | - | - | Edited video accepted | closed by founder exception, 2026-12-22 | D1-sum:27, 65, 97-115; rev/D1.md:228 | done by exception. A new recording "needs two script fixes first" | done |
| A-D1-09 | D1 (W2-17) | A second candidate's link in the same tab never opens the first one's test (rule 5). | Unit and browser tests | Claude | - | M3a merge; REV-21 in M3b | `m3a-links.spec.ts` | M3a | D1-sum:54; rev/D1.md:229 | done with the M3a merge (`0c1c1572`). The rule for a page closed and opened again (M3A-REV-21) is M3b, "before any real candidate", time to be set on real devices | M3b |
| A-D1-10 | D1 (D1R-DB-2); audit A-109 | The mirror consumer never asks for more database connections than its login has. | `max_concurrency` and a test, checked on staging | Claude | Staging | M3a | Config, test, staging timing | M3a | D1-sum:43; rev/D1.md:212 | open: no limit on `trace-session-mirror-*` (m3b tip jobs `wrangler.jsonc:79-85, 142-148`). Not named in any M3a document; M3a is closed | nobody |
| A-D1-11 | D1 (D1R-SEC-1) | The consumer stays within six connections. | Test that counts sockets | Claude | - | M3a | Test | M3a | D1-sum:44; rev/D1.md:213 | partly: `consumer.test.ts:298` counts parallel stages, not sockets | nobody |
| A-D1-12 | D1 (D1R-SPEC-7) | The cause of cancelled mail calls on staging is known (3 of 5). | Tail on staging | Claude | Staging | with OPEN-8a | Cause written down | M3a | D1-sum:45; rev/D1.md:219 | open; not named in any M3a document | nobody |
| A-D1-13 | D1 (D1-DB-2) | One media item (D1-DB-2) is closed. | Test or read-back | Claude | - | M3a | Record with the supervisor | M3a | D1-sum:46; rev/D1.md:61 | open; detail with the supervisor | nobody |
| A-D1-14 | D1 (D1-SEC-3 c, d) | Hygiene of test reports (D1-SEC-3 c, d) is closed. | Test or read-back | Claude | - | M1 | Record with the supervisor | M1 | D1-sum:47; rev/D1.md:65 | open; detail with the supervisor | nobody |
| A-D1-15 | D1 | End-to-end tests never take another person's code from a shared outbox. | Use `newOtp` in `candidate-store.spec.ts` | Claude | - | M1 | No `nextOtp` call left | M1 | rev/D1.md:80 | open: `candidate-store.spec.ts:327, 527` (main); local only | nobody |
| A-D1-16 | D1 | A second deploy cannot slip in between a deploy and its staging test. | Join the two jobs, or a recorded watch | Claude | - | M1 | Workflow change or record | M1 | rev/D1.md:79 | open: "no flake seen cannot be stated" (m1-sum:17); fails closed | nobody |
| A-D1-17 | D1 (D1-LEAD-1) | The slow secret-scan tests pass on Windows without looser limits. | Split performance test | Claude | - | M1 | `1d44139` | M1 | D1-sum:48; rev/D1.md:69 | done (m1-sum:17) | done |
| A-D1-18 | D1 (N-1) | The catalog check notices changed extension functions on hosted Supabase. | Fingerprint per extension version | Claude | Hosted versions from a green staging catalog run (available since 2026-12-23) | M1 | New branch with three scenarios | M1 | D1-sum:49; rev/D1.md:74 | open: no `hosted_fingerprint` in the repo (m3b tip); not in the M1 documents | nobody |
| A-D1-19 | D1 | The worst accepted session fits into 128 MB, in the jobs consumer and in the session object. | Measure both at the cap on real Workers; encode the events file once | Claude | Staging | M3a; "or earlier if a cap is raised" | Measured peaks | M3a | D1-sum:50; rev/D1-c1b:63-79; rev/D1.md:209 | open: jobs figure "estimated, not measured"; session object measured locally (+47 to 60 MB); M3b and M4 add data to both | nobody |
| A-D1-20 | D1 (C2 SEC-3) | A session object that is lost and made again keeps the photo that exists. | Unit test | Claude | - | M3a | Test | M3a | rev/D1.md:84; rev/D1-c2:38 | not found in the M3a documents; the code was not traced to a verdict | nobody |
| A-D1-21 | D1 (C2 SEC-5, R-18); audit A-041, A-043, A-093 | The server refuses pictures with hidden data and checks that the background is blurred. | `media_check` job | Claude | - | M4 | M4-18 tests | M4 | rev/D1.md:85; d1-spec:156 | open, planned (m4 spec:85) | M4 |
| A-D1-22 | D1 (C2 SEC-6) | The microphone permission is used, or removed. | Header check | Claude | - | M3b voice | Voice recorder uses it | M3b | rev/D1.md:86 | done on `m3b/integration` (voice answers) | done |
| A-D1-23 | D1 (DB-6) | The old mirror function has no caller right, and older mirrors never win. | Revoke; sequence check | Claude | - | M3a, then M3b | `20261222130000_m3b_grant_revokes.sql:8` | M3a | rev/D1.md:90 | done: check in M3a (`writes.ts:56`), revoke on `m3b/integration` | done |
| A-D1-24 | D1 (DB-7); audit A-108 | A slow grader never holds a database transaction open. | Read, call, write in three steps | Claude | - | M5 | AT-M5 | M5 | rev/D1.md:91; rev/D1-chat-e3 re-review 4 | open, planned (m5 spec:54) | M5 |
| A-D1-25 | D1 (DB-9) | The default rubric every org gets can be graded. | Fix or stop the seed; test | Claude | - | "the next fix-forward migration" | Test | no milestone | rev/D1-r2:19 | open: `handler.test.ts:180-184` still pins that it is refused (m3b tip). M5 plans its own rubrics but does not name this | nobody |
| A-D1-26 | D1 (DB-10); audit A-003 | A long timeline is shown in full, and a cut is visible. | Paging with one shared constant | Claude | - | M4 | AT-M4-36 | M4 | rev/D1-r2:20; audit:106 | open: writer 1,000, reader 500 (`band-call.ts:17`, `routes.ts:38`); planned (m4 spec:366, 541) | M4 |
| A-D1-27 | D1 (DB-12) | Outage entries never share a number with another event when a session is mirrored again. | Test with two mirrors | Claude | - | M3a | Test | M3a | rev/D1.md:92 | open or unproven: `load.ts:168` still numbers the same way (m3b tip); M3a added repeated mirrors | nobody |
| A-D1-28 | D1 (n-7) | The recovery sweep stays fast with many sessions. | Index, plan at load | Claude | - | M4 | Query plan at the load test | M4 | rev/D1-db-m3:37 | not named in the M4 spec; no such index found (m3b tip) | nobody |
| A-D1-29 | D1 (SEC-W1-1, OPEN-13); audit A-096 | A full lobby does not lock out honest candidates; see ADR-032. | Test or read-back | Claude | Staging, Workers Paid | load test | Record with the supervisor | M3a, rest M8 | ADR-032:18-19, 36-54 | open; detail with the supervisor | M8 |
| A-D1-30 | D1 (chat E3) | Caching is still off on every live Hyperdrive config. | Staging and production smoke reads each config | Claude | Cloudflare token right | M8 | Smoke step red on a changed config | M8 | rev/D1-chat-e3 "DB Nit 4" | open (only the ops script sets it) | M8 |
| A-D1-31 | D1 (chat E3) | Database passwords can be changed without an outage. | New role per rotation; rehearsal | Claude, founder | - | M8 production ops | Rehearsal without a failed request | M8 | rev/D1-chat-e3 "Zero-downtime rotation"; ops README "Re-running and rotation" | open; not in the M7 or M8 lists I read | M8 |
| A-D1-32 | D1 (chat E3) | The extra round trip per query through Hyperdrive is affordable. | Measure in the load test | Claude | Staging | load test | Latency figure | M8 | rev/D1-chat-e3 "DB Nit 3" | open | M8 |
| A-D1-33 | D1 (chat E3) | Constant SQL without parameters cannot end a transaction. | `simple: false` in both database helpers | Claude | - | M3a | Test | M3a | rev/D1-chat-e3 "DB Nit 2" | open: not found (m3b tip) | nobody |
| A-D1-34 | D1 (chat E3) | When a client disconnects, Hyperdrive rolls the open transaction back; a lost connection does not crash the Worker. | Two fault tests on staging | Claude | Staging | "watch on staging" | Log of both cases | nobody | rev/D1-chat-e3 "Not confirmed", "DB Minor 3", re-review 5 | open; the 30 s timeout is the only backstop | nobody |
| A-D1-35 | D1 (OPEN-7) | The test package hash needs no second check in the database. | Lead or founder decision | Claude | - | - | A line in the spec | nobody | d1-spec:371, 930 | open: "Confirm no SQL canonicalisation is wanted" | nobody |
| A-D1-36 | D1 (R-12, D1-6); audit A-030 | The two signals that may already raise the band (paste, synthetic input) are right often enough. | 500-session study: precision 90 %, false alarms under 5 %; allow-list for assistive input | Founder + outside persons | 500 consenting adults, labelled | M4 on staging | Study report | M4 / M8 study | d1-spec:150, 570; audit:142; FQ:18 | open; founder default F-M4-1 lets blocked paste and synthetic input count before the study | M8 |
| A-D1-37 | D1 | A candidate who first says "adult" can still say "under 18", and is then blocked. | Founder answer, then a test | Founder | - | M3a | Answer in chat; test | Founder (row says M3a) | FQ:19; rev/D1-spec-r3a:21; audit A-046, A-047 | open: the first answer still stands (`20261222120000_m3b_candidate.sql:1938`) | founder |
| A-D1-38 | D1, M0a | The business gates have an owner and a date: design partner, counsel, item writers, Bedrock quota, speech vendor, calibration set, study, SMS and WhatsApp registration. | Each named and dated | Founder | - | before M8 | List with dates | Founder | FQ:14, 39; build-order:91, 122 | open; only the design partner has its own later row | founder |
| A-D1-39 | D1 (F1) | Pictures leave only with an audit row (F1). | Test or read-back | Claude | R2 settings (not in the repo) | M4 media, M8 | Record with the supervisor | M4 (revisit) | rev/D1-sec-m4:15; audit:681, 777 | open; detail with the supervisor | nobody |
| A-D1-40 | D1 (RR-2, RR-4, h.stop, n-1, n-5) | Small test and query notes of the D1 stream reviews are closed. | Unit tests | Claude | - | M3a | Tests | M3a | rev/D1.md:95; rev/D1-c2:54; rev/D1-db-m2:17; rev/D1-db-m3:35 | not named in the M3a documents; not checked one by one | nobody |
| A-AUD-01 | Audit A-001 (High) | One rule 6 item (A-001) is closed. | Test or read-back | Claude | - | M4; "before any real candidate" | Record with the supervisor | D1 FIX, now M4 | audit:104; FQ:37; m1-sum:199 | open; detail with the supervisor | M4 |
| A-AUD-02 | Audit A-002 (Low after re-read) | A flag that needs a picture counts only when the picture exists. | Card guard with the media check | Claude | - | M4 | Database test | M4 | audit:82, 105 | open, planned (m4 spec:311) | M4 |
| A-AUD-03 | Audit A-004 (Low after re-read) | A published test keeps the band engine it was published with. | Engine version in the pinned set | Claude | - | M4 | Tests of M4-2 | M4 | audit:84, 107 | open, planned (m4 spec:69) | M4 |
| A-AUD-04 | Audit A-005 | Two weak signals of one kind: Clear or Review. | Founder answer, property test | Founder | - | before a weak rule is validated | Answer | M4 / founder | audit:85, 108; FQ:44 | open with default "Clear" (F-M4-5) | founder |
| A-AUD-05 | Audit A-006 | Only assigned people read the evidence timeline. | Policies and pgTAP | Claude | - | M4 | AT-M4-31 | founder, then M4 | audit:80, 109; FQ:41 | open, planned with default "assignment needed" (m4 spec:98) | M4 |
| A-AUD-06 | Audit A-007 | The picture that leaves the device is the blurred one. | Test on the uploaded bytes | Claude | - | before more camera use | M4 test 19 | D1 follow-up | audit:86, 110 | open: only the pure function is tested; planned (m4 spec:524) | M4 |
| A-AUD-07 | Audit A-008 (Low after re-read) | The guard against banned features also knows stress, mood, embeddings and similar words and packages. | `never-build.test.ts` | Claude | - | M4 | Self-tests | M2 close, M4 | audit:87, 111 | open (no hit, m3b tip); planned in M4 except address words and the wider package list (m4 spec:434) | M4 |
| A-AUD-08 | Audit A-009, A-038 | The results list shows the cutoff each person was measured against. | Test with two versions | Claude | - | M6 | Test | M2 B2 or M6 | audit:81, 112 | open: one header value, "it cannot change" (`ResultsPage.tsx:66`, m3b tip). The M6 spec does not name it, though M6-2 moves the cutoff to triage | nobody |
| A-AUD-09 | Audit A-010 = A-013 | The catalog check has no leftover exemption for the job ledger table. | Remove the row, add a stale-entry check | Claude | - | M2 CLOSE | MT-11 without the row | M2 lead | audit:79, 89, 113, 116 | open: `MT-11.sql:94` (m3b tip) | nobody |
| A-AUD-10 | Audit A-011 (Low after re-read) | The slot functions take the invitation only from the verified token. | Test per caller; note in ADR-030 | Claude | - | M2, M3a | Test | M2, M3a | audit:67, 114 | open in part: the functions still belong to the api role (`m2_drives.sql:1649`); callers pass the token's id | nobody |
| A-AUD-11 | Audit A-012 | Nobody can lower the number of database tests unseen. | Ratchet against the last closed milestone | Claude | - | M2 REVIEW | Floor at tag | M2 lead | audit:75, 115 | done in effect: `m3a-reviewed` holds 5,411 and the ratchet reads `m*-reviewed` tags. The per-file floor was not built | done |
| A-AUD-12 | Audit A-014 | The upload tables have allowed and denied cases for every role. | pgTAP | Claude | - | M2 FIX | M2-REV-7 cases | M2 | audit:76, 117 | done (`rls_m2_uploads.test.sql:691-754`, M2 FIX) | done |
| A-AUD-13 | Audit A-015 | A new table without database tests turns the check red. | Meta-test over the catalog | Claude | - | before new tables merge | Red on a planted table | M2 lead | audit:90, 118 | not found (m3b tip). CLAUDE.md asks for tests with every table; nothing enforces it | nobody |
| A-AUD-14 | Audit A-016 | Lifetime of entries in the staging outbox (A-016) is settled. | Test or read-back | Claude | - | D1 CLOSE or M2 | Record with the supervisor | D1 CLOSE or M2 | audit:91, 119 | open; detail with the supervisor | nobody |
| A-AUD-15 | Audit A-017 | Tests of the org sign-in check are strengthened (A-017). | Test or read-back | Claude | - | M2 REVIEW | Record with the supervisor | M2 REVIEW | audit:92, 120 | open; detail with the supervisor | nobody |
| A-AUD-16 | Audit A-018 | Coverage rests on server-side facts only (A-018). | Test or read-back | Claude | - | M4 | Record with the supervisor | M4; "decision needed before pilot" | audit:93, 121 | open; detail with the supervisor | M4 |
| A-AUD-17 | Audit A-019 | A short database outage at the start costs the candidate no test time. | Test: start call down for N seconds | Claude | - | M3a | Test | M3a | audit:88, 122 | open: M3a kept the start path on purpose (A-15, m3a-spec:69) and gives only the 20,000-start capacity to M8, not the lost seconds | nobody |
| A-AUD-18 | Audit A-020 | A session that can never finish does not block the sweep. | Marks table and tests | Claude | - | M3a | `rls_m3a_sweep` | M3a | audit:95, 123 | done (`20261222090000_m3a_sweep_marks.sql`, ruling W1-14) | done |
| A-AUD-19 | Audit A-021 | A mail whose outcome is unknown is never sent twice. | Consumer tests | Claude | - | M2 | M2-REV-4 tests | M2 | audit:68, 124 | done in M2 FIX: it ends as failed and is not sent again. Real SES stays with M8 | done |
| A-AUD-20 | Audit A-022 | A refused team invitation leaves no login account behind. | Database test; clean-up | Claude | - | M2; M7 at the latest | No orphan account | M2 / M7 | audit:96, 125 | open: no delete call in `workers/jobs/src/members` (m3b tip); the M7 spec does not name it | nobody |
| A-AUD-21 | Audit A-023 | Team invitations work on staging (DC-M1-5). | Pass the public Supabase address to the jobs Worker; invite one member on staging | Claude, founder sets two secrets | `MEMBER_INVITE_PEPPER`, `SUPABASE_SECRET_KEY_JOBS` | M1 staging half | One member provisioned on staging | M1 staging half | audit:94, 126; m1-sum:110 | open: the deploy step still passes only two values (ci.yml:364-375, m3b tip) and `wrangler.jsonc` has none, so the founder's two secrets alone will not make it work | nobody |
| A-AUD-22 | Audit A-024 | The rules of the secret scanner are extended (A-024). | Test or read-back | Claude | - | M2 CLOSE | Record with the supervisor | lead, before M2 CLOSE | audit:78, 127 | open; detail with the supervisor | nobody |
| A-AUD-23 | Audit A-025 (Low after re-read) | No Worker or shared package can print unredacted text. | `no-console` lint rule; hygiene test over all of `workers/jobs` | Claude | - | M2 | Lint red on a planted call | M2 | audit:97, 128 | partly: hygiene tests for messaging and mirror exist; no lint rule | nobody |
| A-AUD-24 | Audit A-026 (Low after re-read) | Contact keys can be replaced and old rows re-encrypted. | Rehearsed rotation | Claude | - | M7 | Rotation test | M2; M7 for deletion | audit:77, 129 | open: M7 plans a corrected-contact path (OPEN-M7-2) and a `key-rotation.md`; re-encryption is not specified | M7 |
| A-AUD-25 | Audit A-027, A-111, A-119 | An open founder question about the repository is answered. | Test or read-back | Founder | - | - | Record with the supervisor | founder | audit:98, 130; FQ:30 | open; detail with the supervisor | founder |
| A-AUD-26 | Audit B-001 | Every jobs queue has its own login on staging. | Hyperdrive check | Claude, founder | - | M2 | Nine ids | M2 | audit:64, 131 | done (`40f6d362`) | done |
| A-AUD-27 | Audit B-002 to B-007 | D1, M1 and M2 merge without losing fixes. | Merges | Claude | - | CLOSEs | Merged | D1, M1, M2 CLOSE | audit:65-74, 132-137 | done or refuted (B-003): all three are on `main` | done |
| A-AUD-28 | Audit, unfinished part | The ten areas the audit never reached are reviewed: spec against code for M0a, M0b, D1 (two), M1 (two), M2; process docs; review docs; shared packages. Six more had only a nine-minute sweep. | Fresh-context review per area | Claude | Usage budget | before real candidates | Report per area | nobody ("optionally") | audit:3, 13, 646-657; FQ:36 | open. M1, M2 and M3a had their own reviews since; M0a, M0b and D1 were not read again | nobody |
| A-AUD-29 | Audit, 74 of 109 findings below High without second reader; Lows | Each remaining Low is fixed, accepted or given an owner. | Triage table | Claude | - | M8 ("zero open Critical/High" does not cover Lows) | Table in build-notes | "build-notes 2026-12-05" | FQ:36; BN:678 | open: 88 Lows are named in no later document (ids in the section "Unowned") | nobody |
| A-AUD-30 | Audit A-068, A-071 (rest), A-074, A-076, A-077, B-022 | The api hardening the auditors put at M8 is done: a limit on how long old sign-in keys are trusted, retry keys on create calls, security headers on JSON, failed candidate calls reported, import pictures cleaned, zip reader hardened. | One test each | Claude | - | M8 | Tests | M8 (named by the auditors only) | audit:180, 183, 186, 188, 189, 245 | open or not re-checked; only the zip reader (m1-sum:113) and the draft half of A-071 (m5 spec:324) are in a milestone document | M8 |
| A-AUD-31 | Audit A-092, B-017; M0a SPEC-F3 | The candidate app is built for the production address, not the staging one. | Header template; `check-headers` refuses `workers.dev` for production | Claude | Production domain | first production deploy | Served header on production | M8 | audit:204, 240 | open: the staging address is a literal in `_headers` (m3b tip); "deploy blocker for production" | M8 |
| A-AUD-32 | Audit A-114, B-010 | Key use follows the rules of A-114 and B-010. | Test or read-back | Claude, founder (IAM policy) | AWS policy page | F-2 | Record with the supervisor | M2 | audit:226, 233 | open; detail with the supervisor | nobody |

## 2. Search log

Read in full: the three summaries; `reviews/M0a.md`, `M0b.md`, `D1.md`; `build-order.md`; HANDOFF-M3B; HANDOFF (m1i); SPEC-M1-M2 (tables shortened). By pattern: all other M0a, M0b and D1 review files, the three specs, all ADRs, `scripts/ops/README.md`, LOG, FOUNDER-QUEUE, build-notes, founder-steps, setup-checklist. Audit: summary, all 35 second-reader verdicts, all finding titles, owners and fixes, the section "Could not verify"; not every evidence cell. To check closure: summaries and reviews of M1, M2, M3a and the specs of M3a to M7 by finding id.

Lines that match, case-insensitive (`grep -ciE`), per file group:

| Pattern | Summaries (3) | Reviews M0a (17) | Reviews M0b (5) | Reviews D1 (31) | Specs (3) | Full audit (1) | Progress and notes (6) | ADRs + ops README |
|---|---|---|---|---|---|---|---|---|
| `deferred gate` | 6 | 0 | 0 | 0 | 6 | 3 | 10 | 0 |
| `defer` | 12 | 30 | 7 | 6 | 45 | 8 | 25 | 1 |
| `\bM8\b` | 7 | 4 | 0 | 4 | 4 | 11 | 45 | 6 |
| `before any real` | 0 | 0 | 0 | 0 | 0 | 1 | 3 | 0 |
| `real candidate` | 1 | 0 | 0 | 1 | 0 | 2 | 8 | 0 |
| `before the beta` | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| `closed beta` | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 0 |
| `later milestone` | 0 | 0 | 1 | 0 | 1 | 3 | 2 | 0 |
| `\bowner\b` | 18 | 27 | 43 | 32 | 97 | 47 | 35 | 5 |
| `known gap` | 1 | 1 | 0 | 2 | 3 | 0 | 5 | 0 |
| `accepted` | 5 | 15 | 3 | 64 | 42 | 20 | 30 | 60 |
| `not met` | 1 | 3 | 0 | 2 | 3 | 0 | 2 | 0 |
| `not measured` | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |
| `not proven\|unproven\|not proved` | 0 | 0 | 1 | 1 | 0 | 1 | 1 | 2 |
| `not run\b` | 0 | 6 | 2 | 10 | 7 | 13 | 3 | 2 |
| `still open` | 1 | 1 | 0 | 4 | 0 | 1 | 4 | 0 |
| `residual` | 1 | 17 | 2 | 13 | 6 | 5 | 8 | 2 |
| `manual` | 2 | 1 | 1 | 4 | 7 | 3 | 5 | 0 |
| `by hand` | 1 | 2 | 1 | 1 | 3 | 8 | 4 | 4 |
| `real device\|real phone\|real laptop` | 0 | 0 | 0 | 0 | 0 | 0 | 2 | 0 |
| `production` | 2 | 6 | 2 | 25 | 20 | 24 | 10 | 4 |
| `\bprod\b` | 3 | 1 | 1 | 4 | 3 | 5 | 19 | 3 |
| `TODO` | 0 | 5 | 1 | 3 | 1 | 16 | 0 | 0 |
| `\buntil\b` | 2 | 4 | 5 | 14 | 37 | 24 | 71 | 15 |
| `\bH[0-9]+\b` | 11 | 28 | 24 | 14 | 67 | 1 | 35 | 5 |
| `OPEN-` | 2 | 0 | 0 | 10 | 45 | 8 | 17 | 5 |
| `\bDC-` | 5 | 2 | 20 | 19 | 69 | 8 | 28 | 24 |
| `not verified` | 1 | 3 | 1 | 2 | 0 | 16 | 0 | 0 |
| `follow-up` | 1 | 7 | 0 | 4 | 4 | 5 | 9 | 2 |

Also searched: every finding id (`M0B-*`, `B0-*`, `B2-*`, `B4-*`, `FR-*`, `D1-*`, `D1R-*`, `DB-n`, `SEC-n`, `N-n`, `S3B-n`, `D6` to `D8`, `E3`) and every audit id `A-nnn`, `B-nnn` in all later documents. 31 audit ids appear in one: A-001 to A-007, 018, 026, 027, 035 to 037, 042, 044, 045, 049 to 051, 053, 060, 061, 067, 071, 073, 081, 093, 097, 106 to 108. No `B-nnn` appears in any.

## 3. Items the plan itself places after M8

| Item | Plan line | Phase | Note |
|---|---|---|---|
| External accessibility audit; TalkBack (needs phone mode) (ABH-25) | plan:198 "External audit before launch (Phase 2)"; plan:515; build-order:12 | Phase 2 | "proposed exception, pending founder confirmation (Q58)"; see contradiction 1 |
| Difficulty of question variants measured from answers (ABH-7, within 0.1) | build-order:12; plan section 5 (ABH-7) | M10, Phase 1 | Same open question Q58, Q-M1-3 |
| Parental consent for under-18s | plan:105, 514, 543; ADR-014 | Phase 2 | Blocked at launch |
| Penetration test by a CERT-In-listed firm | plan:248, 492; build-order:116 | M13, Phase 1 | "an AI review does not replace this" |
| Single sign-on (SAML) | m0b-spec:46 "later phase" | later | No milestone named there |
| Video answers | plan:154, 671 | Phase 2 | Not a gate, listed for completeness |
| Fairness gaps per release | plan:602; build-order:109 | M11 | M4 and M5 put a first split of the study at M8 |

## 4. Where two documents disagree

1. **External accessibility audit:** plan:198 says Phase 2, plan:582 with 603 makes "external audit" a launch criterion. Rule 6 calls the exception "proposed"; Q58 is still open (BN:69, 392).
2. **Restore time:** plan:595 says 4 h, plan-conflicts #16 says 2 h (the founder's answer, wins). Recovery point: Linear 15 min, plan and #16 say 2 min.
3. **Audit triage that was never written:** FQ:36-37 says "The autopilot triages the Mediums into owner milestones (build-notes 2026-12-05)". The build-notes row of that day (BN:678) handles A-027 only. The M4 to M7 specs later took up some findings on their own.
4. **Audit figures:** FQ:36-37 (the same row twice) says 11 of 25 areas, 26 Medium, 93 Low. The final report says 17 of 27 areas, 35 Medium, 109 Low (audit:1, 11-12).
5. **"No open High":** D1-sum:11 says "No open High or Medium"; D1-sum:54 lists a known High (W2-17), and A-001 (High, found 2026-11-28) is not in the D1 summary at all. M1-sum:199 notes that.
6. **M0b Lows given to M1:** M0b-sum:62, 67 gives M1 about 15 items. M1-spec section 1.5 (lines 62-77) takes six of them. M1 is closed; the rest have no home.
7. **D1 items given to M3a:** D1-sum:43-50 names M3a. No M3a spec, summary or review names D1R-DB-2, D1R-SEC-1, D1R-SPEC-7 or D1-DB-2. M3a is closed.
8. **M0B-DB-1:** the review asks for a revoke or guards in M7 (rev/M0b:46, 108). The M7 spec plans only a warning in the runbook (193) and gives the owner's DELETE right back on listed tables for erasure (63).
9. **Workers Paid:** D1-sum:61 says "decide before any load test (M3a)". The load test moved to M8 on 2026-12-22, so the decision has no date.
10. **`braces` ignore:** M0a-sum:53 says it stops on 2027-01-11 in `osv-scanner.toml`. That entry was deleted on 2026-10-24; the ignore in `pnpm-workspace.yaml` has no end date.
11. **AWS keys:** environments.md and FQ:6 list two AWS secrets in GitHub; ADR-034:12 and SPEC-M1-M2 F-2 say "GitHub and CI hold no AWS keys".
12. One row of the queue about a repository setting is out of date; detail with the supervisor.
13. ADR-027 and `ci.yml` describe the start of deploys differently (founder, 2026-10-14).
14. **setup-checklist lines 6 to 9** (private repo, Workers Paid first, three Supabase projects, separate AWS account and ECS) contradict the founder answers in BN:18, 69 and the public repo.
15. **environments.md** still says: `API_STAGING_ORIGIN` not set, SES status unknown, any branch may deploy to `staging`, and an `apac` Bedrock profile that "needs a founder decision". FQ and BN show all four settled.
16. **Test floors and audits:** the audit's A-012 says the ratchet stands at M0b; the later tags moved it to 5,411. Outdated, not wrong.

## 5. Rows without an owner today

44 rows:

- A-M0a-04
- A-M0a-11
- A-M0a-14
- A-M0a-22
- A-M0b-10
- A-M0b-11
- A-M0b-13
- A-M0b-14
- A-M0b-15
- A-M0b-17
- A-M0b-19
- A-D1-02
- A-D1-10
- A-D1-11
- A-D1-12
- A-D1-13
- A-D1-14
- A-D1-15
- A-D1-16
- A-D1-18
- A-D1-19
- A-D1-20
- A-D1-25
- A-D1-27
- A-D1-28
- A-D1-33
- A-D1-34
- A-D1-35
- A-D1-39
- A-D1-40
- A-AUD-08
- A-AUD-09
- A-AUD-10
- A-AUD-13
- A-AUD-14
- A-AUD-15
- A-AUD-17
- A-AUD-20
- A-AUD-21
- A-AUD-22
- A-AUD-23
- A-AUD-28
- A-AUD-29
- A-AUD-32

**Low audit findings that no later document names** (88; the auditors proposed a milestone for each, nobody took them over): A-028 to A-034, A-038 to A-041, A-043, A-046 to A-048, A-052, A-054 to A-059, A-062 to A-066, A-068 to A-070, A-072, A-074 to A-080, A-082 to A-092, A-094 to A-096, A-098 to A-105, A-109 to A-120, B-010 to B-025. Some are certainly settled by later work without the id (for example A-054, A-096, A-120, B-014, B-020, B-021); I did not check each. Medium findings that the second reader lowered to Low: A-002, A-004, A-008, A-011, A-025, A-026, B-001, B-002, B-004, B-005, B-006, B-009 (B-003 refuted).

## 6. Operator duties met along the way

- After every staging run whose "Apply migrations" step passed: tag the commit `staging-applied-<run id>` and push the tag (ops README, "First staging deploy"). My clone has no such tag after 41370292621, although runs 51245264202 and 51260358317 on `main` followed; not checked on GitHub.
- Before the first deploy of a new login: deploy, let it stop at "Check the Hyperdrive bindings", run `staging-worker-secrets.mjs --yes`, commit the printed ids, deploy again.
- Re-running that script is the password rotation. Database calls fail for tens of seconds: "Run it when no candidate is in a test". After a final error 2013 wait 5 minutes, run once more; look for duplicate `trace-staging-*` configs first.
- Hyperdrive: 9 of 10 free configs are used; 45 connections in the worst case; whether the pooler allows that is "not yet checked" (ADR-031:72-74).
- Candidate key: make the pair outside the repo, delete the private file after `secret put`, rotate by `docs/infra/candidate-token-keys.md`, run `candidate-key-probe.mjs` after every staging deploy or rollback. REV-16 is due before the first rotation.
- `create-org.mjs` needs `--grievance-contact`, or no test of that org can be published.
- Smoke users: two, one role each; run the enrol script once per user (a second run adds a second factor; remove the first one in the dashboard).
- Audit partitions: create the next months before 2027-09, then monthly (M7 script).
- Start `e2e-local` by hand on a PR head until M3b is on `main`; a skipped job counts as passed.
- Dated or undated advisory ignores: look again before 2027-01-11 (`braces`) and at M8.
- Free Supabase projects pause when idle; CI deploys keep staging awake (BN:130).
- Never: a real address in the demo outbox (only `@example.test`), or a real candidate before M8. Staging runs leave synthetic tests, sessions and photos behind until M7 can delete (d1-spec:825).
- Session end: `scripts/backup.sh`, gitleaks, plain push of the milestone branch and tags.
