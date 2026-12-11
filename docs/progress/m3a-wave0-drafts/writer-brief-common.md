# M3a Wave 0: common rules for every writer (read first; they win over the rest of a brief)

## Setup
1. You are in your own git worktree on your stream branch (`git branch --show-current`). `git status` must be clean.
   Run `git merge --ff-only m3a/integration` once, then start. `pnpm install` is already done.
2. Read `CLAUDE.md`, the spec sections your brief names in `specs/m3a-session-authority.md` (§1.7 wins over §1.6, which
   wins over the rest), `docs/progress/m3a-wave0-preflight.md` and `docs/progress/m3a-wave0-drafts/live-bodies.md`.
   The code wins over both surveys: check an anchor before you use it.

## Lead decisions for Wave 0 (binding)
- L1 **Transitional contracts.** `pnpm verify` stays green on every merge. New fields that existing code does not emit
  yet (`n`, `nonce`, `ackStreamId`, `connectivity`, the suspended start member) are accepted but **optional** in Wave 0
  with a `// M3a W1:`/`// M3a W2:` comment naming the wave that makes them required. A new *refusal* (for example the
  chain `data` key refusal) is strict at once.
- L2 The contract key for the outage sum is `outageSecondsSum` (the rule-1 sweep refuses `/total/i`; do not loosen it).
  The database column keeps the spec's name `outage_seconds_total`.
- L3 The link pool limit is **5**: Cloudflare refuses anything below 5, so §1.7 SEC2-6's 3 cannot be created (ADR-031
  amendment 2). `private.mirror_session` is not touched (§1.7 DB2-1).
- L4 `canonical-json.ts` already exists and accepts fractions: do not change its behaviour; enforce integers in the
  chain layer.
- L5 Staging bindings are never committed before the founder sends the ids (F-M3a-4): they stay pending.

## Scope
- Change ONLY the files your brief lists as yours. Every file has exactly one owner. If you need another file changed,
  do not edit it: list it under "Lead asks" with the exact change.
- The lead alone owns: root `package.json`, every other `package.json` unless your brief names it, `pnpm-lock.yaml`,
  `pnpm-workspace.yaml`, `packages/db-types/**`, `supabase/tests/{rls,catalog}-min-count`, `docs/build-notes.md`,
  `docs/progress/{HANDOFF,LOG,FOUNDER-QUEUE,RESUME-PROMPT}.md`, all merges and pushes.
- Wave 1 and Wave 2 work (spec §13.3 streams C1-C5) is out of scope, even when it looks small.

## Method (tests first, always)
- Commit the failing tests first (`test(<scope>): …`) after running them and recording how many are red; then implement
  and commit at every green step. Never weaken or delete a test to make it pass.
- Commits: conventional, lowercase subject, every line ≤ 100 chars, `git commit -F <unique file in the scratchpad>`,
  ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never `--no-verify`. Run `npx prettier --write`
  on your files first. One plain git command per shell call; never `cd` to another worktree.
- Run only your own packages' checks, one at a time (the machine is short of RAM): `pnpm --filter <pkg> exec vitest run
  <files>`, then typecheck and lint for that package; for `scripts/**`, `pnpm exec vitest run --root scripts <file>`.
- **Only the lead** runs `supabase start/stop`, `db reset`, `test:rls`, `gen types`, `e2e-local` and `pnpm verify`.
  Database probes are allowed only as rolled-back psql: `docker exec -i supabase_db_trace psql -U postgres -X -q -At -v
  ON_ERROR_STOP=1` with `begin; … rollback;`.
- Never push, never touch another branch or worktree, never force, never read `.env*`, never deploy, no secrets and no
  PII (the repo is public; synthetic data only).
- Anything ambiguous that touches CLAUDE.md rules 1-9: leave it out and list it under "Questions". Anything else: choose
  what fits the spec best and list it under "Choices". Claim only what you ran.

## Final report (under 500 words)
Branch and final SHA; red count at the red commit; test, typecheck and lint results with counts; what was built per spec
item; "Lead asks"; "Choices"; "Questions"; anything not done.
