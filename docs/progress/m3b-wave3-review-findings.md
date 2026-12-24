# M3b Wave 3: review findings

Kept by the lead. No finding here says how to break something; details are in the shared notes when they matter.

## The lead's part, L0 to L7 (`b7abe8b2..32df2468`)
First reviews by fresh Opus reviewers, 2026-12-23. Security: PASS WITH FINDINGS (6 Medium, 5 Low), no violation of rules 1 to 9.
| Ref | Finding | Outcome |
| --- | --- | --- |
| W3-SEC-1 | **Medium.** A 503 at a withdrawal was worded "your request is kept", also when it had never arrived | Fixed: one outcome, `unconfirmed`; the table of the pre-flight is corrected |
| W3-SEC-2 | **Medium.** After some withdrawals (on hold, a reload, another link meanwhile) this device kept the encrypted store of the session until the purge | Fixed: the flow remembers its session, and both stores of it go. Left to the purge: where this page never knew the session id (a start that answers `withdrawn`, a status page that the link itself opened) |
| W3-SEC-3 | **Medium.** The consent proof outlived the test at the receipt, on hold and at other ends | Fixed: it ends with the session, and every track with it |
| W3-SEC-4 | **Medium.** The tab's storage would have held the notes and the accommodation of a view in clear | Fixed: left out, with a test |
| W3-SEC-5 | **Medium.** Several ways to write forbidden code passed the guards | Fixed: other spellings, computed imports, speech recognition, the exports of the proof module, a list of the voice files that practice may use. What a text check cannot see is a test in the brief of D6 or D7 |
| W3-SEC-6 | **Medium.** A candidate with a standing withdrawal got a general error when asking for a code | Fixed: the withdrawn screen, also for a new time |
| W3-SEC-7 | Low. A late answer replaced the withdrawn screen | Fixed: that screen is final, and an answer to a step that was left does nothing |
| W3-SEC-8 | Low. The dialog and the help panel opened by themselves on a second visit of a screen | Fixed |
| W3-SEC-9 | Low. The strict check of an answer let names through that every object has | Fixed |
| W3-SEC-10 | Low. An accommodation without a camera was enforced by each screen, not by the gate | Fixed: `switchCameraOff` in the gate |
| W3-SEC-11 | Low. The status page got the whole client | Fixed: four calls |

Spec: PASS WITH FINDINGS (2 High, 5 Medium, 4 Low, 11 gaps for D6 and D7); 26 things were undone, 15 survived.
| Ref | Finding | Outcome |
| --- | --- | --- |
| W3-SPEC-1 | **High.** After a reload on the receipt or on hold, the candidate's own link did nothing in that tab, so the status page and the withdrawal were out of reach there; the same on the waiting screen and on a status page without a way back | Fixed: these screens take the link again |
| W3-SPEC-2 | **High.** A candidate who had agreed and then moved to a later time could not withdraw before the lobby opened | Fixed: the status page is offered while waiting, to whoever entered a code before |
| W3-SPEC-3 | **Medium.** A new code did nothing on the status page itself | Fixed: the page starts again |
| W3-SPEC-4 | **Medium.** The employer's contact was lost after a reload on the last screens | Fixed |
| W3-SPEC-5 | **Medium.** Nobody told a returning candidate what came of the extra-time request | Fixed: a sentence before "Start test" (B-11) |
| W3-SPEC-6 | **Medium.** The Hindi words for a withdrawal differed from the notice | Fixed: the notice's words |
| W3-SPEC-7 | **Medium.** Fifteen undone behaviours that no test saw | Tests for each |
| W3-SPEC-8 | Low (4). A button that offered a second withdrawal, full screen after a withdrawal, full screen asked for too late, the words of `running` | Fixed; the words are in the brief of D6 |
| W3-SPEC-9 | Texts, English and Hindi | Fixed, but for the native review (F-M3b-6) |
| W3-SPEC-10 | Gaps for D6: the splitter of the notice, the end of the link (E15), `notice_unavailable` (E25), Trace's address | Closed: guard, `LobbyContext.invitationEndsAt`, problem `notReady`, `TRACE_SUPPORT` in `config.ts` |
| W3-SPEC-11 | Gaps for D7: whether a test stores full-screen exits (W0-25), a second store, the fake of the recordings, the language of the questions | Closed: no `nudgesShown` in a view means no reminder; guard; `voice/fake-voice.test-helpers.ts`; `language` in the view |

Confirming review of the fixes by a fresh Opus reviewer on `964de59d`: PASS WITH FINDINGS, all 22 rows fixed in code (43 fixes undone one by one).
| Ref | Finding | Outcome |
| --- | --- | --- |
| W3C-1 | **Medium.** A late answer for one candidate could switch the camera off, or end the session, of the next one in the same tab | Fixed: an answer for a flow that is gone does nothing, with the reviewer's two tests |
| W3C-2 | Low. Full screen was asked for although the candidate then waits for the employer | Fixed |
| W3C-3 | Low. The leftover of W3-SEC-2 is wider than its row said | The row is corrected; accepted: sealed, its key is gone, at most until the purge |
| W3C-4 | Low. Twelve fixes without a test | Tests, but for one: that a declaration without a camera asks for full screen at the press; the rules screen of D6 can send that choice, so the test is in its brief |
| W3C-5 | Low. The notice's module was allowed in every file | Fixed: the consent step only, never the renderer |
| W3C-6 | Low. A withdrawal could end in an unhandled error when code did not load | Fixed |
| W3C-7 | Two gaps in the brief of D6: notices of version 1, and where the texts of four folders go | Closed: brief, `schedule/copy.ts` |

Short check of these fixes by the same reviewer on `c83d55ef`: PASS WITH FINDINGS (2 Low). Nothing new was opened.
| Ref | Finding | Outcome |
| --- | --- | --- |
| W3C-8 | Low, older. A late "lobby closed" for one candidate could end the stored session of the next one in the tab | Fixed, with a test |
| W3C-9 | Low. Three of the new checks survived being undone | Tests that fail without them |

**The lead's part is closed** with no open finding.

## D6: lobby, help, status (`e14b3bc0..e871082a`)
First reviews by fresh Opus reviewers, 2026-12-23. Security: PASS WITH FINDINGS (1 Medium, 5 Low; 56 protections undone, 12 survived). Spec: PASS WITH
FINDINGS (4 Medium, 9 Low; 64 behaviours undone, 26 survived). No violation of rules 1 to 9. The 42 tests of the lead that `e871082a` changed: read hunk by
hunk by the spec reviewer; only labels, imports and the confirming click differ, and no check asserts less.
| Ref | Finding | Outcome |
| --- | --- | --- |
| D6-SEC-1 | **Medium.** The test ends under an unconfirmed withdrawal: the dialog goes, the tries stop, and nobody says so | Lead, `f91518f2`: a line that stays on every screen until the status page knows better, with the way to it; nothing is sent by itself |
| D6-SEC-2, D6-SPEC-7 | Low. Closing the dialog while the first request is on its way says nothing | The app says it when the answer is not a "done" (`f91518f2`); the dialog says it before: fix round |
| D6-SEC-3 | Low. The way to send with the portal token stays in the app's state after the status page has gone | Fix round: the page takes it back when it goes |
| D6-SEC-4 | Low. No test sees a part of the notice being hidden | Fix round |
| D6-SEC-5 | Low. No guard against a code, a token or an accommodation in the log or the address | Lead, `f91518f2`: guards for console, logger and address; the test of the rules screen: fix round |
| D6-SEC-6 | Low. Four protections without a test | Fix round |
| D6-SPEC-1 | **Medium.** The rules name events that an open-book test does not store | Fix round: the rules name what is true for every test and point to the notice, which is exact |
| D6-SPEC-2 | **Medium.** The waiting screen could promise the employer's current maximum instead of the one fixed with the request | Lead, `29e08053`: migration `20261223100000`, pgTAP |
| D6-SPEC-3 | **Medium.** No word about rough paper or a phone (§3.3, plan §3.2) | Fix round: rough paper is allowed and not graded (plan §11 #7). A rule about phones exists nowhere and no setting carries one: to the summary's deferred list |
| D6-SPEC-4 | **Medium.** The checks of the focus on a new screen notice nothing | Fix round |
| D6-SPEC-5 | Low. An amount within the maximum goes as `start_now`, so a lowered maximum would cut it without a choice (E13) | Fix round: `ask`; the lead's `startsTheTest` knows the maximum (`29e08053`) |
| D6-SPEC-6, 8 to 12 | Low. Focus lost in the code form and after a changed notice; practice leaves a code behind; words of the dialog after the test; the order of the help panel; two tests on texts nobody sees; four wordings | Fix round |
| D6-SPEC-13 | Low. Survivors | Fix round: a test for each that can hurt somebody |

A confirmed "No" to the age question that never reached the edge blocks the open page only (older than D6): accepted. Nothing about it is stored on
the device, and the server asks again; the block is sticky as soon as the edge has it (rule 9, F-M3b-11).

## D7: voice, practice, device check, test screen (`e14b3bc0..fcb15470`)
First reviews by fresh Opus reviewers, 2026-12-23. Spec: PASS WITH FINDINGS (1 High, 6 Medium, 8 Low; 45 behaviours undone, 16 survived). Security: PASS WITH
FINDINGS (1 High, 1 Medium, 6 Low; 56 protections undone, 23 survived). No violation of rules 1 to 9, and no way by which sound or pictures of the practice
or the device check leave the device. "Fix round" is the branch `m3b/d7-fix`.
| Ref | Finding | Outcome |
| --- | --- | --- |
| D7-SPEC-1 | **High.** The answer to "Record again" is lost on the way: the offer goes for good, and with it the only retake | Fix round: the offer stays until an answer came; asking again is safe |
| D7-SEC-1, D7-SPEC-2 | **High.** In the device check the sound check and the practice answer share one place: two microphones, of which one stays on after "Continue"; a late prompt opens one after the screen has gone. The sound stays in memory | Fix round: every recording is held and ended; the two exclude each other |
| D7-SEC-2 | **Medium.** After the session is settled its recordings stay on the device (sealed) until the purge, and the receipt can say "being saved" for ever | App: deleted at a receipt that no longer takes them. Uploader: fix round |
| D7-SPEC-3, 4 | **Medium.** The offer of a retake is not announced; the focus is lost at the steps of a recording | Fix round |
| D7-SPEC-5, 6, 7 | **Medium.** Two sentences that lead the candidate wrong; the recording starts while the question about skipping is open | Fix round |
| D7-SPEC-8 to 14, D7-SEC-3 to 6 | Low. Order of manifest and retake, the limit against the prompt, a manifest that comes late, wordings, an attempt matched by its place, endless tries, the consent at the recorder's start | Fix round |
| D7-SEC-7 | Low. The import and network guards could be passed by another spelling | Lead: they follow built names and workers, know every file, and forbid the word itself |
| D7-SPEC-15, D7-SEC-8 | Low. Survivors | Fix round: a test for each that can hurt somebody; a fixed IV first |
| Lead ask 1 | The build guard of D1 forbids every recorder | At the merge: exact by module, one chunk each, neither in the first load nor in practice |
| Lead ask 2 | After a hold the uploader does not hear of a start that recovery delivered | At the merge, with tests through the app: a piece that still arrives, one that is refused and goes |

Ruled by the lead: whoever may record again although the first recording may be kept is told that the new one counts when it arrives in full (W1-19, M5-12).

## Confirming re-review of the merged Wave 3 (`7a0ce9a1`)
Two fresh Opus reviewers, 2026-12-23: both PASS WITH FINDINGS, nothing Blocking or High. Every old finding is addressed; the fixes of all High and Medium
ones were undone and a test failed each time. The 549 texts that a script replaced when the old text file went are the same English. The guard for the
recorder fails for a recorder in another file, in practice and in the first load. The last fix round is `m3b/w3-fix`.
| Ref | Finding | Outcome |
| --- | --- | --- |
| RE6-1 | **Medium.** The line "We could not confirm your withdrawal" came back although the status page had said that it is recorded | Fixed: every reading of the facts ends the line |
| RE6-2 | **Medium**, rare. The waiting screen promised the maximum of the login when the employer had lowered it before the declaration | Fixed: the answer to the declaration carries the request's own maximum |
| RE6-3 | Low. "Ask the employer" could start the test when the answer was a yes at once | Fixed: a test starts only by a press that says so |
| RE6-4, 5, 6 | Low. The status page after an unconfirmed try; a lost focus; a test with the wrong status code | Fixed |
| RE7-1, 2 | Low. In the test screen's own recovery one piece of a refused recording could leave; a refusal named only by a closed stream was not told | Fixed |
| RE7-3, 4 | Low. The build guard counted by chunk; an early dynamic import passed | Fixed: exact counts, exact importers, no computed globals |
| Question of the reviewer | After a new login right after the end, pieces whose start was never acknowledged stayed on the device | Fixed: the settle grant carries the edge's list |
| W3-LOW-1 | Low, accepted. That list, like the one at the receipt, names a place, not whose recording it is: with two devices, one of them offline, pieces of the same candidate for the same question may be offered; the edge refuses them by hash once a manifest is there | Open: M3b FIX. Not by the start's stream: a start that is handed to the next stream would then look like another device's, and the candidate's own recording would be given up. Better an id that the page makes for each recording, sent with `voice.start` and repeated in the list |
| E2E | The first run in a real browser: 42 of 43. The power cut test did not know the second sealed store of the device | The test names both stores and wants the one for spoken answers empty; green on `7f79f7fd` |

Short check of that last round by the same two reviewers on `8c572167`: everything fixed, each undone once with a failing test; the recordings half without a
new finding. The lobby half named one that is older than the round:
| Ref | Finding | Outcome |
| --- | --- | --- |
| RE6-7 | **Medium**, rare. Without a camera "Start now with 25 % extra time" started the test with less when the employer had lowered the maximum after the login | Fixed by the lead: a test starts by that press only when the answer grants what the button named; else the rules say what holds, with "Start test". Seen red first |

**Wave 3 is closed** with no open Blocking, High or Medium finding; W3-LOW-1 is open with its owner.
