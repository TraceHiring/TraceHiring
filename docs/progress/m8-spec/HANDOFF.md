# HANDOFF: M8 spec (closed-beta gate), 2026-12-24

Branch `m8/spec` from `trace/main` = `b87dc941`. Documents only. The repo wins over this file. Coordination: the chat "Trace supervisor 2: M3b to closed beta" (since 2026-12-24, 08:00).

## PAUSED on 2026-12-24 by the founder's wish, until a message of the supervisor that starts with "RESUME"
- **Done:** revision 5 with the founder's noon answers. A fresh spec review of it gave PASS WITH FINDINGS (3 High, 8 Medium, 7 Low); all 18 are worked in. **The fixes are not confirmed yet:** the same reviewer was still reading them at the pause.
- **Next:** work in what the confirmation says (its findings are added below when they come), write the review record of revision 5 at the end of `specs/m8-beta-gate.md`, report the final commit to the supervisor.
- **Open:** the table "Still open" in `specs/m8-beta-gate.md` section 8.1; the new hand-over sentences for M4 to M7 (register, section 7) still have to be passed on; ADR-047 is written in M8 BUILD 2.

## Where we are
- Phase **SPEC done**, revision 5. Main file `specs/m8-beta-gate.md`; parts `m8-register`, `m8-load-test`, `m8-operations`, `m8-release`, `m8-production`, `m8-people`. Working papers `rows-a.md` to `rows-d.md` (408 collected checks).
- Reviews: done. Last verdict **PASS** on `ff860ae6`; the record stands at the end of the main file. **The founder approved the plan on 2026-12-24**, on a summary in plain words, not on the text.
- Answers: main file §8.1. Revision 5 adds those of noon: two ways through the grading gate (§7.5), the store for security logs (`m8-operations.md` §3.1, ADR-047 to be written in BUILD 2), R-92 to R-94, G-15. What is still open stands in §8.1 in one table. Nothing was run, bought or created.

## Rules of this branch
- Rows about an **open weakness** name only id, area and owner; the detail goes to the supervisor by message. Commits `e751ab45` to `41fa2dc7` were too precise; their history stays (supervisor, 2026-12-24).
- Never lower a plan target or a rule: that is a founder row, and its default is the strict reading.
- Commit lines at most 100 characters; plain push with the `gh` helper; no `pnpm verify` here. The local file `.claude/allow-red` (git-ignored) keeps the Stop hook from running it in this worktree.

## Next steps
1. When M3b, M4, M5, M6 or M7 change: read the register, section 7, and the parts that name them.
2. When a row of "Still open" (§8.1) is answered: move it up and change what it touches. New hand-over sentences wait for M4, M5, M6 and M7 (register, section 7).
3. Before M8 BUILD 1: AT-M8-R1 (search again), then the day-one checks.

## Good to know
- Every id is checked by a small script (each collected id stands in the register; every AT, R, DC, F and L-T that is named exists). M8 builds it as `scripts/check-register.mjs`.
- Outside facts carry their date. Prices and limits are read again on day one (DC-M8-1).
- Marked [est]: our arithmetic. The two that matter most: 140 starts a second with today's 5 connections, and 100 s for the first stage when 20,000 finish together with 30 connections.
