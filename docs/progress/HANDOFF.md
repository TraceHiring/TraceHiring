# HANDOFF — 2026-12-23 10:00 IST (M3a closed; M3b Wave 1 running)
Reason for stopping: the lead's task is done (M3a FIX round and CLOSE). The M3b chat runs on.
Written on `m1/integration` = `main` plus documents; no test was run for this docs commit.

## Where we are (checked at 09:58 IST; the repo wins)
| Branch | Tip | State |
| --- | --- | --- |
| `main` | `0c1c157` | M0a, M0b, D1, M1, M2 and **M3a closed** (`m1-reviewed`, `m2-reviewed`, `m3a-reviewed`) |
| `m3a/integration` | `5b35cec` | Merged by PR 20; finished |
| `m3b/integration` | `7839db7` or later | Holds `5b35cec`; D2 and D3 of Wave 1 merged, D1 in its fix round (its lead's report). PR 21 stays a draft |
| `m4/spec`, `m5/spec`, `m7/spec` | `7a15102`, `8f0ed7b`, `ca950d9` | Approved; their BUILDs wait for the M3b REVIEW |

## Chats
- **"M3b BUILD 2: Wave 1 (edge, API, jobs)"** (`local_82f8aaa6-a4fa-47ff-bf0c-e3e95e9524f8`): the M3b lead. Owns `m3b/*`,
  `supabase/**`, `packages/shared/**`, `packages/db-types/**`, the lockfile, `e2e/**`, `scripts/**`. Its handoff:
  `docs/progress/HANDOFF-M3B.md` on `m3b/integration`. Up to 4 writers and 6 reviewers since the M3a close.
- Done: M3a REVIEW, M1/M2 CLOSE, chat B (Wave 0), chat C (specs), the former lead chat, this chat.
- One full verify at a time on this PC, agreed by message.

## Done in this chat (verified)
- **FIX round:** every High and Medium finding of `docs/reviews/M3a.md` for M3a and its Lows, tests first; rulings FX-1 to FX-14 in
  `specs/m3a-session-authority.md` §1.8; two fresh Opus reviewers and their follow-ups.
- **Evidence:** full serial `pnpm verify` exit 0 on `373059b` and on `5b35cec` (rls 5,411, catalog 180). Linux 51127451454 on
  `373059b`: everything, with both outage tests at full length. On `5b35cec`: 51243257354 (required checks) and 51243247559
  (with `e2e-local`), green.
- **Verdict:** PASS WITH CONDITIONS on `373059b`, carried over to `5b35cec` by the reviewer.
- **Two advisories of 2026-12-22** turned `security` red on every branch: hono 4.13.26 and es-toolkit 1.53.2 (`5b35cec`).
- **Merge:** PR 20 as `0c1c157`, tag `m3a-reviewed`, founder's "Merge when green" in chat, 2026-12-23.
- **Staging:** run 51245264202 on `main` applied the three M3a migrations; the catalog checks passed on hosted Supabase (PUBLIC has no
  TEMP there now); it stopped at "Check the Hyperdrive bindings", as expected. No Worker or page was deployed.

## Founder decisions of 2026-12-22 (queue "Resolved", build-notes §0)
F-M3a-8 (a page without a link), M3A-REV-21 "A" (a page closed and opened again asks for a new code; M3b), F-M3b-3 follow-up
(`declined`), F-M3b-13 (no result for voice tests before M5).

## Next step for a lead
1. **Staging (founder first):** the queue row "Staging connections" of 2026-12-22. After the founder ran the script, commit the
   nine ids and empty `PENDING_BINDINGS` (`scripts/lib/hyperdrive.mjs`), through a pull request with their yes. The next push to
   `main` then deploys the Workers and pages to staging: say so first.
2. **M3b:** its lead goes on by itself (Wave 1, then 2 and 3, REVIEW, FIX, CLOSE). M4 and M5 BUILD start after the M3b REVIEW;
   M4's lead lands the bridge commit first (M4 spec §12.2).
3. First commit after the M3a close, now owed: remove the final-mirror allowance without `authority` (OPEN-M3a-3), on m3b.

## Open conditions and limits
- M3b: REV-10 (coverage run) before its REVIEW; REV-21 before any real candidate; REV-17, REV-18. REV-16 before the first key rotation.
- Accepted: a tampered app can go on editing one timed section for up to 15 minutes after an outage (F-M3a-5, spec FX-2).
- Audit A-001 (rule 6) is open on every branch until M4. No real candidate before M8.
- For the founder: the staging script; the support mailbox (F-M3b-7); the open F-M4, F-M5 and F-M7 rows (defaults are built); a signed
  design partner, counsel and 300 graded answers before M8.

## Gotchas
- `e2e-local` is a required check, but it is skipped on pull requests that are not `d1/*`, and GitHub counts a skipped job as passed:
  dispatch it on the pull request's head (`gh workflow run ci.yml --ref <branch> -f run_e2e=true`) and read it before a merge.
- Pushes hang without `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace <branches>`.
- New advisories can turn `security` red overnight: bump, do not ignore; the two-week age rule and its exceptions are in build-notes.
- A session writes only in the worktree it is in (EnterWorktree first). Writers in one worktree share the index: commit by path.
- An edit under `workers/edge` restarts `wrangler dev` during a local E2E run. `--spec=` runs prove no gate.
- The PC sleeps: background work stops, and the clock jumps. The database port is now reserved on CI runners (`00f6225`).
- `test:rls` leaves its lock file when it is killed; the next run takes it over by itself.

## Verify first
`git fetch trace` · the tips above · the last CI run of `main` · `docker ps` · `ListAgents`
