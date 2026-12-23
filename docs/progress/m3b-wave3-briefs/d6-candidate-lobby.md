# D6: candidate lobby, help, status (branch `m3b/d6-lobby`, Opus, no database)

Read `docs/progress/m3b-wave1-briefs/common.md`, `m3b-wave2-briefs/common.md` and `m3b-wave3-preflight.md` first, then spec §1.9, §1.10, B-1 to
B-11, B-22, B-25, B-27 to B-29, B-32, B-33, B-43, §3.1 to §3.3, §3.6, §4.1, §4.2, §4.5 to §4.7, §9 (E1, E12 to E22, E25), §11.

## Files
Yours: `apps/candidate/src/{steps,lobby,status,help,schedule,reschedule,photo}/**`, `i18n/**` but `catalog.ts`. Not yours: `App.tsx`,
`flow.ts`, `api.ts`, `boot.ts`, `session-store.ts`, `ui.tsx`, `copy.ts`, `media/**`, the guard tests (lead); `test`, `voice`, `practice`,
`device-check`, `buffer` (D7). Dependencies stay as they are.

## Build, a commit each
1. **Age** (§4.1, F-M3b-11): two equal buttons; a "No" is confirmed once with the question and nothing else; nothing sent or logged before.
2. **Consent** (§4.2, B-3, B-4): the server's text cut into the cards by the renderer's markers, the full notice as a disclosure, one
   checkbox; the hash that goes back is the server's. Both languages; a change of language reads the notice again; 409 as in the pre-flight.
3. **Rules and accommodations** (§3.3, B-7 to B-11): the rules; four checkboxes; extra time with the automatic maximum of this employer;
   "Ask the employer" or "Start now"; the waiting screen with "Start now" and, for a drive, the move. One `declarationId` per page visit,
   kept through a retry. The answered flags act before the next screen. Nothing is stored before the candidate chose (E13).
4. **Photo:** the skip reason `declined` under `cameraOff`, and no camera call at all.
5. **Help panel** (B-25): one place, same order, questions in both languages, the employer's contacts after the code, Trace's line from
   config, `https://wa.me/<digits>` with nothing added. Escape closes it, focus goes back.
6. **Withdraw** (B-27): only after the consent; Cancel has the focus; a checkbox; the literal in the body; no other way to trigger it.
   Offline it is tried again only while the dialog is open (E17). Success and `pending` have their own sentence.
7. **Status page** (B-29, §4.5): code with purpose `status`, then the facts of `PortalStatusRes`, media included; W2-6, W2-7.
8. **Receipt** (B-28): time in IST, reference, state of the voice upload, "Check your status with the same link".
9. **Copy** in `lobby/copy.ts`, `status/copy.ts`, `help/copy.ts`: every text in English and Hindi, `review: 'pending'`.

## Tests that must exist
`steps/AgeStep.test.tsx`, `steps/SubmittedStep.test.tsx`, `lobby/{consent,rules,extra-time}.test.tsx`, `help/{help,withdraw}.test.tsx`,
`help/withdraw-cleanup.test.ts`, `status/status.test.tsx`; AT-M3b-05, 13, 14 (app half), 33, 35, 36 (app half), 37 (screens). Every
screen in both languages: names, focus, errors linked to fields, no banned word, no word about a result, nothing that hints at
an outcome of the age question.
