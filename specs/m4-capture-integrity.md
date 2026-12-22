# Spec — M4 · Capture & integrity

- **Revision 1 (2026-12-22, docs-only SPEC chat C, branch `m4/spec`, base `ec7a7c7` = `m3a/integration` @ `83f42a1` + `m3b/spec` @ `9b9c5cc`).** Status: draft, in review.
- M3b is a spec, not code, on this date. Everything marked **[M3b]** is relied on from `specs/m3b-candidate-experience.md` (its §1.9 wins there) and is **re-derived from the merged code in M4 BUILD 1**. The same holds for every SQL function body this spec changes: the newest merged body is the starting point, never this text.
- **New** marks a file, table, column or contract that does not exist yet. Everything else was read at the base commit.

## 0. Sources and precedence
CLAUDE.md rules 1–9 > founder answers (`docs/build-notes.md` §0, read at `trace/m1/integration` = `d74a5cf`) > `docs/plan-conflicts.md` (#3, #4, #6, #7, #9, #14) > ADRs (004, 005, 006, 008, 009, 010, 011, 013, 022, 025, 026, 027, 029, 030, 031) > `docs/plan.md` (§3.2 steps 7–9, §4, §5 module D, §6, §7.2, §8.2, §10.1, §10.2, §11 #2–#10, #13–#28, §12) > `docs/design/` (screen 04; its 90-day and 2-day values are wrong, plan-conflicts #7, #8). Specs: `d1-demo-slice.md` §5.1–5.2, `m1-test-authoring.md` §6.6–6.7, `m3a-session-authority.md` §3, `m3b-candidate-experience.md`. Audit: `git show audit/full-part2:docs/audits/2026-11-28-full-audit.md` (A-ids).

The files `docs/plan-conflicts.md`, `docs/build-order.md` and `docs/AUTOPILOT.md` on this branch are older than `d74a5cf`; the newer text (M4 may start without a signed design partner; one is required before M8) applies.

**Outside facts, checked 2026-12-22**
| Fact | Source |
| --- | --- |
| Face Detector (web): BlazeFace short-range, 128 × 128 input, float16; CPU 2.94 ms on a Pixel 6; an official web sample runs it in a module worker | https://developers.google.com/edge/mediapipe/solutions/vision/face_detector?tab=Web, https://github.com/google-ai-edge/mediapipe-samples-web |
| WebAssembly compilation needs `'wasm-unsafe-eval'` in `script-src`; it does not allow JavaScript `eval` | https://www.w3.org/TR/CSP3/ |
| `Screen.isExtended`: secure context, no prompt; returns `false` when the `window-management` policy blocks it; default allow-list `self`; the W3C registry lists only Chromium as implementing it | https://developer.mozilla.org/en-US/docs/Web/API/Screen/isExtended, https://www.w3.org/TR/2026/WD-window-management-20260828/ |
| During IME input `keydown` reports `keyCode` 229 and `isComposing` can be false at the edges; Android soft keyboards often give no real key | https://developer.mozilla.org/en-US/docs/Web/API/Element/keydown_event, https://issues.chromium.org/issues/41201331 |
| Chrome checks timers of a page hidden for more than 5 minutes once a minute; whether dedicated-worker timers escape this is not documented there (DC-M4-4) | https://developer.chrome.com/blog/timer-throttling-in-chrome-88 |
| `MediaStreamTrackProcessor` is not Baseline and is worker-only, so it is not used | https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrackProcessor |
| Queue message ≤ 128 KB; consumer wall time ≤ 15 min | https://developers.cloudflare.com/queues/platform/limits/ |
| Winnowing: a shared passage of at least `k + w − 1` units always shares a fingerprint | https://sschleimer.warwick.ac.uk/Maths/winnowing.pdf (statement read in a secondary source; DC-M4-7 proves it by property test) |
| Keystroke timing alone cannot identify a person who copy-types; forged timing evades timing detectors in 99.8 % of cases in one 2026 study; combined text and keystroke models reach F1 64–96 % on unseen writers | https://arxiv.org/html/2601.17280v1, https://arxiv.org/html/2511.12468v2 (preprints, read as search extracts) |

The last row is why typing provenance stays context only in this milestone (M4-3).

## 1. Scope

### 1.1 Build-order text
ABH-29 capture SDK · ABH-31 on-device face and voice activity (Web Workers) · ABH-32 typing provenance + 2 × 60 s warm-up · ABH-33 server replay, nonce binding, clock checks, untrusted input · ABH-34 deterministic band engine (versioned rule table, 3 tiers) · ABH-35 evidence coverage + Strict minimum · ABH-36 explain probe · ABH-37 flag media (stills, on-device blur, 10 s clips) · ABH-65 start photo + snapshot grid + within-drive duplicates (no automated face matching) · ABH-66 lab mode · written-answer similarity within a drive (T1) · voice integrity: speaker count from diarisation (no voiceprint), unpredictable follow-up with 0–5 s prep, retakes swap variant. Thresholds are versioned config; every rule carries `validated`.

### 1.2 Exit gate and "Done when" → proof
| Item | Source | Proof (§13) |
| --- | --- | --- |
| Same inputs → same band; ruleset frozen per test | build-order; plan §5 D | AT-M4-01, 02 |
| T3 never above Review except untrusted input or reviewer-viewable raw media | build-order; rule 3; plan-conflicts #3 | AT-M4-03 |
| Unvalidated detectors never raise the band | build-order; rule 3 | AT-M4-04 |
| Coverage below the floor → Insufficient evidence, never Clear | build-order; plan §5 D | AT-M4-05 |
| Explain probe alone never raises the band | build-order; plan-conflicts #4 | AT-M4-06 |
| Replay mismatch → T1 hard evidence | build-order; plan §5 D | AT-M4-07, 08 |
| Similarity flag shows no counterpart identity or content | build-order; rule 5 | AT-M4-09, 10 |
| Capture p99 < 50 ms on a throttled 4 GB profile | build-order; plan §12 | AT-M4-11 (MEASURE); real laptop deferred → M8 |
| Nothing leaves the device outside the rule 8 allow-list | build-order; rule 8 | AT-M4-12, 13 |
| Lab mode: 60 sessions on one IP → zero IP/device flags | build-order; plan §5 J | AT-M4-14 |
| "Works with Indian input methods" | plan §5 D | AT-M4-15 |
| "Low-tier devices drop to 1 fps without blocking" | plan §5 D | AT-M4-16 |
| "Validated on the 500-session study" (typing provenance) | plan §5 D | **deferred → M8** (founder study); proxy AT-M4-04, 17 |
| Strict minimum coverage; "low coverage never reads as Clear" | plan §5 D, §6 | AT-M4-05, 18 |
| "Media leaves the device only around events"; on-device blur | plan §5 D; rule 8 | AT-M4-12, 19, 20 |
| "No automated face matching"; within-drive duplicates | plan §5 J; rule 7 | AT-M4-21, 22 |
| Warm-up in the candidate's own input method | plan §3.2 step 8 | AT-M4-17, 23 |
| Voice follow-up, speaker count | plan §4; ADR-011 | AT-M4-24, 25 |
| Face-absent tiered default | plan-conflicts #9 (founder, 2026-10-10) | AT-M4-26 |
| **From M3b:** signal suppression is instant (ABH-20) | m3b §15 | AT-M4-27 |
| **From M3b:** a corrected nudge is never a flag (ABH-23); nudges for the other fixable signals | m3b §15 | AT-M4-28 |
| D1–M3b keep working, results stored earlier do not change | build-order rule 3 | AT-M4-02, 40 |

### 1.3 Out of scope (owner)
Scoring, STT adapter, transcripts, injection detector, consistency grader on Bedrock, typing-test **scoring** and all bank/import/publish authoring for the new item fields (**M5**) · confirm/overturn, notices, appeals, report versions shown to people, `report_candidate_view`, flag dictionary, reviewer replay, side-by-side similarity view, snapshot-grid screen, second-reviewer rule (**M6**) · retention, deletion, legal hold (**M7**) · phone as second camera, wrong-variant detection, preknowledge statistics, MCQ collusion (**M10/M11**) · DigiLocker, face matching (**Phase 2**) · room sweep, Secure Mode (**Phase 3 / not built**).

### 1.4 Lead decisions
| # | Decision | Why / source |
| --- | --- | --- |
| M4-1 | **Three pure steps:** evidence → `deriveSignals(params, evidence)` (**new** `packages/integrity-derive`) → `computeBand(table, input)` (`packages/band-engine`, engine 3). Detection logic lives in the deriver, escalation logic in the engine, every number in the pinned ruleset. Neither reads a clock, network, storage or random source. | rule 3; plan §8.2 |
| M4-2 | **Engine and deriver are frozen with the ruleset.** `ruleset_versions` gains `engine_version`, `deriver_version`, `detector_params`, set at publish. Old rows read as `band-engine-2` and `none`. The jobs keep a registry of callable engines; engine 2 moves unchanged to `src/engines/v2`. A job never runs an engine other than the pinned one. | audit A-004; Q20 |
| M4-3 | **What may raise the band on the first M4 ruleset `m4-v1`** (F-M4-1): blocked paste/drop (T3 medium → Review), untrusted input (T3 hard → Strong concern), unexplained replay mismatch (T1 hard), byte-identical event stream in two candidates' sessions (T1 hard), an instruction aimed at the grader (from M5, capped at Review). Everything else has `validated: false` and is context: retyping, burst after tab, question copy, focus, face absent, second face, speech, screens, similarity, clock and nonce anomalies, input without a key, markers, speaker count, probe result. | rule 3; build-order M4; founder 2026-10-14 (D1 scope choices) |
| M4-4 | **A detector is validated by data, not by code:** a new `band_rule_versions` row with the study report's id. `rule_table_valid` refuses `validated: true` for the rule ids of §5.4 marked "study" unless `validation_ref` is present. M4 seeds none. | rule 3; plan §6 gates |
| M4-5 | **Evidence wins** stays: Strong concern > Review > Insufficient evidence > Clear. The exit-gate line reads: below the floor the result is Insufficient evidence unless a validated flag raises it, and it is never Clear. | founder 2026-10-14, D1 R-3 |
| M4-6 | **`cap: 'review'`** (**new** optional rule key, T1/T2 only): the rule counts as one medium flag at most. Used for the grader instruction and the probe. It only ever lowers. | plan §5 E, §11 #30; plan-conflicts #4 |
| M4-7 | **Replay has two different checks.** (a) *Storage check* (jobs): `edits.ndjson` replayed must equal `final.json`, and both must match the chain. A failure means Trace's evidence is damaged: the job stops with an alert, no band is produced, the candidate is never flagged. (b) *Client check* (DO): at submit the app declares the SHA-256 of each text it shows; the DO compares it with its own rebuilt text. | plan §5 D, §8.2 rule 1; register #27 |
| M4-8 | **A client mismatch is a flag only when nothing explains it.** The DO labels each written item `match`, `explained` or `mismatch`. `explained` = any refused edit, paused edit, lost-edit notice, retired stream or origin carry touched that item, or the app version is not the one that started the item. Deadline auto-submit has no declaration → `undeclared`, context. | fairness; M3a "every lost edit is told" (`83f42a1`) |
| M4-9 | **Nonce and clock anomalies are context.** M3a's counters stay unreadable to the integrity role (I-M3a-8). The DO adds two facts: `nonce_unknown` (a serve nonce this session never issued) and `clock_inconsistent` (client time span longer than the server span allows). Both are T1, `validated: false` until the chaos suite and the study show no honest cause. | Q38; plan §6 row "nonce or clock tampering"; M3a E13 |
| M4-10 | **Input class travels with each edit**, never the key: `answer.text` gains optional `c` ∈ `type, compose, replace, paste, drop, delete, undo, other` from `InputEvent.inputType`. No keydown log is stored: pause, burst and deletion features come from the edits' own times. | plan §5 D "keys (class only)"; rule 7 |
| M4-11 | **Assisted input is not cheating.** `compose` and `replace` edits are labelled "assisted input method" and never feed burst or retyping. Synthetic events that insert Indic script while a Latin key was pressed (transliteration extensions) are `untrusted_input` with `assist: true`, which no rule matches. Latin text inserted by script still matches. "Input with no keydown" and "uppercase with no Shift" are context only: dictation, autocorrect and Caps Lock cause both. | register #5, #6; plan §6; narrower than the plan's row, in the candidate's favour |
| M4-12 | **Warm-up in the lobby**, after the start photo and before `session/start`, so the test timer and M3a's deadline maths do not change. Two 60 s tasks; the server times begin and end. The free text never leaves the device: only `{t, p, d, n, c}` per edit (`n` = length inserted). Skippable; a missing baseline makes provenance unusable for that session. | plan §3.2 step 8, §6; Q36 (warm-up slot) |
| M4-13 | **Face detection:** `@mediapipe/tasks-vision` `FaceDetector` in a module Web Worker, self-hosted WASM and model, loaded lazily after consent and only when `camera_face_presence` is on. Only `FaceDetector` and `FilesetResolver` may be imported (source guard). Output per frame is count, box and detector confidence; landmarks are dropped in the worker and never posted. **ADR-036** records the dependency, licence check and the CSP change. | plan §8.1; rule 7 |
| M4-14 | **Voice activity without a model:** `vad-v1`, a small spectral-energy detector in our own TypeScript, run in a worker. It replaces M3b's `energy-v1` onset and gives speech durations in Strict. Speech is only ever context (ADR-009), so a second WASM runtime is not worth its download on a 4 GB laptop. The interface allows a model later. | ADR-009, 011; plan §8.2 rule 5 |
| M4-15 | **Media tickets.** No upload works without a ticket the SessionDO issued: `{ticketNo, kind, maxBytes, expiresAt}`. The DO decides grid and random stills itself and grants event media only for a signal kind that the pinned ruleset both validates and marks `rawMedia` or `still`. This makes the rule 8 allow-list a server fact. | rule 8; register #27 |
| M4-16 | **No event media for unvalidated detectors** (F-M4-3): a context-only event is not a flag, so its still or clip is outside rule 8's "around a flag event". On `m4-v1` only the start photo, grid stills and random stills are uploaded. The clip path is built and tested with a fixture ruleset. | rule 8, read strictly |
| M4-17 | **Blur by face region** (F-M4-4): everything outside an ellipse around the main face is blurred; for a second-person clip, outside the ellipses of the detected faces. No face found → the whole frame is blurred. Person segmentation, named in the 2026-10-14 answer, would leave relatives behind the candidate sharp. The start photo keeps its oval guide and gets the same server check. | rule 8; register #13 |
| M4-18 | **The server proves the blur.** The `media_check` job entropy-decodes each baseline JPEG and measures the AC energy of 8 × 8 blocks outside the declared mask. A file that fails is deleted and its row says `rejected`; no unchecked file is viewable. | D1 R-18; audit A-093; C2 SEC-5 |
| M4-19 | **Clip = blurred frame sequence**, not video: 20 JPEG frames at 2 fps, 320 × 240, one object `trace-frames-v1`. Every frame passes M4-18, and the format cannot hold sound. The ring of the last 5 s lives in memory, already blurred. | rule 8 (no ambient audio); ADR-022 |
| M4-20 | **Coverage v2** (§4.6): recomputed by the job from server receipt times, never taken from the queue message; weights core 700 ‰ and camera 300 ‰, so a missing camera alone does not make a session "not assessed". A `tab_hidden` interval covers a window only between two server contacts, at most 10 min per session. | audit A-018, A-107; plan §6 |
| M4-21 | **Strict pause** (F-M4-7): in tests with `coverage_minimum` on, no usable camera for 60 s → nudge; 30 s later the item is hidden and the timer stops. "Continue without the camera" is always offered. Paused time is credited up to 300 s per session. A reconnected second screen uses the same pause. Never under an accommodation. | plan §6 "In Strict…"; register #24 |
| M4-22 | **Late evidence creates a new revision**, never an edit: `integrity.results` and `integrity_cards` gain `revision`. Flags are add-only across revisions. A revision is written only if band, flags or timeline would change. | plan §8.2 rule 2 |
| M4-23 | **Neutral facts table** `public.session_facts` (**new**): the only path from the quality side to the integrity side. Fixed fact kinds, counts and durations only, no score. | rule 1; MT-5a–5d |
| M4-24 | **Similarity** runs per drive and item version, between different candidates only, by winnowed word 5-grams after removing the prompt and phrases common in the drive. It stores pair facts in schema `integrity`; the timeline entry has no pair id, count of matches or counterpart field. | ADR-025; rule 5 |
| M4-25 | **Duplicates within a drive:** (1) byte-identical start photo or still; (2) the same browser tag plus a similarity match. Both context. No perceptual hash of a face image: it is too close to rule 7's biometric template. | plan §5 J, §6; F-M4-6 |
| M4-26 | **Browser tag:** a random 128-bit value created per drive in the candidate's browser storage, sent hashed. No fingerprinting of hardware or browser. Never created or sent in lab mode. No IP address enters any integrity input, in any mode. | plan §6; rule 7; register #10 |
| M4-27 | **Explain probe** (setting `explain_probe`, Strict only): offered to **every** candidate of such a test after submit, so being asked says nothing about suspicion. It quotes one sentence of the candidate's own answer. 90 s, typed or spoken, any language, optional. | plan §5 D; register #9, #16; m3b B-32 |
| M4-28 | **Voice follow-up:** each voice item may carry 3–10 human-approved follow-up questions; the server draws one after the main answer is stored; prep ≤ 5 s, answer ≤ 45 s. Not generated from the transcript: that needs live STT and an LLM on the in-test path. | plan §4; ADR-016; F-M4-8 |
| M4-29 | **Mid-test accommodation** (OPEN-M3b-2): built, minimal. Help panel → "I use assistive tools" / "I need to turn the camera off" → effective from the next event. The org sees only `accommodation_applied`. | register #5; m3b OPEN-M3b-2 |
| M4-30 | **`inputAssist` joins the pinned flags** (true for `assistive_input` or `screen_reader`). With it, the DO does not store untrusted-input, focus, screen or typing signals at all, so no suppressed trace exists to leak a condition. | plan §6; register #5; m3b SEC2-8 |
| M4-31 | **Who reads evidence** (F-M4-2): the card (band, strength, coverage) stays readable by workspace staff for triage; timeline entries and media need an assignment. | CLAUDE.md tenancy rule; Q2b; audit A-006 |
| M4-32 | **Rule 6 on media in the database:** every media grant requires a `reviewed` card of that session. | audit A-001 |
| M4-33 | **Integrity has its own queue** `trace-integrity-<env>`; a slow grader never delays the band (p95 < 30 s). | plan §12, ADR-021 |
| M4-34 | Two soft T3 flags in one family stay Clear, as today; no validated soft rule exists on `m4-v1` (F-M4-5). | audit A-005 |

### 1.5 Conflicts between sources
| # | Conflict | Resolution |
| --- | --- | --- |
| K-1 | Plan §6: below the floor "never a concern" vs founder "evidence wins" | Founder answer (M4-5) |
| K-2 | Plan §7.2 "any T2 → Strong concern" vs plan-conflicts #4 | #4: the probe needs another signal on the same answer (M4-6) |
| K-3 | Plan §6 nonce/clock = hard evidence vs Q38 and M3a "context only" | Context until validated (M4-9) |
| K-4 | Plan §6 "input with no keydown" = hard evidence vs register #5, #6 | Context (M4-11) |
| K-5 | Plan §6 question copy = flag vs founder's D1 list of what may raise | Context (M4-3) |
| K-6 | Screen 04 "Lab mode: IP and device matches never flag" implies IP flags elsewhere | IP never enters integrity (M4-26); copy names no IP |
| K-7 | m3b AT-M3b-25/SEC-16 "no `deviceId` in any request" vs plan §6 device duplicates | `browserTag` is not a device id; the guard list gains exactly this one name (M4-26) |
| K-8 | m3b §3.4 "no post-final mirror" vs late evidence | Unchanged: late evidence is derived in the jobs, never sent by the DO |

## 2. Users and permissions
Candidate: own warm-up, probe, media tickets, through the lobby or session token; reads nothing new in M4 (report view is M6). Reviewer, recruiter, admin, owner **with an assignment on the test**: timeline entries and media links of reviewed sessions. Workspace staff without one: the card only. Hiring manager, client viewer: nothing. Recruiter, admin, owner: integrity settings as in M1. `trace_integrity_worker`: schema `integrity`, granted columns of §5.5; never `quality.*`, `responses`, `quality_cards` beyond `meets_cutoff`, M3a's five counters, `sessions.accommodation_applied` or `accommodations`. No route, job or trigger rejects, shortlists or notifies anyone (rule 2).

## 3. Candidate experience

### 3.1 Flow
OTP → age → consent → device check → rules and accommodations → start photo **[M3b]** → **warm-up** (when `calibration_warmup` is on) → test → submit → receipt → **probe** (when `explain_probe` is on) → status. The camera stream opened for the photo stops; the in-test stream opens at the first served item, through `media/permissions.ts` **[M3b]** with a `ConsentProof`.

### 3.2 Warm-up
Screen 1 "Write a few sentences about your day" (60 s); screen 2 "Copy this text" with a passage of about 60 words (EN or HI, by the candidate's input method, from `warmup-v1`, a static asset). Text: "This is not graded. It helps us understand how you normally type." Buttons "Start", then "Skip" at any moment. The camera calibration (detector confidence, share of frames with one face, light) runs during these two minutes on the device and yields one `cameraUsable` boolean with three counts. Accommodation `no_camera` or `inputAssist` skips the matching part silently.

### 3.3 During the test
- A small "Camera on" indicator with the text "Only a few blurred pictures are saved"; no live preview.
- Nudges, at most 3 per test over all kinds **[M3b DO rule]**: fullscreen exit, tab left, camera covered or no face for 15 s, second screen, blocked paste. Text is help, never accusation ("Your camera can't see you. Please check that it isn't covered.").
- Strict pause screen (M4-21): reason, "Try again", "Continue without the camera" / "Continue with this screen". The item is hidden.
- Voice item with follow-up: after "Saved", "One short question about your answer", 5 s countdown, recording.

### 3.4 Probe
After the receipt: "Thank you. Your test is submitted and your answers can't change. One last question: in one of your answers you wrote: '…'. In your own words, tell us more about this. You can write or speak, in any language. This is not graded." 90 s, "Skip" always visible. Closing the page is not an event against the candidate.

### 3.5 Copy
All strings go through the M3b catalog in EN and HI (`review: 'pending'`), pass the banned-word tests, and never mention suspicion, cheating, flags or an outcome.

## 4. Server behaviour

### 4.1 Capture package (**new** `packages/capture`, browser code, no React, no fetch, no storage)
`installCapture(deps): Capture` replaces `apps/candidate/src/test/signals.ts` with the same listener rules (capture phase, metadata only) and adds the signals of §6.2. Handlers do constant work and push to a preallocated queue; feature work and ML never run on the main thread. `deps.allowed` is the package's `captureSignals`; a kind outside it is never listened for. Files: `input.ts`, `clipboard.ts`, `focus.ts`, `screen.ts`, `markers.ts`, `face/{worker,client,blur,sampler}.ts`, `voice/vad.ts`, `media/{frames,encode}.ts`, `latency.ts`.

Face sampling by `monitoringLevel` **[M3b]**: full 5 fps, standard 2 fps, low 1 fps; if a frame takes over 200 ms three times running, the rate halves down to 1 per 2 s. It never blocks and never stops the test. A reported weak tier lowers only the sampling rate and evidence strength, never a server-side signal (m3b B-40).

### 4.2 SessionDO additions
- **Start input** gains `labMode`, `monitoring { grid, random, eventMedia[] }`, `warmup` (blob ≤ 128 KiB from the InviteOtpDO) and `accommodationFlags.inputAssist`. All pinned at first start.
- **Event acceptance:** a signal kind outside `captureSignals`, or suppressed by a flag, is acknowledged and not stored (today's rule, extended).
- **Tickets:** schedule fixed at start from the draw seed: 6 grid stills spread evenly with ± 20 % jitter, 2 random stills at seeded times. At its time the DO adds `mediaRequests[]` to the next event ack. Validity 60 s (random: 15 s; later = `late`, still accepted to 60 s). Event media: granted in the ack of the signal. Caps per session: 6 grid, 2 random, 6 event stills, 3 clips. No ticket after submit, while paused, or under `cameraOff`.
- **Upload** `PUT /v1/session/evidence/:ticketNo`: token → ticket live and unused → size and type → `jpeg.ts` checks on each frame, extended to refuse APPn and COM segments after the first scan → DO computes SHA-256 → R2 put at `media/{org}/{session}/{kind}/{ticketNo}.{jpg|frames}` → ticket closed. Same hash again → same answer; other hash → 409 `conflict`.
- **Submit** gains `finals[]` (M4-7 b) → `replayCheck[]` per written item.
- **Strict pause:** `pause.request {reason}` accepted only when the package has `coverageMinimum`, no `cameraOff`, and credit is left; the DO stamps start and end itself and moves the deadline like M3a credit (`coveragePauseSeconds ≤ 300`). `pause.end` carries `resolved` or `continued`.
- **Probe:** the DO picks the item (most stored paste, drop or untrusted events; else seeded random among written answers of ≥ 40 words; none → no probe) and a seeded sentence ≤ 200 characters, opens M3b's settle window with reason `probe` for at most 150 s, stores `probe.json`. A session with no probe and no voice upload finalises at once as today.
- **Follow-up:** after `voice.complete` or the manifest, the DO draws one follow-up by the session seed; it uses the M3b chunk protocol with `part = 'follow_up'`, one attempt, no retake.
- **Evidence files:** **new** `edits.ndjson` (`gseq, streamId, seq, t, tServer, item, p, d, i, c, refused?`; ≤ 20 MB, inside today's session cap), `warmup.json`, `probe.json`. Written by the same finalise step, hashes in the final mirror. Chain transition names added: `ticket`, `strict_pause`, `probe` (ids, counts and times only).

### 4.3 Jobs
Queue `trace-integrity-<env>` (+ `-dlq-`), messages carry ids only (§6.4). Every handler loads `mirror.json` from R2, checks its hash against `sessions` (**new** `final_mirror_sha256`, set by the mirror stage) and runs as `trace_integrity_worker`.
| Job | Trigger | Does | Idempotency key |
| --- | --- | --- | --- |
| `media_check` | mirror stage, once per final mirror | M4-18 over every uploaded object, writes `media_checks`; deletes failures | session + `media_check` + ruleset |
| `integrity_band` | after `media_check`; after a quality card appears; after a new fact | verify chain and files → derive → engine → result, flags, card, timeline | session + `integrity_band` + ruleset + first 16 hex of the input hash |
| `similarity` | after the first `integrity_band`, drives only | fingerprints, pair facts, duplicates, stream hash; sends `integrity_band` for both sides of a new pair | session + `similarity` + ruleset |
`integrity_band` runs whether or not a quality card exists; without one the card is `awaiting_quality`, as today. `similarity` takes `pg_advisory_xact_lock` on (drive, item version) so of two sessions finishing together the second always sees the first.

**Failures of Trace's own evidence** (missing file, hash or chain mismatch, storage replay ≠ `final.json`): constant error code, 15 retries, DLQ, `ErrorReporter`. The report shows "Integrity result not available yet", never a band.

### 4.4 Deriver `derive-1` (all parameters from `detector_params`; values are the `m4-v1` defaults)
| Derived signal | Definition | Defaults |
| --- | --- | --- |
| `paste`, `drop` | as D1; text copied inside the test is never sent | — |
| `untrusted_input` | as D1, `assist` per M4-11 | — |
| `replay_mismatch` | one per item labelled `mismatch` by the DO | — |
| `focus_exits` | tab hidden ≥ 3 s or fullscreen exit, **after** a nudge of that kind, uncorrected; help windows excluded, 10 min cap **[M3b B-39]** | ≥ 3 |
| `burst_after_return` | characters typed within the window after a tab return, speed against own median, no deletion, class `type` only | ≥ 40 chars, 20 s, ≥ 1.5 ×, absence ≥ 3 s |
| `retyping` | per written item; needs the floor and ≥ 2 of 5 features beyond the candidate's own free-writing baseline, towards the copy-typing one: pause place, product/process ratio, deletion ratio, burst length, linearity | ≥ 300 keystrokes or ≥ 60 words |
| `second_baseline` | features of one written item chosen by the draw seed, compared with the warm-up; a large gap makes provenance unusable, never a signal against anyone | — |
| `question_copy` | copy of ≥ 30 characters of the prompt | 30 |
| `face_absent` | log ≥ 3 s; derived when ≥ 20 s continuous, or ≥ 10 s then a typing burst within 20 s, or ≥ 60 s total on one question | 3 / 20 / 10 / 60 |
| `second_face` | ≥ 10 s and box height ≥ 50 % of the main face's | 10 s, 500 ‰ |
| `speech_present`, `second_speaker` | durations; `second_speaker` from `session_facts` | ≥ 10 s |
| `screen_extended`, `marker` | `isExtended` true after the nudge; `navigator.webdriver`, virtual-camera name match done on the device | — |
| `similarity`, `duplicate_stream`, `duplicate_photo`, `duplicate_browser` | from `integrity` pair facts | containment ≥ 600 ‰, ≥ 60 words |
| `grader_instruction` | from `session_facts` (M5) | — |
| `probe_result` | `consistent`, `inconsistent`, `not_assessed` | — |
A corrected nudge removes its signal before any count. Camera signals exist only when `cameraUsable`. Derived signals get `seq = 1,000,000 + n` in a fixed order (kind, item, time), so the output does not depend on arrival order.

### 4.5 Engine 3 (additions to engine 2; same input checks, unknown key refused)
Rule keys added: `cap`, `minCount`, `needsOther` (boolean: counts only if another validated flag exists on the same item), `validationRef`. Input adds `item` per event and `families: [{name, applicable, usable}]`. Order:
1. Disabled kinds → context. 2. Unvalidated matches → context. 3. A `needsOther` flag with no other flag on its item → context. 4. Strong concern: T1/T2 without `cap`, untrusted, or T3 `rawMedia` **with a checked, viewable `mediaRef`**. 5. Review: any capped flag, T3 medium/hard, or T3 flags in ≥ 2 families. 6. Coverage below the floor → Insufficient evidence. 7. Clear.
The probe rule is `T2, cap: review, needsOther: true`; its lowering effect is shown to the reviewer as context and changes no band in `m4-v1` (plan-conflicts #4 "may lower").

### 4.6 Coverage and evidence strength (`coverage-v2`)
Windows of 10 s from the start to the end, minus server-measured pauses. *Core* window covered: an event of the session received by the server in it, or inside a bounded `tab_hidden` interval (M4-20). *Camera* window covered: a `face.stat` for it with ≥ 1 processed frame while `cameraUsable`. `coverage = core share × 700 + camera share × 300` ‰ when the camera setting is on, else core × 1000 ‰ with D1's 750 ‰ factor for a missing photo. Floor 700 ‰; with `coverage_minimum` on, below 850 ‰ adds the context entry `low_coverage` ("Part of the test could not be observed"), whatever the band. Evidence strength = usable ÷ applicable families, two decimals; a family that the test has switched off or that has no item is not applicable.

Worked cases (unit-tested): full session with camera → 1000; camera declined or accommodated, all else fine → 700, assessable; camera covered for half the test → 850; network gone half the test, no camera → 350, Insufficient evidence.

### 4.7 Media check
Baseline JPEG only (progressive refused at upload). The decoder reads Huffman data and quantisation tables, without the inverse transform, and compares the mean AC energy of blocks fully outside the mask with `maxOutsideEnergy`. The mask (ellipses) is sent with the upload and must cover ≤ 45 % of the frame. Result per object: `ok`, `rejected`. A rejected start photo sets `photo_missing`; a rejected still or clip is only absent evidence. None of these is a signal about the candidate.

## 5. Data model

### 5.1 Migrations (lead only; `m4` prefix is accepted by `scripts/check-migrations.mjs:21`; timestamps provisional)
| Order | File | Content |
| --- | --- | --- |
| bridge-0 | `<ts>_m4_bridge_enums.sql` | `section_format` + `typing`, alone in its file (m3b DB-1 pattern) |
| bridge-1 | `<ts>_m4_bridge.sql` | §12.2: `session_facts`, job names, scopes and marks for M4 **and** M5, item columns for typing and follow-ups |
| M4-a | `<ts>_m4_settings.sql` | catalog `m4-settings-v1`, presets v2, `ruleset_versions` pins, `m4-v1` rule table for every org, notice v3 rows |
| M4-b | `<ts>_m4_media.sql` | media kinds, `media_checks`, media grants, `sessions` columns |
| M4-c | `<ts>_m4_integrity.sql` | signal kinds, revisions, flags, cards, timeline, pair tables, policies |

### 5.2 Tables and columns
- **`public.session_facts`** (**new**, append-only): `id`, `org_id`, `workspace_id`, `session_id`, `item_position int null`, `kind text check in ('grader_instruction','second_speaker')`, `value int not null check (between 0 and 3600000)` (count or ms), `source_version text`, `created_at`; unique `(org_id, session_id, kind, item_position, source_version)` nulls not distinct. INSERT `trace_quality_worker`, SELECT `trace_integrity_worker`, nobody else. The only column that can carry information is a bounded integer; a name test forbids `score`, `points`, `percent`, `grade`. The CHECK list may grow only by migration.
- **`ruleset_versions`**: `engine_version text null`, `deriver_version text null`, `detector_params jsonb null` (validated by **new** `private.detector_params_valid`), frozen at publish by the existing guard. Null means engine 2, no deriver.
- **`integrity.band_rule_versions`**: `rule_table_valid` re-derived: new keys, `validationRef` rule (M4-4), families up to 12; `m4-v1` inserted for each org by `private.seed_org` and a backfill. Only new drafts pin it (`test_versions_ruleset_seed` takes the highest `version_no`).
- **`integrity_setting_defs`**: sealed catalog `m4-settings-v1` = M1's 13 keys + `coverage_minimum` (`on|off`, default off, Strict on). `maps_to_signals` and `derive_signal_settings` use the v4 signal list; a `m1-settings-v1` ruleset keeps five signals.
- **`sessions`**: `lab_mode boolean not null default false`, `coverage_pause_seconds int not null default 0 check (between 0 and 300)`, `final_mirror_sha256 text null`, `warmup_state text null check in ('done','partial','skipped')`. The deadline cap in `sessions_guard` adds `coverage_pause_seconds`. `warmup_state` and `coverage_pause_seconds` are not granted to `authenticated`.
- **`media_objects`** (from M3b's widened form): kinds add `snapshot_still`, `server_still`, `flag_still`, `flag_clip`, `voice_follow_up_audio`, `probe_answer_audio`; `ticket_no smallint null`, `captured_at timestamptz null`, `signal_seq int null`; per-kind CHECKs for mime, size (still ≤ 80,000 bytes, clip ≤ 500,000), key pattern and `blurred_on_device`; unique `(org_id, session_id, ticket_no)` where not null.
- **`public.media_checks`** (**new**, append-only): `(org_id, media_object_id)` primary key, `result in ('ok','rejected')`, `checker_version`, `checked_at`. INSERT and SELECT `trace_integrity_worker`; the viewer functions read it.
- **`integrity.signals`**: kind CHECK widened to §4.4; `origin text check in ('client','do','derived')` default `client`; `details` keys add `ms`, `chars`, `features`, `ratio_permille`; PK on `seq` unchanged; `media_object_id uuid null`. Not partitioned (OPEN-M4-1).
- **`integrity.results`**, **`integrity_cards`**: `revision smallint not null default 1`; uniqueness becomes `(org_id, session_id, ruleset_version_id, revision)`; `results` add `deriver_version`, `applicable_families smallint`, `usable_families smallint`. Card `rule_table_version` is read from the table's own `version` string, not built as `d1-v<n>`.
- **`integrity.flags`**: `item_position int null`, `cap text null check (= 'review')`, `media_object_id uuid null`, `revision smallint`; unique `(org_id, session_id, rule_id, item_position)` nulls not distinct. Still insert-only, still `pending`/`not_used`.
- **`integrity_timeline_entries`**: `signal_kind` and `family` CHECKs widened; `observed` keys add `chars`, `ms`, `features`, `ratio_permille`; `media_object_id uuid null`; `context_note text check in ('low_coverage','connectivity','help_open','assisted_input','not_assessed') null`. No key can name another session.
- **`integrity.answer_fingerprints`** (**new**): `(org_id, session_id, item_position)` PK, `drive_id`, `item_version_id`, `word_count`, `hashes bigint[]` (≤ 2,000), `stream_sha256 text null`; GIN on `hashes`, index `(org_id, drive_id, item_version_id)`.
- **`integrity.pair_facts`** (**new**, append-only): `drive_id`, `kind in ('similarity','stream','photo','browser')`, `session_a < session_b`, `item_a`, `item_b`, `value_permille`, `method_version`; unique on all but value; index on each side.
- **`integrity.browser_tags`** (**new**): `(org_id, session_id)` PK, `drive_id`, `tag_sha256`; a trigger refuses a row for a lab-mode session.
All new tables: `org_id`, RLS on, one policy per operation, composite FKs, `(org_id, …)` indexes, no DELETE grant.

### 5.3 Functions
| Function | Change |
| --- | --- |
| `integrity_flags_guard`, `integrity_results_guard`, `integrity_cards_fill`, `integrity_cards_guard`, `integrity_timeline_guard` | re-derived. The card guard recomputes the escalation from the pinned rule table, including `cap`, `needsOther` and "raw media needs an `ok` media check"; it accepts revision `n + 1` only when revision `n` is final (A-002) |
| `private.reports_*` pointer guard | `integrity_card_id` may move only to a higher revision of the same session, by `trace_integrity_worker`, only to a `reviewed` card |
| `private.media_viewer_check`, `media_link_grant`, `media_view_grant` | all image kinds; caller assigned to the test, card `reviewed`, media check `ok`; audio kinds stay refused until M6 |
| `private.integrity_scope(p_org, p_session)` (**new**, STABLE DEFINER, EXECUTE `trace_integrity_worker`) | returns `drive_id`, `lab_mode`, and a per-drive candidate key (`candidate_ref_id`) for the "different candidates only" rule; no contact column |
| `private.sweep_pending`, `private.sweep_mark` | bridge: stages `media_check`, `integrity_band`, `similarity`, plus M5's |

### 5.4 Rule table `m4-v1`
| Rule id | Signal | Family | Tier / severity | Extra | validated |
| --- | --- | --- | --- | --- | --- |
| M4-PASTE | paste, drop | paste | T3 medium | | **true** |
| M4-UNTRUSTED | untrusted_input, `assist = false` | input_origin | T3 hard | untrusted | **true** |
| M4-REPLAY | replay_mismatch | replay | T1 hard | | **true** |
| M4-STREAM | duplicate_stream | replay | T1 hard | | **true** |
| M4-GRADER | grader_instruction | content | T1 medium | cap review | **true** |
| M4-SIMILAR | similarity | similarity | T1 hard | | study |
| M4-NONCE, M4-CLOCK | nonce_unknown, clock_inconsistent | replay | T1 hard | | study |
| M4-PROBE | probe_result `inconsistent` | content | T2 medium | cap review, needsOther | study |
| M4-RETYPE | retyping | provenance | T3 medium | | study |
| M4-BURST, M4-COPY | burst_after_return, question_copy | provenance, paste | T3 soft | | study |
| M4-FOCUS | focus_exits | focus | T3 soft | minCount 3 | study |
| M4-FACE | face_absent | camera | T3 soft | | study |
| M4-SECOND | second_face | camera | T3 medium | rawMedia | study |
No rule row for: speech, speaker count, screens, markers, duplicate photo or browser, input without a key, first-input time. They can only be context, by construction. Gaze, emotion, AI-likeness, IP and voiceprints have no signal kind at all.
`M4-PASTE` fires only where paste is blocked: with `allowed_logged` the signal is disabled by the settings (M1 §6.7), so it is context.

### 5.5 RLS matrix (allowed and denied pgTAP per cell; cross-org, cross-workspace, unassigned, AAL1)
| Table | S | I | U | D |
| --- | --- | --- | --- | --- |
| `session_facts` | integrity worker | quality worker | ✗ | ✗ |
| `media_objects` (new kinds) | staff and reviewer **assigned**, no key or hash columns; integrity worker (id, kind, ticket, signal, hash) | `trace_worker` | ✗ | ✗ |
| `media_checks` | integrity worker | integrity worker | ✗ | ✗ |
| `integrity.*` new tables | integrity worker | integrity worker | ✗ | ✗ |
| `integrity_cards` | as D1 (staff of the workspace, assigned reviewer; `reviewed` only) | integrity worker | integrity worker (`review_state`) | ✗ |
| `integrity_timeline_entries` | **assigned** owner, admin, recruiter, reviewer; `reviewed` only | integrity worker | ✗ | ✗ |
| `sessions` new columns | `lab_mode` as other columns; the rest worker only | `trace_worker` | `trace_worker` | ✗ |
| Every table above for `trace_candidate`, `trace_api`, `trace_messaging_worker`, authoring and admin workers, hiring manager, client viewer, anon | ✗ | ✗ | ✗ | ✗ |

### 5.6 Invariants
I-M4-1 A band never depends on a score: `session_facts` and `meets_cutoff` are the only values that cross, and the second decides only `review_state` and flag state. I-M4-2 No flag without a validated rule of the pinned table. I-M4-3 A `raw_media` escalation names an object with check `ok`. I-M4-4 No `pair_facts` id, count or text is reachable from any public table, view, function result or api payload. I-M4-5 Every captured kind is in the notice the candidate accepted. I-M4-6 No object under `media/` without a ticket or a start-photo permit. I-M4-7 Revisions only add; a stored result, flag or entry never changes. I-M4-8 No session in lab mode has a browser tag, and no integrity table has an address or network column.

## 6. Contracts (**new** `packages/shared/src/contracts-m4.ts`; existing schemas gain only optional fields until their stream makes them required, the M3a L1 pattern)
### 6.1 Settings and notice
`SettingKeyV4`, `PresetV2`, `DetectorParamsV1`, `CAPTURED_SIGNALS_V2`, notice renderer `notice-v3` (EN + HI) which lists each new item in plain words: typing rhythm in the warm-up and answers, copying the question, leaving and returning, second screen, how long no face or more than one face is visible, up to 8 blurred pictures at set and random times, speech durations in Strict, a random tag for this browser in this drive, comparison of written answers within the drive, the optional last question. Tests published before M4 keep their notice and their five signals.

### 6.2 Events
`answer.text` + `c?`. Signals: `question_copy {len}`, `input_nokey {count}`, `face.absent {ms}`, `face.second {ms, relPermille}`, `face.stat {frames, one, none, many, confPermille}` (each 30 s), `speech.stat {ms}` (each 30 s, Strict), `screen.extended {on}`, `marker {kind: 'webdriver'|'virtual_camera'}`, `media.missed {ticketNo, reason}`. Control: `pause.request {reason: 'camera'|'screen'}`, `pause.end {how}`, `accommodation.declare {inputAssist?: true, cameraOff?: true}`, `probe.text` (splice), `probe.skip`. Nudge keys widen to `fullscreen_exit, tab_hidden, camera_blocked, second_screen, paste_blocked`. No event carries a key, label, coordinate of a face, address or user-agent.

### 6.3 Session API
`EventBatchAck.mediaRequests?: {ticketNo, kind, expiresAt, maxBytes}[]`; `SubmitReq.finals?: {item, sha256, len}[] (≤ 100)`; `SessionStartRes`/`SubmitRes` + `probe?: {quote, seconds, language}`; `SessionView` + `strictPause`, `monitoring`; `WarmupReq { v: 1, free: Edit[], copy: Edit[], camera: CameraCalibration | null }` (≤ 1,500 edits each); errors `ticket_invalid: 409`, `ticket_expired: 410`, `bad_media: 415`, `too_large: 413`.
### 6.4 Jobs
`IntegrityQueueMessage = {v: 1, jobKind: 'media_check'|'integrity_band'|'similarity', orgId, sessionId, rulesetVersionId, cause: 'final'|'quality'|'fact'|'pair'|'sweep'}`. Final mirror gains `replayCheck[]`, `media[]`, `doFacts[]`, `coveragePauseSeconds`, `labMode`, `warmupState`, `browserTagSha256?`, `evidence.{editsKey, editsSha256, warmupKey?, probeKey?}`.
### 6.5 Recruiter api
`IntegrityCard` gains `revision`, `applicable`, `usable`; `IntegrityTimeline` (**new** response, needs assignment); `POST /v1/orgs/:orgId/reports/:id/media-links { mediaObjectId }` replaces the start-photo-only route (which stays as an alias until M6). Timeline paging: 200 per page, writer and reader share one constant (A-003).

## 7. Routes
| Route | Credential | Reaches |
| --- | --- | --- |
| `POST /v1/lobby/warmup/begin`, `PUT /v1/lobby/warmup` (≤ 128 KiB, once) | `lobby` | InviteOtpDO |
| `PUT /v1/session/evidence/:ticketNo` (≤ 512 KiB) | `session` | SessionDO → R2 |
| `POST /v1/session/probe/finish` | settle grant **[M3b]** or `session` | SessionDO |
| `GET /v1/orgs/:orgId/reports/:id/integrity/timeline`, `POST …/media-links` | org JWT, AAL2, assignment | api |
Both route inventories change by name; the forbidden words stay. CSP: `script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self'`; nothing else. The header check pins the new string. Model and WASM files are same-origin, immutable, content-hashed, outside the 150 kB initial budget, with their own budget (DC-M4-1).

## 8. State machines
- **Ticket:** `open → stored → checked(ok|rejected)`; `open → expired|missed`.
- **Strict pause:** `running → nudged → paused → running(resolved|continued)`; at 300 s used: only `continued` is offered. A network outage during the pause ends it and M3a's rules take over; no second is credited twice.
- **Probe:** `none | offered → answered | skipped | expired`.
- **Integrity card:** `awaiting_quality → reviewed | not_reviewed_below_cutoff`, then revision `n + 1` in the same final state.
- **Warm-up:** `none → begun → done | partial | skipped`.

## 9. Edge cases
| # | Case (register) | Behaviour |
| --- | --- | --- |
| E1 | Dark skin, backlight, head covering, cheap webcam (#2) | Calibration says the camera is not usable → camera family unusable, no face signal; lower strength, never a finding about the person |
| E2 | Family member walks past (#3, #13) | Under 10 s or far away → nothing; grid still shows only the main face |
| E3 | Prayer call, TV (#3) | Standard: mic never open outside voice items. Strict: duration as context |
| E4 | Power cut (#4) | M3a rules; windows without contact are "Connectivity", never focus or face absence |
| E5 | Screen reader, switch, dictation (#5) | `inputAssist` → signals not stored; undeclared dictation → `other`/`replace` class, context |
| E6 | Hindi by transliteration or IME (#6) | `compose` or `assist: true`, labelled assisted input |
| E7 | Rough paper, then fair copy (#7) | Looks like retyping: context only |
| E8 | Weak laptop (#8) | 1 fps or less, provenance unusable when handler latency p95 > 100 ms |
| E9 | 60 laptops on one campus IP (#10) | No address read; lab mode: no tag |
| E10 | Same phone or laptop shared by siblings, normal mode | `duplicate_browser` only together with similarity, context |
| E11 | Two candidates submit the same leaked answer | Both get the pair fact; each sees only "matched another submission in this drive" |
| E12 | Same candidate, second attempt after a hold | Same candidate key → never compared |
| E13 | Short or template-like support replies | Under 60 words, or phrases found in > 20 % of the drive's answers, are not compared |
| E14 | Counterpart is deleted later (M7) | Pair fact and fingerprints go with the session; the other side's stored flag stays, without a counterpart |
| E15 | Camera covered on purpose (#24) | Strict: pause, then "continue" with `low_coverage`; Standard: coverage 700–1000 ‰ and the timeline shows it |
| E16 | Fake accommodation (#25) | No penalty; per-drive accommodation rate is M11 analytics |
| E17 | Planted warm-up baseline (#26) | Second baseline differs → provenance unusable; cohort check needs data → M8 study |
| E18 | Modified client sends a still without a ticket, a big file, an old file | 409 / 413 / unknown ticket; nothing stored |
| E19 | Unblurred picture | Deleted by `media_check`, `rejected` |
| E20 | Random still never arrives | `missed` with the reason; coverage only |
| E21 | Probe quote contains contact data the candidate typed | Shown to the same candidate only; never logged; `probe.json` is evidence like answers |
| E22 | Tab hidden > 5 min, timers slowed | Worker heartbeat (DC-M4-4); if it is throttled too, windows show as hidden tab, bounded |
| E23 | Quality card arrives before, during or after the band | Existing awaiting/flip logic; both orders tested |
| E24 | Similarity match after the card is final | Revision 2; before M6 no decision exists. M6 must send a notice when a revision appears after a decision started |
| E25 | Withdrawn session **[M3b]** | No media check, band or similarity; its fingerprints are never written |
| E26 | Old published test (engine 2) after deploy | Same five signals, engine 2, byte-identical result |
| E27 | App updated mid-test | Text hash label `explained` for items begun under the older build |
| E28 | Safari or Firefox | No `isExtended`; `screen` family not applicable |

## 10. Day-one checks (BUILD 1; results recorded here)
| # | Check | Pass when | Otherwise |
| --- | --- | --- | --- |
| DC-M4-1 | `@mediapipe/tasks-vision` version, licence of code **and** model weights, WASM and model size, Pages file limit | licences allow bundling; assets ≤ 12 MB compressed, cached before the test | TensorFlow-free alternative by ADR, or camera family off at beta |
| DC-M4-2 | FaceDetector in a module worker under the exact CSP, in Chrome, Edge, Firefox, Safari | detection works; no blocked request | main-thread fallback at 1 fps or family not applicable |
| DC-M4-3 | JPEG blur check: sharp vs blurred fixtures from Chrome, Firefox and Safari encoders | 100 % separation on 200 synthetic frames; CPU ≤ 50 ms per still in workerd | raise blur radius, or move threshold |
| DC-M4-4 | Worker timer and camera frames in a hidden tab for 10 min | heartbeats at ≤ 15 s | hidden time counted by the bounded rule only |
| DC-M4-5 | Every `eventLeaf` of an answer edit can be recomputed from an `edits.ndjson` line, including lines stored before M3a's chain | property test green | add the missing field to the line |
| DC-M4-6 | Which `inputType` values Gboard, Windows Hindi IME, Google Input Tools and Windows dictation produce | table filled from real devices | class `other`, context |
| DC-M4-7 | Winnowing guarantee and run time: 20,000 answers of one item | property green; one session ≤ 2 s | tighter prefilter |
| DC-M4-8 | M3b as merged: names of settle window, voice parts, nudge and flag fields | each **[M3b]** mark resolved | correct this spec first |
| DC-M4-9 | Workers plan: CPU time per job on staging (Free allows 10 ms) | Workers Paid confirmed | founder gate F-M4-10 |

## 11. Security and privacy notes
- **Rule 7:** `never-build.test.ts` gains `stress`, `sentiment`, `mood`, `embedding`, `landmark`, `template` (biometric sense), `speaker identity`; the import guard allows two names from `tasks-vision`. No face box leaves the worker except as a blur mask with the picture.
- **Rule 8:** three layers: the app calls the encoder only with a ticket; the edge refuses without one; the job deletes what is not blurred. Network-log test over a full Strict run.
- **Trust:** everything from the page is T3. A modified client can suppress its signals; that lowers coverage, it never produces Clear below the floor.
- **Denial of evidence against others:** a candidate cannot create a pair fact for someone else except by submitting the same text or stream; pair facts are T1 only for stream equality, whose hash covers ≥ 100 edits with their client time steps.
- **Answer text in the integrity path:** `edits.ndjson`, `final.json` and probe text are read in memory by the integrity jobs; Postgres gets hashes and numbers. Fingerprint hashes are keyed per org (HMAC-SHA-256, truncated to 63 bits) so they cannot be matched across orgs. The key is a jobs secret `FINGERPRINT_KEY`.
- **Logs:** ids, counts, constant codes. The new modules join the log-hygiene tests.
- **Accommodation leak:** suppressed families are not applicable, so strength is not lowered by them; the org sees no reason code. The candidate's own reason text never names a condition.
- **Media links:** as D1: 5 min, single use, `media.link_issued` and `media.view` audited. Visible watermark with the viewer's identity is M6 (it needs the viewer screen); until then media routes serve only assigned AAL2 users.

## 12. BUILD plan

### 12.1 Order and branches
Starts after the M3b review passes (founder, 2026-12-22). `m4/integration` is cut from the reviewed M3b tip and merges `m4/spec`. Chat M4 and chat M5 run side by side; **at most 4 writers and 6 reviewers over all chats**, the local database stack one lead at a time.

### 12.2 Bridge commit (M4 lead, before anything else in either milestone; M5 merges it and then never touches these files)
| File or object | Content |
| --- | --- |
| Migrations bridge-0, bridge-1 | `session_facts`; `idempotency_keys` scope policies and `sweep_marks` stages for `media_check`, `similarity` (M4) and `scoring_fast`, `transcribe`, `grade`, `scoring_final` (M5); item columns `follow_ups jsonb`, `typing_passage text`, `typing_seconds smallint` |
| `packages/shared` | `contracts-m4.ts`, `contracts-m5.ts` (M5's own file, empty at first), exports, `JOB_NAMES`, `TestPackageV4` (v3 + kind `typing` + `followUps`), `SessionFact` |
| `workers/jobs/src/{index.ts,queue/**}` | queues `trace-integrity`, `trace-scoring`; mirror stage enqueues both; today's quality and integrity handlers behind them, behaviour unchanged; a finished quality card enqueues `integrity_band` |
| `workers/jobs/wrangler.jsonc`, `scripts/ensure-staging-resources.mjs`, `hyperdrive.mjs` | queues, DLQs, vars of both milestones; no new login (one of ten configurations is left) |
| `apps/recruiter/src/reports/` | quality card and integrity card split into two files |
| `e2e/playwright.config.ts`, root `package.json`, lockfile | projects `m4`, `m5`; dependencies of both |

### 12.3 Ownership beside M5
| Area | M4 | M5 |
| --- | --- | --- |
| `apps/candidate/**`, `workers/edge/**` | **owner**, including the `typing` item screen and its serving | — |
| `workers/jobs/src/{integrity,similarity,media-check}/**`, `mirror/**`, `sweep/**` | **owner** | — |
| `workers/jobs/src/{quality,grading,transcribe}/**` | — | **owner** |
| `packages/{band-engine,integrity-derive,capture,jpeg-check}` | **owner** | — |
| `packages/{vendors,scoring}`, `services/api/src/modules/{bank,imports,templates,tests,report-quality}/**`, `apps/recruiter/src/{bank,library}/**` | — | **owner**, including authoring of follow-ups and typing passages |
| `services/api/src/modules/{report-integrity,media,integrity-settings,candidate,candidate-gateway}/**`, `apps/recruiter/src/{authoring,settings}/**`, `reports/` integrity files | **owner** | quality card file only |
| `packages/db-types` | regenerated by each lead after its own migration; on a merge the file is regenerated, never hand-merged | same |

### 12.4 Streams (own directories, own worktree)
| Stream | Owns | Needs | Model | Reviews |
| --- | --- | --- | --- | --- |
| S1 engine and deriver | `packages/{band-engine,integrity-derive}` | Wave 0 | **Opus** | spec, security |
| S2 edge | `workers/edge/src/**` | Wave 0 | **Opus** | spec, security |
| S3 capture and picture check | `packages/{capture,jpeg-check}` | Wave 0, DC-M4-1 to 3 | **Opus** | spec, security |
| S4 jobs | `workers/jobs/src/{integrity,similarity,media-check,mirror,sweep}/**` | S1, S3's `jpeg-check` | **Opus** | spec, security, database |
| S5 candidate app | `apps/candidate/src/**` | S2, S3 | **Opus** | spec, security |
| S6 api and recruiter | §12.3 rows | Wave 0 | Sonnet writer, Opus review | spec, security |
**Lead before writers start:** bridge, migrations M4-a to c with pgTAP red first, contracts, `notice-v3`, `m4-v1` JSON and its sync test, ADR-036 (face detector, CSP), ADR-037 (frame-sequence clip, no VAD model), guard-test edits, fixtures: 40 synthetic event logs, 200 generated frames (drawn faces, no real person), pre-flight list per stream.

### 12.5 Chats
| Chat | Work | Done when |
| --- | --- | --- |
| BUILD 1 | bridge, then Wave 0, day-one checks | bridge merged and M5 told; pgTAP green; CI green |
| BUILD 2 | S1, S2, then S3 and S6 as slots free up | merged, verify and CI green |
| BUILD 3 | S4, S5 | same |
| BUILD 4 | E2E, measurements, `docs/milestones/M4-summary.md` | every AT not marked STAGING is green |
Then REVIEW (fresh chat, `trace-milestone-review`), FIX, CLOSE.

## 13. Acceptance tests (in `pnpm verify` unless marked E2E or MEASURE; **new** files)
| AT | Proves | Where |
| --- | --- | --- |
| 01 | Determinism: 10,000 random inputs, shuffled event order, repeated runs, two processes → identical output and hash | `packages/{band-engine,integrity-derive}/src/*.property.test.ts` |
| 02 | Freeze: pinned engine is used; engine 2 equals the kept oracle on D1–M3b fixtures; a published ruleset's params, engine and table cannot change; stored results unchanged after redeploy | `band-engine/src/engines.test.ts`, `rls_m4_rulesets` |
| 03 | Property over random tables: with only T3 flags, Strong concern ⇔ untrusted, or `rawMedia` with an `ok` object; the card guard refuses the same cases with direct SQL | `band.property.test.ts`, `rls_m4_cards` |
| 04 | Any set of unvalidated matches changes neither band nor flags; `m4-v1` holds exactly the five validated ids; `rule_table_valid` refuses a study rule without `validationRef` | same + `rule-table.test.ts` |
| 05 | Below the floor never Clear, for every input; without a flag → Insufficient evidence; §4.6 worked cases | `coverage.test.ts`, `rls_m4_cards` |
| 06 | Probe result alone, or with a signal on another answer, never changes the band, even with every rule validated | `band.property.test.ts` |
| 07 | `mismatch` → T1 flag and Strong concern through jobs, card and timeline; `explained` and `undeclared` → none | `workers/jobs/src/integrity/replay.test.ts`, `workers/edge/src/session-replay.test.ts` |
| 08 | Honest fuzz: 2,000 random editing sessions with IME, undo, paste, pause, second device and lost edits → zero `mismatch`; damaged `edits.ndjson` or chain → alert, no band | `workers/edge/src/replay.property.test.ts`, `integrity/evidence-damage.test.ts` |
| 09 | Similarity finds a 60 % copy with edits, ignores the prompt, common phrases, short answers, the same candidate, other drives and other orgs | `workers/jobs/src/similarity/*.test.ts`, `workers/jobs/db-test/` |
| 10 | Recruiter, reviewer and candidate-visible payloads, tables, views and logs contain no counterpart id, count or text (key-name test + seeded marker search); pair tables denied to every app role | `rls_m4_pairs`, `report-integrity/leak.test.ts` |
| 11 | MEASURE: input-to-queue time p99 < 50 ms, 10 min of typing with face detection on, 6 × CPU slowdown, 4 GB memory limit; also test-page long tasks | `e2e/tests/m4-capture-latency.spec.ts` |
| 12 | E2E Strict run with camera and mic: every request body logged; only the start photo, ticketed stills and voice chunks hold media; no context-only event uploads anything | `e2e/tests/m4-network-allowlist.spec.ts` |
| 13 | Tickets: none → 409; reused, expired, wrong kind, too big, after submit, under `cameraOff` → refused, nothing in R2 | `workers/edge/src/session-tickets.test.ts` |
| 14 | 60 sessions, one address, lab drive, ten identical browser tags forced in → zero tags stored, zero IP or device entries; source scan: no integrity module or table has an address field | `workers/jobs/db-test/lab-mode.db.test.ts`, `rls_m4_lab_mode` |
| 15 | Recorded event logs of Gboard Hindi, Windows Hindi IME, transliteration extension, dictation → no flag, no burst, no retyping; Latin auto-typer → flag | `integrity-derive/src/input-methods.test.ts` |
| 16 | Slow worker: rate falls to 1 fps and below, typing unaffected, never a block | `capture/src/face/sampler.test.ts` |
| 17 | Warm-up baselines and the five features on synthetic honest and copied logs; below the floor nothing; missing or doubtful baseline → unusable | `integrity-derive/src/provenance.test.ts` |
| 18 | Strict pause: nudge, pause, both ways out, 300 s cap, never under an accommodation, no double credit with an outage; database deadline cap | `workers/edge/src/session-strict-pause.test.ts`, `rls_m4_sessions` |
| 19 | Blur on the device: pixels outside the ellipse are blurred **in the uploaded bytes** for photo, still and every clip frame (closes A-007); no face → all blurred | `capture/src/face/blur.test.ts`, E2E in 12 |
| 20 | Server check: sharp background, progressive JPEG, trailing metadata, oversized mask → deleted, never viewable | `workers/jobs/src/media-check/*.test.ts`, `rls_m4_media` |
| 21 | No face matching: dependency, import and identifier guard; no table column for a face vector or image hash other than SHA-256 | `packages/config/test/never-build.test.ts`, catalog MT-3 list |
| 22 | Duplicate photo bytes within a drive → context on both; other drive → nothing | `similarity/duplicates.test.ts` |
| 23 | Warm-up payload has no text; begin/end server-timed; skip works; not possible before consent | `workers/edge/src/lobby-warmup.test.ts`, `apps/candidate/src/warmup/*.test.tsx` |
| 24 | Follow-up drawn by the server only after the answer is stored, ≤ 5 s prep, one attempt, seeded | `workers/edge/src/session-follow-up.test.ts` |
| 25 | `second_speaker` fact → context only; no speaker label, vector or name in the schema | `integrity-derive/src/facts.test.ts`, `rls_m4_facts` |
| 26 | Face-absent tiers at 2.9/3/9.9/10/19.9/20 s and 59/60 s totals; thresholds change only through params | `integrity-derive/src/face.test.ts` |
| 27 | Declaration in the lobby or mid-test: from the next event no suppressed signal is stored, uploaded or shown; org payload has only `accommodation_applied` | `workers/edge/src/session-suppression.test.ts`, E2E |
| 28 | Each nudge kind corrected → same result as if it never happened; three nudges in total | `integrity-derive/src/nudges.test.ts`, `session-nudge.test.ts` |
| 29 | Revisions: late similarity gives revision 2 with added flags; no change → no revision; pointer only moves up; race of two late facts | `integrity/revision.test.ts`, `scripts/test-concurrency-local.mjs` |
| 30 | Probe: offered to all candidates of the test, after submit, answers cannot change, skip, timeout, tab close, spoken and typed | `workers/edge/src/session-probe.test.ts`, E2E |
| 31 | Media and timeline need an assignment and a reviewed card; below-cutoff start photo refused (A-001) | `rls_m4_media`, `rls_m4_timeline` |
| 32 | Rule 1: import guard for the new folders; `session_facts` one-way grants; no function reaches both schemas | `rule1-separation.test.ts`, MT-5 |
| 33 | Notice v3 lists every captured kind; an old test captures only its five | `canonical-notice.test.ts`, `session-capture-set.test.ts` |
| 34 | Settings screen: 14 settings, preset switch, locks, "Lab mode" copy without device or IP words | `apps/recruiter/src/authoring/*.test.tsx` |
| 35 | Band ready < 30 s p95 after submit, with the grader blocked | MEASURE `e2e/tests/m4-band-latency.spec.ts` |
| 36 | Timeline with 1,000 entries pages correctly (A-003) | `report-integrity/paging.test.ts` |
| 37 | Hidden-tab claim of 2.7 h covers only what two server contacts bound, ≤ 10 min (A-018) | `coverage.test.ts` |
| 38 | Typing item served, timed, stored; warm-up component shared | `apps/candidate/src/test/TypingItem.test.tsx`, `session-package-v4.test.ts` |
| 39 | Accessibility: axe and keyboard run over warm-up, pause, probe, follow-up, typing item (EN, HI) | E2E `m4-axe.spec.ts` |
| 40 | D1–M3b suites green; pgTAP assertions change only where §5 names them | whole run |
pgTAP files: `rls_m4_{facts,rulesets,sessions,media,signals,cards,timeline,pairs,lab_mode,denied,invariants}`.

## 14. Deferred gates
| Check | Proxy in M4 | Owner |
| --- | --- | --- |
| Precision ≥ 90 % and honest false-positive rate < 5 % per detector (500-session study) | AT-M4-04: nothing unvalidated can raise | founder study; recorded at M8 |
| Capture p99 on a real 4 GB laptop | AT-M4-11 | M8 |
| Fairness split of the study (skin tone, lighting, head covering, device) | calibration makes doubtful cameras unusable (E1) | M8 study, M11 per release |
| Consistency check of the probe by a real model | mock; result shown as `not_assessed` | M5 adapter, validation at M8 |
| Real speaker counts | fixture facts | ABH-86, M8 |
| Low-coverage and media shown to the candidate | stored and projected-ready | M6 |

## 15. Founder rows (default is built if there is no answer)
| Row | Question | Default |
| --- | --- | --- |
| F-M4-1 | **What may raise the band before the study** (rule 3): blocked paste, synthetic input, unexplained replay mismatch, identical event stream, instruction to the grader. Agree, and is this list still valid with real candidates at M8? | These five; all others context |
| F-M4-2 | **Who reads the timeline** (audit A-006): only people assigned to the test; other workspace staff see the band only | Assignment needed |
| F-M4-3 | **Pictures around context-only camera events** (rule 8): not uploaded until the detector is validated, so beta reports have no second-person clip | Not uploaded |
| F-M4-4 | **Blur by face region** instead of the person segmentation named on 2026-10-14; hides more, relatives included | Face region |
| F-M4-5 | **Two weak signals of the same kind** (audit A-005): Clear or Review? Matters only once a weak rule is validated | Clear, as today |
| F-M4-6 | **Duplicate photos:** identical files only; no visual similarity of faces, because of rule 7 | Identical files only |
| F-M4-7 | **Strict pause:** up to 5 min credited; "Continue without the camera" always possible | As stated |
| F-M4-8 | **Voice follow-ups** written by people per item (3–10), not generated live; someone must write them for the beta items (with ABH-84) | Human-written; items without any have no follow-up |
| F-M4-9 | **Explain probe** (plan-conflicts #4): asked of everyone in Strict tests, never raises the band alone, lowering is shown to the reviewer only | As stated |
| F-M4-10 | **Workers Paid** before staging measurements: picture checks and similarity exceed the free 10 ms CPU limit | Local measurements only until decided |
| F-M4-11 | **Study recordings** can start once M4 runs on staging: 500 labelled sessions with consenting adults under a study notice, and one real 4 GB laptop | Not started; everything stays context |

## 16. What M4 needs from M3b
`accommodationFlags` in lobby and start answers and in the DO pin; `media/permissions.ts` with `ConsentProof`; nudge counter in the DO; `help.open/close`; settle window with a reason field that M4 can extend; voice chunk route with room for a `part`; `media_objects` per-kind CHECK form; notice renderer versions and `CAPTURED_SIGNALS_V1`; `monitoringLevel` and device summary; `inputMethod`; copy catalog; 18,000 s token cap (its 780 s slack must hold 300 s of strict pause: 480 s left); withdrawn state in `sweep_pending`. If M3b changes one of these, M4 BUILD 1 corrects this spec first (DC-M4-8).

## 17. Open
- OPEN-M4-1: monthly partitions of `signals` and `flags` (plan §9.1). Default: not in M4; about 50 rows per session is small until the M8 load numbers exist. Owner M8.
- OPEN-M4-2: cohort check of baselines (register #26) needs real data. Owner: study, M8.
- OPEN-M4-3: watermark on media (plan §10.1) needs the viewer screen. Owner M6, before any real candidate.
