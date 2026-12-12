# HANDOFF — 2026-12-12 11:35 IST (M3a BUILD 1 = Wave 0: all four streams built, reviewed and merged on staging `m3a/w0-merge`; NOT yet fast-forwarded)
Reason for stopping: the founder asked for a clean stop (restart later). Max plan; new 5-hour window.

## Where we are (verified this chat)
- `m3a/integration` = `4183d15` (pushed): `861bbf4` (m2) + merge of `m3a/spec` + Wave 0 survey docs + day-one results.
- **Staging `m3a/w0-merge` = `167fb13` (pushed)**: contracts, db, wiring and
  chaos merged `--no-ff` in that order, plus lead commits `35e4ce8` (chain names literal list, spec 3.5 leaf form),
  rulings commit (spec §1.8, build-notes row, `docs/progress/m3a-wave1-notes.md`), `10a86c6` (db-types regenerated,
  floors rls 4837→**5328**, catalog 153→**172**, two wiring leftovers), pre-flight report commit.
- Stream tips (all pushed): contracts `468dbca`, db `4a8b36b`, wiring `5e53372`, chaos `bfedcba`.
- Reviews (Opus): contracts spec PASS → fixes → confirming PASS WITH FINDINGS (Lows handled by lead); chaos spec PASS
  WITH FINDINGS → fixes → confirming PASS; db database PASS, security **BLOCK** (DB-S-1 TEMP privilege escalation,
  **shown live** on the local DB), spec PASS WITH FIXES → one fix round → confirming database PASS; wiring security
  **BLOCK** (lint bypasses), spec FIX → fix round → confirming security PASS.
- **Full serial `pnpm verify` on `10a86c6`: exit 1**, only in test:rls's last-but-one step: "jobs real-database tests
  (d1 AT-D16): 2 files failed (2 of 88 tests)". Everything before passed (typecheck, lint, unit: api 980, scripts
  3,247; pgTAP, concurrency incl. the new "two consents at once", staging-role SQL, MT-9). The run's wall time was
  808 min: the PC slept during it. Re-run alone afterwards: `workers/jobs` `vitest -c vitest.db.config.ts` **10 files,
  88 passed**. Cause unproven (likely dropped connections during sleep). db-types check passed.
- Day-one checks (spec §10): DC-M3a-1 PASS, DC-M3a-3 Free too small (F-M3a-3), DC-M3a-4 2.1–3.4 ms per batch (31 ms
  worst), DC-M3a-6 local works. **DC-M3a-5 not run.** DC-M3a-2 needs staging.
- Wave 1 pre-flight done: `docs/progress/m3a-wave1-preflight.md` (+ `m3a-wave1-notes.md`). Stream table is spec §13.3.

## Next step (in order, same M3a BUILD 1 phase)
1. In the lead worktree on `m3a/w0-merge`: `pnpm -s verify` (full, serial; keep the PC awake). If AT-D16 fails again,
   find the two files (`pnpm --filter @trace/jobs exec vitest run -c vitest.db.config.ts`) and fix test first.
2. Green → `git switch m3a/integration` then `git merge --ff-only m3a/w0-merge`; push `m3a/integration`.
3. DC-M3a-5 local half (spec §10): 60 s smoke of `node scripts/e2e-local.mjs --pg-fault-proxy` behaviour, then
   Playwright offline 20 min + proxy pause 30 min if feasible; record the result in spec §10.
4. Draft CI PR `m3a/integration` → `main` (never merge), Linux CI green; fix on `m3a/integration` if red.
5. Then BUILD 1 is done; Wave 1 (BUILD 2) in a fresh chat.

## Decisions made this session (spec §1.8 holds them all)
- Founder: four parallel Wave 0 writers (build-notes "Autopilot changes" row 2026-12-11).
- L1–L7; link pool limit 5 (Cloudflare minimum); A-20 step 1 reordered (no pipe-to-secret first); live half of the
  kid check is a manual probe step; whole-second credit; `amnestyRelogins` evidence-only; PUBLIC loses TEMP;
  quality/integrity guards refuse non-submitted sessions; candidate paths refuse expired invitations in the DB;
  both token verifiers widened to the letter kid now (shared `KID_RE`).

## Open questions for the founder
- None new. F-M3a-1..6 defaults used; Workers Paid not enabled (DC-M3a-3 says Free carries ~70 half-hour tests/day).

## Dated tasks (lead; m1/integration and m2/integration, then into m3a/integration) — NOT done
- **From 04:39 IST 2026-12-13:** override `cross-spawn` to 7.1.1, delete the GHSA-w3gc-668g-rf8f ignores (they expire
  05:30 IST 2026-12-13; CI red after that). **On/after 2026-12-14:** `minimatch@^11` → 11.0.10, delete GHSA-3924-r96c-gp9w.

## Gotchas
- A Wave 0 writer that ran pgTAP by hand left synthetic rows in the local DB; `db reset` (test:rls) clears them.
- `verify` is long (~25 min); the Stop hook runs `verify:fast` (~7 min) at each turn end in the lead worktree.
- Agents write only in the worktree the lead was in at launch (EnterWorktree, launch, ExitWorktree keep).
- Extracting an agent report from the transcript by script can match the script itself; check the saved file.
- C1 must not ship without C3 (progress mirrors; `insertSession` `on conflict do nothing`): see wave1 notes.

## Verify first
`git fetch trace` · `git rev-parse --short trace/m3a/integration trace/m3a/w0-merge` · `git status` · `docker ps`
(start with `docker desktop start` if down) · then Next step 1.
