# D3: jobs (branch `m3b/d3-jobs`, scratch server `jobs`)

Read `common.md` first. You merge first, so the jobs understand the new messages before the edge sends any.

## Files
Yours: `workers/jobs/src/{mirror,sweep,quality,integrity,scheduler,messaging,extra-time-sla}/**`, `workers/jobs/db-test/**`.
Not yours: `workers/jobs/src/queue/**`, `src/index.ts`, `wrangler.jsonc` (the lead has wired the `withdrawn` stage, the cron task
`extraTimeSla`, the database stage `extra_time` and `RECRUITER_APP_ORIGIN`; your code fills the stubs behind them).

## Build
1. **Mirror (§3.4, W0-20, W0-10).** Every message: `extraTimeSeconds`, `accommodationApplied`, `device` into `sessions`
   (`extra_time_seconds` is immutable from INSERT, so the first progress message must already carry it). `served[]` with `attempt`
   and `retakeOf`; `voice[]` into `session_items` and `media_objects`; `diary[]`; `nudges[]`. `suspend` and `tail` messages carry
   `served[]` and `voice[]` too. Positions: use `servedRowsOf` and `voiceObjectKey` of `@trace/shared`; the wire counts over the
   whole test, `session_items.position` inside the section's draw. All inserts `on conflict do nothing`.
2. **Withdrawal (§3.6, W0-24, pre-flight §4).** The `session_withdrawn` message: session row, then the withdrawal request, then the
   `withdrawn` consent, in one transaction, and no quality or integrity stage. A final message with `withdrawnAfterEndAt`: the
   request, then the consent, in the transaction that writes the final row. The session row always goes in before the request,
   because the database derives the stage from it. **An ended session whose invitation is `expired`, `revoked` or `withdrawn` and
   that has a withdrawal request:** store session, request and consent, skip the invitation's status update, start no result
   (today `mirror/handler.ts` drops `expired` as dead and `writes.ts` raises, which rolls the session back too).
   `mirror/progress.ts` treats a `withdrawn` invitation as a no-op, like `submitted`.
3. **Scoring workers.** Both ask `private.session_withdrawn(org, session)` **before** they load an answer and end without a result.
   `EvidenceEventLine` becomes its V3 at `integrity/load.ts`, else one diary entry fails the whole session. The integrity input
   ignores `nudge.*`, `diary.entry` and `voice.*`; a `fullscreen_exit` followed by `nudge.corrected`, and up to 10 minutes of
   `tab_hidden` inside help windows, count as nothing (B-39). That is `d1-input-v2` in `integrity.results.input_version` (W1-3); a
   re-run of a `d1-input-v1` result gives the same band as before (rule 3).
4. **Quality (W1-1).** A test with a voice section ends the stage with a reason code and writes no card, score or grader run; the
   scratchpad never reaches the grader input (AT-M3b-32). Accept package version 3 where `quality/store.ts` compares versions.
5. **Extra-time job (§3.5, W0-4, W1-2)** in `extra-time-sla/`: `extraTimeSlaFor(env)` keeps its signature. Each tick, on the
   `extra_time` stage: `private.extra_time_sla(limit)`; then `private.extra_time_reminders(limit)`, one email per claimed row through
   `Messaging` with purpose `extra_time_reminder`, key `<request_id>:extra_time_reminder:<user_id>`, no `outboundMessageId`; then
   `private.extra_time_reminder_result`. The two parts run independently and the tick fails if either did. Never hold the claim's
   transaction open while sending. Without a configured provider the claim is released as not sent. The text says that a request
   waits, until when (IST), that without a decision only the automatic amount is granted, and links to
   `${RECRUITER_APP_ORIGIN}/accommodations`: no candidate, no percentage. Origin rule as `candidateOriginOf` in `messaging/wiring.ts`.
6. **Messages.** `messaging/{store,render}.ts` learn `extra_time` (no link, like a reminder; the database plans these rows
   already). `starts_at_ist` and `deadline_ist` still render in English inside a Hindi email: render them in the template's language.
7. **Sweep.** The added wait for the settle window and extra time is in `private.sweep_pending`; check that `sweep/` passes the
   withdrawn state on, and that a session that needs no result never comes back.

## Tests that must exist
`mirror/{progress-extra-time,suspend-voice,diary,withdrawn}.test.ts`, `integrity/nudges-context.test.ts`,
`quality/{scratch-ignored,voice-pending}.test.ts`, `extra-time-sla/sla.test.ts` (the times of AT-M3b-08), a db-test through the real
statements for each of the three invitation states of point 2 and for a voice session with a retake, `mirror/log-hygiene.test.ts`
extended. Fake databases do not prove SQL: every new statement runs in a db-test at least once. Run them with
`JOBS_TEST_DB_URL` set to your scratch server's loopback address (the lead gives it to you); never against the shared stack.
