# M3b Wave 2: review findings

Kept by the lead. First reviews by fresh Opus reviewers on 2026-12-23. No Blocking finding, no violation of rules 1 to 9.

## D4 edge link, portal, photo (`a6359c53`): security PASS WITH FINDINGS (2 Medium, 6 Low), spec PASS WITH FINDINGS (2 Medium, 5 Low)
Each of the eight points was undone and a test failed each time (30 undos). The three changed cases "gets no OTP" are not weaker: they list the exact object calls instead of "none" (D1-SEC-6, W0-27).
| Ref | Finding | Outcome |
| --- | --- | --- |
| D4-SEC-1 | **Medium.** The status page can show a withdrawal that a running test then answers with `conflict` | Fixed: `11154ce9` (W2-6) |
| D4-SEC-2, D4-SPEC-4 | **Medium.** It can also miss one that the session object holds, until the last message lands | Fixed: `11154ce9` (W2-6) |
| D4-SPEC-1, D4-SEC-6, D4-SPEC-3 | **Medium.** A status code typed late or twice reads as the end of the link; the partial help for a mistyped one has no ruling | Fixed: `37938330` (W2-7); the words are D6's |
| D4-SPEC-2 | **Medium.** The reason for keeping the flags on `expired` does not hold for the link routes | Fixed: `cf9db0d2` (W2-9): they stay, the reason is corrected |
| D4-SEC-3 | Low. Flags null after a start whose confirmation failed: an app could read that as "no accommodation" | Fixed: `a090bbae` (W2-8); a rule for Wave 3 |
| D4-SEC-4 | Low. A report date next to a withdrawal | Fixed: `11154ce9` |
| D4-SEC-5 | Low. A dead link with a consent can ask for codes without an end, 3 in 10 minutes, as a live one can today | Accepted: a cap would also stop an honest withdrawal. Owner M8: an alert on many codes for one invitation |
| D4-SEC-7 | Low. One order of two withdrawals at once is left open | Fixed: `aa9c75c7`, one more order included |
| D4-SEC-8 | Low. A reschedule passes while a withdrawal waits | Fixed: `687bc6b4` |
| D4-SPEC-5 | Low. Clearing flags writes a record nobody needs, and its failure hides the right screen | Fixed: `2f45e02f` |
| D4-SPEC-6 | Low. Nobody derives `next: 'deviceCheck'` yet (B-43) | Lead, with the candidate files of Wave 3 |
| D4-SPEC-7 | Low. Old texts, AT-M3b-37, ADR-030 | Fixed: `cf9db0d2`; spec and ADR-030 by the lead |

Merged with its fix round in `5b303fc3`. Added by the lead (supervisor's rule): a page is told `conflict` only when its request was really closed; while one stands, the answer is `unavailable`, so nobody is withdrawn after being told that nothing was.

## D5 recruiter (`df5e52ff`): security PASS WITH FINDINGS (1 Medium, 3 Low), spec PASS WITH FINDINGS (1 High, 5 Medium, 7 Low)
39 things were undone, 37 were caught. Every column the new reads select is granted to `authenticated` (read against the migrations).
| Ref | Finding | Outcome |
| --- | --- | --- |
| D5-SPEC-1 | **High.** The new navigation title contains a word that the D1 browser test refuses, so `e2e-local` would turn red | Fixed: `b413befc` (W2-13): another name, no guard changed |
| D5-SEC-1, D5-SPEC-3 | **Medium.** When the header call fails, the result of a withdrawn candidate is drawn | Fixed: `e87b8ee1` |
| D5-SPEC-2 | **Medium.** The integrity card of a voice test waits for ever | Fixed: `d3f6db38` (W2-11), `cf912b2c` |
| D5-SEC-2, D5-SPEC-4 | **Medium.** The api still sends the score of a withdrawn candidate; only the screen hides it | Fixed: `c892704d` (W2-10) |
| D5-SPEC-5 | **Medium.** Keyboard focus is lost after a 409 and after paging | Fixed: `a06f1549` |
| D5-SPEC-6 | **Medium.** Two tests prove nothing | Fixed: `86110538` |
| D5-SEC-3 | Low. A row whose session is gone reads as "not withdrawn" | Fixed: `c892704d` |
| D5-SEC-4 | Low. A failed read after a resend can make a recruiter send twice | Fixed: `845abd4a` |
| D5-SPEC-7 | Low. A withdrawn row's place in the list still hints at its score | Accepted: another order would need another cursor, and nobody can act on it |
| D5-SPEC-8 | Low. The extra-time row carries an invitation id that nothing uses | Fixed: `9159313b` (W2-12) |
| D5-SPEC-9 to 13 | Low. Silent import cells, the limit of 50, one busy state, focus, old texts | Fixed: `f084e0bb`, `5241aa14`, `a06f1549`, `3c8ad979`; E2E types by the lead |

## Confirming spec re-review of the merged result (`e7649f46`): D4, D5 and REV-21 PASS WITH FINDINGS (2 Medium, 6 Low; for Wave 3 2 Medium, 2 Low)
About 35 pieces were undone; three survived (the missing tests below). No guard is weaker, no changed test asserts less.
| Ref | Finding | Outcome |
| --- | --- | --- |
| W2R-SPEC-1 | **Medium.** After the end of a test the word for the state changes from "withdrawn" to "submitted" once api knows | W2-15, D6 |
| W2R-SPEC-2 | **Medium.** No test saw that the app keeps the time of the open page fresh | Test (c2) in `integration.test.tsx`; it fails without the line |
| W2R-SPEC-3 | Low. The same link opened later in the same tab went on without a code | Fixed: a new code (`readBoot`), with tests |
| W2R-SPEC-4 | Low. Missing tests: unsent words after a closed page; a message that ends with its page | Tests |
| W2R-SPEC-5 | Low. Spec without the W2 rulings; DC-M3b-8 without the cases; F-M3b-13 and W2-10 imprecise | Corrected |
| W2R-SPEC-6 | **Medium (two), Low (two), for Wave 3.** What 503 and 409 mean at a withdrawal, missing ways to the status page, missing fields, owners of two test files | `m3b-wave3-preflight.md` |

## Confirming security re-review of the merged result (`e7649f46`): D4, D5 and REV-21 PASS WITH FINDINGS (2 Medium, 7 Low)
Two withdrawals at once ran in 150,000 random orders: none lost, none pending for ever, no `conflict` while a request stands. 23 fixes were undone, 22 caught.
| Ref | Finding | Outcome |
| --- | --- | --- |
| W2R-SEC-1 | Low. A late answer said `conflict` although a newer try had carried the withdrawal through | Fixed: only the try that closes the request may say it, with a test |
| W2R-SEC-2 | Low. The status page could show a waiting request that was then answered `conflict` | Fixed: a waiting request is shown only once no test can start any more |
| W2R-SEC-3 | Low. On lobby routes a failed clearing of the flags hid api's answer | Fixed, with a test |
| W2R-SEC-4 | Low, older than D5. A resend can answer 503 after it was done | Owner M6 (recruiter operations): reload the list after a 503 |
| W2R-SEC-5 | **Medium.** The link alone reopened a test page that was closed long ago | Fixed (= W2R-SPEC-3) |
| W2R-SEC-6 | **Medium (availability).** A reload during an outage of more than a minute loses the page's session: link and code again, the answers stay | Named in DC-M3b-8. Owner: lead, Wave 3 (a warning before a reload while offline) and the limit from real devices; the founder decides if one minute is too short |
| W2R-SEC-7 | Low. A clock put back, or developer tools, reopen the page | Accepted: the check is in the browser; the session token ends by itself |
| W2R-SEC-8 | Low. A page kept in the browser's memory could still refresh the time | Fixed, with a test |
| W2R-SEC-9 | Low. No test saw the missing wiring | = W2R-SPEC-2 |

## Short check of the last three fixes (`91f73c74`, `4533fb20`, `a247641b`): PASS WITH FINDINGS (3 Low)
150,000 random orders of withdrawals: no violation, and the status page never takes a shown withdrawal back.
| Ref | Finding | Outcome |
| --- | --- | --- |
| W2L-1 | Low (test). In `link.test.tsx` the row "on hold" of "another link in a tab with a … session" no longer reaches the comparison of the links | Owner: lead, first commit of Wave 3: store the session after the clock was moved |
| W2L-2 | Low (test). No test has a discarded tab together with a link | Owner: lead, the same commit (`boot.test.ts`) |
| W2L-3 | Low. When api refuses a declaration for good and the object is down, `dropProposal` turns the answer into 503 (`routes-lobby.ts`, `/v1/lobby/accommodations`); the next request heals it | Owner: lead, the same commit: best effort, with a test |

**Wave 2 is closed at `c24ed2f5`** (2026-12-23): full serial `pnpm verify` green (14,061 unit tests, 6,387 pgTAP assertions, jobs db-tests), Linux CI run 51280387519 green with `e2e-local` (43 passed, 2 skipped). No Blocking or High finding is open; every Medium is fixed, but for W2R-SEC-6, which has an owner and a row for the founder.
