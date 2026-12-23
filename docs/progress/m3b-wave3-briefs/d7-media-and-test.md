# D7: voice, practice, device check, test screen (branch `m3b/d7-media`, Opus, no database)

Read `docs/progress/m3b-wave1-briefs/common.md`, `m3b-wave2-briefs/common.md` and `m3b-wave3-preflight.md` first, then spec §1.9, §1.10, B-2,
B-6, B-12, B-14, B-16 to B-26, B-36, B-37, §3.2, §3.4, §4.3, §4.4, §4.6, §9 (E1 to E11, E22 to E28), §11, W1-13 to W1-21; M3a's
buffer and recovery rules (`specs/m3a-session-authority.md` §7, A-6, A-12).

## Files
Yours: `apps/candidate/src/{test,voice,practice,device-check,buffer}/**`, `apps/candidate/public/practice/**`. `voice/sink.ts` is the lead's:
build it, do not change it. Not yours: everything in D6's list and the lead's files. Dependencies stay as they are.

## Build, a commit each
1. **Recorder** (`voice/recorder.ts`, B-16): the only module with `MediaRecorder`. Type order as in the spec, 5 s pieces, 32 kbit/s as a hint.
   The microphone opens at the start of the recording and every track stops at its end; it stops at the limit, at the server's deadline, at
   a pause and at a submit. `begin` only after the recorder fired `start`.
2. **First speech** (`voice/onset.ts`, `voice/playback.ts`): on the device, null when it cannot be decoded; context only.
3. **Voice store and uploader** (`voice/{store,uploader}.ts`, B-19, B-21): each piece encrypted with the session's buffer key and its place as
   additional data, 25 MB, kept until the edge has it, sent again after an outage and after a reload; the manifest binds the hashes. The
   store goes when the session is settled, at a withdrawal and after 6 h. Only pieces of an acknowledged `voice.start` leave the page.
4. **Voice question** (`voice/VoiceItem.tsx`, §4.4, B-37): preparation from the server's serve time, "I'm ready", recording, saving, saved,
   retake offered, failed. Every state in words; quiet announcements at start, stop and 15 s left. `?retake=1` only on the button.
   "I can't answer by voice" (B-8). Microphone denied: how to allow it, and try again.
5. **Test screen:** package v3, extra time in the timer (B-12), the voice question in the item pane, hidden and stopped in a pause.
6. **Scratchpad, diary, nudge** (B-23, B-24, B-26, W0-25): notes as splices up to 10,000 characters, never called graded; one-tap diary;
   the full-screen nudge on a computer, at most three, worded as help.
7. **Practice** (B-2, §4.3): `practice-v1.json` with three questions, the real components, a banner, the live "what we record" panel. Before the
   consent no camera and no microphone; no request but the static file; no storage.
8. **Device check** (B-6, §3.2): every probe with a limit and a result in words, "Continue" always there; pictures and sound stay on
   the device; the answer is a `DeviceCheckSummary`, unknown is tier 1.
9. **Purge** of stale stores after 6 h, voice included.
10. **Copy** in `test/copy.ts`, `voice/copy.ts`, `practice/copy.ts`, `device-check/copy.ts`: both languages, `review: 'pending'`.

## Tests that must exist
`voice/{recorder,onset,store,uploader,prep}.test.*`, `practice/practice.test.tsx`, `device-check/device-check.test.tsx`,
`test/{nudge,scratchpad,diary}.test.tsx`, `buffer/purge.test.ts`; AT-M3b-10, 11, 16, 19, 32 (app half), 34. With fakes that fail as
real ones do: a recorder that never starts, a track that ends, storage that refuses, a page that dies between storing and sending.
A test reads the store without the key and finds no audio and no plain field but ids, places and times.
