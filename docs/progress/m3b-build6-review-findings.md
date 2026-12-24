# M3b test phase (BUILD 6): review findings

Kept by the lead. Two fresh Opus reviewers, 2026-12-24, read `m3b/parts` (`3005851d`) and every product fix of the night (`926f2d71..1869680a`). No finding
here says how to break something. SPEC and SEC are the two reviews; both counted from 1.

**Verdicts:** security PASS for both parts (2 Medium, 3 Low); spec NOT YET for both (2 High, 5 Medium, the rest Low). No violation of rules 1 to 9.
In all, the reviewers undid 20 fixes and protections for real; a test failed each time but for two (SEC-A-3 and the crash path's microphone).

| Ref | Finding | Outcome |
| --- | --- | --- |
| SPEC-B-1, SEC-B-1 | **High.** The clock fix asked the edge before the submit, but ended a running recording before that: after a jump of the device's clock an answer was cut off for good | Fixed on `m3b/parts` (`b2aef2c1`), confirmed by both reviewers |
| SPEC-A-1 | **High**, older. When the voice code arrives late after a reload, the recordings on the device are never sent, and the receipt does not say so | Fixed on `m3b/parts` (`b2aef2c1`), confirmed by both reviewers |
| SPEC-B-2, B-3 | **Medium.** Section end, preparation, recording limit and the recording clock follow the device's clock between two answers of the edge | Fixed on `m3b/parts` (`b2aef2c1`), confirmed by both reviewers |
| SPEC-A-2 | **Medium.** After a failed part, opening the link in the same tab does nothing, although the text says so | Fixed on `m3b/parts` (`b2aef2c1`), confirmed by both reviewers |
| SEC-A-1 | **Medium.** After an error in the test screen, words that were only in memory are dropped and nobody is told | Fixed on `m3b/parts` (`b2aef2c1`), confirmed by both reviewers |
| SPEC-B-4 | **Medium.** "Finish this section", "Yes" still loses the focus | Fixed on `m3b/parts` (`b2aef2c1`), confirmed by both reviewers |
| SPEC-B-5, B-6, SEC-B-2 | **Medium** and Low. The status page can still say that nothing is stored, or that a test is open, when it cannot know | Fixed (`2ae4425c`, `dc7e6c1a`); confirmed: PASS, nine rules undone and nine tests failed |
| SPEC-A-3, A-4, SEC-A-2, A-3 | Low. The order of loading after a reload, words, recordings after a withdrawal, a guard that proves less than before | Fixed on `m3b/parts` (`b2aef2c1`), confirmed by both reviewers |
| CONF-1 | Low, new. After a withdrawal during the test with nothing stored, the status page promises a list until the deletion has begun (`routes-portal.ts:94`) | Open: M3b FIX, or M7 with the deletion |
| CONF-2 | Low, older. On hold, while recordings may still arrive, the list can say "No spoken answer" for one that is on its way (`routes-portal.ts:91`) | Fixed `d1c848e9` (`m3b-fix-round.md`) |

**Confirming check of `b2aef2c1`, 2026-12-24: both PASS.** Every old finding fixed; the fixes undone again, a test failed each time but for the two gaps of SEC-N-4.

| Ref | Finding | Outcome |
| --- | --- | --- |
| SPEC-N-1 | **Medium.** A section at 00:00 stays open for typing until the edge answers | Fixed `c1495faa` |
| SPEC-N-2 | **Medium.** A device that slept during the preparation records within 3 s of waking, without the lead-in | Fixed `e8b0a27a` |
| SPEC-N-3, SEC-N-1, N-2 | **Medium**, Low. During a test an invitation link reloads the page although only a part that is not needed failed; the way it does so leaves traces it should not | Fixed `3e68f647` |
| SEC-N-3, N-4, SPEC-N-4 | Low. A refused start while the voice code is missing; two missing tests; the timer after a sleep without a line | Fixed `a1fbe61f`, `5ca89d40`, `d02cfd47`; the timer (SPEC-N-4) is accepted: without a line a sleep and a changed clock look the same, and the first answer corrects it |
| LAST-1 | Low, by reading. After a crash of the test screen and with an expired login, words that were only in memory are dropped without a word: they are matched to the token, not to the session | Open: M3b FIX |
| LAST-2 | Low. `App.tsx`, `linkArrived`: after the wait of up to 5 s it does not look again whether a needed part is still hurt; and while "Try again" restores a test, a link still reloads the page | Open: M3b FIX, first of the Lows |
| LAST-3 | Low. A section that locks and opens again takes the focus of whoever types; "section closed" can stand on the page while the microphone records its last seconds | Open: M3b FIX |
| LAST-4 | Low. With a full store, words that came back can still be counted as lost: errs on the safe side | Open: M3b FIX |
| LAST-5 | WebKit is not measured: the link that loads the page anew, and repeated loads of a part | The iPhone check of M8 |
| Note | Without an answer from the edge the microphone runs at most 30 s past the deadline; the edge takes 60 s | Accepted |

**Last look at the six commits of `m3b/parts-last`, by reading:** PASS, LAST-2 to LAST-5.

Not reviewed: the browser specs in depth, pgTAP and the migration `20261223120000` on a database (CI runs both), the coverage branch.
