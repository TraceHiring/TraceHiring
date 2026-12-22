# Milestone M3a review — Session authority
2026-12-22 · Lead: Opus 5.6 session that wrote none of the M3a code (`trace-milestone-review`, second-opinion mode: the
Docker stack is shared, so database, E2E and full-suite gates rest on Linux CI). Three fresh Opus 5.6 reviewers ran
read-only: spec and session authority, security and privacy, database and mirror. The lead re-ran every proof named
below or read the code before a finding was written down. Commit range **`ad66a37..dca7d81`** (`ad66a37` is the
merge-base with `trace/m2/integration`): 192 commits, 326 files, +51,693/−2,102. Spec
`specs/m3a-session-authority.md` revision 3; its §1.8 wins. During the review `m3a/integration` moved to **`c3c1842`**: six commits of tests, one E2E script, test limits and documents, no product
code. They were read too, and the verdict holds for that tip.

## Verdict: BLOCK
Three High findings; the first two are open, the third is closed on `c3c1842`:
- **M3A-REV-1 (rule 5):** the W2-17 fix has a gap. Some links that arrive changed still open the test of the candidate
  who used the tab before.
- **M3A-REV-2 (exit gate “no answer lost”):** in a test with timed sections, an answer typed in time is thrown away when
  a credited outage follows it.
- **M3A-REV-3 (exit gate “Postgres unavailable 30 min”):** AT-M3a-13 cannot pass at `dca7d81`, and was red on Linux
  three times out of three. **Closed:** with the corrected test (`0149213`, in `c3c1842`) it passed at full length on Linux,
  run 51079962195.

By the letter of the skill's severity table, the first two could be called Critical (a product rule, data loss). They
are High here because each needs a special case: one browser tab shared by two candidates plus a changed link; an outage
that begins just before a section ends. In REV-2 the page also tells the candidate that a change was lost. The verdict
is BLOCK either way.

The rest holds up well. The credit and suspension arithmetic, stream carry, deduplication, chain, candidate gateway,
row-level security, rule 9 and rule 3 were attacked and held. No acknowledged answer was lost in any test. The FIX round
is small: two High and seven Medium findings are open, and none asks for a redesign.

## Gates
| Gate | Command | Result | Notes |
| --- | --- | --- | --- |
| G1 | `pnpm install --frozen-lockfile` | PASS | Run here, exit 0 |
| G2 | `pnpm typecheck` | PASS (EVIDENCE: CI run 51077860379, 51077920395, job `static`) | Both on `dca7d81` |
| G3 | `pnpm lint` | PASS (same runs) | |
| G4 | `pnpm test` | **PASS, unstable** | Green twice, red once on the same commit (51078957361): one test race, M3A-REV-11. Candidate 655 of 656 there |
| G5 | `pnpm test:rls` | PASS (EVIDENCE: CI job 157715126157) | 72 files, catalog 172 and rls 5,408, both exactly at their floors |
| G6 | `pnpm build` | PASS (job `static`, same runs) | |
| G7 | E2E | **FAIL on `dca7d81`, PASS since `0149213`** | `e2e-local` green on `dca7d81` (51078957361, 37 passed, 2 skipped by design). `e2e-m3a-chaos` red on `dca7d81` (51077920395): AT-M3a-01 green, AT-M3a-13 red. On `0149213` (51079962195) both green in 58.7 min; only that spec file differs from `dca7d81`. `c3c1842` itself has no E2E run yet |
| G8 | `pnpm audit --prod --audit-level=high` | PASS | Run here: no known vulnerabilities; job `security` green |
| G9 | gitleaks | PASS | Run here over the range: 175 commits, no leaks. Full history: job `security` |
| G10 | skip and only grep | PASS | Only the environment guards of the E2E files; no `.only`, `xit` or `todo` |
| G11 | escape hatches | PASS | 37 → 88 hits without the generated Worker types. The new ones are lint-rule fixtures (strings) and prose; no new real `any` or `@ts-ignore` |
| G12 | coverage of critical modules | **NOT RUN** | The repo has no coverage tool, and the edge tests run in workerd, which V8 coverage does not reach (M3A-REV-10). Partial substitute: 40 mutations of the M3a guards, 33 caught, 6 of the 7 others enforced by a second rule |
| G13 | accessibility | Not due | `docs/build-order.md` puts axe and the keyboard-only run in the M3b exit gate |
| G14 | load | Deferred | AT-M3a-27, to M8 by the founder (below) |

An earlier `e2e-local` on this tip (in run 51077920395) failed before any test: the runner's port 54322 was taken.

## Exit gate (from build-order.md)
| Item | Evidence | Would it fail if the product broke? | Status |
| --- | --- | --- | --- |
| Network gone 20 min: no answer lost, time credited, item hidden | AT-M3a-01 `e2e/tests/m3a-chaos-network.spec.ts`: green on Linux on `9297c2e`, `b86d745` and `dca7d81` (gap 1,208.1 s, credit 1,208 s, item gone at 118.3 s) | Yes, strong: final answers, credit, screen, database and chain are compared. Only a test **without** timed sections | **Open: M3A-REV-2** |
| Postgres gone 30 min: tests go on | AT-M3a-13 `e2e/tests/m3a-chaos-postgres.spec.ts` | Yes, since `0149213`: both candidates submit in the cut (1,800 s, 100 connections refused); afterwards one final, one score and one band each, landed after 339 s and 155 s and unchanged in a quiet period; answers and chain compared. At `dca7d81` it always failed | Met on `c3c1842` (run 51079962195) |
| Duplicate and out-of-order events | AT-M3a-07 `session-do.autosave.test.ts`, `session-do.origin.test.ts` | Yes | Met |
| Resume on a second device | AT-M3a-14 `e2e/tests/m3a-second-device.spec.ts` | Yes | Met |
| Deadline auto-submit | AT-M3a-15 `e2e/tests/m3a-deadline.spec.ts`, `session-do.timer.test.ts` | Yes; a 5-minute test (B4-1), page open and page gone | Met |
| Candidate cannot extend time | AT-M3a-16 `session-do.client-time.test.ts`, api `token.test.ts` | Yes; accepted risk A-28 | Met |
| Under 18 blocked by the server | AT-M3a-17 gateway `age.test.ts`, edge `start.test.ts`, `rls_m3a_gateway` | Yes | Met |
| Consent hash per session | AT-M3a-18, second-device spec (hash of the text on the screen) | Yes | Met |
| OTP brute force limited | AT-M3a-19 `otp-bruteforce.test.ts` | Yes | Met |
| Load test, 1 to 2k sessions on staging | AT-M3a-27: not run, script not written | No test | Deferred to M8. Chat A reports the founder's answer of 2026-12-22, “Postpone to M8” (spec B4-4, `79b86b0`) |

Other rows of spec §14: AT-M3a-02 is strong, but no test returns after the tail window (REV-6). 03, 06, 08 to 12, 20 to
26, 28, 30 and 32 have the tests the spec names; 10, 11 and 20 to 23 were checked in depth by the database reviewer, the
others in part by title. AT-M3a-31 does not cover REV-6 to REV-8. No test was weakened in the range: every removed case
matches a ruling (W2-2, W2-3, W2-9, W2-13) or moved to the gateway.

## Findings
Owner of every row is the lead; “M3a FIX” means before the confirming re-review.

### High
| # | Check | file:line | Problem | Proof | Smallest fix |
| --- | --- | --- | --- | --- | --- |
| M3A-REV-1 | R5, W2-17 | `apps/candidate/src/boot.ts:26-39`; `App.tsx` `open` | `badLink` needs a non-empty fragment. A link that reaches the page in a changed form without one counts as a plain reload, so the stored session of the previous candidate in that tab opens, and the second person sees and can edit it. Older than M3a (D1), so also in `main`; listed as fixed in the Wave 2 table | A mounted `App` with a stored session: three changed forms open it, the control does not. Re-run by the lead. Exact cases are in the shared notes, not here | Treat every unexpected address as a damaged link (no ruling needed). The case without any trace of a link changes W2-17: see question 1. Tests in `link.test.tsx` and one real-browser case |
| M3A-REV-2 | C4, C11, ABH-21, A-12 | `workers/edge/src/session-core.ts:1842`, `:2118` | A carry on a running session is checked against the section clocks at the **return**. A section that closed in the first 120 s of the outage is then long past its 60 s grace, so an edit typed before its deadline is refused. On a **suspended** session the same edit is accepted (the clock stands at the pause). E31 and A-28 give up the lost seconds, never the edits | Real `SessionCore`, timed sections: last contact 340 s, choice at 350 s, section ends at 400 s, back after 20 min → `refusedSeqs: [5]`, no answer. The same with no resume left → stored. Re-run by the lead | Keep the pause instant on the stream in `#retire` and check its carried answers against the clocks at that instant. Test in `session-do.pause.test.ts`, whose E31 case carries no edit, and one timed test in E2E |
| M3A-REV-3 | H1, exit gate | `e2e/tests/m3a-chaos-postgres.spec.ts:182` | The spec compares the edge's reference with the screen's text, which has `TR-` in front: always false. It stops at A's submit, so “after recovery each result exactly once” was never tested. `docs/milestones/M3a-summary.md` §1 and §3 send the reader to `HANDOFF.md` for the result, where there is none | Red in 51070407283, 51072890743 and 51077920395, same line | Merge `0149213` from `m3a/b4-merge`; name the red runs in the summary. **Closed** in `c3c1842` with run 51079962195; the summary text is still to do |

### Medium
| # | Check | file:line | Problem | Proof | Smallest fix |
| --- | --- | --- | --- | --- | --- |
| M3A-REV-4 | R5, R9, W2-17 | `App.tsx` `linkArrived` | A damaged link that arrives in an open **lobby** page is dropped without a word. A second person can go on in the first one's flow: their consent, photo and start count for the first candidate. (Raised by chat B's reviewer) | Test: the rules screen stays, and Start sends the first candidate's lobby token and opens their session | In every step before the test show “This link cannot be used”; in a running test change nothing |
| M3A-REV-5 | P1, P4, SEC-11 | `packages/shared/src/session-chain.ts:175-195` | `chain.ndjson` is said to hold no content, but an answer's leaf is a plain hash of a very small input, and its other fields are in the files beside it. Whoever reads the evidence bucket can rebuild typed text, deleted text included. An erasure that keeps the chain would keep the answers | A test recovers three typed letters and their deletion in under a second (item and time window assumed known). No app role reads the file today | Hash the raw serve nonce in the leaf instead of its hash: it is random and never leaves the object. Do it before the first real session, since stored chains fix the format. Amend A-10 and SEC-11 |
| M3A-REV-6 | W2-16.3 | `App.tsx:223-225` | After a power cut and a new login past the tail window (or on a finished session) the page never says that edits on this device were lost. `lockedEdits` of `83f42a1` runs only when a stored token can still attach | Test: one edit on the device, none at the edge, no notice. `steps/suspended.test.tsx:178` drives the case without asserting it. The finished-session path was read, not run | Return `sessionId` in those two start answers and count before the screen |
| M3A-REV-7 | W2-16.4 | `test/Test.tsx`, `App.tsx`, `session-store.ts` | The loss notice should stay until the candidate confirms a submit, but it lives in memory only: a reload removes it, and the records are gone by then | `recover` with a real buffer: `refused` 1, after a reload 0 | Keep the number with the stored session; clear it on a confirmed submit |
| M3A-REV-8 | W2-16 | `test/Test.tsx:549-552` | Edits the edge refuses on the **live** stream are only reverted. With timed sections the screen has moved on, so the candidate cannot notice, and a confirmed submit goes through | Edge half by test: 115 s offline, edit 35 s before the section deadline → refused, nothing stored. App half read | Count them and show the same notice, or say in §1.8 that W2-16 is about recovery only |
| M3A-REV-9 | I-M3a-7, AT-M3a-22 | `supabase/catalog-checks/MT-16.sql:92-122`, `:226-228` | The check that no function a candidate reaches can forge its claims misses calls through an operator, a cast, a domain, an aggregate, a quoted name, or SQL inside a string. Nothing in the migrations does this today | 8 probes on all 40 migrations in an in-memory Postgres: none found by the check, 7 of them changed the claims | Fail on any operator, cast, domain, aggregate or quoted name in the four schemas; add the XML and `ts_stat` functions; one fixture each |
| M3A-REV-10 | G12 | `package.json` | No coverage tool exists, though the skill asks for 90 % on session authority, scoring and RLS “from M3” | No coverage package or script | A coverage run for `workers/edge` (Istanbul, since it runs in workerd) and the scoring packages, or a recorded ruling. **M3b** |
| M3A-REV-11 | G4 | `apps/candidate/src/buffer/buffer.test.ts:677` | A required check is red at random: the test gives up after 400 quick rounds while real WebCrypto still works on another thread | Red in 51078957361. The same error every time with the key import slowed by 150 ms. A test fault only | **Closed** in `c3c1842` (`8a67fd6`, read: right) |

### Low
| # | file:line | Problem | Fix, owner |
| --- | --- | --- | --- |
| M3A-REV-12 | `session-core.ts:840-845` | If the alarm never fired and the first request comes after the tail window, a login still gets a tail grant and the buffer key (shown at 3 h); events are refused | Run `#settleSuspended` on the result of `#suspend`. M3a FIX |
| M3A-REV-13 | `session-core.ts` `attach` | No rate limit on a suspended (new) or finished (older) session; a token holder can loop it on their own object | Limit before both branches. M3a FIX |
| M3A-REV-14 | `20261222090000_m3a_sweep_marks.sql:90` | A session whose invitation stayed `otp_verified` is never swept. The runbook covers lost edge messages, not messages that reached the dead-letter queue: then neither its log line nor `SessionStrandedError` appears. No answers are at stake (the candidate never got a token) | List such rows after the grant, or complete the runbook. M3a FIX |
| M3A-REV-15 | `20261211010000_m3a_sessions.sql:150` | No pgTAP case fails if the guard stops refusing `revoked` and `expired` | Two assertions. M3a FIX |
| M3A-REV-16 | `scripts/ops/candidate-key-new.mjs:82-86` | With no usable key on the api the tool refuses, also with `--exposed`, and the runbook has no entry for it | Accept that state with `--exposed`; add “replace, never delete” to the runbook. Before the first rotation |
| M3A-REV-17 | `.github/workflows/ci.yml:143` | `e2e-local` runs by itself only for `d1/` pull requests, so a break in AT-M3a-02, 14, 15 or 18 leaves an M3a or later pull request green | Run it on pull requests to `main`, or make a dispatch a CLOSE step. M3b |
| M3A-REV-18 | `buffer/recover.ts:294-299` | When a session ended while an answer was on its way, edits the edge may have are told as lost (read only) | Softer wording. M3b |
| M3A-REV-19 | spec B4-4 on `m3a/b4-merge` | The founder's words are “Postpone to M8” for the load test. The ruling adds that no Hyperdrive config is needed to close (F-M3a-4 is still open) and that no real candidate takes a test before M8 | Mark both as the lead's reading. M3a FIX |
| M3A-REV-20 | `scripts/test-concurrency-local.mjs:1017` | The comment names the old lock (`FOR NO KEY UPDATE`) | Correct it. M3a FIX |

### What no reviewer had seen before
- **`15f5e68`:** the link race, remount per link, late answers of the old link, the same link on dead-end screens and the
  back/forward cache are right (the last in real Chromium). Its damaged-link rule is too narrow: REV-1 and REV-4.
- **`83f42a1`:** the edge change is right (a held signal no longer anchors a stream; tests at both sides of the edge). The
  counting is right within one page and never crosses sessions; it is lost on a reload and after a new login: REV-6 and
  REV-7. Several rounds of a suspended recovery can count an edit twice; the screen shows only yes or no.
- **`bd2ddfb`:** five small, correct changes to tests and documents.
- **`apps/candidate/vitest.config.ts`:** no assertion changed and a hang still fails. It does not cure REV-11.
- **`0149213`, `60df5ac`, `8a67fd6`, `c3c1842`:** read; right. The last one gives every package the 30 s limit; no assertion
  changed.

## Product rules R1–R15
- **R1, R2:** no new route, job or function sets an outcome; no quality code reads session authority. Holds.
- **R3:** the counters and `session_disconnects` are readable by no app, quality or integrity role, view or function; the
  stages take submitted sessions only. Holds. For information: a credited outage lowers evidence coverage, so a long one
  can give “Insufficient evidence”, never a concern (plan §7, E29).
- **R4, R6, R8, R10–R15:** not touched by the range (diff and greps).
- **R5:** **open, REV-1**; REV-4 beside it. At the database every token type, empty, malformed, cross-invitation and
  cross-organisation claim reads and writes nothing foreign.
- **R7:** nothing on the never-build list was added.
- **R9:** holds at the gateway, the object, both mirror stages and the database; answers are set once.

## Regressions and changes since last review
- None found in M0 to M2 behaviour. Every re-derived database function was compared with its newest version; no older rule
  was dropped. The migrations also apply over an M2 database that holds sessions.
- The rule 5 gap of W2-17 is still in `main` in its wider form until M3a merges.

## Not verified (and why)
- `pnpm verify`, `test:rls` and E2E were not run here (shared stack); Linux CI is the evidence.
- Nothing on staging: Hyperdrive with the two new logins (DC-M3a-2), the Pages answer to a changed address, the Cache API
  on `workers.dev`, the revoke of TEMP on hosted Supabase.
- Lock time and sweep cost on large tables, real load (M8), real devices, a killed browser process.
- Coverage numbers (REV-10). Edge mutations: only the database guards were mutated.
- The founder's answer on F-M3a-3 was relayed by chat A; its founder-queue row is still open on `m3a/b4-merge`.
- This is an AI review, not a penetration test; the external VAPT (ABH-75) is still required before paid pilots.

## Questions for the founder
1. **(Rule 5, REV-1)** When a page opens with no trace of a link, Trace cannot tell a reload from a link that lost its
   ending on the way. **Default if you do not answer:** the earlier test opens only on a real reload or “Back”; in every
   other case the candidate signs in again with a code. The cost is a rare extra code for an honest candidate, which can
   use one of their three resumes.

## For the founder (plain language)
Not ready to close yet, but close. The heart of this milestone works: the server holds the clock, a 20-minute network cut
loses no time and no answer in the main test, and one candidate's data is well separated in the database. Two faults need
fixing first. On a shared computer, a link that was altered on its way can still open the previous candidate's test. And
in tests with timed sections, an answer typed just before a section ends can be lost when the connection drops at that
moment. The 30-minute database outage test, which had been failing because of a mistake in the test itself, now passes:
two candidates went on, submitted, and each result arrived exactly once. No real candidate should use Trace before the first fault is fixed, because an older form of it is
in the current main version. After one round of fixes, a short second review is enough.
