# HANDOFF: M3b FIX round (2026-12-24)

Kept current on `m3b/integration` by the M3b lead. The repo wins over this file. Everything named here is on the remote `trace`
(github.com/TraceHiring/TraceHiring). Coordination: the chat "Trace M8 closed beta supervisor" (session `local_907943da-345d-4623-878b-bf6e5b6e23c5`):
it handed over to **"Trace supervisor 2: M3b to closed beta"** (session `local_6dcf62fe-36fd-41e3-a528-74ecba47b571`): report there with commit, counts and CI run id. A finding that stays open needs its word first.

## Where we are
- Milestone **M3b: FIX round**, its last part. **`docs/progress/m3b-fix-round.md` is the main document:** every finding with its state and commit.
- **The REVIEW chat** (`local_4cf52eb3-1724-42fa-b66c-7c3d83e5230c`) confirmed both High findings and CONF-2 on `f8064e12`; REV-9 is closed. **M4 has started** from `fba3f648` on its own branch.
- **Both outage gates passed on M3b code** (REV-10): run 51505005136 on `fba3f648`, 20 minutes without a network and 30 without Postgres. Once more on the final commit.
- Every finding of the review has a fix or a ruling, and so have those of the three fresh reviews of everything after `d1c848e9` (database, spec, security: each PASS WITH
  FINDINGS); all of it is in the same document.
- Linux CI green in all five jobs: `f374852d` (51517915599), `356ddaaa`, `8ccd2dab` (51524317311, with the browser case that reads the tracks after "Withdraw"). `6cedcb03` was
  running when this was written.
- Suites on `6cedcb03` here: candidate 2,231; recruiter 1,454 on `8ccd2dab`. Last database gate on a fresh database: 6,521 rls and 180 catalog assertions; **6,527 expected** since `356ddaaa`.
- Staging runs M3a: last deployed from `main` at `b87dc941`. Draft pull request TraceHiring/TraceHiring#21 makes CI run on every push of this branch and is never merged. Nobody dispatches a
  workflow by hand: the supervisor starts the outage run on request.

## Next steps, in this order
1. **`m3b/fix-scripts`**, if it is not merged yet: the scanner's rules, the check of the browser reports, `lock_timeout` in the 14 M3b migrations (approved by the supervisor), an input of its own
   for the staging browser job. Its security review was PASS WITH FINDINGS on `9c46d894`; the six fixes (SCR-1 to SCR-6) need a short confirming look before the merge.
2. The confirming look at SEC-1 to SEC-4 (`6cedcb03`), if its result is not in `m3b-fix-round.md` yet.
3. **`pnpm test:rls` on a fresh database with the races** (five seconds of `lock_timeout` must not break a race that waits on purpose), then the **full serial `pnpm verify`**, push, and read the Linux
   CI on exactly that commit. The first `e2e-local` run after the merge uploads its reports by the new check: look at its log.
4. **Name the commit to the supervisor**, who starts the outage run on it (its `e2e-local` has to be green too), and then to the REVIEW chat with both runs. The founder allows the merge into `main`
   and onto staging once all of that is green; **the supervisor merges**. Bring the run numbers in summary sections 3, 4 and 8 up to the final commit.
5. **Phone test** by the founder: `docs/progress/m3b-phone-test.md`. Not tried with a phone yet.

**For M4:** say it to the supervisor before a push that changes a migration, `packages/shared`, `session-core.ts` or `session-voice.ts`. M3b's migrations stay within `20261224140000` to `20261224195959`.

## Open, with an owner
| What | Owner |
| --- | --- |
| The mailbox `support@tracehiring.tech`; until it is confirmed `VITE_TRACE_SUPPORT_EMAIL` stays unset and the line hidden | founder |
| Native review of all Hindi texts, counsel's of the notice | founder, before M8 |
| **No real candidate on a test pinned to notice version 1** (published before M3b; synthetic text, and the rules point to the notice): publish such tests again | M8 condition |
| A grievance contact for every org on staging, before the first staging deploy of M3b | lead, at that deploy |
| A test with more than 20 different written rubrics can be published and never scored (`workers/jobs/src/quality/handler.ts`, `quality_too_many_rubrics`; older than M3b) | M5: refuse at publish, or raise the limit |
| A rule about phones in the test: the plan names one (section 3.2), no source says which | founder, with M4 or M6 |
| W2R-SEC-4 (M6), the runbook of `withdrawal.unrecorded` (M8) | M6, M8 |
| **Order of the first M3b staging deploy: CI's own (api, jobs, edge, pages).** An earlier note here said the reverse; that is worse. What breaks and for how long: `docs/milestones/M3b-summary.md` section 8 | lead, at that deploy |
## Rulings of this chat (they win over the text they name)
- **W3-1:** the edge lists a `voice.start` that was not taken in `refusedSeqs`, unstored as before, and a carried manifest never ends a recording that another page began later.
- Whoever may record again although the first recording may be kept is told that the new one counts when it arrives in full (W1-19, M5-12).
- On hold is no withdrawal: recordings are sent while the edge takes them (15 minutes) and leave the device when they arrived or were refused for good.
- The practice test has no address of its own: the invitation (template version 3) says that it is on the page the link opens.
- M4's recheck list: `private.cand_lobby()` was replaced (`20261223100000`); `extra_time_auto_max_pct` is the request's own maximum while one exists.

## To start on any computer
Needs: Node 22.22 or later 22.x, pnpm 12 (`corepack enable`), Docker Desktop, git, gitleaks 8.30.1, GitHub CLI signed in; about 3 GB of free memory for the full verify.
1. `git clone https://github.com/TraceHiring/TraceHiring.git`, or `git fetch trace` in an existing clone (there the remote is called `trace`; a fresh clone calls it `origin`:
   `git remote rename origin trace`). `git switch m3b/integration`, clean tree, tip as above or later. `pnpm install --frozen-lockfile`.
2. Before the first change: `git log --oneline -5`, the CI run of the tip (`gh run list --branch m3b/integration`), `pnpm verify:fast`, then with Docker running once the full
   `pnpm verify` (serial, about 15 to 25 minutes; it starts and resets the local Supabase stack by itself).
3. The scratch database server, only for the coverage list: `m3b-coverage.md`, "How to go on".
On the founder's PC the branch is checked out in `.claude/worktrees/strange-engelbart-c688d2` (enter it with EnterWorktree); the writers' worktrees are clean and can stay.

## Gotchas
- Push: `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace m3b/integration`. Without the helper git waits for a password for ever. Every push runs CI.
- Look at the test result before you commit; never chain the commit to the run. `pnpm verify` runs no browser test; `e2e-local` on GitHub does.
- The fake network of the app's tests (`mockFetch`) answers 404 for a path it does not know, which the uploader reads as a final refusal: count the answers of your route.
- This PC is short of memory: measure before each heavy step, one test process at a time, `--maxWorkers=1`.
- Browser runs only through a push here: a manual start of the workflow opened a permission prompt that nobody could answer at night.
- One pgTAP file against the running local database, rolled back: `begin; create extension if not exists pgtap with schema extensions; set local search_path = "$user",
  public, extensions;`, then a new migration if there is one, then the file without its first `begin;`, into `docker exec -i supabase_db_trace psql`. Files that count
  messages or reminders fail there after a race run, because its rows stay until the next reset.
- `clock.ts` (`useNow`) can hold an old reading on a first render: read `pageNow()` where the first value counts.
- A real service binding has no `call`, `apply` or `bind`; the fakes of the edge tests refuse them too (`edge.test-helpers.ts`).
- ADR numbers: 036 and 037 M4, 038 M5, 039 and 042 M6, 040 and 041 M7, 043 the coverage tool. Commit lines at most 100 characters. The repo is public.
- M3b owns `supabase/**`, `packages/shared/**`, `packages/db-types/**`, the lockfile, `e2e/**`, `scripts/**` until its review has passed.

## Prompt for the next chat (M3b lead)
```
Resume Trace as the M3b lead, on the branch m3b/integration of github.com/TraceHiring/TraceHiring.

READ FIRST: CLAUDE.md; docs/AUTOPILOT.md on trace/main; docs/progress/HANDOFF-M3B.md on m3b/integration, all of it; docs/milestones/M3b-summary.md;
docs/progress/m3b-fix-round.md; docs/reviews/M3b.md on m3b/review; specs/m3b-candidate-experience.md sections 1.9, 1.10, 4.6, 14, 15. The repo wins over any handoff.

VERIFY FIRST: the section "To start on any computer" of the handoff: the tip, a clean tree, the CI run of the tip, pnpm verify:fast. Introduce yourself to the supervisor chat
named in the handoff. The founder said "don't compromise with quality".

TASK: the next steps of the handoff in their order.

RULES: CLAUDE.md rules 1 to 9; if one is unclear, write a FOUNDER-QUEUE row, leave that part out, go on. Tests first; never weaken or skip one; never loosen a guard. No merge
into main, no staging dispatch, no production, no paid plan. Never force-push, never --no-verify, never read .env* or secrets, never move or delete branches, tags or
worktrees. The repo is public. Commit and push after every finished step.
```
