-- rls_m3a_candidate_denied (spec specs/m3a-session-authority.md revision 3: §12 row rls_m3a_candidate_denied; §4.4 "everything else stays refused", §4.5; AT-M3a-21; rules 1, 3, 5). RED first: written from the spec before migrations M3a-a and M3a-b. Synthetic data.
-- rls_d1_candidate_denied scans the catalogue for what trace_candidate holds. This file calls: under real claims of each
-- typ, every other table, view and function of the four schemas is refused, the new M3a tables and functions included.
-- Fixtures: k1 = a running session of org A with a consent; tb an org B version.
select pg_temp.pooltv('ta', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.started('k1', 'ta');
select pg_temp.sins('k1');
-- rels: every relation of the four schemas but the two the candidate reads, with one column each. fns: every function
-- of the four schemas but the five cand_* readers.
create temp table rels as
  select c.oid::regclass::text as rel, c.relkind::text as kind, (select quote_ident(a.attname) from pg_catalog.pg_attribute as a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped order by a.attnum limit 1) as col
  from pg_catalog.pg_class as c
  where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace, 'quality'::regnamespace, 'integrity'::regnamespace)
    and c.relkind in ('r', 'p', 'v', 'm', 'f') and c.oid not in ('public.invitations'::regclass, 'public.consents'::regclass);
grant select on rels to public;
-- refused(typ): how many of those relations refuse a read, a whole-row read, an insert, an update and a delete under the
-- claims of k1 (a view or a materialised view refuses the writes for its own reason; any 42501 permission error counts).
create function pg_temp.refused(p_typ text) returns text language plpgsql as $f$
declare r record; n int := 0; v_open text := '';
begin
  perform pg_temp.cl('k1', p_typ);
  for r in select * from pg_temp.rels order by rel loop
    n := n + 1;
    if pg_temp.try(format('select %s from %s', r.col, r.rel)) not like '42501 permission denied%' then v_open := v_open || ' S:' || r.rel; end if;
    if pg_temp.try(format('select count(*) from %s', r.rel)) not like '42501 permission denied%' then v_open := v_open || ' C:' || r.rel; end if;
    if r.kind in ('r', 'p') then
      if pg_temp.try(format('insert into %s default values', r.rel)) not like '42501 permission denied%' then v_open := v_open || ' I:' || r.rel; end if;
      if pg_temp.try(format('update %s set %s = default', r.rel, r.col)) not like '42501 permission denied%' then v_open := v_open || ' U:' || r.rel; end if;
      if pg_temp.try(format('delete from %s', r.rel)) not like '42501 permission denied%' then v_open := v_open || ' D:' || r.rel; end if;
      if pg_temp.try(format('truncate %s', r.rel)) not like '42501 permission denied%' then v_open := v_open || ' T:' || r.rel; end if;
    end if;
  end loop;
  perform pg_temp.op();
  return (n > 50)::text || v_open;
end
$f$;
select is((select string_agg(x, ' ' order by x) from unnest(array['public.sessions', 'public.session_disconnects', 'public.session_items', 'public.responses', 'public.tests', 'public.test_versions', 'public.notice_versions', 'public.outbound_messages', 'public.slots', 'public.drives', 'public.candidates', 'public.candidate_contacts', 'public.audit_log', 'public.reports', 'public.integrity_cards', 'public.quality_cards', 'quality.scores', 'integrity.signals', 'integrity.flags']) as x where not exists (select 1 from rels as r where r.rel in (x, replace(x, 'public.', '')))), null, 'subjects: the scan covers the new table and every table a candidate must never reach');
select is(pg_temp.refused('lobby'), 'true', 'AT-M3a-21: a lobby token reaches no other relation of the four schemas, by any operation');
select is(pg_temp.refused('session'), 'true', 'AT-M3a-21: nor does a session token');
select is(pg_temp.refused('portal'), 'true', 'AT-M3a-21: nor does a portal token');
select is(pg_temp.refused('admin'), 'true', 'AT-M3a-21: nor an unknown typ');
select is((select relrowsecurity from pg_catalog.pg_class where oid = to_regclass('public.session_disconnects')), true, 'the new table has RLS on');

-- The named cells of §4.5, so a failure says which.
select pg_temp.cl('k1', 'session');
select matches(pg_temp.try('select id from public.sessions'), '^42501 permission denied', 'sessions: a candidate cannot read its own session row');
select matches(pg_temp.try('select relogin_count from public.sessions'), '^42501 permission denied', 'sessions: nor any context counter (rule 3)');
select matches(pg_temp.try(format('update public.sessions set server_deadline_at = now() + interval ''1 day'' where id = %L', pg_temp.id('k1_sid'))), '^42501 permission denied', 'sessions: nor move its own deadline');
select matches(pg_temp.try('select seq from public.session_disconnects'), '^42501 permission denied', 'session_disconnects: no read (the report is a separate projection, rule 5)');
select matches(pg_temp.try(format('insert into public.session_disconnects (org_id, session_id, seq, started_at, ended_at, seconds, credited, ended_by) values (%L, %L, 1, now() - interval ''10 minutes'', now(), 600, true, ''contact'')', pg_temp.id('A'), pg_temp.id('k1_sid'))), '^42501 permission denied', 'session_disconnects: nor claim an outage');
select matches(pg_temp.try('select nonce_sha256 from public.session_items'), '^42501 permission denied', 'session_items: nor its serve nonces');
select matches(pg_temp.try('select * from public.item_answer_keys'), '^42501 permission denied', 'item_answer_keys: nor any answer key');
select matches(pg_temp.try('select * from quality.scores'), '^42501 permission denied for schema quality', 'quality: nor a score (rule 1)');
select matches(pg_temp.try('select * from integrity.signals'), '^42501 permission denied for schema integrity', 'integrity: nor a signal');

-- Functions: now that the schema is reachable, every function refuses by itself.
select is((select string_agg(p.oid::regprocedure::text, ' ' order by p.oid::regprocedure::text) from pg_catalog.pg_proc as p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace, 'quality'::regnamespace, 'integrity'::regnamespace) and p.proname not in ('cand_org_id', 'cand_invitation_id', 'cand_candidate_id', 'cand_typ', 'cand_lobby') and has_function_privilege('trace_candidate', p.oid, 'EXECUTE')), null, 'functions: no other function of the four schemas is executable');
select matches(pg_temp.try($$select private.resolve_invitation_by_hash(repeat('a', 64))$$), '^42501 permission denied for function', 'functions: not the token-hash lookup');
select matches(pg_temp.try($$select private.audit(gen_random_uuid(), 'probe.candidate', 'invitations', null, '{}')$$), '^42501 permission denied for function', 'functions: not the audit writer');
select matches(pg_temp.try($$select private.mirror_session(gen_random_uuid(), '{}'::jsonb)$$), '^42501 permission denied for function', 'functions: not the mirror');
select matches(pg_temp.try($$select * from private.sweep_pending(1)$$), '^42501 permission denied for function', 'functions: not the sweep');
select matches(pg_temp.try($$select private.consent_grant_exp(gen_random_uuid(), gen_random_uuid())$$), '^42501 permission denied for function', 'functions: not the grant formula');
select matches(pg_temp.try($$select * from private.conn_policy('conn-v1')$$), '^42501 permission denied for function', 'functions: not the connectivity policy');
select matches(pg_temp.try($$select private.is_operator()$$), '^42501 permission denied for function', 'functions: not the operator test');
select matches(pg_temp.try($$select private.api_org_id()$$), '^42501 permission denied for function', 'functions: not another path''s org');

-- Roles: the candidate role leads nowhere else, and only the gateway leads to it.
select pg_temp.op();
select is((select string_agg(r.rolname, ' ' order by r.rolname) from pg_catalog.pg_roles as r where r.rolname <> 'trace_candidate' and pg_has_role('trace_candidate', r.oid, 'MEMBER')), null, 'roles: trace_candidate is a member of no role');
select is((select rolsuper::text || rolbypassrls || rolcreaterole || rolcreatedb || rolcanlogin from pg_catalog.pg_roles where rolname = 'trace_candidate'), 'falsefalsefalsefalsefalse', 'roles: trace_candidate has no attribute and no login');
select is((select string_agg(r.rolname, ' ' order by r.rolname) from pg_catalog.pg_roles as r where r.rolname ~ '^trace_|_login$|^(anon|authenticated|authenticator|service_role)$' and r.rolname not in ('trace_candidate', 'candidate_gateway_login') and pg_has_role(r.oid, 'trace_candidate', 'SET')), 'trace_candidate_gateway', 'roles: only the gateway (and its login, where one exists) may become trace_candidate (not the api: A-17)');
set local role trace_candidate_gateway;
select is(pg_temp.try('select id from public.invitations'), '42501 permission denied for table invitations', 'gateway: it holds nothing itself');
select matches(pg_temp.try('insert into public.consents default values'), '^42501 permission denied', 'gateway: nor may it write a consent');
select matches(pg_temp.try('select private.cand_typ()'), '^42501 permission denied', 'gateway: nor call the readers');
reset role;
