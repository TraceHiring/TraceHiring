# M3a Wave 2 review findings (BUILD 3)

Owner is the lead unless a row names another. Every “to fix” below was fixed test first in the fix rounds: C4a on
`m3a/c4-buffer` (`94e881a`, `eb8636b`), C4b on `m3a/c4-app` (`a8c6124`); W2-15 at the edge in `17a66c0` and `b467af2`.

## Sweep marks (`e2e282e`, `9c025d2`)
| Finding | State |
| --- | --- |
| Database M-1 (Medium): marks lock invitations out of the order the drive functions use, so a deadlock is possible | Fixed `0e730df` |
| Security Low: all marks written once at the end; a killed run marks nothing | Fixed `0e730df` (every 10 sessions) |
| Database L-1 (Low): the consent lock is pinned by its text only | Open, BUILD 4: two concurrent consents (already in the Wave 1 table) |

## C4a buffer and recovery (`38d7a33..00a3151`): security BLOCK, spec BLOCK
| Finding | State |
| --- | --- |
| H1 (High, both reviews): a store slow to open counts as empty; its edits are skipped and later land in newer text | Fixed (W2-16.1); the edge half is W2-15 |
| H2 (High, spec) = M1, M2 (Medium, security): an older tab's or device's tail is carried over newer edits | Edge: fixed `17a66c0` (W2-15). App: a dropped stream stays dropped |
| Security M3 (Medium): one refused event drops every later answer of its stream without a word | Fixed (W2-16.2, W2-16.3) |
| Spec M1 (Medium): 413 on a carry has no test | Fixed |
| Security L1: `Retry-After: 0` floods; no upper bound | Fixed (1 to 60 s) |
| Security L2: a device clock set ahead defeats the 4 h deletion | Fixed |
| Security L3: ten `unexpected` answers end recovery as `network` | Fixed: retried for as long as the page is open |
| Spec L1: six behaviours no test pins | Fixed: a test, or the code goes |
| Spec: the fake edge has no v2 sections, unserved items, size limits, option checks | Fixed where a rule touches them; the rest stated in its header; real edge in BUILD 4 E2E |

The halving of a carry batch on 400 or 413 is accepted (spec review); W2-16.2 now goes further.

## C4b screens and client (`38d7a33..6ad8f5c`): security BLOCK (one finding older than this work), spec PASS WITH FINDINGS
| Finding | State |
| --- | --- |
| Security 1 (High, rule 5, since D1): a stored session wins over a new link, so a second candidate in the tab gets the first one's test | Fixed (W2-17). Also on `d1/integration`, `m1/integration`, `m2/integration`: closes with the M3a merge |
| Security 2 (Medium) = spec M1: a confirmed submit goes on although edits were lost | Fixed (W2-18) |
| Security 3 (Medium): signals raised between streams are lost if the session turns out suspended | Fixed |
| Spec M2, M3 (Medium): “kept on this device” and “your time is paused” shown when untrue | Fixed (W2-19) |
| Spec M4 (Medium): keyboard focus lost at the pause | Fixed |
| Security 4 to 8 (Low): ack of another stream, half-valid answers, stale boot session, `Retry-After: 0`, guard claims | Fixed |
| Spec L1 to L5 (Low): lost edits not told on the hold screen or receipt, clock during recovery, forgotten submit, untrue “saving” line, late timers | Fixed |
| Writer's question: section transition ending on a screen that waits for a click | W2-20 |
| `enqueuedSeq` ignores trailing heartbeats (narrows R5-59 d) | Accepted: follows from W2-13, harmless |

## Confirming re-review of the merged wave (`c3b42b9`)
Security: BLOCK on two leftovers of W2-17, every other security finding closed.
| Finding | State |
| --- | --- |
| High (rule 5): after a damaged link the stored session stayed, so a plain reload opened it | Fixed: a damaged link clears it |
| Medium (rule 5): the browser's back/forward cache may restore another candidate's page | Fixed: it shows nothing and loads again. Seen in happy-dom only; **a real-browser case is owed by BUILD 4** |
| Low: a damaged link in an open page is dropped without a word | Accepted: clearing would let a stray fragment end a running test |
| Low: the same link did nothing on a screen that asks to open it | Fixed |

Spec: PASS WITH FINDINGS (2 Medium, 3 Low), all fixed test first after `15f5e68`:
| Finding | State |
| --- | --- |
| Medium: a page loaded after the edge deleted the key counts no lost edits | Fixed: a stored record says whether it holds an edit; `lockedEdits` |
| Medium: a second clean recovery erases the first one's loss | Fixed (W2-16.4) |
| Low: a held signal anchors a stream that got no ack, so honest edits are refused | Fixed at the edge (W1-17 amended) |
| Low: what was refused is forgotten when recovery ends as `network` | Fixed: `refused` on `end`, added up |
| Low: two test gaps (`lost +=`, the time clause of W2-15) | Fixed |

These last fixes (`15f5e68` and after) were checked by the lead's tests and mutations, not by another reviewer: M3a REVIEW covers them.
