# S3: capture package and picture check

**Branch** `m4/s3-capture`. **Model and reviews:** **Opus**; first reviews by spec-reviewer and security-reviewer, then one confirming re-review. **Documents** are on `m4/prep` and `m5/prep` until the leads merge them; written against M3b `80f5eda1`, so check line numbers.

## Goal
Two packages. `capture` listens, samples and blurs in the candidate's browser, without ever slowing the test. `jpeg-check` proves in a Worker that a picture was blurred outside its mask, without decoding it fully.

## You own
`packages/capture/**`, `packages/jpeg-check/**`.

**You do not touch:** `apps/candidate/**` (S5 wires you in), the guards, headers and model files (lead). Every other file has another owner: `docs/progress/m4-prep/ownership.md`.

## Read in full before you start
`CLAUDE.md` · `specs/m4-capture-integrity.md`: §0 (facts), §1.4, §3.2, §3.3, §4.1, §4.7, §6.2, §10 (DC-M4-1 to 4, 6), §11 · `docs/progress/m4-prep/bridge.md` §2 to §5 · `docs/progress/m4-prep/spec-vs-code.md` (rulings) · the row of your stream in `docs/progress/m4-prep/preflight.md` §2. Rulings the supervisor has confirmed win over the spec text they name.

## Interfaces you build on, and those you must deliver
- **Today:** `apps/candidate/src/test/signals.ts` (`installSignals`: same listener rules, capture phase, metadata only), `apps/candidate/src/photo/blur.ts` (`blurOutsideOval`, `BLUR_STRENGTH`, copy it into your package; S5 removes the old one), `workers/edge/src/jpeg.ts`.
- **From `@trace/shared`** (`capture` only; `jpeg-check` imports nothing, its numbers come in as `params`): `photo-oval`, `device-policy` (`MonitoringLevel`), types of `contracts/m4`. No zod in the browser package: types only.
- **Two entry points:** `@trace/capture` and `@trace/capture/signals`. The second holds the listeners alone (what `installSignals` does today) and imports nothing of the face, camera or clip parts: M3b's practice page uses it and may reach no device (RC-15).
- **You deliver to S5:**
```ts
interface CaptureDeps { doc: Document; allowed: ReadonlySet<PackageSignal>; currentItem(): number | null; pasteAllowed(): boolean;
  emit(signal: SignalBodyV4): void; level: MonitoringLevel; stream(kind: 'camera' | 'microphone'): MediaStream | null; mono?(): number }
installCapture(deps: CaptureDeps): Capture   // markSubmitting, flush, startFace, stopFace, still(ticket), clip(ticket), latency(), dispose
```
- **You deliver to S4:** `checkStill(bytes, mask, params): 'ok' | 'rejected'`, `checkFrames(bytes, masks, params)`, `checkStartPhoto(bytes, params)`, `FRAMES_FORMAT = 'trace-frames-v1'` with its writer in `capture` and its reader in `jpeg-check`.

## Rulings that apply to you
M4-10, M4-11, M4-13, M4-14, M4-16 to M4-19 · A4-24 (oval), A4-25 · results of DC-M4-1 to 4 and ADR-036, ADR-037.

## Acceptance tests
AT-M4-16 (`capture/src/face/sampler.test.ts`), 19 (`capture/src/face/blur.test.ts`), the unit half of 20 (`jpeg-check/src/*.test.ts` over the 300 frames), the queue-latency unit of 11.

## Easy to get wrong
- Your package never opens a camera or a microphone, never fetches, never stores: it gets streams and sinks. The guard scans it.
- Of the face library only `FaceDetector` and `FilesetResolver`, imported by name. Landmarks are dropped inside the worker and never posted. No box leaves the worker except as a blur mask with its picture.
- A frame without a face is blurred as a whole. Test the **uploaded bytes**, not the canvas.
- One small sharp face in a blurred frame must be rejected; colour-only detail too. Any decode error is a rejection.
- Handlers do constant work. No text, key or label ever leaves a handler: class, length and time only.

## Added after the first reviews of Wave 0
- Frame sizes and byte limits come from `@trace/shared/ticket-limits`, the mask's text form from `@trace/shared/photo-oval` (`encodeMask`, header `MASK_HEADER`); both without zod. `jpeg-check` enforces how big a mask may be: the page only claims it.
- `latency()` gives the p95 that the app sends with the submit.

## Testing bundle `b2`
`private.current_integrity_bundle()` answers `b1` until all six streams are merged (spec M4-2, 12.5). So test `b2` yourself: a fixture with bundle `b2` in unit tests, the function replaced inside the test in SQL and database tests. Never write `b1` or `b2` as the current bundle in code.

## Rules of this project (all of them apply to you)
- `CLAUDE.md` rules 1 to 9. If something that touches them is unclear, stop that part and ask the lead. Do not guess.
- You work in your own git worktree on branch **`m4/s3-capture`**, cut from `m4/integration`. `pnpm install --frozen-lockfile` first.
- **Only the files under "You own".** For anything else write the exact text you need under "Lead asks" in your report.
- Tests first: see each new test fail for the right reason, then write the code. Never weaken, skip or delete a test, and never plan to. An old test changes only where this brief names it.
- Commit at every green step: conventional commits, every line at most 100 characters, last line `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Never `--no-verify`.
- Push only your own branch, plainly: `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push trace m4/s3-capture`. Never force-push, rewrite pushed history, or move or delete a branch, tag or worktree. No merge into `main` or the integration branch: the lead merges. Never merge a Dependabot pull request.
- No production, no staging dispatch, no paid plan, no call to a real vendor. Never read `.env*` files or a secret.
- The repository is public: no secret, no personal data, no recipe for an open security finding. Synthetic data only.
- The shared database stack, Docker and a full `pnpm verify` belong to the lead. At most two test processes of yours at a time; run single files while you work.
- Logs, errors and test names hold ids, counts and constant codes: never an answer, a transcript, a quote, an address, or which accommodation was asked for.
- Check a fact in the code before you use it; the merged code wins over every document. Where the spec is silent on how, take the simplest way and report it.

## Done means
Your acceptance tests pass, and every test of the packages you touched; `tsc`, `eslint --max-warnings=0` and `prettier --check` are clean for them; `python docs/progress/m4-prep/ownership-check.py HEAD` finds no foreign file in your diff (compare with `git diff --stat m4/integration`); the tree is committed and pushed.
Report, at most 60 lines: branch and tip · what is built, by test id · tests with counts · old tests changed, with the reason · choices you made · lead asks with exact text · what is not proved and why. Say plainly what failed or was skipped.
