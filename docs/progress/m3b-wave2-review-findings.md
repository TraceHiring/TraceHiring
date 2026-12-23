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
