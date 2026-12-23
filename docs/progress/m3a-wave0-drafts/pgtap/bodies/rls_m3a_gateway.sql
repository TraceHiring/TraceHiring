-- rls_m3a_gateway (spec specs/m3a-session-authority.md revision 3: §12 row rls_m3a_gateway; §1.4 A-16 to A-18, A-26; §1.6 DB-3, DB-9 to DB-12; §1.7 DB2-3, DB2-5; §4.2 to §4.6; AT-M3a-17, AT-M3a-18, AT-M3a-21, AT-M3a-23; lead ruling L7; rules 4, 5, 9). RED first: written from the spec before migration M3a-b. Synthetic data.
-- Fixtures: ta = a published version of org A, tb of org B. D1 rows (no drive): see each section. Drives of ta:
--   ds scheduled mode, slots near (+30 min: last start +45 min) and far (+48 h); dw open window, 30 days; dn open window,
--   deadline in 40 min.
select pg_temp.pooltv('ta', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.pooltv('tb', pg_temp.id('B'), pg_temp.id('BW'));
select pg_temp.drive('ds', 'ta', 'scheduled');
select pg_temp.slot('near', 'ds', 0.5, 5);
select pg_temp.slot('far', 'ds', 48, 5);
update public.drives set status = 'scheduled' where id = pg_temp.id('ds');
select pg_temp.drive('dw', 'ta', 'open_window', 'scheduled');
insert into public.drives (id, org_id, test_id, default_test_version_id, name, mode, status, opens_at, deadline_at)
  select '5a000000-0000-4000-8000-000000000001', v.org_id, v.test_id, v.id, 'Drive dn', 'open_window', 'scheduled',
    now() - interval '1 day', now() + interval '40 minutes'
  from public.test_versions as v where v.id = pg_temp.id('ta');
insert into pg_temp.ids values ('dn', '5a000000-0000-4000-8000-000000000001');
select pg_temp.cand('c' || n, pg_temp.id('A'), pg_temp.id('A1')) from generate_series(1, 8) as n;
select pg_temp.d1inv(k, 'ta') from unnest(array['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9']) as k;
select pg_temp.d1inv('b1', 'tb');
select pg_temp.otp(k) from unnest(array['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'b1']) as k;

-- ===== Catalogue: the readers and functions (DB2-5, MT-7) =====
select is((select string_agg(p.proname || ':' || p.provolatile::text || ':' || p.prosecdef || ':' || pg_get_function_result(p.oid) || ':' || array_to_string(p.proconfig, ','), ' ' order by p.proname) from pg_catalog.pg_proc as p where p.pronamespace = 'private'::regnamespace and p.proname in ('cand_org_id', 'cand_invitation_id', 'cand_candidate_id', 'cand_typ')), 'cand_candidate_id:s:false:uuid:search_path="" cand_invitation_id:s:false:uuid:search_path="" cand_org_id:s:false:uuid:search_path="" cand_typ:s:false:text:search_path=""', 'A-16: the four readers are STABLE, INVOKER, with the empty search_path');
select is((select string_agg(p.proname || ':' || p.provolatile::text || ':' || p.prosecdef || ':' || array_to_string(p.proconfig, ','), ' ' order by p.proname) from pg_catalog.pg_proc as p where p.pronamespace = 'private'::regnamespace and p.proname in ('cand_lobby', 'consent_grant_exp', 'consent_mints_session')), 'cand_lobby:s:true:search_path="" consent_grant_exp:s:true:search_path="" consent_mints_session:v:true:search_path=""', 'cand_lobby and consent_grant_exp are STABLE DEFINER, the minting trigger is DEFINER');
select is((select coalesce(array_agg(n.nspname || '.' || p.proname order by n.nspname, p.proname), '{}') from pg_catalog.pg_proc as p join pg_catalog.pg_namespace as n on n.oid = p.pronamespace where n.nspname in ('public', 'private', 'quality', 'integrity') and has_function_privilege('trace_candidate', p.oid, 'EXECUTE')), array['private.cand_candidate_id', 'private.cand_invitation_id', 'private.cand_lobby', 'private.cand_org_id', 'private.cand_typ'], 'trace_candidate may execute exactly the five cand_* functions');
select is((select count(*)::int from pg_catalog.pg_proc as p cross join unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker', 'trace_candidate_gateway']) as r where p.pronamespace = 'private'::regnamespace and p.proname in ('cand_org_id', 'cand_invitation_id', 'cand_candidate_id', 'cand_typ', 'cand_lobby', 'consent_grant_exp', 'consent_mints_session', 'audit', 'consents_guard', 'invitations_guard', 'outbound_messages_audit') and has_function_privilege(r, p.oid, 'EXECUTE')), 0, 'DB2-5: no other role may execute any new or recreated function');
select is((select string_agg(n.nspname || ':' || p.priv, ' ' order by n.nspname, p.priv) from pg_catalog.pg_namespace as n cross join unnest(array['USAGE', 'CREATE']) as p(priv) where n.nspname in ('private', 'quality', 'integrity') and has_schema_privilege('trace_candidate', n.oid, p.priv)), 'private:USAGE', 'trace_candidate has USAGE on private, and nothing on quality or integrity');
select is((select string_agg(tgname || ':' || tgenabled::text || ':' || (tgtype & 1) || ':' || (tgtype & 2) || ':' || (tgtype & 4), ' ') from pg_catalog.pg_trigger where tgrelid = 'public.consents'::regclass and tgfoid = to_regprocedure('private.consent_mints_session()')), 'consents_mint_session:A:1:0:4', 'A-18: the minting trigger is AFTER INSERT FOR EACH ROW, ENABLE ALWAYS');
select is((select string_agg(pg_get_function_identity_arguments(p.oid), ' / ') from pg_catalog.pg_proc as p where p.pronamespace = 'private'::regnamespace and p.proname = 'audit'), 'p_org_id uuid, p_action text, p_object_table text, p_object_id uuid, p_details jsonb, p_workspace_id uuid, p_actor_kind actor_kind, p_actor_user_id uuid, p_actor_roles org_role[], p_staff_grant_id uuid, p_candidate_id uuid', 'A-26, DB2-5: one private.audit, with p_candidate_id last');

-- The exact table boundary (§4.2, §4.4, L7).
select is((select string_agg(c.relname || '.' || a.attname || ':' || p.priv, ' ' order by c.relname, p.priv, a.attname) from pg_catalog.pg_class as c join pg_catalog.pg_attribute as a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) as p(priv) where c.relnamespace = 'public'::regnamespace and c.relname = 'invitations' and has_column_privilege('trace_candidate', c.oid, a.attnum, p.priv)), 'invitations.adult_confirmed_by_inviter:SELECT invitations.adult_self_declared:SELECT invitations.candidate_id:SELECT invitations.drive_id:SELECT invitations.expires_at:SELECT invitations.id:SELECT invitations.org_id:SELECT invitations.session_id:SELECT invitations.started_at:SELECT invitations.status:SELECT invitations.test_version_id:SELECT invitations.adult_self_declared:UPDATE', 'grants: eleven invitation columns to read, the age answer to write (no contact, hash, index, label or staff column: rule 5)');
select is((select string_agg(a.attname || ':' || p.priv, ' ' order by p.priv, a.attname) from pg_catalog.pg_attribute as a cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) as p(priv) where a.attrelid = 'public.consents'::regclass and a.attnum > 0 and not a.attisdropped and has_column_privilege('trace_candidate', a.attrelid, a.attnum, p.priv)), 'event:INSERT id:INSERT invitation_id:INSERT language:INSERT notice_version_id:INSERT org_id:INSERT rendered_sha256:INSERT ruleset_version_id:INSERT test_version_id:INSERT event:SELECT id:SELECT invitation_id:SELECT language:SELECT notice_version_id:SELECT occurred_at:SELECT org_id:SELECT rendered_sha256:SELECT ruleset_version_id:SELECT test_id:SELECT test_version_id:SELECT workspace_id:SELECT', 'grants: the whole consent to read, nine columns to insert');
select is(has_table_privilege('trace_candidate', 'public.consents', 'SELECT') or has_table_privilege('trace_candidate', 'public.invitations', 'SELECT'), false, 'L7: both reads are column grants, so a new column is never readable by default');
select is((select string_agg(p.polrelid::regclass || '.' || p.polname || ':' || p.polcmd::text, ' ' order by p.polrelid::regclass::text, p.polname) from pg_catalog.pg_policy as p where p.polroles @> array['trace_candidate'::regrole::oid]), 'consents.consents_insert_candidate:a consents.consents_select_candidate:r invitations.invitations_select_candidate:r invitations.invitations_update_candidate:w', 'policies: one per operation, four in all');
select is((select count(*)::int from pg_catalog.pg_policy as p where p.polroles @> array['trace_candidate'::regrole::oid] and (array_length(p.polroles, 1) <> 1 or coalesce(pg_get_expr(p.polqual, p.polrelid), '') || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') !~ 'cand_org_id.*cand_invitation_id.*cand_typ')), 0, 'policies: each is for trace_candidate alone and bound to the org, the invitation and the typ of the claims');
-- pol(name): the two clauses of a policy, spaces collapsed, '-' for a missing one.
create function pg_temp.pol(p_name text) returns text language sql stable as $f$
  select string_agg(regexp_replace(coalesce(pg_get_expr(p.polqual, p.polrelid), '-') || ' | ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '-'), '\s+', ' ', 'g'), ' ; ')
  from pg_catalog.pg_policy as p where p.polname = p_name
$f$;
select is(pg_temp.pol('consents_insert_candidate'), '- | ((org_id = ( SELECT private.cand_org_id() AS cand_org_id)) AND (invitation_id = ( SELECT private.cand_invitation_id() AS cand_invitation_id)) AND (( SELECT private.cand_typ() AS cand_typ) = ''lobby''::text))', 'DB-SR-2: consents_insert_candidate: a lobby token alone inserts');
select is(pg_temp.pol('consents_select_candidate'), '((org_id = ( SELECT private.cand_org_id() AS cand_org_id)) AND (invitation_id = ( SELECT private.cand_invitation_id() AS cand_invitation_id)) AND (invitation_id IN ( SELECT i.id FROM invitations i)) AND (( SELECT private.cand_typ() AS cand_typ) = ANY (ARRAY[''lobby''::text, ''session''::text, ''portal''::text]))) | -', 'DB-SR-2: consents_select_candidate: the three typs, and an invitation its own policy shows');
select is(pg_temp.pol('invitations_select_candidate'), '((org_id = ( SELECT private.cand_org_id() AS cand_org_id)) AND (id = ( SELECT private.cand_invitation_id() AS cand_invitation_id)) AND (candidate_id = ( SELECT private.cand_candidate_id() AS cand_candidate_id)) AND (( SELECT private.cand_typ() AS cand_typ) = ANY (ARRAY[''lobby''::text, ''session''::text, ''portal''::text]))) | -', 'DB-SR-2: invitations_select_candidate: the three typs');
select is(pg_temp.pol('invitations_update_candidate'), '((org_id = ( SELECT private.cand_org_id() AS cand_org_id)) AND (id = ( SELECT private.cand_invitation_id() AS cand_invitation_id)) AND (candidate_id = ( SELECT private.cand_candidate_id() AS cand_candidate_id)) AND (( SELECT private.cand_typ() AS cand_typ) = ''lobby''::text)) | ((org_id = ( SELECT private.cand_org_id() AS cand_org_id)) AND (id = ( SELECT private.cand_invitation_id() AS cand_invitation_id)) AND (candidate_id = ( SELECT private.cand_candidate_id() AS cand_candidate_id)) AND (( SELECT private.cand_typ() AS cand_typ) = ''lobby''::text))', 'DB-SR-2: invitations_update_candidate: a lobby token alone updates');

-- No temporary objects (DB-S-1): pg_temp comes first for TYPE names even under search_path = '', so a role that can make a
-- domain there would run its own function inside every DEFINER function that names the type.
select is((select coalesce(string_agg(r.rolname::text, ' ' order by r.rolname), 'none') from pg_catalog.pg_roles as r where (r.rolname like 'trace\_%' or r.rolname like '%\_login' or r.rolname in ('anon', 'authenticated', 'service_role', 'authenticator')) and has_database_privilege(r.oid, current_database(), 'TEMPORARY')), 'none', 'DB-S-1: no app role may create temporary objects');
select is(has_database_privilege('public', current_database(), 'TEMPORARY'), false, 'DB-S-1: nor may PUBLIC');
-- tmp(): what the current role gets for a temporary function, domain, type and table.
create function pg_temp.tmp() returns text language sql as $f$
  select string_agg(distinct left(pg_temp.try(q), 23), ' ; ') from unnest(array[
    'create function pg_temp.m3a_probe(v pg_catalog.text) returns pg_catalog.bool language sql as ''select true''',
    'create domain pg_temp.m3a_probe_text as pg_catalog.text', 'create type pg_temp.m3a_probe_row as (a int)',
    'create temp table m3a_probe_table (a int)']) as q
$f$;
grant execute on function pg_temp.tmp() to public;
select pg_temp.clraw('');
select is(pg_temp.tmp(), '42501 permission denied', 'DB-S-1: trace_candidate creates no temporary function, domain, type or table');
select pg_temp.api(pg_temp.id('A'));
select is(pg_temp.tmp(), '42501 permission denied', 'DB-S-1: nor does trace_api');
select pg_temp.op();

-- ===== The claim readers: anything but a clean claim is null (DB-12) =====
-- rd(claims text): org | invitation | candidate | typ, as trace_candidate reads those claims.
create function pg_temp.rd(p_claims text) returns text language plpgsql as $f$
declare v text;
begin
  perform pg_temp.clraw(p_claims);
  v := pg_temp.val($s$select coalesce(private.cand_org_id()::text, 'null') || '|' || coalesce(private.cand_invitation_id()::text, 'null') || '|' || coalesce(private.cand_candidate_id()::text, 'null') || '|' || coalesce(private.cand_typ(), 'null')$s$);
  perform pg_temp.op();
  return v;
end
$f$;
select is(pg_temp.rd(pg_temp.claims('a1', 'lobby')), (select org_id || '|' || id || '|' || candidate_id || '|lobby' from public.invitations where id = pg_temp.id('a1')), 'readers: a clean claim is read');
select is(pg_temp.rd(pg_temp.claims('a1', 'session')), (select org_id || '|' || id || '|' || candidate_id || '|session' from public.invitations where id = pg_temp.id('a1')), 'readers: typ session');
select is(pg_temp.rd(pg_temp.claims('a1', 'portal')), (select org_id || '|' || id || '|' || candidate_id || '|portal' from public.invitations where id = pg_temp.id('a1')), 'readers: typ portal');
select is((select string_agg(distinct pg_temp.rd(c), ' ; ') from unnest(array['', ' ', '{', '{"org_id":', 'null', 'true', '1', '"lobby"', '[]', '[{"typ": "lobby"}]', '{}', 'not json', '{"org_id": {}}', E'{"typ": "lob\\u0000by"}', repeat('[', 500)]) as c), 'null|null|null|null', 'DB-12: no, malformed or non-object claims read as null, without an error');
select is((select string_agg(distinct pg_temp.rd(jsonb_build_object('org_id', v, 'invitation_id', v, 'candidate_id', v, 'typ', v)::text), ' ; ') from unnest(array['"AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"', '"{aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa}"', '"aaaaaaaaaaaa4aaa8aaaaaaaaaaaaaaa"', '"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa\n"', '" aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"', '"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa"', '""', '"gggggggg-aaaa-4aaa-8aaa-aaaaaaaaaaaa"', '7', 'true', 'null', '{}', '[]', '["lobby"]', '"LOBBY"', '"lobby "', '"lobby\n"', '"admin"', '"authenticated"']::jsonb[]) as v), 'null|null|null|null', 'DB-12: a value that is not a lower-case uuid (or one of the three typs) reads as null');
select is(pg_temp.rd('{"org_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "org_id": "zz", "typ": "lobby"}'), 'null|null|null|lobby', 'readers: of a repeated key the last one counts');
select pg_temp.op();
set local role trace_candidate;
select is((select coalesce(private.cand_typ(), 'null')), 'null', 'readers: no claims at all');
reset role;

-- ===== SELECT, per typ, cross-invitation, cross-org, NULL and malformed claims (§4.5) =====
select pg_temp.consent('a8');
-- rows(): the invitations and consents the current role and claims read.
create function pg_temp.rows_(p_claims text) returns text language plpgsql as $f$
declare v text;
begin
  perform pg_temp.clraw(p_claims);
  v := pg_temp.val('select (select count(id) from public.invitations) || ''/'' || (select count(id) from public.consents) || ''/'' || (select count(*) from private.cand_lobby())');
  perform pg_temp.op();
  return v;
end
$f$;
select is(pg_temp.rows_(pg_temp.claims('a8', 'lobby')), '1/1/1', 'S: a lobby token reads its own invitation, consent and lobby');
select is(pg_temp.rows_(pg_temp.claims('a8', 'session')), '1/1/0', 'S: a session token reads its own invitation and consent');
select is(pg_temp.rows_(pg_temp.claims('a8', 'portal')), '1/1/0', 'S: a portal token reads its own invitation and consent');
select is((select string_agg(distinct pg_temp.rows_(pg_temp.claims('a8', 'lobby', o)), ' ; ') from unnest(array['{"typ": "admin"}', '{"typ": null}', '{"typ": "LOBBY"}', '{"typ": ["lobby"]}', '{"org_id": null}', '{"org_id": "A"}', '{"invitation_id": null}', '{"invitation_id": "1"}']::jsonb[]) as o), '0/0/0', 'S: a NULL or malformed typ, org or invitation reads nothing');
select is(pg_temp.rows_(pg_temp.claims('a8', 'lobby', '{"candidate_id": null}')), '0/0/0', 'DB-R-4: without the candidate id, no invitation, no consent and no lobby');
select is(pg_temp.rows_(pg_temp.claims('a8', 'lobby', jsonb_build_object('candidate_id', (select candidate_id from public.invitations where id = pg_temp.id('a1'))))), '0/0/0', 'DB-R-4: nor with another candidate''s id');
select is((select string_agg(distinct pg_temp.rows_(c), ' ; ') from unnest(array['', '{', 'null', '[]', '{}', '"x"']) as c), '0/0/0', 'S: no claims or malformed claims read nothing, without an error');
select is(pg_temp.rows_(pg_temp.claims('a1', 'lobby')), '1/0/1', 'S: another invitation''s token reads its own row only');
select is(pg_temp.rows_(pg_temp.claims('a1', 'lobby', jsonb_build_object('invitation_id', pg_temp.id('a8')))), '0/0/0', 'S: cross-invitation: neither the invitation nor the consent of another candidate is readable');
select is(pg_temp.rows_(pg_temp.claims('a8', 'lobby', jsonb_build_object('org_id', pg_temp.id('B')))), '0/0/0', 'S: cross-org: org B in the claims reads nothing of org A');
select is(pg_temp.rows_(pg_temp.claims('b1', 'lobby')), '1/0/1', 'S: an org B token reads its own row');
select is(pg_temp.rows_(pg_temp.claims('b1', 'lobby', jsonb_build_object('invitation_id', pg_temp.id('a8')))), '0/0/0', 'S: cross-org: not an org A invitation');
select pg_temp.cl('a8', 'session');
select is(pg_temp.val('select id::text from public.invitations'), pg_temp.id('a8')::text, 'S: the row is its own');
select is(pg_temp.try('select id, org_id, candidate_id, status, adult_confirmed_by_inviter, adult_self_declared, session_id, test_version_id, expires_at, started_at, drive_id from public.invitations'), 'OK 1', 'S: every granted invitation column');
select is(pg_temp.try('select id, org_id, workspace_id, test_id, invitation_id, test_version_id, ruleset_version_id, notice_version_id, rendered_sha256, language, event, occurred_at from public.consents'), 'OK 1', 'L7: every consent column, named');
select is(pg_temp.try('select id, org_id, workspace_id, test_id, invitation_id, test_version_id, ruleset_version_id, notice_version_id, rendered_sha256, language, event, to_char(occurred_at at time zone ''UTC'', ''YYYY-MM-DD'') from public.consents where org_id = ' || quote_literal(pg_temp.id('A')) || ' and invitation_id = ' || quote_literal(pg_temp.id('a8')) || ' and event = ''granted'''), 'OK 1', 'S: the gateway statement that re-reads its consent');
select matches(pg_temp.try('select * from public.invitations'), '^42501 permission denied', 'S: not the whole invitation row');
select pg_temp.op();
create temp table denied_cols as select a.attname::text as c from pg_catalog.pg_attribute as a where a.attrelid = 'public.invitations'::regclass and a.attnum > 0 and not a.attisdropped and a.attname not in ('id', 'org_id', 'candidate_id', 'status', 'adult_confirmed_by_inviter', 'adult_self_declared', 'session_id', 'test_version_id', 'expires_at', 'started_at', 'drive_id');
grant select on denied_cols to public;
select pg_temp.cl('a8', 'lobby');
select is((select count(*)::int || '/' || count(*) filter (where pg_temp.try(format('select %I from public.invitations', c)) like '42501 permission denied%')::int from denied_cols), '23/23', 'rule 5: each of the other 23 invitation columns is refused');
select is((select count(*)::int from denied_cols where pg_temp.try(format('update public.invitations set %I = null', c)) not like '42501 permission denied%'), 0, 'U: and none of them can be written');
select is((select string_agg(c || ':' || left(pg_temp.try(format('update public.invitations set %I = null', c)), 23), ' ' order by c) from unnest(array['candidate_id', 'expires_at', 'session_id', 'started_at', 'status']) as c), 'candidate_id:42501 permission denied expires_at:42501 permission denied session_id:42501 permission denied started_at:42501 permission denied status:42501 permission denied', 'U: nor the readable ones');
select matches(pg_temp.try('delete from public.invitations'), '^42501 permission denied', 'D: no invitation is deleted');
select matches(pg_temp.try(format('insert into public.invitations (id, org_id) values (%L, %L)', gen_random_uuid(), pg_temp.id('A'))), '^42501 permission denied', 'I: no invitation is inserted');
select matches(pg_temp.try('update public.consents set rendered_sha256 = repeat(''e'', 64)'), '^42501 permission denied', 'U: a consent never changes (rule 4: the hash is the record)');
select matches(pg_temp.try('delete from public.consents'), '^42501 permission denied', 'D: nor is it deleted');
select matches(pg_temp.try('truncate public.consents'), '^42501 permission denied', 'D: nor truncated');

-- ===== cand_lobby (A-17): the fields of the lobby, for a lobby token only =====
select pg_temp.op();
select is((select pg_get_function_result(p.oid) from pg_catalog.pg_proc as p where p.pronamespace = 'private'::regnamespace and p.proname = 'cand_lobby'), 'TABLE(status invitation_status, adult_confirmed_by_inviter boolean, adult_self_declared boolean, expires_at timestamp with time zone, session_id uuid, test_version_id uuid, ruleset_version_id uuid, notice_version_id uuid, notice_body_template text, total_time_seconds integer, consent_id uuid)', 'cand_lobby: exactly the fields the lobby needs (no contact, staff or other candidate: rule 5)');
create function pg_temp.lobby(p_inv text, p_typ text default 'lobby', p_over jsonb default '{}') returns text language plpgsql as $f$
declare v text;
begin
  perform pg_temp.cl(p_inv, p_typ, p_over);
  v := pg_temp.val('select l.status || ''|'' || coalesce(l.adult_confirmed_by_inviter::text, ''null'') || ''|'' || coalesce(l.adult_self_declared::text, ''null'') || ''|'' || l.test_version_id || ''|'' || l.ruleset_version_id || ''|'' || l.notice_version_id || ''|'' || (length(l.notice_body_template) > 0) || ''|'' || l.total_time_seconds || ''|'' || coalesce(l.session_id::text, ''no session'') || ''|'' || coalesce(l.consent_id::text, ''no consent'') from private.cand_lobby() as l');
  perform pg_temp.op();
  return v;
end
$f$;
select is(pg_temp.lobby('a1'), (select 'otp_verified|true|null|' || v.id || '|' || v.ruleset_version_id || '|' || v.notice_version_id || '|true|1800|no session|no consent' from public.test_versions as v where v.id = pg_temp.id('ta')), 'cand_lobby: before the age answer');
select is(pg_temp.lobby('a8'), (select 'otp_verified|true|true|' || v.id || '|' || v.ruleset_version_id || '|' || v.notice_version_id || '|true|1800|no session|' || pg_temp.id('a8_consent') from public.test_versions as v where v.id = pg_temp.id('ta')), 'cand_lobby: the consent trace_api recorded');
select is((select string_agg(coalesce(pg_temp.lobby(k, t, o), 'none'), ' ' order by n) from (values (1, 'a1', 'session', '{}'::jsonb), (2, 'a1', 'portal', '{}'), (3, 'a1', 'lobby', '{"candidate_id": null}'), (4, 'a1', 'lobby', jsonb_build_object('invitation_id', pg_temp.id('a2'))), (5, 'a1', 'lobby', jsonb_build_object('org_id', pg_temp.id('B')))) as x(n, k, t, o)), 'none none none none none', 'cand_lobby: nothing for another typ, no candidate, another invitation or another org');
select pg_temp.clraw('{');
select is(pg_temp.val('select count(*)::text from private.cand_lobby()'), '0', 'cand_lobby: nothing, and no error, for malformed claims');
select matches(pg_temp.try('select 1 from public.test_versions'), '^42501 permission denied', 'cand_lobby: the version itself stays unreadable');
select matches(pg_temp.try('select 1 from public.notice_versions'), '^42501 permission denied', 'cand_lobby: and the notice');

-- ===== The age answer (rule 9, AT-M3a-17) =====
select is(pg_temp.cage('a1', true, 'session'), 'OK 0', 'U: a session token cannot answer');
select is(pg_temp.cage('a1', true, 'portal'), 'OK 0', 'U: a portal token cannot answer');
select pg_temp.cl('a2', 'lobby');
select is(pg_temp.try(format('update public.invitations set adult_self_declared = true where id = %L', pg_temp.id('a1'))), 'OK 0', 'U: cross-invitation: another candidate''s row is out of reach');
select pg_temp.cl('b1', 'lobby');
select is(pg_temp.try(format('update public.invitations set adult_self_declared = true where id = %L', pg_temp.id('a1'))), 'OK 0', 'U: cross-org: so is an org A row for an org B token');
select pg_temp.clraw('');
select is(pg_temp.try('update public.invitations set adult_self_declared = true'), 'OK 0', 'U: no claims, no row');
select pg_temp.cl('a1', 'lobby', '{"typ": null}');
select is(pg_temp.try('update public.invitations set adult_self_declared = true'), 'OK 0', 'U: a NULL typ, no row');
select pg_temp.op();
select is((select count(*)::int from public.invitations where id in (pg_temp.id('a1'), pg_temp.id('a2'), pg_temp.id('b1')) and adult_self_declared is not null), 0, 'U: nothing above was written');
select is(pg_temp.cage('a1', true), 'OK 1', 'U: a lobby token answers 18+');
select is((select status || '|' || adult_self_declared || '|' || coalesce(age_block_source, 'null') from public.invitations where id = pg_temp.id('a1')), 'otp_verified|true|null', 'U: only the answer changes');
select is(pg_temp.cage('a1', true), 'OK 1', 'U: the same answer again is a no-op');
select matches(pg_temp.cage('a1', false), '^42501 TRACE_GUARD', 'U: the answer is set once');
select matches(pg_temp.cage('a1', null), '^42501 TRACE_GUARD', 'U: and never cleared');
select is(pg_temp.cage('a2', null), 'OK 1', 'U: a null answer changes nothing');
select matches(pg_temp.cage('a9', true), '^42501 TRACE_GUARD', 'U: not before the one-time code');
select is(pg_temp.cage('a2', false), 'OK 1', 'rule 9: a self-declared minor is recorded');
select is((select status || '|' || adult_self_declared || '|' || age_block_source from public.invitations where id = pg_temp.id('a2')), 'blocked_age|false|self_declared', 'rule 9, AT-M3a-17: and blocked in the same statement');
select matches(pg_temp.cage('a2', true), '^42501 TRACE_GUARD', 'rule 9, AT-M3a-17: a later "true" is refused');
select matches(pg_temp.cconsent('a2'), '^42501 TRACE_GUARD', 'rule 9, AT-M3a-17: the consent is refused');
select is((select session_id::text from public.invitations where id = pg_temp.id('a2')), null, 'rule 9, AT-M3a-17: no session id is minted');
select pg_temp.op();
insert into public.invitations (id, org_id, test_id, test_version_id, contact_email, link_token_hash, adult_confirmed_by_inviter, expires_at)
  select '5b000000-0000-4000-8000-000000000001', v.org_id, v.test_id, v.id, 'm3a-minor@example.test', pg_temp.h('l-minor'), false, now() + interval '30 days' from public.test_versions as v where v.id = pg_temp.id('ta');
insert into pg_temp.ids values ('minor', '5b000000-0000-4000-8000-000000000001');
select matches(pg_temp.cage('minor', true), '^42501 TRACE_GUARD', 'rule 9: a candidate cannot overrule the inviter''s "not 18+"');
-- A drive invitation: blocked_age gives the seat back and cancels the plan, recorded as the candidate's act (A-26).
select pg_temp.dinv('m1', 'ds', 'far', 'c1');
select pg_temp.otp('m1');
select is((select s.booked || '/' || (select count(*) from public.outbound_messages as m where m.invitation_id = pg_temp.id('m1') and m.status = 'planned') from public.slots as s where s.id = pg_temp.id('far')), '1/3', 'setup: m1 holds a seat and three planned messages');
select is(pg_temp.cage('m1', false), 'OK 1', 'rule 9: a self-declared minor of a drive');
select is((select i.status || '/' || s.booked || '/' || (select count(*) from public.outbound_messages as m where m.invitation_id = i.id and m.status = 'planned') || '/' || (select count(*) from public.outbound_messages as m where m.invitation_id = i.id and m.status = 'cancelled') from public.invitations as i join public.slots as s on s.id = i.slot_id where i.id = pg_temp.id('m1')), 'blocked_age/0/0/3', 'rule 9: blocked, the seat released, every planned message cancelled');
select is((select string_agg(distinct l.actor_kind || '|' || l.candidate_id || '|' || coalesce(l.actor_user_id::text, 'no user') || '|' || l.workspace_id || '|' || l.org_id, ' ; ') || ' x' || count(*) from public.audit_log as l where l.action = 'message.cancelled' and l.details ->> 'invitation_id' = pg_temp.id('m1')::text), (select 'candidate|' || i.candidate_id || '|no user|' || i.workspace_id || '|' || i.org_id || ' x3' from public.invitations as i where i.id = pg_temp.id('m1')), 'A-26: each cancellation is audited as the candidate, with its candidate id');
select is((select count(*)::int from public.audit_log as l where l.details ->> 'invitation_id' = pg_temp.id('m1')::text and l.details::text ~ '@|example'), 0, 'A-26: without personal data');
-- The same cancellation by trace_api stays the system's (A-17).
select pg_temp.dinv('m2', 'ds', 'far', 'c2');
select pg_temp.otp('m2');
select pg_temp.api(pg_temp.id('A'));
select is(pg_temp.try(format('update public.invitations set adult_self_declared = false where id = %L', pg_temp.id('m2'))), 'OK 1', 'A-17: the api path of the age answer is unchanged');
select pg_temp.op();
select is((select string_agg(distinct l.actor_kind || '|' || coalesce(l.candidate_id::text, 'no candidate'), ' ; ') || ' x' || count(*) from public.audit_log as l where l.action = 'message.cancelled' and l.details ->> 'invitation_id' = pg_temp.id('m2')::text), 'system|no candidate x3', 'A-17: and audited as before');

-- ===== The invitations guard, whoever the grants let through (DB2-3): a DEFINER bug runs as postgres under this role =====
create function pg_temp.dinvupd(p_inv text, p_set text, p_typ text default 'lobby', p_over jsonb default '{}') returns text language plpgsql as $f$
declare v_sql text := format('update public.invitations set %s where id = %L', p_set, pg_temp.id(p_inv)); v_r text;
begin
  perform pg_temp.cl(p_inv, p_typ, p_over);
  v_r := pg_temp.dtry(v_sql);
  perform pg_temp.op();
  return left(v_r, 17);
end
$f$;
select is((select string_agg(distinct pg_temp.dinvupd('a3', s), ' ; ') from unnest(array['status = ''started''', 'status = ''submitted''', 'status = ''expired''', 'status = ''revoked''', 'status = ''blocked_age''', 'age_block_source = ''self_declared''', 'started_at = now()', 'session_id = gen_random_uuid()', 'session_id = gen_random_uuid(), session_grant_exp = now() + interval ''1 hour''', 'session_grant_exp = now() + interval ''1 hour''', 'link_token_hash = repeat(''0'', 64)', 'token_version = 2', 'contact_email = ''x@example.test''', 'adult_confirmed_by_inviter = false', 'candidate_id = gen_random_uuid()', 'expires_at = now() + interval ''60 days''', 'test_version_id = gen_random_uuid()', 'adult_self_declared = true, started_at = now()', 'adult_self_declared = true, status = ''started''', 'adult_self_declared = true, session_id = gen_random_uuid()', 'adult_self_declared = true, age_block_source = ''inviter''', 'adult_self_declared = true, language = ''hi''', 'self_reschedules_used = 1', 'invite_resend_no = 1', 'plan_no = 2']) as s), '42501 TRACE_GUARD', 'DB2-3: every other change of an invitation is refused under trace_candidate, alone or with the age answer');
select is((select string_agg(distinct pg_temp.dinvupd('a3', 'adult_self_declared = true', 'lobby', o), ' ; ') from unnest(array['{"typ": "session"}', '{"typ": "portal"}', '{"typ": null}', '{"typ": "admin"}', '{"org_id": null}', '{"invitation_id": null}', '{"candidate_id": null}']::jsonb[] || jsonb_build_object('invitation_id', pg_temp.id('a1')) || jsonb_build_object('org_id', pg_temp.id('B')) || jsonb_build_object('candidate_id', gen_random_uuid())) as o), '42501 TRACE_GUARD', 'DB-12: a NULL, malformed or foreign claim refuses in the guard too, without RLS');
select pg_temp.clraw('');
select matches(pg_temp.dtry(format('update public.invitations set adult_self_declared = true where id = %L', pg_temp.id('a3'))), '^42501 TRACE_GUARD', 'DB-12: so do no claims');
select pg_temp.op();
select is((select status || '|' || coalesce(adult_self_declared::text, 'null') || '|' || coalesce(session_id::text, 'null') from public.invitations where id = pg_temp.id('a3')), 'otp_verified|null|null', 'guard: the row is untouched');
select is(pg_temp.cage('a3', true), 'OK 1', 'setup: a3 is an adult');
select is((select string_agg(distinct pg_temp.dinvupd('a3', s), ' ; ') from unnest(array['session_id = gen_random_uuid()', 'session_id = gen_random_uuid(), session_grant_exp = now() + interval ''1 hour''']) as s), '42501 TRACE_GUARD', 'DB2-3 (b): no session id without a granted consent');

-- ===== The consent (AT-M3a-18): the hash, the session id, the grant =====
select is(pg_temp.cconsent('a3', 'session'), '42501 TRACE_GUARD: consent is outside the claims', 'I: a session token cannot consent');
select is(pg_temp.cconsent('a3', 'portal'), '42501 TRACE_GUARD: consent is outside the claims', 'I: a portal token cannot consent');
select is(pg_temp.cconsent('a4'), '42501 TRACE_GUARD: consent needs both adult answers', 'rule 9: no consent before the age answer');
select matches(pg_temp.cconsent('a3', 'lobby', jsonb_build_object('workspace_id', pg_temp.id('A1'))), '^42501 permission denied', 'I: the workspace is copied, not sent');
select matches(pg_temp.cconsent('a3', 'lobby', jsonb_build_object('test_id', pg_temp.id('ta_test'))), '^42501 permission denied', 'I: the test is copied, not sent');
select matches(pg_temp.cconsent('a3', 'lobby', '{"occurred_at": "2026-01-01 00:00:00+00"}'), '^42501 permission denied', 'I: the time is the server''s');
select matches(pg_temp.cconsent('a3', 'lobby', jsonb_build_object('notice_version_id', gen_random_uuid())), '^42501 TRACE_GUARD: consent uses the pinned notice', 'rule 4: another notice is refused');
select matches(pg_temp.cconsent('a3', 'lobby', '{"notice_version_id": null}'), '^42501 TRACE_GUARD: consent uses the pinned notice', 'rule 4: no notice is refused');
select matches(pg_temp.cconsent('a3', 'lobby', jsonb_build_object('ruleset_version_id', gen_random_uuid())), '^23503', 'I: another ruleset is refused (FK)');
select matches(pg_temp.cconsent('a3', 'lobby', jsonb_build_object('test_version_id', pg_temp.id('tb'))), '^23503', 'I: another version is refused (FK)');
select matches(pg_temp.cconsent('a3', 'lobby', '{"rendered_sha256": "abc"}'), '^23514', 'I: the rendered hash is a SHA-256');
select matches(pg_temp.cconsent('a3', 'lobby', '{"rendered_sha256": null}'), '^23502', 'I: the rendered hash is required');
select matches(pg_temp.cconsent('a3', 'lobby', '{"event": "withdrawn"}'), '^23514', 'I: the event is granted');
select matches(pg_temp.cconsent('a3', 'lobby', '{"language": "hi"}'), '^23514', 'I: the language is the notice''s');
select is((select count(*)::int || '/' || count(session_id) from public.invitations as i join public.consents as c on c.invitation_id = i.id where i.id in (pg_temp.id('a3'), pg_temp.id('a4'))), '0/0', 'I: a refused consent leaves nothing behind');
select is(pg_temp.cconsent('a3', 'lobby', jsonb_build_object('rendered_sha256', repeat('5', 64))), 'OK 1', 'AT-M3a-18: a lobby token consents');
select is((select c.rendered_sha256 || '|' || c.workspace_id || '|' || c.test_id || '|' || (c.occurred_at = now()) || '|' || c.ruleset_version_id from public.consents as c where c.invitation_id = pg_temp.id('a3')), (select repeat('5', 64) || '|' || v.workspace_id || '|' || v.test_id || '|true|' || v.ruleset_version_id from public.test_versions as v where v.id = pg_temp.id('ta')), 'AT-M3a-18: the hash is stored, the workspace, test and time are the server''s');
select is((select i.status || '|' || (i.session_id is not null) || '|' || (i.session_grant_exp = now() + interval '16200 seconds') from public.invitations as i where i.id = pg_temp.id('a3')), 'otp_verified|true|true', 'AT-M3a-18, A-18: the session id is minted in the same transaction; a D1 row has no window (D1''s grant bound)');
select is((select substr(i.session_id::text, 15, 1) from public.invitations as i where i.id = pg_temp.id('a3')), '4', 'A-18: the session id is a random v4');
select is((select l.actor_kind || '|' || l.candidate_id || '|' || coalesce(l.actor_user_id::text, 'no user') || '|' || l.object_table || '|' || l.object_id || '|' || l.org_id from public.audit_log as l where l.action = 'consent.granted' and l.org_id = pg_temp.id('A')), (select 'candidate|' || i.candidate_id || '|no user|consents|' || c.id || '|' || i.org_id from public.invitations as i join public.consents as c on c.invitation_id = i.id where i.id = pg_temp.id('a3')), 'A-26: the consent is audited once, as the candidate');
select is(pg_temp.lobby('a3'), (select 'otp_verified|true|true|' || v.id || '|' || v.ruleset_version_id || '|' || v.notice_version_id || '|true|1800|' || i.session_id || '|' || c.id from public.test_versions as v, public.invitations as i, public.consents as c where v.id = pg_temp.id('ta') and i.id = pg_temp.id('a3') and c.invitation_id = i.id), 'cand_lobby: the consent and the session id');

-- Replay (a double click): a no-op that changes nothing and tells an outsider nothing (DB-10).
create temp table a3_before as select i.session_id, i.session_grant_exp, (select count(*) from public.audit_log where action = 'consent.granted' and org_id = pg_temp.id('A')) as audits from public.invitations as i where i.id = pg_temp.id('a3');
select is(pg_temp.cconsent('a3'), 'OK 0', 'replay: the same candidate''s second consent is a no-op');
select pg_temp.op();
create temp table gq as select pg_temp.csql('a3') || ' on conflict (org_id, invitation_id, event) do nothing' as replay, pg_temp.csql('a3') as a3, pg_temp.csql('a4') as a4, pg_temp.csql('a3', jsonb_build_object('invitation_id', gen_random_uuid())) as unknown, pg_temp.csql('b1') as b1;
grant select on gq to public;
select pg_temp.cl('a3', 'lobby');
select is(pg_temp.try((select replay from gq)), 'OK 0', 'replay: with the gateway''s ON CONFLICT clause too');
select pg_temp.op();
select is((select (i.session_id = b.session_id and i.session_grant_exp = b.session_grant_exp)::text || '|' || ((select count(*) from public.audit_log where action = 'consent.granted' and org_id = pg_temp.id('A')) = b.audits)::text || '|' || (select c.rendered_sha256 from public.consents as c where c.invitation_id = i.id) from public.invitations as i, a3_before as b where i.id = pg_temp.id('a3')), 'true|true|' || repeat('5', 64), 'replay: the session id, the grant, the audit and the first hash are unchanged');
select pg_temp.cl('a4', 'lobby');
select is(pg_temp.try((select a3 from gq)), '42501 TRACE_GUARD: consent is outside the claims', 'DB-10: another candidate''s replay of a consented invitation is refused');
select is(pg_temp.try((select unknown from gq)), '42501 TRACE_GUARD: consent is outside the claims', 'DB-10: with the same words as an invitation that does not exist (no oracle)');
select is(pg_temp.try((select b1 from gq)), '42501 TRACE_GUARD: consent is outside the claims', 'I: cross-org: the same');
select pg_temp.cl('a3', 'session');
select is(pg_temp.try((select a3 from gq)), '42501 TRACE_GUARD: consent is outside the claims', 'DB-10: the typ is checked before the replay');
select pg_temp.cl('a3', 'lobby', jsonb_build_object('candidate_id', (select candidate_id from public.invitations where id = pg_temp.id('a3')), 'typ', null));
select is(pg_temp.try((select a3 from gq)), '42501 TRACE_GUARD: consent is outside the claims', 'DB-12: a NULL typ');
select pg_temp.cl('a3', 'lobby', jsonb_build_object('candidate_id', gen_random_uuid()));
select is(pg_temp.try((select a3 from gq)), '42501 TRACE_GUARD: consent is outside the claims', 'DB-10: another candidate id, even with the right invitation');
select pg_temp.clraw('');
select is(pg_temp.try((select a3 from gq)), '42501 TRACE_GUARD: consent is outside the claims', 'DB-12: no claims');
select is(pg_temp.try('insert into public.consents default values'), '42501 TRACE_GUARD: consent is outside the claims', 'DB-12: no claims and no values');
select pg_temp.clraw('{');
select is(pg_temp.try((select a3 from gq)), '42501 TRACE_GUARD: consent is outside the claims', 'DB-12: malformed claims');
select is(pg_temp.dtry((select a4 from gq)), '42501 TRACE_GUARD: consent is outside the claims', 'DB-12: the guard refuses without RLS too');
select pg_temp.op();

-- ===== consent_grant_exp, both arms (A-18, R5-66 a) and the value rule of the guard (DB-3) =====
select pg_temp.dinv('w1', 'ds', 'near', 'c3');
select pg_temp.dinv('w2', 'ds', 'far', 'c4');
select pg_temp.dinv('w3', 'dw', null, 'c5');
select pg_temp.dinv('w4', 'dn', null, 'c6');
select pg_temp.dinv('w5', 'ds', 'far', 'c7');
select pg_temp.otp(k) from unnest(array['w1', 'w2', 'w3', 'w4', 'w5']) as k;
select is((select string_agg(k || ':' || pg_temp.cage(k, true) || ':' || pg_temp.cconsent(k), ' ' order by k) from unnest(array['w1', 'w2', 'w3', 'w4']) as k), 'w1:OK 1:OK 1 w2:OK 1:OK 1 w3:OK 1:OK 1 w4:OK 1:OK 1', 'setup: four drive candidates answer and consent');
select is((select extract(epoch from session_grant_exp - now())::int || '|' || (session_id is not null) from public.invitations where id = pg_temp.id('w1')), '2760|true', 'A-18: a slot about to start: last start + 60 s');
select is((select extract(epoch from session_grant_exp - now())::int || '|' || (session_id is not null) from public.invitations where id = pg_temp.id('w2')), '5460|true', 'A-18: a slot in two days: now + 5,460 s');
select is((select extract(epoch from session_grant_exp - now())::int || '|' || (session_id is not null) from public.invitations where id = pg_temp.id('w3')), '5460|true', 'A-18: an open window far from its end: now + 5,460 s');
select is((select extract(epoch from session_grant_exp - now())::int || '|' || (session_id is not null) from public.invitations where id = pg_temp.id('w4')), '2460|true', 'A-18: an open window about to end: its end + 60 s');
select is((select coalesce(private.consent_grant_exp(pg_temp.id('A'), pg_temp.id('a3'))::text, 'null')), 'null', 'A-18: null for a D1 row');
select matches(pg_temp.val(format('select private.consent_grant_exp(%L, %L)::text', pg_temp.id('A'), gen_random_uuid())), '^[0-9A-Z]{5} ', 'A-18: an unknown invitation raises');
select matches(pg_temp.val(format('select private.consent_grant_exp(%L, %L)::text', pg_temp.id('B'), pg_temp.id('w2'))), '^[0-9A-Z]{5} ', 'A-18: so does an invitation of another org');
-- w5: a consent recorded by trace_api mints nothing (A-17); then the guard's value rule under trace_candidate.
select pg_temp.consent('w5');
select is((select coalesce(session_id::text, 'null') || '|' || coalesce(session_grant_exp::text, 'null') from public.invitations where id = pg_temp.id('w5')), 'null|null', 'A-17: a trace_api consent mints no session id');
select is((select count(*)::int from public.audit_log where action = 'consent.granted' and candidate_id = (select candidate_id from public.invitations where id = pg_temp.id('w5'))), 0, 'A-17: nor is it audited as the candidate''s');
select is((select string_agg(distinct pg_temp.dinvupd('w5', s), ' ; ') from unnest(array['session_id = gen_random_uuid()', 'session_id = gen_random_uuid(), session_grant_exp = now() + interval ''5461 seconds''', 'session_id = gen_random_uuid(), session_grant_exp = now() + interval ''5459 seconds''', 'session_id = gen_random_uuid(), session_grant_exp = now() + interval ''16200 seconds''', 'session_grant_exp = now() + interval ''5460 seconds''', 'session_id = gen_random_uuid(), session_grant_exp = now() + interval ''5460 seconds'', plan_no = 2', 'session_id = gen_random_uuid(), session_grant_exp = now() + interval ''5460 seconds'', status = ''started'', started_at = now()']) as s), '42501 TRACE_GUARD', 'DB-3, DB2-3 (b): the mint takes the formula value only, and nothing else with it');
select is(pg_temp.dinvupd('w5', 'session_id = gen_random_uuid(), session_grant_exp = now() + interval ''5460 seconds''', 'session'), '42501 TRACE_GUARD', 'DB2-3 (b): only under a lobby token');
select is(pg_temp.dinvupd('w5', 'session_id = gen_random_uuid(), session_grant_exp = now() + interval ''5460 seconds'''), 'OK 1', 'DB-3: the formula value is accepted');
select is((select string_agg(distinct pg_temp.dinvupd('w5', s), ' ; ') from unnest(array['session_grant_exp = now() + interval ''2 hours''', 'session_id = gen_random_uuid()', 'session_id = null']) as s), '42501 TRACE_GUARD', 'DB-3: once minted, the candidate path moves neither the id nor the grant');
select is(pg_temp.dinvupd('a8', 'session_id = gen_random_uuid(), session_grant_exp = now() + interval ''1 hour'''), '42501 TRACE_GUARD', 'DB-3: a D1 row takes no explicit grant from the candidate path');
-- The api path is unchanged (A-17): consent, then the session id, then started.
select pg_temp.consent('a7');
create temp table rq as select pg_temp.csql('a7') || ' on conflict (org_id, invitation_id, event) do nothing' as q;
grant select on rq to public;
select is((select coalesce(session_id::text, 'null') from public.invitations where id = pg_temp.id('a7')), 'null', 'A-17: D1''s order still holds: the api mints after its own consent');
select pg_temp.api(pg_temp.id('A'));
select is(pg_temp.try(format('update public.invitations set session_id = gen_random_uuid() where id = %L', pg_temp.id('a7'))), 'OK 1', 'A-17: the api mints the session id');
select is(pg_temp.try(format('update public.invitations set status = ''started'', started_at = now() where id = %L', pg_temp.id('a7'))), 'OK 1', 'A-17: and starts it');
select is(pg_temp.try(format('update public.invitations set status = ''started'', started_at = now() where id = %L', pg_temp.id('a3'))), 'OK 1', 'A-18: the api starts an invitation the candidate path consented');
select is(pg_temp.try((select q from rq)), 'OK 0', 'A-17: the api replay, as the api sends it, is still a no-op');
select pg_temp.op();
select is(pg_temp.cage('a3', true), 'OK 1', 'a started candidate''s repeated answer is a no-op');
select matches(pg_temp.cage('a3', false), '^42501 TRACE_GUARD', 'and cannot change');
select is(pg_temp.cconsent('a3'), 'OK 0', 'replay after the start: a no-op');
select matches(pg_temp.dinvupd('a3', 'status = ''submitted'''), '^42501 TRACE_GUARD', 'DB2-3: the candidate path never submits');

-- ===== Expiry (DB-S-4): a lobby token outlives neither its invitation nor its drive window =====
-- x1..x3: D1 rows whose link expired a minute ago: no answer yet, an answer, a consent. Drives: dp ended an hour ago, dq
-- exactly 60 s ago (the grant ends now), dr 59 s ago (one second of grant left); their invitations expire days later.
insert into public.invitations (org_id, test_id, test_version_id, contact_email, link_token_hash, adult_confirmed_by_inviter, created_at, expires_at)
  select v.org_id, v.test_id, v.id, 'm3a-x' || n || '@example.test', pg_temp.h('l-x' || n), true, now() - interval '1 day', now() - interval '1 minute'
  from public.test_versions as v, generate_series(1, 3) as n where v.id = pg_temp.id('ta');
insert into pg_temp.ids select 'x' || n, i.id from generate_series(1, 3) as n join public.invitations as i on i.link_token_hash = pg_temp.h('l-x' || n);
insert into public.drives (id, org_id, test_id, default_test_version_id, name, mode, status, opens_at, deadline_at)
  select d.id::uuid, v.org_id, v.test_id, v.id, 'Drive ' || d.k, 'open_window', 'scheduled', now() - interval '1 day', now() - d.ago
  from public.test_versions as v, (values ('dp', '5a000000-0000-4000-8000-000000000011', interval '1 hour'),
    ('dq', '5a000000-0000-4000-8000-000000000012', interval '60 seconds'),
    ('dr', '5a000000-0000-4000-8000-000000000013', interval '59 seconds')) as d(k, id, ago) where v.id = pg_temp.id('ta');
insert into pg_temp.ids values ('dp', '5a000000-0000-4000-8000-000000000011'), ('dq', '5a000000-0000-4000-8000-000000000012'), ('dr', '5a000000-0000-4000-8000-000000000013');
select pg_temp.cand('cx' || n, pg_temp.id('A'), pg_temp.id('A1')) from generate_series(1, 4) as n;
select pg_temp.dinv('y1', 'dp', null, 'cx1'), pg_temp.dinv('y2', 'dp', null, 'cx2'), pg_temp.dinv('y3', 'dq', null, 'cx3'), pg_temp.dinv('y4', 'dr', null, 'cx4');
select pg_temp.otp(k) from unnest(array['x1', 'x2', 'x3', 'y1', 'y2', 'y3', 'y4']) as k;
select pg_temp.api(pg_temp.id('A'));
select is(pg_temp.try(format('update public.invitations set adult_self_declared = true where id in (%L, %L)', pg_temp.id('x2'), pg_temp.id('y2'))), 'OK 2', 'A-17: the api path of the age answer is unchanged (the api checks the expiry itself)');
select pg_temp.op();
select is((select count(*)::int from public.invitations where id in (pg_temp.id('y1'), pg_temp.id('y2'), pg_temp.id('y3'), pg_temp.id('y4')) and expires_at > now()), 4, 'setup: the drive invitations themselves have not expired');
select is(pg_temp.cage('x1', true), '42501 TRACE_GUARD: the invitation is outside the claims', 'DB-S-4: an expired invitation takes no age answer');
select is(pg_temp.cage('x1', false), '42501 TRACE_GUARD: the invitation is outside the claims', 'DB-S-4: in the same words, whatever the answer');
select is(pg_temp.cage('y1', true), '42501 TRACE_GUARD: the invitation is outside the claims', 'DB-S-4: nor does one whose drive window has passed');
select is(pg_temp.cage('y3', true), '42501 TRACE_GUARD: the invitation is outside the claims', 'DB-S-4: nor at the very second the grant ends');
select is(pg_temp.cage('y4', true), 'OK 1', 'DB-S-4: one second before that it still does');
select is(pg_temp.cage('x2', true), 'OK 1', 'DB-S-4: a repeated answer is still a no-op');
select is(pg_temp.cconsent('x2'), '42501 TRACE_GUARD: consent is outside the claims', 'DB-S-4: an expired invitation takes no consent');
select is(pg_temp.cconsent('y2'), '42501 TRACE_GUARD: consent is outside the claims', 'DB-S-4: nor does one whose drive window has passed');
select pg_temp.consent('x3');
select is(pg_temp.cconsent('x3'), 'OK 0', 'DB-S-4: a replayed consent is still a no-op');
select is((select string_agg(d.k || ':' || coalesce(i.adult_self_declared::text, 'null') || ':' || coalesce(i.session_id::text, 'null') || ':' || (select count(*) from public.consents as c where c.invitation_id = i.id), ' ' order by d.k) from pg_temp.ids as d join public.invitations as i on i.id = d.v where d.k in ('x1', 'x2', 'x3', 'y1', 'y2', 'y3')), 'x1:null:null:0 x2:true:null:0 x3:true:null:1 y1:null:null:0 y2:true:null:0 y3:null:null:0', 'DB-S-4: nothing was written and no session id minted');
select is(pg_temp.cconsent('y4'), 'OK 1', 'DB-S-4: a consent inside the window is taken');
select is((select extract(epoch from session_grant_exp - now())::int from public.invitations where id = pg_temp.id('y4')), 1, 'DB-S-4: with the last second of the grant');

-- ===== Candidate ids are random v4 (AT-M3a-23, (c) of §4.4) =====
select is((select count(*)::int || '|' || count(distinct candidate_id)::int || '|' || count(*) filter (where candidate_id::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')::int from public.invitations where id in (select v from pg_temp.ids where k in ('a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'b1', 'm1', 'm2', 'w1', 'w2', 'w3', 'w4', 'w5'))), '17|17|17', 'AT-M3a-23: every invitation has its own random v4 candidate id');
select is((select count(*)::int from public.invitations as i where i.id in (pg_temp.id('m1'), pg_temp.id('w1')) and i.candidate_id = i.candidate_ref_id), 0, 'AT-M3a-23: it is not the id of the candidate record');

-- ===== private.audit (A-26): the operator path with and without a candidate =====
select is(pg_temp.try(format('select private.audit(p_org_id => %L, p_action => ''probe.candidate'', p_object_table => ''invitations'', p_object_id => %L, p_details => ''{}'', p_workspace_id => %L, p_actor_kind => ''candidate'', p_candidate_id => %L)', pg_temp.id('A'), pg_temp.id('a1'), pg_temp.id('A1'), '5c000000-0000-4000-8000-000000000001')), 'OK 1', 'audit: p_candidate_id by name');
select is(pg_temp.try(format('select private.audit(%L, ''probe.candidate'', ''invitations'', %L, ''{}'', %L, ''system'')', pg_temp.id('A'), pg_temp.id('a1'), pg_temp.id('A1'))), 'OK 1', 'audit: the seven-argument calls still resolve');
select is((select string_agg(actor_kind || ':' || coalesce(candidate_id::text, 'null'), ' ' order by actor_kind::text) from public.audit_log where action = 'probe.candidate'), 'candidate:5c000000-0000-4000-8000-000000000001 system:null', 'audit: the candidate id is stored, or null');

-- ===== consent_grant_exp: a drive row without a window raises (§4.3, DB-SR-3) =====
-- The guards never leave a scheduled-mode invitation without its slot, so this takes them off (last: rolled back with all).
select pg_temp.op();
set constraints all immediate;
alter table public.invitations disable trigger user;
update public.invitations set slot_id = null where id = pg_temp.id('w2');
select is(pg_temp.val(format('select private.consent_grant_exp(%L, %L)::text', pg_temp.id('A'), pg_temp.id('w2'))), '42501 TRACE_GUARD: the invitation has no start window', 'DB-SR-3: a scheduled-mode invitation without a slot has no grant');
