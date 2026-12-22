-- ===== M3b fixtures (specs/m3b-candidate-experience.md). Synthetic only. =====
-- cready(key, version key, consent): a D1-style invitation whose candidate gave the code and the adult answer and, unless
-- asked otherwise, the consent, each on the candidate's own path (so the consent mints the session id). Records <key>.
create function pg_temp.cready(p_key text, p_tv text, p_consent boolean default true) returns void language plpgsql as $f$
begin
  perform pg_temp.d1inv(p_key, p_tv);
  perform pg_temp.agree(p_key, p_consent);
end
$f$;
-- agree(key, consent): the same three steps for an invitation that exists (a drive invitation).
create function pg_temp.agree(p_key text, p_consent boolean default true) returns void language plpgsql as $f$
declare v_r text;
begin
  perform pg_temp.otp(p_key);
  v_r := pg_temp.cage(p_key, true);
  if p_consent then
    v_r := v_r || ' ' || pg_temp.cconsent(p_key);
  end if;
  if v_r not in ('OK 1', 'OK 1 OK 1') then
    raise exception 'agree(%): %', p_key, v_r;
  end if;
end
$f$;
-- c(key, sql, typ, changes): one statement as trace_candidate under the invitation's own claims; d(...) the same with the
-- grants and policies out of the way (dtry). a(persona, sql): one statement as an org user, or as a trace_* role bound to
-- org A. Each ends on the operator path.
create function pg_temp.c(p_key text, p_sql text, p_typ text default 'lobby', p_over jsonb default '{}') returns text
language plpgsql as $f$
declare v text;
begin
  perform pg_temp.cl(p_key, p_typ, p_over);
  v := pg_temp.try(p_sql);
  perform pg_temp.op();
  return v;
end
$f$;
create function pg_temp.d(p_key text, p_sql text, p_typ text default 'lobby', p_over jsonb default '{}') returns text
language plpgsql as $f$
declare v text;
begin
  perform pg_temp.cl(p_key, p_typ, p_over);
  v := pg_temp.dtry(p_sql);
  perform pg_temp.op();
  return v;
end
$f$;
create function pg_temp.who(p_who text) returns void language plpgsql as $f$
begin
  perform pg_temp.op();
  if p_who = 'trace_api' then
    perform pg_temp.api(pg_temp.id('A'));
  elsif p_who in ('anon', 'service_role') then
    perform set_config('role', p_who, true);
  elsif p_who = 'trace_candidate' then
    perform pg_temp.clraw('');
  elsif p_who like 'trace\_%' then
    perform pg_temp.w(p_who, pg_temp.id('A'));
  elsif p_who = 'cv' then
    perform pg_temp.u('hm');
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-000000000012", "aal": "aal1", "amr": [{"method": "otp", "timestamp": 1760000000}], "role": "authenticated"}', true);
  elsif p_who = 'staff' then
    perform pg_temp.u('hm');
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-000000000013", "aal": "aal2", "amr": [{"method": "totp", "timestamp": 1760000000}], "role": "authenticated"}', true);
  elsif p_who <> 'op' then
    perform pg_temp.u(p_who);
  end if;
end
$f$;
create function pg_temp.a(p_who text, p_sql text) returns text language plpgsql as $f$
declare v text;
begin
  perform pg_temp.who(p_who);
  v := pg_temp.try(p_sql);
  perform pg_temp.op();
  return v;
end
$f$;
create function pg_temp.av(p_who text, p_sql text) returns text language plpgsql as $f$
declare v text;
begin
  perform pg_temp.who(p_who);
  v := pg_temp.val(p_sql);
  perform pg_temp.op();
  return v;
end
$f$;
-- each(personas, sql): persona:result for every persona, the permission errors shortened to "denied".
create function pg_temp.each(p_who text[], p_sql text) returns text language sql as $f$
  select string_agg(w || ':' || regexp_replace(pg_temp.a(w, p_sql), '^42501 permission denied.*$', 'denied'), ' ' order by n)
  from unnest(p_who) with ordinality as t(w, n)
$f$;
-- A client viewer (a hiring manager fenced to one client workspace: the role list has no separate label) and a Trace staff
-- member who holds a support grant on org A and no membership.
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-000000000012', 'authenticated', 'authenticated', 'p-client-viewer@example.test'),
  ('00000000-0000-4000-8000-000000000013', 'authenticated', 'authenticated', 'p-staff@example.test');
insert into public.memberships (org_id, user_id, roles, workspace_id, display_name, status) values
  (pg_temp.id('A'), '00000000-0000-4000-8000-000000000012', '{hiring_manager}', pg_temp.id('A2'), 'Persona Client Viewer', 'active');
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-000000000014', 'authenticated', 'authenticated', 'p-staff-two@example.test');
insert into public.orgs (id, kind, name, slug) values ('a1000000-0000-4000-8000-000000000009', 'trace_internal', 'Trace', 'trace-m3b-test');
insert into public.platform_staff (user_id, org_id, capabilities) values
  ('00000000-0000-4000-8000-000000000013', 'a1000000-0000-4000-8000-000000000009', '{support_read}'),
  ('00000000-0000-4000-8000-000000000014', 'a1000000-0000-4000-8000-000000000009', '{support_read}');
select private.grant_staff_access(pg_temp.id('A'), '00000000-0000-4000-8000-000000000013', '00000000-0000-4000-8000-000000000014',
  'TICKET-1', 'support_read', now() + interval '1 hour', gen_random_uuid());
-- policies(table): name:command:roles of every policy of a table; privs(table, role): its table and column privileges.
create function pg_temp.policies(p_table text) returns text language sql stable as $f$
  select string_agg(p.polname || ':' || p.polcmd::text || ':' || (select string_agg(r.rolname, '+') from pg_catalog.pg_roles as r
    where r.oid = any (p.polroles)), ' ' order by p.polname)
  from pg_catalog.pg_policy as p where p.polrelid = p_table::regclass
$f$;
create function pg_temp.privs(p_table text, p_role text) returns text language sql stable as $f$
  select string_agg(p.priv || '(' || cols || ')', ' ' order by p.priv)
  from unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) as p(priv)
  cross join lateral (select string_agg(a.attname, ',' order by a.attname) as cols from pg_catalog.pg_attribute as a
    where a.attrelid = p_table::regclass and a.attnum > 0 and not a.attisdropped
      and has_column_privilege(p_role, a.attrelid, a.attnum, p.priv)) as x
  where cols is not null
$f$;
-- decl(key, changes): the accommodations INSERT of an invitation as the gateway sends it; xt(key, percent, choice, changes):
-- its extra-time request. Read on the operator path, run by c() or d() under the claims.
create function pg_temp.ins(p_table text, p_cols jsonb) returns text language sql as $f$
  select format('insert into %s (%s) values (%s)', p_table, string_agg(quote_ident(e.key), ', ' order by e.key),
    string_agg(quote_nullable(e.value), ', ' order by e.key))
  from jsonb_each_text(p_cols) as e
$f$;
create function pg_temp.decl(p_key text, p_over jsonb default '{}') returns text language sql as $f$
  select pg_temp.ins('public.accommodations', jsonb_build_object('org_id', i.org_id, 'invitation_id', i.id,
    'payload_ct', pg_temp.ct('acc-' || p_key), 'key_version', 1, 'declaration_id', md5('decl-' || p_key)::uuid,
    'kinds_count', 2) || p_over)
  from public.invitations as i where i.id = pg_temp.id(p_key)
$f$;
create function pg_temp.xt(p_key text, p_pct int, p_choice text, p_over jsonb default '{}') returns text language sql as $f$
  select pg_temp.ins('public.extra_time_requests', jsonb_build_object('org_id', i.org_id, 'invitation_id', i.id,
    'requested_pct', p_pct, 'choice', p_choice) || p_over)
  from public.invitations as i where i.id = pg_temp.id(p_key)
$f$;
-- ask(key, percent): a pending request of that invitation. rid(key): its id. older(key, interval): moves the request's own
-- times back (the guard sets now(), so the operator turns it off for the one statement).
create function pg_temp.ask(p_key text, p_pct int default 50) returns void language plpgsql as $f$
declare v_r text;
begin
  v_r := pg_temp.c(p_key, pg_temp.xt(p_key, p_pct, 'ask'));
  if v_r <> 'OK 1' then
    raise exception 'ask(%): %', p_key, v_r;
  end if;
end
$f$;
create function pg_temp.rid(p_key text) returns uuid language sql stable security definer as $f$
  select r.id from public.extra_time_requests as r where r.invitation_id = pg_temp.id(p_key)
$f$;
create function pg_temp.older(p_key text, p_by interval) returns void language plpgsql as $f$
begin
  perform pg_temp.op();
  alter table public.extra_time_requests disable trigger extra_time_requests_guard;
  update public.extra_time_requests as r
  set requested_at = r.requested_at - p_by, decision_due_at = r.decision_due_at - p_by where r.id = pg_temp.rid(p_key);
  alter table public.extra_time_requests enable always trigger extra_time_requests_guard;
end
$f$;
-- xr(key): the request as one line (VOLATILE, so it sees what the same statement just did; opv(sql) is the same for any
-- one value). sla(limit), rem(limit): the two job functions as trace_worker, how many rows they gave.
create function pg_temp.xr(p_key text) returns text language sql volatile security definer as $f$
  select concat_ws('|', r.status, r.choice, r.requested_pct, r.policy_max_pct, coalesce(r.granted_pct::text, '-'),
    coalesce(r.decided_by_kind, '-'), coalesce(r.decided_by::text, '-'), r.decided_at is not null)
  from public.extra_time_requests as r where r.invitation_id = pg_temp.id(p_key)
$f$;
create function pg_temp.opv(p_sql text) returns text language sql volatile as $f$ select pg_temp.av('op', p_sql) $f$;
create function pg_temp.sla(p_limit int default 100) returns text language sql as $f$
  select pg_temp.av('trace_worker', format('select count(*)::text from private.extra_time_sla(%s)', coalesce(p_limit::text, 'null')))
$f$;
create function pg_temp.rem(p_limit int default 100) returns text language sql as $f$
  select pg_temp.av('trace_worker', format('select coalesce(string_agg(split_part(r.email, ''@'', 1), '' '' order by split_part(r.email, ''@'', 1) collate "C"), ''none'') from private.extra_time_reminders(%s) as r', p_limit))
$f$;
-- pin2(on): new test versions pin notice v2 (as they will once stream D2 lands) or v1 again (W0-2).
create function pg_temp.pin2(p_on boolean) returns void language plpgsql as $f$
begin
  execute replace(pg_get_functiondef('private.test_versions_ruleset_seed()'::regprocedure),
    case when p_on then 'n.version = 1' else 'n.version = 2' end, case when p_on then 'n.version = 2' else 'n.version = 1' end);
end
$f$;
-- wcons(key) and wreq(key): the withdrawal's two INSERTs. notice(key, language): the changes to csql() for that language.
create function pg_temp.wcons(p_key text, p_over jsonb default '{}') returns text language sql as $f$
  select pg_temp.ins('public.consents', jsonb_build_object('org_id', i.org_id, 'invitation_id', i.id, 'event', 'withdrawn') || p_over)
  from public.invitations as i where i.id = pg_temp.id(p_key)
$f$;
create function pg_temp.wreq(p_key text, p_over jsonb default '{}') returns text language sql as $f$
  select pg_temp.ins('public.withdrawal_requests', jsonb_build_object('org_id', i.org_id, 'invitation_id', i.id) || p_over)
  from public.invitations as i where i.id = pg_temp.id(p_key)
$f$;
create function pg_temp.notice(p_key text, p_lang text) returns jsonb language sql as $f$
  select jsonb_build_object('language', p_lang, 'notice_version_id', h.id)
  from public.invitations as i
  join public.test_versions as v on v.id = i.test_version_id
  join public.notice_versions as n on n.id = v.notice_version_id
  join public.notice_versions as h on h.org_id = n.org_id and h.notice_key = n.notice_key and h.version = n.version and h.language = p_lang
  where i.id = pg_temp.id(p_key)
$f$;
-- mw(key, sql): one statement as trace_worker of the invitation's org. wd(key): its session becomes withdrawn, as the
-- final mirror writes it.
create function pg_temp.mw(p_key text, p_sql text) returns text language plpgsql as $f$
declare v_org uuid := pg_temp.sorg(p_key); v text;
begin
  perform pg_temp.w('trace_worker', v_org);
  v := pg_temp.try(p_sql);
  perform pg_temp.op();
  return v;
end
$f$;
create function pg_temp.wd(p_key text) returns text language sql as $f$
  select pg_temp.supd(p_key, jsonb_build_object('state', 'withdrawn', 'withdrawn_at', '2026-10-14 10:05:00+00', 'mirror_seq', 9))
$f$;
grant execute on function pg_temp.rid(text) to public;
