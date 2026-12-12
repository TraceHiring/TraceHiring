# HANDOFF — 2026-12-13 00:10 IST (M3a BUILD 1 = Wave 0 DONE; `m3a/integration` = `1651d18`, CI green on #20)
Reason for stopping: phase done (BUILD 1). Max plan, low share of the 5-hour window. The dated cross-spawn task below
is due 04:39–05:30 IST today; the lead session stays open to do it (see "Dated tasks").

## Where we are (verified this chat)
- **`m3a/integration` = `1651d18` (pushed)**: fast-forward of staging `m3a/w0-merge` `167fb13` (four Wave 0 streams +
  lead commits; spec §1.8 and the 2026-12-12 11:35 LOG row) plus `1651d18` docs(specs): DC-M3a-5 result.
- `m3a/w0-merge` = `167fb13` (unchanged, pushed). Stream tips unchanged: contracts `468dbca`, db `4a8b36b`, wiring
  `5e53372`, chaos `bfedcba`.
- **Full serial `pnpm verify` on `167fb13`: exit 0** (22:11:53–22:31:46 IST 2026-12-12, PC kept awake): typecheck, lint,
  unit (scripts 3,247 passed / 2 skipped, api 980, jobs 844, edge 599, ...), test:rls OK (72 files; catalog 172 = floor
  172; rls 5328 = floor 5328; db-types current; jobs real-database tests AT-D16 passed), build. The earlier AT-D16 red
  (2 of 88) was the sleep: no code change was needed.
- **Draft CI PR TraceHiring/TraceHiring#20** (`m3a/integration` → `main`, never merge). Linux CI green on `167fb13`
  (run 49002896715) and on `1651d18` (run 49010103419): static, rls, security, migrations pass; e2e jobs skip by design.
- **DC-M3a-5 local half: PASS for the infrastructure** (spec §10, `1651d18`): `node scripts/e2e-local.mjs
  --pg-fault-proxy` with two throwaway probe specs (kept outside the repo): `OK in 3174 s`, Playwright 51.0 min.
  Offline 20 min → page served again 163 ms after online; 30 min proxy cut of the api `trace_api` login → 60 × 503
  `unavailable` (≤ 334 ms), recovery 113 ms after `/pass`. Findings for BUILD 4 in spec §10 (PostgREST org routes are
  not behind the proxy; jobs side unmeasured; Linux measured by CI once the specs exist).
- Day-one checks: DC-M3a-1 PASS, -3 Free too small (F-M3a-3), -4 cheap, -5 local PASS, -6 local works; -2 and the
  staging halves need staging (F-M3a-4).

## Done this session (verified)
- Verify-first: refs matched (w0-merge 167fb13, integration 4183d15); Docker was down → `docker desktop start`;
  `verify:fast` exit 0 (648 s).
- Full verify green (above) → `git merge --ff-only m3a/w0-merge` on `m3a/integration`, pushed.
- DC-M3a-5 smoke (1-minute probes; the first attempt's probes were wrong: a cross-origin fetch and a PostgREST route),
  then the 20/30-minute run; result in spec §10, commit `1651d18`, pushed; CI green.
- Push note: a plain `git push` hung on Git Credential Manager; pushes use the documented one-command gh login
  (`git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push …`, build-notes "Push auth").
- This handoff was committed on a detached HEAD at `trace/m1/integration` and pushed as `HEAD:m1/integration`
  (the session's worktree may not write into the `m1-integration` worktree): that worktree's local branch is behind
  `trace/m1/integration` but clean; `git merge --ff-only trace/m1/integration` there brings it up to date.

## Next step (in order)
1. **Dated task (lead), if not already done (check `git log trace/m1/integration -- pnpm-workspace.yaml`):** from
   04:39 IST 2026-12-13 add the override `cross-spawn: 7.1.1` and delete the three cross-spawn ignores
   (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f) with their comments in `pnpm-workspace.yaml`
   (`auditConfig.ignoreGhsas`) and `osv-scanner.toml`, on `m1/integration` and `m2/integration`, then merge
   `m2/integration` into `m3a/integration`; CI green on #14, #16, #20. The ignores expire 05:30 IST; CI is red after.
2. **M3a BUILD 2 = Wave 1** in a fresh chat: lead part from `docs/progress/m3a-wave1-preflight.md` first, then writers
   C1–C4 per spec §13.3 (C1 must not ship without C3; `docs/progress/m3a-wave1-notes.md`).

## Decisions made this session
- DC-M3a-5 probes stay throwaway (BUILD 4 owns AT-M3a-01/13); recorded in spec §10.

## Open questions for the founder
- None new. F-M3a-1..6 defaults stand; Workers Paid not enabled.

## Dated tasks (lead; m1/integration and m2/integration, then into m3a/integration)
- **From 04:39 IST 2026-12-13 (before 05:30):** cross-spawn 7.1.1 override, delete the cross-spawn ignores (Next step 1).
- **On/after 2026-12-14:** `minimatch@^11` → 11.0.10 in `pnpm-workspace.yaml`, delete GHSA-3924-r96c-gp9w in
  `osv-scanner.toml` (ignore expires 2026-12-15 00:00 UTC).

## Gotchas
- The chaos specs must drive the Workers' own logins (candidate gateway, link, jobs mirror): org reads through
  Supabase PostgREST bypass the proxy, and the runner then reports `no Worker connected through the Postgres fault proxy`.
- `verify` is ~20 min; the Stop hook runs `verify:fast` (~11 min) at each turn end in the lead worktree.
- Agents write only in the worktree the lead was in at launch (EnterWorktree, launch, ExitWorktree keep).
- C1 must not ship without C3 (progress mirrors; `insertSession` `on conflict do nothing`): see wave1 notes.

## Verify first
`git fetch trace` · `git rev-parse --short trace/m3a/integration` (`1651d18`, or a later dated-task merge) · `git status`
· `docker ps` (start with `docker desktop start` if down) · `pnpm -s verify:fast` · CI on #20.
