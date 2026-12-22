-- rls_m3a_sweep (spec specs/m3a-session-authority.md revision 3: §12 row rls_m3a_sweep; §1.6 DB-1, DB-14; §4.3 private.sweep_pending; §4.6 I-M3a-4; rules 1, 2). RED first: written from the spec before migration M3a-a. Synthetic data.
-- Times are exact against now(), which is constant in this transaction. conn-v1 credits at most 1,800 s, so the slack of
-- a row past its deadline is 1,800 s + 60 s + 15 min = 2,760 s; a started invitation without a row adds the version's
-- total of 1,800 s = 4,560 s. Rows are read by their own ids with a large limit: other rows in the database do not count.
-- Fixtures (org A, version ta, total_time_seconds 1800), each <key> an invitation with a session id:
--   n1 no row, started 4,561 s ago; n2 no row, started exactly 4,560 s ago; n3 no row, started 1,900 s ago
--   p1 in_progress, deadline 2,761 s ago; p2 deadline exactly 2,760 s ago; p3 deadline in the future
--   p4 in_progress, deadline 2,761 s ago, credited the full 1,800 s; p5 in_progress, deadline 1 day ago
--   u1 suspended long ago; u2 suspended 2,761 s past its deadline
--   q1 submitted long ago; q2 auto_submitted long ago; q3 submitted 10 min ago; b1 as p5 in org B
select pg_temp.pooltv('ta', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.pooltv('tb', pg_temp.id('B'), pg_temp.id('BW'));
select pg_temp.started('n1', 'ta', now() - interval '4561 seconds');
select pg_temp.started('n2', 'ta', now() - interval '4560 seconds');
select pg_temp.started('n3', 'ta', now() - interval '1900 seconds');
select pg_temp.started('p1', 'ta', now() - interval '4561 seconds');
select pg_temp.started('p2', 'ta', now() - interval '4560 seconds');
select pg_temp.started('p3', 'ta', now() - interval '100 seconds');
select pg_temp.started('p4', 'ta', now() - interval '6361 seconds');
select pg_temp.started('p5', 'ta', now() - interval '2 days');
select pg_temp.started('u1', 'ta', now() - interval '2 days');
select pg_temp.started('u2', 'ta', now() - interval '4561 seconds');
select pg_temp.started('q1', 'ta', now() - interval '2 days');
select pg_temp.started('q2', 'ta', now() - interval '2 days');
select pg_temp.started('q3', 'ta', now() - interval '20 minutes');
select pg_temp.started('b1', 'tb', now() - interval '2 days');
-- row(key, deadline offset from the start in seconds, changes): the sessions row of a started invitation.
create function pg_temp.row_(p_key text, p_total int, p_over jsonb default '{}') returns text language plpgsql as $f$
declare v_start timestamptz;
begin
  perform pg_temp.op();
  select started_at into v_start from public.invitations where id = pg_temp.id(p_key);
  return pg_temp.sins(p_key, jsonb_build_object('server_deadline_at', v_start + make_interval(secs => p_total)) || p_over);
end
$f$;
-- at(key, seconds after the start): that instant, as text.
create function pg_temp.at_(p_key text, p_secs int) returns text language sql as $f$
  select (i.started_at + make_interval(secs => p_secs))::text from public.invitations as i where i.id = pg_temp.id(p_key)
$f$;
select is(pg_temp.row_('p1', 1800), 'OK 1', 'fixture: p1 in progress');
select is(pg_temp.row_('p2', 1800), 'OK 1', 'fixture: p2 in progress');
select is(pg_temp.row_('p3', 1800), 'OK 1', 'fixture: p3 in progress, deadline in the future');
select is(pg_temp.row_('p4', 3600, '{"credited_seconds": 1800, "credited_resumes": 3}'), 'OK 1', 'fixture: p4 in progress at the credit cap');
select is(pg_temp.row_('p5', 1800), 'OK 1', 'fixture: p5 in progress a day past its deadline');
select is(pg_temp.row_('b1', 1800), 'OK 1', 'fixture: b1 in progress in org B');
select is(pg_temp.row_('u1', 1800, jsonb_build_object('state', 'suspended_awaiting_reschedule', 'suspended_at', pg_temp.at_('u1', 900))), 'OK 1', 'fixture: u1 suspended long ago');
select is(pg_temp.row_('u2', 1800, jsonb_build_object('state', 'suspended_awaiting_reschedule', 'suspended_at', pg_temp.at_('u2', 900))), 'OK 1', 'fixture: u2 suspended');
select is(pg_temp.row_('q1', 1800, jsonb_build_object('state', 'submitted', 'submit_kind', 'candidate', 'submitted_at', pg_temp.at_('q1', 900))), 'OK 1', 'fixture: q1 submitted');
select is(pg_temp.row_('q2', 1800, jsonb_build_object('state', 'auto_submitted', 'submit_kind', 'deadline', 'submitted_at', pg_temp.at_('q2', 1801))), 'OK 1', 'fixture: q2 auto-submitted');
select is(pg_temp.row_('q3', 1800, jsonb_build_object('state', 'submitted', 'submit_kind', 'candidate', 'submitted_at', pg_temp.at_('q3', 600))), 'OK 1', 'fixture: q3 submitted ten minutes ago');

-- stages(key): what the sweep lists for that session, as trace_worker calls it (the cron is bound to no org).
create function pg_temp.stages(p_key text) returns text language plpgsql as $f$
declare v text;
begin
  perform pg_temp.w('trace_worker', null);
  select coalesce(string_agg(s.stage, ',' order by s.stage), 'none') into v
  from private.sweep_pending(1000000) as s where s.session_id = pg_temp.id(p_key || '_sid');
  perform pg_temp.op();
  return v;
end
$f$;

-- ===== The mirror stage: a started invitation without a row (DB-14) =====
select is(pg_temp.stages('n1'), 'session_mirror', 'DB-14: a started invitation without a row is replayed one second past start + total + creditMax + 60 s + 15 min');
select is(pg_temp.stages('n2'), 'none', 'DB-14: not at the exact boundary');
select is(pg_temp.stages('n3'), 'none', 'DB-14: nor just after its uncredited deadline (the session may still be earning credit)');

-- ===== The mirror stage: an in_progress row past its cap =====
select is(pg_temp.stages('p1'), 'session_mirror', 'an in_progress row is replayed one second past its deadline + creditMax + 60 s + 15 min');
select is(pg_temp.stages('p2'), 'none', 'not at the exact boundary');
select is(pg_temp.stages('p3'), 'none', 'a running session is never listed');
select is(pg_temp.stages('p4'), 'session_mirror', 'a session at the credit cap keeps the same slack after its moved deadline');
select is(pg_temp.stages('p5'), 'session_mirror', 'an in_progress row long past its deadline is only ever replayed: never scored, never banded');
select is(pg_temp.stages('b1'), 'session_mirror', 'the sweep covers every org');

-- ===== A suspended session is listed for nothing (DB-1, I-M3a-4: never scored or banded) =====
select is(pg_temp.stages('u1'), 'none', 'DB-1: an old suspended session reaches neither quality nor integrity, and has nothing to replay');
select is(pg_temp.stages('u2'), 'none', 'DB-1: nor a session suspended past its deadline and cap');

-- ===== The quality and integrity stages: submitted and auto_submitted only =====
select is(pg_temp.stages('q1'), 'integrity_band,quality_score', 'a submitted session without cards is listed for both stages, separately (rule 1)');
select is(pg_temp.stages('q2'), 'integrity_band,quality_score', 'and an auto-submitted one');
select is(pg_temp.stages('q3'), 'none', 'a session submitted ten minutes ago is still with the queue');
-- A suspended session that becomes final in M3b is out of scope: in M3a nothing moves it (rls_m3a_sessions).
select is(pg_temp.supd('p3', jsonb_build_object('mirror_seq', 2, 'state', 'suspended_awaiting_reschedule', 'suspended_at', now())), 'OK 1', 'setup: p3 is suspended by a progress mirror');
select is(pg_temp.stages('p3'), 'none', 'DB-1: a session suspended today is listed for nothing');
select is(pg_temp.supd('p1', '{"mirror_seq": 2, "chain_length": 3, "chain_head": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}'), 'OK 1', 'setup: a late progress mirror for p1');
select is(pg_temp.stages('p1'), 'session_mirror', 'a progress mirror that leaves the row in progress does not hide it from the replay');

-- ===== Shape kept from D1 (rls_d1_sweep pins the ACL, the pinned search_path and the round-robin) =====
select pg_temp.op();
select is((select pg_get_function_result(p.oid) from pg_catalog.pg_proc as p where p.oid = 'private.sweep_pending(integer)'::regprocedure), 'TABLE(org_id uuid, session_id uuid, ruleset_version_id uuid, stage text)', 'the result is unchanged (sweep.ts reads it)');
select is((select count(*)::int from private.sweep_pending(1000000) as s join public.sessions as x on x.id = s.session_id where x.state = 'suspended_awaiting_reschedule'), 0, 'DB-1: no suspended session of any org is listed');
select is((select count(*)::int from private.sweep_pending(1000000) as s join public.sessions as x on x.id = s.session_id where s.stage <> 'session_mirror' and x.state not in ('submitted', 'auto_submitted')), 0, 'DB-1: only submitted and auto_submitted sessions are listed for quality or integrity');
select is((select count(*)::int from private.sweep_pending(1000000) as s where s.ruleset_version_id is distinct from (select v.ruleset_version_id from public.invitations as i join public.test_versions as v on v.org_id = i.org_id and v.id = i.test_version_id where i.session_id = s.session_id and i.org_id = s.org_id)), 0, 'every row carries its own version''s ruleset');
select is((select count(*)::int from pg_catalog.pg_index as x where x.indrelid = 'public.sessions'::regclass and pg_get_indexdef(x.indexrelid) ~ '\(server_deadline_at\) WHERE \(state = ''in_progress''::text\)$'), 1, 'DB-14: the partial index on the deadline of in_progress rows');
select is((select count(*)::int from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_candidate', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker']) as r where has_function_privilege(r, 'private.sweep_pending(integer)', 'EXECUTE')), 0, 'DB2-5: the recreated function is callable by trace_worker only');

-- ===== Sweep memory (W1-14): private.sweep_marks, written by private.sweep_mark only =====
-- A listed row that was replayed, or that has nothing to replay, is left out for 3 hours, so a stuck row neither costs a
-- queue message every minute nor holds a slot. Marks are throttling memory only: losing one costs one more replay.
-- mark(role, org key, session key, stage): one mark through the function, as that role with no job org (the cron).
create function pg_temp.mark(p_role text, p_org text, p_key text, p_stage text, p_extra jsonb default '{}') returns text language plpgsql as $f$
declare v text;
begin
  perform pg_temp.w(p_role, null);
  v := pg_temp.try(format('do $d$ begin if private.sweep_mark(%L::jsonb) <> 1 then raise exception ''marked nothing''; end if; end $d$',
    jsonb_build_array(jsonb_build_object('org_id', pg_temp.id(p_org), 'session_id', pg_temp.id(p_key || '_sid'), 'stage', p_stage) || p_extra)));
  perform pg_temp.op();
  return v;
end
$f$;
-- marks(key): the marks of a session, as the owner sees them: stage and age in seconds.
create function pg_temp.marks(p_key text) returns text language sql as $f$
  select coalesce(string_agg(m.stage || '@' || extract(epoch from now() - m.marked_at)::int, ',' order by m.stage), 'none')
  from private.sweep_marks as m where m.session_id = pg_temp.id(p_key || '_sid')
$f$;
-- age(key, seconds): every mark of the session becomes that old.
create function pg_temp.age_(p_key text, p_secs int) returns void language sql as $f$
  update private.sweep_marks set marked_at = now() - make_interval(secs => p_secs) where session_id = pg_temp.id(p_key || '_sid')
$f$;
select is((select c.relrowsecurity from pg_catalog.pg_class as c where c.oid = 'private.sweep_marks'::regclass), true, 'W1-14: row level security is on');
select is((select count(*)::int from pg_catalog.pg_policy as p where p.polrelid = 'private.sweep_marks'::regclass), 0, 'W1-14: and has no policy, so nothing but the owner reads or writes the table');
select is((select coalesce(string_agg(distinct coalesce(r.rolname, 'PUBLIC'), ','), 'none') from pg_catalog.pg_class as c cross join lateral aclexplode(c.relacl) as a left join pg_catalog.pg_roles as r on r.oid = a.grantee where c.oid = 'private.sweep_marks'::regclass and a.grantee <> c.relowner), 'none', 'W1-14: no role but the owner holds a privilege on the table');
select is((select string_agg(a.attname, ',' order by x.ord) from pg_catalog.pg_index as i cross join lateral unnest(i.indkey::int2[]) with ordinality as x(attnum, ord) join pg_catalog.pg_attribute as a on a.attrelid = i.indrelid and a.attnum = x.attnum where i.indrelid = 'private.sweep_marks'::regclass and i.indisprimary), 'org_id,session_id,stage', 'W1-14: one mark per org, session and stage');
select is((select c.confrelid::regclass::text || ':' || c.confdeltype::text from pg_catalog.pg_constraint as c where c.conrelid = 'private.sweep_marks'::regclass and c.contype = 'f'), 'invitations:c', 'W1-14: a mark belongs to an invitation and never blocks its deletion');
select is((select p.prosecdef::text || '/' || p.provolatile::text || '/' || array_to_string(p.proconfig, ',') from pg_catalog.pg_proc as p where p.oid = 'private.sweep_mark(jsonb)'::regprocedure), 'true/v/search_path=""', 'W1-14: sweep_mark is a DEFINER with an empty search path');
select is((select coalesce(string_agg(r, ',' order by r), 'none') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_candidate', 'trace_candidate_gateway', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_authoring_worker', 'trace_admin_worker', 'trace_messaging_worker']) as r where has_function_privilege(r, 'private.sweep_mark(jsonb)', 'EXECUTE')), 'trace_worker', 'W1-14: only trace_worker may call sweep_mark');
select is((select p.prosrc ~ '(^|[^a-z_])(quality|integrity)[.][a-z_]' from pg_catalog.pg_proc as p where p.oid = 'private.sweep_mark(jsonb)'::regprocedure), false, 'W1-14, rule 1: its body names neither quality.* nor integrity.*');
select is((select string_agg(r || ':' || left(pg_temp.mark(r, 'A', 'n1', 'session_mirror'), 23), ',') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_candidate', 'trace_quality_worker', 'trace_integrity_worker', 'trace_authoring_worker', 'trace_admin_worker', 'trace_messaging_worker']) as r where pg_temp.mark(r, 'A', 'n1', 'session_mirror') !~ '^42501 permission denied'), null, 'W1-14: every other role is refused when it calls sweep_mark');
select pg_temp.w('trace_worker', pg_temp.id('A'));
select matches(pg_temp.try('select 1 from private.sweep_marks'), '^42501 permission denied', 'W1-14: trace_worker cannot read the table itself');
select matches(pg_temp.try(format('insert into private.sweep_marks (org_id, session_id, stage) values (%L, %L, %L)', pg_temp.id('A'), pg_temp.id('n1_sid'), 'session_mirror')), '^42501 permission denied', 'W1-14: nor insert');
select matches(pg_temp.try('update private.sweep_marks set marked_at = now()'), '^42501 permission denied', 'W1-14: nor update');
select matches(pg_temp.try('delete from private.sweep_marks'), '^42501 permission denied', 'W1-14: nor delete');
select pg_temp.op();

-- A mark hides its own stage of its own session, for every branch of the function.
select is(pg_temp.mark('trace_worker', 'A', 'n1', 'session_mirror'), 'OK 0', 'W1-14: trace_worker marks a started invitation without a row, with no job org');
select is(pg_temp.stages('n1'), 'none', 'W1-14: which the sweep then leaves out');
select is(pg_temp.stages('p5'), 'session_mirror', 'W1-14: and only that session');
select is(pg_temp.mark('trace_worker', 'A', 'p5', 'session_mirror'), 'OK 0', 'W1-14: an in_progress row past its cap is marked');
select is(pg_temp.stages('p5'), 'none', 'W1-14: and left out');
select is(pg_temp.mark('trace_worker', 'B', 'b1', 'session_mirror'), 'OK 0', 'W1-14: a session of another org too');
select is(pg_temp.stages('b1'), 'none', 'W1-14: and left out');
select is(pg_temp.mark('trace_worker', 'A', 'q1', 'quality_score'), 'OK 0', 'W1-14: a submitted session is marked for one stage');
select is(pg_temp.stages('q1'), 'integrity_band', 'W1-14: the other stage stays listed (rule 1: two stages, two marks)');
select is(pg_temp.mark('trace_worker', 'A', 'q1', 'integrity_band'), 'OK 0', 'W1-14: then for the other');
select is(pg_temp.stages('q1'), 'none', 'W1-14: and neither is listed');
select is(pg_temp.stages('q2'), 'integrity_band,quality_score', 'W1-14: an unmarked submitted session keeps both');

-- Three hours: longer than one message lives in the queue (15 retries, 6,930 s), then the row is tried again.
select pg_temp.age_('n1', 10799);
select is(pg_temp.stages('n1'), 'none', 'W1-14: a mark holds for one second short of 3 hours');
select pg_temp.age_('n1', 10800);
select is(pg_temp.stages('n1'), 'session_mirror', 'W1-14: at 3 hours the row is listed again');
select pg_temp.age_('q1', 10800);
select is(pg_temp.stages('q1'), 'integrity_band,quality_score', 'W1-14: and so are both stages of a submitted session');
select pg_temp.age_('p5', 60);
select is(pg_temp.mark('trace_worker', 'A', 'n1', 'session_mirror', jsonb_build_object('marked_at', now() + interval '1 year')), 'OK 0', 'W1-14: an expired mark is renewed');
select is(pg_temp.marks('n1'), 'session_mirror@0', 'W1-14: with the time of the database, whatever the caller sends');
select is(pg_temp.marks('q1'), 'none', 'W1-14: the same call purges the expired marks of other sessions');
select is(pg_temp.marks('p5'), 'session_mirror@60', 'W1-14: and keeps the ones that still hold');

-- What the function refuses or ignores.
select pg_temp.w('trace_worker', null);
select is(private.sweep_mark('[]'), 0, 'W1-14: an empty batch marks nothing');
select is(private.sweep_mark(jsonb_build_array(jsonb_build_object('org_id', pg_temp.id('B'), 'session_id', pg_temp.id('n1_sid'), 'stage', 'session_mirror'))), 0, 'W1-14: a session under another org is not marked');
select is(private.sweep_mark(jsonb_build_array(jsonb_build_object('org_id', pg_temp.id('A'), 'session_id', gen_random_uuid(), 'stage', 'session_mirror'))), 0, 'W1-14: nor an unknown session, which is no error');
select is(private.sweep_mark((select jsonb_agg(jsonb_build_object('org_id', pg_temp.id('A'), 'session_id', pg_temp.id('q2_sid'), 'stage', s)) from unnest(array['quality_score', 'integrity_band', 'quality_score']) as s)), 2, 'W1-14: one call marks a batch, and a row named twice counts once');
select matches(pg_temp.try(format('select private.sweep_mark(%L)', jsonb_build_array(jsonb_build_object('org_id', pg_temp.id('A'), 'session_id', pg_temp.id('n1_sid'), 'stage', 'reject')))), '^23514', 'W1-14: a stage the sweep does not know is refused');
select matches(pg_temp.try('select private.sweep_mark(null)'), '^22023', 'W1-14: null is refused');
select matches(pg_temp.try($$select private.sweep_mark('{"org_id": 1}')$$), '^22023', 'W1-14: anything but an array is refused');
select matches(pg_temp.try($$select private.sweep_mark((select jsonb_agg('{}'::jsonb) from generate_series(1, 501)))$$), '^22023', 'W1-14: more rows than one sweep can list are refused');
select pg_temp.op();

-- A stuck row frees its slot: the no-fresh-mark test sits inside each branch, before the round-robin and the limit.
create table pg_temp.first_ as select * from private.sweep_pending(1);
grant select on pg_temp.first_ to trace_worker;
select is((select count(*)::int from pg_temp.first_), 1, 'setup: the sweep of one slot lists a row');
select pg_temp.w('trace_worker', null);
select is(private.sweep_mark((select jsonb_agg(jsonb_build_object('org_id', f.org_id, 'session_id', f.session_id, 'stage', f.stage)) from pg_temp.first_ as f)), 1, 'setup: which is marked');
select pg_temp.op();
select is((select count(*)::int || '/' || count(*) filter (where (s.session_id, s.stage) in (select f.session_id, f.stage from pg_temp.first_ as f)) from private.sweep_pending(1) as s), '1/0', 'W1-14: the one slot goes to the next row, not to the marked one');

-- Lock order (database review M-1): every new mark takes a KEY SHARE lock on its invitation (the foreign key), and the
-- drive functions that lock many invitations do so in id order (invitations_follow_end, drives_cancel_messages). Marks are
-- written in the same order, so a sweep and a deadline change cannot deadlock. Rows land in the table as they are inserted.
delete from private.sweep_marks;
select pg_temp.w('trace_worker', null);
select is(private.sweep_mark((select jsonb_agg(jsonb_build_object('org_id', pg_temp.id('A'), 'session_id', pg_temp.id(k || '_sid'), 'stage', 'session_mirror')) from unnest(array['n1', 'n2', 'n3', 'p1', 'p2', 'p3', 'p4', 'p5', 'u1', 'u2']) as k)), 10, 'setup: ten sessions are marked in one call');
select pg_temp.op();
select is((select array_agg(i.id order by m.ctid) from private.sweep_marks as m join public.invitations as i on i.org_id = m.org_id and i.session_id = m.session_id), (select array_agg(i.id order by i.id) from private.sweep_marks as m join public.invitations as i on i.org_id = m.org_id and i.session_id = m.session_id), 'DB review M-1: marks lock their invitations in id order, as the drive functions do');
