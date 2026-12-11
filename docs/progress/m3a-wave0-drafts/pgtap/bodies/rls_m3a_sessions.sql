-- rls_m3a_sessions (spec specs/m3a-session-authority.md revision 3: §12 row rls_m3a_sessions; §1.6 SR-8, DB-1, DB-4, DB-5, DB-8, DB-16; §1.7 SR2-4, DB2-1, DB2-5; §4.1, §4.2, §4.3, §4.5, §4.6 I-M3a-1 to 4 and 8; AT-M3a-10, AT-M3a-12; lead rulings L6; rules 1, 2, 3, 9). RED first: written from the spec before migration M3a-a. Synthetic data.
-- Fixtures: ta = a published version in org A (total_time_seconds 1800, so the deadline cap is start + 3,600 s); tb in org
-- B. k<n> = invitations started at 2026-10-14 10:00 UTC with a consent and a session id and no sessions row yet.
select pg_temp.pooltv('ta', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.pooltv('tb', pg_temp.id('B'), pg_temp.id('BW'));
select pg_temp.started('k' || n, 'ta') from generate_series(1, 12) as n;
select pg_temp.started('b1', 'tb');
insert into public.assignments (org_id, membership_id, scope, test_id, as_role)
  select m.org_id, m.id, 'test', pg_temp.id('ta_test'), 'reviewer'
  from public.memberships as m where m.org_id = pg_temp.id('A') and m.user_id = pg_temp.id('reviewer');
-- The operational columns staff and the integrity worker may read (every pre-M3a column plus ten), and the five context
-- counters no app role may read (rule 3).
create function pg_temp.allowed() returns text[] language sql immutable as $f$
  select array['adult_confirmed_at_start', 'chain_head', 'chain_length', 'connectivity_policy', 'consent_id', 'created_at',
    'credited_resumes', 'credited_seconds', 'id', 'invitation_id', 'last_event_seq', 'mirror_seq', 'org_id',
    'outage_count', 'outage_seconds_total', 'receipt_ref', 'ruleset_version_id', 'server_deadline_at', 'started_at',
    'state', 'stream_count', 'submit_kind', 'submitted_at', 'suspended_at', 'test_id', 'test_version_id', 'workspace_id']
$f$;
create function pg_temp.counters() returns text[] language sql immutable as $f$
  select array['clock_regressions', 'nonce_mismatches', 'outages_near_threshold', 'paused_edit_refusals', 'relogin_count']
$f$;
grant execute on function pg_temp.allowed(), pg_temp.counters() to public;
-- cols(role, privilege): the sessions columns the role holds the privilege on.
create function pg_temp.cols(p_role text, p_priv text) returns text[] language sql stable as $f$
  select coalesce(array_agg(a.attname::text order by a.attname::text), '{}')
  from pg_catalog.pg_attribute as a
  where a.attrelid = 'public.sessions'::regclass and a.attnum > 0 and not a.attisdropped
    and has_column_privilege(p_role, 'public.sessions'::regclass, a.attnum, p_priv)
$f$;
-- chk(text): true when sessions has exactly one CHECK with this definition.
create function pg_temp.chk(p_def text) returns int language sql stable as $f$
  select count(*)::int from pg_catalog.pg_constraint as c
  where c.conrelid = 'public.sessions'::regclass and c.contype = 'c' and pg_get_constraintdef(c.oid) = p_def
$f$;

-- ===== Catalogue: columns and CHECKs (§4.2, DB-4) =====
select is((select array_agg(a.attname::text order by a.attname::text) from pg_catalog.pg_attribute as a where a.attrelid = 'public.sessions'::regclass and a.attnum > 0 and not a.attisdropped), (select array_agg(x order by x) from unnest(pg_temp.allowed() || pg_temp.counters()) as x), 'columns: sessions holds exactly the D1 columns, the ten operational columns and the five context counters (no score, band or outcome column: rules 1 and 2)');
select is((select string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || case when a.attnotnull then 'notnull' else 'null' end || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '-'), ' ' order by a.attname) from pg_catalog.pg_attribute as a left join pg_catalog.pg_attrdef as d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attrelid = 'public.sessions'::regclass and a.attname in ('chain_head', 'chain_length', 'connectivity_policy', 'credited_resumes', 'credited_seconds', 'last_event_seq', 'outage_count', 'outage_seconds_total', 'stream_count', 'suspended_at')), 'chain_head:text:null:- chain_length:integer:notnull:0 connectivity_policy:text:notnull:''conn-v1''::text credited_resumes:smallint:notnull:0 credited_seconds:integer:notnull:0 last_event_seq:bigint:notnull:0 outage_count:integer:notnull:0 outage_seconds_total:integer:notnull:0 stream_count:integer:notnull:1 suspended_at:timestamp with time zone:null:-', 'columns: types, nullability and defaults of the operational columns');
select is((select string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || case when a.attnotnull then 'notnull' else 'null' end || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '-'), ' ' order by a.attname) from pg_catalog.pg_attribute as a left join pg_catalog.pg_attrdef as d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attrelid = 'public.sessions'::regclass and a.attname = any (pg_temp.counters())), 'clock_regressions:integer:notnull:0 nonce_mismatches:integer:notnull:0 outages_near_threshold:integer:notnull:0 paused_edit_refusals:integer:notnull:0 relogin_count:integer:notnull:0', 'columns: types, nullability and defaults of the context counters');
select is((select count(*)::int from pg_catalog.pg_attribute as a where a.attrelid = 'public.sessions'::regclass and a.attname = any (pg_temp.counters()) and col_description(a.attrelid, a.attnum) ~ 'rule 3'), 5, 'columns: the comment of each context counter names rule 3');
select is((select count(*)::int from unnest(array['CHECK (((state = ''in_progress''::text) = ((submitted_at IS NULL) AND (submit_kind IS NULL))))', 'CHECK (((state = ''auto_submitted''::text) = (submit_kind = ''deadline''::text)))', 'CHECK ((state = ANY (ARRAY[''in_progress''::text, ''submitted''::text, ''auto_submitted''::text])))']) as d where pg_temp.chk(d) > 0), 0, 'CHECKs: the three D1 definitions are gone (DB-4)');
select is((select array_agg(pg_temp.chk(d)) from unnest(array['CHECK ((server_deadline_at > started_at))', 'CHECK (((submitted_at IS NULL) OR (submitted_at >= started_at)))', 'CHECK (adult_confirmed_at_start)', 'CHECK ((mirror_seq >= 1))', 'CHECK ((submit_kind = ANY (ARRAY[''candidate''::text, ''deadline''::text])))']) as d), array[1, 1, 1, 1, 1], 'CHECKs: the other D1 CHECKs are kept');
select is((select string_agg(c.conname, ' ' order by c.conname) from pg_catalog.pg_constraint as c where c.conrelid = 'public.sessions'::regclass and c.contype = 'c' and c.conname in ('sessions_state_check', 'sessions_submitted_at_state_check', 'sessions_submit_kind_state_check', 'sessions_submit_kind_value_check', 'sessions_suspended_at_state_check') and c.convalidated), 'sessions_state_check sessions_submit_kind_state_check sessions_submit_kind_value_check sessions_submitted_at_state_check sessions_suspended_at_state_check', 'CHECKs: the five replacements are named and validated');
select is((select count(*)::int from pg_catalog.pg_constraint as c where c.conrelid = 'public.sessions'::regclass and c.contype = 'u' and pg_get_constraintdef(c.oid) = 'UNIQUE (org_id, id, workspace_id)'), 1, 'unique: (org_id, id, workspace_id), the target of session_disconnects');
select is(pg_temp.chk('CHECK ((connectivity_policy ~ ''^conn-v[0-9]+$''::text))'), 1, 'CHECKs: connectivity_policy is conn-v<n>');
select is(pg_temp.chk('CHECK (((chain_length = 0) OR (chain_head IS NOT NULL)))'), 1, 'CHECKs: a chain with entries has a head (DB-R-3)');

-- ===== INSERT: the progress and final mirrors (§3.7, §4.3, L6) =====
select is(pg_temp.sins('k1'), 'OK 1', 'I: trace_worker inserts an in_progress row (a progress mirror)');
select is((select connectivity_policy || '|' || credited_seconds || '|' || credited_resumes || '|' || stream_count || '|' || outage_count || '|' || outage_seconds_total || '|' || coalesce(chain_head, 'null') || '|' || chain_length || '|' || last_event_seq || '|' || relogin_count || '|' || outages_near_threshold || '|' || paused_edit_refusals || '|' || nonce_mismatches || '|' || clock_regressions || '|' || coalesce(suspended_at::text, 'null') from public.sessions where id = pg_temp.id('k1_sid')), 'conn-v1|0|0|1|0|0|null|0|0|0|0|0|0|0|null', 'I: a pre-M3a statement (no new column named) stores the defaults');
select is(pg_temp.sins('k2', '{"state": "suspended_awaiting_reschedule", "suspended_at": "2026-10-14 10:25:00+00"}'), 'OK 1', 'L6: a suspend message may be the first to reach Postgres');
select is(pg_temp.sins('k3', '{"state": "submitted", "submit_kind": "candidate", "submitted_at": "2026-10-14 10:20:00+00"}'), 'OK 1', 'I: a submitted row (a final mirror before any progress, E17)');
select is(pg_temp.sins('k4', '{"state": "auto_submitted", "submit_kind": "deadline", "submitted_at": "2026-10-14 10:31:00+00"}'), 'OK 1', 'I: an auto-submitted row');
select is(pg_temp.sins('k5', '{"connectivity_policy": "conn-v1", "credited_seconds": 1800, "credited_resumes": 3, "stream_count": 4, "outage_count": 3, "outage_seconds_total": 1800, "chain_head": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "chain_length": 9, "last_event_seq": 40, "relogin_count": 2, "outages_near_threshold": 1, "paused_edit_refusals": 2, "nonce_mismatches": 1, "clock_regressions": 1, "server_deadline_at": "2026-10-14 11:00:00+00"}'), 'OK 1', 'I: trace_worker may write every new column, at the policy v1 limits and with a deadline exactly at start + 1800 s + 1800 s (I-M3a-1, I-M3a-2)');

-- The deadline cap refuses only past it (DB-16).
select matches(pg_temp.sins('k6', '{"server_deadline_at": "2026-10-14 11:00:01+00"}'), '^42501 TRACE_GUARD: the deadline is past', 'I-M3a-1: one second past start + duration + creditMax is refused');
select matches(pg_temp.sins('k6', '{"server_deadline_at": "2026-10-14 11:00:00.001+00"}'), '^42501 TRACE_GUARD: the deadline is past', 'I-M3a-1: one millisecond past the cap is refused');
select matches(pg_temp.sins('k6', '{"server_deadline_at": "infinity"}'), '^42501 TRACE_GUARD: the deadline is past', 'I-M3a-1: an infinite deadline is refused');
select matches(pg_temp.sins('k6', '{"server_deadline_at": null}'), '^23502', 'a null deadline is left to NOT NULL');
select matches(pg_temp.sins('k6', '{"connectivity_policy": "conn-v2"}'), '^42501 TRACE_GUARD: unknown connectivity policy', 'SR2-4: a policy the database does not know is refused');
select matches(pg_temp.sins('k6', '{"connectivity_policy": "other"}'), '^(42501 TRACE_GUARD: unknown connectivity policy|23514)', 'a malformed policy id is refused');

-- NULL-safe CHECKs (DB-4): every state with every wrong submit field.
select matches(pg_temp.sins('k6', '{"state": "submitted", "submit_kind": null, "submitted_at": "2026-10-14 10:20:00+00"}'), '^23514', 'CHECK: submitted needs submit_kind');
select matches(pg_temp.sins('k6', '{"state": "auto_submitted", "submit_kind": null, "submitted_at": "2026-10-14 10:20:00+00"}'), '^23514', 'CHECK: auto_submitted needs submit_kind (the D1 CHECK was null here, so it passed)');
select matches(pg_temp.sins('k6', '{"state": "submitted", "submit_kind": "deadline", "submitted_at": "2026-10-14 10:20:00+00"}'), '^23514', 'CHECK: submitted is the candidate''s');
select matches(pg_temp.sins('k6', '{"state": "auto_submitted", "submit_kind": "candidate", "submitted_at": "2026-10-14 10:20:00+00"}'), '^23514', 'CHECK: auto_submitted is the deadline''s');
select matches(pg_temp.sins('k6', '{"state": "submitted", "submit_kind": "candidate", "submitted_at": null}'), '^23514', 'CHECK: submitted needs submitted_at');
select matches(pg_temp.sins('k6', '{"state": "auto_submitted", "submit_kind": "deadline", "submitted_at": null}'), '^23514', 'CHECK: auto_submitted needs submitted_at');
select matches(pg_temp.sins('k6', '{"state": "in_progress", "submit_kind": "candidate"}'), '^23514', 'CHECK: in_progress has no submit_kind');
select matches(pg_temp.sins('k6', '{"state": "in_progress", "submitted_at": "2026-10-14 10:20:00+00"}'), '^23514', 'CHECK: in_progress has no submitted_at');
select matches(pg_temp.sins('k6', '{"state": "in_progress", "suspended_at": "2026-10-14 10:20:00+00"}'), '^23514', 'CHECK: in_progress has no suspended_at');
select matches(pg_temp.sins('k6', '{"state": "submitted", "submit_kind": "candidate", "submitted_at": "2026-10-14 10:20:00+00", "suspended_at": "2026-10-14 10:20:00+00"}'), '^23514', 'CHECK: a submitted session was not suspended (I-M3a-4)');
select matches(pg_temp.sins('k6', '{"state": "suspended_awaiting_reschedule"}'), '^23514', 'CHECK: suspended needs suspended_at (I-M3a-4)');
select matches(pg_temp.sins('k6', '{"state": "suspended_awaiting_reschedule", "suspended_at": "2026-10-14 10:20:00+00", "submitted_at": "2026-10-14 10:20:00+00"}'), '^23514', 'CHECK: suspended has no submitted_at (I-M3a-4)');
select matches(pg_temp.sins('k6', '{"state": "suspended_awaiting_reschedule", "suspended_at": "2026-10-14 10:20:00+00", "submit_kind": "deadline"}'), '^23514', 'CHECK: suspended has no submit_kind');
select matches(pg_temp.sins('k6', '{"state": "rejected"}'), '^23514', 'CHECK: no state means an outcome (rule 2)');
select matches(pg_temp.sins('k6', '{"credited_seconds": 1801}'), '^23514', 'CHECK: credited_seconds is at most 1800 (policy v1, I-M3a-2)');
select matches(pg_temp.sins('k6', '{"credited_resumes": 4}'), '^23514', 'CHECK: credited_resumes is at most 3 (policy v1, I-M3a-2)');
select is((select string_agg(c || ':' || left(pg_temp.sins('k6', jsonb_build_object(c, -1)), 5), ' ' order by c) from unnest(array['chain_length', 'clock_regressions', 'credited_resumes', 'credited_seconds', 'last_event_seq', 'nonce_mismatches', 'outage_count', 'outage_seconds_total', 'outages_near_threshold', 'paused_edit_refusals', 'relogin_count', 'stream_count']) as c), 'chain_length:23514 clock_regressions:23514 credited_resumes:23514 credited_seconds:23514 last_event_seq:23514 nonce_mismatches:23514 outage_count:23514 outage_seconds_total:23514 outages_near_threshold:23514 paused_edit_refusals:23514 relogin_count:23514 stream_count:23514', 'CHECK: no counter is negative');
select matches(pg_temp.sins('k6', '{"stream_count": 0}'), '^23514', 'CHECK: a session has at least one stream');
select matches(pg_temp.sins('k6', '{"chain_head": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}'), '^23514', 'CHECK: chain_head is 64 lower-case hex digits');
select matches(pg_temp.sins('k6', '{"chain_head": "abc"}'), '^23514', 'CHECK: chain_head is a SHA-256');
select matches(pg_temp.sins('k6', '{"chain_length": 3}'), '^23514', 'CHECK: a chain of three entries has a head (DB-R-3)');
select matches(pg_temp.sins('k6', '{"adult_confirmed_at_start": false}'), '^23514', 'rule 9: adult_confirmed_at_start is still required');

-- Roles and orgs.
select matches(pg_temp.sins('k6', jsonb_build_object('workspace_id', pg_temp.id('A1'))), '^42501 permission denied', 'I: the worker cannot supply workspace_id (the guard copies it)');
select matches(pg_temp.sins('k6', jsonb_build_object('test_id', pg_temp.id('ta_test'))), '^42501 permission denied', 'I: the worker cannot supply test_id');
select pg_temp.op();
select matches(pg_temp.try(pg_temp.ssql('k6')), '^42501 TRACE_GUARD: sessions are written by the mirror only', 'I: the operator cannot insert a session');
create temp table s6 as select pg_temp.ssql('k6') as q;
grant select on s6 to public;
select pg_temp.w('trace_worker', pg_temp.id('B'));
select matches(pg_temp.try((select q from s6)), '^42501', 'I: trace_worker bound to org B cannot insert an org A session (cross-org)');
select pg_temp.w('trace_worker', null);
select matches(pg_temp.try((select q from s6)), '^42501', 'I: trace_worker without a job org cannot insert');
select pg_temp.w('trace_quality_worker', pg_temp.id('A'));
select matches(pg_temp.try((select q from s6)), '^42501 permission denied', 'I: trace_quality_worker cannot insert');
select pg_temp.w('trace_integrity_worker', pg_temp.id('A'));
select matches(pg_temp.try((select q from s6)), '^42501 permission denied', 'I: trace_integrity_worker cannot insert');
select pg_temp.api(pg_temp.id('A'));
select matches(pg_temp.try((select q from s6)), '^42501 permission denied', 'I: trace_api cannot insert');
select pg_temp.u('owner');
select matches(pg_temp.try((select q from s6)), '^42501 permission denied', 'I: an org owner cannot insert');
select pg_temp.cl('k6', 'lobby');
select matches(pg_temp.try((select q from s6)), '^42501 permission denied', 'I: trace_candidate cannot insert its own session');
select pg_temp.op();
select is(pg_temp.sins('b1'), 'OK 1', 'I: the org B worker writes the org B session');

-- ===== UPDATE: forward only (I-M3a-1, I-M3a-3) =====
select is(pg_temp.supd('k1', '{"mirror_seq": 2, "server_deadline_at": "2026-10-14 10:50:00+00", "credited_seconds": 1200, "credited_resumes": 1, "stream_count": 2, "outage_count": 1, "outage_seconds_total": 1200, "chain_head": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "chain_length": 5, "last_event_seq": 20, "relogin_count": 1, "outages_near_threshold": 1, "paused_edit_refusals": 1, "nonce_mismatches": 1, "clock_regressions": 1}'), 'OK 1', 'U: a progress mirror with a higher seq moves the deadline and the counters forward');
select matches(pg_temp.supd('k1', '{"mirror_seq": 2}'), '^42501 TRACE_GUARD: mirror_seq moves forward only', 'I-M3a-3: an equal seq is refused');
select matches(pg_temp.supd('k1', '{"mirror_seq": 1}'), '^42501 TRACE_GUARD: mirror_seq moves forward only', 'I-M3a-3: a lower seq is refused');
select matches(pg_temp.supd('k1', '{"chain_length": 6}'), '^42501 TRACE_GUARD: mirror_seq moves forward only', 'I-M3a-3: an update that names no seq is refused');
select matches(pg_temp.supd('k1', '{"mirror_seq": 3, "server_deadline_at": "2026-10-14 10:49:59+00"}'), '^42501 TRACE_GUARD: the deadline (moves|never moves)', 'I-M3a-1: the deadline never moves back');
select matches(pg_temp.supd('k1', '{"mirror_seq": 3, "server_deadline_at": "2026-10-14 11:00:01+00"}'), '^42501 TRACE_GUARD: the deadline is past', 'I-M3a-1: the cap holds on an update');
select is((select string_agg(c || ':' || substr(pg_temp.supd('k1', jsonb_build_object('mirror_seq', 3, c, (select (to_jsonb(s) ->> c)::bigint - 1 from public.sessions as s where s.id = pg_temp.id('k1_sid')))), 1, 34), ' ' order by c) from unnest(array['chain_length', 'clock_regressions', 'credited_resumes', 'credited_seconds', 'last_event_seq', 'nonce_mismatches', 'outage_count', 'outage_seconds_total', 'outages_near_threshold', 'paused_edit_refusals', 'relogin_count', 'stream_count']) as c), (select string_agg(c || ':42501 TRACE_GUARD: a counter never', ' ' order by c) from unnest(array['chain_length', 'clock_regressions', 'credited_resumes', 'credited_seconds', 'last_event_seq', 'nonce_mismatches', 'outage_count', 'outage_seconds_total', 'outages_near_threshold', 'paused_edit_refusals', 'relogin_count', 'stream_count']) as c), 'I-M3a-3: each of the twelve counters is refused when it goes down');
select matches(pg_temp.supd('k1', '{"mirror_seq": 3, "chain_head": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"}'), '^42501 TRACE_GUARD: the chain head changes only', 'DB-R-3: another head for a chain of the same length is refused');
select matches(pg_temp.supd('k1', '{"mirror_seq": 3, "chain_head": null}'), '^42501 TRACE_GUARD: the chain head changes only', 'DB-R-3: nor is the head cleared');
select matches(pg_temp.supd('k1', '{"mirror_seq": 3, "credited_seconds": null}'), '^23502', 'a null counter is left to NOT NULL');
select matches(pg_temp.supd('k1', '{"mirror_seq": 3, "server_deadline_at": null}'), '^23502', 'a null deadline is left to NOT NULL');
select matches(pg_temp.supd('k1', '{"mirror_seq": 3, "connectivity_policy": "conn-v2"}'), '^42501 TRACE_GUARD: session pins, times, policy and receipt are set once$', 'set once: the pinned policy never changes');
select matches(pg_temp.supd('k1', '{"mirror_seq": 3, "credited_seconds": 1801}'), '^23514', 'CHECK: the credit limit holds on an update');
select is((select string_agg(c || ':' || left(pg_temp.supd('k1', jsonb_build_object('mirror_seq', 3, c, v)), 23), ' ' order by c) from (values ('adult_confirmed_at_start', 'true'), ('consent_id', gen_random_uuid()::text), ('invitation_id', gen_random_uuid()::text), ('org_id', gen_random_uuid()::text), ('receipt_ref', 'RCNEW0001'), ('ruleset_version_id', gen_random_uuid()::text), ('started_at', '2026-10-14 09:00:00+00'), ('test_id', gen_random_uuid()::text), ('test_version_id', gen_random_uuid()::text), ('workspace_id', gen_random_uuid()::text)) as x(c, v)), (select string_agg(c || ':42501 permission denied', ' ' order by c) from unnest(array['adult_confirmed_at_start', 'consent_id', 'invitation_id', 'org_id', 'receipt_ref', 'ruleset_version_id', 'started_at', 'test_id', 'test_version_id', 'workspace_id']) as c), 'U: the worker holds no UPDATE on ids, pins, the start, the adult flag or the receipt');
select is(pg_temp.supd('k1', '{"mirror_seq": 3, "server_deadline_at": "2026-10-14 11:00:00+00", "credited_seconds": 1800, "credited_resumes": 2}'), 'OK 1', 'U: the deadline reaches exactly the cap');

-- The immutable columns are refused by the guard too, not only by the grants.
create function pg_temp.dsupd(p_key text, p_set jsonb) returns text language plpgsql as $f$
declare v_sql text; v_r text;
begin
  perform pg_temp.op();
  select format('update public.sessions set mirror_seq = mirror_seq + 1, %s where id = %L', string_agg(format('%I = %s', e.key, quote_nullable(e.value)), ', '), pg_temp.id(p_key || '_sid')) into v_sql
  from jsonb_each_text(p_set) as e;
  perform pg_temp.w('trace_worker', pg_temp.id('A'));
  v_r := pg_temp.dtry(v_sql);
  perform pg_temp.op();
  return v_r;
end
$f$;
select is((select string_agg(c || ':' || left(pg_temp.dsupd('k1', jsonb_build_object(c, v)), 31), ' ' order by c) from (values ('connectivity_policy', 'conn-v9'), ('consent_id', gen_random_uuid()::text), ('created_at', '2026-01-01 00:00:00+00'), ('id', gen_random_uuid()::text), ('invitation_id', gen_random_uuid()::text), ('org_id', gen_random_uuid()::text), ('receipt_ref', 'RCNEW0001'), ('ruleset_version_id', gen_random_uuid()::text), ('started_at', '2026-10-14 09:00:00+00'), ('test_id', gen_random_uuid()::text), ('test_version_id', gen_random_uuid()::text), ('workspace_id', gen_random_uuid()::text)) as x(c, v)), (select string_agg(c || ':42501 TRACE_GUARD: session pins', ' ' order by c) from unnest(array['connectivity_policy', 'consent_id', 'created_at', 'id', 'invitation_id', 'org_id', 'receipt_ref', 'ruleset_version_id', 'started_at', 'test_id', 'test_version_id', 'workspace_id']) as c), 'set once: the guard refuses a change of any id, pin, start, receipt or policy, whoever runs the statement');

-- ===== Transitions (§4.3, §8, I-M3a-4) =====
select is(pg_temp.supd('k1', '{"mirror_seq": 4, "state": "suspended_awaiting_reschedule", "suspended_at": "2026-10-14 10:40:00+00"}'), 'OK 1', 'in_progress -> suspended_awaiting_reschedule');
select is(pg_temp.supd('k1', '{"mirror_seq": 5, "paused_edit_refusals": 4, "last_event_seq": 25}'), 'OK 1', 'suspended -> suspended: a tail batch raises the counters');
select matches(pg_temp.supd('k1', '{"mirror_seq": 6, "suspended_at": "2026-10-14 10:41:00+00"}'), '^42501 TRACE_GUARD', 'set once: suspended_at never changes');
select matches(pg_temp.supd('k1', '{"mirror_seq": 6, "suspended_at": null}'), '^42501 TRACE_GUARD', 'set once: suspended_at is never cleared');
select matches(pg_temp.supd('k1', '{"mirror_seq": 6, "state": "in_progress", "suspended_at": null}'), '^42501 TRACE_GUARD', 'suspended -> in_progress is refused (terminal in M3a)');
select matches(pg_temp.supd('k1', '{"mirror_seq": 6, "state": "submitted", "submit_kind": "candidate", "submitted_at": "2026-10-14 10:45:00+00", "suspended_at": null}'), '^42501 TRACE_GUARD', 'suspended -> submitted is refused (never scored)');
select matches(pg_temp.supd('k1', '{"mirror_seq": 6, "state": "auto_submitted", "submit_kind": "deadline", "submitted_at": "2026-10-14 10:45:00+00", "suspended_at": null}'), '^42501 TRACE_GUARD', 'suspended -> auto_submitted is refused');
select matches(pg_temp.supd('k1', '{"mirror_seq": 6, "paused_edit_refusals": 3}'), '^42501 TRACE_GUARD: a counter never', 'suspended -> suspended: a counter still never goes down');
select is(pg_temp.sins('k7'), 'OK 1', 'fixture: k7 in progress');
select is(pg_temp.supd('k7', '{"mirror_seq": 2, "state": "submitted", "submit_kind": "candidate", "submitted_at": "2026-10-14 10:20:00+00"}'), 'OK 1', 'in_progress -> submitted');
select is(pg_temp.sins('k8'), 'OK 1', 'fixture: k8 in progress');
select is(pg_temp.supd('k8', '{"mirror_seq": 2, "state": "auto_submitted", "submit_kind": "deadline", "submitted_at": "2026-10-14 10:31:00+00"}'), 'OK 1', 'in_progress -> auto_submitted');
select matches(pg_temp.supd('k7', '{"mirror_seq": 3}'), '^42501 TRACE_GUARD: a submitted session is (terminal|final)', 'final: not even the seq of a submitted session moves');
select matches(pg_temp.supd('k7', '{"mirror_seq": 3, "outage_count": 1}'), '^42501 TRACE_GUARD: a submitted session is (terminal|final)', 'final: no counter of a submitted session moves');
select matches(pg_temp.supd('k7', '{"mirror_seq": 3, "submitted_at": "2026-10-14 10:21:00+00"}'), '^42501 TRACE_GUARD', 'set once: submitted_at');
select matches(pg_temp.supd('k7', '{"mirror_seq": 3, "state": "auto_submitted", "submit_kind": "deadline"}'), '^42501 TRACE_GUARD', 'final: submitted -> auto_submitted is refused');
select matches(pg_temp.supd('k8', '{"mirror_seq": 3, "state": "in_progress", "submit_kind": null, "submitted_at": null}'), '^42501 TRACE_GUARD', 'final: auto_submitted -> in_progress is refused');
select matches(pg_temp.supd('k8', '{"mirror_seq": 3, "state": "suspended_awaiting_reschedule", "submit_kind": null, "submitted_at": null, "suspended_at": "2026-10-14 10:40:00+00"}'), '^42501 TRACE_GUARD', 'final: auto_submitted -> suspended is refused');
select is(pg_temp.sins('k9'), 'OK 1', 'fixture: k9 in progress');
select matches(pg_temp.supd('k9', '{"mirror_seq": 2, "state": "suspended_awaiting_reschedule"}'), '^23514', 'suspended without suspended_at is left to the CHECK');
select matches(pg_temp.supd('k9', '{"mirror_seq": 2, "state": "submitted", "submitted_at": "2026-10-14 10:20:00+00"}'), '^23514', 'submitted without submit_kind is left to the CHECK');
select matches(pg_temp.supd('k9', '{"mirror_seq": 2, "state": "rejected"}'), '^(23514|42501 TRACE_GUARD)', 'no state means an outcome (rule 2)');
select matches(pg_temp.supd('k9', '{"mirror_seq": 2, "state": null}'), '^(23502|42501 TRACE_GUARD)', 'a null state is refused');
select pg_temp.w('trace_worker', pg_temp.id('B'));
select is(pg_temp.try(format('update public.sessions set mirror_seq = 9 where id = %L', pg_temp.id('k9_sid'))), 'OK 0', 'U: trace_worker bound to org B touches no org A row (cross-org)');
select pg_temp.w('trace_worker', null);
select is(pg_temp.try(format('update public.sessions set mirror_seq = 9 where id = %L', pg_temp.id('k9_sid'))), 'OK 0', 'U: trace_worker without a job org touches nothing');
select pg_temp.w('trace_worker', pg_temp.id('A'));
select matches(pg_temp.try(format('delete from public.sessions where id = %L', pg_temp.id('k9_sid'))), '^42501 permission denied', 'D: no session is deleted');
select pg_temp.cl('k9', 'session');
select matches(pg_temp.try(format('update public.sessions set mirror_seq = 9 where id = %L', pg_temp.id('k9_sid'))), '^42501 permission denied', 'U: trace_candidate cannot update its own session');
select pg_temp.u('owner');
select matches(pg_temp.try(format('update public.sessions set server_deadline_at = now() where id = %L', pg_temp.id('k9_sid'))), '^42501 permission denied', 'U: an org owner cannot move a deadline');
select pg_temp.op();
select matches(pg_temp.try(format('update public.sessions set mirror_seq = 9 where id = %L', pg_temp.id('k9_sid'))), '^42501 TRACE_GUARD: sessions are written by the mirror only', 'U: nor can the operator');
-- Rule 9 and the dead invitations still block (D1's guard body, unchanged).
select pg_temp.d1inv('m1', 'ta');
select pg_temp.otp('m1');
insert into pg_temp.ids values ('m1_sid', gen_random_uuid()), ('m1_consent', gen_random_uuid());
select matches(pg_temp.sins('m1', '{"started_at": "2026-10-14 10:00:00+00", "server_deadline_at": "2026-10-14 10:30:00+00"}'), '^42501 TRACE_GUARD: a session needs both adult answers', 'rule 9: no adult answer, no session');
select pg_temp.api(pg_temp.id('A'));
update public.invitations set adult_self_declared = false where id = pg_temp.id('m1');
select pg_temp.op();
select matches(pg_temp.sins('m1', '{"started_at": "2026-10-14 10:00:00+00", "server_deadline_at": "2026-10-14 10:30:00+00"}'), '^42501 TRACE_GUARD: no session for a blocked, expired or revoked invitation', 'rule 9: no session for a blocked invitation');
-- E16: the start progress may land while the invitation is still otp_verified.
select pg_temp.d1inv('e16', 'ta');
select pg_temp.consent('e16');
insert into pg_temp.ids values ('e16_sid', gen_random_uuid());
select pg_temp.api(pg_temp.id('A'));
update public.invitations set session_id = pg_temp.id('e16_sid') where id = pg_temp.id('e16');
select pg_temp.op();
select is(pg_temp.sins('e16', '{"started_at": "2026-10-14 10:00:00+00", "server_deadline_at": "2026-10-14 10:30:00+00"}'), 'OK 1', 'E16: the start progress is accepted while the invitation is otp_verified');

-- ===== Only a submitted session submits its invitation or takes a score or a band (DB-S-2, DB-S-3; rules 1, 2; I-M3a-4) =====
-- k9 in progress, k2 suspended, k3 submitted, k4 auto-submitted; k11 has no sessions row.
select is((select string_agg(k || ':' || s.state, ' ' order by k) from unnest(array['k2', 'k3', 'k4', 'k9']) as k join public.sessions as s on s.id = pg_temp.id(k || '_sid')), 'k2:suspended_awaiting_reschedule k3:submitted k4:auto_submitted k9:in_progress', 'setup: one session in each state');
create temp table invq as select k, format('update public.invitations set status = ''submitted'' where id = %L', pg_temp.id(k)) as q from unnest(array['k2', 'k3', 'k4', 'k9', 'k11']) as k;
create temp table scq as select k, format('insert into quality.scores (org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values (%L, %L, %L, 80, ''[{"position": 1, "weight": 100, "score": 80}]'', 40, true, ''d1-scoring-v1'', repeat(''d'', 64), ''{}'', ''mock-grader-v1'', ''mock-1'', now())', pg_temp.id('A'), pg_temp.id(k || '_sid'), pg_temp.id('ta')) as q from unnest(array['k2', 'k3', 'k4', 'k9']) as k;
create temp table bdq as select k, format('insert into integrity.results (org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values (%L, %L, %L, %L, ''band-engine-1'', ''clear'', 1.00, 1000, %L, false, repeat(''e'', 64), now())', pg_temp.id('A'), pg_temp.id(k || '_sid'), r.id, b.id, b.coverage_floor_permille) as q
  from unnest(array['k2', 'k3', 'k4', 'k9']) as k, public.test_versions as v
  join public.ruleset_versions as r on r.id = v.ruleset_version_id
  join integrity.band_rule_versions as b on b.id = r.band_rule_version_id
  where v.id = pg_temp.id('ta');
grant select on invq, scq, bdq to public;
select pg_temp.w('trace_worker', pg_temp.id('A'));
select is(pg_temp.try((select q from invq where k = 'k9')), '42501 TRACE_GUARD: submitted needs a submitted session', 'DB-S-2: an in_progress session does not submit its invitation');
select is(pg_temp.try((select q from invq where k = 'k2')), '42501 TRACE_GUARD: submitted needs a submitted session', 'DB-S-2: nor does a suspended one (rule 2: M3b reschedules it)');
select is(pg_temp.try((select q from invq where k = 'k11')), '42501 TRACE_GUARD: submitted needs a submitted session', 'L-35: nor does an invitation without a session');
select is(pg_temp.try((select q from invq where k = 'k3')), 'OK 1', 'DB-S-2: a submitted session does');
select is(pg_temp.try((select q from invq where k = 'k4')), 'OK 1', 'DB-S-2: and an auto-submitted one');
select pg_temp.w('trace_quality_worker', pg_temp.id('A'));
select is(pg_temp.try((select q from scq where k = 'k9')), '42501 TRACE_GUARD: only a submitted session is scored', 'DB-S-3: an in_progress session is never scored');
select is(pg_temp.try((select q from scq where k = 'k2')), '42501 TRACE_GUARD: only a submitted session is scored', 'DB-S-3: nor is a suspended one');
select is(pg_temp.try((select q from scq where k = 'k3')) || ' ' || pg_temp.try((select q from scq where k = 'k4')), 'OK 1 OK 1', 'DB-S-3: both submitted states are');
select pg_temp.w('trace_integrity_worker', pg_temp.id('A'));
select is(pg_temp.try((select q from bdq where k = 'k9')), '42501 TRACE_GUARD: only a submitted session is banded', 'DB-S-3: an in_progress session is never banded');
select is(pg_temp.try((select q from bdq where k = 'k2')), '42501 TRACE_GUARD: only a submitted session is banded', 'DB-S-3: nor is a suspended one');
select is(pg_temp.try((select q from bdq where k = 'k3')) || ' ' || pg_temp.try((select q from bdq where k = 'k4')), 'OK 1 OK 1', 'DB-S-3: both submitted states are');
select pg_temp.op();

-- ===== private.mirror_session keeps working (§1.7 DB2-1) =====
select is(pg_temp.sins('k10'), 'OK 1', 'fixture: k10 in progress');
select pg_temp.op();
create temp table msg as select jsonb_build_object('v', 1, 'jobKind', 'session_mirror', 'jobKey', pg_temp.id('k10_sid')::text || ':session_mirror:' || v.ruleset_version_id, 'sessionId', pg_temp.id('k10_sid'), 'invitationId', pg_temp.id('k10'), 'orgId', pg_temp.id('A'), 'testVersionId', v.id, 'rulesetVersionId', v.ruleset_version_id, 'consentId', pg_temp.id('k10_consent'), 'mirrorSeq', 2, 'state', 'submitted', 'startedAt', '2026-10-14T10:00:00Z', 'deadlineAt', '2026-10-14T10:30:00Z', 'submittedAt', '2026-10-14T10:20:00Z', 'receiptRef', 'RCM3A00010', 'served', '[]'::jsonb, 'responses', '[]'::jsonb, 'photoSkippedReason', 'camera_denied') as m from public.test_versions as v where v.id = pg_temp.id('ta');
grant select on msg to public;
select pg_temp.w('trace_worker', pg_temp.id('A'));
select is(pg_temp.val(format('select private.mirror_session(%L, %L)', pg_temp.id('A'), (select m from msg))), 'stored', 'DB2-1: mirror_session moves an in_progress row to submitted through the new guard');
select is(pg_temp.val(format('select private.mirror_session(%L, %L)', pg_temp.id('A'), (select m from msg))), 'duplicate', 'DB2-1: its replay is a no-op');
select pg_temp.op();
select is((select state || '|' || mirror_seq || '|' || submit_kind from public.sessions where id = pg_temp.id('k10_sid')), 'submitted|2|candidate', 'DB2-1: the row is final at seq 2');
select is(has_function_privilege('trace_worker', 'private.mirror_session(uuid, jsonb)', 'EXECUTE'), true, 'DB2-1: trace_worker keeps EXECUTE on mirror_session in M3a');

-- ===== Column grants: the context counters reach no app role and not the integrity worker (rules 3, 6; AT-M3a-12; I-M3a-8) =====
select is(pg_temp.cols('authenticated', 'SELECT'), pg_temp.allowed(), 'S: authenticated may read exactly the operational columns');
select is(pg_temp.cols('trace_integrity_worker', 'SELECT'), pg_temp.allowed(), 'S: trace_integrity_worker may read exactly the operational columns');
select is(pg_temp.cols('trace_quality_worker', 'SELECT'), array['id', 'org_id', 'ruleset_version_id', 'state', 'test_version_id'], 'S: trace_quality_worker is unchanged');
select is(pg_temp.cols('trace_worker', 'SELECT'), (select array_agg(x order by x) from unnest(pg_temp.allowed() || pg_temp.counters()) as x), 'S: trace_worker reads every column');
select is((select count(*)::int from unnest(array['anon', 'service_role', 'trace_api', 'trace_candidate', 'trace_candidate_gateway', 'trace_authoring_worker', 'trace_admin_worker', 'trace_messaging_worker']) as r where pg_temp.cols(r, 'SELECT') || pg_temp.cols(r, 'INSERT') || pg_temp.cols(r, 'UPDATE') || pg_temp.cols(r, 'REFERENCES') <> '{}'), 0, 'grants: no other role holds anything on sessions');
select is((select count(*)::int from unnest(array['authenticated', 'trace_integrity_worker', 'trace_quality_worker']) as r where pg_temp.cols(r, 'INSERT') || pg_temp.cols(r, 'UPDATE') || pg_temp.cols(r, 'REFERENCES') <> '{}'), 0, 'grants: no reader may write');
select is(pg_temp.cols('trace_worker', 'INSERT'), (select array_agg(x order by x) from unnest(pg_temp.allowed() || pg_temp.counters()) as x where x not in ('workspace_id', 'test_id', 'created_at')), 'I: trace_worker may insert every column but the copied and stamped ones');
select is(pg_temp.cols('trace_worker', 'UPDATE'), array['chain_head', 'chain_length', 'clock_regressions', 'connectivity_policy', 'credited_resumes', 'credited_seconds', 'last_event_seq', 'mirror_seq', 'nonce_mismatches', 'outage_count', 'outage_seconds_total', 'outages_near_threshold', 'paused_edit_refusals', 'relogin_count', 'server_deadline_at', 'state', 'stream_count', 'submit_kind', 'submitted_at', 'suspended_at'], 'U: trace_worker may update the D1 columns, the deadline and the new columns (the guard refuses a policy change)');
select pg_temp.u('owner');
select is((select string_agg(c || ':' || left(pg_temp.try(format('select %I from public.sessions', c)), 23), ' ' order by c) from unnest(pg_temp.counters()) as c), 'clock_regressions:42501 permission denied nonce_mismatches:42501 permission denied outages_near_threshold:42501 permission denied paused_edit_refusals:42501 permission denied relogin_count:42501 permission denied', 'AT-M3a-12: an org owner cannot read any context counter');
select matches(pg_temp.try('select * from public.sessions'), '^42501 permission denied', 'AT-M3a-12: nor the whole row');
select matches(pg_temp.try('select id from public.sessions where nonce_mismatches > 0'), '^42501 permission denied', 'AT-M3a-12: nor filter by one');
select matches(pg_temp.try('select id from public.sessions order by relogin_count'), '^42501 permission denied', 'AT-M3a-12: nor sort by one');
select is((select count(*)::int from (select id, state, connectivity_policy, credited_seconds, credited_resumes, stream_count, outage_count, outage_seconds_total, chain_head, chain_length, last_event_seq, suspended_at from public.sessions where test_id = pg_temp.id('ta_test')) as x), 10, 'S: an org owner reads the operational columns of the org''s ten sessions');
select pg_temp.u('recruiter');
select matches(pg_temp.try('select paused_edit_refusals from public.sessions'), '^42501 permission denied', 'AT-M3a-12: a recruiter cannot read a context counter');
select pg_temp.u('reviewer');
select is((select count(*)::int from (select id, outage_count from public.sessions where test_id = pg_temp.id('ta_test')) as x), 10, 'S: the assigned reviewer reads the operational columns');
select matches(pg_temp.try('select nonce_mismatches from public.sessions'), '^42501 permission denied', 'AT-M3a-12: the reviewer cannot read a context counter (the audited path is M6, rule 6)');
select pg_temp.u('hm');
select is((select count(id)::int from public.sessions), 0, 'S: a hiring manager sees no session');
select pg_temp.u('ws_recruiter');
select is((select count(id)::int from public.sessions), 0, 'S: a recruiter of another workspace sees no session');
select pg_temp.u('b_admin');
select is((select count(id)::int from public.sessions where org_id = pg_temp.id('A')), 0, 'S: org B sees no org A session');
select pg_temp.w('trace_integrity_worker', pg_temp.id('A'));
select is((select string_agg(c || ':' || left(pg_temp.try(format('select %I from public.sessions', c)), 23), ' ' order by c) from unnest(pg_temp.counters()) as c), 'clock_regressions:42501 permission denied nonce_mismatches:42501 permission denied outages_near_threshold:42501 permission denied paused_edit_refusals:42501 permission denied relogin_count:42501 permission denied', 'AT-M3a-12: the integrity worker cannot read any context counter (rule 3)');
select matches(pg_temp.try('select * from public.sessions'), '^42501 permission denied', 'AT-M3a-12: nor the whole row');
select is(pg_temp.try('select id, ruleset_version_id, state, outage_count from public.sessions where test_id = ' || quote_literal(pg_temp.id('ta_test'))), 'OK 10', 'S: the integrity worker reads the operational columns of its job org');
select pg_temp.w('trace_integrity_worker', pg_temp.id('B'));
select is((select count(id)::int from public.sessions where org_id = pg_temp.id('A')), 0, 'S: bound to org B it reads no org A session');
select pg_temp.w('trace_quality_worker', pg_temp.id('A'));
select matches(pg_temp.try('select outage_count from public.sessions'), '^42501 permission denied', 'rule 1: the quality worker reads no connectivity column');
select pg_temp.w('trace_worker', pg_temp.id('A'));
select is(pg_temp.try('select relogin_count, paused_edit_refusals from public.sessions where test_id = ' || quote_literal(pg_temp.id('ta_test'))), 'OK 10', 'control: the mirror reads what it writes');

-- ===== private.conn_policy (§1.7 SR2-4) =====
select pg_temp.op();
select is(pg_temp.val('select p.credit_max_seconds || ''|'' || p.resumes_max from private.conn_policy(''conn-v1'') as p'), '1800|3', 'SR2-4: conn-v1 is (1800, 3)');
select matches(pg_temp.val('select p.resumes_max::text from private.conn_policy(''conn-v2'') as p'), '^42501 TRACE_GUARD: unknown connectivity policy', 'SR2-4: conn-v2 does not exist yet');
select matches(pg_temp.val('select p.resumes_max::text from private.conn_policy(null) as p'), '^42501 TRACE_GUARD: unknown connectivity policy', 'SR2-4: a null policy is refused');
select matches(pg_temp.val('select p.resumes_max::text from private.conn_policy(''CONN-V1'') as p'), '^42501 TRACE_GUARD: unknown connectivity policy', 'SR2-4: the id is case sensitive');
select is((select provolatile::text || '|' || prosecdef::text || '|' || array_to_string(proconfig, ',') from pg_catalog.pg_proc where pronamespace = 'private'::regnamespace and proname = 'conn_policy'), 'i|false|search_path=""', 'SR2-4: IMMUTABLE, INVOKER, search_path pinned');
select is((select count(*)::int from unnest(array['anon', 'authenticated', 'service_role', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_api', 'trace_candidate', 'trace_candidate_gateway', 'trace_messaging_worker']) as r where has_function_privilege(r, (select oid from pg_catalog.pg_proc where pronamespace = 'private'::regnamespace and proname = 'conn_policy'), 'EXECUTE')), 0, 'DB2-5: no role may call conn_policy');
select is((select count(*)::int from unnest(array['anon', 'authenticated', 'service_role', 'trace_worker', 'trace_candidate']) as r where has_function_privilege(r, 'private.sessions_guard()', 'EXECUTE')), 0, 'DB2-5: nor the guard');
select is((select tgenabled::text || '|' || (tgtype & 2)::text || '|' || (tgtype & 4)::text || '|' || (tgtype & 16)::text from pg_catalog.pg_trigger where tgrelid = 'public.sessions'::regclass and tgname = 'sessions_guard'), 'A|2|4|16', 'the guard is still BEFORE INSERT OR UPDATE, ENABLE ALWAYS');
