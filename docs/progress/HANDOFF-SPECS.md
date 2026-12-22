# HANDOFF — spec chat C (M4, M5, M7) — 2026-12-22

Docs only. Branches `m4/spec`, `m5/spec`, `m7/spec`, all cut from `ec7a7c7`. The branch tips win over this file.

| Spec | State at this commit | Left |
| --- | --- | --- |
| M4 `specs/m4-capture-integrity.md` | revision 3, `7ffea1e`. First reviews 3 × BLOCK → rev 2; re-reviews 2 × BLOCK (narrow) → rev 3; targeted check PASS WITH FINDINGS (X-1 to X-9, all fixed) | one look at the X-1 fix (accommodation not inferable), then the approval line |
| M5 `specs/m5-scoring.md` | revision 2, `699a28c`. First reviews 3 × BLOCK, all findings folded in (§1.6) | confirming re-review (running), fixes, approval line |
| M7 `specs/m7-compliance.md` | revision 2 in this commit: spec and database first reviews (both BLOCK) folded in | security first review (running), its fixes, one confirming re-review, approval line |

How to go on: read the branch tip with `git show`, give reviewers the commit id, two reviewers at a time, no code writers.
Then send the founder rows (M4 §15, M5 §14, M7 §13) to chat A, which owns `FOUNDER-QUEUE.md`.
Note for chat B (M3b): the mirror's `photoSkippedReason: 'accommodation'` names the kind of accommodation in `mirror.json` (m3b B-9 against B-10).
