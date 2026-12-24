# S1: band engine 3 and the deriver

**Branch** `m4/s1-engine`. **Model and reviews:** **Opus**; first reviews by spec-reviewer and security-reviewer, then one confirming re-review. **Documents** are on `m4/prep` and `m5/prep` until the leads merge them; written against M3b `80f5eda1`, so check line numbers.

## Goal
Two pure packages. `deriveSignals(params, evidence)` turns stored events and server facts into signals; `computeBand(table, input)` turns signals into a band. Same inputs, same band, for ever. Neither reads a clock, a network, a storage or a random source. No number of plan §6 is in code: all come from the pinned `detector_params`.

## You own
`packages/band-engine/**`, `packages/integrity-derive/**` (the fixtures there are the lead's: add, do not change).

**You do not touch:** `workers/jobs/**` (S4 calls you), `packages/shared/**` (lead). Every other file has another owner: `docs/progress/m4-prep/ownership.md`.

## Read in full before you start
`CLAUDE.md` · `specs/m4-capture-integrity.md`: §0 (facts), §1.4, §1.5, §4.4, §4.5, §4.6 with every worked case, §5.4, §9 · `docs/progress/m4-prep/bridge.md` §2 to §5 · `docs/progress/m4-prep/spec-vs-code.md` (rulings) · the row of your stream in `docs/progress/m4-prep/preflight.md` §2. Rulings the supervisor has confirmed win over the spec text they name.

## Interfaces you build on, and those you must deliver
- **Today:** `packages/band-engine/src/{band,types,index}.ts`: `computeBand(table, input)`, `parseRuleTable`, `canonicalJson`, `BAND_ENGINE_VERSION = 'band-engine-2'`. The lead has moved engine 2 to `src/engines/v2` and recorded its outputs: never edit them.
- **From `@trace/shared/contracts/m4`:** `DetectorParamsV1`, `IntegrityInputV1`, `EvidenceEventLineV4`, `WarmupReq`. **From `@trace/shared/evidence-check`:** `OpenEditLine`. **From `@trace/shared/session-facts`:** `SessionFact`, `PROBE_CONSISTENCY`. **From `@trace/shared/words`:** `wordsOf`.
- **You deliver to S4** (fix these names on day one and tell the lead):
```ts
// @trace/band-engine
engineFor(version: 'band-engine-2' | 'band-engine-3'): { compute(table: RuleTable, input: BandInput): BandOutput }
// @trace/integrity-derive
interface DeriveEvidence { input: IntegrityInputV1; events: readonly EvidenceEventLineV4[]; edits: readonly Omit<OpenEditLine, 'salt'>[];
  warmup: WarmupReq | null; facts: readonly SessionFact[]; matches: readonly NormalisedMatch[] }
// `edits` come from checkEditLines: opened lines without their salt
deriveSignals(params: DetectorParamsV1, evidence: DeriveEvidence): DerivedSignal[]   // seq 1,000,000 + n, fixed order
coverageV2(params: DetectorParamsV1, evidence: DeriveEvidence): { permille: number; low: boolean;
  applicable: Family[]; usable: Family[]; strength: number; camera: 'scored' | 'not_delivered' | 'not_scored' }
```

## Rulings that apply to you
M4-1 to M4-6, M4-8 to M4-11, M4-20, M4-34 · A4-5 (input version `m4-input-v1`) · A4-8 (catalog v2) · A4-31 (facts numbered 900,000 + n) · A4-32 (what a word is) · A4-34 (a help window survives a reconnect), **A4-43** (you derive `help_windows`: count and total length, one line for each session, in no rule) · the help and nudge rules of `workers/jobs/src/integrity/input-version.ts` are taken over with the same limits.

## Acceptance tests
AT-M4-01, 02 (engines), 03, 04, 05, 06, 15, 17, 25, 26, 28 (nudges), 30 (facts), 37. The four cases of A4-43 stand in `nudges.test.ts`. Files as named in §13.

## Easy to get wrong
- `M4-REPLAY` is `validated: false` on `m4-v1`. The exit gate is proved with a fixture ruleset, never by switching it on.
- Below the floor the result is never Clear, but a validated flag still wins (founder, 2026-10-14).
- A session without a warm-up, however that came about, gives no flag and no lower coverage; only typing provenance is unusable. Skipped, left out by the server and never begun give the same result in every field, evidence strength (§4.6) included (A4-37, with a test).
- An unusable camera, a denied one, a missing one and an accommodation must give the **same** strength. Families suppressed by `inputAssist` count as applicable and usable, so they do not lower it (R1). If your test can tell the cases apart from the output, so can a recruiter.
- Integer arithmetic only; shuffled event order must not change a byte of the output.

## Changed after the first reviews of Wave 0 (wins over the text above; `spec-vs-code.md` section 5)
- A family suppressed by `inputAssist` arrives as `usable: true` and counts as usable. Test: with and without it the same strength, for every combination of lost photo, camera and warm-up.
- `DeriveEvidence` gets the pinned `settings` too (what the test uses decides "applicable"). `retyping` looks at items of kind `written` only: `IntegrityInputV1.items` has kinds and times, `baselineItem` the second baseline. `captureLatencyP95Ms: null` is not "too slow".
- `retyping.pauseMs` says what a pause is.

- The strength is "how much of the data that this test expected has arrived", never "how much was watched" (R1). `assisted_input` and `input_nokey` are in no rule, no family and no strength, for everybody.

## Testing bundle `b2`
`private.current_integrity_bundle()` answers `b1` until all six streams are merged (spec M4-2, 12.5). So test `b2` yourself: a fixture with bundle `b2` in unit tests, the function replaced inside the test in SQL and database tests. Never write `b1` or `b2` as the current bundle in code.

## Rules of this project (all of them apply to you)
- `CLAUDE.md` rules 1 to 9. If something that touches them is unclear, stop that part and ask the lead. Do not guess.
- You work in your own git worktree on branch **`m4/s1-engine`**, cut from `m4/integration`. `pnpm install --frozen-lockfile` first.
- **Only the files under "You own".** For anything else write the exact text you need under "Lead asks" in your report.
- Tests first: see each new test fail for the right reason, then write the code. Never weaken, skip or delete a test, and never plan to. An old test changes only where this brief names it.
- Commit at every green step: conventional commits, every line at most 100 characters, last line `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Never `--no-verify`.
- Push only your own branch, plainly: `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace m4/s1-engine`. Never force-push, rewrite pushed history, or move or delete a branch, tag or worktree. No merge into `main` or the integration branch: the lead merges. Never merge a Dependabot pull request.
- No production, no staging dispatch, no paid plan, no call to a real vendor. Never read `.env*` files or a secret.
- The repository is public: no secret, no personal data, no recipe for an open security finding. Synthetic data only.
- The shared database stack, Docker and a full `pnpm verify` belong to the lead. At most two test processes of yours at a time; run single files while you work.
- Logs, errors and test names hold ids, counts and constant codes: never an answer, a transcript, a quote, an address, or which accommodation was asked for.
- Check a fact in the code before you use it; the merged code wins over every document. Where the spec is silent on how, take the simplest way and report it.

## Done means
Your acceptance tests pass, and every test of the packages you touched; `tsc`, `eslint --max-warnings=0` and `prettier --check` are clean for them; `python docs/progress/m4-prep/ownership-check.py HEAD` finds no foreign file in your diff (compare with `git diff --stat m4/integration`); the tree is committed and pushed.
Report, at most 60 lines: branch and tip · what is built, by test id · tests with counts · old tests changed, with the reason · choices you made · lead asks with exact text · what is not proved and why. Say plainly what failed or was skipped.
