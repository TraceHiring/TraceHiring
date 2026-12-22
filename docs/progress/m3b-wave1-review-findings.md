# M3b Wave 1: review findings and what no reviewer has seen

Kept by the lead. A finding leaves this file only as "fixed in <commit>" or "recorded, owner <who>".

## D3 jobs, database review of `1e464596`: PASS WITH FINDINGS (3 Medium, 2 Low)
| Ref | Finding | Outcome |
| --- | --- | --- |
| D3-DB-1 | The start photo of a suspended session is not stored (W1-9 came after the branch) | Fix round |
| D3-DB-2 | A photo with an impossible size or hash makes the whole withdrawal fail for good: record the photo only when both are valid, never lose the withdrawal | Fix round |
| D3-DB-3 | Tests pass without the notes and outages of a withdrawn session, the layout checks, `accommodation_applied` and the device columns of a later message; one call looks redundant | Fix round |
| D3-DB-4 | A recording stored under a key keeps its first hash and size when a later message differs | Fix round: compare and log; D1: `r2Key` stays null until the audio is assembled (B-20) |
| D3-DB-5 | A comment names a test file that does not exist | Fix round |
| Design | An ended session whose invitation closed before its withdrawal was recorded cannot be stored | Lead SQL (W1-11), option B of the review: a deferred constraint trigger checks for the request at commit; `mirror/handler.ts` lets such a final in. `rls_m3b_withdrawal` needs `set constraints all immediate` in two places |
| For M7 | A withdrawal request can exist without the rows of a session whose messages were refused before it: delete by the R2 prefix of its `session_id`, not only from `media_objects` | Recorded, owner M7 |
