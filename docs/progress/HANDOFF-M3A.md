# HANDOFF — M3a SPEC (parallel docs-only chat, 2026-11-28)

Written by the parallel M3a SPEC chat. It does not replace `docs/progress/HANDOFF.md` or `LOG.md`, which the M1/M2 lead chat owns.

## State
- Milestone **M3a · Session authority**, phase **SPEC: done**. `specs/m3a-session-authority.md` **revision 3, approved by autopilot reviewers** (approval line at the end of §16).
- Branch **`m3a/spec`**, cut from `trace/m2/integration` @ `5977902`; docs-only commits; pushed to `trace`. No upstream is set (so a bare `git push` cannot hit `m2/integration`).
- Nothing here touches code, migrations, packages, `m1/integration`, `m2/integration`, `d1/integration` or `main`. No `pnpm verify`, `supabase` or test run was made (docs only; the M1/M2 chat owns the local stack).

## Commits on `m3a/spec` (`git log trace/m2/integration..trace/m3a/spec`)
- `d441003` revision 1 draft + FOUNDER-QUEUE F-M3a-1…4
- `c352128` revision 2 (first reviews: spec, database, security all BLOCK; §1.6) + F-M3a-5, F-M3a-6
- `63f749c` revision 3 (confirming re-reviews all PASS WITH FINDINGS; §1.7)
- `d977e64` final check's four Low items fixed; approval recorded
- this handoff commit

## Founder rows added (`docs/progress/FOUNDER-QUEUE.md`; none blocks BUILD, defaults are built)
- F-M3a-1 (rules 2, 4): live revoke of a running test — default: not built.
- F-M3a-2: milestone for the recruiter's "new attempt" on a test put on hold — default M6.
- F-M3a-3: staging go-ahead (and Workers Paid if DC-M3a-3 says so) for the 1–2k session load test — an M3a **exit-gate** item; blocks M3a CLOSE unless accepted as deferred.
- F-M3a-4: two staging Hyperdrive configs (`candidate_gateway_login`, `api_link_login`; 8th and 9th of 10).
- F-M3a-5: FYI accepted risk "silence earns time" under Q38.
- F-M3a-6: daily evidence roots and `retention_class` tags — default M7.
- Spec OPEN: OPEN-M3a-1 (ABH-30 "Done when" only in Linear), OPEN-M3a-3 (legacy mirror allowance removed after CLOSE).

## Decisions worth knowing before BUILD (spec §1.4, §1.6, §1.7 win over this list)
- Credit = whole outage > 120 s, ≤ 30 min / 3 resumes; past the limits → `suspended_awaiting_reschedule` with a bounded tail window; streams retire at an outage and the app re-attaches; policy pinned as `conn-v1`.
- Candidate gateway = a module of `services/api` with its own login; production age/consent writes run as `trace_candidate`; `trace_api` keeps its grants (and `private.mirror_session` its EXECUTE) until M3b so existing fixtures stay valid.
- Separate `api_link_login` connection budget for link routes; `LINK_LIMITER` 1,000 per 10 s per route per location.

## Next step
**M3a BUILD 1 (Wave 0), only after M2 Wave 2 (B2 api, B3 jobs, B6 candidate app) is merged into `m2/integration`.** Cut `m3a/integration` from that `m2/integration` SHA, merge `m3a/spec` into it (docs only), then follow spec §13.2: fixture survey, pgTAP red first, migrations M3a-a/b, MT-16 and MT-11 changes, contracts and the four shared modules, ADR-030 amendment 2, ADR-031 amendment 2, ADR-032 amendment 1, logins/Hyperdrive/wrangler wiring, chaos harness, day-one checks DC-M3a-1…6, then the Wave 1 pre-flight. Re-derive every D1/M1/M2 body from its newest merged version, not from the spec text.
