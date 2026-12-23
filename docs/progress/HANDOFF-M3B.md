# HANDOFF: M3b, Wave 3 is closed; the coverage list and BUILD 5 are next (2026-12-23)

Kept current on `m3b/integration` by the M3b lead. The repo wins over this file. Everything named here is on the remote `trace`
(github.com/TraceHiring/TraceHiring); nothing is only on one computer. The lead who closed Wave 3 has handed over and writes nothing any more. Next is the chat "M3b BUILD 6: test
phase and fix round". Coordination: the chat "Trace M8 closed beta supervisor" (session `local_907943da-345d-4623-878b-bf6e5b6e23c5`): report there with commit, counts and CI run
id; if it does not exist any more, the founder decides.

## Where we are
- Milestone **M3b**, phase **BUILD**. Waves 0, 1, 2 and **3** are closed: the candidate app is complete in English and Hindi. No writer, reviewer or run is left.
- What the reviews found and what became of it: `m3b-wave3-review-findings.md`.
- Not started: the browser specs of BUILD 5, the measurements, the phone test, the draft of `docs/milestones/M3b-summary.md`. Paused half-way: the coverage list.
- No staging deploy yet: staging runs M3a. Draft pull request TraceHiring/TraceHiring#21 makes CI run and is never merged.

## Proof
On `80f5eda1` (the last code commit is `bf2b8e7a`); only this file changed since.
| Check | Result |
| --- | --- |
| Reviews | D6 and D7: two fresh Opus first reviews each, a fix round each; the merged result: two fresh confirming reviews, a last fix round, a short check of it and of the last fix. No open Blocking, High or Medium finding |
| Full serial `pnpm verify` | exit 0: 15,289 unit tests (2,027 candidate app, 1,182 edge), 85 pgTAP files with 6,389 assertions, build; first load 113.9 of 150 kB |
| Linux CI | run 51384468364 green; `e2e-local` 43 passed, 2 skipped (the bulk test with its own job, the browser smoke test) |

## Next steps, in this order
1. **Coverage list (M3A-REV-10, gate G12), before the M3b review.** Branch `m3b/coverage`. The TypeScript half is done; policies, grants and the database guards are not
   started. How to go on, with commands: `docs/progress/m3b-coverage.md` on that branch. First merge `m3b/integration` into it. Then a review, then the merge.
2. **BUILD 5, browser specs** `e2e/tests/m3b-*.spec.ts`: AT-M3b-01, 02, 04, 06, 07, 10, 20, 25, 31, 37 (spec section 14); every state of section 4.6 for axe in English and Hindi; the
   keyboard run. Ready and not used yet: `publishSpoken` in `e2e/support/m3b.ts` (a test with spoken answers; never run against a stack), a microphone that plays speech-like
   sound for every `m3a-*` and `m3b-*` spec, one recruiter per spec file (`M3B_...` in `scripts/e2e-local.mjs`). `e2e-local` takes 12 to 13 of its 25 minutes.
3. **Measurements** (upload within 2 minutes at 512 kbit/s: AT-M3b-01) and the summary draft with its deferred gates.
4. **Phone test** (DC-M3b-3, DC-M3b-8), by the founder with a step list in plain words, one action per step. No staging deploy is needed: with the phone on USB and USB debugging on, `adb reverse tcp:5173
   tcp:5173` and `adb reverse tcp:8787 tcp:8787` let Chrome on the phone open the app of the local stack at `http://localhost:5173`, which counts as secure, so camera and microphone work.
   Planned, not tried: a run mode of `scripts/e2e-local.mjs` that keeps the stack up, makes a test with a spoken answer, opens the link on the phone and shows the code.
5. **REVIEW** by a fresh chat (`trace-milestone-review`), then the FIX round.

## Open, with an owner
| What | Owner |
| --- | --- |
| The limit of a closed test page, 1 or 2 minutes (one constant, `SEEN_LIMIT_MS`; numbers in the Wave 3 pre-flight) | founder, after the phone test |
| The mailbox `support@tracehiring.tech`; until it is confirmed `VITE_TRACE_SUPPORT_EMAIL` stays unset and the line hidden | founder |
| Native review of all Hindi texts, counsel's of the notice | founder, before M8 |
| **No real candidate on a test pinned to notice version 1** (published before M3b; synthetic text, and the rules point to the notice): publish such tests again | M8 condition |
| A grievance contact for every org on staging, before the first staging deploy of M3b | lead, at that deploy |
| A test with more than 20 different written rubrics can be published and never scored (`workers/jobs/src/quality/handler.ts`, `quality_too_many_rubrics`; older than M3b) | M5: refuse at publish, or raise the limit |
| Two tries of one withdrawal that overlap can leave the lobby record at `refused` although the api holds it (`workers/edge/src/lobby-core.ts`, `#close`; read, not proved) | M3b FIX or M6 |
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
- ADR numbers: 036 and 037 M4, 038 M5, 039 and 042 M6, 040 and 041 M7, 043 the coverage tool. Commit lines at most 100 characters. The repo is public.
- M3b owns `supabase/**`, `packages/shared/**`, `packages/db-types/**`, the lockfile, `e2e/**`, `scripts/**` until its review has passed.

## Prompt for the next chat (M3b lead)
```
Resume Trace as the M3b lead, on the branch m3b/integration of github.com/TraceHiring/TraceHiring. Wave 3 is closed; its lead has handed over.

READ FIRST: CLAUDE.md; docs/AUTOPILOT.md on trace/main; docs/progress/HANDOFF-M3B.md on m3b/integration, all of it; docs/progress/m3b-wave3-review-findings.md;
specs/m3b-candidate-experience.md sections 1.9, 1.10, 4.6, 10, 14, 15. For the coverage list: docs/progress/m3b-coverage.md on m3b/coverage. The repo wins over any handoff.

VERIFY FIRST: the section "To start on any computer" of the handoff: the tip, a clean tree, the CI run of the tip, pnpm verify:fast. Introduce yourself to the supervisor chat
named in the handoff. The founder said "don't compromise with quality".

TASK: the next steps of the handoff in their order: coverage list, BUILD 5 (browser specs, measurements, summary draft), the phone test steps for the founder. Then a fresh
chat reviews M3b and you do the FIX round.

RULES: CLAUDE.md rules 1 to 9; if one is unclear, write a FOUNDER-QUEUE row, leave that part out, go on. Tests first; never weaken or skip one; never loosen a guard. No merge
into main, no staging dispatch, no production, no paid plan. Never force-push, never --no-verify, never read .env* or secrets, never move or delete branches, tags or
worktrees. The repo is public. Commit and push after every finished step.
```
