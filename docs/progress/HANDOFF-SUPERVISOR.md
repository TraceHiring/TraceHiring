# HANDOFF: supervisor of the Trace autopilot (night of 23 to 24 December 2026)

Written by the chat "Trace M8 closed beta supervisor". The repo wins over this file. State at 00:55 IST on 24 December.
Goal: the closed beta (M8), quality before speed. The supervisor writes no product code: it starts chats, settles rulings, reads diffs and CI
runs, merges into `main` only with the founder's yes in its own chat, and brings decisions in one message with a recommendation and a default.

## Where everything is
| Part | Branch, tip | State |
| --- | --- | --- |
| `main`, staging | `b87dc941` | up to M3a; staging deployed 23 December (run 51260358317), nine Hyperdrive ids committed |
| M3b | `m3b/integration`, code of all waves merged; handoff `docs/progress/HANDOFF-M3B.md` | end of the test phase; then REVIEW, FIX round, `main` |
| M4 | `m4/spec`, `m4/prep` (newest tip) | prepared, second pass closed on `80f5eda1`; starts on the M3b verdict |
| M5 | `m5/spec`, `m5/prep` (newest tip) | prepared; starts when M4's bridge commit is merged and green |
| M6 | `m6/spec` (newest tip) | approved by the founder on 23 December; fixes after it wait for DC-M6-12 |
| M7 | `m7/spec` `1e7235cd` (revision 6) | reviewed, PASS WITH FINDINGS, all fixed; the founder approved revision 3 and has not seen 4 to 6 |
| M8 | `m8/spec` (newest tip after `20e1fc48`) | written and reviewed; **not approved yet**, 18 founder rows |

## Chats
- **M3b BUILD 6**: finishes up to "ready for REVIEW", then stops. **M3b BUILD 7** (fix round) waits on a card for the founder's click.
- **M3b REVIEW**, **M4 BUILD 1**, **M5 BUILD 1** are open and wait for a message that starts with "GO ..."; their briefs are in them.
- M4 + M5 PREP rests: after the FIX round it closes the list at the top of `docs/progress/m4-prep/rechecks.md`.
- M6 SPEC and M8 SPEC are done. New chats can only be started right after a message of the founder.

## Next steps, in order
1. "M3b ready for REVIEW" arrives: check commit, CI run, `e2e-local`; send "GO M3b REVIEW" with the commit. It also tries the strict tests with the
   patches of `docs/progress/m3b-undo` on a branch of its own.
2. Verdict PASS or PASS WITH CONDITIONS: send "GO M4 BUILD 1" with the reviewed commit; M4 uses `m3b_api`, M3b keeps the database and the verify slot.
3. FIX round by M3b BUILD 7, confirmation by the reviewer, PREP's last look, then the founder's yes for `main` (deploys staging).
4. Bridge merged and green: "GO M5 BUILD 1" with the reviewed commit and the bridge commit.
5. M7 is done; its sentences are with PREP, M6 and M8. No client pack before the founder has answered F-M7-3.
6. Two small hardening pieces after the FIX round: a limit on member invites (M2-45); no password for a privileged user before a second factor (A-M0b-11).

## Rulings of this chat that are easy to lose
- File ownership exactly as M4 spec 12.3. The scoring worker reads `session_items.attempt` only.
- Which voice attempt counts: M5-12. The offer of a retake after `interrupted` stays, also when every piece arrived.
- Guards and tests are never exempted or loosened: change the text or the route.
- ADR numbers: 036, 037 M4; 038 M5; 039, 042 M6; 040, 041 M7; 043 coverage tool; next free 044.
- Order of a staging deploy: as CI does it. Set a grievance contact for every org there before the first M3b deploy. Synthetic data only.

## Founder: open decisions
1. M3b into `main` once reviewed, fixed and green (deploys staging). 2. Closed test page: new code after 1 or 2 minutes (recommended 2).
3. Pull requests must be up to date before a merge (recommended yes). 4. The old audit report on a public branch, and early commits of `m8/spec`:
leave the history and close the items soon (recommended). 5. M7: the sentence in client packs (F-M7-3) and the new rows F-M7-15 to 24. 6. M8 approval with
F-M8-1 to 18. 7. Which rule about phones the plan means. 8. Phone test: `docs/progress/m3b-phone-test.md`. 9. Mailbox test, Amazon SES request.

## Found in the night (for the morning report)
M3b's browser tests found product defects that no unit test saw: the test submitted itself after a jump of the device clock (since D1), the status code was never sent
(since M2), a new recording was sent after the old one, help and withdrawal could take the test screen away on a weak network, and recordings could stay on the device
after a slow reload. Fixes with tests are on `m3b/integration` or on `m3b/parts` and `m3b/status-fix`; the last ones were being reviewed at 00:55. The full history was
scanned for three kinds of secrets the scanner misses: clean.

## Limits and rules of the founder
Full speed up to 98 % of the 5-hour limit, then rest until the reset; they reset the weekly limit themselves, never ask for it. "Don't compromise with quality."
Close no program of theirs; their GMH chats are not ours. This chat hands over at 80 % of its context.

## Prompt for the next supervisor
```
You are the SUPERVISOR of the Trace autopilot. Read CLAUDE.md, docs/AUTOPILOT.md, then docs/progress/HANDOFF-SUPERVISOR.md and docs/build-notes.md section 0 on
trace/m1/integration. The repo wins over the handoff. Check in five lines: the tips above, the last CI runs, memory and Docker, ListAgents. Introduce yourself to the
running chats, go on with "Next steps", and bring me the open decisions in one message.
```
