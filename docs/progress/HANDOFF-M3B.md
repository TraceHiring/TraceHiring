# HANDOFF: M3b BUILD 2 = Wave 1 (chat B, 2026-12-23, in progress)

Kept current on `m3b/integration` by the M3b lead. It does not replace `docs/progress/HANDOFF.md` or `LOG.md`, which chat A writes on `m1/integration`. The repo wins over this file.

## Now (2026-12-23, 00:00 IST)
- **Lead commit done:** pre-flight P1 to P11 are on `m3b/integration`; M3a with its FIX round and `main` (M1, M2) are merged in (`373059b3`). Full serial `pnpm verify` exit 0 on `a27e0e03`: shared 2,853, api 1,055, jobs 1,048, edge 799, candidate 791, recruiter 1,303, scripts 3,306 passed and 2 skipped; catalog 180, rls 6,165 (the new floor). Linux CI 51133341930 green on the same commit. PR 21 starts CI by itself again.
- **Writers running:** D3 on `m3b/d3-jobs` (scratch server `m3b_jobs`, 127.0.0.1:54401) and D2 on `m3b/d2-api` (`m3b_api`), each in its own worktree; briefs in `docs/progress/m3b-wave1-briefs/`. D1 starts when one of them ends. At most 2 at a time (free memory about 1.5 GB).
- **Next:** reviews per stream (spec, security, and database for D2 and D3), one fix round, merge D3, D2 (with the two lead migrations, pre-flight §4), D1; a fresh re-review of the merged result; full verify; CI.
- **New for Wave 3, lead:** a closed test page asks for the link again (M3A-REV-21; spec W1-8, AT-M3b-43, DC-M3b-8).
- The M3a lead (`local_efa9be53-b516-444f-8187-006ba141378d`) coordinates `supabase_db_trace`: tell it before a full verify. It is free now.

## Where Wave 0 left it
- Milestone **M3b, candidate experience**, phase **BUILD**. **Wave 0 (BUILD 1) is DONE**, 2026-12-22: built, reviewed, fixed, merged. Full serial `pnpm verify` exit 0 on `5aaa7bbc` (counts in "Proof"); Linux CI run 51092317156 green on `113d708c` with the default e2e (`5aaa7bbc` adds docs only).
- Branch `m3b/integration`, cut from `m3a/integration` 83f42a1, with `m3b/spec` and M3a BUILD 4 (`dca7d81`) merged in. Draft PR TraceHiring/TraceHiring#21 is never merged.
- **`main` is not merged here by hand.** D1 is on `main` since 2026-12-22 (`dcf2ac6`); it comes down `main` → `m1` → `m2` → `m3a` → `m3b`. Until `m3a/integration` has it, PR 21 conflicts with `main` and starts no CI: use `gh workflow run ci.yml --repo TraceHiring/TraceHiring --ref m3b/integration -f run_e2e=false -f run_m2_bulk=false -f run_m3a_chaos=false`.

## What Wave 0 built
| Part | Where |
| --- | --- |
| Rulings W0-1 to W0-27 | `specs/m3b-candidate-experience.md` §1.10; they win over the text they name |
| Schema: enums, runtime, candidate, grant revokes | `supabase/migrations/202612221{0,1,2,3}0000_m3b_*.sql`, `rls_m3b_*` |
| Races | `scripts/test-concurrency-local.mjs` (14 M3b scenarios, inside `test:rls`) |
| Contracts, policies, package v3 | `packages/shared/src/{contracts-m3b,contracts-candidate,voice-policy,device-policy,session-chain}.ts` |
| Notice v2, English and Hindi | `packages/shared/src/{notice-v2,notice-field}.ts`; texts in `docs/progress/m3b-wave0-drafts/notice/`; the pin is still on v1 (W0-2) |
| Retake draw, accommodation ciphertext field | `packages/item-delivery`, `packages/pii-crypto` |
| Consent proof and media gate | `apps/candidate/src/media/{consent,permissions}.ts` |
| Copy catalog, Hindi font | `apps/candidate/src/i18n/`, `apps/candidate/public/fonts/` |
| Interfaces for Wave 1 and 3 | `workers/edge/src/lobby-record.ts` (D1 builds, D4 reads), `apps/candidate/src/voice/sink.ts` (D7 builds) |
| ADRs | ADR-035, ADR-030 amendment 3 |
| Accessibility scan | `e2e/tests/m3b-axe.spec.ts`, `e2e/support/m3b.ts` |
| Day-one checks | spec §10: 1, 2, 4, 5, 6, 7 pass; 3 (a real phone) is BUILD 5 |

## Proof
Verify on `5aaa7bbc`: shared 2,806, api 1,046, jobs 1,036, edge 756, candidate 690, recruiter 1,303, scripts 3,292 passed and 2 skipped (the same 2 as on M3a); test:rls 85 files, catalog 172, rls 6,162 (= the new floor; it was 5,408), 24 race scenarios, jobs db-tests, db-types current; build OK, candidate first load 93.7 kB gzip (budget 150). Linux: static, rls, security, migrations, e2e-local green.

## Reviews
All findings, fixes and what no reviewer has seen: `docs/progress/m3b-wave0-review-findings.md`.

## Open with the founder (none blocks)
- F-M3b-3 follow-up (`declined`) and F-M3b-13 (no result for voice tests before M5) are confirmed, 2026-12-22 (spec §1.9).
- F-M3b-6: native review of all Hindi and counsel on the notice, before M8. F-M3b-7: the support mailbox.

## Gotchas
- Pushes: `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace m3b/integration`.
- Draft SQL and pgTAP without the shared stack: `node docs/progress/m3b-wave0-drafts/scratch.mjs base <name>`, then `reset`, `test <name>[,<name>]`, `psql`; the races: `TRACE_RACE_DB=m3b_<name>/work node scripts/test-concurrency-local.mjs --scratch`. Containers `m3b_*` may be removed at any time.
- `supabase db reset` removes the shared database container for a moment: a script that needs it must wait.
- The candidate app's first load may not name a camera or microphone: `media/permissions.ts` stays in lazy chunks (a built-output test checks it).
- Commit headers and body lines at most 100 characters; the hook refuses others.

## Prompt for the next chat (M3b BUILD 2 = Wave 1)
```
Resume Trace as the M3b lead (chat B). Task: M3b BUILD 2 = Wave 1, streams D1 (edge), D2 (api), D3 (jobs), to "merged into m3b/integration, full serial verify green, Linux CI green". Work in the worktree that has m3b/integration checked out; push only m3b/*.

READ FIRST: CLAUDE.md, docs/AUTOPILOT.md (newest on main), docs/progress/HANDOFF-M3B.md, docs/progress/m3b-wave1-preflight.md (all of it), specs/m3b-candidate-experience.md sections 1.9 and 1.10 (they win), then 3, 6, 7, 8, 9, 13.3, 14, and docs/progress/m3b-wave0-review-findings.md. The repo wins over any handoff.

VERIFY FIRST: trace/m3b/integration tip and its CI, clean tree, whether trace/m3a/integration has moved past c3c1842. Introduce yourself to the M3a lead (session id in the handoff) and ask whether its fix round is merged and who holds the local database.

STEP 1, now, without the frozen files: pre-flight rows P4, P6, P7, P8, P9, P10, tests first, one commit each, and the three writer briefs (exact files from spec 13.3 and pre-flight 3, interfaces, rulings, the named tests of pre-flight 4).
STEP 2, when the M3a lead says "merged": merge m3a/integration forward, solve the conflicts, compare every function body M3a changed with ours of the same name, pass the leaf key to scratch.text (P11), then P1, P2, P3, P5. Full verify.
STEP 3: writers. At most 2 at a time: D3 first with D2, then D1. Opus for all three. Each stream gets spec, security and (SQL) database reviews as soon as it is green, one fix round, one fresh re-review of the merged result. Merge order D3, D2, D1. The two lead migrations land with D2 (notice pin to v2 with a synthetic contact in the seeds; BPO Voice template v2).

RULES: CLAUDE.md rules 1-9. Draft SQL only on scratch servers (scratch.mjs). Only the lead uses the shared stack, after asking. No staging deploy, no production, no commits to main, m1/*, m2/*, m3a/*. Never force-push, never --no-verify, never read .env*. No new agent after 90% of a usage window; hand over at 80% of the context.
```
