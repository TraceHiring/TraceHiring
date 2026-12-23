-- rls_m3a_disconnects (spec specs/m3a-session-authority.md revision 3: §12 row rls_m3a_disconnects; §1.4 A-8; §1.6 DB-6, DB-7, DB-8; §1.7 DB2-4, DB2-5; §4.2, §4.5, §4.6 I-M3a-5; AT-M3a-01, AT-M3a-10; rules 3, 5, 6). RED first: written from the spec before migration M3a-a. Synthetic data.
-- Fixtures: k1 and k2 = sessions of org A (ta), b1 = a session of org B (tb), all in progress.
select pg_temp.pooltv('ta', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.pooltv('tb', pg_temp.id('B'), pg_temp.id('BW'));
select pg_temp.started('k' || n, 'ta') from generate_series(1, 2) as n;
select pg_temp.started('b1', 'tb');
select pg_temp.sins('k1');
select pg_temp.sins('k2');
select pg_temp.sins('b1');
insert into public.assignments (org_id, membership_id, scope, test_id, as_role)
  select m.org_id, m.id, 'test', pg_temp.id('ta_test'), 'reviewer'
  from public.memberships as m where m.org_id = pg_temp.id('A') and m.user_id = pg_temp.id('reviewer');
-- dsql(session key, seq, changes): one outage of 10 minutes, as the mirror inserts it. dins(...): that INSERT as the
-- worker of the session's org; ddef(...): the same statement run as postgres with the worker's role setting, so only
-- the guard and the CHECKs judge it.
create function pg_temp.dsql(p_key text, p_seq int, p_over jsonb default '{}') returns text language sql as $f$
  select format('insert into public.session_disconnects (%s) values (%s)', string_agg(quote_ident(e.key), ', ' order by e.key),
    string_agg(quote_nullable(e.value), ', ' order by e.key))
  from jsonb_each_text(jsonb_build_object('org_id', pg_temp.sorg(p_key), 'session_id', pg_temp.id(p_key || '_sid'),
    'seq', p_seq, 'started_at', '2026-10-14 10:05:00+00', 'ended_at', '2026-10-14 10:15:00+00', 'seconds', 600,
    'credited', true, 'ended_by', 'contact') || p_over) as e
$f$;
create function pg_temp.dins(p_key text, p_seq int, p_over jsonb default '{}') returns text language plpgsql as $f$
declare v_sql text; v_org uuid; v_r text;
begin
  perform pg_temp.op();
  v_sql := pg_temp.dsql(p_key, p_seq, p_over);
  v_org := pg_temp.sorg(p_key);
  perform pg_temp.w('trace_worker', v_org);
  v_r := pg_temp.try(v_sql);
  perform pg_temp.op();
  return v_r;
end
$f$;
create function pg_temp.ddef(p_key text, p_seq int, p_over jsonb default '{}') returns text language plpgsql as $f$
declare v_sql text; v_org uuid; v_r text;
begin
  perform pg_temp.op();
  v_sql := pg_temp.dsql(p_key, p_seq, p_over);
  v_org := pg_temp.sorg(p_key);
  perform pg_temp.w('trace_worker', v_org);
  v_r := pg_temp.dtry(v_sql);
  perform pg_temp.op();
  return v_r;
end
$f$;

-- ===== Catalogue (§4.2) =====
select is((select string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || case when a.attnotnull then 'notnull' else 'null' end, ' ' order by a.attnum) from pg_catalog.pg_attribute as a where a.attrelid = to_regclass('public.session_disconnects') and a.attnum > 0 and not a.attisdropped), 'org_id:uuid:notnull session_id:uuid:notnull seq:integer:notnull workspace_id:uuid:notnull test_id:uuid:notnull started_at:timestamp with time zone:notnull ended_at:timestamp with time zone:notnull seconds:integer:notnull credited:boolean:notnull ended_by:text:notnull label:text:notnull created_at:timestamp with time zone:notnull', 'columns: exactly the ids, the times, the credit, who ended it and the label (no score, band, flag or person)');
select is((select relrowsecurity from pg_catalog.pg_class where oid = to_regclass('public.session_disconnects')), true, 'RLS is on');
select is((select string_agg(p.polname || ':' || p.polcmd::text || ':' || array_to_string(array(select r.rolname::text from pg_catalog.pg_roles as r where r.oid = any (p.polroles)), '+') || ':' || coalesce(pg_get_expr(p.polqual, p.polrelid), '-') || ':' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '-'), ' ' order by p.polname) from pg_catalog.pg_policy as p where p.polrelid = to_regclass('public.session_disconnects')), 'session_disconnects_insert_worker:a:trace_worker:-:(org_id = ( SELECT private.job_org_id() AS job_org_id)) session_disconnects_select_worker:r:trace_worker:(org_id = ( SELECT private.job_org_id() AS job_org_id)):-', 'DB2-4: exactly one SELECT and one INSERT policy, trace_worker only, bound to the job org');
select is((select pg_get_constraintdef(c.oid) from pg_catalog.pg_constraint as c where c.conrelid = to_regclass('public.session_disconnects') and c.contype = 'p'), 'PRIMARY KEY (org_id, session_id, seq)', 'primary key: one row per session and outage number');
select is((select array_agg(pg_get_constraintdef(c.oid) order by pg_get_constraintdef(c.oid)) from pg_catalog.pg_constraint as c where c.conrelid = to_regclass('public.session_disconnects') and c.contype = 'f' and c.confrelid = 'public.sessions'::regclass), array['FOREIGN KEY (org_id, session_id, workspace_id) REFERENCES sessions(org_id, id, workspace_id) ON DELETE RESTRICT'], 'foreign key: the session, in its own org and workspace');
select is((select count(*)::int from pg_catalog.pg_index as x where x.indrelid = to_regclass('public.session_disconnects') and pg_get_indexdef(x.indexrelid) ~ '\((org_id, workspace_id|org_id, test_id)\)$'), 2, 'indexes: (org_id, workspace_id) and (org_id, test_id)');
select is((select string_agg(tgname || ':' || tgenabled::text || ':' || case when tgtype & 1 = 1 then 'row' else 'statement' end, ' ' order by tgname) from pg_catalog.pg_trigger where tgrelid = to_regclass('public.session_disconnects') and not tgisinternal), 'session_disconnects_append_only:A:row session_disconnects_guard:A:row session_disconnects_no_truncate:A:statement', 'triggers: the guard and the append-only pair, all ENABLE ALWAYS');
select is((select count(*)::int from pg_catalog.pg_proc as p where p.pronamespace = 'private'::regnamespace and p.proname in ('session_disconnects_guard', 'session_disconnects_append_only') and p.prosecdef and p.proconfig = array['search_path=""']), 2, 'MT-7: both trigger functions are DEFINER with the empty search_path');

-- ===== INSERT by the mirror =====
select is(pg_temp.dins('k1', 1), 'OK 1', 'I: trace_worker records an outage');
select is((select workspace_id || '|' || test_id || '|' || label || '|' || seconds || '|' || credited || '|' || ended_by || '|' || (created_at = now())::text from public.session_disconnects where session_id = pg_temp.id('k1_sid') and seq = 1), pg_temp.id('A1') || '|' || pg_temp.id('ta_test') || '|connectivity|600|true|contact|true', 'guard: the workspace and test are the session''s, the label is connectivity');
select is(pg_temp.dins('k1', 2, '{"started_at": "2026-10-14 10:20:00.25+00", "ended_at": "2026-10-14 10:22:05.9+00", "seconds": 125, "credited": false, "ended_by": "suspend"}'), 'OK 1', 'I: an uncredited outage that ended in a suspension; the seconds are the whole seconds');
select is(pg_temp.dins('b1', 1), 'OK 1', 'I: org B''s worker records org B''s outage');
select matches(pg_temp.dins('k1', 1), '^23505', 'I-M3a-5: a second row with the same number is a unique violation');
select pg_temp.op();
create temp table dq as select pg_temp.dsql('k1', 1) || ' on conflict do nothing' as replay, pg_temp.dsql('k1', 9) as fresh;
grant select on dq to public;
select pg_temp.w('trace_worker', pg_temp.id('A'));
select is(pg_temp.try((select replay from dq)), 'OK 0', 'exactly once: a replayed mirror inserts nothing (on conflict do nothing)');
select pg_temp.op();
select matches(pg_temp.dins('k1', 3, jsonb_build_object('workspace_id', pg_temp.id('A1'))), '^42501 permission denied', 'I: the worker cannot supply workspace_id');
select matches(pg_temp.dins('k1', 3, jsonb_build_object('test_id', pg_temp.id('ta_test'))), '^42501 permission denied', 'I: the worker cannot supply test_id');
select matches(pg_temp.dins('k1', 3, '{"label": "integrity"}'), '^42501 permission denied', 'I: the worker cannot supply the label');
select matches(pg_temp.dins('k1', 3, '{"created_at": "2026-01-01 00:00:00+00"}'), '^42501 permission denied', 'I: the worker cannot supply created_at');
select matches(pg_temp.ddef('k1', 3, jsonb_build_object('workspace_id', pg_temp.id('A1'))), '^42501 TRACE_GUARD', 'guard: a supplied workspace_id is refused, even a correct one');
select matches(pg_temp.ddef('k1', 3, jsonb_build_object('test_id', pg_temp.id('ta_test'))), '^42501 TRACE_GUARD', 'guard: a supplied test_id is refused');
select matches(pg_temp.ddef('k1', 3, '{"label": "integrity"}'), '^23514', 'CHECK: the label is connectivity and nothing else (rule 3)');
select matches(pg_temp.dins('k1', 3, '{"seconds": 601}'), '^23514', 'CHECK: seconds is the floor of the gap (one too many)');
select matches(pg_temp.dins('k1', 3, '{"seconds": 599}'), '^23514', 'CHECK: seconds is the floor of the gap (one too few)');
select matches(pg_temp.dins('k1', 3, '{"ended_at": "2026-10-14 10:15:00.9+00", "seconds": 601}'), '^23514', 'CHECK: a fraction is rounded down, never up');
select matches(pg_temp.dins('k1', 3, '{"ended_at": "2026-10-14 10:05:00+00", "seconds": 0}'), '^23514', 'CHECK: an outage ends after it starts');
select matches(pg_temp.dins('k1', 3, '{"ended_at": "2026-10-14 10:04:00+00", "seconds": -60}'), '^23514', 'CHECK: an outage never ends before it starts');
select matches(pg_temp.dins('k1', 3, '{"ended_by": "reviewer"}'), '^23514', 'CHECK: ended by a contact or a suspension');
select matches(pg_temp.dins('k1', 3, '{"ended_by": "suspend"}'), '^23514', 'CHECK: an outage that ended in a suspension is never credited (DB-R-5)');
select matches(pg_temp.dins('k1', 0), '^23514', 'CHECK: outages are numbered from 1');
select matches(pg_temp.dins('k1', 3, '{"ended_at": null}'), '^23502', 'an open outage is never stored');
select matches(pg_temp.dins('k1', 3, '{"credited": null}'), '^23502', 'credited is never null');
select matches(pg_temp.dins('k1', 3, jsonb_build_object('session_id', gen_random_uuid())), '^23503', 'guard: an unknown session is refused');
select matches(pg_temp.dins('k1', 3, jsonb_build_object('session_id', pg_temp.id('b1_sid'))), '^23503', 'guard: a session of another org is an unknown session');
select matches(pg_temp.dins('k1', 3, jsonb_build_object('org_id', pg_temp.id('B'), 'session_id', pg_temp.id('b1_sid'))), '^42501', 'I: the org A worker cannot write an org B row (cross-org)');
select pg_temp.w('trace_worker', pg_temp.id('B'));
select matches(pg_temp.try((select fresh from dq)), '^42501', 'I: trace_worker bound to org B cannot write an org A row');
select pg_temp.w('trace_worker', null);
select matches(pg_temp.try((select fresh from dq)), '^42501', 'I: trace_worker without a job org cannot write');
select pg_temp.op();
select matches(pg_temp.try((select fresh from dq)), '^42501 TRACE_GUARD', 'I: the operator cannot write one (the mirror only)');
select pg_temp.w('trace_quality_worker', pg_temp.id('A'));
select matches(pg_temp.dtry((select fresh from dq)), '^42501 TRACE_GUARD', 'guard: another worker''s role is refused even past the grants');

-- ===== SELECT =====
select pg_temp.w('trace_worker', pg_temp.id('A'));
select is((select count(*)::int from public.session_disconnects where session_id in (pg_temp.id('k1_sid'), pg_temp.id('b1_sid'))), 2, 'S: trace_worker reads its job org''s rows only');
select pg_temp.w('trace_worker', pg_temp.id('B'));
select is((select count(*)::int from public.session_disconnects where session_id in (pg_temp.id('k1_sid'), pg_temp.id('b1_sid'))), 1, 'S: bound to org B it reads org B''s row only');
select pg_temp.w('trace_worker', null);
select is((select count(*)::int from public.session_disconnects), 0, 'S: without a job org it reads nothing');

-- ===== Every other role is denied every operation (A-8, rule 3: no app role and not the integrity worker in M3a) =====
select pg_temp.op();
select is((select coalesce(string_agg(r.rolname || ':' || p.priv, ' ' order by r.rolname, p.priv), '') from pg_catalog.pg_roles as r cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) as p(priv) where (r.rolname like 'trace\_%' or r.rolname in ('anon', 'authenticated', 'service_role', 'authenticator')) and (has_table_privilege(r.oid, to_regclass('public.session_disconnects'), p.priv) or (p.priv in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES') and has_any_column_privilege(r.oid, to_regclass('public.session_disconnects'), p.priv)))), 'trace_worker:INSERT trace_worker:SELECT', 'grants: only trace_worker holds anything, SELECT and INSERT');
select is((select array_agg(a.attname::text order by a.attname::text) from pg_catalog.pg_attribute as a where a.attrelid = to_regclass('public.session_disconnects') and a.attnum > 0 and has_column_privilege('trace_worker', a.attrelid, a.attnum, 'INSERT')), array['credited', 'ended_at', 'ended_by', 'org_id', 'seconds', 'seq', 'session_id', 'started_at'], 'grants: the worker inserts exactly the eight facts');
-- denied(): the same four statements as the current role.
create function pg_temp.denied() returns text language sql as $f$
  select left(pg_temp.try('select 1 from public.session_disconnects'), 23) || '|' || left(pg_temp.try((select fresh from dq)), 23)
    || '|' || left(pg_temp.try('update public.session_disconnects set credited = true'), 23) || '|'
    || left(pg_temp.try('delete from public.session_disconnects'), 23)
$f$;
grant execute on function pg_temp.denied() to public;
select pg_temp.u('owner');
select is(pg_temp.denied(), '42501 permission denied|42501 permission denied|42501 permission denied|42501 permission denied', 'denied: an org owner');
select pg_temp.u('recruiter');
select is(pg_temp.denied(), '42501 permission denied|42501 permission denied|42501 permission denied|42501 permission denied', 'denied: a recruiter');
select pg_temp.u('reviewer');
select is(pg_temp.denied(), '42501 permission denied|42501 permission denied|42501 permission denied|42501 permission denied', 'denied: the assigned reviewer (the audited path is M6, rule 6)');
select pg_temp.u('hm');
select is(pg_temp.denied(), '42501 permission denied|42501 permission denied|42501 permission denied|42501 permission denied', 'denied: a hiring manager');
select pg_temp.u('b_admin');
select is(pg_temp.denied(), '42501 permission denied|42501 permission denied|42501 permission denied|42501 permission denied', 'denied: another org''s admin');
select pg_temp.w('trace_integrity_worker', pg_temp.id('A'));
select is(pg_temp.denied(), '42501 permission denied|42501 permission denied|42501 permission denied|42501 permission denied', 'denied: the integrity worker (rule 3)');
select pg_temp.w('trace_quality_worker', pg_temp.id('A'));
select is(pg_temp.denied(), '42501 permission denied|42501 permission denied|42501 permission denied|42501 permission denied', 'denied: the quality worker (rule 1)');
select pg_temp.w('trace_messaging_worker', pg_temp.id('A'));
select is(pg_temp.denied(), '42501 permission denied|42501 permission denied|42501 permission denied|42501 permission denied', 'denied: the messaging worker');
select pg_temp.w('trace_authoring_worker', pg_temp.id('A'));
select is(pg_temp.denied(), '42501 permission denied|42501 permission denied|42501 permission denied|42501 permission denied', 'denied: the authoring worker');
select pg_temp.w('trace_admin_worker', pg_temp.id('A'));
select is(pg_temp.denied(), '42501 permission denied|42501 permission denied|42501 permission denied|42501 permission denied', 'denied: the admin worker');
select pg_temp.api(pg_temp.id('A'));
select is(pg_temp.denied(), '42501 permission denied|42501 permission denied|42501 permission denied|42501 permission denied', 'denied: the api');
select pg_temp.cl('k1', 'session');
select is(pg_temp.denied(), '42501 permission denied|42501 permission denied|42501 permission denied|42501 permission denied', 'denied: the candidate, even for its own session');
select pg_temp.op();
set local role trace_candidate_gateway;
select is(pg_temp.denied(), '42501 permission denied|42501 permission denied|42501 permission denied|42501 permission denied', 'denied: the gateway role');
reset role;
set local role anon;
select is(pg_temp.denied(), '42501 permission denied|42501 permission denied|42501 permission denied|42501 permission denied', 'denied: anon');
reset role;
set local role service_role;
select is(pg_temp.denied(), '42501 permission denied|42501 permission denied|42501 permission denied|42501 permission denied', 'denied: service_role');
reset role;

-- ===== Append-only for every role (I-M3a-5): the privileges, then the trigger, in normal and replica mode =====
select pg_temp.w('trace_worker', pg_temp.id('A'));
select matches(pg_temp.try('update public.session_disconnects set credited = false'), '^42501 permission denied', 'append-only: the mirror cannot update');
select matches(pg_temp.try('delete from public.session_disconnects'), '^42501 permission denied', 'append-only: the mirror cannot delete');
select matches(pg_temp.try('truncate public.session_disconnects'), '^42501 permission denied', 'append-only: the mirror cannot truncate');
select pg_temp.op();
select matches(pg_temp.try('update public.session_disconnects set credited = false'), '^42501 permission denied', 'append-only: the owner cannot update (privilege revoked)');
select matches(pg_temp.try('delete from public.session_disconnects'), '^42501 permission denied', 'append-only: the owner cannot delete');
select is(pg_temp.try('truncate public.session_disconnects'), 'P0001 TRACE_APPEND_ONLY', 'append-only: the owner cannot truncate (the trigger refuses it)');
select is(pg_temp.try('update public.session_disconnects set seq = 9'), 'P0001 TRACE_APPEND_ONLY', 'append-only: the one column the owner keeps, for the foreign key checks, meets the trigger');
select pg_temp.try('grant update, delete, truncate on public.session_disconnects to postgres');
select is(pg_temp.try('update public.session_disconnects set credited = false'), 'P0001 TRACE_APPEND_ONLY', 'append-only: even with the privilege the trigger refuses an update');
select is(pg_temp.try('delete from public.session_disconnects'), 'P0001 TRACE_APPEND_ONLY', 'append-only: and a delete');
select is(pg_temp.try('truncate public.session_disconnects'), 'P0001 TRACE_APPEND_ONLY', 'append-only: and a truncate');
set local session_replication_role = 'replica';
select is(pg_temp.try('update public.session_disconnects set credited = false'), 'P0001 TRACE_APPEND_ONLY', 'append-only: in replica mode too (ENABLE ALWAYS)');
select is(pg_temp.try('truncate public.session_disconnects'), 'P0001 TRACE_APPEND_ONLY', 'append-only: truncate in replica mode too');
set local session_replication_role = 'origin';
select is((select count(*)::int from public.session_disconnects where session_id in (pg_temp.id('k1_sid'), pg_temp.id('b1_sid'))), 3, 'append-only: the three rows are unchanged');
select is((select count(*)::int from unnest(array['anon', 'authenticated', 'service_role', 'trace_worker', 'trace_candidate']) as r cross join pg_catalog.pg_proc as p where p.pronamespace = 'private'::regnamespace and p.proname in ('session_disconnects_guard', 'session_disconnects_append_only') and has_function_privilege(r, p.oid, 'EXECUTE')), 0, 'DB2-5: no role may call the trigger functions');
