# Coverage list (branch `m3b/coverage`, Opus; M3A-REV-10, gate G12)

Read `CLAUDE.md`, `common.md` next to this file (its rules on commits, tests and the public repo), ADR-043, `docs/reviews/M3a.md` (rows G12, REV-10) and
the module table of `.claude/skills/trace-milestone-review/SKILL.md` (G12). The tool is installed and the trial in workerd has passed (ADR-043).

## Goal
A list of what no test runs in session authority, scoring and row-level security, each entry with a new test or a written reason. No threshold.
Coverage shows that code ran, not that a test would notice a mistake: write each new test so that it fails when the behaviour is undone.

## Files
Yours: `scripts/coverage.mjs` with its test, the root script `coverage`, `scripts/test/root-scripts.test.mjs` (add the script, change nothing
else), `docs/progress/m3b-coverage.md` (the list), new tests in `workers/edge/src`, `workers/jobs`, `services/api`, `packages/{band-engine,item-delivery}`
and `supabase/tests` with its count files. **No product code, no migration, no contract, no vitest config, no `apps/**`, no lockfile.** A defect you
find: keep the failing test out of the tree, write the defect with place and effect in your report (not in a public file), go on.

## Build
1. `pnpm coverage [name]`: one target after the other, one vitest process at a time, never the full verify. It prints, by file, the uncovered branches **and**
   the uncovered statements (Istanbul counts no `catch` as a branch), and writes the raw data below `coverage/` (ignored by git). It must fail when a
   target fails or when a listed file is missing from the result.
2. Targets: **session authority** `workers/edge/src/{session-*,token,routes-session,routes-voice,otp-*,lobby-*}.ts` and
   `services/api/src/modules/{candidate,candidate-gateway}`; **scoring** `workers/jobs/src/{quality,integrity,mirror}`, `packages/band-engine`, `packages/item-delivery`.
   The jobs database tests (`vitest.db.config.ts`) count too: merge both runs.
3. **RLS and the database guards.** Istanbul cannot see SQL. (a) Every policy and every grant that a policy depends on: is there an allowed and a denied case? Work
   from the catalog of the scratch server, not from file names, and prove a doubtful one by undoing the policy on the scratch server and running its
   file. (b) The plpgsql guards and definer functions of sessions, consents, withdrawal, media, extra time and results: `plpgsql_check` 2.8 is in the
   image; its profiler gives the statements and branches that no pgTAP file runs. Scratch server only, never in a migration or a test file.
4. The list: file, place, what is not run, "test added" with its name, or the reason (cannot happen and why the check stays; proved by which E2E; owned by a later
   milestone). Group equal reasons. A reason is a fact you checked, not a guess.

## Scratch server
`m3b_jobs` is yours alone: `node docs/progress/m3b-wave0-drafts/scratch.mjs reset jobs`, then `test jobs [file]`, `psql jobs`; jobs database tests with
`JOBS_TEST_DB_URL="postgresql://postgres:scratch@127.0.0.1:54401/work" npx vitest run -c vitest.db.config.ts` in `workers/jobs`. Never touch `supabase_*` or `m3b_api`.

Report as in Wave 1's `common.md`, at most 60 lines: numbers per area before and after, defects found, what stays uncovered and why.
