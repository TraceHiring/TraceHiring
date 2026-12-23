# M3b Wave 3: review findings

Kept by the lead. No finding here says how to break something; details are in the shared notes when they matter.

## The lead's part, L0 to L7 (`b7abe8b2..32df2468`)
First reviews by fresh Opus reviewers, 2026-12-23. Security: PASS WITH FINDINGS (6 Medium, 5 Low), no violation of rules 1 to 9.
| Ref | Finding | Outcome |
| --- | --- | --- |
| W3-SEC-1 | **Medium.** A 503 at a withdrawal was worded "your request is kept", also when it had never arrived | Fixed: one outcome, `unconfirmed`; the table of the pre-flight is corrected |
| W3-SEC-2 | **Medium.** After some withdrawals (on hold, a reload, another link meanwhile) this device kept the encrypted store of the session until the purge | Fixed: the flow remembers its session, and both stores of it go. Left: a start that answers `withdrawn` without a session id (the purge) |
| W3-SEC-3 | **Medium.** The consent proof outlived the test at the receipt, on hold and at other ends | Fixed: it ends with the session, and every track with it |
| W3-SEC-4 | **Medium.** The tab's storage would have held the notes and the accommodation of a view in clear | Fixed: left out, with a test |
| W3-SEC-5 | **Medium.** Several ways to write forbidden code passed the guards | Fixed: other spellings, computed imports, speech recognition, the exports of the proof module, a list of the voice files that practice may use. What a text check cannot see is a test in the brief of D6 or D7 |
| W3-SEC-6 | **Medium.** A candidate with a standing withdrawal got a general error when asking for a code | Fixed: the withdrawn screen, also for a new time |
| W3-SEC-7 | Low. A late answer replaced the withdrawn screen | Fixed: that screen is final, and an answer to a step that was left does nothing |
| W3-SEC-8 | Low. The dialog and the help panel opened by themselves on a second visit of a screen | Fixed |
| W3-SEC-9 | Low. The strict check of an answer let names through that every object has | Fixed |
| W3-SEC-10 | Low. An accommodation without a camera was enforced by each screen, not by the gate | Fixed: `switchCameraOff` in the gate |
| W3-SEC-11 | Low. The status page got the whole client | Fixed: four calls |

