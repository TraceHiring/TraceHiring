# T1: pure scoring

**Branch** `m5/t1-scoring`. **Model and reviews:** **Opus**; first reviews by spec-reviewer and security-reviewer (the guard), then one confirming re-review. **Documents** are on `m4/prep` and `m5/prep` until the leads merge them; written against M3b `c24ed2f5`, so check line numbers.

## Goal
One pure package with everything that can be decided without a database or a model: totals, passes, medians, typing, the injection guard, forbidden rubric words, the speaking level, calibration metrics. Whole numbers only.

## You own
`packages/scoring/**` (the fixtures are the lead's: add, do not change).

**You do not touch:** `workers/jobs/**` (T3 calls you), `packages/shared/**` (lead), `workers/jobs/src/quality/{score,v2}.ts`: they stay as they are for old scoring versions; you start from copies. Every other file has another owner: `docs/progress/m4-prep/ownership.md`.

## Read in full before you start
`CLAUDE.md` · `specs/m5-scoring.md`: §1.4, §1.5, §4.1, §4.2 (contacts, forbidden criteria), §4.4 in full, §4.5 (speaking level), §4.6 with the worked numbers, §8, §13 · `docs/progress/m4-prep/bridge.md` §2 to §5 · `docs/progress/m5-prep/spec-vs-code.md` (rulings) · the row of your stream in `docs/progress/m5-prep/preflight.md` §2. Rulings the supervisor has confirmed win over the spec text they name.

## Interfaces you build on, and those you must deliver
- **Imports:** `@trace/shared` only (lint wall). **From `@trace/shared/contracts/m5`:** `RubricV2`, `TypingBenchmark`, `TypingResult`.
- **Today:** `computeAnswerQuality`, `roundHalfUpDiv`, `meetsCutoff` (`quality/score.ts`), `planScoredItems` (`quality/v2.ts`).
- **You deliver to T3 and T4** (fix these names on day one and tell the lead):
```ts
scoreTotal(input: { sections: { id; weight }[]; slots: { sectionId; itemId; score: number | null }[] }): TotalResult  // null = not assessed
passesNeeded(provisional: number, cutoff: number): 1 | 3            // |difference| <= 5
medianPoints(passes: readonly CriterionPoints[][]): CriterionPoints[]
scoreTyping(passage: string, typed: string, activeMs: number, benchmark: TypingBenchmark): TypingResult
guardAnswer(text: string, question: string, source: 'typed' | 'transcript'): GuardResult  // kind, copy, cuts, clauses
rubricProblems(rubric: RubricV2, language: 'en' | 'hi'): string[]
checkReason(text: string, rubricExamples: readonly string[]): { ok: true } | { ok: false; issue: string }  // A5-32: this exact signature, M6 uses it too; issue = a fixed word, never the text
speakingLevel(words: TimedWord[], sub: SubScores, thresholds): SpeakingResult | null
calibrationMetrics(rows): CalibrationMetrics
```

## Rulings that apply to you
M5-5, M5-8, M5-10, M5-11, M5-13, M5-14, M5-17, M5-19 · **A5-32** (`checkReason`, pure and exported) · A5-7 (set equality for the new version only) · the arithmetic of old versions never changes.

## Acceptance tests
AT-M5-04 (`passes.property.test.ts`), 05 (`calibration.test.ts`), 06 (`speaking.test.ts`), 07 and 08 (`injection.test.ts`), 10 (`typing.test.ts`), 16 (`total.test.ts`), 24 (`rubric-check.test.ts`; `reason-check.test.ts`: every refused group in EN and HI, 8 words copied from an example, honest reasons pass, and `issue` never holds a word of the text).

## Easy to get wrong
- **Not reached is 0, not assessed leaves the average.** Every slot not assessed → no score at all, `not_scorable`.
- The input type of the total has no field for a band, a flag, coverage, an accommodation or a reason, and an unknown key is refused.
- The guard counts and cuts on a detection copy and maps back to the original text. After cutting it runs again and must find nothing. Cuts over 20 %, or nothing left → no model grades it.
- Zero-width joiners inside Hindi words are legitimate. "Full marks in the feedback survey" is honest.
- Its result is no input of the total.
- Compare graphemes (`Intl.Segmenter`), both texts in NFC. The worked examples of §4.6 are tests: 25 and 69 points.

## Rules of this project (all of them apply to you)
- `CLAUDE.md` rules 1 to 9. If something that touches them is unclear, stop that part and ask the lead. Do not guess.
- You work in your own git worktree on branch **`m5/t1-scoring`**, cut from `m5/integration`. `pnpm install --frozen-lockfile` first.
- **Only the files under "You own".** For anything else write the exact text you need under "Lead asks" in your report.
- Tests first: see each new test fail for the right reason, then write the code. Never weaken, skip or delete a test, and never plan to. An old test changes only where this brief names it.
- Commit at every green step: conventional commits, every line at most 100 characters, last line `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Never `--no-verify`.
- Push only your own branch, plainly: `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace m5/t1-scoring`. Never force-push, rewrite pushed history, or move or delete a branch, tag or worktree. No merge into `main` or the integration branch: the lead merges. Never merge a Dependabot pull request.
- No production, no staging dispatch, no paid plan, no call to a real vendor. Never read `.env*` files or a secret.
- The repository is public: no secret, no personal data, no recipe for an open security finding. Synthetic data only.
- The shared database stack, Docker and a full `pnpm verify` belong to the lead. At most two test processes of yours at a time; run single files while you work.
- Logs, errors and test names hold ids, counts and constant codes: never an answer, a transcript, a quote, an address, or which accommodation was asked for.
- Check a fact in the code before you use it; the merged code wins over every document. Where the spec is silent on how, take the simplest way and report it.

## Done means
Your acceptance tests pass, and every test of the packages you touched; `tsc`, `eslint --max-warnings=0` and `prettier --check` are clean for them; `python docs/progress/m4-prep/ownership-check.py HEAD` finds no foreign file in your diff (compare with `git diff --stat m5/integration`); the tree is committed and pushed.
Report, at most 60 lines: branch and tip · what is built, by test id · tests with counts · old tests changed, with the reason · choices you made · lead asks with exact text · what is not proved and why. Say plainly what failed or was skipped.
