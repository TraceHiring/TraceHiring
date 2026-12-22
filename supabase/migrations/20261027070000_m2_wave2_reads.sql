-- M2 Wave 2 reads (spec specs/m2-scheduling-invites.md revision 5 §3.3, §5, §6.5; binding rows R5-23, R5-31, R5-44,
-- R5-64 b, g, R5-65 b, R5-66 d). Lead part of BUILD 3 (Wave 2), 2026-11-28.
-- Provisional timestamp (R5-3): re-timestamped after the newest M1 file before M2 CLOSE.
--
-- 1. private.invitation_window(p_invitation) is widened (R5-66 d): it keeps mode, nb, na, lobby_opens_at and drive_end
--    and adds the drive's status, deadline_at and self_reschedule_allowed and the invitation's self_reschedules_used,
--    so the api can tell window_missed, reschedule_offer and closed apart and fill schedule.deadlineAt (R5-23, R5-64 b).
--    Still DEFINER, search_path '', bound to private.api_org_id(), drive rows only, EXECUTE trace_api only. A changed
--    result type needs DROP + CREATE; nothing in the database depends on the function (no view, policy or function
--    names it), and the api reads it by column name.
-- 2. public.results_page(p_test, p_after, p_limit) (R5-44, R5-65 b): the results list in D1's score-first order,
--    paged by keyset. SECURITY INVOKER, so the caller's staff RLS on reports, sessions, invitations and quality cards
--    applies exactly as it does to D1's reads (services/api/src/modules/reports/results.ts). Answer Quality only
--    (rule 1): the score comes from the public quality card; no integrity table or column is read. LANGUAGE sql has no
--    RAISE, so a bad p_limit or cursor fails as a cast of 'TRACE_BAD_INPUT: <reason>' (SQLSTATE 22P02, the reason in
--    the message); the guard expression is evaluated by LIMIT before any row is read, so an empty page still refuses.

-- ===== 1. invitation_window, widened =====
drop function private.invitation_window(uuid);

-- invitation_window (R5-63, R5-66 d): scheduled [starts_at, +window], lobby lobby_opens_minutes early; open window
-- [opens_at, drive end], lobby from opens_at. Plus the drive's status, deadline and reschedule switch and the
-- invitation's reschedule counter (Wave 2, R5-23, R5-64 b).
create function private.invitation_window(p_invitation uuid)
returns table (
  mode public.drive_mode,
  nb timestamptz,
  na timestamptz,
  lobby_opens_at timestamptz,
  drive_end timestamptz,
  drive_status public.drive_status,
  deadline_at timestamptz,
  self_reschedule_allowed boolean,
  self_reschedules_used smallint
)
language sql
stable
security definer
set search_path = ''
as $$
  select d.mode,
    case when d.mode = 'scheduled' then s.starts_at else d.opens_at end,
    case when d.mode = 'scheduled' then s.starts_at + make_interval(mins => s.start_window_minutes)
         else private.drive_end(d.org_id, d.id) end,
    case when d.mode = 'scheduled' then s.starts_at - make_interval(mins => s.lobby_opens_minutes) else d.opens_at end,
    private.drive_end(d.org_id, d.id),
    d.status,
    d.deadline_at,
    d.self_reschedule_allowed,
    i.self_reschedules_used
  from public.invitations as i
  join public.drives as d on d.org_id = i.org_id and d.id = i.drive_id
  left join public.slots as s on s.org_id = i.org_id and s.id = i.slot_id
  where i.org_id = private.api_org_id() and i.id = p_invitation
$$;
revoke execute on function private.invitation_window(uuid) from public, anon, authenticated, service_role;
grant execute on function private.invitation_window(uuid) to trace_api;

-- ===== 2. results_page =====
-- Order (D1 byScoreDesc): score desc with pending rows last, then the newest submit, then report id ascending. The
-- submit time is compared at millisecond precision, as D1 compares Date.parse values (fix round 1, DB-5; rule 6): two
-- submits in the same millisecond are a tie broken by report id, and the cursor's submittedAt is cut to the millisecond
-- too, so a cursor built from the function's own value or from the contract row (milliseconds) skips no row. A row
-- is pending when the report has no quality card (D1 also treats a card for another session as pending; the reports
-- foreign key (org_id, quality_card_id, session_id) already rules that out, and the join keeps the check anyway).
-- p_after null is the first page; otherwise {"score": int 0..100 | null, "submittedAt": ISO with offset, "reportId":
-- uuid}, exactly those keys, built by the api from the last row of the previous page, and the page holds the rows
-- strictly after it in that order. p_limit is 1..200 (R5-31).
-- Reports are pinned to the test's own org (fix round 1, DB-2) so the planner reaches them through an org-leading
-- index (reports_test_idx (org_id, test_id) or another, as statistics decide) instead of reading every org's reports;
-- tests has the same staff/reviewer RLS arms as reports, so
-- what a caller sees does not change. That org is the TEST's, not the caller's path org: RLS shows a member of two orgs
-- both orgs' rows, so the api must confirm the test belongs to the path org before calling (SEC-W2L-2; D1 read.ts
-- R3-8 pattern), and the binding signature (R5-65 b) carries no org argument.
create function public.results_page(p_test uuid, p_after jsonb, p_limit int)
returns table (
  report_id uuid,
  candidate_label text,
  submitted_at timestamptz,
  score int,
  meets_cutoff boolean
)
language sql
stable
security invoker
set search_path = ''
as $$
  with arg as materialized (
    select
      coalesce(p_limit between 1 and 200, false) as limit_ok,
      case
        when p_after is null then true
        when pg_catalog.jsonb_typeof(p_after) <> 'object' then false
        else coalesce(
          p_after ?& array['score', 'submittedAt', 'reportId']
          and (p_after - array['score', 'submittedAt', 'reportId']) = '{}'::jsonb
          and (pg_catalog.jsonb_typeof(p_after -> 'score') = 'null'
            or (pg_catalog.jsonb_typeof(p_after -> 'score') = 'number'
              and (p_after ->> 'score') ~ '^(0|[1-9][0-9]?|100)$'))
          and pg_catalog.jsonb_typeof(p_after -> 'submittedAt') = 'string'
          and (p_after ->> 'submittedAt')
            ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$'
          -- The shape alone lets an impossible date, hour or offset through (2026-02-30, 25:00, +99:99), and the cast in
          -- cur would then fail as 22007/22008/22009; a soft input check keeps every bad cursor a TRACE_BAD_INPUT
          -- (fix round 1, DB-4, SEC-W2L-3, W2L-2; pg_input_is_valid never raises for these types).
          and pg_catalog.pg_input_is_valid(p_after ->> 'submittedAt', 'timestamptz')
          and pg_catalog.jsonb_typeof(p_after -> 'reportId') = 'string'
          and (p_after ->> 'reportId') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          and pg_catalog.pg_input_is_valid(p_after ->> 'reportId', 'uuid'),
          false)
      end as after_ok
  ),
  -- The refusal casts carry a STABLE term (current_setting) so the planner never folds them while they are unused.
  cur as materialized (
    select
      case
        when not a.limit_ok then
          ('TRACE_BAD_INPUT: p_limit must be between 1 and 200'
            || pg_catalog.left(pg_catalog.current_setting('search_path'), 0))::int
        when not a.after_ok then
          ('TRACE_BAD_INPUT: p_after is not a results cursor'
            || pg_catalog.left(pg_catalog.current_setting('search_path'), 0))::int
        else p_limit
      end as lim,
      case when a.after_ok and p_after is not null then (p_after ->> 'score')::int end as after_score,
      case when a.after_ok and p_after is not null
        then pg_catalog.date_trunc('milliseconds', (p_after ->> 'submittedAt')::timestamptz) end as after_at,
      case when a.after_ok and p_after is not null then (p_after ->> 'reportId')::uuid end as after_id
    from arg as a
  )
  select r.id, i.candidate_label, s.submitted_at, q.score::int, q.meets_cutoff
  from cur as c
  cross join public.reports as r
  join public.sessions as s
    on s.org_id = r.org_id and s.id = r.session_id and s.submitted_at is not null
  join public.invitations as i on i.org_id = s.org_id and i.id = s.invitation_id
  left join public.quality_cards as q
    on q.org_id = r.org_id and q.id = r.quality_card_id and q.session_id = r.session_id
  cross join lateral (select pg_catalog.date_trunc('milliseconds', s.submitted_at) as ms) as sm
  where r.test_id = p_test
    and r.org_id = (select t.org_id from public.tests as t where t.id = p_test)
    and (
      c.after_at is null
      or (c.after_score is not null and (
        q.score is null
        or q.score < c.after_score
        or (q.score = c.after_score and (
          sm.ms < c.after_at or (sm.ms = c.after_at and r.id > c.after_id)))))
      or (c.after_score is null and q.score is null and (
        sm.ms < c.after_at or (sm.ms = c.after_at and r.id > c.after_id)))
    )
  order by q.score desc nulls last, sm.ms desc, r.id asc
  limit (select c2.lim from cur as c2)
$$;
revoke execute on function public.results_page(uuid, jsonb, int) from public, anon, service_role;
grant execute on function public.results_page(uuid, jsonb, int) to authenticated;
