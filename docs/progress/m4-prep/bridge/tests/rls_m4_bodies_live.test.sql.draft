-- rls_m4_bodies_live: every function an M4 migration derives again still has M4's body (the pattern of rls_m3b_bodies_live).
-- Such a body holds the line "-- m4:<function name>", as its first line or right below "-- m3b:<function name>". Catalogue only.
begin;
create temp table m4_expected (file text, fn text);
insert into m4_expected select 'm4_bridge', unnest(array['private.seed_org', 'private.sweep_mark', 'private.responses_guard',
  'private.test_versions_guard', 'private.test_versions_snapshot_digest']);
create temp table m4_live as
  select n.nspname || '.' || p.proname as fn,
    ltrim(p.prosrc, E' \r\n') ~ ('^(-- m3b:' || p.proname || '\s*\n)?-- m4:' || p.proname || '\s*\n') as own_marker,
    p.prosrc ~ '-- m4:' as any_marker
  from pg_catalog.pg_proc as p join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private', 'quality', 'integrity');
select plan(5);
select is((select count(distinct fn)::int from m4_expected), 5, 'subjects: the functions the bridge derives again');
select is((select string_agg(e.fn, ' ' order by e.fn) from m4_expected as e where not exists (select 1 from m4_live as l where l.fn = e.fn)), null, 'none of them is missing');
select is((select string_agg(e.fn, ' ' order by e.fn) from m4_expected as e join m4_live as l on l.fn = e.fn where not l.own_marker), null, 'every one has its own marker: M4''s body is live');
select is((select string_agg(l.fn, ' ' order by l.fn) from m4_live as l where l.any_marker and not exists (select 1 from m4_expected as e where e.fn = l.fn)), null, 'and every function that carries a marker is on the list');
create or replace function private.responses_guard() returns trigger language plpgsql security definer set search_path = '' as $$ begin return null; end $$;
select is((select p.prosrc ~ '-- m4:responses_guard' from pg_catalog.pg_proc as p where p.oid = 'private.responses_guard()'::regprocedure), false, 'control: an older body loses the marker');
select * from finish();
rollback;
