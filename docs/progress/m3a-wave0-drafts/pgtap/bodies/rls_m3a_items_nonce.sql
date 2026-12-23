-- rls_m3a_items_nonce (spec specs/m3a-session-authority.md revision 3: §12 row rls_m3a_items_nonce; §4.2, §4.5; AT-M3a-09). The serve nonce reaches Postgres only as its SHA-256, written by the mirror, and is never changed. RED first: written from the spec before migration M3a-a. Synthetic data.
-- Fixtures: k1 to k3 = sessions of org A (ta, one pool section ta_s of ten MCQ items), b1 = a session of org B (tb).
select pg_temp.pooltv('ta', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.pooltv('tb', pg_temp.id('B'), pg_temp.id('BW'));
select pg_temp.started('k' || n, 'ta') from generate_series(1, 3) as n;
select pg_temp.started('b1', 'tb');
select pg_temp.sins('k1');
select pg_temp.sins('k2');
select pg_temp.sins('k3');
select pg_temp.sins('b1');
insert into public.assignments (org_id, membership_id, scope, test_id, as_role)
  select m.org_id, m.id, 'test', pg_temp.id('ta_test'), 'reviewer'
  from public.memberships as m where m.org_id = pg_temp.id('A') and m.user_id = pg_temp.id('reviewer');
-- isql(session key, version key, changes): one served item, as the mirror inserts it. iins(...): that INSERT as the worker
-- of the session's org.
create function pg_temp.isql(p_key text, p_tv text, p_over jsonb default '{}') returns text language sql as $f$
  select format('insert into public.session_items (%s) values (%s)', string_agg(quote_ident(e.key), ', ' order by e.key),
    string_agg(quote_nullable(e.value), ', ' order by e.key))
  from jsonb_each_text(jsonb_build_object('id', gen_random_uuid(), 'org_id', pg_temp.sorg(p_key), 'session_id',
    pg_temp.id(p_key || '_sid'), 'section_id', pg_temp.id(p_tv || '_s'), 'item_version_id', pg_temp.id(p_tv || '_i1'),
    'position', 1, 'served_at', '2026-10-14 10:01:00+00', 'nonce_sha256', repeat('a', 64)) || p_over) as e
$f$;
create function pg_temp.iins(p_key text, p_tv text, p_over jsonb default '{}') returns text language plpgsql as $f$
declare v_sql text; v_org uuid; v_r text;
begin
  perform pg_temp.op();
  v_sql := pg_temp.isql(p_key, p_tv, p_over);
  v_org := pg_temp.sorg(p_key);
  perform pg_temp.w('trace_worker', v_org);
  v_r := pg_temp.try(v_sql);
  perform pg_temp.op();
  return v_r;
end
$f$;

-- ===== Catalogue =====
select is((select format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || a.atthasdef from pg_catalog.pg_attribute as a where a.attrelid = 'public.session_items'::regclass and a.attname = 'nonce_sha256' and not a.attisdropped), 'text:false:false', 'column: nonce_sha256 is nullable text with no default (pre-M3a rows have none)');
select is((select count(*)::int from pg_catalog.pg_attribute as a where a.attrelid = 'public.session_items'::regclass and a.attnum > 0 and not a.attisdropped and a.attname ~ 'nonce'), 1, 'column: the hash is the only nonce column (the nonce itself never reaches Postgres)');
select is(pg_temp.val($$select string_agg(r || ':' || p, ' ' order by r, p) from unnest(array['anon', 'authenticated', 'service_role', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_api', 'trace_candidate', 'trace_candidate_gateway', 'trace_messaging_worker', 'trace_authoring_worker', 'trace_admin_worker']) as r cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) as p where has_column_privilege(r, 'public.session_items', 'nonce_sha256', p)$$), 'authenticated:SELECT trace_quality_worker:SELECT trace_worker:INSERT trace_worker:SELECT', 'grants: trace_worker inserts it, reads are the D1 table grants, nobody updates it');

-- ===== INSERT by the mirror =====
select is(pg_temp.iins('k1', 'ta'), 'OK 1', 'I: trace_worker stores the hash of a served item');
select is(pg_temp.val(format('select nonce_sha256 from public.session_items where session_id = %L', pg_temp.id('k1_sid'))), repeat('a', 64), 'I: the hash is stored as sent');
select is(pg_temp.iins('k2', 'ta', '{"nonce_sha256": null}'), 'OK 1', 'I: no hash (an item drawn but never served, or an old message)');
select pg_temp.op();
create temp table nq as select pg_temp.isql('k3', 'ta') as q;
grant select on nq to public;
select matches(pg_temp.iins('k3', 'ta', jsonb_build_object('nonce_sha256', repeat('A', 64))), '^23514', 'CHECK: upper-case hex is refused');
select matches(pg_temp.iins('k3', 'ta', jsonb_build_object('nonce_sha256', repeat('a', 63))), '^23514', 'CHECK: 63 digits are refused');
select matches(pg_temp.iins('k3', 'ta', jsonb_build_object('nonce_sha256', repeat('a', 65))), '^23514', 'CHECK: 65 digits are refused');
select matches(pg_temp.iins('k3', 'ta', jsonb_build_object('nonce_sha256', repeat('g', 64))), '^23514', 'CHECK: a non-hex digit is refused');
select matches(pg_temp.iins('k3', 'ta', jsonb_build_object('nonce_sha256', repeat('a', 64) || chr(10))), '^23514', 'CHECK: a trailing newline is refused');
select matches(pg_temp.iins('k3', 'ta', '{"nonce_sha256": ""}'), '^23514', 'CHECK: an empty string is refused');
select is(pg_temp.iins('k3', 'ta', jsonb_build_object('nonce_sha256', repeat('0123456789abcdef', 4))), 'OK 1', 'I: every lower-case hex digit is accepted');
select is(pg_temp.iins('b1', 'tb'), 'OK 1', 'I: the org B worker stores its own');

-- ===== UPDATE and DELETE: refused for the mirror and everyone else =====
select pg_temp.w('trace_worker', pg_temp.id('A'));
select matches(pg_temp.try(format('update public.session_items set nonce_sha256 = %L where session_id = %L', repeat('b', 64), pg_temp.id('k1_sid'))), '^42501 permission denied', 'U: the mirror never rewrites a hash');
select matches(pg_temp.try(format('delete from public.session_items where session_id = %L', pg_temp.id('k1_sid'))), '^42501 permission denied', 'D: nor deletes the row');
select is(pg_temp.val(format('select count(*)::text from public.session_items where nonce_sha256 is not null and session_id in (%L, %L, %L)', pg_temp.id('k1_sid'), pg_temp.id('k3_sid'), pg_temp.id('b1_sid'))), '2', 'S: the worker reads the hashes of its job org only (cross-org)');
select pg_temp.w('trace_worker', pg_temp.id('B'));
select matches(pg_temp.try((select q from nq)), '^42501 new row violates row-level security|^42501 TRACE_GUARD|^23503', 'I: bound to org B, no org A row');
select pg_temp.w('trace_worker', null);
select matches(pg_temp.try((select q from nq)), '^42501 new row violates row-level security|^42501 TRACE_GUARD|^23503', 'I: without a job org, none');
select is((select count(*)::int from public.session_items), 0, 'S: without a job org, none');
select pg_temp.w('trace_quality_worker', pg_temp.id('A'));
select matches(pg_temp.try((select q from nq)), '^42501 permission denied', 'I: the quality worker cannot');
select pg_temp.w('trace_integrity_worker', pg_temp.id('A'));
select matches(pg_temp.try((select q from nq)), '^42501 permission denied', 'I: the integrity worker cannot');
select matches(pg_temp.try('select nonce_sha256 from public.session_items'), '^42501 permission denied', 'S: the integrity worker cannot read it (rule 3)');
select pg_temp.api(pg_temp.id('A'));
select matches(pg_temp.try((select q from nq)), '^42501 permission denied', 'I: the api cannot');
select matches(pg_temp.try('select nonce_sha256 from public.session_items'), '^42501 permission denied', 'S: the api cannot read it');
select pg_temp.cl('k1', 'session');
select matches(pg_temp.try('select nonce_sha256 from public.session_items'), '^42501 permission denied', 'S: the candidate cannot read it');
select matches(pg_temp.try((select q from nq)), '^42501 permission denied', 'I: the candidate cannot write it');
select pg_temp.u('reviewer');
select is(pg_temp.val(format('select count(*)::text from public.session_items where nonce_sha256 is not null and session_id in (%L, %L)', pg_temp.id('k1_sid'), pg_temp.id('b1_sid'))), '1', 'S: the assigned reviewer reads the D1 rows as before, org A only');
select matches(pg_temp.try(format('update public.session_items set nonce_sha256 = null where session_id = %L', pg_temp.id('k1_sid'))), '^42501 permission denied', 'U: the reviewer cannot change it');
select pg_temp.u('hm');
select is((select count(*)::int from public.session_items), 0, 'S: a hiring manager reads none');
select pg_temp.u('b_admin');
select is((select count(*)::int from public.session_items where session_id = pg_temp.id('k1_sid')), 0, 'S: org B reads no org A row');
