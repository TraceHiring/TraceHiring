-- rls_m3b_extra_time (spec specs/m3b-candidate-experience.md §12 row rls_m3b_extra_time; §1.9 F-M3b-2; W0-4; B-11; §3.5; §5.2 extra_time_requests; I-M3b-3, I-M3b-4; AT-M3b-08). Synthetic data.
-- Org A's policy: 10 percent is automatic. ds: a scheduled-mode drive in workspace A1; w2: the workspace A2 version.
select pg_temp.pooltv('ta', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.pooltv('t2', pg_temp.id('A'), pg_temp.id('A2'));
select pg_temp.pooltv('tb', pg_temp.id('B'), pg_temp.id('BW'));
update public.org_policies set extra_time_auto_approve_max_pct = 10 where org_id = pg_temp.id('A');
select pg_temp.drive('ds', 'ta', 'scheduled');
select pg_temp.slot('s1', 'ds', 0.5, 20);
update public.drives set status = 'scheduled' where id = pg_temp.id('ds');
select pg_temp.cand('c' || n, pg_temp.id('A'), pg_temp.id('A1')) from generate_series(1, 6) as n;
select pg_temp.dinv('d' || n, 'ds', 's1', 'c' || n) from generate_series(1, 6) as n;
select pg_temp.agree('d' || n) from generate_series(1, 6) as n;
select pg_temp.cready('a' || n, 'ta') from generate_series(1, 9) as n;
select pg_temp.cready('n1', 'ta', false);
select pg_temp.cready('x1', 't2');
select pg_temp.cready('x2', 't2');
select pg_temp.cready('b1', 'tb');
update auth.users set email_confirmed_at = now() where id <> '00000000-0000-4000-8000-000000000006';

-- ===== Boundary =====
select is(pg_temp.policies('public.extra_time_requests') || ' ' || (select relrowsecurity from pg_catalog.pg_class where oid = 'public.extra_time_requests'::regclass), 'extra_time_requests_insert_candidate:a:trace_candidate extra_time_requests_select_api:r:trace_api extra_time_requests_select_candidate:r:trace_candidate extra_time_requests_select_staff:r:authenticated extra_time_requests_update_candidate:w:trace_candidate extra_time_requests_update_staff:w:authenticated true', 'RLS on, one policy per role and operation, no DELETE');
select is(pg_temp.privs('public.extra_time_requests', 'trace_candidate'), 'INSERT(choice,id,invitation_id,org_id,requested_pct) SELECT(choice,decided_at,decision_due_at,granted_pct,id,invitation_id,org_id,policy_max_pct,requested_at,requested_pct,status) UPDATE(choice)', 'DB-20: the candidate reads its request without who decided it, and writes the percentage and the choice');
select is(pg_temp.privs('public.extra_time_requests', 'authenticated'), 'SELECT(candidate_id,choice,decided_at,decided_by,decided_by_kind,decision_due_at,drive_id,granted_pct,id,invitation_id,org_id,policy_max_pct,reminded_at,requested_at,requested_pct,reschedule_used_at,status,workspace_id) UPDATE(status)', 'members read the request and write the decision only');
select is(pg_temp.privs('public.extra_time_requests', 'trace_api'), 'SELECT(choice,decision_due_at,granted_pct,id,invitation_id,org_id,policy_max_pct,requested_at,requested_pct,status)', 'the api reads what sessionGrant and the candidate''s own state need');
select is((select string_agg(r, ' ') from unnest(array['anon', 'service_role', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker', 'trace_candidate_gateway', 'trace_authoring_worker', 'trace_admin_worker']) as r where pg_temp.privs('public.extra_time_requests', r) is not null), null, 'DB2-16: no other role, the worker included, has a privilege of its own');
select is((select string_agg(tgname || ':' || tgenabled::text, ' ' order by tgname) from pg_catalog.pg_trigger where not tgisinternal and tgrelid = 'public.extra_time_requests'::regclass), 'extra_time_requests_after:A extra_time_requests_guard:A extra_time_requests_no_truncate:A', 'triggers: ENABLE ALWAYS');
select is((select string_agg(r || ':' || p.proname, ' ' order by r, p.proname) from pg_catalog.pg_proc as p cross join unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker', 'trace_candidate', 'trace_candidate_gateway', 'trace_authoring_worker', 'trace_admin_worker']) as r where p.pronamespace = 'private'::regnamespace and p.proname like 'extra\_time\_%' and has_function_privilege(r, p.oid, 'EXECUTE')), 'trace_worker:extra_time_reminder_result trace_worker:extra_time_reminders trace_worker:extra_time_sla', 'EXECUTE: the three job functions, for trace_worker only');

-- ===== The request (candidate, lobby token) =====
select is((select string_agg(left(pg_temp.c('a1', pg_temp.xt('a1', 25, 'ask'), t), 5), ' ') from unnest(array['session', 'portal']) as t), '42501 42501', 'I: not with a session or a portal token');
select is((select string_agg(distinct pg_temp.d('a1', pg_temp.xt('a1', 25, 'ask'), 'lobby', o), ' ; ') from unnest(array['{"typ": "session"}', '{"typ": "portal"}', '{"typ": null}', '{"org_id": null}', '{"invitation_id": null}', '{"candidate_id": null}', '{"candidate_id": "x"}']::jsonb[]) as o), '42501 TRACE_GUARD: the invitation is outside the claims', 'I: wrong typ, NULL or malformed claims');
select is(pg_temp.d('a2', pg_temp.xt('a1', 25, 'ask')) || ' ; ' || pg_temp.d('b1', pg_temp.xt('a1', 25, 'ask')), '42501 TRACE_GUARD: the invitation is outside the claims ; 42501 TRACE_GUARD: the invitation is outside the claims', 'I: not for another invitation, nor across orgs');
select is(pg_temp.c('n1', pg_temp.xt('n1', 25, 'ask')), '42501 TRACE_GUARD: the invitation is not ready for this answer', 'I: not before the consent');
select is(pg_temp.c('b1', pg_temp.xt('b1', 25, 'auto')) || '|' || pg_temp.xr('b1'), 'OK 1|auto_approved|auto|25|25|25|policy|-|t', 'B-11: within the policy (25 of 25): approved at once');
select is(pg_temp.c('a1', pg_temp.xt('a1', 25, 'ask')) || '|' || pg_temp.xr('a1'), 'OK 1|pending|ask|25|10|-|-|-|f', 'B-11: above the policy (25 of 10): pending');
select is((select concat_ws('|', decision_due_at = requested_at + interval '47 hours 55 minutes', requested_at = now(), r.workspace_id = i.workspace_id, r.candidate_id = i.candidate_id, r.drive_id is null, r.reminded_at is null) from public.extra_time_requests as r join public.invitations as i on i.id = r.invitation_id where i.id = pg_temp.id('a1')), 't|t|t|t|t|t', 'B-11: due inside 48 hours; scope and time from the guard');
select is(pg_temp.c('a2', pg_temp.xt('a2', 50, 'start_now')) || '|' || pg_temp.xr('a2'), 'OK 1|auto_approved|start_now|50|10|10|policy|-|t', 'B-11: start now: the automatic amount only');
select is((select string_agg(left(pg_temp.c('a3', pg_temp.xt('a3', p, ch)), 5), ' ') from (values (25, 'auto'), (100, 'auto'), (30, 'ask'), (0, 'ask'), (125, 'ask'), (50, 'maybe')) as x(p, ch)) || ' ' || left(pg_temp.c('b1', pg_temp.xt('b1', 25, 'ask')), 5), '23514 23514 23514 23514 23514 23514 23514', 'I: no automatic approval above the policy, and no other percentage or choice');
select matches(pg_temp.c('a1', pg_temp.xt('a1', 50, 'ask')), '^23505', 'I: one request per invitation');
select is((select string_agg(distinct pg_temp.d('a3', pg_temp.xt('a3', 50, 'ask', o)), ' ; ') from unnest(array['{"status": "approved"}', '{"granted_pct": 50}', '{"policy_max_pct": 25}', '{"requested_at": "2026-01-01"}', '{"decision_due_at": "2026-01-01"}', '{"decided_by_kind": "member"}', '{"decided_by": "00000000-0000-4000-8000-000000000001"}', '{"decided_at": "2026-01-01"}', '{"reminded_at": "2026-01-01"}', '{"reschedule_used_at": "2026-01-01"}', '{"workspace_id": "b1000000-0000-4000-8000-000000000002"}', '{"candidate_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}', '{"drive_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}']::jsonb[]) as o), '42501 TRACE_GUARD: the state of a request is set by the database', 'I: every supplied value is refused');
select is(pg_temp.each(array['owner', 'recruiter', 'trace_api', 'trace_worker', 'service_role'], pg_temp.xt('a3', 50, 'ask')) || ' ' || left(pg_temp.a('op', pg_temp.xt('a3', 50, 'ask')), 17), 'owner:denied recruiter:denied trace_api:denied trace_worker:denied service_role:denied 42501 TRACE_GUARD', 'I: only the candidate asks');
select is(pg_temp.c('d1', pg_temp.xt('d1', 100, 'ask')) || '|' || pg_temp.opv('select (drive_id = pg_temp.id(''ds''))::text from public.extra_time_requests where invitation_id = pg_temp.id(''d1'')'), 'OK 1|true', 'I: a drive invitation''s request names its drive');
select is((select string_agg(distinct pg_temp.keys(details) || ':' || (details ->> 'status') || ':' || actor_kind || ':' || (candidate_id is not null), ' ' order by pg_temp.keys(details) || ':' || (details ->> 'status') || ':' || actor_kind || ':' || (candidate_id is not null)) from public.audit_log where action = 'extra_time.requested'), 'choice,invitation_id,requested_pct,status:auto_approved:candidate:true choice,invitation_id,requested_pct,status:pending:candidate:true', 'audit: each request, as the candidate');

-- ===== Start now after all (candidate) =====
select pg_temp.ask('a3', 75);
select is(pg_temp.c('a3', 'update public.extra_time_requests set choice = ''start_now''', 'session') || ' ' || pg_temp.c('a3', 'update public.extra_time_requests set choice = ''start_now''', 'portal') || ' ' || pg_temp.c('a4', 'update public.extra_time_requests set choice = ''start_now''') || ' ' || pg_temp.c('b1', 'update public.extra_time_requests set choice = ''start_now'''), 'OK 0 OK 0 OK 0 OK 0', 'U: only its own request, under a lobby token, while it is pending');
select is((select string_agg(distinct pg_temp.c('a3', 'update public.extra_time_requests set choice = ''start_now''', 'lobby', o), ' ; ') from unnest(array['{"typ": null}', '{"typ": "x"}', '{"typ": ["lobby"]}', '{"org_id": null}', '{"org_id": "x"}', '{"invitation_id": null}', '{"invitation_id": "1"}', '{"candidate_id": null}', '{"candidate_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}']::jsonb[]) as o), 'OK 0', 'U: NULL, malformed or foreign claims reach no request');
select is((select string_agg(distinct pg_temp.d('a3', format('update public.extra_time_requests set choice = ''start_now'' where id = %L', pg_temp.rid('a3')), 'lobby', o), ' ; ') from unnest(array['{"typ": null}', '{"typ": "x"}', '{"typ": ["lobby"]}', '{"org_id": null}', '{"org_id": "x"}', '{"invitation_id": null}', '{"invitation_id": "1"}', '{"candidate_id": null}', '{"candidate_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}']::jsonb[]) as o), '42501 TRACE_GUARD: the invitation is outside the claims', 'U: and the guard alone refuses each of them');
select pg_temp.clraw('{');
select is(pg_temp.try('update public.extra_time_requests set choice = ''start_now'''), 'OK 0', 'U: nor do claims that are not JSON');
select pg_temp.op();
select is(split_part(pg_temp.xr('a3'), '|', 1), 'pending', 'U: the request is unchanged by all of them');
select is(pg_temp.d('a3', format('update public.extra_time_requests set choice = ''start_now'' where id = %L', pg_temp.rid('a3')), 'session') || ' ; ' || pg_temp.d('a4', format('update public.extra_time_requests set choice = ''start_now'' where id = %L', pg_temp.rid('a3'))), '42501 TRACE_GUARD: the invitation is outside the claims ; 42501 TRACE_GUARD: the invitation is outside the claims', 'U: the guard alone says so too');
select matches(pg_temp.c('a3', 'update public.extra_time_requests set status = ''approved'''), '^42501 permission denied', 'U: the candidate cannot decide');
select is((select string_agg(distinct pg_temp.d('a3', format('update public.extra_time_requests set %s where id = %L', s, pg_temp.rid('a3'))), ' ; ') from unnest(array['status = ''approved''', 'granted_pct = 75', 'choice = ''auto''', 'choice = ''start_now'', granted_pct = 75', 'requested_pct = 25', 'policy_max_pct = 25', 'decision_due_at = now()']) as s), '42501 TRACE_GUARD: the candidate may only choose to start now', 'U: nor by any other column');
select is(pg_temp.c('a3', 'update public.extra_time_requests set choice = ''start_now''') || '|' || pg_temp.xr('a3') || '|' || pg_temp.opv('select (decision_due_at is not null)::text from public.extra_time_requests where id = pg_temp.rid(''a3'')'), 'OK 1|auto_approved|start_now|75|10|10|policy|-|t|true', 'B-11: pending to start now: the automatic amount');
select is(pg_temp.a('owner', format('update public.extra_time_requests set status = ''approved'' where id = %L', pg_temp.rid('a3'))), 'OK 0', 'U: a request that is no longer pending is not decided again');

-- ===== The member's decision =====
select is(pg_temp.each(array['reviewer', 'ws_recruiter', 'hm', 'cv', 'staff', 'outsider', 'b_admin', 'admin_aal1', 'recruiter_pw', 'trace_api', 'trace_worker', 'trace_messaging_worker', 'trace_candidate', 'service_role'], format('update public.extra_time_requests set status = ''approved'' where id = %L', pg_temp.rid('a1'))), 'reviewer:OK 0 ws_recruiter:OK 0 hm:OK 0 cv:OK 0 staff:OK 0 outsider:OK 0 b_admin:OK 0 admin_aal1:OK 0 recruiter_pw:OK 0 trace_api:denied trace_worker:denied trace_messaging_worker:denied trace_candidate:denied service_role:denied', 'U: a workspace, org or role outside the rule decides nothing');
create function pg_temp.dwho(p_who text, p_sql text, p_marker boolean default false) returns text language plpgsql as $f$
declare v text;
begin
  perform pg_temp.who(p_who);
  if p_marker then
    perform set_config('trace.extra_time_sla', 'on', true);
  end if;
  v := pg_temp.dtry(p_sql);
  perform pg_temp.op();
  perform set_config('trace.extra_time_sla', '', true);
  return v;
end
$f$;
select is((select string_agg(distinct pg_temp.dwho(w, format('update public.extra_time_requests set status = ''approved'' where id = %L', pg_temp.rid('a1')), m), ' ; ') from unnest(array['op', 'reviewer', 'ws_recruiter', 'hm', 'cv', 'staff', 'outsider', 'b_admin', 'trace_api', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker', 'service_role']) as w cross join unnest(array[true, false]) as m) ~ '^(42501 TRACE_GUARD: [a-z -]+( ; )?)+$', true, 'F-M3b-2: silence never approves: no role but a member of the workspace can approve, the operator and the worker with the SLA marker included');
select is(pg_temp.dwho('trace_worker', format('update public.extra_time_requests set status = ''approved'', granted_pct = 25, decided_by_kind = ''sla'' where id = %L', pg_temp.rid('a1')), true), '42501 TRACE_GUARD: the job may only close a due request or record its reminder', 'F-M3b-2: nor with the other columns filled in');
alter table public.extra_time_requests disable trigger extra_time_requests_guard;
select is((select string_agg(left(pg_temp.try(format('update public.extra_time_requests set %s where id = %L', s, pg_temp.rid('a1'))), 5), ' ') from unnest(array['status = ''approved'', granted_pct = 25, decided_by_kind = ''sla'', decided_at = now()', 'status = ''approved'', granted_pct = 25, decided_by_kind = ''policy'', decided_at = now()', 'status = ''approved'', granted_pct = 25, decided_by_kind = ''member'', decided_at = now()', 'status = ''approved'', granted_pct = 25, decided_at = now()', 'status = ''approved'', granted_pct = 25', 'status = ''expired'', granted_pct = 25, decided_by_kind = ''sla'', decided_at = now()', 'status = ''denied'', granted_pct = 25, decided_by_kind = ''member'', decided_by = gen_random_uuid(), decided_at = now()', 'status = ''approved'', granted_pct = 50, decided_by_kind = ''member'', decided_by = gen_random_uuid(), decided_at = now()', 'status = ''expired'', granted_pct = null, decided_by_kind = ''sla'', decided_at = now()', 'granted_pct = 10', 'decided_by = gen_random_uuid()', 'decision_due_at = null', 'decision_due_at = requested_at + interval ''48 hours''', 'choice = ''start_now''', 'policy_max_pct = 26', 'status = ''expired'', granted_pct = 10, decided_by_kind = ''sla''']) as s), '23514 23514 23514 23514 23514 23514 23514 23514 23514 23514 23514 23514 23514 23514 23514 23514', 'F-M3b-2, DB2-4: with the guard switched off the CHECKs alone refuse an approval without a member, any amount that is not the rule''s, and a half-decided row');
alter table public.extra_time_requests enable always trigger extra_time_requests_guard;
select is((select string_agg(distinct pg_temp.dwho('owner', format('update public.extra_time_requests set %s where id = %L', s, pg_temp.rid('a1'))), ' ; ') from unnest(array['status = ''expired''', 'status = ''auto_approved''', 'status = ''approved'', granted_pct = 100', 'granted_pct = 100', 'status = ''approved'', decided_by = gen_random_uuid()', 'reminded_at = now()', 'choice = ''start_now''']) as s), '42501 TRACE_GUARD: a member may only approve or deny a request', 'U: a member approves or denies, nothing else');
select is(pg_temp.a('recruiter', format('update public.extra_time_requests set status = ''approved'' where id = %L', pg_temp.rid('a1'))) || '|' || pg_temp.xr('a1'), 'OK 1|approved|ask|25|10|25|member|' || pg_temp.id('recruiter') || '|t', 'B-11: approved: the requested amount, with the member''s id');
select pg_temp.ask('x1', 50);
select is(pg_temp.a('ws_recruiter', format('update public.extra_time_requests set status = ''denied'' where id = %L', pg_temp.rid('x1'))) || '|' || pg_temp.xr('x1'), 'OK 1|denied|ask|50|10|10|member|' || pg_temp.id('ws_recruiter') || '|t', 'B-11: denied: the automatic amount (a recruiter of that workspace decides)');
select is((select string_agg(actor_kind || ':' || (details ->> 'status') || ':' || (details ->> 'granted_pct') || ':' || (actor_user_id is not null), ' ' order by details ->> 'status') from public.audit_log where action = 'extra_time.decided' and object_id in (pg_temp.rid('a1'), pg_temp.rid('x1'))), 'org_user:approved:25:true org_user:denied:10:true', 'audit: each decision, as the member');
select is((select count(*)::int from public.outbound_messages where purpose = 'extra_time'), 0, 'DB-9: an invitation without a drive gets no message');
select is(pg_temp.a('admin', format('update public.extra_time_requests set status = ''approved'' where id = %L', pg_temp.rid('d1'))) || '|' || pg_temp.opv('select string_agg(concat_ws('':'', m.status, m.channel, m.idempotency_key = pg_temp.id(''d1'') || '':extra_time:'' || pg_temp.rid(''d1''), m.scheduled_for = now(), m.workspace_id = pg_temp.id(''A1'')), '' '') from public.outbound_messages as m where m.purpose = ''extra_time'''), 'OK 1|planned:email:t:t:t', 'B-11: a drive row''s decision plans the one neutral message in the same transaction');

-- ===== SELECT =====
select is(pg_temp.each(array['owner', 'admin', 'recruiter', 'ws_recruiter', 'reviewer', 'hm', 'cv', 'staff', 'outsider', 'b_admin', 'admin_aal1', 'recruiter_pw'], 'select * from public.extra_time_requests'), 'owner:OK 5 admin:OK 5 recruiter:OK 5 ws_recruiter:OK 1 reviewer:OK 0 hm:OK 0 cv:OK 0 staff:OK 0 outsider:OK 0 b_admin:OK 1 admin_aal1:OK 0 recruiter_pw:OK 0', 'S: owners, admins and recruiters of the workspace');
select is((select string_agg(pg_temp.c('a1', 'select id, org_id, invitation_id, requested_pct, choice, policy_max_pct, status, granted_pct, requested_at, decision_due_at, decided_at from public.extra_time_requests', t), ' ') from unnest(array['lobby', 'session', 'portal']) as t) || ' ' || pg_temp.c('a4', 'select id from public.extra_time_requests') || ' ' || pg_temp.c('a1', 'select id from public.extra_time_requests', 'lobby', '{"typ": null}') || ' ' || pg_temp.c('a1', 'select id from public.extra_time_requests', 'lobby', '{"candidate_id": null}') || ' ' || pg_temp.c('a1', 'select id from public.extra_time_requests', 'lobby', jsonb_build_object('org_id', pg_temp.id('B'))) || ' ' || pg_temp.a('trace_candidate', 'select id from public.extra_time_requests'), 'OK 1 OK 1 OK 1 OK 0 OK 0 OK 0 OK 0 OK 0', 'S: the candidate reads its own only');
select is((select string_agg(left(pg_temp.c('a1', format('select %I from public.extra_time_requests', c)), 23), ' ; ') from unnest(array['decided_by', 'decided_by_kind', 'reminded_at']) as c), '42501 permission denied ; 42501 permission denied ; 42501 permission denied', 'SEC-11: and never who decided it');
select is(pg_temp.av('trace_api', format('select status || granted_pct from public.extra_time_requests where org_id = %L and invitation_id = %L', pg_temp.id('A'), pg_temp.id('a1'))) || ' ' || pg_temp.a('trace_api', 'select status from public.extra_time_requests where org_id <> ' || quote_literal(pg_temp.id('A'))), 'approved25 OK 0', 'S: the api reads its own org''s');
select is(pg_temp.a('trace_api', 'select requested_pct, requested_at from public.extra_time_requests') || ' ' || (select string_agg(left(pg_temp.a('trace_api', format('select %I from public.extra_time_requests', c)), 23), ' ') from unnest(array['decided_by', 'decided_by_kind', 'decided_at', 'candidate_id', 'workspace_id', 'drive_id', 'reminded_at', 'reschedule_used_at']) as c), 'OK 5 ' || (select string_agg('42501 permission denied', ' ') from generate_series(1, 8)), 'S: the api reads what was asked and when, and not who decided or any other column');
select is(pg_temp.each(array['owner', 'trace_api', 'trace_worker', 'trace_candidate'], 'delete from public.extra_time_requests') || ' ' || pg_temp.dwho('owner', 'delete from public.extra_time_requests') || ' ; ' || pg_temp.a('op', 'truncate public.extra_time_requests cascade'), 'owner:denied trace_api:denied trace_worker:denied trace_candidate:denied 42501 TRACE_GUARD: an extra-time request is never deleted ; 42501 TRACE_GUARD: an extra-time request is never deleted', 'D: nobody');

-- ===== The SLA job =====
select pg_temp.ask(k, 100) from unnest(array['a4', 'a5', 'd2', 'x2']) as k;
select is((select string_agg(pg_temp.av(w, 'select count(*)::text from private.extra_time_sla(10)'), ' ; ') from unnest(array['op', 'owner', 'trace_api', 'trace_candidate', 'trace_messaging_worker', 'service_role']) as w) ~ '^42501 TRACE_GUARD: the extra-time job runs as the worker( ; 42501 permission denied for (function extra_time_sla|schema private)){5}$', true, 'SLA: trace_worker only');
select is((select string_agg(distinct left(pg_temp.sla(n), 23), ' ') from unnest(array[0, -1, 501, null]) as n), '22023 TRACE_BAD_INPUT: ', 'SLA: a limit of 1 to 500');
select is(pg_temp.sla(), '0', 'SLA: nothing is due yet');
select pg_temp.older('a4', interval '47 hours 54 minutes');
select is(pg_temp.sla(), '0', 'AT-M3b-08: nor at 47 h 54 min');
select is(pg_temp.dwho('trace_worker', format('update public.extra_time_requests set status = ''expired'' where id = %L', pg_temp.rid('a4')), true), '42501 TRACE_GUARD: the job may only close a due request or record its reminder', 'SLA: the guard holds the due time, whatever the job asks');
select pg_temp.older('a4', interval '1 minute');
select pg_temp.older('d2', interval '48 hours');
select is(pg_temp.dwho('trace_worker', format('update public.extra_time_requests set status = ''expired'' where id = %L', pg_temp.rid('a4'))), '42501 TRACE_GUARD: the job may only close a due request or record its reminder', 'DB2-2: nor without the marker');
select is(pg_temp.sla(1) || ' ' || pg_temp.xr('d2'), '1 expired|ask|100|10|10|sla|-|t', 'SLA: oldest first, up to the limit; closed as expired with the automatic amount');
select is(pg_temp.sla() || ' ' || pg_temp.xr('a4') || ' ' || pg_temp.xr('a5'), '1 expired|ask|100|10|10|sla|-|t pending|ask|100|10|-|-|-|f', 'F-M3b-2: the first run at 47 h 55 min closes it, never with the requested amount; one that is not due stays');
select is(pg_temp.sla(), '0', 'SLA: a second run does nothing');
select is((select count(*)::int from public.extra_time_requests where status = 'pending' and decision_due_at <= now()), 0, 'I-M3b-4: nothing stays pending past its due time');
select is(current_setting('trace.extra_time_sla', true), '', 'SLA: the marker does not outlive the call');
select is((select string_agg(concat_ws(':', actor_kind, coalesce(actor_user_id::text, '-'), details ->> 'decided_by_kind', details ->> 'granted_pct'), ' ') from public.audit_log where action = 'extra_time.decided' and object_id in (pg_temp.rid('a4'), pg_temp.rid('d2'))), 'system:-:sla:10 system:-:sla:10', 'audit: the job''s decisions, as the system');
select is((select count(*)::int from public.outbound_messages where purpose = 'extra_time' and invitation_id = pg_temp.id('d2')), 1, 'SLA: a drive row gets its message');

-- ===== No message where the messaging worker would refuse it =====
select pg_temp.ask('d3', 100);
select pg_temp.op();
update public.drives set status = 'cancelled' where id = pg_temp.id('ds');
select is(pg_temp.a('owner', format('update public.extra_time_requests set status = ''denied'' where id = %L', pg_temp.rid('d3'))), 'OK 1', 'M2-REV-1: a decision after the drive was cancelled stands');
select is((select count(*) || ' ' || string_agg(distinct status, ' ') from public.outbound_messages where purpose = 'extra_time') || ' ' || (select count(*) from public.outbound_messages where purpose = 'extra_time' and invitation_id = pg_temp.id('d3')), '2 cancelled 0', 'M2-REV-1: and sends nothing: no new message, and the two planned ones were cancelled with the drive');

-- ===== Reminders: an outbox (W0-4) =====
select is((select relrowsecurity || '|' || coalesce(pg_temp.policies('private.extra_time_reminder_sends'), 'no policy') || '|' || coalesce((select string_agg(r, ' ') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker', 'trace_candidate', 'trace_authoring_worker', 'trace_admin_worker']) as r where pg_temp.privs('private.extra_time_reminder_sends', r) is not null), 'no grant') from pg_catalog.pg_class where oid = 'private.extra_time_reminder_sends'::regclass), 'true|no policy|no grant', 'outbox: RLS on, no policy, no grant to any role');
select is((select string_agg(column_name || ':' || data_type, ' ' order by ordinal_position) from information_schema.columns where table_schema = 'private' and table_name = 'extra_time_reminder_sends'), 'org_id:uuid request_id:uuid user_id:uuid claim_id:uuid attempts:smallint available_at:timestamp with time zone sent_at:timestamp with time zone closed_at:timestamp with time zone created_at:timestamp with time zone', 'outbox: ids and times only, never an address');
select is((select string_agg(pg_temp.av(w, 'select count(*)::text from private.extra_time_reminders(10)'), ' ; ') from unnest(array['op', 'owner', 'trace_api', 'trace_candidate', 'trace_messaging_worker', 'service_role']) as w) ~ '^42501 TRACE_GUARD: the extra-time job runs as the worker( ; 42501 permission denied for (function extra_time_reminders|schema private)){5}$', true, 'reminders: trace_worker only');
select pg_temp.older('a5', interval '23 hours 59 minutes');
select is(pg_temp.rem(), 'none', 'AT-M3b-08: no reminder at 23 h 59 min');
select pg_temp.older('a5', interval '1 minute');
select is(pg_temp.rem(), 'p-admin p-admin-aal1 p-owner-admin p-recruiter-otp', 'W0-4: at 24 h: the active owners, admins and recruiters of the workspace with a confirmed address (not another workspace''s recruiter, a reviewer, a hiring manager or an unconfirmed member)');
select is((select concat_ws('|', reminded_at = now(), status) from public.extra_time_requests where id = pg_temp.rid('a5')) || ' ' || (select count(*) from public.audit_log where action = 'extra_time.reminded' and object_id = pg_temp.rid('a5') and actor_kind = 'system'), 't|pending 1', 'W0-4: the request is marked once and audited; it stays pending');
select is(pg_temp.rem(), 'none', 'W0-4: a claimed row is not given twice under its lease');
create function pg_temp.res(p_req text, p_user text, p_sent boolean, p_claim uuid default null) returns text language plpgsql as $f$
declare v_claim uuid; v_r uuid := pg_temp.rid(p_req); v_u uuid := pg_temp.id(p_user);
begin
  perform pg_temp.op();
  select coalesce(p_claim, s.claim_id) into v_claim from private.extra_time_reminder_sends as s where s.request_id = v_r and s.user_id = v_u;
  return pg_temp.av('trace_worker', format('select private.extra_time_reminder_result(%L, %L, %L, %L)::text', v_r, v_u, v_claim, p_sent));
end
$f$;
-- lease(user, interval): moves the row's next time back.
create function pg_temp.lease(p_user text, p_by interval) returns void language sql as $f$
  update private.extra_time_reminder_sends as s set available_at = s.available_at - p_by where s.user_id = pg_temp.id(p_user)
$f$;
select is(pg_temp.res('a5', 'owner', true, gen_random_uuid()) || ' ' || pg_temp.res('a5', 'owner', true) || ' ' || pg_temp.res('a5', 'owner', true) || ' ' || pg_temp.res('a5', 'owner', false), 'false true false false', 'W0-4: only the claim that holds records a result, once');
select is(pg_temp.res('a5', 'admin', false) || ' ' || pg_temp.opv('select concat_ws(''|'', claim_id is null, attempts, available_at = now() + interval ''2 minutes'', sent_at is null) from private.extra_time_reminder_sends where user_id = pg_temp.id(''admin'')'), 'true t|1|t|t', 'W0-4: a failed send waits 2 minutes after the first attempt');
select pg_temp.lease('admin', interval '2 minutes');
select is(pg_temp.rem(), 'p-admin', 'W0-4: and is then given again, alone');
select pg_temp.lease('recruiter', interval '9 minutes 59 seconds');
select is(pg_temp.rem(), 'none', 'W0-4: a killed run''s claim holds for 10 minutes');
create temp table old_claim as select claim_id from private.extra_time_reminder_sends where user_id = pg_temp.id('recruiter');
select pg_temp.lease('recruiter', interval '1 second');
select is(pg_temp.rem() || ' ' || pg_temp.res('a5', 'recruiter', true, (select claim_id from old_claim)) || ' ' || pg_temp.res('a5', 'recruiter', true), 'p-recruiter-otp false true', 'W0-4: then the next run sends it under a new claim, and the old one no longer counts');
update private.extra_time_reminder_sends set attempts = 9 where user_id = pg_temp.id('admin');
select is(pg_temp.res('a5', 'admin', false) || ' ' || pg_temp.opv('select (available_at = now() + interval ''60 minutes'')::text from private.extra_time_reminder_sends where user_id = pg_temp.id(''admin'')'), 'true true', 'W0-4: the wait never passes an hour');
-- A person who lost the role, or a request that was decided, closes the row unsent.
update public.memberships set status = 'suspended' where user_id = '00000000-0000-4000-8000-000000000004';
update private.extra_time_reminder_sends set available_at = now();
select is(pg_temp.rem() || ' ' || pg_temp.opv('select (closed_at is not null and sent_at is null)::text from private.extra_time_reminder_sends where user_id = ''00000000-0000-4000-8000-000000000004'''), 'p-admin true', 'W0-4: nobody who lost the role is written to');
update private.extra_time_reminder_sends set available_at = now() where sent_at is null;
select pg_temp.a('owner', format('update public.extra_time_requests set status = ''denied'' where id = %L', pg_temp.rid('a5')));
select is(pg_temp.rem() || ' ' || pg_temp.opv('select string_agg((sent_at is not null)::text || '':'' || (closed_at is not null), '' '' order by user_id) from private.extra_time_reminder_sends'), 'none true:false false:true false:true true:false', 'W0-4: a decided request closes what was not sent');
select is(pg_temp.dwho('trace_worker', format('update public.extra_time_requests set reminded_at = now() where id = %L', pg_temp.rid('x2')), true), '42501 TRACE_GUARD: the job may only close a due request or record its reminder', 'W0-4: no reminder before 24 hours, whatever the job asks');
select pg_temp.older('x2', interval '25 hours');
select is(pg_temp.av('trace_worker', 'select string_agg(split_part(email, ''@'', 1) || '':'' || org_name || '':'' || workspace_name || '':'' || (decision_due_at > now()), '' '' order by email) from private.extra_time_reminders(100)'), 'p-admin:Org A:Client A2:true p-owner-admin:Org A:Client A2:true p-recruiter-otp:Org A:Client A2:true p-ws-recruiter:Org A:Client A2:true', 'W0-4: a client workspace''s own recruiter is reminded of its request');

-- b2 is the only request of org B; its only member may be banned for a while.
update public.org_policies set extra_time_auto_approve_max_pct = 10 where org_id = pg_temp.id('B');
select pg_temp.cready('b2', 'tb');
select pg_temp.ask('b2', 50);
select pg_temp.older('b2', interval '25 hours');
update auth.users set banned_until = now() + interval '1 hour' where id = pg_temp.id('b_admin');
select is(pg_temp.rem(), 'none', 'W0-4: a banned member is not written to');
select is((select reminded_at is null from public.extra_time_requests where id = pg_temp.rid('b2')), true, 'W0-4: a request with nobody to remind is not marked as reminded');
update auth.users set banned_until = now() where id = pg_temp.id('b_admin');
select is(pg_temp.rem() || ' ' || pg_temp.opv(format('select (reminded_at = now())::text from public.extra_time_requests where id = %L', pg_temp.rid('b2'))), 'p-b-admin true', 'W0-4: it is looked at again, and reminds them once the ban has passed');

-- F5: a test that has started can no longer use the time. a6 and a8: started; a7 and a9: only the session row says so.
select pg_temp.ask(k, 50) from unnest(array['a6', 'a7', 'a8', 'a9']) as k;
insert into pg_temp.ids select k || '_sid', i.session_id from unnest(array['a7', 'a9']) as k join public.invitations as i on i.id = pg_temp.id(k);
insert into pg_temp.ids select k || '_consent', c.id from unnest(array['a7', 'a9']) as k join public.consents as c on c.invitation_id = pg_temp.id(k);
select pg_temp.api(pg_temp.id('A'));
update public.invitations set status = 'started', started_at = now() where id in (pg_temp.id('a6'), pg_temp.id('a8'));
select pg_temp.op();
select is((select string_agg(pg_temp.sins(k, '{"started_at": "2026-10-14 10:00:00+00", "server_deadline_at": "2026-10-14 10:30:00+00"}'), ' ') from unnest(array['a7', 'a9']) as k), 'OK 1 OK 1', 'fixture: a7 and a9 have a session row, and their invitations still say otp_verified');
select is((select string_agg(pg_temp.a('owner', format('update public.extra_time_requests set status = ''approved'' where id = %L', pg_temp.rid(k))), ' ; ') from unnest(array['a6', 'a7']) as k), '42501 TRACE_GUARD: the test has already started ; 42501 TRACE_GUARD: the test has already started', 'B-11: no approval that the candidate cannot use');
-- S1: nobody is asked for a decision they can no longer take. a6 and a7 are due for a reminder; one of a8 and of a9 was
-- waiting when the test started.
insert into private.extra_time_reminder_sends (org_id, request_id, user_id) values (pg_temp.id('A'), pg_temp.rid('a8'), pg_temp.id('owner')), (pg_temp.id('A'), pg_temp.rid('a9'), pg_temp.id('owner'));
select pg_temp.older(k, interval '25 hours') from unnest(array['a6', 'a7']) as k;
select is(pg_temp.rem(), 'none', 'W0-4: no reminder about a test that has started, by its invitation or by its session row alone');
select is((select string_agg((reminded_at is null)::text, ' ') from public.extra_time_requests where id in (pg_temp.rid('a6'), pg_temp.rid('a7'))) || ' ' || (select string_agg((closed_at is not null and sent_at is null)::text, ' ') from private.extra_time_reminder_sends where request_id in (pg_temp.rid('a8'), pg_temp.rid('a9'))), 'true true true true', 'W0-4: neither request is marked as reminded, and a reminder that was waiting is closed unsent');
-- e1 and e2 expired while the request was pending: e1 is due for a reminder, one of e2 was waiting.
select pg_temp.cready(k, 'ta') from unnest(array['e1', 'e2']) as k;
select pg_temp.ask(k, 50) from unnest(array['e1', 'e2']) as k;
insert into private.extra_time_reminder_sends (org_id, request_id, user_id) values (pg_temp.id('A'), pg_temp.rid('e2'), pg_temp.id('owner'));
select pg_temp.older('e1', interval '25 hours');
alter table public.invitations disable trigger invitations_guard;
update public.invitations set status = 'expired' where id in (pg_temp.id('e1'), pg_temp.id('e2'));
alter table public.invitations enable always trigger invitations_guard;
select is(pg_temp.rem(), 'none', 'DB re-review: no reminder about an expired invitation: nobody can use an approval there');
select is((select reminded_at is null from public.extra_time_requests where id = pg_temp.rid('e1')) and (select closed_at is not null and sent_at is null from private.extra_time_reminder_sends where request_id = pg_temp.rid('e2')), true, 'DB re-review: the request is not marked, and the waiting reminder is closed unsent');
select is(pg_temp.a('owner', format('update public.extra_time_requests set status = ''denied'' where id = %L', pg_temp.rid('a8'))), 'OK 1', 'B-11: a member may still close the request');
select pg_temp.older(k, interval '23 hours') from unnest(array['a6', 'a7']) as k;
select is(pg_temp.sla() || ' ' || split_part(pg_temp.xr('a6'), '|', 1) || ' ' || split_part(pg_temp.xr('a7'), '|', 1), '2 expired expired', 'I-M3b-4: and the job closes it when nobody does');

-- ===== The reschedule that is not the self-reschedule (B-11, DB-8, DB2-6) =====
-- dr: a drive with a slot near, one far, one full and one of another drive. r1 to r5 hold the near slot.
select pg_temp.drive('dr', 'ta', 'scheduled');
select pg_temp.slot('near', 'dr', 0.5, 20);
select pg_temp.slot('far', 'dr', 48, 20);
select pg_temp.slot('soon', 'dr', 0.25, 20);
select pg_temp.slot('full', 'dr', 49, 1);
update public.drives set status = 'scheduled', self_reschedule_allowed = false where id = pg_temp.id('dr');
select pg_temp.drive('dq', 'ta', 'scheduled');
select pg_temp.slot('other', 'dq', 48, 20);
select pg_temp.cand('q' || n, pg_temp.id('A'), pg_temp.id('A1')) from generate_series(1, 6) as n;
select pg_temp.dinv('r' || n, 'dr', case n when 6 then 'full' else 'near' end, 'q' || n) from generate_series(1, 6) as n;
select pg_temp.agree('r' || n) from generate_series(1, 6) as n;
select pg_temp.ask('r' || n, 50) from generate_series(1, 4) as n;
create function pg_temp.mv(p_key text, p_slot text, p_org text default 'A', p_as text default 'A') returns text language plpgsql as $f$
declare v text;
begin
  perform pg_temp.api(pg_temp.id(p_as));
  v := pg_temp.val(format('select (private.reschedule_for_extra_time(%L, %L, %L) = %L)::text', pg_temp.id(p_org), pg_temp.id(p_key), pg_temp.id(p_slot), pg_temp.id(p_slot)));
  perform pg_temp.op();
  return v;
end
$f$;
select is((select string_agg(r, ' ') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_worker', 'trace_messaging_worker', 'trace_candidate']) as r where has_function_privilege(r, 'private.reschedule_for_extra_time(uuid, uuid, uuid)', 'EXECUTE')), 'trace_api', 'reschedule: the caller role of the self-reschedule');
select is(pg_temp.mv('r1', 'far') || ' ; ' || pg_temp.mv('r5', 'far'), '42501 TRACE_GUARD: no decided extra-time request ; 42501 TRACE_GUARD: no decided extra-time request', 'reschedule: not while the request is pending, nor without one');
select pg_temp.a('owner', format('update public.extra_time_requests set status = ''approved'' where id = %L', pg_temp.rid('r1')));
select pg_temp.a('owner', format('update public.extra_time_requests set status = ''denied'' where id = %L', pg_temp.rid('r2')));
select pg_temp.c('r3', 'update public.extra_time_requests set choice = ''start_now''');
select is(pg_temp.mv('r3', 'far'), '42501 TRACE_GUARD: no decided extra-time request', 'reschedule: not after "start now"');
select is(pg_temp.mv('r1', 'far', 'A', 'B') || ' ; ' || pg_temp.mv('r1', 'far', 'B', 'B') || ' ; ' || pg_temp.mv('r1', 'other') || ' ; ' || pg_temp.mv('r1', 'near') || ' ; ' || pg_temp.mv('r1', 'full'), '42501 TRACE_GUARD: not the api org ; 42501 TRACE_GUARD: no decided extra-time request ; 42501 TRACE_GUARD: slot not in drive ; 42501 TRACE_GUARD: slot not in drive ; 42501 TRACE_GUARD: slot full', 'reschedule: its own org, an open slot of its own drive with space');
select is((select concat_ws('|', r.reschedule_used_at is null, i.slot_id = pg_temp.id('near')) from public.extra_time_requests as r join public.invitations as i on i.id = r.invitation_id where i.id = pg_temp.id('r1')), 't|t', 'reschedule: a refused move uses nothing up');
create temp table before as select id, session_id, session_grant_exp, plan_no from public.invitations where id in (pg_temp.id('r1'), pg_temp.id('r2'));
select is(pg_temp.mv('r1', 'far'), 'true', 'reschedule: moved, although the session grant is live and the slot starts in 30 minutes');
select is((select concat_ws('|', i.slot_id = pg_temp.id('far'), i.self_reschedules_used, i.plan_no = b.plan_no + 1, i.session_id = b.session_id, i.status, i.session_grant_exp = now() + interval '5460 seconds', b.session_grant_exp = now() + interval '45 minutes 60 seconds') from public.invitations as i join before as b on b.id = i.id where i.id = pg_temp.id('r1')), 't|0|t|t|otp_verified|t|t', 'DB2-6: the self-reschedule is not used, the session id stays, the grant follows the new slot');
select is((select concat_ws('|', e.actor_kind, e.reason_code, e.actor_user_id is null) from public.reschedule_events as e where e.invitation_id = pg_temp.id('r1')) || ' ' || (select booked from public.slots where id = pg_temp.id('near')) || ' ' || (select booked from public.slots where id = pg_temp.id('far')) || ' ' || (select count(*) from public.outbound_messages where invitation_id = pg_temp.id('r1') and purpose = 'reschedule' and status = 'planned'), 'candidate|extra_time|t 4 1 1', 'DB-8: the event says extra_time, the seat moved, the new time is sent');
select is(pg_temp.mv('r1', 'near'), '42501 TRACE_GUARD: reschedule_used', 'reschedule: once');
select is(pg_temp.mv('r2', 'soon') || ' ' || pg_temp.opv(format('select (i.session_grant_exp = now() + interval ''31 minutes'' and i.session_grant_exp < b.session_grant_exp)::text from public.invitations as i join pg_temp.before as b on b.id = i.id where i.id = %L', pg_temp.id('r2'))), 'true true', 'DB2-6: to an earlier slot too: the grant ends with that slot');
select is(current_setting('trace.extra_time_reschedule', true), '', 'reschedule: the marker does not outlive the call');
-- The guards alone: neither the marker nor a used request opens a move by itself.
select pg_temp.api(pg_temp.id('A'));
select set_config('trace.extra_time_reschedule', 'on', true) is not null as marker_set;
select is(pg_temp.dtry(format('update public.invitations set slot_id = %L where id = %L', pg_temp.id('far'), pg_temp.id('r3'))), '42501 TRACE_GUARD: the api moves a slot only through the one self-reschedule', 'DB-8: the marker without a used request moves nothing');
select is(pg_temp.dtry(format('update public.invitations set session_grant_exp = now() + interval ''1 minute'' where id = %L', pg_temp.id('r2'))), '42501 TRACE_GUARD: session_grant_exp follows the new slot', 'DB2-6: and the grant takes the formula value only');
select is(pg_temp.dtry(format('update public.extra_time_requests set granted_pct = 50 where id = %L', pg_temp.rid('r2'))) || ' ; ' || pg_temp.dtry(format('update public.extra_time_requests set reschedule_used_at = now() where id = %L', pg_temp.rid('r4'))), '42501 TRACE_GUARD: this role cannot change an extra-time request ; 23514 new row for relation "extra_time_requests" violates check constraint "extra_time_reschedule"', 'DB-8: nor does the api change a grant, or use up an undecided request');
select set_config('trace.extra_time_reschedule', '', true) is not null as marker_cleared;
select pg_temp.op();
-- F7: any trace_api session can set the marker. r7 moves with its self-reschedule while the marker is on.
select pg_temp.cand('q7', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.drive('dt', 'ta', 'scheduled');
select pg_temp.slot('mv1', 'dt', 48, 5);
select pg_temp.slot('mv2', 'dt', 72, 5);
update public.drives set status = 'scheduled' where id = pg_temp.id('dt');
select pg_temp.dinv('r7', 'dt', 'mv1', 'q7');
select pg_temp.api(pg_temp.id('A'));
select set_config('trace.extra_time_reschedule', 'on', true) is not null as marker_set;
select is(pg_temp.val(format('select (private.self_reschedule(%L, %L, %L) is not null)::text', pg_temp.id('A'), pg_temp.id('r7'), pg_temp.id('mv2'))), 'true', 'fixture: a self-reschedule with the marker set');
select set_config('trace.extra_time_reschedule', '', true) is not null as marker_cleared;
select pg_temp.op();
select is((select reason_code from public.reschedule_events where invitation_id = pg_temp.id('r7')), 'candidate_self', 'DB-8: the reason is extra_time only for a move that used up a decided request, not for the marker alone');
-- After the start, and on a cancelled drive.
select pg_temp.older('r4', interval '48 hours');
select is(pg_temp.sla(), '1', 'fixture: r4 is closed by the job');
select pg_temp.api(pg_temp.id('A'));
update public.invitations set status = 'started', started_at = now() where id = pg_temp.id('r4');
select pg_temp.op();
select is(pg_temp.mv('r4', 'far'), '42501 TRACE_GUARD: invitation not found', 'reschedule: not once the test has started');
select pg_temp.ask('r5', 50);
select pg_temp.a('owner', format('update public.extra_time_requests set status = ''denied'' where id = %L', pg_temp.rid('r5')));
update public.drives set status = 'cancelled' where id = pg_temp.id('dr');
select is(pg_temp.mv('r5', 'far'), '42501 TRACE_GUARD: the drive is not scheduled', 'reschedule: nor on a cancelled drive');
select is(pg_temp.a('trace_api', format('update public.invitations set session_grant_exp = now() + interval ''18301 seconds'' where id = %L', pg_temp.id('r3'))) || ' ; ' || pg_temp.a('trace_api', format('update public.invitations set session_grant_exp = now() + interval ''18300 seconds'' where id = %L', pg_temp.id('r3'))), '42501 TRACE_GUARD: session_grant_exp is past the cap ; OK 1', 'B-14: a token for 120 minutes with 100 percent extra time fits under the cap of 18,300 s, and no longer one');
