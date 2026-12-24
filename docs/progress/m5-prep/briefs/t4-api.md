# T4: api and bank: rubrics, typing, voice, follow-ups, quality card

**Branch** `m5/t4-api`. **Model and reviews:** **Sonnet** writer; first reviews by **Opus** (spec-reviewer, security-reviewer, database-reviewer), then one confirming re-review. Findings about results or cutoffs are fixed by an Opus writer. **Documents** are on `m4/prep` and `m5/prep` until the leads merge them; written against M3b `80f5eda1`, so check line numbers.

## Goal
People can write and approve rubrics, add typing passages and voice questions with a rubric and follow-ups, import them, use the new templates, publish; and the recruiter sees a quality card that says graded, being graded, partial, not calibrated or not available, and nothing about integrity.

## You own
`services/api/src/modules/{bank,imports,templates,tests,report-quality,ai-drafts,reports,pools,library}/**` except `tests/package/{core,v1,integrity-part}.ts` and `tests/package/parts.test.ts` (recorded bytes of v1 to v3, the bridge's); `apps/recruiter/src/{bank,library}/**`; `apps/recruiter/src/reports/QualityCard.*`.

**You do not touch:** `apps/recruiter/src/{authoring,settings,review}/**` (S6; the typing choice in the section editor is S6's), `apps/recruiter/src/{api,common}/**` and `routes.tsx` (the M4 lead has added what you need), `Report.module.css`, SQL. Every other file has another owner: `docs/progress/m4-prep/ownership.md`.

## Read in full before you start
`CLAUDE.md` · `specs/m5-scoring.md`: §1.4, §2, §4.1, §4.2 (org rubrics), §4.6, §4.7, §5.2, §5.3, §8, §11.2 · `docs/progress/m4-prep/bridge.md` §2 to §5 · `docs/progress/m5-prep/spec-vs-code.md` (rulings) · the row of your stream in `docs/progress/m5-prep/preflight.md` §2. Rulings the supervisor has confirmed win over the spec text they name.

## Interfaces you build on, and those you must deliver
- **Today:** `bank/{routes,content}.ts`, `imports/{routes,rows}.ts`, `templates/routes.ts`, `tests/{authoring,draft,publish}.ts`, `reports/results.ts`, `report-quality/{routes,quality-dto}.ts`; recruiter `bank/{item-form,ItemFormView,ApprovalsRoute}`, `bank/import/**`.
- **Contracts (lead, done):** `contracts-m1.ts` with typing, voice rubric, follow-ups; `contracts-m5.ts` `RubricV2`; `contracts-d1-quality.ts` with the new states.
- **You deliver:** `items-part.ts` for package v4 (`typing: { passage, seconds }`, `followUps`; the benchmark stays out); the rubric routes of A5-9, added to `bank/routes.inventory.ts`; `bank/rubrics/**` in the recruiter app.
- **From T1:** `rubricProblems` for the check on save. **Database:** migration M5-b (`results_page` with `partial` and `calibrated`, `quality_percentiles`, `rubric_versions.status`).

## Rulings that apply to you
M5-2, M5-11, M5-18 · B-7 (typing needs `b2`; follow-ups are left out below v4) · A5-1, A5-3 (text for voice tests), A5-8 (`private.rubric_gradable`: a valid v2 rubric or a gradable v1 one, never by key or version), A5-9, A5-11, A5-13, A5-21, A5-22, A5-28, A5-29 (`not_scored` only for versions with no `scoring_version`, or one older than `m5-scoring-v1`, in `results.ts` and `report-quality/routes.ts`; `withheld` exists in `results.ts` only and wins there; the card routes know no withdrawal), **A5-37** (**S6 builds the four new marks in the results list and the queue; you deliver the api:** `results.ts` answers the two states and sends `partial` and `calibrated` for every version from `m5-scoring-v1` on and leaves them out for older ones (test: an old test's list is the same byte for byte); your quality card uses the same `RESULT_TEXT`; the two fields stay optional in the contract: pre-flight section 5. **But your own check requires both for every `ready` result from `m5-scoring-v1` on, list and card, and your quality card shows "This result could not be loaded" instead of a score when only one is there; red tests in A5-37**), **A5-43** (the database alone decides the scoring version at publish; send none, and read the stored one for every card and list), **A5-38** (the publish refusal for more than 20 machine-graded questions gets its own code `too_many_graded_questions` and a text that names the limit; counted as one candidate is served), A5-33 (approved typing content is frozen), A5-35 (inline rubrics: "not calibrated" next to the score on the card and in the results list), A5-30 (language per item) · a typing test can be published only after M4's Wave 0 (preflight §2, point 0): until then `items-part.ts` is tested as a pure function · F-M5-2, F-M5-5, F-M5-9 defaults · no recruiter label or path says "notice" (A4-42).

## Acceptance tests
AT-M5-15 (`ai-drafts/*.test.ts`), 18 (api and recruiter tests), the card texts of 25. The M1 publish and import suites stay green.

## Easy to get wrong
- "Partial" is shown wherever a cutoff is shown, with the same words for every cause. Never next to "accommodation applied".
- A rubric is approved by another person than its author, or by an audited self-approval in an org with one eligible member.
- No route name may match `reject|decision|decide|confirm|overturn|appeal|notice|shortlist`.
- The quality card never reads an integrity field; `report-quality` imports nothing neutral (lint wall).
- The bytes of v2 and v3 packages do not change.
- No text may say that nobody can listen to a voice answer: staff may play them from M6 on (founder, 2026-12-23). M5 adds no way to play them.
- Percentiles are for M6 to show: build no screen.

## Rules of this project (all of them apply to you)
- `CLAUDE.md` rules 1 to 9. If something that touches them is unclear, stop that part and ask the lead. Do not guess.
- You work in your own git worktree on branch **`m5/t4-api`**, cut from `m5/integration`. `pnpm install --frozen-lockfile` first.
- **Only the files under "You own".** For anything else write the exact text you need under "Lead asks" in your report.
- Tests first: see each new test fail for the right reason, then write the code. Never weaken, skip or delete a test, and never plan to. An old test changes only where this brief names it.
- Commit at every green step: conventional commits, every line at most 100 characters, last line `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Never `--no-verify`.
- Push only your own branch, plainly: `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace m5/t4-api`. Never force-push, rewrite pushed history, or move or delete a branch, tag or worktree. No merge into `main` or the integration branch: the lead merges. Never merge a Dependabot pull request.
- No production, no staging dispatch, no paid plan, no call to a real vendor. Never read `.env*` files or a secret.
- The repository is public: no secret, no personal data, no recipe for an open security finding. Synthetic data only.
- The shared database stack, Docker and a full `pnpm verify` belong to the lead. At most two test processes of yours at a time; run single files while you work.
- Logs, errors and test names hold ids, counts and constant codes: never an answer, a transcript, a quote, an address, or which accommodation was asked for.
- Check a fact in the code before you use it; the merged code wins over every document. Where the spec is silent on how, take the simplest way and report it.

## Done means
Your acceptance tests pass, and every test of the packages you touched; `tsc`, `eslint --max-warnings=0` and `prettier --check` are clean for them; `python docs/progress/m4-prep/ownership-check.py HEAD` finds no foreign file in your diff (compare with `git diff --stat m5/integration`); the tree is committed and pushed.
Report, at most 60 lines: branch and tip · what is built, by test id · tests with counts · old tests changed, with the reason · choices you made · lead asks with exact text · what is not proved and why. Say plainly what failed or was skipped.
