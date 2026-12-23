# Rechecks: what M3b Waves 2 and 3 can still change

One list for M4 and M5. Pinned at `94e1f6e4`. **When M3b is reviewed:** for each row look at the merged code, write "same" or the new fact here, and correct the document named. About one hour; then DC-M4-8 and DC-M5-5 are closed.

**Before all rows, in the second pass: the reviewer looks at what they have not seen.** The seven fixes after the last pass (Q1 to Q7: `spec-sentences.md` in both folders, A5-8 and A5-35 in the M5 `spec-vs-code.md`) and the texts of the supervisor's last message (A5-35 with its conditions, the guard test of A4-36, row 18 of the M5 departures), and what came later: the founder's answers, the query keys of the item route (RC-22), and M6's lines A4-40, A5-34, A5-36.

**First, for all rows:** `git diff --stat 94e1f6e4 <reviewed tip> -- packages/shared supabase workers services apps scripts e2e`. Everything under `supabase/migrations` that is newer than `20261222150000` may hold a newer body of a function that the bridge, M4 or M5 derives again: run `git grep -nE "create (or replace )?function (private|public|integrity)\.(rule_table_valid|test_versions_ruleset_seed|ruleset_versions_guard|integrity_flags_guard|integrity_results_guard|integrity_cards_fill|integrity_cards_guard|integrity_timeline_guard|reports_set_once|media_link_grant|media_view_grant|quality_cards_fill|rubric_versions_guard|blueprint_valid|library_browse|results_page|resolve_invitation_by_hash|cand_lobby|seed_org|sweep_pending|sweep_mark|responses_guard|test_versions_guard|test_versions_snapshot_digest|sessions_guard|media_objects_guard|media_viewer_check|cand_status|consents_guard|quality_scores_pin_cutoff|grader_runs_guard|integrity_results_guard|session_items_guard|item_versions_guard|item_version_ready|import_item_batch|save_bank_draft|publish_source_v2|library_copy)" <tip> -- supabase/migrations`.

| # | What | Who changes it | Where it is used |
| --- | --- | --- | --- |
| RC-1 | Edge route list and `routes-{invite,portal,photo}` (`status` purpose, `GET /v1/portal/status`, `POST /v1/portal/withdraw`) | D4, Wave 2 | M4 S2: files it takes over; route inventory |
| RC-2 | Photo route refuses early under `cameraOff`; `refuseState` clears flags | D4 | A4-13; M4 S2 |
| RC-3 | Api routes added by Wave 2, if any | D4, D5 | bridge §8 lists |
| RC-4 | Report view: "Withdrawn by the candidate", "result not ready" for voice tests; the invitation lists show `withdrawnAt` too | D5 | bridge §3.4 (`Cards.tsx`), A5-3 |
| RC-5 | Voice editor: folder, form model, field names; import screen | D5 | A5-1, A5-13; M5 T4; M4 S6 (`authoring/SectionsEditor.tsx`, `editor-v2-model.ts`: typing) |
| RC-6 | Recruiter settings screens (`settings/notice/**`), new routes in `routes.tsx`, `api/endpoints.ts` | D5 | M4 S6 |
| RC-7 | `LobbyNext` in the app: `deviceCheck`, `rules`, `photo`, `start`; the flow machine | Wave 3 lead, D6 | M4 S5: the warm-up step and where it hangs |
| RC-8 | The app sends `DeviceCheckSummary` at the start; `monitoringLevel` in use | D7, lead | M4 S3, S5: sampling rate |
| RC-9 | Help panel: `help.close` on attach; where "I use assistive tools" and "turn the camera off" can be added | D6 | M4 S5; M4-29 |
| RC-10 | `nudge.tsx`, its counter while offline, its texts | D7 | M4 S5; A4-33 |
| RC-11 | `voice/{recorder,onset,playback,uploader,store}.ts`, `onsetMethod` | D7 | A4-10; follow-up recording in S5 |
| RC-12 | Copy catalog areas (`lobby/copy.ts`, `test/copy.ts`, `voice/copy.ts`, `status/copy.ts`) and `i18n/catalog.ts` | D6, D7, lead | M4 S5 adds `warmup/copy.ts`, `probe/copy.ts` |
| RC-13 | `candidate-guards.test.ts`, `security-hygiene.test.ts`: module lists after Wave 3 | lead | P10, P11; A4-26, A4-27 |
| RC-14 | Closed test page (W1-8): `boot.ts`, last-seen time | lead | the probe after a reload: the settle grant must survive it (M4 S2, S5) |
| RC-15 | `test/signals.ts` still the only signal source | D7 | M4 S3 replaces it |
| RC-16 | `e2e/playwright.config.ts`: project `m3b-media`, fake audio | lead, BUILD 5 | bridge §3.5; P12 |
| RC-17 | Status page and `cand_status` columns | D4, D6 | P6 |
| RC-18 | Contract flips still open: optional fields made required (`M3bView`, `M3bMirrorAlways`, `SessionStartAnswer`) | Wave 3 | P1; bridge §3.1 |
| RC-19 | `workers/jobs/src/{quality,mirror,integrity}`: fixes of the M3b review | FIX round | bridge §3.2 and its drafts; A5-6 |
| RC-20 | `AccommodationFlags` still three fields; the lobby record's shape | D4, D6 | A4-13 |
| RC-21 | Which tests exist: names in bridge §10 | all | bridge §10 |
| RC-22 | Voice retake, ruled W1-19 and W1-20, code on `84b5ec28` (`routes-session.ts:123-132`), last checks running, **recheck**: a retake is served only on request (`GET /v1/session/items/:pos?retake=1`; any other value of `retake` or `afterSeq`, or one of them twice, answers 400; an unknown query key is ignored, as since D1); a plain read never uses it up and answers the attempt the position is at; for `no_audio` and `corrupt` the offer ends once attempt 1 is complete; **after `interrupted` it stays, also when every piece has arrived**, because speaking time was lost (W1-13). `complete` means "every piece arrived", not "could speak to the end", so a session can hold two complete attempts. Pieces of attempt 1 named by its acknowledged manifest are still taken after attempt 2 was served, so attempt 1 can become complete **later** than attempt 2 | FIX round, D7 | M4 S2 (follow-up, A4-39); M5 T3 (choose after settle, A5-6). W1-19's text "the later one with any recording" does not count: M5-12 wins (supervisor) |
| RC-23 | New state `{ state: 'not_scored', reason: 'voice_answers' }` and `withdrawnAt` in `contracts-d1.ts`: result row, report header **and the invitation lists** | D5, Wave 2 | A5-3; M5 T4, M5 lead (contract) |
| RC-24 | When `interrupted` is set, and pieces taken after a suspension (RE-SPEC-4, RE-SPEC-5, open) | FIX round | `assessable` in M4 S2; M5 T3 |
| RC-25 | The exact lists that the bridge changes by name (`bridge/change_old_tests.py` stops when a text is gone) and the bodies `bridge/assemble.py` derives | FIX round, Wave 2 | run both scripts on the reviewed tip, then the whole pgTAP set |
