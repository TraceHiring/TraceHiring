# M3b FIX round (from 2026-12-24)

Kept by the lead. The findings are those of `docs/reviews/M3b.md` (branch `m3b/review`), and what the reviews of the fixes found. Every fix has a test that
failed first, and each part of it was undone once to see a test fail.

| Ref | State | Commit |
| --- | --- | --- |
| M3B-REV-1 (High) | Fixed; spec FIX-1 | `090d719d` |
| M3B-REV-2 (High), CONF-2 | Fixed; spec FIX-2, FIX-4 | `e520c9a2`, `d1c848e9`, and the commit that adds this file |
| M3B-REV-3 | Fixed, in the device check too; spec FIX-3 | `5f32418d` |
| M3B-REV-4 | Fixed | `99943a73` |
| M3B-REV-5 | Fixed; measured in Chromium at five sizes; `m3b-keyboard.spec.ts`; `m3b-undo/time-scrolls-away.patch` | `c7e6b27d` |
| M3B-REV-6 | Fixed | `4265d6a4` |
| M3B-REV-7 | Fixed, with a race in `scripts/test-concurrency-local.mjs` that failed before | `a215a7a3` |
| M3B-REV-8 | Merged and green in the browser since `f8064e12`. The three M2 screens (choose and move a time) are scanned **on answers made up in the browser**: that proves the screens, not the server; the real way is M8's, on staging (summary section 5) | `4e5a68d1` |
| M3B-REV-9 | Closed by the REVIEW chat: 22 of 23 broken rules are caught by a browser test for the right reason; the last one is a second guard that unit tests notice. Runs 51489897762, 51489902269, 51505011224, 51505015056, 51505018921, 51505023018, 51506635771 (in 51489907030 no M3b test had started) | |
| M3B-REV-10 | **Both gates passed on M3b code:** run 51505005136 on `fba3f648`, job `e2e-m3a-chaos`, 20 minutes without a network and 30 without Postgres (59 minutes). The run as a whole is red for the second unstable test below. Once more on the final commit | `fecf405e` |
| M3B-REV-11 | Done: NVDA (M8, founder 2026-12-24) and the others of the review's row, summary section 5 | this commit |
| M3B-REV-12, 13, 24 | Fixed. REV-24 had two leftovers, both real, and three smaller faults on the same page: fixed too | `c47e9c3f`, `3893e165`, `b15c2b3c`; `a06657d8`, `e7d0fc9e` |
| M3B-REV-14 | Fixed as W2-2 says; ruled so by supervisor 2. Closed for `consents` only: the state **and the time** (`sessions.withdrawn_at`) of the session, and the state of the invitation, still tell an assigned reviewer (asked of the database: 6 of 6, 12 of 12): owner M6, summary section 5 | `53d3491b` |
| M3B-REV-15 | Fixed; closed drives too, found by the database review of the fixes | `3c31d425`, `20261224140000` |
| M3B-REV-16 | Done: 28 more cases, each named constraint was dropped once and its cases failed; the coverage list is merged with it | `3c31d425`, `53d3491b`, `720b435f` |
| M3B-REV-17 | Done, in the files and not in `ci.yml`: the session pooler of staging drops the setting when it is given from outside. One line in each of the 14 M3b migrations, and `check-migrations.mjs` asks for it from there on | `9c46d894`, `3ffd7808` |
| M3B-REV-18 | Accepted by supervisor 2, summary section 5; owner M8 | |
| M3B-REV-19 | Done: summary section 8 | this commit |
| M3B-REV-20 | Fixed | `757cc0dc` |
| M3B-REV-21 | Fixed: the session of the tab stays whatever its stamp is ahead. It goes 6 h after that stamp by the clock of the device, so with a clock that was a day fast after about 30 h; it is sealed and shown to nobody | `04536ab8` |
| M3B-REV-22, LAST-2 | Fixed | `911fbbd3` |
| M3B-REV-23 | Fixed, on the status page too | `ad7e78c2` |
| LAST-3 | Fixed | `11aa04c4` |
| CONF-1 | Fixed, not by api's word alone: on hold api can know of a withdrawal before the list has reached it. Spec FIX-6 | `66a78d96` |
| M3B-REV-25 | Edge: the 6 hours from above, the key at the end of the window, a session stored by M3a's own code. Browser: the allow-list names every read and what an address may say; pieces after a take-over are counted 7 s later | `fe3a47a1`, and the commit that adds this line |
| M3B-REV-26 | Done; the run is replaced by the one of the final commit | `64c29ccc` |
| LAST-1, LAST-4, W3-LOW-1 | Accepted by supervisor 2, summary section 5 | |
| FIX-5 (Medium, new) | Found with the red run 51501996298: a photo that was not saved was said above the visible part of the page. Fixed on the photo, notice and rules steps, and every error comes into view; seen in units, in a browser (`candidate-ui.spec.ts`) with CI run 51507089319 | `517c6634` |
| The red run itself | `wrangler dev`, the local stack only, lost the browser's preflight on an idle connection that was just closing (known: cloudflare/workers-sdk 14641) and does not send it again. Patched here (`patches/`, `scripts/test/wrangler-dev-proxy.test.mjs`); no test waits longer or tries again | `feb9092e` |
| M3B-REV-27, the second unstable test, runs 51489893076 and 51505005136 | The withdrawal test cut the line after the number of the question and before the question (proved by the reviewer in both directions, 51509191444 and 51509195873); every start waits for the question now. The cause named in `9314cc5b` was wrong: its limit on closing does no harm | `86392ae0` |
| M3B-REV-28 (Medium) | Fixed, for the pictures of a question too; spec FIX-7. **Other places that load once:** the start of a section asks again by itself until it has an answer; the parts of a test are loaded again by themselves, help and the withdrawal dialog by their button; the status page, the notice and the times to choose from have "Try again", and no clock runs there | `64c29ccc` |
| M3B-REV-29 | Accepted by supervisor 2 with conditions, all met: spec FIX-8, a case in `spoken.test.tsx`, summary section 5 | `64c29ccc` |
| M2-48 | Done: the backfill, a policy without a grant, an insert column nobody names. `private.mirror_session` stays: no role may execute it, but 57 places of the D1 tests make their rows with it; owner M7 | `d9d5c862` |
| A-AUD-22, A-D1-14 with M1-38 | Done: the scanner knows the project's own secret shapes; CI uploads only browser reports that were read and found clean; a pin of the Playwright switch. The staging job: M8, R-41 | `9fb02432`, `ad0f587f`, `c6159fd1`, `cc0b600e`, `8146861d`, `0cc22dc4` |

**A wrong commit message:** `f8064e12` says "three leftovers go (M2-48)", which is the message of `d9d5c862`. It holds something else: the scan of axe starts at
the top of the page (`e2e/support/m3b.ts`), and the keyboard run makes the view small without the window (`e2e/tests/m3b-keyboard.spec.ts`), after CI run
51498915904 on `d0846c6b` had failed in these two. It was pushed before the lead saw it, and pushed history is not rewritten.

## Reviews of the two High fixes (`f4182342..d1c848e9`, 2026-12-24)
Two fresh Opus reviewers, spec and security: both **PASS WITH FINDINGS**, no Blocking or High. Linux CI 51494584196 on `d1c848e9`: all five jobs green,
60 browser tests passed.

| Ref | Finding | Outcome |
| --- | --- | --- |
| F1, SEC-3 | **Medium.** While the code of the status page loads, does not come or breaks, the page neither says that it must stay open nor asks | Fixed, one test of the three moments that failed first |
| F2 | Low. On hold the page spoke of the end of the test | Fixed: words of their own |
| F6, SEC-5 | Low. Three limits had no test | Three cases; each limit undone once |
| SEC-1, F5 | Low. Two sentences of FIX-1 said more than holds | Spec corrected |
| F3, F4, SEC-2, SEC-4 | Low. Rare orders in which something is shown late, or an answer is not whole | Accepted, named in FIX-1 and FIX-4 |

**Also:** the limit of a closed page is 2 minutes (founder, 2026-12-24). `integration.test.tsx` failed on this computer in one case, with and without that change:
its fake clock ran out while the code of the parts loaded in real time. It loads them first now.

**The REVIEW chat has confirmed** both High findings and CONF-2 on `f8064e12` ("Confirmation 1" in `docs/reviews/M3b.md`).

## Reviews of everything after `d1c848e9`
**Database** (fresh Opus reviewer, on `f374852d`): PASS WITH FINDINGS, four Lows. A pending request on a closed drive still brought a reminder (fixed, `20261224140000`); the end of a
link before a send, and a card below the cutoff, had no case (added); the row of REV-14 above did not name the time (corrected). It dropped 19 constraints one by one: each made its case fail.

**Spec** (fresh Opus reviewer, on `f374852d`): PASS WITH FINDINGS, one Medium, six Lows.

| Ref | Finding | Outcome |
| --- | --- | --- |
| SR-M-1 | **Medium.** After a withdrawal that nobody confirmed, a recording begun with "I'm ready" was not ended by the next press on "Withdraw" | Fixed as a rule (supervisor 2): from the first press on nothing records until the withdrawal is refused or taken back, also after a reload; spec FIX-3; `m3b-consent-gate.spec.ts` reads the tracks |
| SR-L-1 | A link opened beside "Try again" took the warning away while words were still only in memory; edits refused on that way were not counted | Fixed |
| SR-L-2 | The pictures of a question that is no longer on the page were asked for without end, and so were refused ones | Fixed |
| SR-L-3 to L-5 | Sentences in these notes, the summary and the handoff that said more, or less, than holds | Corrected |
| SR-L-6 | No browser had run the last commits yet | See the runs of the final commit |

**Security** (fresh Opus reviewer): the app, the edge and the recruiter part on `8ccd2dab`, then the scripts on `9c46d894`: both PASS WITH FINDINGS, no Blocking or High.

| Ref | Finding | Outcome |
| --- | --- | --- |
| SEC-1 | **Medium.** A refused second try of the dialog lifted the rule of FIX-3 although the first request was open | Fixed: only when no request is open |
| SEC-2 | **Medium.** The sound check of the device check did not follow FIX-3, and a camera prompt answered late started it | Fixed: the step goes as a whole; nothing starts behind the dialog |
| SEC-3, SEC-4 | Low. The start photo did not follow it either; a dead "Try again" at a refused microphone | Fixed |
| SCR-1 | **Medium.** The staging browser job ran on every manual start from a milestone branch, although its reports are not checked yet (R-41) | An input of its own, off by default |
| SCR-2 to SCR-6 | Low. Packings the report check did not know, a folder emptied once, shapes the scanner missed, ways around the lock rule, one more guard | Fixed |

**Confirming look** by the same reviewer at `6cedcb03`: SEC-1 to SEC-4 closed, nobody is locked out; three new Lows, all from "Withdraw" pressed while "Start test" is under way (CL-1 to CL-3): the answer
"the test runs" lifted the rule, a start that still waited for its code was sent afterwards, and a reload right after the start lost the rule. Fixed in `8301a5ee`.

**Last look** at the fixes of the scripts (`92e2f511`) and at `8301a5ee`: all closed, nothing blocks. Two more moments of the start, both Low (CL-4: a declaration under way that would have started the test;
CL-5: a press between the answer to the start and the first question), and one packing the report check did not know: fixed. Left as it is: the scanner does not see a pepper in a table cell or a pipe.
