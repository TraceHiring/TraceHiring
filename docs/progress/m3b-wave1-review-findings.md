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

## D3 jobs, security review of `1e464596`: PASS WITH FINDINGS (2 Medium, 3 Low)
| Ref | Finding | Outcome |
| --- | --- | --- |
| D3-SEC-1 | A second final of a stored session that names another invitation records the withdrawal on that invitation, before anything checks that the two belong together (rule 5; needs a faulty message, no candidate can send one). Its time is not compared with the submit time either | Fix round, with a test over two candidates |
| D3-SEC-2 | "At most three corrected nudges" is not enforced where the integrity input is built: one nudge number used again clears an exit each time | Fix round, before `d1-input-v2` stores its first result |
| D3-SEC-3 | A withdrawal while the grader runs stops the result, but the answers after it still go to the grader | Fix round: ask again before each answer |
| D3-SEC-4 | Twelve checks that no unit test pins (session of the invitation, consent, adult answers, layout, voice place, attempt) | Fix round: one refusal case each |
| D3-SEC-5 | A test that proves nothing, and one that can fail by the clock | Fix round |

## D3 jobs, spec review of `1e464596`: PASS WITH FINDINGS (2 Medium, 5 Low)
| Ref | Finding | Outcome |
| --- | --- | --- |
| D3-SPEC-1 | "No quality row or grader call after a withdrawal" is only proved on voice tests, which are never graded anyway | Fix round: a session with a written answer, through the pipeline and in the db-test |
| D3-SPEC-2 | "Exactly once" for diary entries is asserted but not exercised | Fix round |
| D3-SPEC-3 | The adult check of the withdrawn stage has no test | Fix round (with D3-SEC-4) |
| D3-SPEC-4 | A help window can stay open over a reload | Fix round: a new stream closes it (the evidence line has `streamId`) |
| D3-SPEC-5 | The outcome code of the quality stage is thrown away, so an operator cannot tell "voice pending" from "scored" | Fix round: one log line with ids and the code |
| D3-SPEC-6 | 100 % extra time runs only against the fake | Fix round: one db-test |
| D3-SPEC-7 | As D3-DB-5 | Fix round |
| Opinion 2 | After a withdrawal the final mirror makes no report row, but one that came before the withdrawal has it | Ruling W1-12 |
| Opinion 4 | A long outage of the mail provider shows only as warnings | Recorded, owner M8: an alert on `extra_time.reminder_not_sent` |

## Lead SQL `20261222140000_m3b_late_withdrawal.sql` (W1-11)
Tried on the scratch server; full pgTAP green there. Not reviewed yet: it goes to the fresh re-review of the merged result.
