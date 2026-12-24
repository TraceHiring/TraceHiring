-- rls_m3a_gateway (spec specs/m3a-session-authority.md revision 3: §12 row rls_m3a_gateway; §1.4 A-16 to A-18, A-26; §1.6 DB-3, DB-9 to DB-12; §1.7 DB2-3, DB2-5; §4.2 to §4.6; AT-M3a-17, AT-M3a-18, AT-M3a-21, AT-M3a-23; lead ruling L7; rules 4, 5, 9). RED first: written from the spec before migration M3a-b. Synthetic data.
begin;
-- M3b: notice version 2 needs the employer's grievance contact (B-31). Every org of this file has one; rolled back with the rest.
alter table public.org_policies alter column grievance_contact set default 'grievance@example.test';
-- ===== The candidate's own writes (B-30, DB-12): the age answer and the consent, as trace_candidate under the claims of
-- that invitation, as the candidate gateway writes them. Every helper puts the caller's role and settings back. =====
grant trace_candidate to postgres with inherit false, set true;
create function pg_temp.cand_write(p_inv uuid, p_sql text) returns void language plpgsql as $f$
declare
  v_role text := current_setting('role');
  v_claims text := coalesce(current_setting('request.jwt.claims', true), '');
  v_mine text;
begin
  perform set_config('role', 'none', true);
  select jsonb_build_object('sub', i.candidate_id, 'org_id', i.org_id, 'invitation_id', i.id, 'candidate_id', i.candidate_id,
    'typ', 'lobby')::text into v_mine from public.invitations as i where i.id = p_inv;
  if v_mine is null then
    raise exception 'unknown invitation %', p_inv;
  end if;
  perform set_config('request.jwt.claims', v_mine, true);
  perform set_config('role', 'trace_candidate', true);
  execute p_sql;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', v_claims, true);
  perform set_config('role', v_role, true);
end
$f$;
-- link_over(invitation): its link or its slot has ended, so the candidate's path refuses it (DB-S-4). fixture_adult = the 18+
-- answer of such an invitation, a test-only fallback like the two below.
create function pg_temp.link_over(p_inv uuid) returns boolean language plpgsql as $f$
declare v_role text := current_setting('role'); v boolean;
begin
  perform set_config('role', 'none', true);
  select now() >= i.expires_at or coalesce(private.consent_grant_exp(i.org_id, i.id) <= now(), false) into v
  from public.invitations as i where i.id = p_inv;
  perform set_config('role', v_role, true);
  return v;
end
$f$;
create function pg_temp.fixture_adult(p_inv uuid) returns void language plpgsql as $f$
declare v_role text := current_setting('role');
begin
  perform set_config('role', 'none', true);
  alter table public.invitations disable trigger invitations_guard;
  update public.invitations set adult_self_declared = true where id = p_inv;
  alter table public.invitations enable always trigger invitations_guard;
  perform set_config('role', v_role, true);
end
$f$;
create function pg_temp.cand_adult(p_answer boolean, variadic p_inv uuid[]) returns void language plpgsql as $f$
declare v_inv uuid;
begin
  foreach v_inv in array p_inv loop
    if pg_temp.link_over(v_inv) then
      if p_answer is not true then
        raise exception 'cand_adult: the link of % is over, and the fallback only writes yes (rule 9)', v_inv;
      end if;
      perform pg_temp.fixture_adult(v_inv);
    else
      perform pg_temp.cand_write(v_inv, format('update public.invitations set adult_self_declared = %L where id = %L', p_answer, v_inv));
    end if;
  end loop;
end
$f$;
-- Test-only fallbacks, for a state the candidate's path cannot make: fixture_session = a session id the test chose, one
-- with an expiry it chose, or none (a consent from before M3a); fixture_consent = a consent whose link or slot is over.
-- Each turns off the one guard for its one statement.
create function pg_temp.fixture_session(p_inv uuid, p_sid uuid, p_exp timestamptz default now() + interval '16200 seconds')
returns void language plpgsql as $f$
declare v_role text := current_setting('role');
begin
  perform set_config('role', 'none', true);
  alter table public.invitations disable trigger invitations_guard;
  update public.invitations set session_id = p_sid, session_grant_exp = case when p_sid is not null then p_exp end where id = p_inv;
  alter table public.invitations enable always trigger invitations_guard;
  perform set_config('role', v_role, true);
end
$f$;
create function pg_temp.fixture_consent(p_id uuid, p_inv uuid, p_sha text) returns void language plpgsql as $f$
declare v_role text := current_setting('role');
begin
  perform set_config('role', 'none', true);
  alter table public.consents disable trigger consents_guard;
  insert into public.consents (id, org_id, workspace_id, test_id, invitation_id, test_version_id, ruleset_version_id,
      notice_version_id, rendered_sha256, language, event, org_policies_version, renderer, occurred_at)
    select p_id, i.org_id, i.workspace_id, i.test_id, i.id, i.test_version_id, v.ruleset_version_id, v.notice_version_id, p_sha,
      'en', 'granted', p.version, 'notice-v1', now()
    from public.invitations as i
    join public.test_versions as v on v.org_id = i.org_id and v.id = i.test_version_id
    join public.org_policies as p on p.org_id = i.org_id
    where i.id = p_inv;
  alter table public.consents enable always trigger consents_guard;
  perform set_config('role', v_role, true);
end
$f$;
-- cand_consent(consent id, invitation, hash): the consent with the pinned English notice; it mints the session id.
create function pg_temp.cand_consent(p_id uuid, p_inv uuid, p_sha text default repeat('d', 64)) returns void
language plpgsql as $f$
declare v_role text := current_setting('role'); v_sql text;
begin
  perform set_config('role', 'none', true);
  select format('insert into public.consents (id, org_id, invitation_id, test_version_id, ruleset_version_id, notice_version_id,
      rendered_sha256, language, event) values (%L, %L, %L, %L, %L, %L, %L, ''en'', ''granted'')', p_id, i.org_id, i.id,
      i.test_version_id, v.ruleset_version_id, v.notice_version_id, p_sha)
    into v_sql
  from public.invitations as i join public.test_versions as v on v.org_id = i.org_id and v.id = i.test_version_id
  where i.id = p_inv;
  perform set_config('role', v_role, true);
  if pg_temp.link_over(p_inv) then
    perform pg_temp.fixture_consent(p_id, p_inv, p_sha);
    perform pg_temp.fixture_session(p_inv, gen_random_uuid());
  else
    perform pg_temp.cand_write(p_inv, v_sql);
  end if;
end
$f$;
grant execute on function pg_temp.link_over(uuid), pg_temp.fixture_adult(uuid), pg_temp.cand_write(uuid, text), pg_temp.cand_adult(boolean, uuid[]),
  pg_temp.fixture_session(uuid, uuid, timestamptz), pg_temp.fixture_consent(uuid, uuid, text),
  pg_temp.cand_consent(uuid, uuid, text) to public;
-- Helpers live in pg_temp (rolled back with the transaction). try() runs one statement as the current role and returns
-- 'OK <rows>' or '<sqlstate> <message>', so a denial is an assertion, not an abort.
create function pg_temp.try(p_sql text) returns text language plpgsql as $f$
declare n bigint;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return 'OK ' || n;
exception when others then
  return sqlstate || ' ' || sqlerrm;
end
$f$;
grant execute on function pg_temp.try(text) to public;
-- For the rules behind the grants B-30 took away. cand_try(invitation, sql) = try() on the candidate's own path.
-- past_grants(sql) = try() with the caller's role setting but without grants and RLS, as a SECURITY DEFINER function with a
-- bug would write: only the guards and the CHECKs answer.
create function pg_temp.cand_try(p_inv uuid, p_sql text) returns text language plpgsql as $f$
declare v_r text;
begin
  perform pg_temp.cand_write(p_inv, format('select set_config(''pgtap.r'', pg_temp.try(%L), true)', p_sql));
  v_r := current_setting('pgtap.r');
  return v_r;
end
$f$;
create function pg_temp.past_grants(p_sql text) returns text language plpgsql security definer as $f$
declare n bigint;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return 'OK ' || n;
exception when others then
  return sqlstate || ' ' || sqlerrm;
end
$f$;
grant execute on function pg_temp.cand_try(uuid, text), pg_temp.past_grants(text) to public;
-- keys() lists the top-level keys of an audit details object, sorted and comma-joined.
create function pg_temp.keys(p_details jsonb) returns text language sql as $f$
  select coalesce(string_agg(k, ',' order by k), '') from jsonb_object_keys(p_details) as k
$f$;
grant execute on function pg_temp.keys(jsonb) to public;
-- id(name): a fixture id recorded by the fixture helpers below (readable by every role in this transaction).
create table pg_temp.ids (k text primary key, v uuid not null);
grant select on pg_temp.ids to public;
create function pg_temp.id(p_k text) returns uuid language sql stable as $f$
  select v from pg_temp.ids where k = p_k
$f$;
grant execute on function pg_temp.id(text) to public;
-- Persona switching. u(name) = an org user (role authenticated plus JWT claims); w(role, org) = a worker role bound to a
-- job org; api(org) = trace_api bound to an api org; op() = the operator path (postgres, no role, no claims).
create function pg_temp.u(p_who text) returns void language plpgsql as $f$
declare v_sub text; v_amr text;
begin
  select x.sub, x.amr into v_sub, v_amr from (values
    ('owner', '00000000-0000-4000-8000-000000000001', 'aal2'),
    ('admin', '00000000-0000-4000-8000-000000000003', 'aal2'),
    ('admin_aal1', '00000000-0000-4000-8000-000000000004', 'otp'),
    ('recruiter', '00000000-0000-4000-8000-000000000005', 'otp'),
    ('recruiter_pw', '00000000-0000-4000-8000-000000000006', 'pw'),
    ('reviewer', '00000000-0000-4000-8000-000000000007', 'aal2'),
    ('reviewer_aal1', '00000000-0000-4000-8000-000000000007', 'otp'),
    ('hm', '00000000-0000-4000-8000-000000000008', 'otp'),
    ('ws_recruiter', '00000000-0000-4000-8000-000000000009', 'otp'),
    ('ws_reviewer', '00000000-0000-4000-8000-00000000000a', 'aal2'),
    ('b_admin', '00000000-0000-4000-8000-00000000000e', 'aal2'),
    ('outsider', '00000000-0000-4000-8000-000000000011', 'otp'),
    ('lib_author', '00000000-0000-4000-8000-000000000020', 'aal2'),
    ('lib_expert', '00000000-0000-4000-8000-000000000021', 'aal2'),
    ('pure_owner', '00000000-0000-4000-8000-000000000030', 'aal2'),
    ('invitee', '00000000-0000-4000-8000-000000000031', 'otp')
  ) as x(who, sub, amr) where x.who = p_who;
  if v_sub is null then
    raise exception 'unknown persona %', p_who;
  end if;
  perform set_config('role', 'authenticated', true);
  perform set_config('trace.job_org_id', '', true);
  perform set_config('trace.api_org_id', '', true);
  perform set_config('request.jwt.claims', case v_amr
    when 'aal2' then '{"sub": "' || v_sub || '", "aal": "aal2", "amr": [{"method": "otp", "timestamp": 1760000000}, {"method": "totp", "timestamp": 1760000100}], "role": "authenticated"}'
    when 'pw' then '{"sub": "' || v_sub || '", "aal": "aal1", "amr": [{"method": "password", "timestamp": 1760000000}], "role": "authenticated"}'
    else '{"sub": "' || v_sub || '", "aal": "aal1", "amr": [{"method": "otp", "timestamp": 1760000000}], "role": "authenticated"}'
  end, true);
end
$f$;
grant execute on function pg_temp.u(text) to public;
create function pg_temp.op() returns void language plpgsql as $f$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('trace.job_org_id', '', true);
  perform set_config('trace.api_org_id', '', true);
end
$f$;
grant execute on function pg_temp.op() to public;
create function pg_temp.w(p_role text, p_org uuid) returns void language plpgsql as $f$
begin
  perform pg_temp.op();
  perform set_config('role', p_role, true);
  perform set_config('trace.job_org_id', coalesce(p_org::text, ''), true);
end
$f$;
grant execute on function pg_temp.w(text, uuid) to public;
create function pg_temp.api(p_org uuid) returns void language plpgsql as $f$
begin
  perform pg_temp.op();
  perform set_config('role', 'trace_api', true);
  perform set_config('trace.api_org_id', coalesce(p_org::text, ''), true);
end
$f$;
grant execute on function pg_temp.api(uuid) to public;
grant trace_worker to postgres with inherit false, set true;
grant trace_quality_worker to postgres with inherit false, set true;
grant trace_integrity_worker to postgres with inherit false, set true;
grant trace_api to postgres with inherit false, set true;
grant trace_candidate to postgres with inherit false, set true;
grant trace_authoring_worker to postgres with inherit false, set true;
grant trace_admin_worker to postgres with inherit false, set true;
grant trace_messaging_worker to postgres with inherit false, set true;
grant usage on schema extensions to authenticated, anon, service_role, trace_worker, trace_quality_worker,
  trace_integrity_worker, trace_api, trace_candidate, trace_authoring_worker, trace_admin_worker, trace_messaging_worker;

-- Personas (synthetic, p-<persona>@example.test), orgs A and B (customers) and the library org of migration M1-a.
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'p-owner-admin@example.test'),
  ('00000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'p-admin@example.test'),
  ('00000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'p-admin-aal1@example.test'),
  ('00000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'p-recruiter-otp@example.test'),
  ('00000000-0000-4000-8000-000000000006', 'authenticated', 'authenticated', 'p-recruiter-pw@example.test'),
  ('00000000-0000-4000-8000-000000000007', 'authenticated', 'authenticated', 'p-reviewer@example.test'),
  ('00000000-0000-4000-8000-000000000008', 'authenticated', 'authenticated', 'p-hm@example.test'),
  ('00000000-0000-4000-8000-000000000009', 'authenticated', 'authenticated', 'p-ws-recruiter@example.test'),
  ('00000000-0000-4000-8000-00000000000a', 'authenticated', 'authenticated', 'p-ws-reviewer@example.test'),
  ('00000000-0000-4000-8000-00000000000e', 'authenticated', 'authenticated', 'p-b-admin@example.test'),
  ('00000000-0000-4000-8000-000000000011', 'authenticated', 'authenticated', 'p-outsider@example.test'),
  ('00000000-0000-4000-8000-000000000020', 'authenticated', 'authenticated', 'p-lib-author@example.test'),
  ('00000000-0000-4000-8000-000000000021', 'authenticated', 'authenticated', 'p-lib-expert@example.test');
insert into public.orgs (id, kind, name, slug) values
  ('a1000000-0000-4000-8000-000000000001', 'customer', 'Org A', 'org-a-m1-test'),
  ('a1000000-0000-4000-8000-000000000003', 'customer', 'Org B', 'org-b-m1-test');
insert into public.workspaces (id, org_id, name, kind, is_default) values
  ('b1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'Default', 'default', true),
  ('b1000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'Client A2', 'client', false),
  ('b1000000-0000-4000-8000-000000000004', 'a1000000-0000-4000-8000-000000000003', 'Default', 'default', true);
insert into pg_temp.ids values
  ('A', 'a1000000-0000-4000-8000-000000000001'), ('B', 'a1000000-0000-4000-8000-000000000003'),
  ('A1', 'b1000000-0000-4000-8000-000000000001'), ('A2', 'b1000000-0000-4000-8000-000000000002'),
  ('BW', 'b1000000-0000-4000-8000-000000000004'),
  ('L', (select id from public.orgs where kind = 'trace_library')),
  ('LW', (select w.id from public.workspaces as w join public.orgs as o on o.id = w.org_id
          where o.kind = 'trace_library' and w.is_default)),
  ('owner', '00000000-0000-4000-8000-000000000001'), ('admin', '00000000-0000-4000-8000-000000000003'),
  ('recruiter', '00000000-0000-4000-8000-000000000005'), ('reviewer', '00000000-0000-4000-8000-000000000007'),
  ('ws_recruiter', '00000000-0000-4000-8000-000000000009'), ('b_admin', '00000000-0000-4000-8000-00000000000e'),
  ('lib_author', '00000000-0000-4000-8000-000000000020'), ('lib_expert', '00000000-0000-4000-8000-000000000021');
insert into public.memberships (org_id, user_id, roles, workspace_id, display_name, status) values
  (pg_temp.id('A'), pg_temp.id('owner'), '{org_owner,admin}', null, 'Persona Owner Admin', 'active'),
  (pg_temp.id('A'), pg_temp.id('admin'), '{admin}', null, 'Persona Admin', 'active'),
  (pg_temp.id('A'), '00000000-0000-4000-8000-000000000004', '{admin}', null, 'Persona Admin Aal1', 'active'),
  (pg_temp.id('A'), pg_temp.id('recruiter'), '{recruiter}', null, 'Persona Recruiter', 'active'),
  (pg_temp.id('A'), '00000000-0000-4000-8000-000000000006', '{recruiter}', null, 'Persona Recruiter Pw', 'active'),
  (pg_temp.id('A'), pg_temp.id('reviewer'), '{reviewer}', null, 'Persona Reviewer', 'active'),
  (pg_temp.id('A'), '00000000-0000-4000-8000-000000000008', '{hiring_manager}', null, 'Persona Hm', 'active'),
  (pg_temp.id('A'), pg_temp.id('ws_recruiter'), '{recruiter}', pg_temp.id('A2'), 'Persona Ws Recruiter', 'active'),
  (pg_temp.id('A'), '00000000-0000-4000-8000-00000000000a', '{reviewer}', pg_temp.id('A2'), 'Persona Ws Reviewer', 'active'),
  (pg_temp.id('B'), pg_temp.id('b_admin'), '{org_owner,admin}', null, 'Persona B Admin', 'active'),
  (pg_temp.id('L'), pg_temp.id('lib_author'), '{org_owner,admin,recruiter}', null, 'Persona Lib Author', 'active'),
  (pg_temp.id('L'), pg_temp.id('lib_expert'), '{reviewer}', null, 'Persona Lib Expert', 'active');

-- bank(key, org, workspace, format, skill, difficulty, status): a bank item and its version on the operator path, an
-- answer key for MCQ, then the transitions up to the asked status (approver = the org's owner, or the library expert).
-- Records ids <key> (version) and <key>_item.
create function pg_temp.bank(p_key text, p_org uuid, p_ws uuid, p_format text, p_skill text, p_diff numeric,
  p_status text) returns uuid language plpgsql as $f$
declare v_item uuid; v_ver uuid; v_lib boolean := p_org = pg_temp.id('L');
begin
  insert into public.items (org_id, workspace_id, format, skill_key, created_by)
    values (p_org, p_ws, p_format::public.section_format, p_skill,
      case when v_lib then pg_temp.id('lib_author') else pg_temp.id('owner') end)
    returning id into v_item;
  insert into public.item_versions (org_id, item_id, format, stem, options, rubric_version_id, skill_key, difficulty,
      content_sha256, created_by)
    values (p_org, v_item, p_format::public.section_format, '[synthetic] Bank item ' || p_key,
      case when p_format = 'mcq' then '[{"id": "o1", "text": "One"}, {"id": "o2", "text": "Two"}]'::jsonb end,
      case when p_format = 'written' then (select r.id from public.rubric_versions as r
                                           where r.org_id = p_org and r.rubric_key = 'default') end,
      p_skill, p_diff, repeat('c', 64),
      case when v_lib then pg_temp.id('lib_author') else pg_temp.id('owner') end)
    returning id into v_ver;
  if p_format = 'mcq' then
    insert into public.item_answer_keys (org_id, item_version_id, format, key) values (p_org, v_ver, 'mcq', '{"option_id": "o1"}');
  end if;
  if p_status in ('in_review', 'approved', 'retired', 'not_approved') then
    update public.item_versions set status = 'in_review' where id = v_ver;
  end if;
  if p_status = 'not_approved' then
    update public.item_versions set status = 'not_approved' where id = v_ver;
  end if;
  if p_status in ('approved', 'retired') then
    update public.item_versions set status = 'approved',
      approved_by = case when v_lib then pg_temp.id('lib_expert') when p_org = pg_temp.id('B') then pg_temp.id('b_admin')
                         else pg_temp.id('owner') end,
      reviewed_by = case when v_lib then pg_temp.id('lib_expert') end,
      key_reviewed_by = case when v_lib then pg_temp.id('lib_expert') end
    where id = v_ver;
  end if;
  if p_status = 'retired' then
    update public.item_versions set status = 'retired' where id = v_ver;
  end if;
  insert into pg_temp.ids values (p_key, v_ver), (p_key || '_item', v_item);
  return v_ver;
end
$f$;

-- tv(key, org, workspace): a test and its draft version 1 on the operator path (the D1 seed trigger adds the draft
-- ruleset and pins the notice). Records <key> (version) and <key>_test.
create function pg_temp.tv(p_key text, p_org uuid, p_ws uuid) returns uuid language plpgsql as $f$
declare v_test uuid; v_tv uuid;
begin
  insert into public.tests (org_id, workspace_id, name) values (p_org, p_ws, 'Test ' || p_key) returning id into v_test;
  insert into public.test_versions (org_id, test_id, total_time_seconds, quality_cutoff)
    values (p_org, v_test, 1800, 40) returning id into v_tv;
  insert into pg_temp.ids values (p_key, v_tv), (p_key || '_test', v_test);
  return v_tv;
end
$f$;
-- sec(key, version key, position, format, pool, draw, weight): a section of a draft version on the operator path, with
-- package-v2 navigation (written sections forward-only, with the Standard preset's paste rule allowed_logged, DB-M1-1).
-- A null pool makes an inline section. Records <key>.
create function pg_temp.sec(p_key text, p_tv text, p_pos int, p_format text, p_pool uuid, p_draw int, p_weight numeric)
returns uuid language plpgsql as $f$
declare v_id uuid;
begin
  insert into public.sections (org_id, test_version_id, position, name, format, weight, pool_id, draw_count, navigation,
      paste_rule)
    select v.org_id, v.id, p_pos, 'Section ' || p_key, p_format::public.section_format, p_weight, p_pool, p_draw,
      case when p_format = 'written' then 'forward_only' else 'free' end,
      case when p_format = 'written' then 'allowed_logged' end
    from public.test_versions as v where v.id = pg_temp.id(p_tv)
    returning id into v_id;
  insert into pg_temp.ids values (p_key, v_id);
  return v_id;
end
$f$;
-- inline(key, section key): an inline MCQ item of a draft section and its key, on the operator path. Records <key>.
create function pg_temp.inline(p_key text, p_sec text) returns uuid language plpgsql as $f$
declare v_id uuid; v_org uuid; v_pos int;
begin
  select s.org_id into v_org from public.sections as s where s.id = pg_temp.id(p_sec);
  select coalesce(max(i.position), 0) + 1 into v_pos from public.item_versions as i where i.section_id = pg_temp.id(p_sec);
  insert into public.item_versions (org_id, section_id, format, position, stem, options, content_sha256)
    values (v_org, pg_temp.id(p_sec), 'mcq', v_pos, '[synthetic] Inline ' || p_key,
      '[{"id": "o1", "text": "One"}, {"id": "o2", "text": "Two"}]', repeat('c', 64))
    returning id into v_id;
  insert into public.item_answer_keys (org_id, item_version_id, format, key) values (v_org, v_id, 'mcq', '{"option_id": "o1"}');
  insert into pg_temp.ids values (p_key, v_id);
  return v_id;
end
$f$;
-- preset(version key, preset): the version's draft ruleset gets the preset's settings (the guard derives signal_settings).
create function pg_temp.preset(p_tv text, p_preset text) returns void language plpgsql as $f$
begin
  update public.ruleset_versions as r set preset_key = p_preset,
    settings = (select p.preset_values from public.integrity_presets as p where p.preset_key = p_preset and p.version = 1)
  where r.id = (select v.ruleset_version_id from public.test_versions as v where v.id = pg_temp.id(p_tv));
end
$f$;
-- publish(version key): operator-path publish with a content hash (the publish guard runs in full).
-- live_digest(version key): what the api sends as snapshotDigest (R5-56 d): the rows a package built now would use
-- (approved pool items of pool sections, inline items of inline sections) as @trace/shared snapshotDigest computes
-- it: section:item lines, no exposure (R5-60 a). publish() sends it, so a v2 publish passes the digest check.
create function pg_temp.live_digest(p_tv text) returns text language sql stable as $f$
  select encode(sha256(convert_to(coalesce(string_agg(x.l, E'\n' order by x.l collate "C"), ''), 'UTF8')), 'hex')
  from (
    select s.id::text || ':' || i.id::text as l
    from public.sections as s
    join public.pool_items as pi on pi.org_id = s.org_id and pi.pool_id = s.pool_id
    join public.item_versions as i on i.org_id = pi.org_id and i.id = pi.item_version_id and i.status = 'approved'
    where s.test_version_id = pg_temp.id(p_tv)
    union all
    select s.id::text || ':' || i.id::text
    from public.sections as s
    join public.item_versions as i on i.org_id = s.org_id and i.section_id = s.id
    where s.test_version_id = pg_temp.id(p_tv) and s.pool_id is null
  ) as x
$f$;
grant execute on function pg_temp.live_digest(text) to public;
create function pg_temp.publish(p_tv text) returns void language plpgsql as $f$
declare v_digest text := pg_temp.live_digest(p_tv);
begin
  update public.test_versions set status = 'published', content_sha256 = repeat('b', 64), snapshot_digest = v_digest
    where id = pg_temp.id(p_tv);
end
$f$;
-- session(key, version key, n): one submitted session of a published version through the real roles, in D1's order:
-- the operator inserts the invitation; trace_api sends, verifies, consents and starts; trace_worker mirrors the session.
-- Records <key>.
create function pg_temp.session(p_key text, p_tv text, p_n int) returns uuid language plpgsql as $f$
declare v_org uuid; v_ws uuid; v_test uuid; v_rs uuid; v_nv uuid;
  v_inv uuid := gen_random_uuid(); v_cons uuid := gen_random_uuid(); v_sid uuid := gen_random_uuid();
begin
  perform pg_temp.op();
  select v.org_id, v.workspace_id, v.test_id, v.ruleset_version_id, v.notice_version_id into v_org, v_ws, v_test, v_rs, v_nv
  from public.test_versions as v where v.id = pg_temp.id(p_tv);
  insert into public.invitations (id, org_id, workspace_id, test_id, test_version_id, candidate_label, contact_email,
      link_token_hash, adult_confirmed_by_inviter, status, expires_at)
    values (v_inv, v_org, v_ws, v_test, pg_temp.id(p_tv), 'Candidate 0', 'm1-c' || p_n || '@example.test',
      encode(sha256(convert_to('m1-session-' || p_key, 'UTF8')), 'hex'), true, 'created', '2030-01-01 00:00:00+00');
  perform pg_temp.api(v_org);
  update public.invitations set status = 'sent' where id = v_inv;
  update public.invitations set status = 'otp_verified' where id = v_inv;
  perform pg_temp.cand_adult(true, v_inv);
  perform pg_temp.cand_consent(v_cons, v_inv);
  select i.session_id into v_sid from public.invitations as i where i.id = v_inv;
  update public.invitations set status = 'started', started_at = '2026-10-14 10:00:00+00' where id = v_inv;
  perform pg_temp.w('trace_worker', v_org);
  insert into public.sessions (id, org_id, test_version_id, ruleset_version_id, invitation_id, consent_id, state,
      submit_kind, adult_confirmed_at_start, started_at, server_deadline_at, submitted_at, mirror_seq, receipt_ref)
    values (v_sid, v_org, pg_temp.id(p_tv), v_rs, v_inv, v_cons, 'submitted', 'candidate', true,
      '2026-10-14 10:00:00+00', '2026-10-14 10:31:00+00', '2026-10-14 10:20:00+00', 1,
      'RCPTM' || lpad(p_n::text, 3, '0'));
  update public.invitations set status = 'submitted' where id = v_inv;
  perform pg_temp.op();
  insert into pg_temp.ids values (p_key, v_sid);
  return v_sid;
end
$f$;
-- ai_draft(key, org, workspace): an AI-drafted MCQ bank version left in_review, written the way the drafting job writes
-- it (R5-35): the operator requests a drafting job, the authoring worker (bound to the org) moves it to running and
-- inserts the item, the version naming the job and its answer key. Records <key>, <key>_item and <key>_job.
create function pg_temp.ai_draft(p_key text, p_org uuid, p_ws uuid) returns uuid language plpgsql as $f$
declare v_job uuid; v_item uuid; v_ver uuid;
begin
  perform pg_temp.op();
  insert into public.ai_draft_jobs (org_id, workspace_id, requested_by, format, skill_key, difficulty, count, topic_sha256,
      provider, model_id, prompt_version)
    values (p_org, p_ws, case when p_org = pg_temp.id('B') then pg_temp.id('b_admin') else pg_temp.id('owner') end, 'mcq',
      'verbal', 0.50, 10, repeat('e', 64), 'mock', 'mock-drafter-v1', 'draft-v1')
    returning id into v_job;
  perform pg_temp.w('trace_authoring_worker', p_org);
  update public.ai_draft_jobs set status = 'running' where id = v_job;
  insert into public.items (org_id, workspace_id, format, skill_key) values (p_org, p_ws, 'mcq', 'verbal')
    returning id into v_item;
  insert into public.item_versions (org_id, item_id, format, stem, options, skill_key, difficulty, ai_draft_job_id,
      content_sha256)
    values (p_org, v_item, 'mcq', '[synthetic] AI draft ' || p_key,
      '[{"id": "o1", "text": "One"}, {"id": "o2", "text": "Two"}]', 'verbal', 0.50, v_job, repeat('c', 64))
    returning id into v_ver;
  insert into public.item_answer_keys (org_id, item_version_id, format, key) values (p_org, v_ver, 'mcq', '{"option_id": "o1"}');
  perform pg_temp.op();
  insert into pg_temp.ids values (p_key, v_ver), (p_key || '_item', v_item), (p_key || '_job', v_job);
  return v_ver;
end
$f$;
-- qcard(session key): the session's quality score (meets the cutoff) and public quality card, as the quality worker.
create function pg_temp.qcard(p_sess text) returns void language plpgsql as $f$
declare v_score uuid := gen_random_uuid(); v_tv uuid;
begin
  perform pg_temp.w('trace_quality_worker', pg_temp.id('A'));
  select s.test_version_id into v_tv from public.sessions as s where s.id = pg_temp.id(p_sess);
  insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff,
      scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at)
    values (v_score, pg_temp.id('A'), pg_temp.id(p_sess), v_tv, 80, '[{"position": 1, "weight": 100, "score": 80}]', 40,
      true, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
  insert into public.quality_cards (org_id, session_id, quality_score_id) values (pg_temp.id('A'), pg_temp.id(p_sess), v_score);
  perform pg_temp.op();
end
$f$;
-- flag(session key, rule, family, severity, untrusted): one integrity flag insert as the integrity worker; try()'s result.
create function pg_temp.flag(p_sess text, p_rule text, p_family text, p_severity text, p_untrusted boolean) returns text language plpgsql as $f$
declare v_r text;
begin
  perform pg_temp.w('trace_integrity_worker', pg_temp.id('A'));
  v_r := pg_temp.try(format($s$insert into integrity.flags (org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values (%L, %L, %L, %L, 'T3', %L, %L, false, 1, 1000, 'pending', '{1}')$s$,
    pg_temp.id('A'), pg_temp.id(p_sess), p_rule, p_family, p_severity, p_untrusted));
  perform pg_temp.op();
  return v_r;
end
$f$;

-- ===== M2 fixtures (specs/m2-scheduling-invites.md revision 5). Synthetic only: ciphertexts, hashes and hints are made
-- from fixture keys, never from a real contact. =====
-- h(text): the hex SHA-256 of a fixture string (blind indexes, fingerprints, link hashes). ct(text): a v1 ciphertext shape.
create function pg_temp.h(p_s text) returns text language sql immutable as $f$
  select encode(sha256(convert_to(p_s, 'UTF8')), 'hex')
$f$;
grant execute on function pg_temp.h(text) to public;
create function pg_temp.ct(p_s text) returns text language sql immutable as $f$
  select 'v1.1.' || translate(encode(convert_to(p_s, 'UTF8'), 'base64'), E'+/=\n', '-_')
$f$;
grant execute on function pg_temp.ct(text) to public;
-- pooltv(key, org, workspace, items): a published version drawing 1 item from a pool of <items> approved MCQ items
-- (ratio <items>x; 10 = the drive minimum, R5-10), on the operator path. Records <key>, <key>_test, <key>_pool.
create function pg_temp.pooltv(p_key text, p_org uuid, p_ws uuid, p_items int default 10) returns uuid language plpgsql as $f$
declare v_pool uuid := gen_random_uuid();
begin
  perform pg_temp.op();
  perform pg_temp.bank(p_key || '_i' || n, p_org, p_ws, 'mcq', 'verbal', 0.50, 'approved') from generate_series(1, p_items) as n;
  insert into public.pools (id, org_id, workspace_id, name, format) values (v_pool, p_org, p_ws, 'Pool ' || p_key, 'mcq');
  insert into public.pool_items (org_id, pool_id, item_version_id)
    select p_org, v_pool, pg_temp.id(p_key || '_i' || n) from generate_series(1, p_items) as n;
  perform pg_temp.tv(p_key, p_org, p_ws);
  perform pg_temp.sec(p_key || '_s', p_key, 1, 'mcq', v_pool, 1, 100);
  perform pg_temp.preset(p_key, 'standard');
  perform pg_temp.publish(p_key);
  insert into pg_temp.ids values (p_key || '_pool', v_pool);
  return pg_temp.id(p_key);
end
$f$;
-- drive(key, version key, mode, status): a drive on the version's test, open from a day ago to 30 days ahead, on the
-- operator path (the guard copies the workspace). Records <key>.
create function pg_temp.drive(p_key text, p_tv text, p_mode text, p_status text default 'draft') returns uuid
language plpgsql as $f$
declare v_id uuid;
begin
  perform pg_temp.op();
  insert into public.drives (org_id, test_id, default_test_version_id, name, mode, status, opens_at, deadline_at)
    select v.org_id, v.test_id, v.id, 'Drive ' || p_key, p_mode::public.drive_mode, p_status::public.drive_status,
      now() - interval '1 day', now() + interval '30 days'
    from public.test_versions as v where v.id = pg_temp.id(p_tv)
    returning id into v_id;
  insert into pg_temp.ids values (p_key, v_id);
  return v_id;
end
$f$;
-- slot(key, drive key, hours from now, capacity): an open slot of a drive on the operator path. Records <key>.
create function pg_temp.slot(p_key text, p_drive text, p_hours numeric, p_capacity int) returns uuid
language plpgsql as $f$
declare v_id uuid;
begin
  perform pg_temp.op();
  insert into public.slots (org_id, drive_id, starts_at, capacity)
    select d.org_id, d.id, now() + make_interval(secs => (p_hours * 3600)::double precision), p_capacity
    from public.drives as d where d.id = pg_temp.id(p_drive)
    returning id into v_id;
  insert into pg_temp.ids values (p_key, v_id);
  return v_id;
end
$f$;
-- cand(key, org, workspace, phone key): a candidate and its contact on the operator path; two candidates given the same
-- phone key share a phone blind index. Records <key>.
create function pg_temp.cand(p_key text, p_org uuid, p_ws uuid, p_phone text default null) returns uuid
language plpgsql as $f$
declare v_id uuid;
begin
  perform pg_temp.op();
  insert into public.candidates (org_id, workspace_id, full_name_ct, key_version, contact_fingerprint)
    values (p_org, p_ws, pg_temp.ct('n-' || p_key), 1, pg_temp.h('e-' || p_key))
    returning id into v_id;
  insert into public.candidate_contacts (org_id, candidate_id, workspace_id, email_ct, phone_ct, email_bidx, phone_bidx,
      email_hint, phone_hint, key_version)
    values (p_org, v_id, p_ws, pg_temp.ct('e-' || p_key), case when p_phone is not null then pg_temp.ct('p-' || p_phone) end,
      pg_temp.h('e-' || p_key), case when p_phone is not null then pg_temp.h('p-' || p_phone) end, 'c•••@example.test',
      case when p_phone is not null then '••••1234' end, 1);
  insert into pg_temp.ids values (p_key, v_id);
  return v_id;
end
$f$;
-- dinv(key, drive key, slot key or null, candidate key): a drive invitation on the operator path (the label trigger pins
-- the drive's default version and sets expires_at). Records <key>.
create function pg_temp.dinv(p_key text, p_drive text, p_slot text, p_cand text) returns uuid language plpgsql as $f$
declare v_id uuid;
begin
  perform pg_temp.op();
  insert into public.invitations (org_id, test_id, test_version_id, drive_id, slot_id, candidate_ref_id, link_token_hash,
      adult_confirmed_by_inviter, expires_at)
    select d.org_id, d.test_id, d.default_test_version_id, d.id, pg_temp.id(p_slot), pg_temp.id(p_cand),
      pg_temp.h('l-' || p_key), true, now() + interval '1 day'
    from public.drives as d where d.id = pg_temp.id(p_drive)
    returning id into v_id;
  insert into pg_temp.ids values (p_key, v_id);
  return v_id;
end
$f$;
-- consented(invitation key): trace_api sends and verifies the invitation, the candidate answers 18+ and consents, and the
-- consent mints the session id. Records <key>_consent. consent(key): the same without a session id (the state before M3a,
-- fixture_session); the caller sets its own.
create function pg_temp.consented(p_inv text) returns void language plpgsql as $f$
declare v_org uuid; v_c uuid := gen_random_uuid();
begin
  perform pg_temp.op();
  select i.org_id into v_org from public.invitations as i where i.id = pg_temp.id(p_inv);
  perform pg_temp.api(v_org);
  update public.invitations set status = 'sent' where id = pg_temp.id(p_inv) and status = 'created';
  update public.invitations set status = 'otp_verified' where id = pg_temp.id(p_inv);
  perform pg_temp.op();
  perform pg_temp.cand_adult(true, pg_temp.id(p_inv));
  perform pg_temp.cand_consent(v_c, pg_temp.id(p_inv));
  insert into pg_temp.ids values (p_inv || '_consent', v_c);
end
$f$;
grant execute on function pg_temp.consented(text) to public;
create function pg_temp.consent(p_inv text) returns void language plpgsql as $f$
begin
  perform pg_temp.consented(p_inv);
  perform pg_temp.fixture_session(pg_temp.id(p_inv), null);
end
$f$;
grant execute on function pg_temp.pooltv(text, uuid, uuid, int), pg_temp.drive(text, text, text, text),
  pg_temp.slot(text, text, numeric, int), pg_temp.cand(text, uuid, uuid, text), pg_temp.dinv(text, text, text, text),
  pg_temp.consent(text), pg_temp.session(text, text, int) to public;

-- ===== M3a fixtures (specs/m3a-session-authority.md revision 3). Synthetic only. =====
grant trace_candidate_gateway to postgres with inherit false, set true;
grant usage on schema extensions to trace_candidate_gateway;
-- dtry(sql): runs one statement as postgres (SECURITY DEFINER) while the role setting stays the caller's, as a DEFINER
-- function with a bug would: RLS and grants do not apply, so only the guards and CHECKs can refuse.
create function pg_temp.dtry(p_sql text) returns text language plpgsql security definer as $f$
declare n bigint;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return 'OK ' || n;
exception when others then
  return sqlstate || ' ' || sqlerrm;
end
$f$;
grant execute on function pg_temp.dtry(text) to public;
-- val(sql): one text value as the current role, or '<sqlstate> <message>'.
create function pg_temp.val(p_sql text) returns text language plpgsql as $f$
declare v text;
begin
  execute p_sql into v;
  return v;
exception when others then
  return sqlstate || ' ' || sqlerrm;
end
$f$;
grant execute on function pg_temp.val(text) to public;
-- claims(invitation key, typ, changes): the five ids the candidate gateway writes to the claims GUC (spec 6.2), with some
-- of them replaced (a JSON null removes the key). cl(...): the role trace_candidate under those claims; clraw(text): the
-- role trace_candidate under any claims text ('' = no claims).
create function pg_temp.claims(p_inv text, p_typ text default 'lobby', p_over jsonb default '{}') returns text
language sql as $f$
  select jsonb_strip_nulls(jsonb_build_object('sub', i.candidate_id, 'org_id', i.org_id, 'invitation_id', i.id,
    'candidate_id', i.candidate_id, 'typ', p_typ) || p_over)::text
  from public.invitations as i where i.id = pg_temp.id(p_inv)
$f$;
create function pg_temp.clraw(p_claims text) returns void language plpgsql as $f$
begin
  perform pg_temp.op();
  perform set_config('role', 'trace_candidate', true);
  perform set_config('request.jwt.claims', coalesce(p_claims, ''), true);
end
$f$;
create function pg_temp.cl(p_inv text, p_typ text default 'lobby', p_over jsonb default '{}') returns void
language plpgsql as $f$
declare v text;
begin
  perform pg_temp.op();
  v := pg_temp.claims(p_inv, p_typ, p_over);
  if v is null then
    raise exception 'unknown invitation %', p_inv;
  end if;
  perform pg_temp.clraw(v);
end
$f$;
-- d1inv(key, version key): a D1-style invitation (no drive) created by the operator. Records <key>.
create function pg_temp.d1inv(p_key text, p_tv text) returns uuid language plpgsql as $f$
declare v_id uuid;
begin
  perform pg_temp.op();
  insert into public.invitations (org_id, test_id, test_version_id, contact_email, link_token_hash,
      adult_confirmed_by_inviter, expires_at)
    select v.org_id, v.test_id, v.id, 'm3a-' || replace(p_key, '_', '-') || '@example.test', pg_temp.h('l-' || p_key), true,
      now() + interval '30 days'
    from public.test_versions as v where v.id = pg_temp.id(p_tv)
    returning id into v_id;
  insert into pg_temp.ids values (p_key, v_id);
  return v_id;
end
$f$;
-- otp(key): trace_api moves the invitation to otp_verified; the age answer stays open. Ends on the operator path.
create function pg_temp.otp(p_key text) returns void language plpgsql as $f$
declare v_org uuid;
begin
  perform pg_temp.op();
  select i.org_id into v_org from public.invitations as i where i.id = pg_temp.id(p_key);
  perform pg_temp.api(v_org);
  update public.invitations set status = 'sent' where id = pg_temp.id(p_key) and status = 'created';
  update public.invitations set status = 'otp_verified' where id = pg_temp.id(p_key) and status = 'sent';
  perform pg_temp.op();
end
$f$;
-- csql(invitation key, changes): the INSERT of that invitation's consent as the gateway sends it, one column per JSON key
-- (a JSON null is sent as NULL). Read on the operator path; run by try() as the persona under test.
create function pg_temp.csql(p_inv text, p_over jsonb default '{}') returns text language sql as $f$
  select format('insert into public.consents (%s) values (%s)', string_agg(quote_ident(e.key), ', ' order by e.key),
    string_agg(quote_nullable(e.value), ', ' order by e.key))
  from public.invitations as i
  join public.test_versions as v on v.org_id = i.org_id and v.id = i.test_version_id
  cross join lateral jsonb_each_text(jsonb_build_object('id', gen_random_uuid(), 'org_id', i.org_id, 'invitation_id', i.id,
    'test_version_id', i.test_version_id, 'ruleset_version_id', v.ruleset_version_id, 'notice_version_id',
    v.notice_version_id, 'rendered_sha256', repeat('d', 64), 'language', 'en', 'event', 'granted') || p_over) as e
  where i.id = pg_temp.id(p_inv)
$f$;
-- api_consent(invitation key): a consent under the role setting of trace_api, past the grant it lost (B-30), as D1's api
-- recorded one: the consent trigger mints no session id for it and audits nothing. Records <key>_consent.
create function pg_temp.api_consent(p_inv text) returns void language plpgsql as $f$
declare v_org uuid; v_sql text; v_r text;
begin
  perform pg_temp.otp(p_inv);
  perform pg_temp.cand_adult(true, pg_temp.id(p_inv));
  select i.org_id into v_org from public.invitations as i where i.id = pg_temp.id(p_inv);
  v_sql := pg_temp.csql(p_inv);
  perform pg_temp.api(v_org);
  v_r := pg_temp.past_grants(v_sql);
  perform pg_temp.op();
  if v_r <> 'OK 1' then
    raise exception 'api_consent: %', v_r;
  end if;
  insert into pg_temp.ids select p_inv || '_consent', c.id from public.consents as c where c.invitation_id = pg_temp.id(p_inv);
end
$f$;
-- cconsent(invitation key, typ, changes): that INSERT as trace_candidate under the invitation's own claims.
create function pg_temp.cconsent(p_inv text, p_typ text default 'lobby', p_over jsonb default '{}') returns text
language plpgsql as $f$
declare v_sql text; v_r text;
begin
  perform pg_temp.op();
  v_sql := pg_temp.csql(p_inv, p_over);
  perform pg_temp.cl(p_inv, p_typ);
  v_r := pg_temp.try(v_sql);
  perform pg_temp.op();
  return v_r;
end
$f$;
-- cage(invitation key, answer, typ): the candidate's age answer as trace_candidate under its own claims.
create function pg_temp.cage(p_inv text, p_adult boolean, p_typ text default 'lobby') returns text
language plpgsql as $f$
declare v_sql text := format('update public.invitations set adult_self_declared = %L where id = %L', p_adult, pg_temp.id(p_inv));
  v_r text;
begin
  perform pg_temp.cl(p_inv, p_typ);
  v_r := pg_temp.try(v_sql);
  perform pg_temp.op();
  return v_r;
end
$f$;
-- started(key, version key, start): an invitation started by trace_api in D1's order, with its consent and session id, and
-- no sessions row yet. Records <key> (invitation), <key>_consent and <key>_sid.
create function pg_temp.started(p_key text, p_tv text, p_at timestamptz default '2026-10-14 10:00:00+00') returns void
language plpgsql as $f$
declare v_org uuid;
begin
  perform pg_temp.d1inv(p_key, p_tv);
  perform pg_temp.consented(p_key);
  insert into pg_temp.ids select p_key || '_sid', i.session_id from public.invitations as i where i.id = pg_temp.id(p_key);
  select i.org_id into v_org from public.invitations as i where i.id = pg_temp.id(p_key);
  perform pg_temp.api(v_org);
  update public.invitations set status = 'started', started_at = p_at where id = pg_temp.id(p_key);
  perform pg_temp.op();
end
$f$;
-- ssql(key, changes): the sessions INSERT of a started invitation as the mirror sends it (in_progress, deadline start +
-- 30 min, one column per JSON key). sins(key, changes): that INSERT as trace_worker of the invitation's org.
-- supd(key, changes): an UPDATE of that session as trace_worker. All end on the operator path.
create function pg_temp.ssql(p_key text, p_over jsonb default '{}') returns text language sql as $f$
  select format('insert into public.sessions (%s) values (%s)', string_agg(quote_ident(e.key), ', ' order by e.key),
    string_agg(quote_nullable(e.value), ', ' order by e.key))
  from public.invitations as i
  join public.test_versions as v on v.org_id = i.org_id and v.id = i.test_version_id
  cross join lateral jsonb_each_text(jsonb_build_object('id', pg_temp.id(p_key || '_sid'), 'org_id', i.org_id,
    'test_version_id', i.test_version_id, 'ruleset_version_id', v.ruleset_version_id, 'invitation_id', i.id,
    'consent_id', pg_temp.id(p_key || '_consent'), 'state', 'in_progress', 'adult_confirmed_at_start', true,
    'started_at', i.started_at, 'server_deadline_at', i.started_at + interval '30 minutes', 'mirror_seq', 1,
    'receipt_ref', 'RC' || upper(substr(pg_temp.h(p_key), 1, 10))) || p_over) as e
  where i.id = pg_temp.id(p_key)
$f$;
create function pg_temp.sorg(p_key text) returns uuid language sql as $f$
  select i.org_id from public.invitations as i where i.id = pg_temp.id(p_key)
$f$;
create function pg_temp.sins(p_key text, p_over jsonb default '{}') returns text language plpgsql as $f$
declare v_sql text; v_org uuid; v_r text;
begin
  perform pg_temp.op();
  v_sql := pg_temp.ssql(p_key, p_over);
  v_org := pg_temp.sorg(p_key);
  perform pg_temp.w('trace_worker', v_org);
  v_r := pg_temp.try(v_sql);
  perform pg_temp.op();
  return v_r;
end
$f$;
create function pg_temp.supd(p_key text, p_set jsonb) returns text language plpgsql as $f$
declare v_sql text; v_org uuid; v_r text;
begin
  perform pg_temp.op();
  select format('update public.sessions set %s where id = %L', string_agg(format('%I = %s', e.key, quote_nullable(e.value)),
    ', '), pg_temp.id(p_key || '_sid')) into v_sql
  from jsonb_each_text(p_set) as e;
  v_org := pg_temp.sorg(p_key);
  perform pg_temp.w('trace_worker', v_org);
  v_r := pg_temp.try(v_sql);
  perform pg_temp.op();
  return v_r;
end
$f$;
grant execute on function pg_temp.claims(text, text, jsonb), pg_temp.clraw(text), pg_temp.cl(text, text, jsonb),
  pg_temp.d1inv(text, text), pg_temp.otp(text), pg_temp.csql(text, jsonb), pg_temp.cconsent(text, text, jsonb),
  pg_temp.cage(text, boolean, text), pg_temp.started(text, text, timestamptz), pg_temp.ssql(text, jsonb),
  pg_temp.sorg(text), pg_temp.sins(text, jsonb), pg_temp.supd(text, jsonb) to public;
select plan(225);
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
select is((select coalesce(array_agg(n.nspname || '.' || p.proname order by n.nspname, p.proname), '{}') from pg_catalog.pg_proc as p join pg_catalog.pg_namespace as n on n.oid = p.pronamespace where n.nspname in ('public', 'private', 'quality', 'integrity') and has_function_privilege('trace_candidate', p.oid, 'EXECUTE')), array['private.cand_candidate_id', 'private.cand_invitation_id', 'private.cand_lobby', 'private.cand_org_id', 'private.cand_status', 'private.cand_typ'], 'trace_candidate may execute exactly the six cand_* functions (M3b: cand_status)');
select is((select count(*)::int from pg_catalog.pg_proc as p cross join unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker', 'trace_candidate_gateway']) as r where p.pronamespace = 'private'::regnamespace and p.proname in ('cand_org_id', 'cand_invitation_id', 'cand_candidate_id', 'cand_typ', 'cand_lobby', 'consent_grant_exp', 'consent_mints_session', 'audit', 'consents_guard', 'invitations_guard', 'outbound_messages_audit') and has_function_privilege(r, p.oid, 'EXECUTE')), 0, 'DB2-5: no other role may execute any new or recreated function');
select is((select substring(p.prosrc from 'v_role = ''trace_candidate'' then(.*?)\n  else') ~ 'i\.id = new\.invitation_id for update;' and p.prosrc !~ 'for no key update' from pg_catalog.pg_proc as p where p.oid = 'private.consents_guard()'::regprocedure), true, 'W1-14 (C2 re-review): the candidate branch locks the invitation FOR UPDATE at once, since the mint then sets a key column (no lock upgrade)');
select is((select string_agg(n.nspname || ':' || p.priv, ' ' order by n.nspname, p.priv) from pg_catalog.pg_namespace as n cross join unnest(array['USAGE', 'CREATE']) as p(priv) where n.nspname in ('private', 'quality', 'integrity') and has_schema_privilege('trace_candidate', n.oid, p.priv)), 'private:USAGE', 'trace_candidate has USAGE on private, and nothing on quality or integrity');
select is((select string_agg(tgname || ':' || tgenabled::text || ':' || (tgtype & 1) || ':' || (tgtype & 2) || ':' || (tgtype & 4), ' ') from pg_catalog.pg_trigger where tgrelid = 'public.consents'::regclass and tgfoid = to_regprocedure('private.consent_mints_session()')), 'consents_mint_session:A:1:0:4', 'A-18: the minting trigger is AFTER INSERT FOR EACH ROW, ENABLE ALWAYS');
select is((select string_agg(pg_get_function_identity_arguments(p.oid), ' / ') from pg_catalog.pg_proc as p where p.pronamespace = 'private'::regnamespace and p.proname = 'audit'), 'p_org_id uuid, p_action text, p_object_table text, p_object_id uuid, p_details jsonb, p_workspace_id uuid, p_actor_kind actor_kind, p_actor_user_id uuid, p_actor_roles org_role[], p_staff_grant_id uuid, p_candidate_id uuid', 'A-26, DB2-5: one private.audit, with p_candidate_id last');

-- The exact table boundary (§4.2, §4.4, L7).
select is((select string_agg(c.relname || '.' || a.attname || ':' || p.priv, ' ' order by c.relname, p.priv, a.attname) from pg_catalog.pg_class as c join pg_catalog.pg_attribute as a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) as p(priv) where c.relnamespace = 'public'::regnamespace and c.relname = 'invitations' and has_column_privilege('trace_candidate', c.oid, a.attnum, p.priv)), 'invitations.adult_confirmed_by_inviter:SELECT invitations.adult_self_declared:SELECT invitations.candidate_id:SELECT invitations.drive_id:SELECT invitations.expires_at:SELECT invitations.id:SELECT invitations.org_id:SELECT invitations.session_id:SELECT invitations.started_at:SELECT invitations.status:SELECT invitations.test_version_id:SELECT invitations.adult_self_declared:UPDATE', 'grants: eleven invitation columns to read, the age answer to write (no contact, hash, index, label or staff column: rule 5)');
select is((select string_agg(a.attname || ':' || p.priv, ' ' order by p.priv, a.attname) from pg_catalog.pg_attribute as a cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) as p(priv) where a.attrelid = 'public.consents'::regclass and a.attnum > 0 and not a.attisdropped and has_column_privilege('trace_candidate', a.attrelid, a.attnum, p.priv)), 'event:INSERT id:INSERT invitation_id:INSERT language:INSERT notice_version_id:INSERT org_id:INSERT rendered_sha256:INSERT ruleset_version_id:INSERT test_version_id:INSERT event:SELECT id:SELECT invitation_id:SELECT language:SELECT notice_version_id:SELECT occurred_at:SELECT org_id:SELECT rendered_sha256:SELECT ruleset_version_id:SELECT test_id:SELECT test_version_id:SELECT workspace_id:SELECT', 'grants: the whole consent to read, nine columns to insert');
select is(has_table_privilege('trace_candidate', 'public.consents', 'SELECT') or has_table_privilege('trace_candidate', 'public.invitations', 'SELECT'), false, 'L7: both reads are column grants, so a new column is never readable by default');
select is((select string_agg(p.polrelid::regclass || '.' || p.polname || ':' || p.polcmd::text, ' ' order by p.polrelid::regclass::text, p.polname) from pg_catalog.pg_policy as p where p.polroles @> array['trace_candidate'::regrole::oid]), 'accommodations.accommodations_insert_candidate:a consents.consents_insert_candidate:a consents.consents_select_candidate:r consents.consents_withdraw_candidate:a extra_time_requests.extra_time_requests_insert_candidate:a extra_time_requests.extra_time_requests_select_candidate:r extra_time_requests.extra_time_requests_update_candidate:w invitations.invitations_select_candidate:r invitations.invitations_update_candidate:w withdrawal_requests.withdrawal_requests_insert_candidate:a withdrawal_requests.withdrawal_requests_select_candidate:r', 'policies: M3a''s four, and M3b''s: the withdrawal from the status page, accommodations, extra time and withdrawal requests');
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
select pg_temp.api_consent('a8');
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
select is((select pg_get_function_result(p.oid) from pg_catalog.pg_proc as p where p.pronamespace = 'private'::regnamespace and p.proname = 'cand_lobby'), 'TABLE(status invitation_status, adult_confirmed_by_inviter boolean, adult_self_declared boolean, expires_at timestamp with time zone, session_id uuid, test_version_id uuid, ruleset_version_id uuid, notice_version_id uuid, notice_body_template text, total_time_seconds integer, consent_id uuid, notice_version integer, notice_hi_id uuid, notice_hi_body_template text, org_policies_version integer, fiduciary_legal_name text, grievance_contact text, support_email text, support_whatsapp text, signal_settings jsonb, extra_time_auto_max_pct smallint, accommodations_declared boolean, extra_time_status text, extra_time_requested_pct smallint, extra_time_granted_pct smallint, extra_time_decision_due_at timestamp with time zone, settings jsonb, settings_catalog_version text, has_voice_section boolean)', 'cand_lobby: exactly the fields the lobby needs (the employer''s own contacts; no candidate contact, staff or other candidate: rule 5)');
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
select is(pg_temp.past_grants(format('update public.invitations set adult_self_declared = false where id = %L', pg_temp.id('m2'))), 'OK 1', 'A-17: the guard''s api arm of the age answer is unchanged (trace_api lost the grant, B-30)');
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
select pg_temp.api_consent('w5');
select is((select coalesce(session_id::text, 'null') || '|' || coalesce(session_grant_exp::text, 'null') from public.invitations where id = pg_temp.id('w5')), 'null|null', 'A-17: a trace_api consent mints no session id');
select is((select count(*)::int from public.audit_log where action = 'consent.granted' and candidate_id = (select candidate_id from public.invitations where id = pg_temp.id('w5'))), 0, 'A-17: nor is it audited as the candidate''s');
select is((select string_agg(distinct pg_temp.dinvupd('w5', s), ' ; ') from unnest(array['session_id = gen_random_uuid()', 'session_id = gen_random_uuid(), session_grant_exp = now() + interval ''5461 seconds''', 'session_id = gen_random_uuid(), session_grant_exp = now() + interval ''5459 seconds''', 'session_id = gen_random_uuid(), session_grant_exp = now() + interval ''16200 seconds''', 'session_grant_exp = now() + interval ''5460 seconds''', 'session_id = gen_random_uuid(), session_grant_exp = now() + interval ''5460 seconds'', plan_no = 2', 'session_id = gen_random_uuid(), session_grant_exp = now() + interval ''5460 seconds'', status = ''started'', started_at = now()']) as s), '42501 TRACE_GUARD', 'DB-3, DB2-3 (b): the mint takes the formula value only, and nothing else with it');
select is(pg_temp.dinvupd('w5', 'session_id = gen_random_uuid(), session_grant_exp = now() + interval ''5460 seconds''', 'session'), '42501 TRACE_GUARD', 'DB2-3 (b): only under a lobby token');
select is(pg_temp.dinvupd('w5', 'session_id = gen_random_uuid(), session_grant_exp = now() + interval ''5460 seconds'''), 'OK 1', 'DB-3: the formula value is accepted');
select is((select string_agg(distinct pg_temp.dinvupd('w5', s), ' ; ') from unnest(array['session_grant_exp = now() + interval ''2 hours''', 'session_id = gen_random_uuid()', 'session_id = null']) as s), '42501 TRACE_GUARD', 'DB-3: once minted, the candidate path moves neither the id nor the grant');
select is(pg_temp.dinvupd('a8', 'session_id = gen_random_uuid(), session_grant_exp = now() + interval ''1 hour'''), '42501 TRACE_GUARD', 'DB-3: a D1 row takes no explicit grant from the candidate path');
-- The api path is unchanged (A-17): consent, then the session id, then started.
select pg_temp.api_consent('a7');
create temp table rq as select pg_temp.csql('a7') || ' on conflict (org_id, invitation_id, event) do nothing' as q;
grant select on rq to public;
select is((select coalesce(session_id::text, 'null') from public.invitations where id = pg_temp.id('a7')), 'null', 'A-17: D1''s order still holds: the api mints after its own consent');
select pg_temp.api(pg_temp.id('A'));
select is(pg_temp.past_grants(format('update public.invitations set session_id = gen_random_uuid() where id = %L', pg_temp.id('a7'))), 'OK 1', 'A-17: the guard''s api arm takes the session id (trace_api lost the grant, B-30)');
select is(pg_temp.try(format('update public.invitations set status = ''started'', started_at = now() where id = %L', pg_temp.id('a7'))), 'OK 1', 'A-17: and starts it');
select is(pg_temp.try(format('update public.invitations set status = ''started'', started_at = now() where id = %L', pg_temp.id('a3'))), 'OK 1', 'A-18: the api starts an invitation the candidate path consented');
select is(pg_temp.past_grants((select q from rq)), 'OK 0', 'A-17: the api replay, as the D1 api sent it, is still a no-op');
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
select is(pg_temp.past_grants(format('update public.invitations set adult_self_declared = true where id in (%L, %L)', pg_temp.id('x2'), pg_temp.id('y2'))), 'OK 2', 'A-17: the guard''s api arm of the age answer is unchanged (the api checks the expiry itself)');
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

-- ===== The candidate gateway's own statements (C2 review M2; A-16, A-17; AT-M3a-17, 18, 20) =====
-- Each PREPARE holds one member of the gateway's frozen SQL record (services/api/src/modules/candidate-gateway/sql.ts),
-- character for character with its $n; Postgres infers the parameter types, as it does for the driver's unnamed
-- statements. SQL.setRole is not preparable: it stands verbatim before every SQL.setClaims below. Kept equal by
-- candidate-gateway/sql-drift.test.ts (TS = sql-statements.snapshot.json) and
-- scripts/test/gateway-sql-drift.test.mjs (snapshot = this section, every statement run).
-- g1, g2, g4: otp_verified rows of org A without an age answer. x1, x2: expired rows from the section above.
-- gclaims(invitation key, typ): the claims text as the gateway's claimsJson writes it (five ids, this order). gv(key), gc(key):
-- a value or claims text stored on the operator path. g(name, args): runs a prepared statement as the current role, as try()
-- does; gj(name, args): its first row as jsonb.
create function pg_temp.gclaims(p_inv text, p_typ text) returns text language sql as $f$
  select json_build_object('sub', i.candidate_id, 'org_id', i.org_id, 'invitation_id', i.id, 'candidate_id', i.candidate_id,
    'typ', p_typ)::text from public.invitations as i where i.id = pg_temp.id(p_inv)
$f$;
create function pg_temp.gv(p_k text) returns text language plpgsql stable as $f$
begin
  return (select v from pg_temp.gvals where k = p_k);
end
$f$;
create function pg_temp.gc(p_k text) returns text language sql stable as $f$ select pg_temp.gv(p_k) $f$;
create function pg_temp.gcall(p_name text, p_args text[]) returns text language sql immutable as $f$
  select format('execute %I', p_name) || coalesce('(' || string_agg(quote_nullable(a.v), ', ' order by a.n) || ')', '')
  from unnest(p_args) with ordinality as a(v, n)
$f$;
create function pg_temp.g(p_name text, variadic p_args text[] default '{}') returns text language plpgsql as $f$
begin
  return pg_temp.try(pg_temp.gcall(p_name, p_args));
end
$f$;
create function pg_temp.gj(p_name text, variadic p_args text[] default '{}') returns jsonb language plpgsql as $f$
declare r record;
begin
  execute pg_temp.gcall(p_name, p_args) into r;
  return to_jsonb(r);
end
$f$;
grant execute on function pg_temp.gclaims(text, text), pg_temp.gv(text), pg_temp.gc(text), pg_temp.gcall(text, text[]),
  pg_temp.g(text, text[]), pg_temp.gj(text, text[]) to public;
select pg_temp.op();
select pg_temp.d1inv(k, 'ta'), pg_temp.otp(k) from unnest(array['g1', 'g2', 'g4', 'g5']) as k;
insert into pg_temp.ids select k, gen_random_uuid() from unnest(array['g_c1', 'g_c2', 'g_c3']) as k;
create table pg_temp.gvals (k text primary key, v text not null);
grant select on pg_temp.gvals to public;
insert into pg_temp.gvals
  select x.k, pg_temp.gclaims(x.inv, x.typ) from (values ('g1', 'g1', 'lobby'), ('g2', 'g2', 'lobby'), ('x1', 'x1', 'lobby'),
    ('x2', 'x2', 'lobby'), ('g4s', 'g4', 'session'), ('g5', 'g5', 'lobby'), ('g5p', 'g5', 'portal')) as x(k, inv, typ);
insert into pg_temp.gvals
  select 'g4c', (pg_temp.gclaims('g4', 'lobby')::jsonb || jsonb_build_object('sub', i.candidate_id, 'candidate_id', i.candidate_id))::text
  from public.invitations as i where i.id = pg_temp.id('g1');
insert into pg_temp.gvals
  select x.k, x.v from public.test_versions as t cross join lateral (values ('tv', t.id::text),
    ('rv', t.ruleset_version_id::text), ('nv', t.notice_version_id::text)) as x(k, v) where t.id = pg_temp.id('ta');
-- Prepared as the role that runs them, so the parse-time privilege checks are the driver's too.
set local role trace_candidate;
prepare "SQL.setClaims" as select set_config('request.jwt.claims', $1, true);
prepare "SQL.invitation" as select id, org_id, candidate_id, status::text as status, adult_confirmed_by_inviter, adult_self_declared, session_id, test_version_id, to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as expires_at, drive_id from public.invitations where org_id = $1 and id = $2;
prepare "SQL.lobby" as select test_version_id, ruleset_version_id, notice_version_id, notice_body_template, consent_id, notice_version, notice_hi_id, notice_hi_body_template, org_policies_version, fiduciary_legal_name, grievance_contact, support_email, support_whatsapp, signal_settings, extra_time_auto_max_pct, accommodations_declared, extra_time_status, extra_time_requested_pct, extra_time_granted_pct, to_char(extra_time_decision_due_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as extra_time_decision_due_at, settings, settings_catalog_version, has_voice_section from private.cand_lobby();
prepare "SQL.declareAge" as update public.invitations set adult_self_declared = $3::boolean where org_id = $1 and id = $2 and adult_self_declared is null returning status::text as status;
prepare "SQL.insertConsent" as insert into public.consents (id, org_id, invitation_id, test_version_id, ruleset_version_id, notice_version_id, rendered_sha256, language, event) values ($1, $2, $3, $4, $5, $6, $7, $8, 'granted') on conflict (org_id, invitation_id, event) do nothing;
prepare "SQL.consentGiven" as select notice_version_id, rendered_sha256 from public.consents where org_id = $1 and invitation_id = $2 and event = 'granted';
prepare "SQL.declareAccommodation" as insert into public.accommodations (id, org_id, invitation_id, payload_ct, key_version, declaration_id) values ($1, $2, $3, $4, $5, $6);
prepare "SQL.requestExtraTime" as insert into public.extra_time_requests (id, org_id, invitation_id, requested_pct, choice) values ($1, $2, $3, $4, $5);
prepare "SQL.startNow" as update public.extra_time_requests set choice = 'start_now' where org_id = $1 and invitation_id = $2 and status = 'pending';
prepare "SQL.requestWithdrawal" as insert into public.withdrawal_requests (id, org_id, invitation_id) values ($1, $2, $3);
prepare "SQL.withdrawConsent" as insert into public.consents (id, org_id, invitation_id, event) values ($1, $2, $3, 'withdrawn');
prepare "SQL.status" as select test_title, invitation_status::text as invitation_status, consent_language, session_state, to_char(submitted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as submitted_at, receipt_ref, to_char(report_release_due_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as report_release_due_at, extra_time_status, extra_time_requested_pct, extra_time_granted_pct, to_char(extra_time_decision_due_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as extra_time_decision_due_at, withdrawal_status, to_char(withdrawal_requested_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as withdrawal_requested_at, start_photo_stored, voice_answers, support_email, support_whatsapp from private.cand_status();
select pg_temp.op();
set local role trace_candidate;
execute "SQL.setClaims"(pg_temp.gc('g1'));
select is(current_user::text || '|' || coalesce((select string_agg(e.key, ',' order by e.n) from json_object_keys(current_setting('request.jwt.claims')::json) with ordinality as e(key, n)), 'none'), 'trace_candidate|sub,org_id,invitation_id,candidate_id,typ', 'SQL.setRole, SQL.setClaims: the role, and the five ids in the gateway order');
select is(pg_temp.g('SQL.invitation', pg_temp.id('A')::text, pg_temp.id('g1')::text), 'OK 1', 'SQL.invitation: its own row');
select is((select string_agg(k, ',' order by k) from jsonb_object_keys(pg_temp.gj('SQL.invitation', pg_temp.id('A')::text, pg_temp.id('g1')::text)) as k), 'adult_confirmed_by_inviter,adult_self_declared,candidate_id,drive_id,expires_at,id,org_id,session_id,status,test_version_id', 'SQL.invitation: the ten columns the gateway reads');
select is((select concat_ws('|', j ->> 'id' = pg_temp.id('g1')::text, j ->> 'org_id' = pg_temp.id('A')::text, j ->> 'status', j ->> 'adult_confirmed_by_inviter', coalesce(j ->> 'adult_self_declared', 'null'), coalesce(j ->> 'session_id', 'null'), (j ->> 'expires_at') ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$') from pg_temp.gj('SQL.invitation', pg_temp.id('A')::text, pg_temp.id('g1')::text) as j), 't|t|otp_verified|true|null|null|t', 'SQL.invitation: the values, expires_at as ISO UTC with milliseconds');
select is(pg_temp.g('SQL.invitation', pg_temp.id('A')::text, pg_temp.id('g4')::text), 'OK 0', 'SQL.invitation: denied: another candidate of the same org');
select is(pg_temp.g('SQL.invitation', pg_temp.id('B')::text, pg_temp.id('b1')::text), 'OK 0', 'SQL.invitation: denied: another org');
select is((select concat_ws('|', j ->> 'test_version_id' = pg_temp.id('ta')::text, (j ->> 'ruleset_version_id') is not null, (j ->> 'notice_version_id') is not null, length(j ->> 'notice_body_template') > 0, coalesce(j ->> 'consent_id', 'null')) from pg_temp.gj('SQL.lobby') as j), 't|t|t|t|null', 'SQL.lobby: the version, ruleset and notice, and no consent yet');
select is(pg_temp.g('SQL.declareAge', pg_temp.id('A')::text, pg_temp.id('g4')::text, 'true'), 'OK 0', 'SQL.declareAge: denied: another candidate of the same org');
select is(pg_temp.g('SQL.declareAge', pg_temp.id('B')::text, pg_temp.id('b1')::text, 'false'), 'OK 0', 'SQL.declareAge: denied: another org');
select is(pg_temp.g('SQL.insertConsent', pg_temp.id('g_c1')::text, pg_temp.id('A')::text, pg_temp.id('g1')::text, pg_temp.gv('tv'), pg_temp.gv('rv'), pg_temp.gv('nv'), repeat('d', 64), 'en'), '42501 TRACE_GUARD: consent needs both adult answers', 'SQL.insertConsent: refused before the age answer (rule 9)');
select is(pg_temp.gj('SQL.declareAge', pg_temp.id('A')::text, pg_temp.id('g1')::text, 'true'), '{"status": "otp_verified"}'::jsonb, 'SQL.declareAge: an adult answer keeps otp_verified');
select is(pg_temp.g('SQL.declareAge', pg_temp.id('A')::text, pg_temp.id('g1')::text, 'true'), 'OK 0', 'SQL.declareAge: a repeat updates nothing');
select is(pg_temp.g('SQL.declareAge', pg_temp.id('A')::text, pg_temp.id('g1')::text, 'false'), 'OK 0', 'SQL.declareAge: nor does a changed answer (set once)');
select is(pg_temp.g('SQL.insertConsent', pg_temp.id('g_c1')::text, pg_temp.id('A')::text, pg_temp.id('g4')::text, pg_temp.gv('tv'), pg_temp.gv('rv'), pg_temp.gv('nv'), repeat('d', 64), 'en'), '42501 TRACE_GUARD: consent is outside the claims', 'SQL.insertConsent: denied: another candidate of the same org');
select is(pg_temp.g('SQL.insertConsent', pg_temp.id('g_c1')::text, pg_temp.id('B')::text, pg_temp.id('b1')::text, pg_temp.gv('tv'), pg_temp.gv('rv'), pg_temp.gv('nv'), repeat('d', 64), 'en'), '42501 TRACE_GUARD: consent is outside the claims', 'SQL.insertConsent: denied: another org');
select is(pg_temp.g('SQL.insertConsent', pg_temp.id('g_c1')::text, pg_temp.id('A')::text, pg_temp.id('g1')::text, pg_temp.gv('tv'), pg_temp.gv('rv'), pg_temp.gv('nv'), repeat('d', 64), 'en'), 'OK 0', 'SQL.insertConsent: the first consent is taken (EXECUTE reports no row count here; the next cases read it back)');
select is(pg_temp.gj('SQL.lobby') ->> 'consent_id', pg_temp.id('g_c1')::text, 'SQL.lobby: the same transaction sees that consent');
select is((pg_temp.gj('SQL.invitation', pg_temp.id('A')::text, pg_temp.id('g1')::text) ->> 'session_id') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$', true, 'SQL.invitation: the consent minted a random v4 session id in the same transaction (AT-M3a-18)');
select set_config('trace_test.g1_session', pg_temp.gj('SQL.invitation', pg_temp.id('A')::text, pg_temp.id('g1')::text) ->> 'session_id', true);
select is(pg_temp.g('SQL.insertConsent', pg_temp.id('g_c2')::text, pg_temp.id('A')::text, pg_temp.id('g1')::text, pg_temp.gv('tv'), pg_temp.gv('rv'), pg_temp.gv('nv'), repeat('e', 64), 'en'), 'OK 0', 'SQL.insertConsent: a replay raises nothing');
select pg_temp.op();
select is((select string_agg(concat_ws('|', c.id = pg_temp.id('g_c1'), c.rendered_sha256 = repeat('d', 64), c.language, c.event, i.session_id::text = current_setting('trace_test.g1_session')), ' ') from public.consents as c join public.invitations as i on i.id = c.invitation_id where i.id = pg_temp.id('g1')), 't|t|en|granted|t', 'SQL.insertConsent: and changes nothing: one consent, the first hash (rule 4), the first session id');
select pg_temp.op();
set local role trace_candidate;
execute "SQL.setClaims"(pg_temp.gc('g4c'));
select is(pg_temp.g('SQL.invitation', pg_temp.id('A')::text, pg_temp.id('g4')::text), 'OK 0', 'SQL.invitation: denied: the invitation named with another candidate''s id');
select is(pg_temp.g('SQL.declareAge', pg_temp.id('A')::text, pg_temp.id('g4')::text, 'true'), 'OK 0', 'SQL.declareAge: denied: the invitation named with another candidate''s id');
select is(pg_temp.g('SQL.insertConsent', pg_temp.id('g_c3')::text, pg_temp.id('A')::text, pg_temp.id('g4')::text, pg_temp.gv('tv'), pg_temp.gv('rv'), pg_temp.gv('nv'), repeat('d', 64), 'en'), '42501 TRACE_GUARD: consent is outside the claims', 'SQL.insertConsent: denied: the invitation named with another candidate''s id');
select pg_temp.op();
-- After the start a replayed step is answered from these two reads (steps.ts).
select pg_temp.api(pg_temp.id('A'));
update public.invitations set status = 'started', started_at = now() where id = pg_temp.id('g1');
select pg_temp.op();
set local role trace_candidate;
execute "SQL.setClaims"(pg_temp.gc('g1'));
select is(pg_temp.gj('SQL.invitation', pg_temp.id('A')::text, pg_temp.id('g1')::text) ->> 'status', 'started', 'SQL.invitation: a started candidate still reads their row');
select is(pg_temp.gj('SQL.lobby') ->> 'consent_id', pg_temp.id('g_c1')::text, 'SQL.lobby: and their consent');
select pg_temp.op();
set local role trace_candidate;
execute "SQL.setClaims"(pg_temp.gc('g2'));
select is(pg_temp.gj('SQL.declareAge', pg_temp.id('A')::text, pg_temp.id('g2')::text, 'false'), '{"status": "blocked_age"}'::jsonb, 'SQL.declareAge: a minor is blocked in the same statement (rule 9, AT-M3a-17)');
select is(pg_temp.g('SQL.declareAge', pg_temp.id('A')::text, pg_temp.id('g2')::text, 'true'), 'OK 0', 'SQL.declareAge: the block is not undone by a later answer');
select is((select concat_ws('|', j ->> 'status', j ->> 'adult_self_declared', coalesce(j ->> 'session_id', 'null')) from pg_temp.gj('SQL.invitation', pg_temp.id('A')::text, pg_temp.id('g2')::text) as j), 'blocked_age|false|null', 'SQL.invitation: the blocked candidate has no session id');
select is(pg_temp.g('SQL.insertConsent', pg_temp.id('g_c3')::text, pg_temp.id('A')::text, pg_temp.id('g2')::text, pg_temp.gv('tv'), pg_temp.gv('rv'), pg_temp.gv('nv'), repeat('d', 64), 'en'), '42501 TRACE_GUARD: consent needs an otp_verified invitation', 'SQL.insertConsent: a minor cannot consent (rule 9)');
select pg_temp.op();
set local role trace_candidate;
execute "SQL.setClaims"(pg_temp.gc('x1'));
select is(pg_temp.g('SQL.declareAge', pg_temp.id('A')::text, pg_temp.id('x1')::text, 'true'), '42501 TRACE_GUARD: the invitation is outside the claims', 'SQL.declareAge: an expired link takes no answer');
select pg_temp.op();
set local role trace_candidate;
execute "SQL.setClaims"(pg_temp.gc('x2'));
select is(pg_temp.g('SQL.insertConsent', pg_temp.id('g_c3')::text, pg_temp.id('A')::text, pg_temp.id('x2')::text, pg_temp.gv('tv'), pg_temp.gv('rv'), pg_temp.gv('nv'), repeat('d', 64), 'en'), '42501 TRACE_GUARD: consent is outside the claims', 'SQL.insertConsent: nor a consent');
select pg_temp.op();
set local role trace_candidate;
execute "SQL.setClaims"(pg_temp.gc('g4s'));
select is(pg_temp.g('SQL.lobby'), 'OK 0', 'SQL.lobby: denied: a session token');
select is(pg_temp.g('SQL.declareAge', pg_temp.id('A')::text, pg_temp.id('g4')::text, 'true'), 'OK 0', 'SQL.declareAge: denied: a session token');
select pg_temp.op();
select is((select string_agg(concat_ws('|', i.status, coalesce(i.adult_self_declared::text, 'null'), coalesce(i.session_id::text, 'null'), (select count(*) from public.consents as c where c.invitation_id = i.id)), ' ' order by k.n) from unnest(array['g2', 'g4', 'b1']) with ordinality as k(key, n) join public.invitations as i on i.id = pg_temp.id(k.key)), 'blocked_age|false|null|0 otp_verified|null|null|0 otp_verified|null|null|0', 'gateway statements: nothing above wrote to the minor, to the other candidate or to the other org');
-- M3b (specs/m3b-candidate-experience.md §7.2): the declaration, the extra-time request, "start now", the withdrawal (request
-- first, then the consent, W0-24) and the status page, on g5. EXECUTE reports no row count, so the readers show each effect.
set local role trace_candidate;
execute "SQL.setClaims"(pg_temp.gc('g5'));
select is(pg_temp.gj('SQL.declareAge', pg_temp.id('A')::text, pg_temp.id('g5')::text, 'true') ->> 'status', 'otp_verified', 'SQL.declareAge: g5 is an adult');
select is(pg_temp.g('SQL.requestWithdrawal', gen_random_uuid()::text, pg_temp.id('A')::text, pg_temp.id('g5')::text), '23514 TRACE_GUARD: a withdrawal needs a granted consent', 'SQL.requestWithdrawal: refused before a consent (the text the gateway maps)');
select is(pg_temp.g('SQL.insertConsent', gen_random_uuid()::text, pg_temp.id('A')::text, pg_temp.id('g5')::text, pg_temp.gv('tv'), pg_temp.gv('rv'), pg_temp.gv('nv'), repeat('d', 64), 'en'), 'OK 0', 'SQL.insertConsent: g5 consents');
select is(pg_temp.gj('SQL.consentGiven', pg_temp.id('A')::text, pg_temp.id('g5')::text), jsonb_build_object('notice_version_id', pg_temp.gv('nv'), 'rendered_sha256', repeat('d', 64)), 'SQL.consentGiven: what the stored consent was given to (D2-SEC-5)');
select is(pg_temp.g('SQL.consentGiven', pg_temp.id('A')::text, pg_temp.id('g1')::text), 'OK 0', 'SQL.consentGiven: denied: another candidate of the same org');
select is(pg_temp.g('SQL.declareAccommodation', gen_random_uuid()::text, pg_temp.id('A')::text, pg_temp.id('g5')::text, 'v1.1.' || repeat('a', 78), '1', '00000000-0000-4000-8000-0000000000d2'), 'OK 0', 'SQL.declareAccommodation: stored');
select is(pg_temp.g('SQL.declareAccommodation', gen_random_uuid()::text, pg_temp.id('A')::text, pg_temp.id('g5')::text, 'v1.1.' || repeat('b', 78), '1', '00000000-0000-4000-8000-0000000000d2'), 'OK 0', 'SQL.declareAccommodation: the same declaration again is a no-op');
select is(left(pg_temp.g('SQL.declareAccommodation', gen_random_uuid()::text, pg_temp.id('A')::text, pg_temp.id('g5')::text, 'v1.1.' || repeat('b', 78), '1', '00000000-0000-4000-8000-0000000000d3'), 5), '23505', 'SQL.declareAccommodation: another one meets the unique constraint');
select is(pg_temp.g('SQL.requestExtraTime', gen_random_uuid()::text, pg_temp.id('A')::text, pg_temp.id('g5')::text, '50', 'ask'), 'OK 0', 'SQL.requestExtraTime: asked');
select is((select concat_ws('|', j ->> 'accommodations_declared', j ->> 'extra_time_status', j ->> 'extra_time_requested_pct', coalesce(j ->> 'extra_time_granted_pct', '-'), (j ->> 'extra_time_decision_due_at') ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$') from pg_temp.gj('SQL.lobby') as j), 'true|pending|50|-|t', 'SQL.lobby: the declaration and the pending request');
select is(pg_temp.g('SQL.startNow', pg_temp.id('A')::text, pg_temp.id('g5')::text), 'OK 0', 'SQL.startNow: taken');
select is((select concat_ws('|', j ->> 'extra_time_status', j ->> 'extra_time_granted_pct') from pg_temp.gj('SQL.lobby') as j), 'auto_approved|25', 'SQL.lobby: the automatic amount');
select is(pg_temp.g('SQL.status'), 'OK 0', 'SQL.status: denied: a lobby token');
select is(pg_temp.g('SQL.withdrawConsent', gen_random_uuid()::text, pg_temp.id('A')::text, pg_temp.id('g5')::text), '42501 TRACE_GUARD: the withdrawal is requested first', 'SQL.withdrawConsent: refused without its request (W0-24)');
select is(pg_temp.g('SQL.requestWithdrawal', gen_random_uuid()::text, pg_temp.id('A')::text, pg_temp.id('g5')::text), 'OK 0', 'SQL.requestWithdrawal: recorded');
select is(pg_temp.g('SQL.withdrawConsent', gen_random_uuid()::text, pg_temp.id('A')::text, pg_temp.id('g5')::text) || ' ' || pg_temp.g('SQL.requestWithdrawal', gen_random_uuid()::text, pg_temp.id('A')::text, pg_temp.id('g5')::text) || ' ' || pg_temp.g('SQL.withdrawConsent', gen_random_uuid()::text, pg_temp.id('A')::text, pg_temp.id('g5')::text), 'OK 0 OK 0 OK 0', 'SQL.withdrawConsent: and the consent; both again raise nothing');
select pg_temp.op();
set local role trace_candidate;
execute "SQL.setClaims"(pg_temp.gc('g5p'));
select is((select concat_ws('|', j ->> 'invitation_status', j ->> 'consent_language', j ->> 'withdrawal_status', j ->> 'extra_time_status', j ->> 'start_photo_stored', j ->> 'voice_answers') from pg_temp.gj('SQL.status') as j), 'withdrawn|en|recorded|auto_approved|false|[]', 'SQL.status: the withdrawal and the request, for a portal token');
select pg_temp.op();

-- ===== consent_grant_exp: a drive row without a window raises (§4.3, DB-SR-3) =====
-- The guards never leave a scheduled-mode invitation without its slot, so this takes them off (last: rolled back with all).
select pg_temp.op();
set constraints all immediate;
alter table public.invitations disable trigger user;
update public.invitations set slot_id = null where id = pg_temp.id('w2');
select is(pg_temp.val(format('select private.consent_grant_exp(%L, %L)::text', pg_temp.id('A'), pg_temp.id('w2'))), '42501 TRACE_GUARD: the invitation has no start window', 'DB-SR-3: a scheduled-mode invitation without a slot has no grant');
-- The INSERT policy on its own (the guard, which answers first, is off): gq's plain inserts for the foreign rows, since
-- ON CONFLICT also applies the SELECT policy to the new row and would hide a weak INSERT policy.
alter table public.consents disable trigger consents_guard;
set local role trace_candidate;
execute "SQL.setClaims"(pg_temp.gc('g1'));
select is(pg_temp.try((select a4 from gq)), '42501 new row violates row-level security policy for table "consents"', 'consents_insert_candidate: alone refuses another candidate');
select is(pg_temp.try((select b1 from gq)), '42501 new row violates row-level security policy for table "consents"', 'consents_insert_candidate: alone refuses another org');
select pg_temp.op();
set local role trace_candidate;
execute "SQL.setClaims"(pg_temp.gc('g4s'));
select is(pg_temp.g('SQL.insertConsent', pg_temp.id('g_c3')::text, pg_temp.id('A')::text, pg_temp.id('g4')::text, pg_temp.gv('tv'), pg_temp.gv('rv'), pg_temp.gv('nv'), repeat('d', 64), 'en'), '42501 new row violates row-level security policy for table "consents"', 'consents_insert_candidate: alone refuses a session token');
select pg_temp.op();
select * from finish();
rollback;
