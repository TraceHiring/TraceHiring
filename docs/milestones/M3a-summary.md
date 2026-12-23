# M3a summary: session authority (DRAFT, end of BUILD; completed at CLOSE)

Drafted 2026-12-22 during M3a BUILD 4 from `m3a/b4-merge` @ `801ff74`. The REVIEW session reads it; the lead completes it at CLOSE. Sections follow `docs/AUTOPILOT.md` §2 CLOSE, in the house format of `docs/milestones/M2-summary.md`. Every claim cites a path, a commit SHA or a CI run id; "lead's report" marks a result that is not recorded in the repo. Nothing was run while writing this draft. All data is synthetic.

## 1. Header

| Field | Value |
| --- | --- |
| Milestone branch | `m3a/integration`: BUILD 4 (`m3a/b4-merge`), `main` with M1 and M2 (`f9c9972`), then the FIX round (`m3a/fix-merge`, `373059b`) |
| Spec | `specs/m3a-session-authority.md` revision 3, approved 2026-11-28 (§16). Build rulings L1 to L7, W1-1 to W1-19, W2-1 to W2-20 and B4-1 to B4-3 are in §1.8 and win |
| Dates | SPEC 2026-11-27 to 2026-11-28; Wave 0 2026-12-11 to 2026-12-13; Wave 1 2026-12-12 to 2026-12-22; Wave 2 and BUILD 4 2026-12-22 (`git log`, spec §1.8, `docs/progress/LOG.md` on `m1/integration`) |
| Pull request | TraceHiring/TraceHiring#20 (`m3a/integration` to `main`, draft, CI only; `docs/progress/HANDOFF-M3A-B2.md`) |
| Review | `docs/reviews/M3a.md`: BLOCK on `dca7d81`, 2026-12-22; **PASS WITH CONDITIONS on `373059b`** (confirming review, `dfd6da0`), conditions REV-10 (coverage, before the M3b review) and REV-21 (before any real candidate), both M3b; FIX round on `m3a/fix-merge`, rulings FX-1 to FX-14 in spec §1.8. Stream reviews: `docs/progress/m3a-wave1-review-findings.md`, `m3a-wave2-review-findings.md`; BUILD 4 reviews in §6 |
| CI evidence (PR #20 and dispatch) | Green: 49002896715 (`167fb13`), 49010103419 (`1651d18`), 51017927517 (`3701a3d`), 51049455338 (`83f42a1`). BUILD 4: 51072890743 (`b86d745`) `e2e-local` green, `static` red on one unit test that hit its 5 s limit, limit raised; 51075012086 (`bd2ddfb`) static, rls, security and migrations green. Chaos on Linux: AT-M3a-01 green in all of 51070407283, 51072890743 and 51077920395; AT-M3a-13 **red in the same three**, on a mistake in the test (the receipt compared without its `TR-`; review finding REV-3), fixed in `0149213`. Both green, full length, on `0149213`: 51079962195 |
| Full verify | Serial `pnpm verify` exit 0 on `83f42a1` (`LOG.md` on `m1/integration`: rls 5408, catalog 172). BUILD 4: exit 0 on `bd2ddfb` (2026-12-22): scripts 3,277 passed and 2 skipped, api 1,046, jobs 1,036, edge 751, shared 2,656, recruiter 1,303, candidate 656; rls 5,408, catalog 172; build and scans OK |
| Final evidence | On `373059b`: full serial `pnpm verify` exit 0 (2026-12-22; scripts 3,280 passed and 2 skipped, api 1,046, jobs 1,036, edge 794, shared 2,667, recruiter 1,303, candidate 756; rls 5,411, catalog 180; build and scans OK). Linux 51127451454, all green: static, rls, security, migrations, `e2e-local` (40 passed, 2 skipped by design), `e2e-m3a-chaos` (AT-M3a-01 and AT-M3a-13, full length) |
| Migrations | 3: `supabase/migrations/20261211010000_m3a_sessions.sql`, `20261211020000_m3a_candidate_gateway.sql`, `20261222090000_m3a_sweep_marks.sql` |
| pgTAP | New: `supabase/tests/rls_m3a_{sessions,gateway,candidate_denied,disconnects,items_nonce,sweep}.test.sql`. Floors `rls-min-count` 5411, `catalog-min-count` 180 |

## 2. What was built

| Area | What exists | Commits and evidence |
| --- | --- | --- |
| Wave 0: database | Session columns, `session_disconnects`, serve-nonce hash, candidate gateway role and policies, PUBLIC loses TEMP (spec §1.8). | `1e9e536`, `bc4a527`, `4759f91`; `rls_m3a_*` |
| Wave 0: contracts and wiring | M3a contracts, synchronous SHA-256 and session hash chain, gateway lint boundary, key rotation script, chaos CI job and Postgres fault proxy. | `af7588f`, `b97dd26`, `887dd52`, `f3b4199`, `25ffd09`; merged and verified at `167fb13` |
| C1 session authority (edge) | Contact, outage, credit and suspension rules, stream retirement and origin carry, serve nonce, chain, buffer key, progress mirrors, lazy upgrade of pre-M3a sessions. | `3eeeb59`, `8ade5ec`, merge `a750611` |
| C2 candidate gateway (api) | Candidate-scoped database access for lobby age and consent, and a separate connection budget for invite links. | `9dbc1e2`, merge `4adc136` |
| C3 mirror (jobs) | Progress mirrors, final over a progress row, outage rows, delayed retries; scoring and banding only for submitted sessions, authority data as context only. | `7fb539b`, `4c331aa`, `19a7512`, merge `513783e` |
| C5 link guard and OTP | `invalid_link` cached before the limiter; OTP brute-force tests. | `17a9edc`, `9e599e2`, merge `aa20ea5` |
| Sweep memory (W1-14) | `private.sweep_marks` stops stuck rows filling the sweep; a candidate's consent is locked `FOR UPDATE`. | `9c025d2`, `0e730df` |
| C4 candidate app | Encrypted per-session buffer, recovery that carries older streams first, pause during an outage, on-hold screen, honest connection copy. A link never opens another link's session (rule 5, W2-17). | `c3b42b9`, `4052a8c`, `15f5e68`, `83f42a1` |
| BUILD 4: tests | E2E chaos specs (network, Postgres), power cut, second device, deadline and links; shared helpers; pre-M3a upgrade on a real SQLite-backed object. | `ed9ce6e`, `4c0c50e`, `9297c2e`, `801ff74`; `e2e/tests/m3a-*.spec.ts`, `workers/edge/src/session-do.upgrade.real.test.ts` |
| FIX round | Findings REV-1, 2, 4 to 9, 12 to 15, 19 and 20 of the M3a REVIEW, one commit or more per finding, each with a test; rulings FX-1 to FX-14. Two fresh reviewers (edge with SQL; app) and their follow-ups | `b4db5be`..`373059b`; per finding in `docs/reviews/M3a.md` |
| BUILD 4: stranded sessions | The jobs sweep reports `SessionStrandedError`; runbook and alert definitions; repeated errors reach Sentry. | `862a90d`, `cc71192`; `docs/infra/session-recovery.md` |

## 3. Exit gate and "Done when" lines

Lines from `docs/build-order.md` (M3a) and spec §1.2. "Verify" means the test is part of the `pnpm verify` that passed on `83f42a1`.

| Line | Proof (spec §14) | Status |
| --- | --- | --- |
| Kill network 20 min: no answer lost, time credited, item hidden while paused (ABH-21) | AT-M3a-01 `e2e/tests/m3a-chaos-network.spec.ts`, with timed sections `m3a-section-end.spec.ts` (REV-2); unit proxies 03, 05, 31 | Verify; green on Linux (51127451454) |
| Postgres unavailable 30 min: tests continue on Durable Objects | AT-M3a-13 `e2e/tests/m3a-chaos-postgres.spec.ts` | Red three times on a mistake in the test (REV-3), then green twice on Linux at full length, every result exactly once (51079962195, 51127451454) |
| Duplicate and out-of-order events deduped | AT-M3a-07 | Verify |
| Resume on a second device | AT-M3a-14 `e2e/tests/m3a-second-device.spec.ts` | Green locally (3 runs) and on Linux (51072890743) |
| Deadline auto-submit | AT-M3a-15 `e2e/tests/m3a-deadline.spec.ts` (5-minute test, B4-1) | Green locally (3 runs) and on Linux (51072890743) |
| Candidate cannot extend time client-side | AT-M3a-16 | Verify; accepted risk A-28 (F-M3a-5) |
| Under-18 blocked server-side (rule 9) | AT-M3a-17 | Verify |
| Consent hash stored per session | AT-M3a-18 | Verify; E2E green locally and on Linux (51072890743) |
| OTP brute force rate-limited | AT-M3a-19 | Verify |
| Small-scale load test, 1 to 2k sessions on staging | AT-M3a-27 | **Deferred to M8 by the founder** (2026-12-22, “Postpone to M8”; ruling B4-4). Not run, script not written |
| ABH-21 power cut on the same device | AT-M3a-02 `e2e/tests/m3a-power-cut.spec.ts` | Green locally (3 runs) and on Linux (51072890743) |
| ABH-14: 20k start within 60 s | M2 AT-M2-09/10 and AT-M3a-24, 25, 27 | 24 and 25 in verify; measurement deferred to M8 |
| Candidate tokens and candidate-scoped RLS | AT-M3a-20 to 23 | Verify |
| Immutable package; mirror with idempotent keys | AT-M3a-26; AT-M3a-10, 11 | Verify |
| Context only, never a flag (rule 3); no PII in logs | AT-M3a-12; AT-M3a-28 | Verify |

E2E results (2026-12-22): 30 passed on `83f42a1`. BUILD 4: the complete local suite on `801ff74`, 37 passed and the usual 2 skipped (585 s); the four M3a files passed in three complete local runs; on Linux the complete `e2e-local` job is green on `b86d745` (51072890743).

Day-one checks (spec §10): DC-M3a-1 PASS; DC-M3a-3 estimate says Workers Free is too small; DC-M3a-4 recorded (2.1 to 31 ms per 100-event batch, local); DC-M3a-5 local half PASS (infrastructure only); DC-M3a-6 local half works. DC-M3a-2 and the staging half of DC-M3a-6 are not run.

## 4. Test evidence

The AT-to-file map is spec §14 and is not copied here. The `pnpm verify` test files it names exist at `801ff74` (existence checked, names not executed). E2E files are in `e2e/tests/`. `m3a-links.spec.ts` also covers a second candidate in one tab, a page restored from memory, refused storage and two consents at once (`801ff74`). The two-consents case at database level is in `scripts/test-concurrency-local.mjs` ("two consents at once").

## 5. Deferred and why; Deferred gates table

Rows 1 to 6 are spec §15.

| # | Gate | Proxy that closes M3a | Owner |
| --- | --- | --- | --- |
| 1 | ABH-14: 20k starts within 60 s | M2 AT-M2-09/10 and AT-M3a-27 at 2k | M8 load test |
| 2 | AT-M3a-27 on staging (the script is written there too) | None: an exit-gate item whose deferral the founder accepted on 2026-12-22 (ruling B4-4) | M8 load test |
| 3 | Gateway and link logins through Hyperdrive on staging (DC-M3a-2) | Local twin | M3a staging dispatch after F-M3a-4; at the latest M8 |
| 4 | Revoke `trace_api`'s age and consent grants (and the fixture helper) and `private.mirror_session` from `trace_worker` | AT-M3a-20: production code no longer issues them | M3b |
| 5 | Daily chain roots; `retention_class` tags | Per-session chain verified (AT-M3a-08) | M7 (F-M3a-6) |
| 6 | Session-token re-issue on a deadline move | A-9 inequality (AT-M3a-16) | M3b with extra time |

## 6. Autopilot decisions

**ADRs.** M3a adds no new ADR. It amends ADR-030 (candidate token, gateway role), ADR-031 (amendment 2: gateway and link logins, `origin_connection_limit` 5) and ADR-032 (link rate limit) (`66263ab`, `bfedcba`; `docs/adr/`).

**Spec (2026-11-28).** A-1 to A-32 and the review resolutions in §1.4 to §1.7: outage is a server-measured gap over 120 s; the whole outage is credited up to 1,800 s and 3 resumes; no live revoke (A-22); the action on a held test is not in M3a (A-23).

**Build rulings (§1.8).**
- Credit is in whole seconds, so the suspension instant may carry 999 ms (§3.2 row, W1-11).
- C5 ran as a fourth writer beside C1 to C3 (W1-9); C4 was built by two writers (`LOG.md`).
- Stuck sweep rows are marked for 3 h (W1-14); a suspended session with R2 down for 24 h needs an operator (W1-19, B4-3).
- A carried edit never changes an answer another stream changed after its page opened (W2-15); lost edits are counted and told to the candidate (W2-16, W2-18); "time is paused" is shown only while it can be credited (W2-19).
- The rules screen wording about the timer changed (W2-14, F-M3a-7).
- AT-M3a-15 uses the product's shortest test, 5 minutes (B4-1); non-chaos specs run in project `local-m3a` (B4-2).

**Reviews.** Wave 1 and Wave 2 findings and their state are in the two findings files (§1). Wave 2 security reviews blocked twice, the last time on two leftovers of the rule 5 fix; both are fixed (`15f5e68`). BUILD 4: security BLOCK (one High, fixed), spec PASS WITH FINDINGS, re-review PASS WITH FINDINGS; all fixed, see `docs/progress/m3a-build4-review-findings.md`.

## 7. How to demo

Docker must be running and `pnpm install` done. None of this was run while drafting.

1. **Full gate:** `pnpm verify`. Database only: `pnpm test:rls`.
2. **Local end-to-end:** `node scripts/e2e-local.mjs` (older specs, then the `local-m3a` project: second device, deadline, power cut, links).
3. **Chaos (about an hour or more):** `node scripts/e2e-local.mjs --pg-fault-proxy`, or dispatch CI from the M3a branch with `run_m3a_chaos` (job `e2e-m3a-chaos` in `.github/workflows/ci.yml`).
4. **One spec while writing it:** `--spec=` and `--outage-minutes=`; such a run is `partial-pass` and never gate evidence (B4-2).
5. **Stranded-session alert:** `docs/infra/session-recovery.md`; unit tests in `workers/jobs/src/queue/sweep.test.ts`.

No M3a build has been deployed to staging by this milestone's work (`HANDOFF.md` on `m1/integration`: no staging dispatch; spec §1.8 L5: no staging Hyperdrive binding committed).

## 8. Open items

| Item | Owner and when |
| --- | --- |
| AT-M3a-27 load test on staging, with its script `scripts/load/m3a-sessions.mjs`: deferred to M8 (founder, 2026-12-22, F-M3a-3) | Lead, M8 load test |
| postgres.js and Hyperdrive on staging with the gateway and link logins (DC-M3a-2) | Founder (F-M3a-4), then lead; at the latest M8 |
| Two Sentry alerts of `docs/infra/session-recovery.md`, with test notifications, before any real drive | Founder and lead, M3a staging dispatch |
| A tool that makes a session object deliver again after it gave up, before the first real drive (B4-3) | Lead, M8 at the latest |
| W1-18: verify event lines from the first chained `gseq` and label older lines "stored before M3a" | M4 consumer |
| Commits `15f5e68` and `83f42a1`: read by the M3a REVIEW; its findings REV-1, REV-4, REV-6 and REV-7 are in the FIX round | Lead |
| Coverage run for session authority and scoring (REV-10), `e2e-local` on every pull request to `main` (REV-17), wording after an answer lost on its way (REV-18) | Lead, M3b |
| `candidate-key-new.mjs` with no usable key on the api, and "replace, never delete" in the runbook (REV-16) | Lead, before the first key rotation |
| F-M3a-8: answered “Yes” on 2026-12-22: only a real reload or “Back” goes on with a stored test. Known limit (M3A-REV-21): browsers do not report every case apart, so the rule is not strict enough on a shared computer; the founder then chose: a page that was closed for more than a short time asks for the link and a new code (“A”, 2026-12-22) | Lead, M3b, before any real candidate; the time is set after tests on real devices |
| Erasure of a session must delete the object’s storage and `mirror.json` too: the first holds the answers and the leaf key, the second a hash that can confirm a guessed answer | M7 |
| Rule 5 hole (W2-17) stays on `d1`, `m1` and `m2` until M3a merges; no real candidate before then | Lead; closes with the M3a merge |
| F-M3a-1: live revoke of a running test (default: not built) | Founder |
| F-M3a-2: milestone for the "new attempt" on a held test (default M6) | Founder |
| F-M3a-3: answered on 2026-12-22, postponed to M8 | Closed |
| F-M3a-4: staging Hyperdrive configs (above) | Founder |
| F-M3a-5: accepted risk "silence earns time" (FYI) | Founder |
| F-M3a-6: daily roots and retention tags (default M7) | Founder |
| F-M3a-7: wording of the rules line on the timer and lost connections (W2-14) | Founder |
| Remove the legacy final-mirror allowance without `authority` (OPEN-M3a-3) | Lead, first commit after M3a CLOSE |
| ABH-30 has no "Done when" line in the repo; default is the exit gate (OPEN-M3a-1) | Founder |

F-M3a-1 to 6 are rows in `docs/progress/FOUNDER-QUEUE.md`; F-M3a-7 is recorded in spec §1.8 (W2-14) and `HANDOFF.md` on `m1/integration`.

## 9. Close record

- Verdict: PASS WITH CONDITIONS on `373059b` (`docs/reviews/M3a.md`, last section). After it only documents changed.
- Evidence: full serial `pnpm verify` exit 0 and Linux 51127451454, both on `373059b` (§1). The pull request's own checks run on its head.
- Merged on 2026-12-23: PR TraceHiring/TraceHiring#20 as `0c1c157`, tag `m3a-reviewed`, founder in chat: "Merge when green". The head was `5b35cec`: documents and two package updates for new advisories (hono 4.13.26, es-toolkit 1.53.2) after the verdict, which the reviewer carried over; full verify exit 0 and Linux 51243257354, 51243247559 (`e2e-local`) green on it.
- Staging: the push to `main` applies the three M3a migrations, then stops red at "Check the Hyperdrive bindings" (F-M3a-4). No Worker or page is deployed.
- Linear: not changed from here; ABH-14, ABH-21 and ABH-30 are the issues of this milestone.
