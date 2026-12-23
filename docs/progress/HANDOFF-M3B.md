# HANDOFF: M3b, the lead's part of Wave 3 is closed, D6 and D7 are next (chat "M3b BUILD 4", 2026-12-23)

Kept current on `m3b/integration` by the M3b lead. The repo wins over this file. Coordination: the chat "Trace M8 closed beta supervisor"
(session `local_907943da-345d-4623-878b-bf6e5b6e23c5`) coordinates all chats; report to it with commit and CI run id.

## Where we are
- Phase **BUILD**. Waves 0, 1 and 2 are closed. **Wave 3: the lead's part (L0 to L7) is built, reviewed and fixed.** D6 (lobby, help, status) and D7 (voice,
  practice, device check, test screen) have not started. No writer, reviewer or background run of this chat is left.
- What stands and with which commit: `m3b-wave3-preflight.md`. What the reviews found and what became of it: `m3b-wave3-review-findings.md`.
- The device check, practice test, help panel, withdrawal dialog, status page and recordings are **stubs behind fixed props**. No staging deploy before Wave 3 is
  merged. Draft pull request TraceHiring/TraceHiring#21 is never merged.

## Closing proof of the lead's part
On `4a98b7fb`; only documents changed since.
| Check | Result |
| --- | --- |
| Reviews | fresh Opus first reviews (security, spec) on `32df2468`, a confirming review of all fixes, a short check of the last ones: no open finding |
| Full serial `pnpm verify` | green: 14,266 unit tests (1,014 candidate app, 1,177 edge), 6,387 pgTAP assertions, build; first load 103.0 of 150 kB |
| Linux CI | run 51304705256 green; `e2e-local` 43 passed, 2 skipped (the bulk test with its own job, the browser smoke test) |

## Next steps
1. Check the tip, a clean tree and CI. Introduce yourself to the supervisor.
2. **D6 and D7 side by side**, Opus writers, each in its own worktree (`isolation: "worktree"`; the first step is `git switch -c m3b/d6-lobby m3b/integration`, for D7
   `m3b/d7-media`), from `m3b-wave3-briefs/` (`common.md` first). No file has two owners. A change they ask of the lead's files you make on `m3b/integration`,
   tests first, and they merge it.
3. Fresh Opus first reviews (spec, security; for D7 rule 8, buffer and upload in depth), one fix round (Opus), merge, a confirming re-review of the merged
   result, full verify, Linux CI with `e2e-local`. At the merge the lead: deletes `copy.ts` once no screen uses it, makes the guards exact where they now say "at
   most" (recorder, audio graph, voice files, `portalToken`, `portalWithdraw`, `notice-v2`), adapts `e2e/support/candidate-ui.ts` to changed labels, sets the practice link
   in the invite template (B-42).
4. **BUILD 5:** `e2e/tests/m3b-*.spec.ts` (AT-M3b-01, 02, 04, 06, 07, 10, 20, 25, 31, 37; every state of §4.6 for axe in English and Hindi), the measurements, the phone
   steps for the founder (DC-M3b-3, DC-M3b-8; send them to the supervisor), the draft of `docs/milestones/M3b-summary.md`.
5. **Coverage (M3A-REV-10), before the M3b review**, by a third writer in its own worktree; it shares only the lockfile with Wave 3 and changes no product code. The
   supervisor agreed to `@vitest/coverage-istanbul` 4.1.12 (MIT, 2026-10-15) through the catalog, on conditions: **ADR-043**; the packages it brings pass the age rule, osv
   and the licence check; a guard that it reaches no shipped bundle (`scripts/scan-dist.mjs`, as for axe) and that the normal run and CI behave as before; a command of its
   own; first a trial that a deliberately uncovered branch in `workers/edge` shows as uncovered (the tests run in workerd). The result is a list of uncovered branches
   in session authority, scoring and RLS, each with a test or a reason; no threshold. The lead adds the ADR and the lockfile first. Not started; nothing is installed.
6. A fresh chat reviews M3b; the lead does the FIX round. Before the first staging deploy: a grievance contact for every org there.

## Open, with an owner
| What | Owner |
| --- | --- |
| The limit of a closed test page, 1 or 2 minutes (one constant, `SEEN_LIMIT_MS`; numbers in the Wave 3 pre-flight) | founder, after the phone test |
| Trace's support address is `support@tracehiring.tech` (founder, 2026-12-23). `VITE_TRACE_SUPPORT_EMAIL` stays unset until they confirm the mailbox | founder |
| Native review of all Hindi texts and counsel's of the notice | founder, before M8 |
| W2R-SEC-4 (M6), the runbook of `withdrawal.unrecorded` (M8) | M6, M8 |

## Slots and limits
M3b holds the shared local database, the one full-verify slot and the scratch server `m3b_jobs`. Writers, the lead included: 3 above 3 GB of free memory, 2 below, 1
beside a full verify. Reviewers up to 6 over all chats. The founder resets the weekly limit when it reaches 100 %. Commit and push after every finished step.
At 90 % of the 5-hour limit start no new agent. Hand over at 80 % of the context, never while a writer or reviewer of yours runs.
M3b owns `supabase/**`, `packages/shared/**`, `packages/db-types/**`, the lockfile, `e2e/**`, `scripts/**`. ADR numbers: 036 and 037 M4, 038 M5, 039 and 042 M6, 040 and 041
M7, 043 the coverage tool. Questions of the founder about M4 to M8 go to the supervisor.

## Gotchas
- Push: `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace m3b/integration`. Without the helper git waits for a password for ever.
- Every push of the branch runs CI with `e2e-local` through the draft pull request.
- Look at the test result before you commit; never chain the commit to the run. `pnpm verify` runs no browser test.
- Reviewers' copies in the temp folder hold links into this checkout's `node_modules`: never delete them with a tool that follows links, and install no package while
  a reviewer runs tests.
- The guards of the recruiter app keep the word "notice" for M6. An org's seeded default rubric cannot be graded (M5).
- Commit headers and body lines at most 100 characters. The repo is public.

## Prompt for the next chat (M3b lead, D6 and D7)
```
Resume Trace as the M3b lead. Work in the worktree that has m3b/integration checked out (.claude/worktrees/strange-engelbart-c688d2, entered with
EnterWorktree); push only m3b/*, plain pushes.

READ FIRST: CLAUDE.md; docs/AUTOPILOT.md on trace/main; docs/progress/HANDOFF-M3B.md (all of it); docs/progress/m3b-wave3-preflight.md;
docs/progress/m3b-wave3-review-findings.md; docs/progress/m3b-wave3-briefs/; docs/progress/m3b-wave2-preflight.md; docs/progress/m3b-wave1-preflight.md
section 7; specs/m3b-candidate-experience.md sections 1.4, 1.9, 1.10, 3, 4, 9, 11, 14; apps/candidate/src/App.tsx, flow.ts and candidate-guards.test.ts.
The repo wins over any handoff.

VERIFY FIRST: git fetch trace; the tip of trace/m3b/integration, a clean tree, the CI run of that tip. Introduce yourself to the supervisor chat named in the
handoff.

TASK: start both writers at once, D6 and D7, Opus, from the briefs. Then their first reviews, one fix round, merge, confirming re-review, full verify, Linux
CI with e2e-local. Then BUILD 5 if your context allows; otherwise hand over at a clean point.

RULES: CLAUDE.md rules 1 to 9; if one is unclear, write a FOUNDER-QUEUE row, leave that part out, go on. Tests first; never weaken or skip one; never loosen a
guard. No merge into main, no staging dispatch, no production, no paid plan. Never force-push, never --no-verify, never read .env* or secrets, never move or
delete branches, tags or worktrees. The repo is public. Commit and push after every finished step.
```
