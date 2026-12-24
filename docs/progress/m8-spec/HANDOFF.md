# HANDOFF: M8 spec (closed-beta gate), 2026-12-24

Branch `m8/spec` from `trace/main` = `b87dc941`. Documents only. The repo wins over this file. Coordination: the chat "Trace supervisor 2: M3b to closed beta" (since 2026-12-24, 08:00).

## Where we are
- Phase **SPEC done**, revision 4. Main file `specs/m8-beta-gate.md`; parts `m8-register`, `m8-load-test`, `m8-operations`, `m8-release`, `m8-production`, `m8-people`. Working papers `rows-a.md` to `rows-d.md` (408 collected checks).
- Reviews: done. Last verdict **PASS** on `ff860ae6`; the record stands at the end of the main file. **The founder approved the plan on 2026-12-24**, on a summary in plain words, not on the text.
- Answers: main file §8.1. Revision 4 records them and was not reviewed again. Seven rows are "default, not asked" (F-M8-9, 11, 13, 15 to 18); 11 and 18 hold the gate closed as they stand. Also unasked: the private place, the daily limit for grading, the first job. Nothing was run, bought or created.

## Rules of this branch
- Rows about an **open weakness** name only id, area and owner; the detail goes to the supervisor by message. Commits `e751ab45` to `41fa2dc7` were too precise; their history stays (supervisor, 2026-12-24).
- Never lower a plan target or a rule: that is a founder row, and its default is the strict reading.
- Commit lines at most 100 characters; plain push with the `gh` helper; no `pnpm verify` here. The local file `.claude/allow-red` (git-ignored) keeps the Stop hook from running it in this worktree.

## Next steps
1. When M3b, M4, M5, M6 or M7 change: read the register, section 7, and the parts that name them.
2. When a row of "default, not asked" is answered: move it into the table of §8.1 and change what it touches. Two new hand-over sentences wait for M4 and M5 (register, section 7).
3. Before M8 BUILD 1: AT-M8-R1 (search again), then the day-one checks.

## Good to know
- Every id is checked by a small script (each collected id stands in the register; every AT, R, DC, F and L-T that is named exists). M8 builds it as `scripts/check-register.mjs`.
- Outside facts carry their date. Prices and limits are read again on day one (DC-M8-1).
- Marked [est]: our arithmetic. The two that matter most: 140 starts a second with today's 5 connections, and 100 s for the first stage when 20,000 finish together with 30 connections.
