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
