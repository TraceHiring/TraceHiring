# HANDOFF — 2026-12-22 20:45 IST (all chats; M3a BUILD 4 merged, M1 closed, M3a REVIEW running)
Reason for stopping: this chat's context is near 80% and the 5-hour window near 90%. The other chats run on.
Written on `m1/integration`; no `verify:fast` was run for this docs commit (chat B's full verify had the PC).

## Where we are (checked at 20:40 IST; the repo wins)
| Branch | Tip | State |
| --- | --- | --- |
| `main` | `006421f` | M0a, M0b, D1 and **M1 closed** (`d1-reviewed`, `m1-reviewed`) |
| `m2/integration` | `ad66a37` | CLOSE chat: `m2/close-merge` `86b01f7` = main merged in; verify, then the founder's yes |
| `m3a/integration` | `dca7d81` | **BUILD 4 merged.** Full serial `pnpm verify` exit 0 on `bd2ddfb` (then docs and one test limit) |
| `m3a/b4-merge` | `c3c1842` | Ahead of it by tests and docs only; goes in when its Linux checks (run 51091416808) are green |
| `m3b/integration` | `97855eb` | Wave 0 complete; chat B's full verify and Linux CI running (PR 21) |
| `m4/spec`, `m5/spec`, `m7/spec` | `7a15102`, `8f0ed7b`, `ca950d9` | Approved by the reviewers and by the founder (unread; build-notes §0) |

## Chats
- **Chat B, "M3b BUILD 1 (Wave 0)":** owns `m3b/*`, `supabase/**`, `packages/shared/**`, `packages/db-types/**`, the lockfile, and
  since the BUILD 4 merge M3b's work in `e2e/**` and `scripts/**`. After Wave 0: Wave 1 (D1, D2, D3). Its own handoff:
  `docs/progress/HANDOFF-M3B.md` on `m3b/integration`.
- **"M1 CLOSE, then M2 CLOSE":** M2 next; then it carries main and m2 forward into `m3a/integration` **on the lead's word**;
  chat B merges m3a into m3b.
- **"M3a REVIEW":** reads `m3a/integration`; writes `docs/reviews/M3a.md` on `m3a/review`.
- **Chat C (specs):** done.
- One full verify at a time over all chats: ask the others by message first.

## Done today (verified)
- M3a BUILD 4: E2E specs for AT-M3a-01, 02, 13, 14, 15, 18 and the link, back-button, refused-storage and double-consent cases;
  the lazy upgrade on a real SQLite object; the stranded-session alert. Reviews and limits:
  `docs/progress/m3a-build4-review-findings.md`; summary draft `docs/milestones/M3a-summary.md` (both on m3a).
- **AT-M3a-01 (20 min without a network): green on Linux three times** (51070407283, 51072890743, 51077920395).
- **AT-M3a-13 (30 min without Postgres): not yet green on Linux.** Those three runs failed at minute 20 on a mistake in the test
  (receipt compared without its `TR-`), fixed in `0149213`; a 4-minute local try passed. The full run on the fix: **51079962195**.
- `e2e-local` on `dca7d81`: green, 37 passed (51078957361).

## Next step for the lead (in order)
1. Read run 51079962195 (`e2e-m3a-chaos`) and 51091416808 (static, rls). Green: in worktree `trace-m3a-build2-wave1-2db9bc`
   `git merge --ff-only m3a/b4-merge`, push, tell chat B, the CLOSE chat ("m3a is free for the forward merge") and the REVIEW.
   Red: fix it on `m3a/b4-merge`, test first.
2. When the REVIEW has its verdict: one FIX round on m3a (test first, one commit per finding). Already known for it: a damaged link in
   an open page before the test must show "This link cannot be used" (`linkArrived` in `apps/candidate/src/App.tsx`; rule 5,
   from chat B; a running test stays untouched).
3. After M2 is closed and carried forward: full verify, Linux CI with `run_e2e` and `run_m3a_chaos`, M3a CLOSE with the founder's yes.
4. M4 and M5 BUILD wait for the M3b review; M4's lead lands the bridge commit first (M4 spec §12.2). The first BUILD chat of each
   lists every departure from the plan for the founder.

## Open for the founder (FOUNDER-QUEUE; nothing blocks the work above)
The yes for each merge into main; the support mailbox (F-M3b-7); the F-M3b-3 follow-up and F-M3b-13; the open F-M4, F-M5 and F-M7
rows (defaults are built); a signed design partner, counsel and 300 graded answers before M8.

## Gotchas
- Pushes hang without `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace <branches>`.
- A session writes only in the worktree it is in: EnterWorktree first. Agents write only in the lead's current worktree.
- PRs 16, 20 and 21 get no pull_request CI while they conflict with main: use `gh workflow run ci.yml --ref <branch>` with
  `run_e2e`, `run_m2_bulk`, `run_m3a_chaos` set.
- GitHub runners were slow today: a taken database port, a 24-minute Chromium download, and the 5 s test limit (now 30 s, `c3c1842`).
- Job logs: `gh api --allow-escape-sequences repos/TraceHiring/TraceHiring/actions/jobs/<id>/logs`.
- `node scripts/e2e-local.mjs --spec=<file>` runs one spec in about 2 minutes plus its own time; it proves no gate.
- Every push to main applies migrations to staging and then stops red at "Check the Hyperdrive bindings". Expected until the founder
  runs `scripts/ops/staging-worker-secrets.mjs` once after the M3a CLOSE.
- Rule 5 hole (W2-17) is open on main and m2 until M3a merges; audit A-001 (rule 6) on every branch until M4. No real candidate
  before M8.

## Verify first
`git fetch trace` · the tips above · the two runs of step 1 · `docker ps` · `ListAgents` for the running chats

## Prompt for the next lead chat
Printed to the founder at the end of this chat.
