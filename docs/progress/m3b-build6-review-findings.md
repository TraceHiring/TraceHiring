# M3b test phase (BUILD 6): review findings

Kept by the lead. Two fresh Opus reviewers, 2026-12-24, read `m3b/parts` (`3005851d`) and every product fix of the night (`926f2d71..1869680a`). No finding
here says how to break something. SPEC and SEC are the two reviews; both counted from 1.

**Verdicts:** security PASS for both parts (2 Medium, 3 Low); spec NOT YET for both (2 High, 5 Medium, the rest Low). No violation of rules 1 to 9.
In all, the reviewers undid 20 fixes and protections for real; a test failed each time but for two (SEC-A-3 and the crash path's microphone).

| Ref | Finding | Outcome |
| --- | --- | --- |
| SPEC-B-1, SEC-B-1 | **High.** The clock fix asked the edge before the submit, but ended a running recording before that: after a jump of the device's clock an answer was cut off for good | Fix round, `m3b/parts` |
| SPEC-A-1 | **High**, older. When the voice code arrives late after a reload, the recordings on the device are never sent, and the receipt does not say so | Fix round, `m3b/parts` |
| SPEC-B-2, B-3 | **Medium.** Section end, preparation, recording limit and the recording clock follow the device's clock between two answers of the edge | Fix round, `m3b/parts` |
| SPEC-A-2 | **Medium.** After a failed part, opening the link in the same tab does nothing, although the text says so | Fix round, `m3b/parts` |
| SEC-A-1 | **Medium.** After an error in the test screen, words that were only in memory are dropped and nobody is told | Fix round, `m3b/parts` |
| SPEC-B-4 | **Medium.** "Finish this section", "Yes" still loses the focus | Fix round, `m3b/parts` |
| SPEC-B-5, B-6, SEC-B-2 | **Medium** and Low. The status page can still say that nothing is stored, or that a test is open, when it cannot know | Fixed (`2ae4425c`, `dc7e6c1a`); confirmed: PASS, nine rules undone and nine tests failed |
| SPEC-A-3, A-4, SEC-A-2, A-3 | Low. The order of loading after a reload, words, recordings after a withdrawal, a guard that proves less than before | Fix round, `m3b/parts` |
| CONF-1 | Low, new. After a withdrawal during the test with nothing stored, the status page promises a list until the deletion has begun (`routes-portal.ts:94`) | Open: M3b FIX, or M7 with the deletion |
| CONF-2 | Low, older. On hold, while recordings may still arrive, the list can say "No spoken answer" for one that is on its way (`routes-portal.ts:91`) | Open: M3b FIX |

Not reviewed: the browser specs in depth, pgTAP and the migration `20261223120000` on a database (CI runs both), the coverage branch.
