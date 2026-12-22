# HANDOFF: M3b BUILD 1 = Wave 0 (chat B, 2026-12-22)

Kept current on `m3b/integration` by the M3b lead. It does not replace `docs/progress/HANDOFF.md` or `LOG.md`, which chat A writes on `m1/integration`. The repo wins over this file.

## Where we are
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

## Next step
0. Wait for "merged" from the M3a lead (FIX round on `m3a/fix-merge`), then merge `m3a/integration` forward. It changes `session-chain.ts` (REV-5: a leaf key per session, `eventLeaf(stored, leafKey)`; pass the same key so that `scratch.text` is covered), the start and attach contracts (`sessionId` in finished answers), `MT-16`, `rls_m3a_*` assertions, `App.tsx`. No migration. Conflicts with our edits of the same files are ours to solve. Then a full verify.
1. The first part of `docs/progress/m3b-wave1-preflight.md`: the lead commit P1 to P11, before any writer starts.
2. Then BUILD 2 = Wave 1: streams D1 (edge), D2 (api), D3 (jobs), files as in spec §13.3 and pre-flight §3; merge order D3, D2, D1. The two lead migrations at D2's merge are in pre-flight §3 and §4 (notice pin to v2, BPO Voice template v2).
3. No staging deploy before Wave 3 is merged.

## Merging main down
The CLOSE chat brings `main` through `m2` and `m3a`; the M3b lead merges `m3a/integration` into `m3b/integration`. Recipe: keep our own `pnpm-workspace.yaml` and `pnpm-lock.yaml`, run `pnpm install` (the lockfile must not change), keep every row of both sides in `docs/build-notes.md` and `LOG.md`. No migration is renamed: M3a ends at `20261222090000`, ours start at `20261222100000`. Expect a small conflict in `apps/candidate/src/App.tsx` and `link.test.tsx` (the damaged-link fix of the M3a REVIEW).

## Open with the founder (none blocks)
- F-M3b-3 follow-up: a photo skipped under a no-camera accommodation is stored as `declined`, not `accommodation` (W0-19).
- F-M3b-13: a test with a voice section shows no Answer Quality result until M5 (W1-1).
- F-M3b-6: native review of all Hindi and counsel on the notice, before M8. F-M3b-7: the support mailbox.

## Gotchas
- Pushes: `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace m3b/integration`.
- Draft SQL and pgTAP without the shared stack: `node docs/progress/m3b-wave0-drafts/scratch.mjs base <name>`, then `reset`, `test <name>[,<name>]`, `psql`; the races: `TRACE_RACE_DB=m3b_<name>/work node scripts/test-concurrency-local.mjs --scratch`. Containers `m3b_*` may be removed at any time.
- `supabase db reset` removes the shared database container for a moment: a script that needs it must wait.
- The candidate app's first load may not name a camera or microphone: `media/permissions.ts` stays in lazy chunks (a built-output test checks it).
- Commit headers and body lines at most 100 characters; the hook refuses others.
