# M3b Wave 1: what every writer follows

Read in full, in this order: `CLAUDE.md`; `specs/m3b-candidate-experience.md` §1.9 and §1.10 (they win over the rest), §1.4, §3,
§6 to §9, §11, §13.3, §14; `docs/progress/m3b-wave1-preflight.md` (all of it; line numbers are of an older commit); your own
brief; `docs/progress/m3b-wave0-review-findings.md`. Then the files you own. The repo wins over any document: check before you use.

## Setup
- Your own git worktree. `git switch -c <your branch> m3b/integration`, `pnpm install --frozen-lockfile`.
- **Never** touch `supabase_db_trace` or any `supabase_*` container; never run `supabase`, `pnpm test:rls`, `pnpm db:types`,
  `scripts/e2e-local.mjs` or a full `pnpm verify`. The lead runs those. SQL is tried on your own scratch server only, if your
  brief names one: `node docs/progress/m3b-wave0-drafts/scratch.mjs reset <server>`, then `test`, `psql`.
- The PC is shared and has 16 GB: at most two test processes of yours at a time, single packages, single files while you work.
- Never read `.env*`. No network services, no deploy, no push, no stash, no `--no-verify`. Synthetic data only.

## How to work
1. Tests first: write the failing test of a rule, see it fail for the right reason, then the code.
2. Commit at every green step: conventional header, header and body lines at most 100 characters, ending with
   `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
3. Only the files your brief gives you. A change you need elsewhere goes under "Lead asks" with the exact text; do not make it.
   Contracts (`packages/shared/**`), migrations, `packages/**` and `workers/jobs/src/queue/**` belong to the lead.
4. A field that is optional "until its stream" (W0 pattern) becomes required only where your brief says so.
5. An existing test may change only when the spec or the pre-flight §5 names the behaviour that changed. List each such change in
   your report with the rule. Never weaken, skip or delete one to get green.
6. Where the spec is silent on a HOW, choose the simplest option and report it. Where two rules conflict, or rules 1 to 9 of
   `CLAUDE.md` are touched, stop that part and report the question.
7. Match the code around you: strict types, constant SQL with bound parameters, comments only for a rule the code cannot show.

## Rules that reviewers will try to break
- Rules 1 and 2: nothing here joins quality and integrity, and no path rejects anyone.
- W0-19: outside the encrypted declaration, no message, file, chain entry, log or error says **which** accommodation was asked for.
- Nothing about a person in logs, errors or test names: ids, codes and counts only. Error bodies are constant codes.
- After a withdrawal nothing is scored, sent or served, whichever part was down when it came (§3.6, W0-14, W0-24).
- Each retry is safe: at-least-once delivery, exactly-once results.

## Done means
Your acceptance tests and the pre-flight §4 tests of your stream pass; every existing test of the packages you touched passes;
`tsc`, `eslint --max-warnings=0` and `prettier --check` are clean for them; the tree is committed.

Report (at most 60 lines): branch and tip; what is built, by ruling or AT; tests with counts; changed existing tests with the rule;
choices made; lead asks with exact text; what is not proved and why. Say plainly what failed or was skipped.

## Scratch servers (made by the lead)
`jobs` listens on 127.0.0.1:54401 and `api` has no port. The jobs db-tests run on it as they do on the shared stack:
`JOBS_TEST_DB_URL="postgresql://postgres:scratch@127.0.0.1:54401/work" npx vitest run -c vitest.db.config.ts` in `workers/jobs`.
"schema private does not exist" while the lead makes a base is expected; `reset` must end with "migrations applied".
