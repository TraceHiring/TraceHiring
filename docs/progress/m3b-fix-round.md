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
| M3B-REV-8 | On the branch since the merge `8c3b981f`; **not run in a browser yet**; the lead has not read it, nor what the writer said of the three M2 screens | `4e5a68d1` |
| M3B-REV-9 | The three runs with broken rules (51489897762, 51489902269, 51489907030) failed as they should; the REVIEW chat judges them | |
| M3B-REV-10 | First run 51489893076 on the reviewed code: 30 minutes without Postgres passed; 20 minutes without a network stopped at its first check, because the test knew nothing of the buttons that M3b put beside the question. Corrected by exact names. **What comes after that check is not proved on M3b code** | `fecf405e` |
| M3B-REV-11 | **Open**: NVDA has its row (M8, founder 2026-12-24). The others of the review's row are missing in summary section 5 | |
| M3B-REV-12, 13, 24 | Fixed by a writer, merged; not reviewed | `c47e9c3f`, `3893e165`, `b15c2b3c` |
| M3B-REV-14 | Fixed as W2-2 says; ruled so by supervisor 2. The state of the session and of the invitation still tell an assigned reviewer (asked of the database: 6 of 6, 12 of 12): owner M6, summary section 5 | `53d3491b` |
| M3B-REV-15 | Fixed | `3c31d425` |
| M3B-REV-16 | The constraints of `extra_time_requests` and `withdrawal_requests` have cases. **Open**: `session_items_retake_of_fk`, the workspace keys, the reminder outbox, with the coverage list | `3c31d425`, `53d3491b` |
| M3B-REV-17 | With the second writer (branch `m3b/fix-tests`), not there yet. **Before the first staging deploy** | |
| M3B-REV-18 | Accepted by supervisor 2, summary section 5; owner M8 | |
| M3B-REV-19 | **Open**: summary section 8 | |
| M3B-REV-20 to 23, 25, 26, LAST-1 to 4, CONF-1, W3-LOW-1 | **Open**, see below | |
| FIX-5 (Medium, new) | Found with the red run 51501996298: a photo that was not saved was said above the visible part of the page. Fixed on the photo, notice and rules steps, and every error comes into view; seen in units, in a browser with the next CI run | this commit |
| The red run itself | `wrangler dev`, the local stack only, lost the browser's preflight on an idle connection that was just closing (known: cloudflare/workers-sdk 14641, 16741) and does not send it again. Patched here (`patches/`, `scripts/test/wrangler-dev-proxy.test.mjs`); no test waits longer or tries again | this commit |
| M2-48 | Done: the backfill, a policy without a grant, an insert column nobody names. `private.mirror_session` stays: no role may execute it, but 57 places of the D1 tests make their rows with it; owner M7 | `d9d5c862` |
| A-AUD-22, A-D1-14 with M1-38 | With the second writer, not there yet | |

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

**Still to come from the REVIEW chat:** which browser tests stay green although their rule is broken. Leave `m3b-*.spec.ts` alone until that message.

## The open Lows: what the lead found when reading the code (2026-12-24)
| Ref | Where, and how it can be fixed |
| --- | --- |
| REV-20 | `voice/uploader.ts`, `keep`: a failed `put` is not tried again. Keep a set of pieces that are only in memory, try them again when a piece is added or one is forgotten, and give `VoiceTakes` a way to ask for it. `Test.tsx`: `notSaving` and every `saving === 'saving'` have to ask it too |
| REV-21 | `App.tsx` calls `deps.deleteStaleStores()` at each load; both `sweep`s delete what is stamped more than 5 minutes ahead. Leave out the session of this tab (`loadSession()?.view.sessionId`) in the "ahead" case only, never for the 6 hours |
| REV-22 | `App.tsx`, `testBroken`: when `lastStream` is not on the device and has unsent edits, `useLeaveWarning` until it was carried |
| REV-23 | `status/copy.ts` `receipt.body` while the upload is `sending`; the rules' words about deletion; whether the nudge is read out |
| REV-25 | Edge: the upper bound of the 6 hours (`VOICE_GIVE_UP_MS`), the key at the end of the window, a session stored by M3a. Browser: the allow-list test |
| REV-26 | Spec row AT-M3b-01 and summary section 3 name the wrong file; cite a run of the final commit |
| LAST-1 | The login is new, so the old flow and its `lastStream` are gone. Rare (5 h). With REV-22 the browser asks before; the rest can be accepted |
| LAST-2 | `App.tsx`, `linkArrived`: ask `needed.some(isHurt)` again after `saveWords()`; treat `onDamaged.current === 'wait'` like a running test |
| LAST-3 | `Test.tsx`, `sectionEnded`: remember the focus with `focusPlaceIn` as a pause does; no "section closed" while the edge is still asked |
| LAST-4 | Errs on the safe side: accept |
| CONF-1 | `routes-portal.ts`, `storedNow`: with `progress` withdrawn and a withdrawal that api itself lists, api's list stands |
| W3-LOW-1 | An id that the page makes for each recording, sent with `voice.start` and repeated in the list (contracts, edge, uploader). It touches rule 8: with tests of both sides, or accept with an owner |

## What no second pair of eyes has seen yet
Everything after `d1c848e9`: `d0846c6b`, REV-3 to REV-7, 12 to 16, 24, the leftovers and the browser-test changes. A fresh spec and security review, and a database
review of the four migrations `20261224100000` to `20261224130000`, belong to step 5 of the supervisor's order.
