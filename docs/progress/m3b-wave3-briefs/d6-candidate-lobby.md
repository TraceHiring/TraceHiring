# D6: candidate lobby, help, status (branch `m3b/d6-lobby`, Opus, no database)

Read `common.md` next to this file first, then spec §1.9, §1.10, B-1 to B-11, B-22, B-25, B-27 to B-29, B-32, B-33, B-43, §3.1 to §3.3, §3.6, §4.1,
§4.2, §4.5 to §4.7, §9 (E1, E12 to E22, E25), §11.

## Files
Yours: `apps/candidate/src/{steps,lobby,status,help,schedule,reschedule,photo}/**`. Not yours: every file directly in `src/`, `i18n/**`, `media/**`,
the guard tests (lead); `test`, `voice`, `practice`, `device-check`, `buffer` (D7). Dependencies stay as they are.

## Props that are fixed (the stubs show them; the files are yours)
- `RulesStep { declare, lobby, schedule, onDeclare(body), onStart() }`. `declare`: rules, accommodations, extra time, one `onDeclare`. With `no_camera` and
  nothing to wait for, the same press starts the test (the app does it), so the button then says "Start test" and asks for nothing else.
  Not `declare`: rules and "Start test". Both calls answer `Problem | null`.
- `ExtraTimeStep { extraTime, automaticPct, endsAt, schedule, onStartNow(), onManage }`: when `endsAt` comes before `decisionDueAt`, say that the link ends before
  the employer has to answer (E15). `lobby/ExtraTimeNote.tsx` tells the answer before the start; keep it on both start screens. `PhotoStep { …, schedule, onStart(photo), refuse }`: the timer starts with
  its last button, never with the photo.
- `StatusPage { api, linkToken, withdraw, onBack, onBlocked, onWithdrawal(send), onWithdraw(), onSupport }`: its own code form with purpose `status`; the portal
  token lives inside this component. After the login `onWithdrawal(() => api.portalWithdraw(token))` when `withdrawal` is null, else
  `onWithdrawal(null)`, and null again as soon as the login ends; `onWithdraw()` opens the app's dialog; with `withdraw: true` do that as soon as it is possible.
- `HelpPanel { where, support, withdraw, onClose }`: `withdraw` is null (not offered), `{ from: 'here', open }` or `{ from: 'link' }` (the page has no link: say
  "open your invitation link again to withdraw"). The header has the button and takes the focus back.
- `WithdrawDialog { send(), onClose, onNewCode }`: words for every `WithdrawOutcome` of `withdraw.ts`. `unconfirmed`: "We could not confirm it yet. Keep this
  page open, we are asking again"; never "kept", never "it did not work". `running` also comes to a
  candidate who stands at "Start test" of the running test, so: "Your test has started. Open the test and withdraw there: Help, at the top". `send` is called by the click on "Withdraw", and again only by the tries that this click started; they end when the dialog closes or
  goes. Tests: mounting, unmounting, Escape, Cancel, a hidden page and a second click send nothing more. After `done` the app has left the step.
- `SubmittedStep { receipt, unsaved, upload, onStatus }`, `WithdrawnStep`, `SuspendedStep`, `UnavailableStep`, `ScheduleStep`, `BlockedStep`: `onStatus` and `onPractice` as they
  stand. `ConsentStep` reads the notice in the page's language, sends `language: notice.language`, and reads it again after 409.

## Built for you
- `splitNotice` of `@trace/shared/notice-v2` cuts the server's text into the cards; the guard allows it in `steps/ConsentStep.tsx` and `lobby/NoticeCards.tsx`. A test
  pinned to a notice of version 1 still sends an English text without markers, on which it throws: then show the whole text as today, with a test.
- The texts of `steps/`, `lobby/` and `photo/` go into `lobby/copy.ts`, those of `schedule/` and `reschedule/` into `schedule/copy.ts`; `status/` and `help/` have their own.
- The screens in place show the extra-time answer and E15 already; keep that when you rebuild them.
- Dates are in English only today (`schedule/time.tsx`): word them in Hindi too, Western digits.
- One test the lead could not write: `no_camera` without "Ask the employer" asks for full screen at the press, with it not (through the real `App`).
- `Problem` `notReady` is E25. `TRACE_SUPPORT` in `config.ts` is
  Trace's address or null.
- The Hindi word for withdrawing is the notice's: सहमति वापस लेना. Use no other.
- A literal `href="https://…"` fails the hygiene guard; build the address from the digits.

## Build, a commit each
1. **Age** (§4.1, F-M3b-11): two equal buttons; a "No" is confirmed once with the question and nothing else; nothing sent or logged before. The
   texts are in `lobby/copy.ts` already.
2. **Consent** (§4.2, B-3, B-4): the server's text cut into the cards by the renderer's markers, the full notice as a disclosure, one
   checkbox; the hash that goes back is the server's. Both languages; a change of language reads the notice again and empties the box. E25.
   Keep `data-testid="notice-text"` around the server's text: with the cards it must still hold every character of it.
3. **Rules and accommodations** (§3.3, B-7 to B-11): four checkboxes; extra time with the automatic maximum of this employer; "Ask the employer" or
   "Start now"; the waiting screen, for a drive the move, and E15. One `declarationId` per page visit. Nothing is stored before the
   candidate chose (E13). The rules text names what M3b records (help, diary, notes, spoken answers).
4. **Photo:** both languages; no camera without the button.
5. **Help panel** (B-25): same order everywhere, questions in both languages, the employer's contacts after the code, Trace's line from
   config (hidden while unset), `https://wa.me/<digits>` with nothing added, in a new tab with `rel="noopener noreferrer"`. The support address
   is any text up to 254 characters: encode it in `mailto:`. Escape closes it.
6. **Withdraw** (B-27): Cancel has the focus; a checkbox; "Withdraw" stays off without it; the focus stays inside; Escape is Cancel. No other way to
   trigger `send`.
7. **Status page** (B-29, §4.5): the facts of `PortalStatusRes`, media included; W2-6, W2-7, W2-15 and the table in the pre-flight. A refusal without a
   consent is worded kindly and says nothing about why. The page is mounted anew for a new code (`key`), so keep no login outside it.
8. **Receipt** (B-28): time in IST, reference, state of the voice upload, "Check your status with the same link".
9. Schedule and reschedule in both languages.

## Tests that must exist
`steps/AgeStep.test.tsx`, `steps/SubmittedStep.test.tsx`, `lobby/{consent,rules,extra-time}.test.tsx`, `help/{help,withdraw}.test.tsx`, `help/withdraw-cleanup.test.ts`,
`status/status.test.tsx`; AT-M3b-05, 13, 14 (app half), 33, 35, 36 (app half), 37 (screens). Every screen in both languages: names, focus,
errors linked to fields, no banned word, no word about a result, nothing that hints at an outcome of the age question.
