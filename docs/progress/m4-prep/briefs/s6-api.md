# S6: api and recruiter: timeline, settings, media, package

**Branch** `m4/s6-api`. **Model and reviews:** **Sonnet** writer; first reviews by **Opus** (spec-reviewer and security-reviewer), then one confirming re-review. The parts in `candidate/**` and `candidate-gateway/**` touch consent and tokens: if a finding there is High, the fix writer is Opus. **Documents** are on `m4/prep` and `m5/prep` until the leads merge them; written against M3b `80f5eda1`, so check line numbers.

## Goal
The recruiter's api gives the card to staff and the timeline only to people assigned to the test; the settings screen gets the 14th setting; a published `b2` test gets its integrity block; the notice v3 reaches the candidate.

## You own
`services/api/src/modules/{report-integrity,media,integrity-settings,candidate,candidate-gateway}/**`, `services/api/src/modules/tests/package/integrity-part.ts`; `apps/recruiter/src/{authoring,settings,review}/**`; `apps/recruiter/src/reports/**` except `QualityCard.*`, `Cards.tsx`, `CardShell.tsx`.

**You do not touch:** `services/api/src/modules/tests/**` otherwise (T4), `apps/recruiter/src/{api,common}/**` and `routes.tsx` (the M4 lead has added what you need), `apps/recruiter/src/{bank,library}/**` (T4), SQL. Every other file has another owner: `docs/progress/m4-prep/ownership.md`.

## Read in full before you start
`CLAUDE.md` · `specs/m4-capture-integrity.md`: §1.4, §2, §4.6 (what the card says), §5.5, §6.1, §6.5, §7, §9, §11 · `docs/progress/m4-prep/bridge.md` §2 to §5 · `docs/progress/m4-prep/spec-vs-code.md` (rulings) · the row of your stream in `docs/progress/m4-prep/preflight.md` §2. Rulings the supervisor has confirmed win over the spec text they name.

## Interfaces you build on, and those you must deliver
- **Today:** `report-integrity/{routes,projection,reasons}.ts`, `integrity-settings/{routes,locks,settings-write}.ts`, `media/**`, `candidate/service.ts` (`sessionGrant`), `candidate-gateway/steps.ts` (`noticeGet`, `consentRecord`; renderer chosen by notice version), `authoring/IntegrityStep.tsx`, `settings/integrity-model.ts`.
- **You deliver:** `GET /v1/orgs/:orgId/reports/:id/integrity/timeline` (200 a page, a cursor), added to `report-integrity/routes.inventory.ts`; `integrityPart()` for `b2` (types in `@trace/shared/contracts/m4`); `sessionGrant` answers `labMode: true` for a drive in lab mode and leaves the field out otherwise (A4-14; else no test starts while the edge is one deploy behind); `accommodationDeclare` never answers `inputAssist` (A4-13); `inviteResolve` answers `usesCamera`, the lobby read `warmup` and `tagScope` (A4-37, A4-38; the SQL is the lead's, M4-b); `noticeGet` renders v3.
- **From M5's contracts:** `SectionDraft` with `format: 'typing'`. You add the choice to `authoring/SectionsEditor.tsx` and `editor-v2-model.ts` (A5-12): forward only, from a pool, no paste rule.
- **M5's marks in the results list and the queue (A5-37):** the contract is there before you start: `@trace/shared/contracts/d1-quality` with the states `needs_attention` and `not_scorable`, the fields `partial` and `calibrated` on `ready`, and one text for each in `RESULT_TEXT`. You show them in `review/ResultsPage.tsx` (`QualityCell`, used by both screens): the two states instead of a score, `partial` and "Not calibrated" beside it and beside the cutoff mark. Never next to a word about integrity or an accommodation. A withdrawal still wins over all of them. Both fields are absent for older test versions: then draw neither mark. **When only one of the two is there, something is wrong: show the neutral `RESULT_TEXT` "This result could not be loaded" and no score** (A5-37). Fixtures: both, none, and each one alone; the last two are red first. T4 delivers the api.

## Rulings that apply to you
M4-2, M4-20 (what may be shown), M4-31, M4-32 · A4-2, A4-14, A4-15 (the lead has done the revoke and the row schema with migration M4-c; you finish the screens), **A4-45** (the settings screen shows the catalog the database names, 13 or 14 settings, never a constant, and no code of yours names a "current" bundle; test for both), A4-16 (one page constant), A4-36 (show the severity word, never for `matched_submission`; its rule id `M4-MATCH` is in no rule table, so `FlagCard.tsx` and `reasons.ts` print the one public sentence instead of an id), A5-12, **A4-41** (`not_ready` on the integrity card only for a voice version with no `scoring_version`, or one older than `m5-scoring-v1`; else `pending`), A4-42 (no recruiter label or path says "notice"), **A4-43** (one sentence for `help_windows`: how often and how long in total, "This does not count against the candidate."; no time, no question, no reason, because the same panel is where an accommodation is asked for; with a test), **A5-37** (you build M5's marks in the results list and the review queue) · B-7, B-15 · F-M4-2, F-M4-14 defaults.

## Acceptance tests
AT-M4-10 (`report-integrity/leak.test.ts`), 27 (`report-integrity/accommodation-shape.test.ts`), 31 (api route inventory), 34 (`authoring/*.test.tsx`), 36 (`report-integrity/paging.test.ts`), and the publish half of 33. **Of M5:** the list half of AT-M5-18 in `review/result-states.test.tsx`, one test per mark in the list and in the queue, "a withdrawn candidate shows none of them", "no mark stands next to a word about integrity".

## Easy to get wrong
- No text of yours names a place where answers are stored or processed: that is an open question of the founder (A4-44).
- No text may say that nobody can listen to a voice answer: staff may play them from M6 on (founder, 2026-12-23). M4 adds no way to play them.
- The four match kinds look the same to a person: one sentence, no number, no time of the revision, no difference between them.
- Compare **values** of the payloads: `no_camera`, an unusable camera and a camera fault must be equal; so must `assistive_input` and `screen_reader`.
- No new media route. None of the new picture kinds is served before M6.
- "Lab mode" copy never says device or address (`d1-guards.test.tsx` refuses it).
- `candidate-gateway` files follow the constant-SQL guard and its snapshot (`sql-statements.snapshot.json`).
- A `b1` test keeps its five signals, its notice and its bytes.

## Added after the first reviews of Wave 0 (`spec-vs-code.md` section 5)
- Your contracts: `IntegrityTimelineRes`, `TIMELINE_PAGE`, `IntegrityCard.details` and `.revision` in `@trace/shared/contracts/d1-integrity`; settings, presets, view and locks of the 14 settings in `@trace/shared/contracts/m4-settings`.
- Beside `burst_after_tab` say that it needs `fullscreen_tab_focus`: without it no leaving is recorded.

- **No answer of yours says that an accommodation was applied (R4):** not on the report, not beside a result, not in a list. The column `sessions.accommodation_applied` is no longer readable by staff after M4-b. Test: it stands in no `select` and in no answer of the api.
- The card shows `EVIDENCE_STRENGTH_MEANS` and `NOT_EVERY_SIGNAL` with every result (built by the lead): keep both, word for word, for every report alike (R1).
- What comes of the input class (`assisted_input`, `input_nokey`) stands in the timeline only, which needs an assignment.
- The lobby read also answers `hasWriting` for a `b2` test: false when it has no written and no typing question (R2; the SQL is the lead's, M4-b). `warmup` follows the setting alone.

## Testing bundle `b2`
`private.current_integrity_bundle()` answers `b1` until all six streams are merged (spec M4-2, 12.5). So test `b2` yourself: a fixture with bundle `b2` in unit tests, the function replaced inside the test in SQL and database tests. Never write `b1` or `b2` as the current bundle in code.

## Rules of this project (all of them apply to you)
- `CLAUDE.md` rules 1 to 9. If something that touches them is unclear, stop that part and ask the lead. Do not guess.
- You work in your own git worktree on branch **`m4/s6-api`**, cut from `m4/integration`. `pnpm install --frozen-lockfile` first.
- **Only the files under "You own".** For anything else write the exact text you need under "Lead asks" in your report.
- Tests first: see each new test fail for the right reason, then write the code. Never weaken, skip or delete a test, and never plan to. An old test changes only where this brief names it.
- Commit at every green step: conventional commits, every line at most 100 characters, last line `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Never `--no-verify`.
- Push only your own branch, plainly: `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace m4/s6-api`. Never force-push, rewrite pushed history, or move or delete a branch, tag or worktree. No merge into `main` or the integration branch: the lead merges. Never merge a Dependabot pull request.
- No production, no staging dispatch, no paid plan, no call to a real vendor. Never read `.env*` files or a secret.
- The repository is public: no secret, no personal data, no recipe for an open security finding. Synthetic data only.
- The shared database stack, Docker and a full `pnpm verify` belong to the lead. At most two test processes of yours at a time; run single files while you work.
- Logs, errors and test names hold ids, counts and constant codes: never an answer, a transcript, a quote, an address, or which accommodation was asked for.
- Check a fact in the code before you use it; the merged code wins over every document. Where the spec is silent on how, take the simplest way and report it.

## Done means
Your acceptance tests pass, and every test of the packages you touched; `tsc`, `eslint --max-warnings=0` and `prettier --check` are clean for them; `python docs/progress/m4-prep/ownership-check.py HEAD` finds no foreign file in your diff (compare with `git diff --stat m4/integration`); the tree is committed and pushed.
Report, at most 60 lines: branch and tip · what is built, by test id · tests with counts · old tests changed, with the reason · choices you made · lead asks with exact text · what is not proved and why. Say plainly what failed or was skipped.
