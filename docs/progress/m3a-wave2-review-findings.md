# M3a Wave 2 review findings (BUILD 3)

Owner is the lead unless a row names another. “Fixed” names the commit; “to fix” is in the running fix round.

## Sweep marks (`e2e282e`, `9c025d2`)
| Finding | State |
| --- | --- |
| Database M-1 (Medium): marks lock invitations out of the order the drive functions use, so a deadlock is possible | Fixed `0e730df` |
| Security Low: all marks written once at the end; a killed run marks nothing | Fixed `0e730df` (every 10 sessions) |
| Database L-1 (Low): the consent lock is pinned by its text only | Open, BUILD 4: two concurrent consents (already in the Wave 1 table) |

## C4a buffer and recovery (`38d7a33..00a3151`): security BLOCK, spec BLOCK
| Finding | State |
| --- | --- |
| H1 (High, both reviews): a store slow to open counts as empty; its edits are skipped and later land in newer text | To fix (W2-16.1); the edge half is W2-15 |
| H2 (High, spec) = M1, M2 (Medium, security): an older tab's or device's tail is carried over newer edits | Edge: fixed `17a66c0` (W2-15). App: a dropped stream stays dropped, to fix |
| Security M3 (Medium): one refused event drops every later answer of its stream without a word | To fix (W2-16.2, W2-16.3) |
| Spec M1 (Medium): 413 on a carry has no test | To fix |
| Security L1: `Retry-After: 0` floods; no upper bound | To fix (1 to 60 s) |
| Security L2: a device clock set ahead defeats the 4 h deletion | To fix |
| Security L3: ten `unexpected` answers end recovery as `network` | To fix: retried for as long as the page is open |
| Spec L1: six behaviours no test pins | To fix: a test, or the code goes |
| Spec: the fake edge has no v2 sections, unserved items, size limits, option checks | To fix where a rule touches them; the rest stated in its header; real edge in BUILD 4 E2E |

The halving of a carry batch on 400 or 413 is accepted (spec review); W2-16.2 now goes further.

## C4b screens and client (`38d7a33..6ad8f5c`): security BLOCK (one finding older than this work), spec PASS WITH FINDINGS
| Finding | State |
| --- | --- |
| Security 1 (High, rule 5, since D1): a stored session wins over a new link, so a second candidate in the tab gets the first one's test | To fix (W2-17). Also on `d1/integration`, `m1/integration`, `m2/integration`: closes with the M3a merge |
| Security 2 (Medium) = spec M1: a confirmed submit goes on although edits were lost | To fix (W2-18) |
| Security 3 (Medium): signals raised between streams are lost if the session turns out suspended | To fix |
| Spec M2, M3 (Medium): “kept on this device” and “your time is paused” shown when untrue | To fix (W2-19) |
| Spec M4 (Medium): keyboard focus lost at the pause | To fix |
| Security 4 to 8 (Low): ack of another stream, half-valid answers, stale boot session, `Retry-After: 0`, guard claims | To fix |
| Spec L1 to L5 (Low): lost edits not told on the hold screen or receipt, clock during recovery, forgotten submit, untrue “saving” line, late timers | To fix |
| Writer's question: section transition ending on a screen that waits for a click | W2-20 |
| `enqueuedSeq` ignores trailing heartbeats (narrows R5-59 d) | Accepted: follows from W2-13, harmless |
