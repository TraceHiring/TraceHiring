# HANDOFF — 2026-12-22 19:50 IST (D1 CLOSED: merged, tagged `d1-reviewed`, `main` green, staging updated)
Reason for stopping: the task (D1 CLOSE) is done. This file lives on `d1/integration`; the main handoff is on `m1/integration`.

## Where we are (verified this chat)
- **D1 is closed.** PR TraceHiring/TraceHiring#4 merged into `main` as `dcf2ac642e8a984104d2b431f4f909e7f57c934c` (merge commit,
  head `7bedf93`; founder's go-ahead in chat 2026-12-22: "merge"). Annotated tag `d1-reviewed` on the merge commit, pushed.
- CI on `main`, run 51077961781: static, rls, security, migrations and deploy-staging success (first deploy from `main`, both smoke
  tests included); e2e-local and e2e-staging skipped by design on a push. Staging api, edge, candidate, recruiter serve `dcf2ac6`.
- PR CI on the final head `7bedf93`, run 51075759178: static, rls, security, migrations, e2e-local success.
- Closed: 3 of 17 milestones (M0a, M0b, D1).

## Done this chat
| Commit | What |
| --- | --- |
| `388b836` | Dependency state of `m1/integration` ported without its M1-only packages; `pnpm audit --prod` clean, no osv ignore left |
| `7bedf93` | AT-D2 result and the founder's exception (`docs/milestones/D1-summary.md` §6), the open W2-17 High, the port |
| `dcf2ac6` | Merge of PR #4 into `main` |
- The founder reset both staging smoke users (password, TOTP) and the four matching `staging` secrets.

## Not verified
- The staging E2E has not run on `dcf2ac6` (last green: 41370292621 on `2cc6df5`, plus the founder's recorded run on `2cc6df5`,
  55/55). The dependency bumps are covered on staging by the deploy smoke tests only.

## Next step: M1 CLOSE (its own chat, on `m1/integration`)
1. Merge `main` (`dcf2ac6`) into `m1/integration`. A dry run conflicts in four files only: `docs/build-notes.md`,
   `docs/progress/HANDOFF.md`, `docs/progress/LOG.md`, `pnpm-lock.yaml` (regenerate the lockfile; the versions already match).
2. Re-timestamp migrations as `docs/milestones/M1-summary.md` row 19 says (R5-1, R5-30), full `pnpm verify`, CI green on PR #14.
3. Founder: answers to Q-M1-1 to Q-M1-4 (or the safe defaults stand) and the merge go-ahead.
4. On `m1/integration`, replace the "Paused: D1" section of HANDOFF.md with this result.

## Founder items
- Add `e2e-local` back to the required checks of ruleset 25633431. First note: the job runs on a pull request only from a `d1/**`
  branch (`.github/workflows/ci.yml`), so see "Gotchas".
- Workers Paid (OPEN-8a): decide before any load test (M3a).

## Gotchas
- **`e2e-local` as a required check:** on a pull request from any branch outside `d1/**` the job is skipped, and GitHub counts a
  skipped job as passed. Requiring it is harmless but tests nothing for M1 until `ci.yml` also runs it for the `m1/**` PR.
- W2-17 (High, rule 5) is open on `main`, `m1` and `m2`; it closes with the M3a merge. Synthetic data only until then.
- `e2e:record` cannot meet AT-D2 as it is: from India the run takes about 179 s (floor 270 s), and candidate windows cover the
  recruiter and reviewer windows.

## Verify first
`git fetch trace` · `git rev-parse trace/main 'd1-reviewed^{commit}'` (both `dcf2ac6…`) · `gh run view 51077961781`
