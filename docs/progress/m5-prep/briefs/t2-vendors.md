# T2: Bedrock client, vendor interfaces, mocks

**Branch** `m5/t2-vendors`. **Model and reviews:** **Opus**; first reviews by spec-reviewer and security-reviewer, then one confirming re-review. **Documents** are on `m4/prep` and `m5/prep` until the leads merge them; written against M3b `80f5eda1`, so check line numbers.

## Goal
One signed client for Claude on Bedrock in India, three adapters over it (grader, drafter, consistency check), the speech-to-text interface with a deterministic mock. No call to a real vendor in any test.

## You own
`packages/vendors/src/{bedrock/**,stt-*,consistency-*,llm-*,index.ts}`.

**You do not touch:** `packages/vendors/src/{messaging*,key-manager*}` (frozen; do not widen `messaging-aws.ts`, write your own small client over `aws4fetch`), `packages/vendors/package.json` (lead), `workers/jobs/**`. Every other file has another owner: `docs/progress/m4-prep/ownership.md`.

## Read in full before you start
`CLAUDE.md` · `specs/m5-scoring.md`: §0 (facts), §1.4, §4.2, §4.3, §4.5 (interface, untrusted answers), §6, §7, §10 · `docs/progress/m4-prep/bridge.md` §2 to §5 · `docs/progress/m5-prep/spec-vs-code.md` (rulings) · the row of your stream in `docs/progress/m5-prep/preflight.md` §2. Rulings the supervisor has confirmed win over the spec text they name.

## Interfaces you build on, and those you must deliver
- **Today:** `llm-grader.ts` (`LlmGrader`, `GradeRequest`, `RubricSnapshot`, `MockLlmGrader`), `llm-drafter.ts`, `llm-drafter.mock.ts` (`assertMockDrafterEnv`), `messaging-aws.ts` as a pattern for signing with an injected `fetch` and clock.
- **The lead has fixed** `SttProvider`, `ConsistencyCheck` and the new fields of `GradeRequest`/`GradeResult`; the simulated servers are `scripts/lib/{sim-bedrock,sim-stt}.mjs`.
- **No speech-to-text adapter:** the founder has not chosen a vendor (ABH-86) and no milestone builds one yet (A5-42). You write the interface's mock and nothing that names a vendor; your report says that the adapter is open.
- **You deliver to T3:** `bedrockClient({ credentials, fetch, now })`, `createBedrockGrader(config)`, `createBedrockDrafter`, `createBedrockConsistency`, `MockSttProvider`, `MockConsistencyCheck`, `mock-2` of the grader, `VendorError { kind: 'throttled' | 'unavailable' | 'refusal' | 'cut_off' | 'schema' | 'config' | 'bad_request' }`.
- Host fixed in code: `bedrock-runtime.ap-south-1.amazonaws.com`. Model ids from a code list, all starting `in.anthropic.`.

## Rulings that apply to you
M5-6, M5-8, M5-15, M5-18 (`mock-2`), M5-20 · F-M5-1 (the `in.` profile is allowed; `apac.` and `global.` are refused) · A5-25 · A5-39 (your consistency adapter is not validated: it changes no rule and its result stays context) · A5-42 · check rule 13 of `scripts/check-boundaries.mjs`: a mock has an environment guard that allow-lists dev and staging.

## Acceptance tests
AT-M5-12 (`bedrock/grader.test.ts`), 17 (`bedrock/client.test.ts`), 22 (`bedrock/{drafter,consistency}.test.ts`), the adapter half of 14.

## Easy to get wrong
- Look up the request and response shape in AWS's and Anthropic's current documentation before you write it: structured output, stop reasons, cache points. Do not write it from memory.
- The request holds no id, name, org, position or language of the person. The key-set test and the seeded-marker test cover **every** adapter.
- Three tagged blocks, `<`, `>` and `&` escaped in all three; the random tag of the answer is new for each request. Only prompt, rubric and question may be cached.
- A vendor's answer is untrusted: strict parse, `jobRef` pattern, no URL from the vendor, no redirect.
- An error never carries the prompt, the answer or the vendor's text.

## Rules of this project (all of them apply to you)
- `CLAUDE.md` rules 1 to 9. If something that touches them is unclear, stop that part and ask the lead. Do not guess.
- You work in your own git worktree on branch **`m5/t2-vendors`**, cut from `m5/integration`. `pnpm install --frozen-lockfile` first.
- **Only the files under "You own".** For anything else write the exact text you need under "Lead asks" in your report.
- Tests first: see each new test fail for the right reason, then write the code. Never weaken, skip or delete a test, and never plan to. An old test changes only where this brief names it.
- Commit at every green step: conventional commits, every line at most 100 characters, last line `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Never `--no-verify`.
- Push only your own branch, plainly: `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace m5/t2-vendors`. Never force-push, rewrite pushed history, or move or delete a branch, tag or worktree. No merge into `main` or the integration branch: the lead merges. Never merge a Dependabot pull request.
- No production, no staging dispatch, no paid plan, no call to a real vendor. Never read `.env*` files or a secret.
- The repository is public: no secret, no personal data, no recipe for an open security finding. Synthetic data only.
- The shared database stack, Docker and a full `pnpm verify` belong to the lead. At most two test processes of yours at a time; run single files while you work.
- Logs, errors and test names hold ids, counts and constant codes: never an answer, a transcript, a quote, an address, or which accommodation was asked for.
- Check a fact in the code before you use it; the merged code wins over every document. Where the spec is silent on how, take the simplest way and report it.

## Done means
Your acceptance tests pass, and every test of the packages you touched; `tsc`, `eslint --max-warnings=0` and `prettier --check` are clean for them; `python docs/progress/m4-prep/ownership-check.py HEAD` finds no foreign file in your diff (compare with `git diff --stat m5/integration`); the tree is committed and pushed.
Report, at most 60 lines: branch and tip · what is built, by test id · tests with counts · old tests changed, with the reason · choices you made · lead asks with exact text · what is not proved and why. Say plainly what failed or was skipped.
