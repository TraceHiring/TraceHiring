# HANDOFF: supervisor of the Trace autopilot (night of 23 to 24 December 2026)

Written by the chat "Trace M8 closed beta supervisor". The repo wins over this file. State at 08:00 IST on 24 December.
Since 08:00 IST the second supervisor chat runs the autopilot: "Trace supervisor 2: M3b to closed beta" (session
`local_6dcf62fe-36fd-41e3-a528-74ecba47b571`). Reports and questions go there.
Goal: the closed beta (M8), quality before speed. The supervisor writes no product code: it starts chats, settles rulings, reads diffs and CI
runs, merges into `main` only with the founder's yes in its own chat, and brings decisions in one message with a recommendation and a default.

## PAUSED by the founder on 24 December, about 12:50 IST: how to start again
The founder has other work and saves the limit. Every working chat was told to finish its step, push and rest until a message that starts with "RESUME". Nothing runs but two runs on GitHub.
Only when the founder says "start", in this order:
1. **M3b first.** Read on `e77d8b6d` (final candidate; full verify exit 0 on `9a3cd41c`, after it only documents): Linux CI 51533488094 with `e2e-local` and the first run of the report check, and
   the outage run 51534189933. Both green: "RESUME" to M3b REVIEW (`local_4cf52eb3-1724-42fa-b66c-7c3d83e5230c`), which finishes confirmation 2. Red: read why; building goes to M3b BUILD 8.
2. "RESUME" to **M4 BUILD 1c** (`local_d668c604-cee9-4b6c-af3a-f76056baf7f5`) and **M5 BUILD 1** (`local_a6f63dfd-2e81-4ea8-9fea-f7d320b0ad8e`): each goes on at "next" in its handoff. M5 has T1's
   writer on a branch of its own. The full-verify slot is free; one database at a time while less than 3 GB of memory are free.
3. "RESUME" to **M8 SPEC** (`local_5a5ed03a-9d4a-4723-8399-c5b40253532d`) when one of the three slots is free; then the noon answers to M6 SPEC (list under "Rulings").
4. M3b confirmed and both runs green: tell the founder in plain words what the merge deploys to staging, get the short yes, then "Next steps" 4 and 5.
Reserves, opened and waiting, no work without need: M5 BUILD 2 (`local_181a6dd1-2bee-4c3f-9749-b4a441124d45`), M4 BUILD 2 (`local_73b0eb5c-2f32-424f-ada9-f0245ccb0b09`), M3b BUILD 8
(`local_96c3fc0e-5785-491b-be2f-6e025da1347b`). Open with the founder: the Amazon test call; a yes to archive the finished chats.

## Where everything is
| Part | Branch | State on 24 December, about 08:00 IST |
| --- | --- | --- |
| `main`, staging | `b87dc941` | up to M3a |
| M3b | `m3b/integration` `f4182342` (product code `765288dc`, green) | REVIEW: BLOCK, 2 High, 9 Medium, 15 Low (`docs/reviews/M3b.md` on `m3b/review`); FIX round runs |
| M4, M5 | `m4/prep`, `m5/prep` | prepared; start as in "Next steps" |
| M6 | `m6/spec` | approved; DC-M6-12 is a day-one check |
| M7 | `m7/spec` `c99400b6` | revision 6 approved by the founder on 24 December with its defaults |
| M8 | `m8/spec` `f116df86` | approved by the founder on 24 December with the answers in build-notes section 0 |

## Chats
- **M3b BUILD 6** finishes the FIX round (up to 92 % of its context): database gate green, full verify runs on `9a3cd41c` since about 12:30 IST; it then pushes and names the final commit. I start
  the outage run on that commit and send it to the reviewer. **M3b BUILD 8** (`local_96c3fc0e-5785-491b-be2f-6e025da1347b`) has read everything and waits for "GO M3b BUILD 8": findings of
  confirmation 2, the close documents, then the two hardening pieces (it needs my word on frozen files). State of every finding: `docs/progress/m3b-fix-round.md`.
- **M3b REVIEW**: PASS WITH CONDITIONS on `fba3f648` for the start of M4 and M5; both High findings and REV-9 closed. It rests until the final commit is named, then writes confirmation 2.
  Outage run 51505005136 on `fba3f648`: both gates passed (20 and 30 minutes). The red `m3b-withdrawal` test in it was a race in the test, proved and fixed (`86392ae0`). New: REV-28 (Medium,
  a question lost in a short outage is not asked for again), with BUILD 6; REV-29 (Low) accepted with conditions, owner M8.
- **M4 BUILD 1b** (`local_91b94795-45e4-4ffb-930a-61444c829764`) leads M4 since 24 December, about 11:45 IST; BUILD 1 is full and rests. The bridge is built, reviewed three times, fixed and
  confirmed (PASS for spec, security, database) at `c735ab29`; Linux CI 51524197062 on it is green in all five jobs, read by me. BUILD 1b works on Wave 0,
  steps 1 and 2; its step 3 (M4-a to M4-c) and the full verify wait for the final M3b commit and for the slot. My answers to its questions: shared notes, `m4-bridge-review.md`.
  M3b's migrations: 20261224140000 to 195959. I name the commits that M4 merges forward.
- **M5 BUILD 1** (`local_a6f63dfd-2e81-4ea8-9fea-f7d320b0ad8e`) started from `c735ab29` on 24 December, 12:05 IST, with `m5-start-notes.md` of the shared notes and the scratch server
  `m3b_jobs`. Light work only until M3b's full verify is through (1.1 GB of memory free at noon). It owes early: the AWS steps for the founder in plain words. PREP, M6 SPEC, M8 SPEC rest.
- New chats can only be started right after a message of the founder. A command that opens a permission prompt stops a chat until somebody clicks: at night use none.

## Next steps, in order
1. Done on 24 December: both High findings confirmed, M4 started.
2. Rest of the FIX round, a chaos run on the final commit (`gh workflow run ci.yml --ref m3b/integration -f run_m3a_chaos=true -f run_e2e=false`), confirmation, full verify, CI green.
3. PREP's last look (list at the top of `docs/progress/m4-prep/rechecks.md`).
4. Merge M3b into `main` by pull request with a merge commit: **the founder said yes for exactly this case.** Before it: `e2e-local` read on the exact commit, REV-17 done,
   a grievance contact for every org on staging. Then tag `m3b-reviewed`, watch the staging deploy, check it, switch on "Require branches to be up to date" (ruleset 25633431).
5. Phone test with the founder: `docs/progress/m3b-phone-test.md`. Ask whether an iPhone can be borrowed.
6. Done on 24 December: the bridge is reviewed and green (`c735ab29`), M5 started.
7. After the FIX round two small hardening pieces: a limit on member invites (M2-45); no password for a privileged user before a second factor (A-M0b-11).

## Rulings of this chat that are easy to lose
- File ownership exactly as M4 spec 12.3. The scoring worker reads `session_items.attempt` only.
- Which voice attempt counts: M5-12. The offer of a retake after `interrupted` stays, also when every piece arrived.
- Guards and tests are never exempted or loosened: change the text or the route.
- ADR numbers: 036, 037 M4; 038 M5; 039, 042 M6; 040, 041 M7; 043 coverage tool; next free 044.
- M3B-REV-14 (24 December): W2-2 stands, a reviewer does not read the consent row of a withdrawal (M3b FIX round). They can still read `state` and `withdrawn_at` of the
  session (read in the SQL, not run); M6-40 decides that, owner M6.
- M3B-REV-18 (24 December): accepted as Low for the beta, looked at again before M8. No details in the repo.
- To send with "GO M4 BUILD 1" and "GO M5 BUILD 1": the new sentences of 24 December in `specs/m8-register.md` section 7 on `m8/spec` (M4: the notice says who grades what;
  M5: without a speech vendor a spoken answer is held for a person at once). Also: reports go to the second supervisor chat, not to the first.
- Accepted for the beta, with a row in M3b's summary: W3-LOW-1 (owner M4), LAST-1, LAST-4, the unused rights of the coverage note (owner M8, no revoke now).
- M3B-REV-17 (24 December): `set local lock_timeout = '5s'` is the first statement of every M3b migration and of all later ones; a rule in `check-migrations.mjs` demands it. No M3b file
  was on staging or `main` when they were changed.
- No manual start of the workflow with the e2e jobs on staging before its report check exists (M8 register R-41); the local browser job gets the check in the M3b fix round.
- `private.current_integrity_bundle()` answers 'b1' until M4's streams S1 to S6 are merged; the switch to 'b2' is part of M4's exit gate.
- Founder checks of M4 (typing on the phone, page in the background): drafted in the shared notes, wait for M4's test page; not before.
- **Still to pass on, when a chat is free (documents only):** the founder's noon answers of 24 December to M8 SPEC (all rows; the store for logs needs an ADR and a stream; the gate rows R-75, R-83,
  R-80; G-14 with the fallback "people grade") and to M6 SPEC, which also keeps the M7 spec (no promise that a deletion reaches the logs; all periods as settings, because rule 8(3) of the DPDP
  Rules may ask for one year from about May 2027; people may grade all written answers). M4 and M5 have them. Research: shared notes, `founder-answers-2026-12-24-noon.md`.
- Support line: the mailbox works by the founder's word; set `VITE_TRACE_SUPPORT_EMAIL` for staging with the M3b deploy.
- Order of a staging deploy: as CI does it. Set a grievance contact for every org there before the first M3b deploy. Synthetic data only.

## Founder: open
All decisions of 24 December are in build-notes section 0. Open: the phone test, the mailbox test, the people and accounts of the queue row of 24 December (texts for them "later"), which rule
about phones the plan means. The founder likes questions as multiple choice, with the recommended answer first.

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
