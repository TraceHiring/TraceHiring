# S5: candidate app: warm-up, camera, pause, last question, typing

**Branch** `m4/s5-candidate`. **Model and reviews:** **Opus**; first reviews by spec-reviewer and security-reviewer (consent gate, rule 8), then one confirming re-review. **Documents** are on `m4/prep` and `m5/prep` until the leads merge them; written against M3b `80f5eda1`, corrected for `fba3f648` on 2026-12-24 (`rechecks.md`, last section); check line numbers.

## Goal
The candidate sees the warm-up, a small "Camera on" sign, helpful nudges, the Strict pause with a way out, a follow-up in voice questions, the typing test and one optional last question. In English and Hindi, by keyboard alone, with no word of suspicion.

## You own
`apps/candidate/src/**` except `candidate-guards.test.ts` and `security-hygiene.test.ts`.

**You do not touch:** `apps/candidate/{package.json,public/**}`, the two guard tests (lead), `packages/capture/**` (S3), `workers/edge/**` (S2). Every other file has another owner: `docs/progress/m4-prep/ownership.md`.

## Read in full before you start
`CLAUDE.md` · `specs/m4-capture-integrity.md`: §3 in full, §4.1, §6.2, §6.3, §7 (CSP, model files), §8, §9, §11; M3b spec §4.6 (accessibility), B-22, B-32 · `docs/progress/m4-prep/bridge.md` §2 to §5 · `docs/progress/m4-prep/spec-vs-code.md` (rulings) · the row of your stream in `docs/progress/m4-prep/preflight.md` §2. Rulings the supervisor has confirmed win over the spec text they name.

## Interfaces you build on, and those you must deliver
- **M3b leaves you** (RC-7 to RC-15 and RC-26 of `rechecks.md`, read in the final code): `App.tsx`, `flow.ts`, `media/{consent,permissions}.ts`, `voice/**`, `test/**`, `i18n/catalog.ts` with one copy file per area, the help panel.
- **From S3:** `installCapture`; it replaces `test/signals.ts` and `photo/blur.ts`, which you remove (`packages/config/test/never-build.test.ts:154` names `test/signals.ts`: a lead ask, changed with your merge). **From S2:** `mediaRequests` in the ack, `PUT /v1/session/evidence/:ticketNo`, `pause.request`, `pause.end`, `probe`, the warm-up routes, `accommodation.declare`, `FollowUpView` (A4-39: with a retake on offer show "Record again" and "Go on"). **From the lobby and invite answers (A4-37, A4-38):** `usesCamera`, `warmup`, `tagScope`; no `tagScope` means no browser tag at all.
- **Where the warm-up hangs (A4-37, RC-7):** every start goes through `startTest(photo)` in `App.tsx`. When `lobby.warmup` is true, it opens your step `warmup` with the photo choice instead, from all three places (photo step; rules with `declare: false`, where a candidate without a camera starts; a declaration that would start at once). For a session that exists already the edge answers `warmup: false`. The step begins with `warmup/begin` and shows exactly the `parts` it answers, never deciding from what the page remembers (test: "declared assistive tools, reload, warm-up: no copy task, and no word about it"); when that answers `left_out`, or fails, go straight to its last screen (test: "left out: no task, one press starts"). **The real "Start test" is the last button of the warm-up:** only that press asks for full screen and starts the timer, `ExtraTimeNote` stands beside it, and a "Start test" before it says "Continue" and asks for no full screen (today `startTest` and `declare` do). A button that names an amount of extra time, or asks the employer, keeps its words. **Add `warmup` to `withdrawalPath` in `flow.ts` as `lobby`**, with a test: else the help panel offers no withdrawal while the camera is open. Keep M3b's rule that no test starts with less extra time than its button named (`declare`, RE6-7) and its tests. Import contract types from `@trace/shared/contracts/candidate` only.
- **Practice uses the signals too** (`practice/Practice.tsx`): there take `@trace/capture/signals`, which has no face, camera or media part (guard: P11).
- **Lead asks you will need** (A4-27): the exact file names for the guard's lists of who opens the camera, who opens the microphone for `speech.stat`, who hears `visibilitychange` and who names `localStorage` (only `src/browser-tag.ts`, which removes every `trace.tag.` key at the receipt and at a withdrawal, A4-38). They change in the commit that merges you.
- **New folders:** `warmup/`, `probe/`, `pause/`, `test/TypingItem.tsx`; copy in `warmup/copy.ts`, `probe/copy.ts` with `review: 'pending'`.
- **The typing item** gets `typing: { passage, seconds }` from the package v4. The benchmark is never sent, so do not ask for it. Paste and drop are blocked in it.

## Rulings that apply to you
M4-12, M4-13, M4-19, M4-21, M4-26 (browser tag: made per drive, sent hashed, removed at the receipt, **never** in lab mode), M4-27 to M4-30 · A4-10, A4-13, A4-33, A4-35 (`lang` on the question), **A4-46** (load before Start: warm-up, capture with worker, WASM and model, pause, follow-up, typing question, declaration, last question) · F-M4-7, F-M4-8 defaults. **F-M4-9, founder, 2026-12-23: the last question is typed only; build no recording after the test and no switch for it.** No text may say that nobody can listen to a voice answer or follow-up: staff may play them from M6 on.

## Acceptance tests
AT-M4-23 (`warmup/*.test.tsx`), 38 (`test/TypingItem.test.tsx`), the app half of 18, 24, 27, 28, 30; you prepare the screens for 12 and 39, which the lead runs.

## Easy to get wrong
- Only the encoder with a ticket makes a picture. No ticket, no picture, no request.
- The free text of the warm-up never leaves the device: only `{t, p, d, n, c}` per edit.
- "Continue without the camera" is always there and after it the same reason never pauses again.
- The camera opens after consent only, through `permissions.ts`, each time with a proof. Model **files** may be fetched on the invite page before that (K-11).
- **W3-LOW-1 is yours (accepted for the beta by M3b; `docs/progress/m3b-wave3-review-findings.md`):** the list of recordings names a place, not whose recording it is, so with two devices of one candidate pieces of the other one may be offered. The way: an id that the page makes for each recording, sent with `voice.start` and repeated in the list. Not the id of the start's stream: a start handed to the next stream would look like another device's, and the candidate's own recording would be given up. Your half: `voice/recorder.ts` or `voice/VoiceItem.tsx` makes the id once for each recording (random, no meaning), `voice/uploader.ts` keeps it with the pieces and compares it with the list.
- **Changed by M3b's fix round, do not take it back:** `session-voices.ts` may open late (`openAtLast`) and keeps what it is told until then (`known`, `startRefused`): a follow-up uses the same way, so nothing refused leaves the device. `steps/UploadLine.tsx` with the warning before the page goes stands on the receipt, the on-hold screen and the status page (M3B-REV-2): keep it beside the last question. `voice/uploader.ts` sends a replaced recording last (`replaced`). `test/InPlaceQuestion.tsx`, `test/SectionTimer.tsx` and `page-clock.ts` are new. A test page closed for more than 2 minutes asks for the link and a code (founder, 2026-12-24; it was 1). `PortalStatusRes.media` can be null.
- The mid-test declaration works from the next event on. Nothing on the screen or in a request later says which one was made.
- No sentence may hint at cheating, a flag or an outcome; the banned-word tests run in both languages.
- First load stays within 150 kB: everything of yours is a lazy chunk. **But every file needed between Start and the receipt, capture included, is loaded before Start (A4-46)**, with M3b's mechanism: **`parts.ts` is the only file with an `import(…)`** (`LOADERS`, one entry for each part by the name of its file; `IN_A_TEST` says whether a running test can need it: `true`, `false` or `voice`), `PartOf.tsx` shows a part and holds the boundary, `partsOfATest`, `loadAll` and `keepLoading` load before Start. `React.lazy` and `Suspense` are refused by the guard. Add your parts there; a part needed only with the camera needs a third word beside `voice`. The guard pins `IN_A_TEST`, who may ask for a part and the calls in `App.tsx` word for word (`candidate-guards.test.ts`): the new lists are a lead ask. Build no second mechanism. Tests: `preload.test.tsx`.

## Changed after the first reviews of Wave 0 (`spec-vs-code.md` section 5)
- An open warm-up always has the parts `write` and `copy`; with `left_out` you go to its last screen, and the camera is calibrated in the first 60 s of the test.
- The follow-up's events carry `part: 'follow_up'` and the question's own `n`. `recording` (a new uuid for each recording) goes with `voice.start` and is compared with `VoiceViewV4`.
- `latencyP95Ms` and `finals` go with the submit; `probe/finish` takes `ProbeFinishReq`.

- `left_out` can also mean that the test has nothing to write; you never know why, and no text says it (R2).

## Testing bundle `b2`
`private.current_integrity_bundle()` answers `b1` until all six streams are merged (spec M4-2, 12.5). So test `b2` yourself: a fixture with bundle `b2` in unit tests, the function replaced inside the test in SQL and database tests. Never write `b1` or `b2` as the current bundle in code.

## Rules of this project (all of them apply to you)
- `CLAUDE.md` rules 1 to 9. If something that touches them is unclear, stop that part and ask the lead. Do not guess.
- You work in your own git worktree on branch **`m4/s5-candidate`**, cut from `m4/integration`. `pnpm install --frozen-lockfile` first.
- **Only the files under "You own".** For anything else write the exact text you need under "Lead asks" in your report.
- Tests first: see each new test fail for the right reason, then write the code. Never weaken, skip or delete a test, and never plan to. An old test changes only where this brief names it.
- Commit at every green step: conventional commits, every line at most 100 characters, last line `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Never `--no-verify`.
- Push only your own branch, plainly: `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace m4/s5-candidate`. Never force-push, rewrite pushed history, or move or delete a branch, tag or worktree. No merge into `main` or the integration branch: the lead merges. Never merge a Dependabot pull request.
- No production, no staging dispatch, no paid plan, no call to a real vendor. Never read `.env*` files or a secret.
- The repository is public: no secret, no personal data, no recipe for an open security finding. Synthetic data only.
- The shared database stack, Docker and a full `pnpm verify` belong to the lead. At most two test processes of yours at a time; run single files while you work.
- Logs, errors and test names hold ids, counts and constant codes: never an answer, a transcript, a quote, an address, or which accommodation was asked for.
- Check a fact in the code before you use it; the merged code wins over every document. Where the spec is silent on how, take the simplest way and report it.

## Done means
Your acceptance tests pass, and every test of the packages you touched; `tsc`, `eslint --max-warnings=0` and `prettier --check` are clean for them; `python docs/progress/m4-prep/ownership-check.py HEAD` finds no foreign file in your diff (compare with `git diff --stat m4/integration`); the tree is committed and pushed.
Report, at most 60 lines: branch and tip · what is built, by test id · tests with counts · old tests changed, with the reason · choices you made · lead asks with exact text · what is not proved and why. Say plainly what failed or was skipped.
