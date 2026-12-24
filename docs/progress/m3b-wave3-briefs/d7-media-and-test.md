# D7: voice, practice, device check, test screen (branch `m3b/d7-media`, Opus, no database)

Read `common.md` next to this file first, then spec §1.9, §1.10, B-2, B-6, B-12, B-14, B-16 to B-26, B-36, B-37, §3.2, §3.4, §4.3, §4.4, §4.6, §9 (E1 to
E11, E22 to E28), §11, W1-13 to W1-21; M3a's buffer and recovery rules (`specs/m3a-session-authority.md` §7, A-6, A-12). For what the edge does with a
piece, an attempt or a retake read `workers/edge/src/{routes-voice,session-voice}.ts` (not yours).

## Files
Yours: `apps/candidate/src/{test,voice,practice,device-check,buffer}/**`, `apps/candidate/public/practice/**`. `voice/sink.ts` is the lead's: build it, do not
change it. `voice/types.ts` is yours to extend; keep the members it has. Not yours: every file directly in `src/`, `i18n/**`, `media/**`, the guard
tests (lead), everything of D6. Dependencies stay as they are.

## Props and seams that are fixed
- `TestProps`: `consent` (opens the microphone; null: treat it as denied), `voices` (`session-voices.ts`: the app has called `open` for a v3 session; your code calls
  `open` with the same token and session and gets the same object), `helpOpen` (send `help.open` and `help.close` on its changes, and `help.close` when a page
  attaches), `onEnd('withdrawn')`.
- `voice/session-voice.ts` `openVoice(deps)` is one session's store and uploader (B-19, B-21): it goes on sending what is stored as soon as it is opened, also with a
  settle or tail grant and after a reload. `upload()` answers the same object until something changes. `wipe` and `close` can come at any
  moment, also before it is ready. Two of them for one session never run on one page, but a second page can exist.
- `voice/purge.ts`: `deleteStaleVoice()` runs on every visit, `deleteVoiceOf(sessionId)` at a withdrawal, also when nothing is open. Small, no recorder, no
  uploader. The limit is `buffer/stale.ts`.
- The app drops the consent at the receipt, on hold, at every end of the session and for the next candidate: every stream of `media/permissions.ts` stops then,
  also one that a late prompt gives. The recorder must end by itself on that (its track ends) without a retake or an event after the end. Test every end:
  limit, deadline, submit, pause, superseded, on hold, withdrawal, another link, the screen gone.
- An accommodation is enforced in the gate too (`switchCameraOff`), but `uses` decides what is asked for: with `uses.camera: false` no camera call at all, with
  `uses.microphone: false` no microphone call. Both have a test.
- Practice cannot use `test/ItemPane.tsx` as it is: through the images it reaches `api.ts`. Split the question from its images; do not touch the guard.
- Practice and the device check may use of `voice/` only `VoiceItem.tsx`, `copy.ts`, `memory-sink.ts`, `onset.ts`, `playback.ts`, `prep.ts` and `recorder.ts` (the
  guard lists them; practice not the recorder). Another name: ask.
- The notes and the accommodation never go into `sessionStorage` (`session-store.ts` leaves them out).
- `DeviceCheck { uses, consent, netcheck(), onDone(summary) }`. `Practice { load(), onLeave }`: `load` gives the static file unchecked, or null. Practice gets no proof and
  may not reach `media/permissions.ts`, so the shared voice component takes its recorder as a prop.
- `api.item(token, position, afterSeq, true)` is the retake; `api.voiceChunk` sends one piece; `voice[]` is in every ack and v3 view.
- `view.nudgesShown` is absent when the test stores no full-screen exits: then no reminder at all (W0-25). `view.language` is the language of the questions: put it on
  the prompt and the options as `lang` (absent: leave it out).
- `voice/store.ts` is the second file that may use IndexedDB, under the rules of `buffer/store.ts`: it sees sealed records and never names an event, an answer or a key.
- `voice/fake-voice.test-helpers.ts` is yours: a new member of `SessionVoice` goes in there too, and the app's tests go on working.
- The guard against analytics knows the word "amplitude": say "level" in `onset.ts`.
- `id={QUESTION_ID}` on the question's heading is where the skip link goes. `useLeaveWarning` is wired in `Test.tsx`; keep it.

## Build, a commit each
1. **Recorder** (`voice/recorder.ts`, B-16): the only module with a recorder. Type order as in the spec, 5 s pieces, 32 kbit/s as a hint.
   The microphone opens at the start of the recording and every track stops at its end; it stops at the limit, at the server's deadline, at
   a pause, at a submit and when the screen goes. `begin` only after the recorder fired `start`.
2. **First speech** (`voice/onset.ts`, `voice/playback.ts`): on the device, null when it cannot be decoded; context only.
3. **Voice store and uploader** (`voice/{store,uploader}.ts`, B-19, B-21): each piece encrypted with the session's buffer key and its place as
   additional data, 25 MB, kept until the edge has it, sent again after an outage and after a reload; the manifest binds the hashes. The
   store goes when the session is settled, at a withdrawal and after 6 h. Only pieces of an acknowledged `voice.start` leave the page.
4. **Voice question** (`voice/VoiceItem.tsx`, §4.4, B-37): preparation from the server's serve time, "I'm ready", recording, saving, saved,
   retake offered, failed. Every state in words; quiet announcements at start, stop and 15 s left. The retake only on the button.
   "I can't answer by voice" (B-8). Microphone denied: how to allow it, and try again.
5. **Test screen:** package v3, extra time in the timer (B-12), the voice question in the item pane, hidden and stopped in a pause. A lost manifest or
   note counts as an unsaved change (`isEdit`, W2-16). Kinds, not texts, in state.
6. **Scratchpad, diary, nudge** (B-23, B-24, B-26, W0-25): notes as splices up to 10,000 characters, from `view.scratch` after a reload, never called graded;
   one-tap diary; the full-screen nudge on a computer (`onComputer`), at most three, worded as help.
7. **Practice** (B-2, §4.3): `practice-v1.json` with three questions, the real components, a banner, the live "what we record" panel. No camera, no
   microphone, no request of its own, no storage.
8. **Device check** (B-6, §3.2): every probe with a limit and a result in words, "Continue" always there; pictures and sound stay on
   the device; the answer is a `DeviceCheckSummary`, unknown is tier 1. A practice voice answer is recorded and played back here only. Every
   track is off before `onDone`.
9. **Purge** of stale recordings after 6 h.
10. **Texts** of the four areas in both languages. The heading "Check your device" and the button "Continue" stay: the browser tests use them.

## Tests that must exist
`voice/{recorder,onset,store,uploader,prep}.test.*`, `practice/practice.test.tsx`, `device-check/device-check.test.tsx`,
`test/{nudge,scratchpad,diary}.test.tsx`, `buffer/purge.test.ts` (extend it); AT-M3b-10, 11, 16, 19, 32 (app half), 34. With fakes that fail as
real ones do: a recorder that never starts, a track that ends, storage that refuses, a page that dies between storing and sending.
A test reads the store without the key and finds no audio and no plain field but ids, places and times.
