# ADR-043: Istanbul as the coverage tool, on request only

- **Status:** Accepted (autopilot, 2026-12-23; agreed by the supervisor). A new library needs an ADR (CLAUDE.md stack rule; AUTOPILOT §4).
- **Source:** M3A-REV-10 (`docs/reviews/M3a.md`), gate G12 of the milestone review: coverage of the critical modules "from M3".

## Context
The repo has no coverage tool. The tests of the session authority (`workers/edge`) and of the jobs run in workerd, which V8 coverage does not reach. The number itself is of little use; the list of code that no test runs is.

## Decision
1. **`@vitest/coverage-istanbul` 4.1.12** (MIT, published 2026-10-15, the release of our vitest), pinned in the pnpm catalog, a dev dependency of the measured workspaces only: `workers/edge`, `workers/jobs`, `services/api`, `packages/band-engine`, `packages/item-delivery`.
2. **On request only.** It has a command of its own. `pnpm verify`, `pnpm test`, CI and every vitest config stay as they are, and no build uses it.
3. **Never shipped.** `scripts/scan-dist.mjs` refuses the tool, and any code it has instrumented, in a build.
4. **No threshold.** The result is a list of what no test runs in session authority, scoring and row-level security; each entry gets a test or a written reason.
5. **SQL** is outside its reach. The database functions are measured on a scratch server with `plpgsql_check`, which the Supabase image already holds; it is never enabled by a migration.

## Checked (2026-12-23)
- A branch that a test left out on purpose shows as uncovered inside workerd, and so does code inside the real SessionDO and InviteOtpDO (`*.real.test.ts`).
- Istanbul counts no `catch` block as a branch. The list therefore holds uncovered statements too, not only branches.
- Eight packages are new in the lockfile: `@vitest/coverage-istanbul`, `@istanbuljs/schema` 0.1.6, `html-escaper` 2.0.2, `magicast` 0.5.5 and `make-dir` 4.0.0 (MIT), `istanbul-lib-coverage` 3.2.2, `istanbul-lib-report` 3.0.1 and `istanbul-reports` 3.2.0 (BSD-3-Clause). The newest is of 2026-10-15, past the two-week rule. `pnpm audit` finds nothing.

## Rejected alternatives, and why
- **`@vitest/coverage-v8`:** it needs Node's inspector; workerd has none.
- **Mutation testing (Stryker):** says more, but it is a second runner and hours of machine time; the reviewers undo single behaviours by hand instead.
- **A threshold in CI:** rewards tests that run lines and prove nothing.
