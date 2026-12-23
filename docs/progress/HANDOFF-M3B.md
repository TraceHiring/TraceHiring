# HANDOFF: M3b, test phase (BUILD 6), before the review (2026-12-24)

Kept current on `m3b/integration` by the M3b lead. The repo wins over this file. Everything named here is on the remote `trace`
(github.com/TraceHiring/TraceHiring). Coordination: the chat "Trace M8 closed beta supervisor" (session `local_907943da-345d-4623-878b-bf6e5b6e23c5`):
report there with commit, counts and CI run id; if it does not exist any more, the founder decides.

## Where we are
- Milestone **M3b**, phase **BUILD**, test phase. Waves 0 to 3 are closed. The browser tests of BUILD 5 are written and merged; most are green on Linux.
- What is proved, what is open, the defects found and the register rows: `docs/milestones/M3b-summary.md` (sections 3, 4 and 6). It is the main document.
- **First fully green run with all browser tests: 51414578513 on `3777b033`** (60 passed, all five jobs green), upload numbers included. After it only documents changed on this
  branch; the fix rounds `m3b/parts` and `m3b/status-fix` (findings: `m3b-build6-review-findings.md`) come next and need a new run.
- Staging runs M3a. Draft pull request TraceHiring/TraceHiring#21 makes CI run on every push of this branch and is never merged. Nobody dispatches a workflow by hand.

## Next steps, in this order
1. **`m3b/parts`** (`3005851d` or later): everything that a test needs is loaded before Start, and a failed load takes only its own part away. Two fresh reviewers read it
   together with the product fixes since `926f2d71`. Fix their findings, merge, then merge `m3b/e2e-parts` (its browser test, red without the first).
2. **`m3b/coverage`** (gate G12): 256 policies measured one by one, then grants and guard functions. State and method: `docs/progress/m3b-coverage.md` on that branch.
   It may be merged with grants and functions open if the summary names them as the first item after the review (supervisor, 2026-12-24). It needs a review of its own.
3. The upload numbers are in (summary section 4).
4. Full serial `pnpm verify`, Linux CI green with `e2e-local` on the exact tip, proof into the summary, then report "M3b ready for REVIEW" to the supervisor. While the review
   runs nobody changes product code here.
5. **FIX round** after the review, by the next lead. Also in it: W3-LOW-1 (an id for each recording, see `m3b-wave3-review-findings.md`); three hardening commits asked for by the
   supervisor: A-AUD-22 (three gitleaks rules), A-D1-14 with M1-38 (search the browser artifact for secret values before the upload), M2-48 (drop `private.backfill_session_grant_exp()`; in the same migration the two
   leftovers that the coverage run found: the policy `consents_insert_api`, whose role has no INSERT any more, and `private.mirror_session`, which only its owner may run).
6. **Phone test** by the founder: `docs/progress/m3b-phone-test.md`. Not tried with a phone yet.

## Which tests have been shown to fail when the rule is broken
- **In unit tests:** every product fix of the table in summary section 6 was seen red first.
- **Not yet, in a browser:** consent gate, allow-list, withdrawal, status page, axe, keyboard. Patches that break one rule each, with what must fail: `docs/progress/m3b-undo/`
  (written, not run). For consent gate and allow-list there is none: try a microphone call before the consent and a sound upload from the device check. The
  reviewer does this on a branch that is never merged.

## Open, with an owner
| What | Owner |
| --- | --- |
| The limit of a closed test page, 1 or 2 minutes (one constant, `SEEN_LIMIT_MS`; numbers in the Wave 3 pre-flight) | founder, after the phone test |
| The mailbox `support@tracehiring.tech`; until it is confirmed `VITE_TRACE_SUPPORT_EMAIL` stays unset and the line hidden | founder |
| Native review of all Hindi texts, counsel's of the notice | founder, before M8 |
| **No real candidate on a test pinned to notice version 1** (published before M3b; synthetic text, and the rules point to the notice): publish such tests again | M8 condition |
| A grievance contact for every org on staging, before the first staging deploy of M3b | lead, at that deploy |
| A test with more than 20 different written rubrics can be published and never scored (`workers/jobs/src/quality/handler.ts`, `quality_too_many_rubrics`; older than M3b) | M5: refuse at publish, or raise the limit |
| A rule about phones in the test: the plan names one (section 3.2), no source says which | founder, with M4 or M6 |
| W2R-SEC-4 (M6), the runbook of `withdrawal.unrecorded` (M8) | M6, M8 |
| W3-LOW-1: the edge's list of recordings names a place, not whose recording it is (`m3b-wave3-review-findings.md`) | M3b FIX |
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
- A real service binding has no `call`, `apply` or `bind`; the fakes of the edge tests refuse them too (`edge.test-helpers.ts`).
- ADR numbers: 036 and 037 M4, 038 M5, 039 and 042 M6, 040 and 041 M7, 043 the coverage tool. Commit lines at most 100 characters. The repo is public.
- M3b owns `supabase/**`, `packages/shared/**`, `packages/db-types/**`, the lockfile, `e2e/**`, `scripts/**` until its review has passed.

## Prompt for the next chat (M3b lead)
```
Resume Trace as the M3b lead, on the branch m3b/integration of github.com/TraceHiring/TraceHiring.

READ FIRST: CLAUDE.md; docs/AUTOPILOT.md on trace/main; docs/progress/HANDOFF-M3B.md on m3b/integration, all of it; docs/milestones/M3b-summary.md;
docs/progress/m3b-wave3-review-findings.md; specs/m3b-candidate-experience.md sections 1.9, 1.10, 4.6, 14, 15. The repo wins over any handoff.

VERIFY FIRST: the section "To start on any computer" of the handoff: the tip, a clean tree, the CI run of the tip, pnpm verify:fast. Introduce yourself to the supervisor chat
named in the handoff. The founder said "don't compromise with quality".

TASK: the next steps of the handoff in their order.

RULES: CLAUDE.md rules 1 to 9; if one is unclear, write a FOUNDER-QUEUE row, leave that part out, go on. Tests first; never weaken or skip one; never loosen a guard. No merge
into main, no staging dispatch, no production, no paid plan. Never force-push, never --no-verify, never read .env* or secrets, never move or delete branches, tags or
worktrees. The repo is public. Commit and push after every finished step.
```
