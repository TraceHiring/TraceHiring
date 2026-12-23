# M3b Wave 1: review findings and what no reviewer has seen

Kept by the lead. A finding leaves this file only as "fixed in <commit>" or "recorded, owner <who>".

## D3 jobs, database review of `1e464596`: PASS WITH FINDINGS (3 Medium, 2 Low)
| Ref | Finding | Outcome |
| --- | --- | --- |
| D3-DB-1 | The start photo of a suspended session is not stored (W1-9 came after the branch) | Fixed on `m3b/d3-jobs` (`228499f4` to `6b54e38e`), merged in `87cf76c7` |
| D3-DB-2 | A photo with an impossible size or hash makes the whole withdrawal fail for good: record the photo only when both are valid, never lose the withdrawal | Fixed on `m3b/d3-jobs` (`228499f4` to `6b54e38e`), merged in `87cf76c7` |
| D3-DB-3 | Tests pass without the notes and outages of a withdrawn session, the layout checks, `accommodation_applied` and the device columns of a later message; one call looks redundant | Fixed on `m3b/d3-jobs` (`228499f4` to `6b54e38e`), merged in `87cf76c7` |
| D3-DB-4 | A recording stored under a key keeps its first hash and size when a later message differs | Fixed on `m3b/d3-jobs` (`228499f4` to `6b54e38e`), merged in `87cf76c7`: compare and log; D1: `r2Key` stays null until the audio is assembled (B-20) |
| D3-DB-5 | A comment names a test file that does not exist | Fixed on `m3b/d3-jobs` (`228499f4` to `6b54e38e`), merged in `87cf76c7` |
| Design | An ended session whose invitation closed before its withdrawal was recorded cannot be stored | Lead SQL (W1-11), option B of the review: a deferred constraint trigger checks for the request at commit; `mirror/handler.ts` lets such a final in. `rls_m3b_withdrawal` needs `set constraints all immediate` in two places |
| For M7 | A withdrawal request can exist without the rows of a session whose messages were refused before it: delete by the R2 prefix of its `session_id`, not only from `media_objects` | Recorded, owner M7 |

## D3 jobs, security review of `1e464596`: PASS WITH FINDINGS (2 Medium, 3 Low)
| Ref | Finding | Outcome |
| --- | --- | --- |
| D3-SEC-1 | A second final of a stored session that names another invitation records the withdrawal on that invitation, before anything checks that the two belong together (rule 5; needs a faulty message, no candidate can send one). Its time is not compared with the submit time either | Fixed on `m3b/d3-jobs` (`228499f4` to `6b54e38e`), merged in `87cf76c7`, with a test over two candidates |
| D3-SEC-2 | "At most three corrected nudges" is not enforced where the integrity input is built: one nudge number used again clears an exit each time | Fixed on `m3b/d3-jobs` (`228499f4` to `6b54e38e`), merged in `87cf76c7`, before `d1-input-v2` stores its first result |
| D3-SEC-3 | A withdrawal while the grader runs stops the result, but the answers after it still go to the grader | Fixed on `m3b/d3-jobs` (`228499f4` to `6b54e38e`), merged in `87cf76c7`: ask again before each answer |
| D3-SEC-4 | Twelve checks that no unit test pins (session of the invitation, consent, adult answers, layout, voice place, attempt) | Fixed on `m3b/d3-jobs` (`228499f4` to `6b54e38e`), merged in `87cf76c7`: one refusal case each |
| D3-SEC-5 | A test that proves nothing, and one that can fail by the clock | Fixed on `m3b/d3-jobs` (`228499f4` to `6b54e38e`), merged in `87cf76c7` |

## D3 jobs, spec review of `1e464596`: PASS WITH FINDINGS (2 Medium, 5 Low)
| Ref | Finding | Outcome |
| --- | --- | --- |
| D3-SPEC-1 | "No quality row or grader call after a withdrawal" is only proved on voice tests, which are never graded anyway | Fixed on `m3b/d3-jobs` (`228499f4` to `6b54e38e`), merged in `87cf76c7`: a session with a written answer, through the pipeline and in the db-test |
| D3-SPEC-2 | "Exactly once" for diary entries is asserted but not exercised | Fixed on `m3b/d3-jobs` (`228499f4` to `6b54e38e`), merged in `87cf76c7` |
| D3-SPEC-3 | The adult check of the withdrawn stage has no test | Fixed on `m3b/d3-jobs` (`228499f4` to `6b54e38e`), merged in `87cf76c7` |
| D3-SPEC-4 | A help window can stay open over a reload | Fixed on `m3b/d3-jobs` (`228499f4` to `6b54e38e`), merged in `87cf76c7`: a new stream closes it (the evidence line has `streamId`) |
| D3-SPEC-5 | The outcome code of the quality stage is thrown away, so an operator cannot tell "voice pending" from "scored" | Fixed on `m3b/d3-jobs` (`228499f4` to `6b54e38e`), merged in `87cf76c7`: one log line with ids and the code |
| D3-SPEC-6 | 100 % extra time runs only against the fake | Fixed on `m3b/d3-jobs` (`228499f4` to `6b54e38e`), merged in `87cf76c7`: one db-test |
| D3-SPEC-7 | As D3-DB-5 | Fixed on `m3b/d3-jobs` (`228499f4` to `6b54e38e`), merged in `87cf76c7` |
| Opinion 2 | After a withdrawal the final mirror makes no report row, but one that came before the withdrawal has it | Ruling W1-12 |
| Opinion 4 | A long outage of the mail provider shows only as warnings | Recorded, owner M8: an alert on `extra_time.reminder_not_sent` |
| For M4 | A reconnect also closes a help window, so a candidate who opens WhatsApp from the panel and comes back on a new stream gets a normal `tab_hidden` | Recorded, owner M4, before that rule is validated |

The fix round itself has no review yet: it goes to the fresh re-review of the merged result.

## Lead SQL `20261222140000_m3b_late_withdrawal.sql` (W1-11)
Tried on the scratch server; full pgTAP green there. Not reviewed yet: it goes to the fresh re-review of the merged result.

## Fresh database re-review of the merged D2, D3 and lead SQL (`c5db9fb0`): PASS WITH FINDINGS (1 Medium, 4 Low)
16 histories through the real mirror code, 17 two-connection pairs and 130 rounds of 18 actors at once: no deadlock, nothing lost, the same rows in every order. The lead's two migrations and the changed fixtures were read and tried: no assertion was weakened.
| Ref | Finding | Outcome |
| --- | --- | --- |
| RE-DB-1 | An org without a grievance contact can publish and invite; only the candidates see that it does not work | Fixed: publishing answers 422 `notice_contact_missing` with a plain text for the recruiter. Owner lead: set the contact of the orgs on staging before the first M3b deploy |
| RE-DB-2 | A withdrawal while the last answer is graded ends as an error and a retry | Fixed, with a db-test |
| RE-DB-3 | A withdrawal from the status page that lands before the message of one during the test keeps the stage `after_end`. The edge avoids it, but for a session whose last message failed | Recorded, owner M7: only the label is wrong, scoring and messages stay blocked, and M7 reads the session's own state |
| RE-DB-4 | The database's rule for stacked marks lists five blocks, the renderer knows all marks: 75 of 20,000 random strings pass one and not the other | Accepted: no natural name is among them, the api uses the renderer's rule, and the renderer refuses such a notice |
| RE-DB-5 | No committed test held the grant's lock against a real second connection | Fixed: two race pairs, with the api's own statement |

## Fresh spec re-review of the merged Wave 1 (`94e1f6e4`): PASS WITH FINDINGS (3 Medium, 7 Low), all OPEN for the next lead
No violation of rules 1 to 9. Every ruling W1-1 to W1-18 is built with a test that names it, but for the open parts below (W1-8 is Wave 3's, W1-10 is M4's). `SVD` = `workers/edge/src/session-voice-desk.ts`, `SC` = `workers/edge/src/session-core.ts`.
| Ref | Finding | Suggested fix | Outcome |
| --- | --- | --- | --- |
| RE-SPEC-1 | **Medium, proved.** Reading a question replaces a complete answer (SVD:257; B-17, §4.4, W1-13): a recording that was interrupted and then arrived in full is `complete`; after a reload `GET /v1/session/items/<pos>` serves attempt 2, which nobody asked for. No ruling says which attempt counts | Serve the retake only on an explicit request; else a Wave 3 note for D7 ("while `retakeOffered`, no GET before the candidate chooses"). Plus a ruling on which attempt counts for M5 | Fixed in `c804fbcb` (W1-19) |
| RE-SPEC-2 | **Medium, proved.** Taking the retake cuts the first answer (SVD:265, 339): pieces of attempt 1 that an acknowledged manifest names answer 409 once attempt 2 is served. B-17 and W1-17 keep them, §7.3 refuses them | Keep taking those pieces, or rule that they are lost; correct the losing text | Fixed in `65b614ee` (W1-20) |
| RE-SPEC-3 | **Medium, reasoned.** The recruiter's part of W1-1 (F-M3b-13, "not ready") has no owner: `apps/recruiter/src/review/ResultsPage.tsx:25` says "Scoring..." until M5 for every voice test | Add to D5: an api state or flag "voice, not scored yet" | In the brief of D5 (point 4), rulings W2-2, W2-4 |
| RE-SPEC-4 | Low, proved. `interrupted` ignores whether the outage overlapped the recording (SVD:156; B-17 d) | Also require the last contact before `startedAt + allowedMs` plus the slack | Fixed in `f84f7b45` |
| RE-SPEC-5 | Low, proved. W1-17 is not applied when the session suspends (SVD:162, SC:2826): a passed question still takes pieces in the tail window and gets the label `interrupted` | Close the passed attempt when the next question is served | Fixed in `6a7e7257`, for a credited outage too |
| RE-SPEC-6 | Low, reasoned. The D5 note in the Wave 2 pre-flight is wrong: a withdrawal in the lobby or during the test has no `reports` row, so a list built from report rows misses them (B-27) | Read `withdrawal_requests` by invitation; correct the note | Ruling W2-5: the invitation lists show it too; in the brief of D5 |
| RE-SPEC-7 | Low, proved. A policy edit while the candidate reads the notice answers 400 `bad_request`, one inside the transaction 409 `conflict` (`candidate-gateway/steps.ts` 402, 423) | `conflict` when id and language are right and only the hash differs | Fixed in `279f48ab` |
| RE-SPEC-8 | Low, proved. A withdrawal that api refused for good still answers `withdrawn, pending: true` (`lobby-core.ts` 183) | An answer of its own, or a line in the M8 runbook next to the alert | Ruling W1-22: owner M8, a runbook entry |
| RE-SPEC-9 | Low, reasoned. AT-M3b-38: nothing renders the notice again from `org_policy_versions` after an edit and compares the stored hash | A test | Fixed in `279f48ab`: the text is made again from the kept version |
| RE-SPEC-10 | Low, reasoned. AT-M3b-30: "voice pool ≥ 10×" is the database's rule for scheduled drives only | Correct the spec line, or a pgTAP case for voice | Spec line corrected in `eaab9e4d` |

**Spec lines to correct, done in `eaab9e4d`** (`specs/m3b-candidate-experience.md`, line numbers of `94e1f6e4`):
- 85 (B-10): "at invitation expiry" becomes "when the invitation reaches a terminal status (a link past its time keeps them)".
- 92 (B-17): add that `no_audio` is also found after the manifest (W1-14) and that `interrupted` keeps label and retake when all audio arrives (W1-13).
- 94 (B-19): "one open attempt per session" becomes "per page (W1-15)", also in 288 and 294, and in 587 "on the same page"; `(D + 60 s)` becomes "the earlier of section and test deadline + 60 s (W1-16)".
- 95 (B-20): add that an attempt without a manifest closes when the next question is served or its section closes (W1-17).
- 293: `suspend` and `tail` also carry `photo` (W1-9).
- 304 (§3.6 lobby) and the withdraw row of §7.1: the InviteOtpDO stores the request, then `withdrawBeforeStart()`, then the gateway; the alarm repeats what is missing (W1-18).
- 440 (§8): the states `served` and `skipped`; `complete` may keep the label `interrupted`.
- 114 (B-39): window count and help time as context: M4 (W1-10). 90 (B-15) and 586: "≥ 10×" is for scheduled drives; publishing asks for more distinct questions than the draw.
- 565 (AT-M3b-09): the 18,060 s wait is tested in `candidate-key-new.test.mjs`. AT-M3b-20: name the suspended session in the E2E text.

Not checked by this reviewer: any SQL or database test, E2E, the container duration reader, bank and import code, Hindi wording; it made no mutation runs.

## Fresh security re-review of the merged Wave 1 (`94e1f6e4`): PASS WITH FINDINGS (2 Medium, 2 Low), all OPEN for the next lead
No hole between tenants, tokens or candidates. Real edge messages went through the jobs' code in memory and were stored as meant; the four combinations of the accommodation flags left identical files, messages and logs. Exact sequences and line numbers are in the shared notes folder of the M3b chats (`m3b-wave1-security-rereview.md`), because this repository is public.
| Ref | Finding | Outcome |
| --- | --- | --- |
| RE-SEC-1 | **Medium, proved.** An interrupted recording still loses its label and its retake when it had been marked `no_audio` before the outage (the rest of D1-SPEC-1; weak networks) | Fixed in `5b61e689` |
| RE-SEC-2 | **Medium, narrow; half proved.** With section timers and two voice sections whose pools hold two versions of one question, a retake can make the last message of an honest session impossible to store, a withdrawal included. Fix at publishing or in the draw; the jobs' fake database needs the check too | Fixed in the draw, `47313290`, `398b432b` (W1-21); the fake database checks it |
| RE-SEC-3 | Low, reasoned. A lobby withdrawal before any consent closes the invitation for good, for that candidate only; no screen offers it there (E21) | **Accepted.** A take-back was built (`4387a4ca`) and removed again: it could lose a withdrawal made after a consent (FIX-SEC-1). Only a faulty or changed page sends one there, for its own candidate. D6 offers none before the consent; M8 runbook, W1-22 |
| RE-SEC-4 | Low. Eight protections of the fix rounds have no edge test; the one after a failed last message matters most | Tests in `b24f514d`, each proved by removing its protection; the re-check of the jobs keeps its db-test |

Earlier findings confirmed as fixed, by a failing test or by reading: all it re-checked, but D1-SPEC-1 only in part (RE-SEC-1). Not checked: any SQL or database test, the `*.real.test.ts` files, mutations of the api's fix round, bank, import, pool and template code.

Linux CI on `94e1f6e4`: run 51252284402, green with `e2e-local`. A full serial verify of the merged result has not run yet.

## Incident: db-tests on the shared stack
Five db-test runs of stream D3 went to `supabase_db_trace` because the address did not persist between two shell calls and the harness had a default. Checked by the lead on 2026-12-23: no test org, user or login role left, every guard trigger active. The harness has no default any more: only `scripts/test-rls.mjs` may use the shared stack.

## D2 api, security review of `cc8ca9b3`: PASS WITH FINDINGS (2 Medium, 5 Low)
| Ref | Finding | Outcome |
| --- | --- | --- |
| D2-SEC-1 | After a withdrawal at the end or on hold, api still mails a lobby code, mints a lobby token and grants a session: it looks only at the invitation's status, which stays `started` or `submitted` | Fixed on `m3b/d2-api`, merged in `ae5c1309` |
| D2-SEC-2 | An org's legal name could be invisible, or drawn over the lines around it, so the notice hid who is responsible | Fixed by the lead: `notice-field.ts` and the CHECK in `m3b_candidate`, with tests on both sides |
| D2-SEC-3 | A replayed declaration answers the flags of the replay, not the stored ones | Fixed on `m3b/d2-api`, merged in `ae5c1309`: `flags` is null for a replay, and the edge answers from its record |
| D2-SEC-4 | A re-login to a running test needs the gateway's database login too | Fixed on `m3b/d2-api`, merged in `ae5c1309` (= D2-DB-5) |
| D2-SEC-5 | A consent given twice with two texts answers ok both times | Fixed on `m3b/d2-api`, merged in `ae5c1309`: another hash answers `conflict` |
| D2-SEC-6 | A start and a new extra-time request can cross | Fixed on `m3b/d2-api`, merged in `ae5c1309` (= D2-DB-1) |
| D2-SEC-7 | Five tests that pass without their protection (T1 to T5) | Fixed on `m3b/d2-api`, merged in `ae5c1309` |

## D2 api, database review of `cc8ca9b3` and of `m3b_late_withdrawal`: PASS WITH FINDINGS (1 Medium, 5 Low)
| Ref | Finding | Outcome |
| --- | --- | --- |
| D2-DB-1 | `sessionGrant` takes no lock and ignores a grant that moved no row: a start can slip past a new extra-time request, a revoke or a withdrawal | Fixed on `m3b/d2-api`, merged in `ae5c1309`: lock the invitation `for no key update` first |
| D2-DB-2 | A message stopped by `m3b_late_withdrawal` was claimed again for two hours before it failed | Fixed by the lead: the sender is told `withdrawn` and closes it at once |
| D2-DB-3 | The portal offers the extra move after it was used | Lead: the column grant; open, fix round: read it |
| D2-DB-4 | A declaration also needs the blind-index key, which it never uses | Fixed on `m3b/d2-api`, merged in `ae5c1309` |
| D2-DB-5 | A resume depends on the gateway login | Fixed on `m3b/d2-api`, merged in `ae5c1309` |
| D2-DB-6 | Three new `trace_api` statements have no pgTAP case | Fixed on `m3b/d2-api`, merged in `ae5c1309` |
| `sessions_guard`, deferred check | Read and tried: no finding | Reviewed |

## D2 api, spec review of `cc8ca9b3`: PASS WITH FINDINGS (3 Medium, 6 Low)
| Ref | Finding | Outcome |
| --- | --- | --- |
| D2-SPEC-1 | As D2-DB-3 | Fixed on `m3b/d2-api`, merged in `ae5c1309` |
| D2-SPEC-2 | The status page's inventory of a suspended session is untested; its comparison with R2 and `voice-parts/` has no owner | Fixed on `m3b/d2-api`, merged in `ae5c1309`; the comparison: lead, BUILD 5 (E2E, AT-M3b-20) |
| D2-SPEC-3 | Nothing tests that two gateway calls are wired in production | Fixed on `m3b/d2-api`, merged in `ae5c1309` |
| D2-SPEC-4 | `language`, `lobby`, `grantedPct`, `extraTimeSeconds` are still optional, so a missing value would silently take extra time away | Fixed by the lead with the merge of D1: a grant without them is refused. `lobby` stays optional: api leaves it out when a started session is resumed without its second login |
| D2-SPEC-5 to 8 | Workspace filter, voice republish, a denial's stored amount, four small clauses | Fixed on `m3b/d2-api`, merged in `ae5c1309` |
| D2-SPEC-9 | Two edits outside the brief's files | Confirmed by the lead: both are the lead's own commit `cc8ca9b3` |
| Opinion | A pending request stops a first start only, never a resume; §7.2 says "refuse" | Accepted, spec §7.2 corrected |
| Opinion 3 | In a mixed test nothing marks the Hindi questions, so a screen reader reads them as English | Recorded, owner M5 (per-item language in the package) |

Two objections of the writer, accepted: a grant that moved no row is refused only when the stored expiry falls short (else a short test in an open window could not start); `lobby` stays optional. The fix round itself has no review yet: it goes to the fresh re-review of the merged result.

## D1 edge, spec review of `54af0ac8`: PASS WITH FINDINGS (1 High, 1 Medium, 3 Low, 5 test gaps)
| Ref | Finding | Outcome |
| --- | --- | --- |
| D1-SPEC-1 | **High.** An interrupted recording loses its retake, and its failure label, as soon as its missing pieces arrive; the app always sends those first | Fixed on `m3b/d1-edge`, merged in `adf860f8` (W1-13) |
| D1-SPEC-2 | A recording whose first piece never arrives is not seen as failed once its manifest is in, so an answer shorter than 20 s gets no retake | Fixed on `m3b/d1-edge`, merged in `adf860f8` (W1-14) |
| D1-SPEC-3 | A withdrawal repeated from the lobby after one during the test can store the wrong stage | Fixed on `m3b/d1-edge`, merged in `adf860f8` |
| D1-SPEC-4 | A declaration that api refused for good keeps its proposal: the photo is refused and the start says "accommodation applied" | Fixed on `m3b/d1-edge`, merged in `adf860f8` |
| D1-SPEC-5 | The last piece sent again after the session settled answers 409, not "received" | Fixed on `m3b/d1-edge`, merged in `adf860f8` |
| D1-SPEC-6 | Five things no test pins: the data of `voice_complete`, pieces after an automatic submit, the tail grant on the voice route, images of a retake question, a piece as contact (and the second settle nonce) | Fixed on `m3b/d1-edge`, merged in `adf860f8` |

## D1 edge, security review of `54af0ac8` to `dcc265ac`: PASS WITH FINDINGS (3 Medium, 6 Low)
| Ref | Finding | Outcome |
| --- | --- | --- |
| D1-SEC-1 | The second try of a voice question is measured by the time limit of the question it replaced: an honest answer can be refused, or be three times too long | Fixed on `m3b/d1-edge`, merged in `adf860f8` |
| D1-SEC-2 | A voice question can still be answered after the candidate moved on or its section closed | Fixed on `m3b/d1-edge`, merged in `adf860f8` (W1-17) |
| D1-SEC-3 | A lobby withdrawal is lost when the Worker dies between its two steps: every start is refused, but the database never learns of it | Fixed on `m3b/d1-edge`, merged in `adf860f8` (W1-18) |
| D1-SEC-4 | A crash between storing a recording and noting it leaves the audio in R2 after a withdrawal | Fixed on `m3b/d1-edge`, merged in `adf860f8` |
| D1-SEC-5 | Two unanswered declarations can turn the camera back on | Fixed on `m3b/d1-edge`, merged in `adf860f8`: the union of the flags while one is unanswered |
| D1-SEC-6 | A link that expired and is then extended loses the declared flags | Fixed on `m3b/d1-edge`, merged in `adf860f8`: cleared on a terminal status only |
| D1-SEC-7 | 300 copies of one piece at once hold 60 MiB in the object | Fixed on `m3b/d1-edge`, merged in `adf860f8`: one put in flight per piece, a small cap per object |
| D1-SEC-8 | A stalled R2 call holds the session's only alarm | Fixed on `m3b/d1-edge`, merged in `adf860f8`: a time limit on each R2 call |
| D1-SEC-9 | Protections no test pins: two nonces, a start in a closed section, the byte cap with pieces in flight, two clock rules, the carry window, a proposal after a withdrawal, an outdated scratch edit | Fixed on `m3b/d1-edge`, merged in `adf860f8` |

Remaining risk, named by the writer of D1 (accepted): a recording whose R2 write finishes only after the object itself was evicted stays until M7's deletion by prefix; a stalled evidence write of a suspended session could land after a newer one. The fix rounds of D1 have no review yet: they go to the fresh re-review of the merged result.

## Lead changes that land with D2 (not reviewed yet)
Notice pin on version 2 and the BPO Voice template v2 (`20261222150000`), the legal-name rules, `create_org` with a grievance contact in the operator script and the local seeds, the key-rotation wait of 18,060 s.

## Confirming re-reviews of the fix round (`59d3ad47`): both PASS WITH FINDINGS
Merged in `70184001`. Fifteen protections were removed one at a time by the security reviewer, 14 were caught; the spec reviewer undid every code fix and each made a test fail. No test was weakened.
| Ref | Finding | Outcome |
| --- | --- | --- |
| FIX-SEC-1 | **Medium, narrow, proved.** The new take-back can lose a withdrawal made after a consent, in one order of events | The take-back is removed (RE-SEC-3) |
| FIX-SEC-2 | Low, proved. The same code can record a withdrawal without the mark in the session object | Gone with it |
| FIX-SEC-3 | Low. A dispatch without the browser tests still adds a skipped `e2e-local` to a pull request's commit | Fixed: the job runs on every dispatch |
| FIX-SEC-4 | Low, a missing test in the take-back | Gone with it |
| FIX-SPEC-1 | **Medium.** Three kinds of withdrawal would show nowhere to the recruiter (rest of RE-SPEC-6) | Ruling W2-5, in D5 before its review |
| FIX-SPEC-2 to 4 | Low. Spec sentences that contradicted W1-17, W1-21, AT-M3b-20 and OPEN-M3a-3 | Corrected |
| FIX-SPEC-5, 6 | Low. Notes and the remainder of the take-back | Gone with it |

## Last check of the three changes after that (`aa883167`, `cc8906b1`, `84b5ec28`): PASS WITH FINDINGS (3 Low, none from these commits)
The withdrawal code ran in 200,000 random orders of slow, lost and repeated answers, crashes and alarms: none lost.
| Ref | Finding | Outcome |
| --- | --- | --- |
| LAST-1 | Low. A pull request opened before M3b is on `main` can carry a skipped `e2e-local` that counts as passed (a Dependabot one does), and the ruleset does not ask for an up-to-date branch | Owner: whoever merges. After the M3b merge, update an open pull request before merging it. Making the ruleset strict is the founder's choice |
| LAST-2 | Low. A withdrawal that crosses the consent itself can end as refused, with the alert, while Postgres holds the consent | Owner M8, runbook of `withdrawal.unrecorded` (W1-22): look for a consent again before closing the alert |
| LAST-3 | Low, very narrow, older. A late answer to an old withdrawal can drop the request of a newer one that the page was told to repeat | Fixed right after the close of Wave 1, with a test; reviewed with stream D4 |

**Wave 1 is closed at `84b5ec28`** (2026-12-23): full serial `pnpm verify` green (13,784 unit tests, 6,387 pgTAP assertions, jobs db-tests), Linux CI run 51266027400 green with `e2e-local`. No Blocking, High or Medium finding is open; RE-SPEC-3 and FIX-SPEC-1 are built in D5.
