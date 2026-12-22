# M3a BUILD 4 review findings (E2E and chaos)

Branch `m3a/b4-merge`. Three Opus reviews, 2026-12-22: security (the lead's changes), spec (all E2E specs), and a fresh
re-review of the fixes. Owner is the lead unless a row names another.

## Security review of `862a90d`, `4c0c50e`, `ab66b20`: BLOCK on F1, all fixed in `cc71192`
| Finding | State |
| --- | --- |
| F1 (High): the Sentry SDK drops an event equal to its last one, and one client lived as long as the isolate, so a second stranded session raised no alert. True of every repeated error of the jobs Worker since D1 | Fixed: a client per invocation, tested with repeated cron runs and queue batches; the re-review sent 20 of 20 (before: 3 of 20). The api keeps its cached client on purpose: there the drop limits a flood, and the first event still arrives |
| F2 to F4 (Medium): the runbook's alert rule, an R2 that cannot be read, damaged files | Fixed in `docs/infra/session-recovery.md`; `SweepEnqueueError` has a name of its own |
| F5 (Low): marks written before the report | Fixed |
| F6 (Low): a local try overwrote the gate's report file | Fixed: `m3a-chaos-try.json` |

## Spec review of `801ff74`: PASS WITH FINDINGS (3 Medium, 7 Low), fixed in `b86d745`
| Finding | State |
| --- | --- |
| Medium: only one candidate submitted while Postgres was cut | Fixed: both do, the reloaded one included |
| Medium (rule 5): after a link arrived in an open page only a heading was checked | Fixed: that candidate is walked to their own session on the same page |
| Medium: the device scan did not see other databases or stores | Fixed |
| Low: AT-M3a-15 “auto-submitted” for an open page | Ruling B4-1 extended; the bound is 10 s after zero |
| Low: four causes of flakes on a slow runner | Fixed |
| Low: “one session id” proved nothing; claims in headers; a runbook row | Fixed |

## Re-review of `cc71192` and `b86d745`: PASS WITH FINDINGS (5 Low), fixed in `bd2ddfb`
The runbook said the Sentry error covers every session the edge log names (not a tail lost after a hold); the device scan
skipped rows of other sessions; two absence checks waited; a camera call between the link and its check was not seen;
a wrong section was cited.

## Known limits and what no reviewer has seen
| Item | Owner |
| --- | --- |
| `bd2ddfb` (the five Low fixes) and the test limit in `apps/candidate/vitest.config.ts` were checked by the lead only | M3a REVIEW |
| `apps/candidate` pause tests ran close to the 5 s limit on CI (4.7 s) and one failed in run 51072890743; the limit is 30 s now, no assertion changed | closed |
| The power cut is a browser closed and opened on the same profile, not a killed process | accepted |
| No cron runs in the chaos job, so the sweep is not part of AT-M3a-13; unit and database tests cover it | accepted |
| `scripts/load/m3a-sessions.mjs` (AT-M3a-27, staging) is not written | lead, before M3a CLOSE unless the founder defers the gate (F-M3a-3) |
| No tool makes a session object deliver again after it gave up | lead, M8 at the latest |
