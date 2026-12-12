# M3a Wave 0: live SQL bodies at `861bbf4` (read-only survey, 2026-12-11)

It updates §2 and §3 of `../m3a-wave0-preflight.md` (written at `a1b960f`). Verify an anchor before relying on it.
Files under `supabase/migrations/`: **T0** `20261012075545_m0b_tenancy`, **DA** `20261014065417_d1_authoring`,
**DI** `20261014094801_d1_invites_sessions`, **DR** `20261014151833_d1_results`, **MT** `20261023020000_m1_tests`,
**MD** `20261027050000_m2_drives`, **MM** `20261027060000_m2_messaging`, **W2** `20261027070000_m2_wave2_reads` (last).
M2 FIX edited MD and MM in place, so no new file appeared but bodies moved.

## Live definitions
| Object | Live at | Note |
| --- | --- | --- |
| `private.sessions_guard` | DI:558-615 | revoke :616; freeze list :599; terminal rule :605 |
| `private.invitations_guard` | **MD:881-1140** | four M2 FIX commits changed it; the spec's 901-914 is now MD:937-959 |
| `private.consents_guard` | DI:478-531 | role :493, org :498, replay no-op :501-507 |
| `private.audit` (10 args) | T0:330-376 | revoke :377-378; no caller passes args 8-10 by position |
| `private.sweep_pending` | DR:1092-1139 | 30 min :1109; state filters :1114, :1120; EXECUTE trace_worker :1141 |
| `private.mirror_session` | DR:918-1081 | unchanged in M3a |
| `private.outbound_messages_guard` | MM:158-198 | no role gate; needs no edit |
| `private.outbound_messages_audit` | MM:202-219 | role gate :210 |
| `private.plan_messages` (blocked_age cancel) | MM:364-417 | cancel :377-383 |
| `private.invitation_window` | W2:24-57 | bound to `api_org_id()` (:54); do not call it from `consent_grant_exp` |
| `private.invitations_label`, `invitations_book` | MD:739-875, MD:1194-1227 | |
| `private.job_org_id`, `api_org_id` | DA:95-104, :106-115 | |
| append-only recipe to copy | MD:1256-1272 | one function per table; row + statement trigger, both ENABLE ALWAYS |

Grants: sessions SELECT DI:1015, quality columns :1017, worker INSERT :1020-1022, UPDATE :1023, policies :1024-1038.
session_items SELECT DI:1041, INSERT :1044 and MT:1545. invitations grants DI:955-966, MD:1318-1323. consents grants
DI:995-1001, policies :1003-1012. USAGE on `private`: trace_api, trace_worker (DI:41), authoring, admin (m1_bank:48),
messaging (m2_contacts:20); not candidate, gateway, quality or integrity.
Derived (not queried) sessions CHECK names: `sessions_state_check` (:141), `sessions_check1` (:165) and
`sessions_check3` (:167) are the ones M3a drops; assert with `pg_get_constraintdef` first. Uniques :150-152.

## Live triggers (A = ENABLE ALWAYS; firing order is by name)
- invitations: BI `_label` A; BU `_guard` A; AFTER `_audit` I/U (not A), `_book` A (MD:1305), `_reschedule_event` A,
  `_schedule_messages` A (MM:422), `_upload_count` I (not A)
- consents: `_guard` BI A; `_append_only` BU/BD A; `_no_truncate` A · sessions: `sessions_guard` BI/BU A
- session_items: `_a_ai_gate` BI A, `_guard` BI/BU A, `_exposure` AI A · outbound_messages: `_guard` BU/BD A, `_audit` AU A

## Traps
1. `invitations_guard`: copy MD:881-1140 and nothing older. Keep :905-906 and :911-914 (`reminders_stale`), :918, the
   slot lock in id order **before** the role checks (:975-979, deadlock), :1002-1006, the live-grant check :1032.
2. `v_changed` is computed once (:894) before the guard mutates `new`. Arm (a) sees `{adult_self_declared}`; arm (b)
   sees `{session_id}` for D1 rows and `{session_id, session_grant_exp}` for drive rows. Use `<@`, not equality.
3. D1 rows: a null `consent_grant_exp` takes the :939 default and never reaches the :952 role check. Intended.
4. `consents_guard`: the replay no-op returns null, so an AFTER INSERT mint does not fire on a replay.
5. `private.audit`: DROP + CREATE, never an overload (every caller would become ambiguous). `p_candidate_id` last.
   Candidate paths pass `p_actor_kind => 'candidate'`; null falls through to `org_user` with the candidate's `sub`.
6. `outbound_messages_audit` skips `trace_candidate` silently today, and hard-codes `'system'`.
7. Do not recreate the invitations triggers without `adult_self_declared` in both column lists (rule 9).
8. `slots_guard`'s booked-only bypass (MD:350) precedes its role check, so a seat release works as `trace_candidate`.
9. sessions: `revoke select` also drops column grants, so re-grant after it. Leave `trace_worker` table-wide.
10. `sweep_pending`: keep the round-robin `row_number()` wrapper, `age_at`, and the `greatest(coalesce(...))` limit.
11. Catalog check file: one SELECT returning `branch, object, detail`; **no `;` anywhere** (use `chr(59)`), no `$q$`,
    read-only, and it also runs on staging as postgres. Fixtures: exactly one per branch,
    `fixtures/MT-16.<branch>.violation.sql`, objects prefixed `mt_16_`, no transaction control.
12. MT-11 gains no branch, so a new fixture file would be stray and fail: put its negative controls in
    `supabase/tests/catalog_probe.test.sql`, whose :349-1333 is a **byte-identical copy** that must change with it.
13. MT-16 regexes: exempt exactly `search_path=""` (MT-7 requires it); `\mset\M` also hits `update … set` and prose,
    so reuse MT-7's comment stripper; an unescaped `request.` hits `trace.request_id` in `private.audit`; the `cand_*`
    readers read `request.jwt.claims` and need an allow-list reason. A name closure misses triggers reached by DML
    (invitations_book → slots, plan_messages → outbound_messages, invitations_label → tests): follow DML targets.
    Known `set_config` callers: create_org T0:980, 990; add_member T0:1016, 1020; grant_staff_access
    `20261013133323:43,47`; test_versions_guard MT:904, 919; provision_invited_member m1_members:412, 416. `execute`:
    apply_audit_partition_rules T0:404-423; create_audit_partition T0:469, 487 (plus a `TimeZone` proconfig).
14. `rls_roles.test.sql:166` pins `trace_worker`'s exact table list, so `session_disconnects` changes it (missed by the
    spec and the pre-flight); `:198` is the exact EXECUTE pin.
15. Migration timestamps must exceed 20261027070000.
