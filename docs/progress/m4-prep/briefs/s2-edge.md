# S2: edge: tickets, pause, warm-up, probe, evidence files

**Branch** `m4/s2-edge`. **Model and reviews:** **Opus**; first reviews by spec-reviewer and security-reviewer, then one confirming re-review. **Documents** are on `m4/prep` and `m5/prep` until the leads merge them; written against M3b `80f5eda1`, corrected for `fba3f648` on 2026-12-24 (`rechecks.md`, last section); check line numbers.

## Goal
The session object issues media tickets, checks the client's text hashes, pauses a Strict test, runs the warm-up, the last question and the voice follow-up, serves typing items, and writes the evidence files the jobs read. A session of an old test behaves exactly as today.

## You own
`workers/edge/src/**` (all of it; M3b's streams have ended).

**You do not touch:** `workers/edge/wrangler.jsonc`, `packages/shared/**` (lead), `apps/candidate/**` (S5). Every other file has another owner: `docs/progress/m4-prep/ownership.md`.

## Read in full before you start
`CLAUDE.md` · `specs/m4-capture-integrity.md`: §1.4, §3, §4.2, §6.2 to §6.4, §7, §8, §9, §11, §16 · `docs/progress/m4-prep/bridge.md` §2 to §5 · `docs/progress/m4-prep/spec-vs-code.md` (rulings) · the row of your stream in `docs/progress/m4-prep/preflight.md` §2. Rulings the supervisor has confirmed win over the spec text they name.

## Interfaces you build on, and those you must deliver
- **Today:** `session-core.ts` (`SessionCore`, `Meta`, `SESSION_LIMITS`, `evidenceKeys`), `session-core-v2.ts` (package dispatch on `v`), `session-evidence.ts` (`replayAnswers`, `eventsNdjson`), `session-last-message.ts` (`finalMessage`), `session-voice-desk.ts`, `session-notes.ts`, `lobby-core.ts`, `lobby-record.ts`, `jpeg.ts`, `routes-photo.ts`, `route-inventory.test.ts`.
- **From `@trace/shared/contracts/m4`:** `TestPackageV4`, `MediaTicket`, `WarmupReq`, `IntegrityInputV1`, `FollowUpView`, the lobby additions of A4-37, `ProbeFileV1`, `ClientEventV4`; `EditLineV1` is in `@trace/shared/evidence-check`; the lead flips the old names when you merge.
- **You deliver to M4's S4 and to M5:** `edits.ndjson`, `warmup.json`, `probe.json`, `integrity-input.json` with their hashes in the final mirror; on `served[]` of the mirror `assessable` and `activeMs`; `probeAnswered`. `assessable` is false for a skipped or technically lost voice item, for typing under `inputAssist`, and for typing when an outage or pause took more than half of the item's time. It never says why.
- **Routes:** §7, plus the header `x-voice-part: follow_up` on the voice route (A4-7).

## Rulings that apply to you
M4-7 (b), M4-8, M4-9, M4-12, M4-15, M4-16, M4-21, M4-26 to M4-30, M4-35 · **A4-1 with section 1a** (open lines with that event's own salt, closed lines for every other leaf without a line; `leafKey` never leaves the object; the salt goes into this one file and into no ack, view, mirror, log or error, with a test that searches for one; a second test compares kinds and counts of the closed lines with the stored events), A4-37 (the warm-up step between photo and start; `usesCamera` handed through), A4-38 (browser tag: dropped without a word in lab mode), A4-39 (follow-up shape; `?followup=1` gets the rule of `?retake=1`: any other value 400, unknown keys stay ignored; M3b ignores `followup` until you add it, and **both together answer 400, which you build and test**; "Go on" without a complete first recording ends the offer and draws no follow-up; after `interrupted` the offer stands although attempt 1 is complete, after `no_audio` and `corrupt` it ends then; a plain read of a position never uses up a retake, W1-19, and pieces of an acknowledged first attempt are still taken after the second was served, W1-20: RC-22) · A4-3, A4-4, A4-6, A4-7, A4-9, A4-13, A4-14, A4-20 (contacts list), A4-21 (size), A4-25, A4-35 (item language) · B-7 (package v4 = `b2`), B-15 (one route list).

## Acceptance tests
AT-M4-07 (labels: `session-replay.test.ts`), 08 (`replay.property.test.ts`), 13, 18, 23 (`lobby-warmup.test.ts`), 24, 27 (`session-suppression.test.ts`), 28 (`session-nudge.test.ts`), 30 (`session-probe.test.ts`), 33 (`session-capture-set.test.ts`), 38 (`session-package-v4.test.ts`).

## Easy to get wrong
- The answers of a `b1` test stay the same byte for byte as before. That test stays in `pnpm verify` for good; never record its answers again to make it pass (A4-45).
- Do the async work (hashing, reading a body) first, then read, decide and write in one synchronous transaction. Reserve the ticket and hash **before** the R2 put.
- `integrity-input.json` lists **every** family for **every** session. It holds no counter of M3a, no `accommodation`, `kinds`, `suppressed`, `cameraOff`, `inputAssist`. `probe_not_possible` is recorded for accommodated and other people alike.
- A pause and an outage must never credit the same second twice.
- The settle window now has two reasons with ends of their own (A4-6). The final message is still written once.
- The new `probe.*` events go through the same acceptance path as every event (number, leaf, chain in one step); today an event after the end other than `answer.voice` is acknowledged and not stored.
- **The last question is typed only** (founder, 2026-12-23, F-M4-9): no recording after the test, no route, message kind or setting for one, and no switch prepared.
- A reload during the last question must bring it back: the settle grant's scope widens to `probe.text`, `probe.skip` and `probe/finish`, to nothing else.
- The warm-up is no answer of `LobbyNext`: you turn `lobby.warmup` to false when it is stored already, when a session exists, or when the window ends within 5 minutes, and **`warmup/begin` checks the same three again and answers `left_out`** (A4-37 has the exact conditions). Store the window's end in the lobby record at the login: `warmup/begin` has only the lobby token. Tests in `lobby-warmup.test.ts`: each of the three at the login; "logged in 60 minutes early, begins with 3 minutes left: left out"; "`clearFlags` failed after the start: no warm-up at the next login"; "a D1 row causes no peek"; "a start without any warm-up is accepted and mirrors `warmupState: 'skipped'`"; "`warmup/begin` before the consent is refused"; "with `inputAssist` or `cameraOff` the matching part is not in `parts`, and the answer names no reason". An open last question is answered by the attach of a settling session **and** next to `settle` in the start answer (RC-14).
- `refusedSeqs` lists refused answers **and** a refused `voice.start` (`told` in `session-core.ts`, W3-1): keep that for the follow-up, add `probe.text`, and let no refused start open the settle reason `voice` (A4-6).
- New fields and deploys: `preflight.md` section 5; **nothing new goes to the candidate for a `b1` test**, and `inputAssist` goes to no page at all (A4-13). **But `assessable` and `activeMs` go into the final mirror of every session, `b1` too:** an old draft that is published after M5-b keeps `b1` and is scored by `m5-scoring-v1`, and without them an answer lost for a technical reason would count 0 instead of "not assessed" (M5-11, M5-12). Test: "a `b1` voice session with a lost recording mirrors `assessable: false`".
- **W3-LOW-1 is yours (accepted for the beta by M3b; `docs/progress/m3b-wave3-review-findings.md`):** the list of recordings names a place, not whose recording it is, so with two devices of one candidate pieces of the other one may be offered. The way: an id that the page makes for each recording, sent with `voice.start` and repeated in the list. Not the id of the start's stream: a start handed to the next stream would look like another device's, and the candidate's own recording would be given up. Your half: the id is optional in the contract, stored with the attempt, sent to no other person, in no mirror; absent (an older page) means today's rule. Test: "two devices, one offline: each is offered its own pieces only".
- **Changed by M3b's fix round, do not take it back:** (1) a `voice.start` that waited for a silence is dated by `beganAt` (`#silence`, `SILENCE_MS`, `SILENCE_CATCH_UP_MS` in `session-core.ts`; `StartContext.beganAt` in `session-voice.ts`; M3B-REV-1). The follow-up's start needs the same, and a strict pause is no silence. (2) `SessionApi.withdrawal()` answers `receipt`, `test` and `mayGrow` too, and the status route shows `media: null` while nobody can say what is stored: a window with the reason `probe` must not make a stored list look unfinished for longer than it is, and `mayGrow` counts the follow-up. (3) `lobby-core.ts` counts the tries of a withdrawal that are out (`#tries`); `otp-core.ts` has `photoKept()`. (4) `portalCheck` goes through `rpc()` like every call. (5) **Condition, comes with the final M3b commit (`66a78d96`, read it in the merged code):** `SessionDO.withdrawal()` may answer `nothingKept: true` after a withdrawal, when the object knows of no start photo, no recording and no piece still to be deleted (`empty()` in `session-voice-desk.ts`); the status page then says that nothing is kept. **Every kind of media you keep has to count there:** grid and random stills, event stills, clips, follow-up recordings, and a reserved ticket whose upload may still land. Tests: "after a withdrawal with one stored <kind>, `nothingKept` is absent", for each kind; "it is there once the last one is deleted".
- Facts of M3b's routes, lobby record and views: RC-1, RC-2, RC-8, RC-10, RC-14, RC-20, RC-26 of `rechecks.md`.

## Changed after the first reviews of Wave 0 (wins over the text above; `spec-vs-code.md` section 5)
- Read spec 4.6 too: you write `usable`. A suppressed family is `usable: true`; a skipped warm-up leaves `provenance` at `usable: true`; `screen` is false for a browser that cannot say it, known from the device check, never from missing signals.
- `warmup/begin` answers `left_out` when `inputAssist` is set. An open answer always has `write` and `copy`.
- **`left_out` has one answer for every cause (R2):** api tells you in `lobby.hasWriting` whether the test has a written or typing question. Keep it in the lobby record and **take it out of every answer to a page** (`withFlags` in `routes-invite.ts` copies the whole object today). `warmup/begin` answers `left_out` when it is false, and in the four cases above. `lobby.warmup` stays true for such a test, as for a candidate with `inputAssist`. Tests: "the six causes: the same status, headers and bytes" and "no answer to a page has `hasWriting`".
- **With and without `inputAssist` the same work (R1):** the same files, the same number of requests, sent at the same moments. Test it by comparing the recorded calls of two sessions with the same input.
- The chain's `accommodation` entry is written when the session ends: **after a submit, a deadline, a withdrawal and an alarm, with a test for each.** `tickets: []` whenever the camera is not `scored`. The input class `c` stays for everybody.
- Every `at` and `ms` you write into `integrity-input.json` is cut to its bounds, and you keep the first `DO_FACTS_PER_KIND` facts of a kind. Test: extreme but accepted input still gives a file that parses.
- The follow-up: `part` on its events and in `VoiceViewV4`, `followUpNo` in the mirror. `recording` is answered only to a page that sent one.
- `POST /v1/session/submit` needs a body limit of its own: 100 `finals` are about 10 kB, the route takes 4 kB today.
- `labMode` and `strictPauseSeconds` go on every progress message of a `b2` session, not only on the final one.
- Your comparison of closed lines with the stored events covers the kinds that have a line in `events.ndjson` too.

## Testing bundle `b2`
`private.current_integrity_bundle()` answers `b1` until all six streams are merged (spec M4-2, 12.5). So test `b2` yourself: a fixture with bundle `b2` in unit tests, the function replaced inside the test in SQL and database tests. Never write `b1` or `b2` as the current bundle in code.

## Rules of this project (all of them apply to you)
- `CLAUDE.md` rules 1 to 9. If something that touches them is unclear, stop that part and ask the lead. Do not guess.
- You work in your own git worktree on branch **`m4/s2-edge`**, cut from `m4/integration`. `pnpm install --frozen-lockfile` first.
- **Only the files under "You own".** For anything else write the exact text you need under "Lead asks" in your report.
- Tests first: see each new test fail for the right reason, then write the code. Never weaken, skip or delete a test, and never plan to. An old test changes only where this brief names it.
- Commit at every green step: conventional commits, every line at most 100 characters, last line `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Never `--no-verify`.
- Push only your own branch, plainly: `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace m4/s2-edge`. Never force-push, rewrite pushed history, or move or delete a branch, tag or worktree. No merge into `main` or the integration branch: the lead merges. Never merge a Dependabot pull request.
- No production, no staging dispatch, no paid plan, no call to a real vendor. Never read `.env*` files or a secret.
- The repository is public: no secret, no personal data, no recipe for an open security finding. Synthetic data only.
- The shared database stack, Docker and a full `pnpm verify` belong to the lead. At most two test processes of yours at a time; run single files while you work.
- Logs, errors and test names hold ids, counts and constant codes: never an answer, a transcript, a quote, an address, or which accommodation was asked for.
- Check a fact in the code before you use it; the merged code wins over every document. Where the spec is silent on how, take the simplest way and report it.

## Done means
Your acceptance tests pass, and every test of the packages you touched; `tsc`, `eslint --max-warnings=0` and `prettier --check` are clean for them; `python docs/progress/m4-prep/ownership-check.py HEAD` finds no foreign file in your diff (compare with `git diff --stat m4/integration`); the tree is committed and pushed.
Report, at most 60 lines: branch and tip · what is built, by test id · tests with counts · old tests changed, with the reason · choices you made · lead asks with exact text · what is not proved and why. Say plainly what failed or was skipped.
