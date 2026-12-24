# D5: recruiter (branch `m3b/d5-recruiter`, no database)

Read `docs/progress/m3b-wave1-briefs/common.md` and `common.md` next to this file first (their rules hold), then spec §1.9 (F-M3b-2, F-M3b-13),
W0-19, W0-23, B-11, B-15, B-25, B-27, B-31, B-41, §2, §3.5, §7.1 (recruiter api), §9 (E16, E25), AT-M3b-29, 30, rulings W1-1, W1-6 and
W1-12, and `docs/progress/m3b-wave2-preflight.md`. Rules 1, 2, 5 and 6 of `CLAUDE.md` decide every doubt.

## Files
Yours: `apps/recruiter/src/**`, and `services/api/src/modules/{reports,report-quality}/**`; for W2-5 also the invitation
lists in `services/api/src/modules/{invitations,drives}/**` and their row in `contracts-d1.ts` and `contracts-m2.ts`.
Lent by the lead, in one commit of their own: `packages/shared/src/contracts-d1.ts` and its test, the additions of point 4 only.
Not yours: everything else, `services/api/src/modules/{accommodations,org-policies,bank}` (built, use them), migrations, `workers/**`.
No new dependency. Reuse `common/`, `usePager`, `useResource`, `PagerControls` and the existing form patterns.

## Build, a commit each
1. **Endpoints** in `api/endpoints.ts`, with tests like their neighbours: the extra-time list (status, cursor), the grant
   (`ExtraTimeGrantReq` → `ExtraTimeGrantRes`), policies GET and PUT. Schemas from `@trace/shared/contracts/m3b`.
2. **`/accommodations`** (W1-6, the reminder email links here), staff only, in the nav as "Extra time requests". Waiting requests
   first, soonest due first as the api pages them. A row: the asked percentage, the automatic amount, when it was asked, when it is due (IST).
   Two buttons of equal weight: "Approve +50 %" and "Give the automatic +25 %"; the second never says "reject". Say on the page: with no
   decision only the automatic amount is given. The answer replaces the row; 409 → "This request was already decided or has ended",
   and the list reloads. No name, contact, reason or kind: the api sends none, and the page does not link to a candidate.
3. **`/settings/candidate-info`** ("Candidate information and support", W2-13): staff read, owners and admins edit (`isAdmin` is admin only: add what
   you need). Fields of `OrgPoliciesUpdateReq`, checked with that schema, errors at the field; empty text becomes null. `version` goes
   back as read; 409 → keep what was typed, say that somebody else changed it, offer to reload. Say what a missing grievance contact
   means. The `notice_contact_missing` refusal on publishing links here.
4. **A result that will not come (W1-1, W1-12, B-27).** Today the results list and the report say "Scoring..." for ever. Contract:
   `ResultRow` and `ReportMetaResponse.report` gain `withdrawnAt: time().nullable()`; the two quality unions gain
   `{ state: 'not_scored', reason: 'voice_answers' }`. api: `withdrawnAt` from `withdrawal_requests.requested_at` by `invitation_id`,
   read as the caller (RLS shows it to staff only; a reviewer gets null); `not_scored` when there is no card and the test version
   has a section of format `voice`. `report-quality` keeps its own reads and imports nothing neutral (rule 1), and nothing here reads
   an integrity table. Order and cursor of the list do not change. Screens: "Withdrawn by the candidate" with the time, in plain
   text, in the list and at the top of the report, never a rejection and never next to a cutoff mark; no polling then. "Not ready:
   this test has spoken answers, which cannot be scored yet". The state stays after M5 for older test versions, and the text promises no later score (W2-14).
   Both are neutral states of the row (rules 1 and 2): no score, no integrity word, and never a reason, filter or input for a bulk
   action. A candidate who withdrew in the lobby, during the test or on hold has no report row, and an `expired` or `revoked`
   invitation keeps its status: both invitation lists take `withdrawnAt` from `withdrawal_requests` too (W2-5), with label and time. List the final names of point 4 in your report.
5. **Voice questions (B-15, B-41).** `item-form.ts`, `ItemFormView.tsx`, `ItemRoute`: format Voice with preparation 0 to 120 s
   (30) and answer 15 to 300 s (90) from `VOICE_ITEM_LIMITS`; question language English or Hindi for every format. Import: the three
   new columns and their error names. Pools and the section editor offer voice; a voice section always draws from a pool.
   `FromTemplate`: the BPO Voice template now has its voice section; typing is still left out.
6. **Accommodations stay unseen.** The report and the results show nothing about an accommodation, extra time or a skipped photo's
   cause (W0-19; the two together would point to "no camera"). A test pins it.

## Tests that must exist
`accommodations/requests.test.tsx`, `settings/notice/notice-settings.test.tsx`, `bank/voice/voice-item.test.tsx`; the results list
and report in each state of point 4, with a withdrawn candidate whose score exists; the api's `reports` and `report-quality` tests, both
`rule1-separation` tests extended; the guard tests (`d1-guards`, `m1-guards`, `m2-guards`, `recruiter-guards`, `source-guards`)
cover the new screens. Every new control works by keyboard and has a name; an error is linked to its field.
