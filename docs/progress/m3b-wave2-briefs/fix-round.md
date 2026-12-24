# Wave 2 fix round (one writer per stream, tests first, one commit per point)

The rules of the two `common.md` files hold: own worktree and branch, no push, no database, no Docker, no full verify, at most one
test process at a time. Findings: `docs/progress/m3b-wave2-review-findings.md`. Rulings: `m3b-wave2-preflight.md`, W2-6 to W2-12.

## D4 (`m3b/d4-edge-link`; first merge `m3b/integration` into it)
Lent for this round: `session-core.ts`, `session-do.ts` (one read-only method), `lobby-core.ts`, `otp-core.ts`, with their tests.
1. **W2-6.** `SessionDO.withdrawal()`, read only: `{ running: boolean; at: string | null }`, `at` = the time of a withdrawal the
   session object holds (during the test or after its end). `GET /v1/portal/status` asks it when api's answer has
   `withdrawal: null`. `at` set: `progress: 'withdrawn'` and that time. `running`: a pending request of the lobby record is not
   shown, because it may still be answered `conflict`. Else W2-1 as built. A failed call is 503. No withdrawal beside a report
   date: `reportDueAt` is null whenever a withdrawal is answered.
2. **W2-7.** Revert `a6359c53` with `git revert`: on a dead link every refusal at verify is the link's own answer again.
3. **W2-8.** `accommodationsDeclared: true` with `flags: null`, and api's `next` is `photo`: answer `next: 'start'`.
4. **Two tries at once.** On `in_progress` the request is closed only by the try begun last **and** only when no other is out;
   else it is left to the alarm. Test: the newest hears `in_progress` first, the older one then `over` with api down.
5. **A reschedule while a withdrawal stands** answers 409 `withdrawn`, like every lobby route.
6. **Clearing flags** writes only when there is something to clear, and is a best effort on the link routes: its failure does not
   turn the answer of a revoked or blocked link into 503.
7. **Texts:** the comments that say "two portal routes" or "the only routes"; the reason why `expired` keeps the flags (W2-9).

## D5 (`m3b/d5-recruiter`; first merge `m3b/integration` into it)
Lent for this round: `services/api/src/modules/{report-integrity,accommodations}/**`, the named contract lines.
1. **The report page fails closed.** Result cards are drawn, and their calls start, only after the header has answered and says that
   nobody withdrew. Tests: header 503 with both cards ready; the header answering later; a later failure hides nothing.
2. **W2-10.** For a row with `withdrawnAt` the api sends `quality: { state: 'withheld', reason: 'withdrawn' }` in the results list
   and the review queue: no score, no cutoff mark. A row whose session or report cannot be read again is `unavailable`, never
   "not withdrawn".
3. **W2-11.** The integrity card of a test with spoken answers and no quality card is `{ state: 'not_ready', reason: 'voice_answers' }`,
   from `report-integrity`'s own read of `sections.format`; the page says "Integrity Signals are shown once Answer Quality is ready"
   and stops asking. Neither card reads the other (rule 1). Both states stay after M5 for older test versions (W2-14).
4. **W2-12.** `ExtraTimeRequestRow` loses `invitationId` (contract, api, tests).
5. **Move, resend, revoke:** read the withdrawal before the write.
6. **Keyboard:** after a 409 and after paging on `/accommodations`, focus goes to the message or the heading (`review/page-focus.ts`);
   one busy state per row; `answeredId` ends with its page; an invalid save in the item form moves focus to the first error.
7. **Tests that prove nothing:** the focus test asserts the cell itself; the notice link of the D1 editor gets a test.
8. **Import:** a voice row that also has options, a correct answer or a rubric names an error at that column.
9. **Voice note:** at most 50 voice questions in a test, because each counts twice (W0-13); say it in the editor and refuse there.
10. **Small:** `lang="hi"` on the options too; the header of `templates/routes.ts`; the `accommodations-unseen` check covers `review/` too.

11. **W2-13:** the screen is called "Candidate information and support", route `/settings/candidate-info`; every guard test goes back to what
    it was. 12. **W2-14:** no comment or text says that M5 removes `not_scored` or `not_ready`, or that a score will follow.

The lead changes the types in `e2e/support/report.ts` at the merge.

Report in at most 40 lines: tip; per point the commit and the test that failed before it; changed tests with the rule; counts;
what is not proved.
