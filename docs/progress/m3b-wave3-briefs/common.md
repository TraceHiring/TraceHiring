# Wave 3: what both writers follow

The rules of `docs/progress/m3b-wave1-briefs/common.md` and `m3b-wave2-briefs/common.md` hold; this file wins where it differs. Read also
`CLAUDE.md`, `docs/progress/m3b-wave3-preflight.md` (the answers table, "Easy to miss") and `docs/progress/m3b-wave3-review-findings.md`.

## Setup
Your own worktree, a branch from `m3b/integration`. No database, no Docker, no browser, no full `pnpm verify`; one test process at a time.
Commit at every green step (tests first, conventional, lines at most 100 characters, trailer `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`).
No push, no stash, never `--no-verify`, never `.env*`. The repo is public: no secret, no personal data, no recipe for an open finding.

## Fixed by the lead (use it; if it does not fit, ask, do not change it)
| What | Where |
| --- | --- |
| Steps, routing, who may withdraw, who may practise | `flow.ts`, `App.tsx`; the props of your components are exported next to the stubs |
| Texts | `useCopy(area)` gives `t('key', { name })`; the compiler checks key and names. One area file per folder, listed in `i18n/catalog.ts`. Shared words: `i18n/common.ts`. `useDurations()`, `useProblemText()`, `useLanguage()` |
| A refused lobby call | `refuse(failure)`: null when the app moved on, else a `Problem` to show with `useProblemText()`. Never map codes yourself |
| Network | `api.ts` only. A component gets the calls it needs as props |
| Camera, microphone | `media/permissions.ts` with the `ConsentProof` you are given; never store, copy or make one |
| Full screen | `fullscreen.ts`; a warning before a reload: `leave-guard.ts` (offline in the test, or an upload on the receipt) |

## Texts
- Move the strings of your screens out of `copy.ts` into your area, English **unchanged** unless the spec changes the sentence: the browser tests
  look for them. List every changed English label in your report. Do not edit `copy.ts`; the lead deletes it after the merge.
- Never keep a text in state or compare with one: keep the kind, and word it in render, so a change of language changes everything on the screen.
- Hindi: plain, spoken, respectful (आप), Western digits, `review: 'pending'`. The words of a question or a server text keep their own `lang`.
- Every screen has a test in both languages that finds no English word left in Hindi but names (`Trace`, `WhatsApp`, `English`, IST).

## Guards you will meet (`candidate-guards.test.ts`, `security-hygiene.test.ts`; do not edit them)
- Hindi letters and `defineCopy` only in the listed area files. `fetch` only in `api.ts`. `.setItem` only in `session-store.ts`.
- `MediaRecorder` only in `voice/recorder.ts`, `openMicrophone` only there; `AudioContext` and `OfflineAudioContext` only in `voice/onset.ts` and
  `voice/playback.ts`; `openCamera` only in `photo/` and `device-check/`. The words count in comments too.
- `practice/` may not reach, through any file, `api.ts`, `session-*.ts`, `buffer/`, `voice/{store,uploader,session-voice}.ts` or
  `media/permissions.ts`; `device-check/` the same but for the last one. `import type` does not count.
- `.lobbyWithdraw` and `.sessionWithdraw` only in `App.tsx`, `.portalWithdraw` only in `status/StatusPage.tsx`. A file that listens for the end of the
  page (`pagehide`, `beforeunload`, `visibilitychange`) never names a withdrawal.

Report as in Wave 1's `common.md`, at most 60 lines.
