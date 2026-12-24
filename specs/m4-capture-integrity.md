# Spec — M4 · Capture & integrity

- **Revision 1 (2026-12-22, docs-only SPEC chat C, branch `m4/spec`, base `ec7a7c7` = `m3a/integration` @ `83f42a1` + `m3b/spec` @ `9b9c5cc`).** Status: superseded by revision 2.
- **Revision 2 (2026-12-22, same chat).** Applies the three first reviews of `9d76932` (spec-reviewer **SR-n**, security-reviewer **SEC-n**, database-reviewer **DB-n**; all BLOCK). Every resolution is written into the body; §1.6 maps findings to places. Status: superseded by revision 3.
- **Revision 3 (2026-12-22, same chat).** Applies the confirming re-reviews of `d6e061e` (spec-reviewer covering spec and security **SR2-n**, database-reviewer **DB2-n**; both BLOCK, narrow). §1.6 has the second table.
- **Revision 4 (2026-12-24, BUILD 1, `m4/integration`, code base `fba3f648`).** Applies `docs/progress/m4-prep/spec-sentences.md` (rulings of the supervisor and answers of the founder, 2026-12-23 and 24) and the three sentences of the M8 register (`specs/m8-register.md` §7 on `m8/spec`, `f116df86`). `A4-n` = `docs/progress/m4-prep/spec-vs-code.md`, `B-n` = `docs/progress/m4-prep/bridge.md`: where this text is short, the ruling there has the detail and wins.
- **Revision 5 (2026-12-24, BUILD 1b).** The supervisor's answers before Wave 0: which bundle is current and when it changes (M4-2, §1.2, §5.3, §12.5), the ten families (§4.6, §5.4), staff without an assignment (§6.5).
- **Revision 6 (2026-12-24, BUILD 1c).** The supervisor's rulings R1 to R4 (evidence strength, warm-up, who looks at pictures, no mark of an accommodation for staff) and the founder's noon answers that touch the notice (who grades, no camera, security logs): M4-29, §2, §4.6, §5.2, §5.5, §6.1, §7, §11, AT-23, AT-27, AT-33.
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
| Replay mismatch → T1 hard evidence | build-order; plan §5 D | AT-M4-07, 08: proven with a fixture ruleset that validates the rule; on `m4-v1` it is context only (M4-8, F-M4-1) |
| Similarity flag shows no counterpart identity or content | build-order; rule 5 | AT-M4-09, 10 |
| Capture p99 < 50 ms on a throttled 4 GB profile | build-order; plan §12 | AT-M4-11 (MEASURE); real laptop deferred → M8 |
| Nothing leaves the device outside the rule 8 allow-list | build-order; rule 8 | AT-M4-12, 13 |
| Lab mode: 60 sessions on one IP → zero IP/device flags | build-order; plan §5 J | AT-M4-14 |
| "Works with Indian input methods" | plan §5 D | AT-M4-15 |
| "Low-tier devices drop to 1 fps without blocking" | plan §5 D | AT-M4-16 |
| Explain probe: 60–90 s, any language, can lower concern | plan §5 D | AT-M4-30; typed only; **no spoken last question in the beta** (founder, 2026-12-23): no recording after the test and no switch for one; lowering is shown to the reviewer, not computed |
| "Validated on the 500-session study" (typing provenance) | plan §5 D | **deferred → M8** (founder study); proxy AT-M4-04, 17 |
| Strict minimum coverage; "low coverage never reads as Clear" | plan §5 D, §6 | AT-M4-05, 18 |
| "Media leaves the device only around events"; on-device blur | plan §5 D; rule 8 | AT-M4-12, 19, 20 |
| "No automated face matching"; within-drive duplicates | plan §5 J; rule 7 | AT-M4-21, 22 |
| Warm-up in the candidate's own input method | plan §3.2 step 8 | AT-M4-17, 23 |
| Voice follow-up, speaker count | plan §4; ADR-011 | AT-M4-24, 25 |
| "Retakes swap variant" | plan §4 | built in M3b (AT-M3b-21, 22); kept green by AT-M4-40 |
| Face-absent tiered default | plan-conflicts #9 (founder, 2026-10-10) | AT-M4-26 |
| **From M3b:** signal suppression is instant (ABH-20) | m3b §15 | AT-M4-27 |
| **From M3b:** a corrected nudge is never a flag (ABH-23); nudges for the other fixable signals | m3b §15 | AT-M4-28 |
| **The switch to `b2`:** `private.current_integrity_bundle()` answers `b2` on the merged branch; M4 cannot close while it answers `b1` | supervisor, 2026-12-24 (M4-2) | `rls_m4_rulesets`: the assertion on the shipped answer, changed with the switch; AT-M4-12 publishes through the api |
| D1–M3b keep working, results stored earlier do not change | build-order rule 3 | AT-M4-02, 40 |

### 1.3 Out of scope (owner)
Scoring, STT adapter, transcripts, injection detector, consistency grader on Bedrock, typing-test **scoring** and all bank/import/publish authoring for the new item fields (**M5**) · **any screen or link that shows the new pictures to a person** (**M6**, with the watermark viewer), confirm/overturn, notices, appeals, report versions shown to people, `report_candidate_view`, flag dictionary, reviewer replay, side-by-side similarity view, snapshot-grid screen, second-reviewer rule (**M6**) · retention, deletion, legal hold (**M7**) · phone as second camera, wrong-variant detection, preknowledge statistics, MCQ collusion (**M10/M11**) · DigiLocker, face matching (**Phase 2**) · room sweep, Secure Mode (**Phase 3 / not built**).

### 1.4 Lead decisions
| # | Decision | Why / source |
| --- | --- | --- |
| M4-1 | **Three pure steps:** evidence → `deriveSignals(params, evidence)` (**new** `packages/integrity-derive`) → `computeBand(table, input)` (`packages/band-engine`, engine 3). Detection logic lives in the deriver, escalation logic in the engine, every number in the pinned ruleset. Neither reads a clock, network, storage or random source. | rule 3; plan §8.2 |
| M4-2 | **Pins move as one set.** `ruleset_versions` gains `integrity_bundle` (`b1` or `b2`), `engine_version`, `deriver_version`, `detector_params`. A bundle names rule table, settings catalog, presets, notice version, engine, deriver and parameters. Which bundle a new or saved draft takes is decided in one function, `private.current_integrity_bundle()`, and nowhere else; the settings catalog and every other pin follow from it. **It answers `b1` from M4-a on until S1 to S6 are merged, then a small migration of the lead switches it to `b2`** (supervisor, 2026-12-24: until then api and edge refuse such a test, so every browser suite would be red); pgTAP proves both answers from the first day, by replacing the function inside the test. M8 lets it read a release switch. The test "the answers of a `b1` test are the same byte for byte as before" stays in `pnpm verify` (A4-45). An existing draft keeps its whole old set until its integrity settings are saved again; then every pin moves to `b2` together. Publishing refuses a mixed set, and `b2` without settings. **A draft without settings stays on `b1` and publishes as today; its first save moves the whole set.** (§5.3 wins over the first wording of A4-45, "a new draft takes the whole set of `b2`": the set includes the catalog, and the CHECK `ruleset_versions_settings_catalog` allows none without settings.) Null or `b1` = today's path, unchanged: engine 2 (moved to `src/engines/v2`), M3b's input builder, no media check. A job never runs an engine other than the pinned one. | audit A-004; Q20; DB-6, SR-18 |
| M4-3 | **What may raise the band on the first M4 ruleset `m4-v1`** (F-M4-1): blocked paste/drop (T3 medium → Review), untrusted input (T3 hard → Strong concern), an instruction aimed at the grader (from M5, capped at Review; its exit gate asks for it). Everything else has `validated: false` and is context: copied event stream, replay mismatch, retyping, burst after tab, question copy, focus, face absent, second face, similarity, clock and nonce anomalies, probe result. | rule 3; build-order M4; founder 2026-10-14 (D1 scope choices: only paste/drop and untrusted input may raise); SEC-1, SEC-10, SR2-1 |
| M4-4 | **A detector is validated by data, not by code:** a new `band_rule_versions` row with the study report's id. `rule_table_valid` refuses `validated: true` for the rule ids of §5.4 marked "study" unless `validation_ref` is present. M4 seeds none. | rule 3; plan §6 gates |
| M4-5 | **Evidence wins** stays: Strong concern > Review > Insufficient evidence > Clear. The exit-gate line reads: below the floor the result is Insufficient evidence unless a validated flag raises it, and it is never Clear. | founder 2026-10-14, D1 R-3 |
| M4-6 | **`cap: 'review'`** (**new** optional rule key, T1/T2 only): the rule counts as one medium flag at most. Used for the grader instruction, similarity and the probe. It only ever lowers. | plan §5 E, §11 #30; plan-conflicts #4 |
| M4-7 | **Replay has two different checks.** (a) *Storage check* (jobs): `edits.ndjson` replayed must equal `final.json`, both must match the chain, and every event number from 1 to `sessions.last_event_seq` appears exactly once, in `events.ndjson` or in `edits.ndjson`; a missing, doubled or unknown one is damage. The replay always runs after this check, because the kind of a closed line is not proven (A4-1). A failure means Trace's evidence is damaged: alert, no band, the candidate is never flagged. (b) *Client check* (DO): at submit the app declares the SHA-256 of each text it shows; the DO compares it with its own rebuilt text. | plan §5 D, §8.2 rule 1; register #27 |
| M4-8 | **The client check is context, not proof.** In this architecture the server's rebuilt text *is* the answer, so the only other side is a hash the browser declares. A cheater can always declare the matching one; an extension or a bug of ours makes an honest one differ. `M4-REPLAY` therefore exists as T1 hard, passes the exit gate in a fixture ruleset, and stays `validated: false` on `m4-v1`. Labels: `match`, `explained` (only causes the server itself created on that item: refused or paused edit, retired stream), `mismatch`, `undeclared` (no declaration). | rule 3; SEC-1; departs from plan §6 "any → hard evidence", so F-M4-1 says it plainly |
| M4-9 | **Nonce and clock anomalies are context.** M3a's counters stay unreadable to the integrity role (I-M3a-8). The DO adds two facts: `nonce_unknown` (a serve nonce this session never issued) and `clock_inconsistent` (client time span longer than the server span allows). Both are T1, `validated: false` until the chaos suite and the study show no honest cause. | Q38; plan §6 row "nonce or clock tampering"; M3a E13 |
| M4-10 | **Input class travels with each edit**, never the key: `answer.text` gains optional `c` ∈ `type, compose, replace, paste, drop, delete, undo, other` from `InputEvent.inputType`. No keydown log is stored: pause, burst and deletion features come from the edits' own times. | plan §5 D "keys (class only)"; rule 7 |
| M4-11 | **Assisted input is not cheating.** `compose` and `replace` edits are labelled "assisted input method" and never feed burst or retyping. A synthetic event that inserts at most 24 characters of Indic script within 1.5 s of a trusted key press (transliteration extensions) is derived as `assisted_input`, context; the deriver checks script and length from the edit itself; the time since the key press comes from the page, like every T3 value, so the length cap is what limits misuse. All other synthetic input stays `untrusted_input`. "Input with no keydown" and "uppercase with no Shift" are context only: dictation, autocorrect and Caps Lock cause both. | register #5, #6; plan §6; SEC-20 |
| M4-12 | **Warm-up in the lobby**, after the start photo and before `session/start`, so the test timer and M3a's deadline maths do not change. Two 60 s tasks (longer by the granted extra time); the server times begin and end. The free text never leaves the device: only `{t, p, d, n, c}` per edit (`n` = length inserted). Skippable; a missing baseline makes provenance unusable. **The server leaves the warm-up out when the start window closes in less than 5 minutes.** The blob is deleted at first start, withdrawal and invitation expiry. | plan §3.2 step 8, §6; Q36; SR-9, SEC-15, SEC-17 |
| M4-13 | **Face detection:** `@mediapipe/tasks-vision` `FaceDetector` in a module Web Worker, self-hosted WASM and model, loaded lazily after consent and only when `camera_face_presence` is on. Only `FaceDetector` and `FilesetResolver` may be imported (source guard). Output per frame is count, box and detector confidence; landmarks are dropped in the worker and never posted. **ADR-036** records the dependency, licence check and the CSP change. | plan §8.1; rule 7 |
| M4-14 | **Voice activity without a model:** `vad-v1`, a small spectral-energy detector in our own TypeScript, run in a worker. It replaces M3b's `energy-v1` onset and gives speech durations in Strict. Speech is only ever context (ADR-009), so a second WASM runtime is not worth its download on a 4 GB laptop. The interface allows a model later. | ADR-009, 011; plan §8.2 rule 5 |
| M4-15 | **Media tickets.** No upload works without a ticket the SessionDO issued: `{ticketNo, kind, maxBytes, expiresAt}`. The DO decides grid and random stills itself and grants event media only for a rule of the pinned table that is validated and has `rawMedia` or `eventStill`. This makes the rule 8 allow-list a server fact. What a ticket cannot prove is that the picture is real: a modified client can send any blurred picture. | rule 8; register #27 |
| M4-16 | **No event media for unvalidated detectors** (F-M4-3): a context-only event is not a flag, so its still or clip is outside rule 8's "around a flag event". On `m4-v1` only the start photo, grid stills and random stills are uploaded. The clip path is built and tested with a fixture ruleset. | rule 8, read strictly |
| M4-17 | **Blur by face region** (F-M4-4): everything outside an ellipse around the main face is blurred; for a second-person clip, outside the ellipses of the detected faces. No face found → the whole frame is blurred. Person segmentation, named in the 2026-10-14 answer, would leave relatives behind the candidate sharp. The start photo keeps its oval guide and gets the same server check. | rule 8; register #13 |
| M4-18 | **The server checks the blur.** The `media_check` job entropy-decodes each baseline JPEG and measures every 8 × 8 block outside the allowed mask, luma and chroma. More than 0.5 % of those blocks above the energy limit → `rejected`. The `rejected` row commits first, then the object is deleted. Any decode error is a rejection. A media problem never delays or blocks the band. | D1 R-18; audit A-093; C2 SEC-5; SEC-2, SEC-14 |
| M4-19 | **Clip = blurred frame sequence**, not video: 20 JPEG frames at 2 fps, 320 × 240, one object `trace-frames-v1`. Every frame passes M4-18, and the format cannot hold sound. The ring of the last 5 s lives in memory, already blurred. | rule 8 (no ambient audio); ADR-022 |
| M4-20 | **Coverage v2** (§4.6): computed by the job from server receipt times, never taken from the queue message. A missing camera never counts against a person who can't use one, and a declined camera alone leaves the session assessable with a wide margin. | audit A-018, A-107; plan §6; SR-1, SR-4, SEC-4 |
| M4-21 | **Strict pause** (F-M4-7): in tests with `coverage_minimum` on, when the camera is off or sees nothing but dark for 15 s the app nudges (if a nudge is left); at 60 s the item is hidden and the timer stops. An absent face never pauses. "Continue without the camera" is always offered, and after it the same reason never pauses again. **While paused the DO refuses answers, item requests and voice chunks**, and pictures due are asked for at the resume. Paused time is credited up to 300 s per session; count and seconds are shown as context. A reconnected second screen uses the same pause. Never with `cameraOff` or an unusable camera. | plan §6 "In Strict…"; register #24; SR-14, SEC-6 |
| M4-22 | **Late evidence creates a new revision**, never an edit. A revision is complete in itself: its signals, flags, result, card and timeline all carry the same `revision`. It is written only if the result differs (§4.3). An awaiting revision that is overtaken becomes `superseded`. | plan §8.2 rule 2; DB-1, DB-2, DB-4 |
| M4-23 | **Neutral facts table** `public.session_facts` (**new**): the only path from the quality side to the integrity side. Fixed fact kinds, counts and durations only, no score. | rule 1; MT-5a–5d |
| M4-24 | **Similarity** runs per drive and item version, between different candidates only. Word 5-grams are winnowed after removing the prompt and a fixed, versioned list of common support phrases (`phrases-v1`); pairs are found through 16 band keys per answer and confirmed on the full fingerprints. It stores pair facts in schema `integrity`; people see only the sentence "matched another submission in this drive", without a number. | ADR-025; rule 5; DB-7, DB-11, SEC-11, SEC-12 |
| M4-25 | **Duplicates within a drive:** (1) byte-identical start photo or still; (2) the same browser tag plus a similarity match. Both context, both shown with the same similarity sentence, so nobody learns that a device was shared. No perceptual hash of a face image: it is too close to rule 7's biometric template. | plan §5 J, §6; F-M4-6; SEC-11 |
| M4-26 | **Browser tag:** a random 128-bit value created per drive in the candidate's browser storage, sent hashed, removed from the browser at the receipt. No fingerprinting of hardware or browser. The app gets `tagScope` (a hash of the drive) with the lobby context, null in lab mode and without a drive; without it, no tag. In a lab-mode session the object drops a tag without a word; the start never fails because of it. The tag is kept in `localStorage`, by one file of the app, made in the press that starts the test, and removed (every key with its prefix) at the receipt and at a withdrawal (A4-37, A4-38). No IP address enters any integrity input, in any mode. | plan §6; rule 7; register #10 |
| M4-27 | **Explain probe:** offered after submit to **every** candidate of a test with `explain_probe` on, and to every session with an accommodation in any preset (the alternative control of plan §6). It quotes one sentence of one of the candidate's own answers, both picked by the session seed, never by what was recorded. 90 s plus the granted extra time, typed, any language, optional. | plan §5 D, §6; register #5, #9, #16, #25; SR-6, SEC-5, SEC-21 |
| M4-28 | **Voice follow-up:** each voice item may carry 3–10 human-approved follow-up questions; the server draws one after the main answer is stored and no retake is on offer; with an offer standing the candidate chooses "Record again" (`?retake=1`) or "Go on" (`?followup=1`); another value of either, and both together, answer 400; unknown keys are ignored. Whoever leaves the question without either gets no follow-up, and nothing is recorded about it (A4-39); prep ≤ 5 s and answer ≤ 45 s, both longer by the granted extra time; left out without a word for `no_voice`. Not generated from the transcript: that needs live STT and an LLM on the in-test path. | plan §4; ADR-016; F-M4-8 |
| M4-29 | **Mid-test accommodation** (OPEN-M3b-2): built, minimal. Help panel → "I use assistive tools" / "I need to turn the camera off" → effective from the next event, never backwards: signals already stored stay. The choice lives only in the DO's storage of the session, in no event file, mirror or R2 object; the chain gets an entry without data when the session ends, not at the moment of the declaration (§11). The input class `c` of an edit goes on: its absence would mark the session, and the notice says so. **It is context only:** nothing that comes of the class alone (`assisted_input`, `input_nokey`) is in a rule, a family or the strength, and only people assigned to the test see it. The chain entry is written at **every** end: submit, deadline, withdrawal and alarm. **Staff never learn that an accommodation was applied (R4):** `sessions.accommodation_applied` stays for the database's own checks, M4-b takes its SELECT from `authenticated`, and no answer of the api and no page carries it. Whoever decides on extra time goes on seeing those requests on their own page, without a name. | register #5; m3b OPEN-M3b-2, B-10; SEC-3, SEC-5 |
| M4-30 | **`inputAssist` joins the pinned flags** (true for `assistive_input` or `screen_reader`). It is optional for one release and reads as false when absent; it stays inside the edge and goes to no page; a declaration stored before the deploy cannot be upgraded (A4-13). With it, the DO stores no untrusted-input, focus, screen or typing signal. A dishonest person can use this to switch those signals off; the probe, similarity, stream check and the interviewer's follow-up remain (F-M4-12). | plan §6; register #5, #25; SEC-5 |
| M4-31 | **Who reads evidence** (F-M4-2): the card (band, strength, coverage) stays readable by workspace staff for triage; timeline entries and media need an assignment. | CLAUDE.md tenancy rule; Q2b; audit A-006 |
| M4-32 | **Rule 6 on media in the database:** the start-photo link needs a `reviewed` card; rows of the new kinds are readable by assigned people only with a `reviewed` card, and without ticket, signal or time columns. **No route serves the new kinds before M6.** | audit A-001; DB-10, SEC-9, SEC-13 |
| M4-35 | **For bundle `b2` the jobs never read `mirror.json` for integrity.** For `b1` the handler goes on reading it, for good (B-2). The DO writes `integrity-input.json`: usable and applicable family names, DO facts, replay labels, ticket list, times. It holds no counter of M3a and no accommodation. Every family name is listed for every session; `usable: false` and `camera: 'not_scored'` have several causes and the file does not say which one. Its hash goes to `sessions.integrity_input_sha256`. | I-M3a-8; SR-7, SEC-3 |
| M4-33 | **Integrity has its own queue** `trace-integrity-<env>`; a slow grader never delays the band (p95 < 30 s). | plan §12, ADR-021 |
| M4-34 | Two soft T3 flags in one family stay Clear, as today; no validated soft rule exists on `m4-v1` (F-M4-5). | audit A-005 |

### 1.5 Conflicts between sources
| # | Conflict | Resolution |
| --- | --- | --- |
| K-1 | Plan §6: below the floor "never a concern" vs founder "evidence wins" | Founder answer (M4-5) |
| K-2 | Plan §7.2 "any T2 → Strong concern" vs plan-conflicts #4 | #4: the probe needs another signal on the same answer (M4-6) |
| K-3 | Plan §6 nonce/clock = hard evidence vs Q38 and M3a "context only" | Context until validated (M4-9) |
| K-9 | Plan §6 "Strict blocks on reconnect" (second screen) vs no dead end for the candidate | Pause with "Continue with this screen", context (F-M4-7) |
| K-10 | Plan §6 lists "content alignment" as a retyping feature and first-input time as context | The feature is measured as linearity of the text's growth; first-input and first-speech times are computed from `servedAt` and the edits as context lines |
| K-11 | Plan §8.2 rule 5 "model files preloaded days before" vs the consent gate | Only files are fetched early: the invite page downloads the model when the test needs it; the camera opens after consent (SR-17) |
| K-4 | Plan §6 "input with no keydown" = hard evidence vs register #5, #6 | Context (M4-11) |
| K-5 | Plan §6 question copy = flag vs founder's D1 list of what may raise | Context (M4-3) |
| K-6 | Screen 04 "Lab mode: IP and device matches never flag" implies IP flags elsewhere | IP never enters integrity (M4-26); copy names no IP |
| K-7 | m3b AT-M3b-25/SEC-16 "no `deviceId` in any request" vs plan §6 device duplicates | `browserTag` is not a device id; the guard list gains exactly this one name (M4-26) |
| K-8 | m3b §3.4 "no post-final mirror" vs late evidence | Unchanged: late evidence is derived in the jobs, never sent by the DO |

### 1.6 Findings of the first reviews → place
| Finding | Where |
| --- | --- |
| SR-1, SR-4, SEC-4, SEC-7 | §4.6, M4-20, M4-21 |
| SR-2, DB-8, DB-13, SR-12 | §12.2, §12.3 |
| SR-3 | §5.2 `session_facts`, §4.3, §12.3 |
| SR-5 | §4.4 last paragraph |
| SR-6, SEC-5 | M4-27, M4-29, M4-30, F-M4-12 |
| SR-7, SEC-3 | M4-35, §4.6, §6.4, §6.5 |
| SR-8, DB-1, DB-2, DB-3, DB-4, DB-17 | M4-22, §4.3, §5.2, §5.3, AT-29 |
| SR-9, SEC-15, SEC-17 | M4-12, E29, §4.3 |
| SR-10, SR-11, SR-25 | §4.4, §4.5, §6.2, §4.2 |
| SR-13, DB-15, DB-16 | §5.2 |
| SR-14, SEC-6 | M4-21, §3.3, §4.2 |
| SR-15, SEC-18 | typed only; F-M4-9 |
| SR-16 | §5.3 `cand_status` |
| SR-17 | K-11, §7 |
| SR-18, DB-5, DB-6 | M4-2, §4.3 "older sessions" |
| SR-19 | §5.3 `sweep_pending_integrity` |
| SR-20 to SR-24 | AT-02, AT-35, §1.2, K-9 to K-11, §4.6 |
| SEC-1 | M4-3, M4-8, F-M4-1 |
| SEC-2, SEC-14 | §4.2, §4.7, M4-18 |
| SEC-8 | §6.1, AT-33 |
| SEC-9, SEC-13, DB-10 | M4-32, §5.5 |
| SEC-10, SEC-11, SEC-12, DB-7, DB-11, DB-12 | M4-3, M4-24, M4-25, §4.3, §5.2 |
| SEC-16, SEC-19, SEC-20, SEC-21 | §11, §4.2, M4-11, M4-27 |
| DB-9, DB-14 | §5.2 "positions", §5.3 |

| Finding of the confirming re-review | Where |
| --- | --- |
| SR2-1 | M4-3, §5.4, F-M4-1, E30, AT-04 |
| SR2-2, SR2-3, SR2-8, DB2-11 | §3.2, §4.6, §6.2, §6.4, F-M4-13 |
| SR2-4 | §12.2, §12.3 |
| SR2-5 | M4-35, §4.6, §11, AT-27 |
| SR2-6 | §4.2, §4.3 "Older sessions" |
| SR2-7 | §3.1, §4.2, F-M4-12 |
| SR2-9 | §4.7 |
| SR2-10 | §5.2 timeline, AT-10, F-M4-14 |
| SR2-11, SR2-12 | M4-29, §16, §4.4, M4-11, M4-21, E6, §1.2 |
| X-1 to X-9 (targeted check of revision 3) and its three follow-ups on strength, `assessable` and calibration | §4.2, §4.3, §4.6, §5.2, §5.3, §5.5, §12.2, AT-27 |
| DB2-1, DB2-2, DB2-4, DB2-10, DB2-13 | §5.3, §12.2 |
| DB2-3, DB2-5 | §4.3, `integrity.input_checks` |
| DB2-6 | §5.2 `integrity_cards` |
| DB2-7, DB2-8, DB2-9, DB2-12, DB2-14 | §4.3, §4.4, §5.2 |

## 2. Users and permissions
Candidate: own warm-up, probe, media tickets, through the lobby or session token; reads nothing new in M4 (report view is M6). Reviewer, recruiter, admin, owner **with an assignment on the test**: timeline entries and the start photo of reviewed sessions. Workspace staff without one: the card only. Hiring manager, client viewer: nothing. Recruiter, admin, owner: integrity settings as in M1. `trace_integrity_worker`: schema `integrity`, granted columns of §5.5; never `quality.*`, `responses`, `quality_cards` beyond `meets_cutoff`, M3a's five counters, `sessions.accommodation_applied` or `accommodations`. No route, job or trigger rejects, shortlists or notifies anyone (rule 2).

## 3. Candidate experience

### 3.1 Flow
OTP → age → consent → device check → rules and accommodations → start photo **[M3b]** → **warm-up** (bundle `b2`, when `calibration_warmup` is on) → test → submit → receipt → **probe** (M4-27) → status. The camera stops after the photo; it opens again for the warm-up and for the test, each time through `media/permissions.ts` **[M3b]** with a `ConsentProof`.

### 3.2 Warm-up
Screen 1 "Write a few sentences about your day" (60 s); screen 2 "Copy this text" with a passage of about 60 words (EN or HI, by the candidate's input method, from `warmup-v1`, a static asset). Text: "This is not graded. It helps us understand how you normally type." Buttons "Start", then "Skip" at any moment. The camera calibration (detector confidence, share of frames with one face, light) runs during these two minutes on the device, or during the first 60 s of the test when there was no warm-up. Result: `usable`, or `unusable` only when the light is adequate and the detector is still unsure (one face found in 10–90 % of frames). Dark or covered is never "unusable". The app reports it with `camera.calibrated`; calibration runs once more at a seeded time in the second half of the test. Only a **reported** `unusable` result makes the camera `not_scored`; when a later run finds it usable, only the time after that run is scored for the camera. No report, a denied, missing or declined camera, or "continue without" means `not_delivered`, and that state wins over `unusable`. Accommodation `no_camera` or `inputAssist` skips the matching part silently.

### 3.3 During the test
- A small "Camera on" indicator with the text "Only a few blurred pictures are saved"; no live preview.
- Nudges, at most 3 per test over all kinds **[M3b DO rule]**: fullscreen exit, tab left, camera off or dark for 15 s, second screen, blocked paste. Text is help, never accusation ("Your camera can't see you. Please check that it isn't covered.").
- Strict pause screen (M4-21): reason, "Try again", "Continue without the camera" / "Continue with this screen". The item is hidden.
- Voice item with follow-up: after "Saved", "One short question about your answer", 5 s countdown, recording.

### 3.4 Probe
After the receipt (M4-27): "Thank you. Your test is submitted and your answers can't change. One last question: in one of your answers you wrote: '…'. In your own words, tell us more about this. You can write in any language. This is not graded." 90 s, "Skip" always visible. Closing the page is not an event against the candidate.

### 3.5 Copy
All strings go through the M3b catalog in EN and HI (`review: 'pending'`), pass the banned-word tests, and never mention suspicion, cheating, flags or an outcome.

## 4. Server behaviour

### 4.1 Capture package (**new** `packages/capture`, browser code, no React, no fetch, no storage)
`installCapture(deps): Capture` replaces `apps/candidate/src/test/signals.ts` with the same listener rules (capture phase, metadata only) and adds the signals of §6.2. Handlers do constant work and push to a preallocated queue; feature work and ML never run on the main thread. `deps.allowed` is the package's `captureSignals`; a kind outside it is never listened for. Files: `input.ts`, `clipboard.ts`, `focus.ts`, `screen.ts`, `markers.ts`, `face/{worker,client,blur,sampler}.ts`, `voice/vad.ts`, `media/{frames,encode}.ts`, `latency.ts`.

Face sampling by `monitoringLevel` **[M3b]**: full 5 fps, standard 2 fps, low 1 fps; if a frame takes over 200 ms three times running, the rate halves down to 1 per 2 s. It never blocks and never stops the test. A reported weak tier lowers only the sampling rate and evidence strength, never a server-side signal (m3b B-40).

### 4.2 SessionDO additions
- **Start input** gains `labMode`, `monitoring { grid, random, eventMedia[] }`, `warmup` (blob ≤ 128 KiB from the InviteOtpDO) and `accommodationFlags.inputAssist`. All pinned at first start. A session of a `b1` test, or one started before the deploy, has none of them and stays on the old path.
- **Event acceptance:** a signal kind outside `captureSignals`, or suppressed by a flag, is acknowledged and not stored (today's rule, extended).
- **Tickets:** schedule fixed at start from the draw seed: 6 grid stills spread evenly with ± 20 % jitter, 2 random stills at seeded times. At its time the DO adds `mediaRequests[]` to the next event ack; while the session is paused or offline the ticket waits for the resume. Validity 60 s (random: after 15 s it is `late`, still accepted to 60 s). Event media: granted in the ack of the signal. Caps per session: 6 grid, 2 random, 6 event stills, 3 clips. No ticket after the end or under `cameraOff`.
- **Upload** `PUT /v1/session/evidence/:ticketNo`: token → ticket live → size, type and exact frame size of the kind (still 480 × 360, clip frame 320 × 240, portrait allowed; anything else 415) → `jpeg.ts` checks on each frame, extended to refuse APPn and COM segments after the first scan → DO computes SHA-256 and **reserves** `(ticketNo, sha256)` in storage → R2 put at `media/{org}/{session}/{kind}/{ticketNo}.{jpg|frames}` → ticket closed. Same hash again → same answer; another hash for a reserved ticket → 409 `conflict`, no put.
- **Submit** gains `finals[]` and `build` (the app's version) → `replayCheck[]` per written item (M4-8). A manual submit without `finals[]` is `undeclared`.
- **Strict pause:** `pause.request {reason}` accepted only when the package has `coverageMinimum`, no `cameraOff`, and credit is left; the DO stamps start and end itself, refuses `answer.*`, `items/:pos` and voice chunks in between (409 `paused`), and moves the deadline like M3a credit (`coveragePauseSeconds ≤ 300`). `pause.end` carries `resolved` or `continued`.
- **Probe:** the DO picks one written answer of ≥ 40 words and one sentence of ≤ 200 characters by the session seed (none → no probe, and the DO records the fact `probe_not_possible`; it does so for **every** session of a `b2` test, accommodated or not, so the fact says nothing about a person), opens M3b's settle window with reason `probe` for at most 90 s + granted extra + 60 s, stores `probe.json`. A session with no probe and no voice upload finalises at once as today.
- **Follow-up:** after `voice.complete` or the manifest, when no retake is on offer, or on "Go on" (`?followup=1`), the DO draws one follow-up by the session seed; it uses the M3b chunk protocol with `part = 'follow_up'`, one attempt, no retake, inside the section's time. "Go on" without a complete first recording ends the offer and answers no follow-up, because M4-28 asks one only about a stored answer.
- **Evidence files** (hashes in the final mirror): `edits.ndjson`: one open line per stored answer edit or choice, `{gseq, streamId, seq, t, tServer, item, kind: 'answer.text'|'answer.choice', p?, d?, i?, len?, option?, c?, nSha256, refused?, salt}`, with that one event's own salt, and one closed line `{gseq, kind: 'closed', of, leaf}` for every other event without a line in `events.ndjson`. The salt stands in no other place; the file is deleted in the same step as answers, `mirror.json` and chain, or earlier (A4-1); `warmup.json`; `probe.json`; `integrity-input.json` (M4-35). ≤ 20 MB together with today's files. Chain transition names added: `ticket`, `strict_pause`, `probe`, `accommodation` (the last without data).
- **Limits** in `SESSION_LIMITS`: evidence uploads 20 per 10 min, `pause.request` 6 per session, `accommodation.declare` 2 per session, `probe/finish` 3; in the InviteOtpDO `warmup/begin` 3 and `warmup` 2 per invitation.
- **Suspension and withdrawal:** on suspension the progress message lists the stored pictures so that they are checked; on withdrawal the DO deletes unchecked pictures and `warmup.json` at once.

### 4.3 Jobs
Queue `trace-integrity-<env>` (+ `-dlq-`), messages carry ids only (§6.4). Every handler loads `integrity-input.json` from R2, checks its hash against `sessions.integrity_input_sha256` and runs as `trace_integrity_worker`.
| Job | Trigger | Does | Done when |
| --- | --- | --- | --- |
| `media_check` | mirror stage, final (hook `afterMirror`) and suspended (hook `afterProgress`) | M4-18 over every uploaded object, one `media_checks` row each | every listed object has a row |
| `integrity_band` | mirror stage (final); a quality card appears; a new fact, pair or picture result | see below | `input_checks` counts equal the stored facts, pairs and picture results, and the newest revision is not awaiting while a quality card exists |
| `match_keys` | after revision 1, drives only | writes fingerprints and match keys of the session, **commits**, then sends `match_compare` | a row in `answer_fingerprints`, also when no answer is eligible (empty) |
| `match_compare` | after `match_keys` | reads the other sessions' keys, confirms pairs, inserts pair facts (`on conflict do nothing`), sends `integrity_band` for both sides of a **new** pair | idempotency key |
Two sessions that finish together both commit their keys before they compare, so the later one always sees the earlier one; no lock is needed, and the unique pair key removes doubles. When a band key is shared by more than 50 sessions, the new session is compared with the 50 lowest `session_id`s of that key, which the primary key returns in order without reading the rest: identical and near-identical copies are still matched for everyone, at bounded cost. A weaker match hidden behind 50 sessions that only share a common phrase can be missed; DC-M4-7 measures how often. A session is marked as matched when at least one pair is confirmed; which pair is found first does not matter, because only "matched or not" goes into the band input.

**`integrity_band` in one transaction:** (1) advisory lock on session + ruleset, taken before any fact is read; (2) read facts, pairs, picture results, the newest revision and the quality gate; (3) verify files and chain, derive, compute; (4) then:
| Newest revision | Quality card | Same input hash | Action |
| --- | --- | --- | --- |
| none | no / yes | — | insert revision 1 as `awaiting_quality` / final |
| awaiting | no | yes / no | nothing / insert `n + 1` awaiting **when the result differs**, set `n` to `superseded` |
| awaiting | yes | yes, or no without a difference / no with a difference | flip `n` / insert `n + 1` final, set `n` to `superseded` |
| final | yes | yes / no | nothing / insert `n + 1` final when the result differs, else nothing |
Every run ends with an upsert into `integrity.input_checks`. "Differs" = band, flags, timeline or evidence strength changed, or coverage crossed the floor or a `low_coverage` limit; a small change of the coverage number alone writes nothing. The input hash covers the normalised pair result (matched or not, per kind and position), not the pair rows, so the tenth match of a leaked answer changes nothing.
Pair signals of revision `n` are carried into `n + 1` even if the counterpart was deleted meanwhile. For each fact kind and position the `session_facts` row with the highest ordinal counts. `probe_consistency` facts are written by M5's `probe_check` job, which the mirror stage starts when `probe.json` holds an answer.

**Older sessions** (`integrity_bundle` null or `b1`; the bundle alone decides, a `b2` session without its input file is damaged evidence): today's handler, input builder, engine and coverage, byte for byte; no media check, no keys, no pairs, no warm-up, no in-test camera and no probe, even where the old settings say "on" (the old notice does not name them); the start-photo link accepts "no check row" for them.

**Failures of Trace's own evidence** (missing file, hash or chain mismatch, storage replay ≠ `final.json`): constant error code, 15 retries, DLQ, `ErrorReporter`. The report shows "Integrity result not available yet", never a band. Pictures are not part of this: a missing or broken picture is `rejected` and the band goes on.

**Erased evidence (M7, A4-47):** every sweep and job leaves out a session whose `events` class M7 has erased (`private.erasing`); a missing `edits.ndjson` there is no damage. The same question is asked for a session or an invitation that cannot be found, and again right before every write to R2: `private.erasing(p_org, p_id, p_class)`, where `p_id` is the invitation id or the session id, knows an erased person for 90 days. Yes ends the message as done; no stays the error it is today.

**Mirror speed** (carried D1 deviation AT-D17, measured with M5): the mirror stage uses set-based SQL and at most 12 round trips.

### 4.4 Deriver `derive-1` (all parameters from `detector_params`; values are the `m4-v1` defaults)
**Raw kinds** (stored as received): `paste, drop, untrusted_input, tab_hidden, fullscreen_exit, question_copy, input_nokey, face_absent_raw, second_face_raw, speech, screen_extended, marker`; **DO facts:** `connectivity_gap, nonce_unknown, clock_inconsistent, strict_pause, media_missed, probe_not_possible` (numbered 900,000 + n in time order; `media_missed` is the DO's record of an expired ticket, with the page's reason if it sent one); **derived kinds** below. The CHECK on `integrity.signals.kind`, the TypeScript union and this list are compared by a sync test.
| Derived kind | Definition | Defaults |
| --- | --- | --- |
| `assisted_input` | synthetic Indic insert after a trusted key (M4-11) | ≤ 24 characters, 1.5 s |
| `replay_mismatch` | one per item the DO labelled `mismatch` | — |
| `focus_exits` | tab hidden ≥ 3 s or fullscreen exit, **after** a nudge of that kind, uncorrected; help windows excluded, 10 min cap **[M3b B-39]**; a window goes on over a reconnect until `help.close` or the first answer edit of the new stream (A4-34) | ≥ 3 |
| `burst_after_return` | characters typed within the window after a tab return, speed against own median, no deletion, class `type` only | ≥ 40 chars, 20 s, ≥ 1.5 ×, absence ≥ 3 s |
| `retyping` | per written item; needs the floor and ≥ 2 of 5 features beyond the candidate's own free-writing baseline, towards the copy-typing one: pause place, product/process ratio, deletion ratio, burst length, linearity | ≥ 300 keystrokes or ≥ 60 words |
| `provenance_unusable` | no baseline, floor not reached, capture latency too high, or the baseline of one written item chosen by the draw seed is far from the warm-up (planted baseline) | context line |
| `face_absent` | ≥ 20 s continuous, or ≥ 10 s then a typing burst within 20 s, or ≥ 60 s total on one question; every raw absence ≥ 3 s stays a context line of kind `face_absent_raw` | 3 / 20 / 10 / 60 |
| `second_face` | ≥ 10 s and box height ≥ 50 % of the main face's | 10 s, 500 ‰ |
| `second_speaker` | `session_facts` | ≥ 10 s |
| `help_windows` | context for a reviewer: count and length of help windows (C-79), one line for each session with a window; in no rule, no family, no effect on band, coverage or strength (A4-43) | never a time or a question |
| `first_input`, `first_speech` | time from serve to first edit, or M3b's `ttfsMs` | context line |
| `similarity` | a confirmed pair | containment ≥ 600 ‰, ≥ 60 words |
| `copied_stream` / `stream_was_copied` | same stream hash (≥ 100 edits with time steps) in the drive; decided by server receipt time of the hundredth edit: later side / earlier side; if either session had an outage before that edit the order is unknown and both sides get `stream_was_copied` | exact |
| `duplicate_material` | same picture bytes, or same browser tag together with `similarity` | exact |
| `grader_instruction`, `probe_result` | `session_facts` | — |
Camera kinds exist only while the camera is `usable`. A "word" is a run of letters, marks and digits, counted by one shared function `wordsOf`, for the 40 words of the probe and the 60 of retyping and similarity alike (A4-32). **Corrected nudges:** a correction removes the signal it belongs to for `fullscreen_exit` (back in fullscreen within 30 s), `tab_hidden` (no further tab change for 5 min after the nudge), `camera_blocked` (a picture that is not dark within 30 s; its signal is `camera.state`) and `second_screen` (disconnected within 60 s). A blocked paste has nothing to correct: its nudge is help only and never removes the paste. Derived signals get `seq = 1,000,000 + n` in a fixed order (kind, item, time); numbers are unique within a revision, and flags and timeline entries point into their own revision.

### 4.5 Engine 3 (additions to engine 2; same input checks, unknown key refused)
Rule keys added: `cap`, `minCount`, `needsOther` (counts only if another validated flag exists on the same item), `eventStill`, `validationRef`. Input adds `item` per event and `families: [{name, usable}]` holding applicable families only. Order:
1. Disabled kinds → context. 2. Unvalidated matches → context. 3. A `needsOther` flag with no other flag on its item → context. 4. Strong concern: T1/T2 without `cap`, untrusted, or T3 `rawMedia` **with a checked, viewable `mediaRef`**. 5. Review: any capped flag, T3 medium/hard, or T3 flags in ≥ 2 families. 6. Coverage below the floor → Insufficient evidence. 7. Clear.
The probe rule is `T2, cap: review, needsOther: true`; its lowering effect is shown to the reviewer as context and changes no band in `m4-v1` (plan-conflicts #4 "may lower").

### 4.6 Coverage and evidence strength (`coverage-v2`)
Test time = start to end minus server-measured pauses.
- **Core share:** time between two server contacts at most 25 s apart (heartbeats come every 10 s). Inside a reported hidden tab the limit is 75 s, because browsers slow timers there; no claim of the page covers time without contacts.
- **Camera share:** the smaller of (a) the part of the test in which `face.stat` reports a picture that is not dark, and (b) pictures with check `ok` ÷ tickets issued while connected. A covered lens is dark, so it is not covered time; a lit empty room is covered time with an absent face.
| `camera` in the input file | When | `coverage` ‰ |
| --- | --- | --- |
| `scored` | switched on and usable; pictures not checked yet → part (a) only and no `low_coverage` | core × 800 + camera × 200 |
| `not_delivered` | declined, denied, missing, continued without | core × 800 |
| `not_scored` | `cameraOff`, `unusable`, or setting off | core × 1000 |
D1's 750 ‰ factor for a missing start photo is dropped for every `b2` session: a missing photo only makes the photo family unusable, which lowers evidence strength in the same way for every cause. Floor 700 ‰. **`low_coverage`** is a context entry ("Part of the test could not be observed"): in tests with `coverage_minimum`, when the camera is applicable and its share is below 800 ‰, or core is below 900 ‰; in other tests when core is below 900 ‰. It never appears for `not_scored`. Whenever the test uses the camera and the state is `not_scored`, the card and the timeline show one neutral line, "The camera was not part of this result", the same for an accommodation, an unusable camera and a technical cause; For `b2` sessions `photo_missing` is in no org payload, and the column leaves the grant of `authenticated`; a report without a start photo simply shows no photo panel, for every cause.
Evidence strength = usable ÷ applicable families, two decimals. A family is not applicable only when the test itself does not use it (setting off, no such item). **Photo and camera:** a denied, missing, unusable or accommodated camera and a missing photo are all applicable and not usable, so the strength falls by the same amount whatever the cause. **Families suppressed by `inputAssist`** (input, focus, screen, typing) count as applicable and usable, as if nothing had been declared (R1, 2026-12-24, first review of Wave 0, W0-SEC-1; it replaces "not applicable"): taking them out changed the denominator, and with a missing photo the strength had a value that nobody else could have. Now every value is one that a session without an accommodation has too. The price: the strength counts families that nobody watched. **So the number is defined as "how much of the data that this test expected has arrived"; from a suppressed family nothing was expected.** `usable: true` in `integrity-input.json` means the same: nothing that was expected is missing. It never means "was watched", and no text may say so. Beside the number staff read this definition, and **every report that shows a result carries one neutral sentence, the same for all, on both sides: "Not every signal is collected in every test. The report never says why."** (`EVIDENCE_STRENGTH_MEANS` and `NOT_EVERY_SIGNAL`, EN and HI, in `contracts-d1-integrity.ts`; the candidate's side is M6's). It does not say "never which", because the neutral line about the camera names one. The two lists stay in schema `integrity`.

**The families of `m4-v1` are these ten and no others:** `paste, input_origin, replay, content, similarity, provenance, focus, camera, photo, screen`. "Input" above is `input_origin`, "typing" is `provenance`; pasting is not suppressed by `inputAssist`. `photo` and `screen` have no rule: they touch the strength alone, never the band. `match` is only the public name in the timeline (§5.2), never a family of a table. One sync test holds the list in TypeScript, in the JSON and in SQL. `integrity-input.json` names all ten for every session, with `usable`; a suppressed family says `usable: true`, and what `usable: false` means follows from the **name** alone:
| Family | Not applicable | Applicable and not usable |
| --- | --- | --- |
| `camera`, `photo` | the test does not use it | `usable: false`, for every cause |
| `input_origin`, `focus` | the test does not use it | never |
| `screen` | the test does not use it, or `usable: false`: a browser that cannot say it (E28), which the object knows from the device check and never from missing signals | never |
| `provenance` | the test does not use it | no usable baseline or too little text, found by the deriver; the same for a warm-up that was skipped, left out or never begun, and the file says `usable: true` for all of them |
| `paste`, `replay`, `content`, `similarity` | the test has no such item, setting or drive | the file says `usable: false` |

Worked cases (unit-tested): full session with camera 1000 · camera declined, core 99 / 95 / 90 / 87 % → 792 / 760 / 720 / 696 (only the last is below the floor) · `cameraOff` or unusable, core 95 % → 950, no entry · open-book test without a photo, core 93 % → 930, whatever the reason the photo is missing · lens covered half the test → 900 and `low_coverage` in Strict · no picture ever delivered but perfect `face.stat` → 800 and `low_coverage` in Strict · many short losses, core 60 %, no camera setting → 600, Insufficient evidence.

### 4.7 Media check
Baseline JPEG only (progressive refused at upload), with the exact frame size of its kind, so the work per picture is bounded (at most 2,700 luma blocks per still). The decoder reads Huffman data and quantisation tables, without the inverse transform, and tests **each** block fully outside the mask against `maxBlockEnergy`, for luma and chroma; more than 0.5 % above → `rejected`. Mask sent with the upload: one ellipse for stills, at most three for a clip frame, together ≤ 45 % of the frame, each at most 1.6 times as high as wide. **Start photo:** no mask is sent; the check uses the same guide oval (radii 0.30 of the width and 0.42 of the height); the two radii stand in `packages/shared/src/photo-oval.ts` and are handed to `jpeg-check` as parameters, because that package imports nothing (A4-24), and the photo route's own size limits (160–1280 px a side, at most 25,600 luma blocks). Result per object: `ok`, `rejected`. A rejected start photo sets `photo_missing`; any other rejected picture is only absent evidence. None of these is a signal about the candidate.

## 5. Data model

### 5.1 Migrations (lead only; `m4` prefix is accepted by `scripts/check-migrations.mjs:21`; timestamps provisional)
| Order | File | Content |
| --- | --- | --- |
| bridge-0 | `<ts>_m4_bridge_enums.sql` | `section_format` + `typing`, alone in its file (m3b DB-1 pattern) |
| bridge-1 | `<ts>_m4_bridge.sql` | §12.2: `session_facts`, job scopes for M4 **and** M5, item columns for typing and follow-ups, `responses_guard` for `typing`, and the columns `ruleset_versions.integrity_bundle`, `sessions.probe_answered`, `test_versions.scoring_version` (B-8, B-9, B-17) |
| M4-a | `<ts>_m4_settings.sql` | catalog `m4-settings-v1`, presets v2, bundle pins on `ruleset_versions` (without the column `integrity_bundle`, which the bridge has), `band_rule_versions.version` + `m4-v1` for every org, notice v3 rows, `private.current_integrity_bundle()` (M4-2), and `consents`: CHECK of `renderer` + `notice-v3`; `consents_guard` maps version 1, 2, 3 to its renderer, refuses any other, and asks for the grievance contact for v2 and v3 (A4-2) |
| M4-b | `<ts>_m4_media.sql` | media kinds, `media_checks`, media grants, `sessions` columns; `nudges.signal_key` with five keys (A4-3); `unique (session_item_id, kind)` instead of `unique (session_item_id)` on `media_objects` (A4-4); `sessions.lab_mode` checked against `drives.lab_mode` (A4-14); `resolve_invitation_by_hash` and the lobby read answer what the app must know (A4-37); SELECT of seven columns of `media_objects` for the integrity worker (A4-30) |
| M4-c | `<ts>_m4_integrity.sql` | signal kinds, revisions, flags, cards, timeline, match tables, policies, `sweep_pending_integrity` |

### 5.2 Tables and columns
**Positions:** `session_position` below is the session-wide item number that events and signals use; `session_items.position` is the draw index inside a section. One shared function maps `(section, position, attempt)` to it; the second attempt of a voice item keeps the number of the first. Facts, flags, fingerprints and pairs all use `session_position`.
- **`public.session_facts`** (**new**, append-only): `id`, `org_id`, `workspace_id`, `session_id`, `session_position int null`, `kind text check in ('grader_instruction','second_speaker','probe_consistency')`, `value int not null` with a range per kind (`grader_instruction` 1–50, `second_speaker` 0–3,600,000 ms, `probe_consistency` 0 inconsistent, 1 consistent, 2 not assessed), `source_version text` from a fixed list per kind, `created_at`, `ordinal bigint generated always as identity`; unique `(org_id, session_id, kind, session_position, source_version)` nulls not distinct; the row with the highest `ordinal` per kind and position counts, and a correction needs a new `source_version`. INSERT `trace_quality_worker`, SELECT `trace_integrity_worker`, nobody else. The only column that can carry information is a bounded integer; a name test forbids `score`, `points`, `percent`, `grade`. The CHECK list may grow only by migration.
- **`ruleset_versions`**: `integrity_bundle` (bridge), `engine_version text null`, `deriver_version text null`, `detector_params jsonb null` (validated by **new** `private.detector_params_valid`). `ruleset_versions_guard` moves all pins together on a settings write and refuses a mixed set at publish; the preset lookup filters by catalog.
- **`integrity.band_rule_versions`**: **new** `version text not null default 'd1-v1'`; `rule_table_valid` re-derived with the new keys and the `validationRef` rule (M4-4); the table CHECK on `families` becomes 1–12; `m4-v1` inserted for each org by `private.seed_org` and a backfill.
- **`integrity_setting_defs`**: sealed catalog `m4-settings-v1` = M1's 13 keys + `coverage_minimum` (`on|off`, default off, Strict on). `maps_to_signals` and `derive_signal_settings` use the b2 signal list; a missing kind in a b2 `signal_settings` is an error, not "enabled".
- **`sessions`**: `lab_mode boolean not null default false` (copied from `drives.lab_mode` through `sessionGrant`; false without a drive), `coverage_pause_seconds int not null default 0 check (between 0 and 300)`, `integrity_input_sha256 text null`, `warmup_state text null check in ('done','partial','skipped')`. The deadline cap in `sessions_guard` adds `coverage_pause_seconds`. Only `lab_mode` is granted to `authenticated`, and `accommodation_applied` is taken from it (R4); `integrity_input_sha256` also to the integrity worker.
- **`media_objects`** (from M3b's widened form): kinds add `snapshot_still`, `server_still`, `flag_still`, `flag_clip`, `voice_follow_up_audio`; `ticket_no smallint null`, `captured_at timestamptz null`, `signal_seq int null`; per-kind CHECKs for mime, size (still ≤ 80,000 bytes, clip ≤ 500,000), key pattern and `blurred_on_device`; unique `(org_id, session_id, ticket_no)` where not null; unique `(org_id, session_id, id)` for the references below.
- **`public.media_checks`** (**new**, append-only): `(org_id, media_object_id)` primary key, `result in ('ok','rejected')`, `checker_version`, `checked_at`. INSERT and SELECT `trace_integrity_worker`; the viewer and status functions read it.
- **`integrity.signals`**: `revision smallint not null default 1`; unique `(org_id, session_id, revision, seq)` replaces the old key; a conflict is an error, not ignored. Kind CHECK per §4.4; `origin text not null default 'client' check in ('client','do','derived')`; `details` keys add `ms`, `chars`, `features`; `media_object_id uuid null`. Not partitioned (OPEN-M4-1).
- **`integrity.results`**: `revision` as above, unique `(org_id, session_id, ruleset_version_id, revision)`; `deriver_version text null`; the CHECK of `input_version` also takes `m4-input-v<n>`, and a `b2` result stores `m4-input-v1` (A4-5); `applicable_families text[] null`, `usable_families text[] null`. New columns on immutable tables are nullable or have a constant default.
- **`integrity.input_checks`** (**new**): PK `(org_id, session_id, ruleset_version_id)`, `revision`, `input_hash`, `facts_seen`, `pairs_seen`, `pictures_seen`, `checked_at`; S/I/U integrity worker. Counts, not times, so a fact committed during a run is never taken as seen.
- **`integrity_cards`**: table-wide SELECT of `authenticated` is revoked and replaced by named columns without `computed_at`, `integrity_result_id` and `photo_missing`; the staff and reviewer policies show only the card named by `reports.integrity_card_id`. `revision`, same uniqueness; `review_state` gains `superseded`, reached only from `awaiting_quality`. `rule_table_version` copies the table's `version`.
- **`integrity.flags`**: `revision`, `session_position int null`, `cap text null check (= 'review')`, `media_object_id uuid null`; unique `(org_id, session_id, revision, rule_id, session_position)` nulls not distinct. Still insert-only, still `pending`/`not_used`. A flag belongs to its revision; M6 attaches decisions by rule and position and must keep a decided flag when a later revision appears.
- **`integrity_timeline_entries`**: `signal_kind` and `family` CHECKs widened; `observed` keys add `chars`, `ms`, `features`; `context_note text null check in ('low_coverage','camera_not_scored','probe_not_possible','connectivity','help_open','assisted_input','provenance_unusable')`. `similarity`, `copied_stream`, `stream_was_copied` and `duplicate_material` are stored in the timeline as the one public kind `matched_submission`; a CHECK fixes the readable columns for it: empty `observed`, family `match`, count 1, offset 0, no `signal_seqs`. The exact kind stays in schema `integrity`. Entries of kind `flag` carry `session_position int null` and `severity text null`, copied from the flag. For `matched_submission` both are null, and a flag entry of that kind stores the constants `M4-MATCH` and `T1` instead of the rule and its tier. A test asks that every rule that can become such a flag is T1; a rule of another tier needs a new decision (A4-36). Entries of the derived kind `help_windows` are `context` only, offset 0, without `signal_seqs` (A4-43). No key can name another session.
- **`integrity.answer_fingerprints`** (**new**): `(org_id, session_id, session_position)` PK, `drive_id`, `item_version_id`, `word_count`, `hashes bigint[]` (≤ 400). One row with position 0 and no hashes marks a session without eligible answers.
- **`integrity.match_keys`** (**new**): `(org_id, drive_id, kind, value, session_id, session_position)` PK, `kind smallint not null check (kind between 1 and 4)` (band, stream, photo, browser), `value bigint` = 63-bit HMAC over item version (for `band` and `stream`) and content, `at timestamptz null` (receipt time of the hundredth edit for `stream`); index `(org_id, session_id)` for deletion. About 16 rows per written answer; a `band` hit is confirmed on the full fingerprints, a `photo` hit on `media_objects.sha256`; for `stream` and `browser` equality of the 63-bit key is the match (a chance hit in a drive of 20,000 is below 1 in 10¹⁰). A trigger refuses browser keys for a lab-mode session. Estimate for 20,000 sessions × 6 answers: 1.9 million rows, 300–350 MB with indexes, to be measured (DC-M4-7).
- **`integrity.pair_facts`** (**new**, append-only): `drive_id`, `kind`, `session_a < session_b`, `position_a`, `position_b`, `value_permille`, `later_session uuid null`, `method_version`; unique on `(org_id, kind, session_a, session_b, position_a, position_b)` nulls not distinct; index on each side; a guard fills `drive_id` and refuses two sessions of different drives or of the same candidate, and a `later_session` that is not one of the two. Rows are inserted in key order.
**Delete rule for M7:** erasing a session removes its fingerprints, keys and pair facts; the other side keeps its stored signals, flags and entries, which name nobody.
References from signals and flags to pictures are composite and include `session_id`.
All new tables: `org_id`, RLS on, one policy per operation, composite FKs, `(org_id, …)` indexes, no DELETE grant.

### 5.3 Functions
| Function | Change |
| --- | --- |
| `integrity_flags_guard`, `integrity_results_guard`, `integrity_cards_fill`, `integrity_cards_guard`, `integrity_timeline_guard` | re-derived. **Only `integrity.results` allocates a revision** (1 or the newest + 1, session row locked `FOR NO KEY UPDATE`). Signals are inserted before their result and only for a revision that has none yet. The card copies the revision from its result. Flags need the newest result's revision, with no card yet or an awaiting one. Timeline entries copy it from their reviewed card. Every check looks at one revision only. The card guard recomputes the escalation from the pinned rule table, including `cap`, `needsOther` and "raw media needs an `ok` media check" (A-002); it allows `awaiting_quality → superseded` only when revision `n + 1` exists in the same transaction |
| `ruleset_versions_guard`, `test_versions_ruleset_seed`, `test_versions_guard` | the seed gives every new draft one coherent set chosen by bundle, `b1` while it has no settings (never by the highest version number). A settings write moves the draft to `b2`: the ruleset guard moves its own pins, and an AFTER trigger moves the notice pin on `test_versions` under a transaction-local marker (the `trace.publishing` pattern); `test_versions_guard` allows that change for a draft with the marker only. Lock order ruleset, then version (`20261026200000_m1_lock_order.sql`). This change to `test_versions_guard` is in the bridge, and M5 re-derives from that body |
| `private.reports_set_once` (the pointer guard of `reports`) | `integrity_card_id` may move only to a higher revision of the same session, by `trace_integrity_worker`, only to a `reviewed` card |
| `private.media_viewer_check`, `media_link_grant`, `media_view_grant` | still `start_photo` only; caller assigned to the test, card `reviewed` (A-001), media check `ok` or an older session without one |
| `private.cand_status` **[M3b]** | the media inventory counts by kind, follow-up audio and stills included, and leaves out rejected objects |
| `private.integrity_scope(p_sessions uuid[])` (**new**, STABLE DEFINER, `search_path = ''`, EXECUTE only `trace_integrity_worker`, org from `private.job_org_id()`) | returns `drive_id`, `lab_mode` and `candidate_ref_id` for the "different candidates only" rule; no contact column |
| `private.sweep_pending_integrity(p_limit)` (**new**; EXECUTE only `trace_integrity_worker`, a cross-org stage like `authoring_sweep`) | (now said of `private.sweep_pending_integrity_b2(p_limit)`) submitted sessions of bundle `b2`: `media_check` rows missing; no revision, or awaiting although a quality card exists, or `input_checks` counts lower than the stored ones; match keys or compare step missing (drive sessions only). `private.sweep_pending_integrity` keeps today's rule for sessions of `b1` and leaves `b2` out; each function has its own limit. M5's `sweep_pending_scoring` is run by the quality worker. **The bridge** splits today's `sweep_pending` into `sweep_pending_mirror`, `sweep_pending_integrity` and `sweep_pending_scoring` with today's rules; the old function is dropped, not kept as a wrapper, and the cron takes one row of each list in turn (B-5); afterwards M4 changes only the second and adds `sweep_pending_integrity_b2`; M5 changes only the third and adds `sweep_pending_scoring_m5`. The bridge also grants `private.sweep_mark` to the roles that run them, each limited to its own stages |

### 5.4 Rule table `m4-v1`
Families: the ten of §4.6. Coverage floor 700 ‰; photo factor 1000 ‰, because `b2` has none (§4.6).
| Rule id | Signal | Family | Tier / severity | Extra | validated |
| --- | --- | --- | --- | --- | --- |
| M4-PASTE | paste, drop | paste | T3 medium | | **true** |
| M4-UNTRUSTED | untrusted_input | input_origin | T3 hard | untrusted | **true** |
| M4-REPLAY | replay_mismatch | replay | T1 hard | | study (client-declared, M4-8) |
| M4-STREAM | copied_stream | replay | T1 hard | later side only | study or F-M4-1 |
| M4-GRADER | grader_instruction | content | T1 medium | cap review | **true** |
| M4-SIMILAR | similarity | similarity | T1 hard | cap review | study |
| M4-NONCE, M4-CLOCK | nonce_unknown, clock_inconsistent | replay | T1 hard | | study |
| M4-PROBE | probe_result `inconsistent` | content | T2 medium | cap review, needsOther | study |
| M4-RETYPE | retyping | provenance | T3 medium | | study |
| M4-BURST, M4-COPY | burst_after_return, question_copy | provenance, paste | T3 soft | | study |
| M4-FOCUS | focus_exits | focus | T3 soft | minCount 3 | study |
| M4-FACE | face_absent | camera | T3 soft | | study |
| M4-SECOND | second_face | camera | T3 medium | rawMedia | study |
No rule row for: speech, speaker count, screens, markers, duplicate material, assisted input, input without a key, first-input time, strict pause, missed pictures. They can only be context, by construction. Gaze, emotion, AI-likeness, IP and voiceprints have no signal kind at all.
`M4-PASTE` fires only where paste is blocked: with `allowed_logged` the signal is disabled by the settings (M1 §6.7), so it is context.

### 5.5 RLS matrix (allowed and denied pgTAP per cell; cross-org, cross-workspace, unassigned, AAL1)
| Table | S | I | U | D |
| --- | --- | --- | --- | --- |
| `session_facts` | integrity worker | quality worker | ✗ | ✗ |
| `media_objects` | staff and reviewer **assigned** and card `reviewed`, columns id, session, kind only (replaces D1's workspace-wide staff policy); integrity worker (id, session, kind, ticket, signal, hash, key) | `trace_worker` | ✗ | ✗ |
| `media_checks` | integrity worker | integrity worker | ✗ | ✗ |
| `integrity.*` new tables | integrity worker | integrity worker | ✗ | ✗ |
| `integrity.input_checks` | integrity worker | integrity worker | integrity worker (own policy, `USING` and `WITH CHECK` on `job_org_id()`) | ✗ |
| `integrity_cards` | as D1 (staff of the workspace, assigned reviewer; `reviewed` only), no family lists and no `computed_at` in the api | integrity worker | integrity worker (`review_state`) | ✗ |
| `integrity_timeline_entries` | **assigned** owner, admin, recruiter, reviewer; `reviewed` only | integrity worker | ✗ | ✗ |
| `sessions` new columns | `lab_mode` as other columns; `accommodation_applied` no longer for `authenticated` (R4); the rest `trace_worker`, input hash also integrity worker | `trace_worker` | `trace_worker` | ✗ |
| Every table above for `trace_candidate`, `trace_api`, `trace_messaging_worker`, authoring and admin workers, hiring manager, client viewer, anon | ✗ | ✗ | ✗ | ✗ |

### 5.6 Invariants
I-M4-1 A band never depends on a score: `session_facts` and `meets_cutoff` are the only values that cross, and the second decides only `review_state` and flag state. I-M4-2 No flag without a validated rule of the pinned table. I-M4-3 A `raw_media` escalation names an object with check `ok`. I-M4-4 No `pair_facts` id, count or text is reachable from any public table, view, function result or api payload. I-M4-5 Every captured kind is in the notice the candidate accepted. I-M4-6 No object under `media/` without a ticket or a start-photo permit. I-M4-7 Revisions only add; a stored result, flag or entry never changes. I-M4-8 No session in lab mode has a browser tag, and no integrity table has an address or network column.

## 6. Contracts (**new** `packages/shared/src/contracts-m4.ts`; existing schemas gain only optional fields until their stream makes them required, the M3a L1 pattern)
### 6.1 Settings and notice
`SettingKeyV4`, `PRESETS_V2` (both in `contracts-m4-settings.ts`), `DetectorParamsV1`, `SIGNAL_NAMES_V2` and `SIGNAL_KINDS_V2` (`signal-catalog.ts`), notice renderer `notice-v3` (EN + HI) which lists in plain words: typing rhythm in the warm-up and the answers; input that did not come from a keyboard; copying the question; leaving and returning; a second screen; signs of an automated browser or a virtual camera (yes or no); how well the camera works, how long no face or more than one face is visible; the blurred pictures, with the **number generated from the pinned ruleset** (event pictures and clips included when a validated rule asks for them); speech durations in Strict; the number of speakers in voice answers; the follow-up question; a random tag for this browser in this drive, what it is for and that a coded form is kept; that the camera, and in Strict the microphone, stays on during the test; for somebody with assistive tools what stops and what goes on; comparison of written answers, typing records and picture files between candidates of the same drive; the optional last question; under "Who sees it": "People of the hiring team who are assigned to your test can look at your photo and pictures and listen to your voice answers. Among them can be hiring managers, and experts who grade answers for {{fiduciaryName}}." (R3; it extends A4-40. Checked against M6 §2, §4.8, §4.13, §4.16 and M6-35: hiring managers open pictures of advanced people, a grader from outside is an assigned reviewer, Trace staff with a live grant open neither a picture nor a recording and are not named here); that whoever takes the test without a camera is checked by the employer at the next interview (F-M8-16); that security logs are kept for `SECURITY_LOG_DAYS` (180, a value that can be set), what is in them, and that neither a withdrawal nor a request for deletion shortens it (F-M8-17: no sentence may promise that a deletion reaches the logs); that the employer sees how much extra time was asked for, and that the report never says that an accommodation is used, or which (R4); and, for M5, that written answers are graded by the computer program Claude **or by a person** and spoken answers by people who listen to them (founder, F-M8-5, F-M8-7 and the noon answers of 2026-12-24: true whether Claude is ready or not; "run in India" only after DC-M5-1 has shown both places, A4-44), that a service provider may turn speech into text (the beta has none), that text aimed at the grading program is looked for, that the optional last answer is compared with the test answer, and that a speaking level may be estimated. The warm-up comes after consent and is covered by the same notice. Tests published before M4 keep their notice and their five signals. **Notice v3 names the storage region of answers in a test (F-M8-3).** The founder accepted a place outside India on 2026-12-24 if the notice says so and counsel has read it; the place itself has not been measured (DC-M8-3). So it is one value that can be set, `STORAGE_PLACE_LINE`, null until it is measured; while it is null no text names a place where data is stored or processed, and nothing is invented. Owner of the line: the M4 lead until M4-a runs on staging, then notice v4 (M7); latest before real candidates (A4-44).

### 6.2 Events
`answer.text` + `c?`. Signals: `question_copy {len}`, `input_nokey {count}`, `face.absent {ms}`, `face.second {ms, relPermille}`, `face.stat` (each 30 s), `speech.stat {ms}` (each 30 s, Strict), `screen.extended {on}`, `marker {mark: 'webdriver'|'virtual_camera'}`, `media.missed {ticketNo, reason}`, `camera.state {off|dark|ok}`, `camera.calibrated {usable, one, none, many}`. `untrusted_input` gains `len` and `afterKeyMs`. `face.stat` counts `{frames, one, none, many, dark, confPermille}`. Control: `pause.request {reason: 'camera'|'screen'}`, `pause.end {how}`, `accommodation.declare {inputAssist?: true, cameraOff?: true}`, `probe.text` (splice), `probe.skip`. Nudge keys widen to `fullscreen_exit, tab_hidden, camera_blocked, second_screen, paste_blocked`. No event carries a key, label, coordinate of a face, address or user-agent.

### 6.3 Session API
`EventBatchAck.mediaRequests?: {ticketNo, kind, expiresAt, maxBytes}[]`; `SubmitReq.finals?: {item, sha256, len}[] (≤ 100)`, `SubmitReq.build?`; `usesCamera` on `invite/resolve`; `LobbyContext.warmup`, `LobbyContext.tagScope`; `LobbyNext` stays as it is, the warm-up is a step of the app (A4-37); `browserTagSha256` on the start (A4-38); `FollowUpView` (A4-39); `SessionStartRes`/`SubmitRes` + `probe?: {quote, seconds, language}`; `SessionView` + `strictPause`, `monitoring`; `WarmupReq { v: 1, free: Edit[], copy: Edit[], camera: CameraCalibration | null }` (≤ 1,500 edits each); errors `ticket_invalid: 409`, `ticket_expired: 410`, `bad_media: 415`, `too_large: 413`.
### 6.4 Jobs
`IntegrityQueueMessage = {v: 1, jobKind: 'media_check'|'integrity_band'|'match_keys'|'match_compare', orgId, sessionId, rulesetVersionId, cause: 'final'|'quality'|'fact'|'pair'|'sweep'}`. Final mirror gains `media[]`, `strictPauseSeconds` (column `coverage_pause_seconds`), `labMode`, `warmupState` and the keys and hashes of the four new evidence files. `integrity-input.json` = `IntegrityInputV1 {v: 1, startedAt, endedAt, pauses[], contacts (run-length), items[] (number, kind, time of serving, time to the first word), baselineItem, captureLatencyP95Ms, families: {name, usable}[], camera: 'scored'|'not_delivered'|'not_scored', replayCheck[], doFacts[], tickets[], browserTagSha256?, files}`; a key-name test refuses the exact keys `accommodation`, `kinds`, `suppressed`, `cameraOff`, `inputAssist` and M3a's counter names in it, in the mirror (M3b's `accommodationApplied` stays there) and in every evidence file.
### 6.5 Recruiter api
`IntegrityCard` gains `revision` (no family names, no time of the revision) and, for staff only, the optional `details: 'assigned_only'`: the api sets it from the assignment, never from an empty list, when the reader is staff of the workspace without an assignment on the test (F-M4-2). Then the card carries the band, strength and coverage and **no** count, reason, flag or entry, and the page says "Details are shown to people assigned to this test." It never shows a zero that is not true. The field is in no candidate view; `IntegrityTimeline` (**new** response, needs assignment). The payload has the same shape for every accommodation. No new media route. Timeline paging: 200 per page, writer and reader share one constant (A-003).

## 7. Routes
| Route | Credential | Reaches |
| --- | --- | --- |
| `POST /v1/lobby/warmup/begin`, `PUT /v1/lobby/warmup` (≤ 128 KiB, once) | `lobby` | InviteOtpDO |
| `PUT /v1/session/evidence/:ticketNo` (≤ 512 KiB) | `session` | SessionDO → R2 |
| `POST /v1/session/probe/finish` | settle grant **[M3b]** or `session` | SessionDO; M3b's B-20 scope of the settle grant widens to `probe.text`, `probe.skip` and this route (named amendment); no camera or microphone |
| `GET /v1/orgs/:orgId/reports/:id/integrity/timeline` | org JWT, AAL2, assignment | api |
Both route inventories change by name; the forbidden words stay. CSP: `script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self'`; nothing else. The header check pins the new string. Model and WASM files are same-origin, immutable, content-hashed, outside the 150 kB initial budget, with their own budget (DC-M4-1). `invite/resolve` tells the app whether the test uses the camera; then the invite page fetches the model files in the background, days before a drive when the invite is opened early (K-11). **`warmup/begin`** checks again that no session exists, that no warm-up is stored and that the window (`startWindowEndsAt` of a drive, else `invitationEndsAt`) ends in 5 minutes or more, and that the test has something to write (`hasWriting`, kept by the edge from the lobby read, in no answer to a page; R2); with `open` it names the parts to show, without a reason for a missing one; else it answers `left_out` and the app goes to the last screen of the warm-up. That screen has the "Start test" button (A4-37).
**Loading:** every file needed between Start and the receipt, capture included, is loaded before Start, after the consent; the parts stay lazy chunks (`apps/candidate/src/parts.ts`, `IN_A_TEST`). A detector that cannot be loaded never holds up the start (A4-46).

## 8. State machines
- **Ticket:** `planned → open → reserved → stored → ok | rejected`; `open → expired | missed`.
- **Strict pause:** `running → nudged → paused → running(resolved|continued)`; at 300 s used: only `continued` is offered. A network outage during the pause ends it and M3a's rules take over; no second is credited twice.
- **Probe:** `none | offered → answered | skipped | expired`.
- **Integrity card:** `awaiting_quality → reviewed | not_reviewed_below_cutoff | superseded`; a final card stays, a newer revision is a new card (§4.3 table).
- **Warm-up:** `none → begun → done | partial | skipped`.

## 9. Edge cases
| # | Case (register) | Behaviour |
| --- | --- | --- |
| E1 | Dark skin, backlight, head covering, cheap webcam (#2) | Light adequate but detector unsure → camera `unusable`: no face signal, no pause, no `low_coverage`, coverage not reduced, the neutral line of §4.6. A person can provoke this by sitting half out of the picture: the second calibration, the dark check and the pictures remain (F-M4-13) |
| E2 | Family member walks past (#3, #13) | Under 10 s or far away → nothing; grid still shows only the main face |
| E3 | Prayer call, TV (#3) | Standard: mic never open outside voice items. Strict: duration as context |
| E4 | Power cut (#4) | M3a rules; windows without contact are "Connectivity", never focus or face absence |
| E5 | Screen reader, switch, dictation (#5) | `inputAssist` → signals not stored; undeclared dictation → `other`/`replace` class, context |
| E6 | Hindi by transliteration or IME (#6) | `compose`, or `assisted_input` by the deriver's rule (M4-11) |
| E7 | Rough paper, then fair copy (#7) | Looks like retyping: context only |
| E8 | Weak laptop (#8) | 1 fps or less, provenance unusable when handler latency p95 > 100 ms |
| E9 | 60 laptops on one campus IP (#10) | No address read; lab mode: no tag |
| E10 | Same laptop shared by siblings, normal mode | Only together with similar answers, and then shown as the similarity sentence |
| E11 | Two candidates submit the same leaked answer | Both get the pair fact; each sees only "matched another submission in this drive" |
| E12 | Same candidate, second attempt after a hold | Same candidate key → never compared |
| E13 | Short or template-like support replies | Under 60 words, or words of the prompt and of `phrases-v1`, are not compared; the size of the drive changes nothing |
| E14 | Counterpart is deleted later (M7) | Pair fact and fingerprints go with the session; the other side's stored flag stays, without a counterpart |
| E15 | Camera covered on purpose (#24) | Strict: nudge, pause, then "continue" with `low_coverage`; Standard: the timeline shows it |
| E16 | Fake accommodation (#25) | The probe is offered in every preset; signals stored before the declaration stay; the remaining gap is F-M4-12; the accommodation rate per drive is M11 analytics |
| E17 | Planted warm-up baseline (#26) | Second baseline differs → provenance unusable; cohort check needs data → M8 study |
| E18 | Modified client sends a still without a ticket, a big file, an old file | 409 / 413 / unknown ticket; nothing stored |
| E19 | Unblurred picture | `rejected` row, then deleted; the same for uploads of suspended sessions; on withdrawal deleted unchecked |
| E20 | Random still never arrives | `missed` with the reason, context line; lowers the camera share |
| E21 | Probe quote contains contact data the candidate typed | Shown to the same candidate only; never logged; `probe.json` is evidence like answers |
| E22 | Tab hidden > 5 min, timers slowed | Worker heartbeat (DC-M4-4); if it is throttled too, windows show as hidden tab, bounded |
| E23 | Quality card arrives before, during or after the band | Existing awaiting/flip logic; both orders tested |
| E24 | Similarity match after the card is final, or while it waits for quality | §4.3 table. M6 must keep decided flags and send a notice when a revision appears after a decision started |
| E25 | Withdrawn session **[M3b]** | No media check, band or similarity; its fingerprints are never written |
| E26 | Old published test (engine 2) after deploy | Same five signals, engine 2, byte-identical result |
| E27 | App updated or tab extension rewrites the text mid-test | `mismatch` is only context; the build number is stored for support |
| E28 | Safari or Firefox | No `isExtended`; `screen` family not applicable |
| E29 | Late arrival at a drive | Warm-up left out by the server when the start window closes in < 5 min |
| E30 | Someone copies a neighbour's screen or captured stream to frame them | Context on `m4-v1`; with the stream rule on, only the later stream is flagged; similarity can reach Review at most |
| E31 | Two late facts at once; a fact that is corrected later | Lock before reading; newest fact counts; one revision per change |
| E32 | A test drafted before M4 and published after it | Keeps bundle `b1` with the old notice until its settings are saved again |

## 10. Day-one checks (BUILD 1; results recorded here)
| # | Check | Pass when | Otherwise |
| --- | --- | --- | --- |
| DC-M4-1 | `@mediapipe/tasks-vision` version, licence of code **and** model weights, WASM and model size, Pages file limit | licences allow bundling; assets ≤ 12 MB compressed, cached before the test | TensorFlow-free alternative by ADR, or camera family off at beta |
| DC-M4-2 | FaceDetector in a module worker under the exact CSP, in Chrome, Edge, Firefox, Safari | detection works; no blocked request | main-thread fallback at 1 fps or family not applicable |
| DC-M4-3 | JPEG blur check on frames from Chrome, Firefox and Safari encoders: all sharp, all blurred, and **one small sharp face or text in a blurred frame** | every mixed frame rejected, every honest one passes, on 300 synthetic frames; CPU ≤ 50 ms per still in workerd | raise blur radius, or move threshold |
| DC-M4-4 | Worker timer and camera frames in a hidden tab for 10 min | heartbeats at ≤ 15 s | hidden time counted by the bounded rule only |
| DC-M4-5 | Every `eventLeaf` of an answer edit can be recomputed from an `edits.ndjson` line for a `b2` session, whose chain runs from 1 to the last event without a gap (done on 2026-12-23 with the draft; again when the new event fields exist) | property test green | add the missing field to the line |
| DC-M4-6 | Which `inputType` values Gboard, Windows Hindi IME, Google Input Tools and Windows dictation produce | table filled from real devices | class `other`, context |
| DC-M4-7 | Match keys for a whole drive: 20,000 sessions × 6 answers finishing within 10 min; recall on 60 % copies | property green; compare ≤ 300 ms p95 per session; ≤ 400 MB with indexes; recall ≥ 90 % | fewer or wider bands |
| DC-M4-8 | M3b as merged: names of settle window, voice parts, nudge and flag fields | each **[M3b]** mark resolved | correct this spec first |
| DC-M4-9 | Workers plan: CPU time per job on staging (Free allows 10 ms) | Workers Paid confirmed | founder gate F-M4-10 |

## 11. Security and privacy notes
- **Rule 7:** `never-build.test.ts` gains `stress`, `sentiment`, `mood`, `embedding`, `landmark`, `template` (biometric sense), `speaker identity`; the import guard allows two named imports from `tasks-vision` and forbids namespace and dynamic imports of it (the package also exports landmark and embedding tasks). `candidate-guards.test.ts` scans `packages/capture` with the same bans on fetch, storage, recorder and camera access; the package receives streams and sinks, it never opens a device. No face box leaves the worker except as a blur mask with the picture.
- **Rule 8:** three layers: the app calls the encoder only with a ticket; the edge refuses without one; the job deletes what is not blurred. Network-log test over a full Strict run.
- **Trust:** everything from the page is T3. A modified client can suppress its signals or invent `face.stat`; the picture tickets bound what it can claim, and nothing it sends produces Clear below the floor.
- **Denial of evidence against others:** a candidate cannot create a pair fact for someone else except by submitting the same text or stream; none of them raises the band on `m4-v1`. If the founder switches the stream rule on, it hits only the later session; its hash covers ≥ 100 edits with their time steps.
- **Answer text in the integrity path:** `edits.ndjson`, `final.json` and probe text are read in memory by the integrity jobs; Postgres gets hashes and numbers. Fingerprint hashes are keyed per org (HMAC-SHA-256, truncated to 63 bits) so they cannot be matched across orgs. The key is a jobs secret `FINGERPRINT_KEY`.
- **Logs:** ids, counts, constant codes. The new modules join the log-hygiene tests.
- **Accommodation leak:** camera and photo losses lower the strength equally for every cause, and families suppressed by `inputAssist` do not lower it at all (§4.6); no payload, event file or R2 object names an accommodation, a suppressed family or a reason; **what can still be read from the evidence files is that signals of some kinds are absent**, as in any quiet session, so `integrity-input.json`, `edits.ndjson` and `events.ndjson` are read by the integrity jobs alone (and by M6's replay through the same functions), and are in no export; the entry `accommodation` is written into the chain at the end of the session, because its time beside the tickets would say which one it was; the tickets are left out of the file (`tickets: []`) whenever the camera is not `scored`; the strength is the same with and without `inputAssist` for every combination of lost photo, camera and warm-up, and so are the number of files and of requests and the moments at which they are sent; `warmup/begin` answers `left_out` byte for byte alike for each of its causes, a test without anything to write among them (R2); a test compares the **values** of the org payloads: `no_camera`, an unusable camera and a camera fault must be equal, and so must the same cases in a test with the camera setting off, and so must `assistive_input`, `screen_reader` and a test without written answers in the fields they share. The candidate's own reason text never names a condition.
- **Media links:** the start photo as D1 (5 min, single use, watermark data, both audit events), now also bound to a reviewed card. The new kinds have no route before M6 brings the watermarked viewer.

## 12. BUILD plan

### 12.1 Order and branches
Starts after the M3b review passes (founder, 2026-12-22). `m4/integration` is cut from the reviewed M3b tip and merges `m4/spec`. Chat M4 and chat M5 run side by side; **at most 4 writers and 6 reviewers over all chats**, the local database stack one lead at a time.

### 12.2 Bridge commit (M4 lead, before anything else in either milestone)
The bridge makes the places where both milestones meet, once, so that neither edits them again. M5 merges it before its own Wave 0. Files marked † become M5's or M4's own after the bridge.
| File or object | Content |
| --- | --- |
| Migrations bridge-0, bridge-1 | enum `typing`; `session_facts`; the stage CHECK of `private.sweep_marks` widened for both milestones; `sweep_pending` split in three (§5.3); `seed_org` split into `seed_org_integrity` and `seed_org_quality`; `session_items.assessable boolean` and `responses.active_ms int` (typed inputs of scoring, written by the mirror; `session_items` has had a column list for `authenticated` since M3b, so `assessable` is closed by itself); `test_versions_guard` (§5.3); `idempotency_keys` scope policies for `media_check`, `match_compare`, `integrity_band` revisions (M4) and `scoring_fast`, `transcribe`, `grade`, `probe_check`, `speaking`, `scoring_final` (M5); item columns `follow_ups jsonb`, `typing_passage text`, `typing_seconds smallint`, `typing_benchmark jsonb`; `responses_guard` accepts text answers for `typing` |
| `packages/shared` | `contracts-m4.ts`†, `contracts-m5.ts`†, their exports, `JOB_NAMES`, `TestPackageV4` = the package of bundle `b2`, whatever its sections are: v3 + kind `typing`, `followUps`, `integrity`, up to all new signals, and an optional `language` per item; a typing section needs `b2`, and a follow-up is left out below version 4 (B-7, A4-35), `SessionFact`, the position mapping |
| `workers/jobs/src/{index.ts,app.ts,queue/**}` | queues `trace-integrity`, `trace-scoring`; a **stage registry** that imports `integrity/register.ts`† (M4) and `quality/register.ts`† (M5). Each register file exports its message kinds, handlers, sweep source and the vendors it needs (`graderFor` moves into `quality/register.ts`). Behaviour stays as today: quality, then integrity, inside the mirror consumer (hook `afterMirror`), until each milestone switches its side to its queue (B-1). The integrity queue has a working `integrity_band` handler from the bridge on (B-2) |
| `services/api/src/modules/tests/package/` | the package builder split into a core and two hook files: `integrity-part.ts`† (M4: capture signals, coverage minimum, monitoring, bundle pins), `items-part.ts`† (M5: voice follow-ups, typing) |
| `workers/jobs/wrangler.jsonc`, `scripts/ensure-staging-resources.mjs`, `scripts/check-*.mjs` | queues, DLQs, variable and secret names of both milestones; no new login (one of ten configurations is left, reserved for M7) |
| Route inventory of the api | reads per-module route lists (`<module>/routes.inventory.ts`) instead of one literal, with the same forbidden words; the edge keeps its one list, because only M4 owns edge files (B-15) |
| Guard tests `rule1-separation`, `never-build`, `log-hygiene`; `packages/config/eslint/boundaries.js` | the folders and words of both milestones: `quality`, `grading`, `transcribe`, `packages/scoring` on one side, `integrity`, `similarity`, `media-check`, `packages/{band-engine,integrity-derive}` on the other |
| `apps/recruiter/src/reports/` | quality card and integrity card split into two files |
| `e2e/playwright.config.ts`, `scripts/test-concurrency-local.mjs` (case files per milestone), root `package.json`, lockfile, `docs/adr/README.md` | projects, dependencies and ADR numbers of both: M4 036, 037; M5 038 |
A change to a bridge file after the merge is a small commit by the M4 lead on `m4/integration`, announced to M5 and merged by both.

### 12.3 Ownership beside M5
| Area | M4 | M5 |
| --- | --- | --- |
| `apps/candidate/**`, `workers/edge/**` | **owner**, including the `typing` item screen and its serving | — |
| `workers/jobs/src/{integrity,similarity,media-check,mirror,sweep}/**` | **owner** | — |
| `workers/jobs/src/{quality,grading,transcribe}/**` | — | **owner**, including the `probe_check` job |
| `packages/{band-engine,integrity-derive,capture,jpeg-check}` | **owner** | — |
| `packages/{vendors,scoring}` | — | **owner** |
| `services/api/src/modules/{bank,imports,templates,tests,report-quality,ai-drafts}/**` except `tests/package/integrity-part.ts` | — | **owner**, including authoring of follow-ups and typing passages |
| `services/api/src/modules/{report-integrity,media,integrity-settings,candidate,candidate-gateway}/**`, `tests/package/integrity-part.ts` | **owner** | — |
| `apps/recruiter/src/{authoring,settings}/**`, integrity files in `reports/` | **owner** | — |
| `apps/recruiter/src/{bank,library}/**`, quality card file in `reports/` | — | **owner** |
| `services/api/src/modules/{reports,pools,library}/**`, `workers/jobs/src/drafting/**`, `packages/{item-delivery,item-variants}/**` | — | **owner** (`reports` only for the results list; M6 rebuilds it) |
| `apps/recruiter/src/{api,common,review}/**`, `routes.tsx`, `reports/{ReportPage.tsx,report-controller.ts,labels.ts}` | **owner** | asks M4's lead for a change |
| Existing files of `packages/shared/src` | `signal-catalog`, `canonical-notice`, `candidate-summary`, `session-chain`, `contracts-candidate`, `contracts-d1` (integrity part) | `item-hash`, `contracts-m1`, `contracts-d1` (quality part, after the bridge has split the file) |
| `services/api/src/modules/tests/package/` core | bridge file: M4's lead changes it on request | uses it |
| `supabase/tests/rls_roles.test.sql` | the bridge splits its allow-lists into `rls_roles_m4` and `rls_roles_m5` files; each lead extends its own | same |
| SQL functions | flags, results, cards, timeline, media, `sessions_guard`, `cand_status`, `integrity_scope`, `sweep_pending_integrity`, ruleset guards and seeds, `test_versions_ruleset_seed` | `quality.*` guards, `quality_cards_fill`, `item_version_ready`, publish guard, digest triggers and `package_version` up to 4, import functions, rubric checks, `sweep_pending_scoring` |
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
**Lead before writers start:** bridge, migrations M4-a to c with pgTAP red first, contracts, `notice-v3`, `m4-v1` JSON and its sync test, ADR-036 (face detector, CSP), ADR-037 (frame-sequence clip, no VAD model), the candidate guard's extension to `packages/capture`, fixtures: 40 synthetic event logs, 300 generated frames (drawn faces, no real person), pre-flight list per stream.

### 12.5 Chats
| Chat | Work | Done when |
| --- | --- | --- |
| BUILD 1 | bridge, then Wave 0, day-one checks | bridge merged and M5 told; pgTAP green; CI green |
| BUILD 2 | S1, S2, then S3 and S6 as slots free up | merged, verify and CI green |
| BUILD 3 | S4, S5 | same |
| **The switch** | the first item of BUILD 4, before any E2E work: a migration in which `private.current_integrity_bundle()` answers `b2`, once S1 to S6 are merged; M5 is told the commit | the shipped answer is `b2` in `rls_m4_rulesets`; the byte test of `b1` is still green |
| BUILD 4 | the switch, E2E, measurements, `docs/milestones/M4-summary.md` | every AT not marked STAGING is green |
Then REVIEW (fresh chat, `trace-milestone-review`), FIX, CLOSE.

## 13. Acceptance tests (in `pnpm verify` unless marked E2E or MEASURE; **new** files)
| AT | Proves | Where |
| --- | --- | --- |
| 01 | Determinism: 10,000 random inputs, shuffled event order, repeated runs, two processes → identical output and hash | `packages/{band-engine,integrity-derive}/src/*.property.test.ts` |
| 02 | Freeze: the pinned engine is used; engine 2 output files recorded at the base commit stay byte-identical; a published ruleset's pins cannot change; the three kinds of draft that exist at deploy (no settings, M1 settings, new) stay or move as one coherent bundle on a settings save, notice pin included; pre-M4 and in-flight sessions keep their path, start photo included | `band-engine/src/engines.test.ts`, `rls_m4_rulesets`, `integrity/legacy.test.ts` |
| 03 | Property over random tables: with only T3 flags, Strong concern ⇔ untrusted, or `rawMedia` with an `ok` object; the card guard refuses the same cases with direct SQL | `band.property.test.ts`, `rls_m4_cards` |
| 04 | Any set of unvalidated matches changes neither band nor flags; `m4-v1` holds exactly the validated ids of §5.4 (`M4-PASTE`, `M4-UNTRUSTED`, `M4-GRADER`); `rule_table_valid` refuses a study rule without `validationRef` | same + `rule-table.test.ts` |
| 05 | Below the floor never Clear, for every input; without a flag → Insufficient evidence; every worked case of §4.6; no `low_coverage` for `cameraOff` or `unusable`; forged `face.stat` without pictures ≤ 800; no `camera.calibrated` at all → `not_delivered`; equal strength for a denied, missing, unusable and accommodated camera; full strength under `inputAssist` with everything else present | `coverage.test.ts`, `rls_m4_cards` |
| 06 | Probe result alone, or with a signal on another answer, never changes the band, even with every rule validated | `band.property.test.ts` |
| 07 | With a fixture ruleset that validates `M4-REPLAY`: `mismatch` → T1 flag and Strong concern through jobs, card and timeline; `explained` and `undeclared` → none; with `m4-v1` the same session has a context line and no flag | `workers/jobs/src/integrity/replay.test.ts`, `workers/edge/src/session-replay.test.ts` |
| 08 | Honest fuzz: 2,000 random editing sessions with IME, undo, paste, pause, second device and lost edits → zero `mismatch`; damaged `edits.ndjson` or chain → alert, no band | `workers/edge/src/replay.property.test.ts`, `integrity/evidence-damage.test.ts` |
| 09 | Similarity finds a 60 % copy with edits, ignores the prompt, listed phrases, short answers, the same candidate, other drives and other orgs; two sessions finishing together are both paired; for copies the "matched" result is independent of finishing order, also with 500 copies of one answer | `workers/jobs/src/similarity/*.test.ts`, `workers/jobs/db-test/` |
| 10 | Recruiter, reviewer and candidate-visible payloads, tables, views and logs contain no counterpart id, number, ratio or text (key-name test, seeded marker search, no difference at all between the four match kinds on `m4-v1`; a guard test fails as soon as any shipped ruleset holds a validated match rule, with the message that the match kinds must be decided again (only then may the comparison be narrowed to entries of the same `entry_kind`; A4-36), no readable time of a revision); match tables denied to every app role | `rls_m4_pairs`, `report-integrity/leak.test.ts` |
| 11 | MEASURE: input-to-queue time p99 < 50 ms, 10 min of typing with face detection on, 6 × CPU slowdown, 4 GB memory limit; also test-page long tasks | `e2e/tests/m4-capture-latency.spec.ts` |
| 12 | E2E Strict run with camera and mic: every request body logged; only the start photo, ticketed stills and voice chunks hold media; no context-only event uploads anything | `e2e/tests/m4-network-allowlist.spec.ts` |
| 13 | Tickets: none → 409; reused, expired, wrong kind, wrong frame size, too big, after submit, under `cameraOff` → refused, nothing in R2; two parallel uploads with different bytes → one object whose hash is the reserved one; limits of §4.2 | `workers/edge/src/session-tickets.test.ts` |
| 14 | 60 sessions, one address, lab drive, ten identical browser tags forced into the input file → zero tags stored, zero IP or device entries; source scan: no integrity module or table has an address field | `workers/jobs/db-test/lab-mode.db.test.ts`, `rls_m4_lab_mode` |
| 15 | Recorded event logs of Gboard Hindi, Windows Hindi IME, transliteration extension, dictation → no flag, no burst, no retyping; Latin auto-typer → flag | `integrity-derive/src/input-methods.test.ts` |
| 16 | Slow worker: rate falls to 1 fps and below, typing unaffected, never a block | `capture/src/face/sampler.test.ts` |
| 17 | Warm-up baselines and the five features on synthetic honest and copied logs; below the floor nothing; missing or doubtful baseline → unusable | `integrity-derive/src/provenance.test.ts` |
| 18 | Strict pause: nudge, pause, both ways out, 300 s cap; answers, items and voice refused while paused; due tickets asked at resume; never with `cameraOff` or an unusable camera; no double credit with an outage; database deadline cap | `workers/edge/src/session-strict-pause.test.ts`, `rls_m4_sessions` |
| 19 | Blur on the device: pixels outside the ellipse are blurred **in the uploaded bytes** for photo, still and every clip frame (closes A-007); no face → all blurred | `capture/src/face/blur.test.ts`, E2E in 12 |
| 20 | Server check: sharp background, one small sharp face, colour-only detail, progressive JPEG, trailing metadata, oversized or odd mask, huge declared size → rejected or refused; row before delete, crash in between; a broken picture never blocks the band; suspended and withdrawn sessions | `workers/jobs/src/media-check/*.test.ts`, `rls_m4_media` |
| 21 | No face matching: dependency, import and identifier guard; no table column for a face vector or image hash other than SHA-256 | `packages/config/test/never-build.test.ts`, catalog MT-3 list |
| 22 | Duplicate photo bytes within a drive → context on both; other drive → nothing | `similarity/duplicates.test.ts` |
| 23 | Warm-up payload has no text; begin/end server-timed; skip works; left out within 5 min of the window's end; **`left_out` is the same byte for byte for a test without anything to write (`hasWriting: false`), a window about to end, a stored warm-up, an existing session and `inputAssist`, status and headers included (R2)**; longer with extra time; blob deleted at start, withdrawal, expiry; not possible before consent | `workers/edge/src/lobby-warmup.test.ts`, `apps/candidate/src/warmup/*.test.tsx` |
| 24 | Follow-up drawn by the server only after the answer is stored, ≤ 5 s prep (scaled by extra time), one attempt, seeded, left out for `no_voice` | `workers/edge/src/session-follow-up.test.ts` |
| 25 | `second_speaker` fact → context only; no speaker label, vector or name in the schema | `integrity-derive/src/facts.test.ts`, `rls_m4_facts` |
| 26 | Face-absent tiers at 2.9/3/9.9/10/19.9/20 s and 59/60 s totals; thresholds change only through params | `integrity-derive/src/face.test.ts` |
| 27 | Declaration in the lobby or mid-test: from the next event no suppressed signal is stored, uploaded or shown, earlier ones stay; org payload values are equal for an accommodation and for the technical cause that looks like it; mirror, event files and R2 objects name none; the probe is offered, or `probe_not_possible` is recorded; `accommodation_applied` moves false → true once, survives a DO restart, **and is readable by no staff role and in no api answer (R4); the chain entry is there after a submit, a deadline, a withdrawal and an alarm, one test each; with and without `inputAssist` the same strength, the same number of files and requests, sent at the same moments (R1)** | `workers/edge/src/session-suppression.test.ts`, `report-integrity/accommodation-shape.test.ts`, E2E |
| 28 | Each correctable nudge kind corrected → same result as if it never happened; a paste nudge never removes the paste; three nudges in total | `integrity-derive/src/nudges.test.ts`, `session-nudge.test.ts` |
| 29 | Every row of the §4.3 table, above and below the cutoff: fact while awaiting, fact after final, two facts at once, corrected fact, higher count, deleted counterpart; revision 2 with two flags and two entries; flip of an awaiting revision 2; no row can join a finished revision; pointer only moves up; the sweep finds a lost message and a fact committed during a run, and ignores `b1` and non-drive sessions; concurrent compares without deadlock; pictures not checked yet cause no `low_coverage` | `integrity/revision.test.ts`, `db-test/revision.db.test.ts`, `scripts/test-concurrency-local.mjs` |
| 30 | Probe: offered to all candidates of the test and to every accommodated session, item and sentence independent of recorded events, answers cannot change, longer with extra time, skip, timeout, tab close, no microphone; fact → context entry | `workers/edge/src/session-probe.test.ts`, `integrity-derive/src/facts.test.ts`, E2E |
| 31 | Timeline and start photo need an assignment and a reviewed card; below-cutoff start photo refused (A-001); no route or readable column reveals a picture event of an unreviewed session; no route serves a new kind; status inventory equals the stored objects | `rls_m4_media`, `rls_m4_timeline`, api route inventory |
| 32 | Rule 1: import guard for the new folders; `session_facts` one-way grants; no function reaches both schemas | `rule1-separation.test.ts`, MT-5 |
| 33 | Notice v3 names every captured kind, media kind, derived comparison and the picture count of the pinned ruleset (sync test over the three lists); an old test captures only its five | `canonical-notice.test.ts`, `session-capture-set.test.ts` |
| 34 | Settings screen: 14 settings, preset switch, locks, "Lab mode" copy without device or IP words | `apps/recruiter/src/authoring/*.test.tsx` |
| 35 | Band ready < 30 s p95 after the final evidence is stored, with the grader blocked; mirror stage ≤ 12 round trips | MEASURE `e2e/tests/m4-band-latency.spec.ts`, `mirror/round-trips.test.ts` |
| 36 | Timeline with 1,000 entries pages correctly (A-003) | `report-integrity/paging.test.ts` |
| 37 | A hidden-tab claim of 2.7 h covers nothing without contacts (A-018); throttled heartbeats in a real hidden tab stay covered | `coverage.test.ts` |
| 38 | Typing item served, timed, stored; `active_ms` without pauses and outages; `assessable = false` for a skipped or technically lost voice item, for typing under `inputAssist` and for typing when an outage or pause took more than half of the item's time, always without a cause and not readable by any app role; warm-up component shared | `apps/candidate/src/test/TypingItem.test.tsx`, `session-package-v4.test.ts` |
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
| Low-coverage and media shown to people, with watermark | stored, checked, no route | M6 |
| Deletion of `edits.ndjson` (texts of all edits, one salt per edit): with M7's class `events`, 12 months after the test, and at the latest in the same step as `responses`, `mirror.json` and `chain.ndjson`; never kept longer than the answers; not part of a data export (A4-1) | – | M7 inventory |
| Storage region in the notice (F-M8-3) | `STORAGE_PLACE_LINE` is null and a test refuses any named place | value: DC-M8-3; text: M4 lead, after staging M7 (v4); counsel reads it before real candidates |
| Explain probe spoken | not in the beta (founder, 2026-12-23) | no owner |

## 15. Founder rows (default is built if there is no answer)
| Row | Question | Default |
| --- | --- | --- |
| F-M4-1 | **What may raise the band before the study** (rule 3): blocked paste, synthetic input, an instruction to the grader. **A copied event stream** (two candidates with the same 100 typing events, the later one flagged) is built but off: it is a server fact and plan §6 allows it, but you named only paste and synthetic input on 2026-10-14. Switch it on? **Replay mismatch is not on the list although plan §6 calls it hard evidence:** the comparison value comes from the candidate's own browser, so it proves nothing against a cheater and can hit an honest person with a text-changing extension. Agree, also for real candidates at M8? | These three; the stream rule and all others context |
| F-M4-2 | **Who reads the timeline** (audit A-006): only people assigned to the test; other workspace staff see the band only | Assignment needed |
| F-M4-3 | **Pictures around context-only camera events** (rule 8): not uploaded until the detector is validated, so beta reports have no second-person clip | Not uploaded |
| F-M4-4 | **Blur by face region** instead of the person segmentation named on 2026-10-14; hides more, relatives included | Face region |
| F-M4-5 | **Two weak signals of the same kind** (audit A-005): Clear or Review? Matters only once a weak rule is validated | Clear, as today |
| F-M4-6 | **Duplicate photos:** identical files only; no visual similarity of faces, because of rule 7 | Identical files only |
| F-M4-7 | **Strict pause:** up to 5 min credited; "Continue without the camera" or "with this screen" always possible. A person could photograph the question and think during the pause; the server blocks answers, and the pause is shown as context | As stated |
| F-M4-8 | **Voice follow-ups** written by people per item (3–10), not generated live; someone must write them for the beta items (with ABH-84) | Human-written; items without any have no follow-up |
| F-M4-9 | **Explain probe** (plan-conflicts #4): asked of everyone in Strict tests and of everyone with an accommodation; never raises the band alone; lowering is shown to the reviewer only. **Spoken answers** would record audio after the test has ended (rule 8 list says "voice answer recordings"): allowed? | **Founder, 2026-12-23: typed only, no spoken last question in the beta** |
| F-M4-12 | **Accommodation as an off switch:** "I use assistive tools" switches typing and focus signals off at once, as the plan demands. A dishonest candidate can use that. Remaining controls: the probe, similarity, copied-stream check, interview questions. In a test without a written answer (MCQ, voice, typing only) **no** alternative control runs; the report says so neutrally and the plan's other option, a supervised re-attempt, comes in M11 | Accept; watch the rate per drive (M11) |
| F-M4-13 | **"Camera unusable" as an excuse** (plan §6: low confidence lowers coverage): we do not lower it, because the detector fails more often on darker skin and cheap webcams. A person can provoke it on purpose. Accept the gap? | Not lowered; neutral line shown |
| F-M4-14 | **Similarity in very small groups:** when exactly two people of a drive show the similarity line, a recruiter who sees both can guess the pair. Hide the line until M6's reviewer screen? | Shown; no id, number or text |
| F-M4-10 | **Workers Paid** before staging measurements: picture checks and similarity exceed the free 10 ms CPU limit | Local measurements only until decided |
| F-M4-11 | **Study recordings** can start once M4 runs on staging: 500 labelled sessions with consenting adults under a study notice, and one real 4 GB laptop | Not started; everything stays context |

## 16. What M4 needs from M3b
`accommodationFlags` in lobby and start answers and in the DO pin; `media/permissions.ts` with `ConsentProof`; nudge counter in the DO; `help.open/close`; the settle window (M4 adds the reasons itself, A4-6); the voice chunk route (M4 adds the header `x-voice-part` itself, A4-7); `media_objects` per-kind CHECK form; notice renderer versions and `CAPTURED_SIGNALS_V1`; `monitoringLevel` and device summary; `inputMethod`; copy catalog; 18,000 s token cap (its 780 s slack must hold 300 s of strict pause: 480 s left); withdrawn state in `sweep_pending`; the neutral reason of a skipped photo is solved in M3b: the app sends `declined`, and no reason `accommodation` exists (A4-11). M4 changes two M3b rules by name: the settle grant's scope (§7) and the "no post-start" limit of accommodation declarations (M4-29). If M3b changes one of these, M4 BUILD 1 corrects this spec first (DC-M4-8).

## 17. Open
- OPEN-M4-1: monthly partitions of `signals` and `flags` (plan §9.1). Default: not in M4; about 50 rows per session is small until the M8 load numbers exist. Owner M8.
- OPEN-M4-2: cohort check of baselines (register #26) needs real data. Owner: study, M8.
- OPEN-M4-3: watermark on media (plan §10.1) needs the viewer screen. Owner M6, before any real candidate.

**Spec approved by autopilot reviewers** (2026-12-22, revision 3, `m4/spec`, text of `b8601e4`). First reviews of `9d76932`: spec-reviewer **BLOCK** (3 Blocking, 6 High), security-reviewer **BLOCK** (1 Blocking, 8 High), database-reviewer **BLOCK** (2 Blocking, 6 High) → revision 2 `d6e061e`. Confirming re-reviews: spec-reviewer covering spec and security **BLOCK** (1 Blocking, 3 High), database-reviewer **BLOCK** (2 Blocking, 4 High) → revision 3 `2078fc9`. Targeted checks: database-reviewer on `2078fc9` **PASS WITH FINDINGS** (X-1 High) → spec-reviewer on `0c31be8` **BLOCK** (X-1 partly fixed) → on `5d214be` **BLOCK** (one sentence) → on `b8601e4` **PASS**. Open: founder rows F-M4-1 to F-M4-14 (§15; BUILD builds the defaults), DC-M4-1 to 9, OPEN-M4-1 to 3, everything marked **[M3b]**. **Approved by the founder on 2026-12-22 in chat, on the lead's plain-language summary; the founder said that they had not read the spec.** Answered one by one: F-M4-1 (only blocked paste, synthetic input and text aimed at the grader raise the band before the study). The other rows are built with their defaults and stay open for a later change. The approval rests on the spec following `docs/plan.md`; every departure from it is named in §1.5 and in the founder rows.
