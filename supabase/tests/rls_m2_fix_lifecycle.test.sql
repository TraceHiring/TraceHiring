-- rls_m2_fix_lifecycle (docs/reviews/M2.md M2-REV-1, M2-REV-2, M2-REV-9, M2-REV-17, M2-REV-20; spec specs/m2-scheduling-invites.md §3.2 invitations, slots, outbound_messages; §4; rule 9; R2-15, R2-16, R3-1, R3-10, R4-2, R5-13, R5-43, R5-59, M2-11, M2-13, E24). Regression tests of the M2 FIX lifecycle stream, written red first. The api statements are run verbatim as trace_api. Synthetic data.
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
select plan(113);
-- Fixtures: ta = a 10x version (A1); drive ds (scheduled mode; slots s1 at +48 h and s2 at +72 h with 5 seats, s3 at
-- +50 h with 1 seat; reminders 24 h and 1 h). Candidates c1 to c20 in A1.
select pg_temp.pooltv('ta', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.drive('ds', 'ta', 'scheduled');
select pg_temp.slot('s1', 'ds', 48, 5);
select pg_temp.slot('s2', 'ds', 72, 5);
select pg_temp.slot('s3', 'ds', 50, 1);
update public.drives set status = 'scheduled' where id = pg_temp.id('ds');
select pg_temp.cand('c' || n, pg_temp.id('A'), pg_temp.id('A1')) from generate_series(1, 20) as n;
-- plan(invitation): its messages as purpose:status in send order (read on the operator path).
create function pg_temp.plan(p_inv text) returns text language sql as $f$
  select coalesce(string_agg(m.purpose || ':' || m.status, ',' order by m.scheduled_for, m.purpose, m.idempotency_key), '')
  from public.outbound_messages as m where m.invitation_id = pg_temp.id(p_inv)
$f$;
-- booked(slot): the slot's booked count (read on the operator path).
create function pg_temp.booked(p_slot text) returns int language sql as $f$
  select s.booked from public.slots as s where s.id = pg_temp.id(p_slot)
$f$;
-- declare_adult(invitation, answer): the declareAdult statement (today candidate-gateway/sql.ts, as trace_candidate) under
-- the role setting of trace_api bound to the invitation's org, past the grant it lost (B-30): what the guard's api arm does
-- with an answer at any status. Returns the RETURNING status, 'none' for no row, or the error.
create function pg_temp.past_val(p_sql text) returns text language plpgsql security definer as $f$
declare v text;
begin
  execute p_sql into v;
  return v;
end
$f$;
grant execute on function pg_temp.past_val(text) to public;
create function pg_temp.declare_adult(p_inv text, p_adult boolean) returns text language plpgsql as $f$
declare v_org uuid; v_status text;
begin
  perform pg_temp.op();
  select i.org_id into v_org from public.invitations as i where i.id = pg_temp.id(p_inv);
  perform pg_temp.api(v_org);
  v_status := pg_temp.past_val(format('update public.invitations set adult_self_declared = %L::boolean where org_id = %L and id = %L and adult_self_declared is null returning status::text as status',
    p_adult, v_org, pg_temp.id(p_inv)));
  perform pg_temp.op();
  return coalesce(v_status, 'none');
exception when others then
  perform pg_temp.op();
  return sqlstate || ' ' || sqlerrm;
end
$f$;
-- mark_expired(invitation): the api's markExpired statement verbatim (store.ts SQL.markExpired as of f9010f3), as
-- trace_api bound to the invitation's org. Returns 'expired' for the row it moved, 'none' for no row, or the error.
create function pg_temp.mark_expired(p_inv text) returns text language plpgsql as $f$
declare v_org uuid; v_id uuid;
begin
  perform pg_temp.op();
  select i.org_id into v_org from public.invitations as i where i.id = pg_temp.id(p_inv);
  perform pg_temp.api(v_org);
  execute 'update public.invitations set status = ''expired'' where org_id = $1 and id = $2 and session_id is null and status in (''created'', ''sent'', ''otp_verified'') returning id'
    into v_id using v_org, pg_temp.id(p_inv);
  perform pg_temp.op();
  return case when v_id is null then 'none' else 'expired' end;
exception when others then
  perform pg_temp.op();
  return sqlstate || ' ' || sqlerrm;
end
$f$;
grant execute on function pg_temp.plan(text), pg_temp.booked(text), pg_temp.declare_adult(text, boolean),
  pg_temp.mark_expired(text) to public;

-- ===== M2-REV-2: a self-declared minor releases the seat and its planned messages (rule 9 side effects) =====
select pg_temp.dinv('m1', 'ds', 's1', 'c1');
select is(pg_temp.booked('s1') || '|' || pg_temp.plan('m1'), '1|invite:planned,reminder:planned,reminder:planned', 'setup: m1 holds a seat on s1 and three planned messages');
select is(pg_temp.declare_adult('m1', false), 'blocked_age', 'rule 9: the declareAdult statement with false returns blocked_age (the guard sets it)');
select is((select status || '|' || age_block_source from public.invitations where id = pg_temp.id('m1')), 'blocked_age|self_declared', 'rule 9: the row is blocked by the self-declared answer');
select is(pg_temp.booked('s1'), 0, 'M2-REV-2: the self-declared minor''s seat is released (the statement names only adult_self_declared)');
select is(pg_temp.plan('m1'), 'invite:cancelled,reminder:cancelled,reminder:cancelled', 'M2-REV-2: and every planned message is cancelled');
select pg_temp.dinv('m3', 'ds', 's3', 'c3');
select is(pg_temp.declare_adult('m3', false), 'blocked_age', 'setup: a minor on the one-seat slot s3');
select is(pg_temp.try($$select pg_temp.dinv('m4', 'ds', 's3', 'c4')$$), 'OK 1', 'M2-REV-2: the freed seat of a full slot goes to the next adult');
select pg_temp.api(pg_temp.id('A'));
select matches(pg_temp.try(format($$update public.invitations set status = 'otp_verified' where id = %L$$, pg_temp.id('m1'))), '^42501 TRACE_GUARD: the invitation is in a terminal state', 'rule 9: the blocked minor cannot move on to OTP');
select matches(pg_temp.past_grants(format($$update public.invitations set session_id = gen_random_uuid() where id = %L$$, pg_temp.id('m1'))), '^42501 TRACE_GUARD: the invitation is in a terminal state', 'rule 9: nor get a session');
select pg_temp.op();
select is(pg_temp.declare_adult('m1', true), 'none', 'rule 9: the answer is set once (a second declareAdult matches no row)');
select pg_temp.dinv('m2', 'ds', 's2', 'c2');
select is(pg_temp.declare_adult('m2', true), 'created', 'control: an adult answer keeps the status');
select is(pg_temp.booked('s2') || '|' || pg_temp.plan('m2'), '1|invite:planned,reminder:planned,reminder:planned', 'control: the adult keeps the seat and the plan');

-- ===== M2-REV-9: blocked_age and expired release the seat and cancel the plan (as trace_api, the api's shapes) =====
-- blocked_age from the inviter: the row never takes a seat and plans nothing. blocked_age from the candidate's own
-- answer (declareAdult false) is the M2-REV-2 section above.
select pg_temp.op();
insert into public.invitations (org_id, test_id, test_version_id, drive_id, slot_id, candidate_ref_id, link_token_hash, adult_confirmed_by_inviter, expires_at)
  select d.org_id, d.test_id, d.default_test_version_id, d.id, pg_temp.id('s2'), pg_temp.id('c5'), pg_temp.h('l-b1'), false, now() + interval '1 day'
  from public.drives as d where d.id = pg_temp.id('ds');
insert into pg_temp.ids select 'b1', id from public.invitations where link_token_hash = pg_temp.h('l-b1');
select is((select status || '|' || age_block_source from public.invitations where id = pg_temp.id('b1')), 'blocked_age|inviter', 'rule 9: an inviter "not 18+" row is blocked_age from the start');
select is(pg_temp.booked('s2'), 1, 'M2-REV-9: an inviter-blocked row holds no seat (s2 keeps only m2''s)');
select is(pg_temp.plan('b1'), '', 'M2-REV-9: and plans no message');
-- expired through the api's markExpired statement: a created row, then a consented row that never started.
select pg_temp.dinv('e1', 'ds', 's1', 'c6');
select is(pg_temp.booked('s1') || '|' || pg_temp.plan('e1'), '1|invite:planned,reminder:planned,reminder:planned', 'setup: e1 holds a seat on s1 and three planned messages');
select is(pg_temp.mark_expired('e1'), 'expired', 'M2-REV-9: the api expires the created row');
select is(pg_temp.booked('s1'), 0, 'M2-REV-9: expiry releases the seat');
select is(pg_temp.plan('e1'), 'invite:cancelled,reminder:cancelled,reminder:cancelled', 'M2-REV-9: and cancels every planned message');
select pg_temp.dinv('e2', 'ds', 's2', 'c7');
select pg_temp.consent('e2');
select is((select status::text || '|' || pg_temp.booked('s2') from public.invitations where id = pg_temp.id('e2')), 'otp_verified|2', 'setup: e2 consented (no session) and holds a seat on s2');
select is(pg_temp.mark_expired('e2'), 'expired', 'M2-REV-9: the api expires the consented, never-started row');
select is(pg_temp.booked('s2') || '|' || pg_temp.plan('e2'), '1|invite:cancelled,reminder:cancelled,reminder:cancelled', 'M2-REV-9: its seat is released and its plan cancelled');

-- ===== M2-REV-1: a cancelled drive plans and sends nothing more (§4, E24, R5-13, R5-59, M2-11) =====
-- Drive dc (scheduled mode; slots cs1 at +48 h, cs2 at +72 h) with k1 to k4 on cs1. k3's invite is claimed before the
-- cancel (a message already queued when the recruiter cancels), as is m2's invite on the scheduled drive ds.
select pg_temp.drive('dc', 'ta', 'scheduled');
select pg_temp.slot('cs1', 'dc', 48, 5);
select pg_temp.slot('cs2', 'dc', 72, 5);
update public.drives set status = 'scheduled' where id = pg_temp.id('dc');
select pg_temp.dinv('k' || n, 'dc', 'cs1', 'c' || (7 + n)) from generate_series(1, 4) as n;
-- queue(invitation, purpose): claim the invitation's first planned message of that purpose on the operator path (as
-- the claim stage would). Records <invitation>_<purpose>_msg and <invitation>_<purpose>_claim.
create function pg_temp.queue(p_inv text, p_purpose text) returns void language plpgsql as $f$
declare v_id uuid := pg_temp.msg(p_inv, p_purpose); v_claim uuid := gen_random_uuid();
begin
  perform pg_temp.op();
  update public.outbound_messages set status = 'queued', queued_at = now(), claim_id = v_claim where id = v_id;
  insert into pg_temp.ids values (p_inv || '_' || p_purpose || '_msg', v_id), (p_inv || '_' || p_purpose || '_claim', v_claim);
end
$f$;
-- msg(invitation, purpose): the invitation's first planned message of that purpose.
create function pg_temp.msg(p_inv text, p_purpose text) returns uuid language sql as $f$
  select m.id from public.outbound_messages as m
  where m.invitation_id = pg_temp.id(p_inv) and m.purpose = p_purpose and m.status = 'planned'
  order by m.scheduled_for, m.id limit 1
$f$;
grant execute on function pg_temp.queue(text, text), pg_temp.msg(text, text) to public;
select pg_temp.queue('k3', 'invite');
select pg_temp.queue('m2', 'invite');
select pg_temp.u('recruiter');
select is(pg_temp.try(format($$update public.drives set status = 'cancelled' where id = %L$$, pg_temp.id('dc'))), 'OK 1', 'setup: the recruiter cancels drive dc');
select matches(pg_temp.try(format($$update public.invitations set invite_resend_no = 1 where id = %L$$, pg_temp.id('k1'))), '^42501 TRACE_GUARD: the drive is not scheduled', 'M2-REV-1: "Resend invite" on a cancelled drive is refused');
select matches(pg_temp.try(format($$select public.reschedule_invitation(%L, %L)$$, pg_temp.id('k1'), pg_temp.id('cs2'))), '^42501 TRACE_GUARD: the drive is not scheduled', 'M2-REV-1: "Move to slot" on a cancelled drive is refused');
select pg_temp.op();
select is(pg_temp.plan('k1') || '|' || pg_temp.booked('cs1') || '|' || pg_temp.booked('cs2'), 'invite:cancelled,reminder:cancelled,reminder:cancelled|4|0', 'M2-REV-1: nothing was planned and no seat moved');
select pg_temp.u('recruiter');
select is(pg_temp.try(format($$update public.invitations set status = 'revoked' where id = %L$$, pg_temp.id('k2'))), 'OK 1', 'R5-59: a revoke on a cancelled drive still works (revoke-not-started)');
select pg_temp.op();
select is(pg_temp.booked('cs1'), 3, 'R5-59: and releases the seat');
select pg_temp.api(pg_temp.id('A'));
select matches(pg_temp.try(format($$select private.self_reschedule(%L, %L, %L)$$, pg_temp.id('A'), pg_temp.id('k4'), pg_temp.id('cs2'))), '^42501 TRACE_GUARD: self-reschedule is off for this drive', 'M2-REV-1: the candidate''s self-reschedule on a cancelled drive is refused (the api check, schedule.ts)');
select pg_temp.op();
select is(pg_temp.plan('k4') || '|' || pg_temp.booked('cs2'), 'invite:cancelled,reminder:cancelled,reminder:cancelled|0', 'M2-REV-1: nothing planned, no seat taken');
select pg_temp.w('trace_messaging_worker', pg_temp.id('A'));
select is((select drive_status::text from private.message_send_context(pg_temp.id('A'), pg_temp.id('k3_invite_msg'), pg_temp.id('k3_invite_claim'))), 'cancelled', 'M2-REV-1: the send context of a message queued before the cancel names the drive status');
select is((select drive_status::text from private.message_send_context(pg_temp.id('A'), pg_temp.id('m2_invite_msg'), pg_temp.id('m2_invite_claim'))), 'scheduled', 'M2-REV-1: and a scheduled drive''s');
select pg_temp.op();
-- The planner itself plans nothing for a non-scheduled drive, whoever moves the row (defence in depth under the guard):
-- the guard is switched off inside this rolled-back transaction only, as the D1 backfill in migration M2-a does.
alter table public.invitations disable trigger invitations_guard;
select pg_temp.u('recruiter');
update public.invitations set invite_resend_no = 1, slot_id = pg_temp.id('cs2') where id = pg_temp.id('k1');
select pg_temp.op();
alter table public.invitations enable always trigger invitations_guard;
select is(pg_temp.plan('k1'), 'invite:cancelled,reminder:cancelled,reminder:cancelled', 'M2-REV-1: plan_messages plans no invite, reminder or reschedule message for a cancelled drive');
-- A-review db F3: the cancel locks the drive's live invitations in id order before it cancels, so a staff move or resend
-- that read the drive as scheduled commits first and its new planned rows are cancelled too (the race needs committed
-- rows in two sessions; pinned here, the behaviour above and in rls_m2_messages E24).
select ok(pg_get_functiondef('private.drives_cancel_messages()'::regprocedure) ~ 'perform 1 from public\.invitations as i\s+where i\.org_id = new\.org_id and i\.drive_id = new\.id and i\.status in \(''created'', ''sent'', ''otp_verified'', ''started''\)\s+order by i\.id\s+for update;\s+update public\.outbound_messages', 'M2-REV-1 (db F3): drives_cancel_messages locks the live invitations in id order before cancelling');

-- A-review spec F2: the same three refusals on a closed drive, dl (the cancelled one is above).
select pg_temp.drive('dl', 'ta', 'scheduled');
select pg_temp.slot('ls1', 'dl', 48, 5);
select pg_temp.slot('ls2', 'dl', 72, 5);
update public.drives set status = 'scheduled' where id = pg_temp.id('dl');
select pg_temp.cand('c' || n, pg_temp.id('A'), pg_temp.id('A1')) from generate_series(24, 25) as n;
select pg_temp.dinv('l1', 'dl', 'ls1', 'c24');
select pg_temp.dinv('l2', 'dl', 'ls1', 'c25');
update public.drives set status = 'closed' where id = pg_temp.id('dl');
select pg_temp.u('recruiter');
select matches(pg_temp.try(format($$update public.invitations set invite_resend_no = 1 where id = %L$$, pg_temp.id('l1'))), '^42501 TRACE_GUARD: the drive is not scheduled', 'M2-REV-1 (spec F2): "Resend invite" on a closed drive is refused');
select matches(pg_temp.try(format($$select public.reschedule_invitation(%L, %L)$$, pg_temp.id('l1'), pg_temp.id('ls2'))), '^42501 TRACE_GUARD: the drive is not scheduled', 'M2-REV-1 (spec F2): "Move to slot" on a closed drive is refused');
select pg_temp.api(pg_temp.id('A'));
select matches(pg_temp.try(format($$select private.self_reschedule(%L, %L, %L)$$, pg_temp.id('A'), pg_temp.id('l2'), pg_temp.id('ls2'))), '^42501 TRACE_GUARD: self-reschedule is off for this drive', 'M2-REV-1 (spec F2): the candidate''s self-reschedule on a closed drive is refused');
select pg_temp.op();
select is(pg_temp.plan('l1') || '|' || pg_temp.plan('l2') || '|' || pg_temp.booked('ls1') || '|' || pg_temp.booked('ls2'), 'invite:planned,reminder:planned,reminder:planned|invite:planned,reminder:planned,reminder:planned|2|0', 'M2-REV-1 (spec F2): nothing new was planned and no seat moved');

-- ===== M2-REV-17: a draft scheduled-mode drive with slots can be deleted (§3.4 drives D; the slots cascade) =====
-- One draft drive with one slot per deleting persona (drives_delete_staff: owner, admin, recruiter of the workspace; the
-- operator path), and one, dd_x, that the denied personas try.
select pg_temp.drive('dd_' || p, 'ta', 'scheduled') from unnest(array['owner', 'admin', 'recruiter', 'op', 'x']) as p;
select pg_temp.slot('dds_' || p, 'dd_' || p, 48, 5) from unnest(array['owner', 'admin', 'recruiter', 'op', 'x']) as p;
select pg_temp.u('owner');
select is(pg_temp.try(format('delete from public.drives where id = %L', pg_temp.id('dd_owner'))), 'OK 1', 'M2-REV-17: D owner deletes a draft drive with a slot');
select pg_temp.u('admin');
select is(pg_temp.try(format('delete from public.drives where id = %L', pg_temp.id('dd_admin'))), 'OK 1', 'M2-REV-17: D admin deletes a draft drive with a slot');
select pg_temp.u('recruiter');
select is(pg_temp.try(format('delete from public.drives where id = %L', pg_temp.id('dd_recruiter'))), 'OK 1', 'M2-REV-17: D recruiter deletes a draft drive with a slot');
select pg_temp.op();
select is(pg_temp.try(format('delete from public.drives where id = %L', pg_temp.id('dd_op'))), 'OK 1', 'M2-REV-17: D the operator path deletes a draft drive with a slot');
select is((select count(*)::int from public.slots where id in (pg_temp.id('dds_owner'), pg_temp.id('dds_admin'), pg_temp.id('dds_recruiter'), pg_temp.id('dds_op'))), 0, 'M2-REV-17: the slots go with their drives');
select pg_temp.u('reviewer');
select is(pg_temp.try(format('delete from public.drives where id = %L', pg_temp.id('dd_x'))), 'OK 0', 'M2-REV-17: D reviewer deletes nothing');
select pg_temp.u('hm');
select is(pg_temp.try(format('delete from public.drives where id = %L', pg_temp.id('dd_x'))), 'OK 0', 'M2-REV-17: D hiring manager deletes nothing');
select pg_temp.u('ws_recruiter');
select is(pg_temp.try(format('delete from public.drives where id = %L', pg_temp.id('dd_x'))), 'OK 0', 'M2-REV-17: D a recruiter of another workspace deletes nothing');
select pg_temp.u('b_admin');
select is(pg_temp.try(format('delete from public.drives where id = %L', pg_temp.id('dd_x'))), 'OK 0', 'M2-REV-17: D an admin of another org deletes nothing');
select pg_temp.u('owner');
select is(pg_temp.try(format('delete from public.drives where id = %L', pg_temp.id('ds'))), 'OK 0', 'M2-REV-17: D a scheduled drive is not deleted, even by the owner');
select pg_temp.op();
select is((select count(*)::int from public.drives where id in (pg_temp.id('dd_x'), pg_temp.id('ds'))) || '|' || (select count(*)::int from public.slots where drive_id in (pg_temp.id('dd_x'), pg_temp.id('ds'))), '2|4', 'M2-REV-17: the denied drives and their slots are all still there');
select pg_temp.u('reviewer');
select is(pg_temp.try(format('delete from public.slots where id = %L', pg_temp.id('dds_x'))), 'OK 0', 'M2-REV-17: a direct slot delete by a denied persona still deletes nothing');
select pg_temp.op();

-- ===== M2-REV-20: extending an open-window drive's deadline re-plans its unsent reminders (R3-10, M2-13, R4-2) =====
-- The recruiter's UPDATE only marks the live invitations (plan_no + 1, reminders_stale); the messaging worker's
-- private.replan_stale_reminders does the message writes (A-review db F1). Open-window drives: dw (reminders 24 h and
-- 1 h) with w1 (its 24 h reminder already sent), w2, w3 (revoked), w4 (consented), w5 (a self-declared minor, rule 9)
-- and w6 (consented, starts between the extension and the worker's pass); dw2 and dw3 (48 h and 24 h) with y1 and y2;
-- dw4 with q1 (cancelled before the pass); dw5 with q2 (closed before the pass). The scheduled-mode drive ds is
-- extended too (m2 on s2).
select pg_temp.drive(k, 'ta', 'open_window', 'scheduled') from unnest(array['dw', 'dw2', 'dw3', 'dw4', 'dw5']) as k;
update public.drives set reminder_offsets = '{48 hours, 24 hours}' where id in (pg_temp.id('dw2'), pg_temp.id('dw3'));
select pg_temp.cand('c' || n, pg_temp.id('A'), pg_temp.id('A1')) from generate_series(21, 23) as n;
select pg_temp.dinv('w' || n, 'dw', null, 'c' || (12 + n)) from generate_series(1, 4) as n;
select pg_temp.dinv('w5', 'dw', null, 'c12');
select pg_temp.dinv('w6', 'dw', null, 'c20');
select pg_temp.dinv('y1', 'dw2', null, 'c17');
select pg_temp.dinv('y2', 'dw3', null, 'c21');
select pg_temp.dinv('q1', 'dw4', null, 'c22');
select pg_temp.dinv('q2', 'dw5', null, 'c23');
select pg_temp.consent('w4');
select pg_temp.consent('w6');
select pg_temp.queue('w1', 'reminder');
select pg_temp.w('trace_messaging_worker', pg_temp.id('A'));
select private.record_send(pg_temp.id('A'), pg_temp.id('w1_reminder_msg'), pg_temp.id('w1_reminder_claim'), 'loadsim', 'pm-w1-r24');
select pg_temp.op();
-- messages(): a fingerprint of every message row of org A that changes on any write to one of them, even a write of the
-- same values (the row moves).
create function pg_temp.messages() returns text language sql as $f$
  select count(*) || ':' || md5(string_agg(m.ctid::text || m::text, ',' order by m.id))
  from public.outbound_messages as m where m.org_id = pg_temp.id('A')
$f$;
-- marks(invitations): "key:plan_no:reminders_stale" for each, in the given order.
create function pg_temp.marks(p_invs text[]) returns text language sql as $f$
  select string_agg(k || ':' || i.plan_no || ':' || i.reminders_stale, ' ' order by o)
  from unnest(p_invs) with ordinality as x(k, o) join public.invitations as i on i.id = pg_temp.id(k)
$f$;
-- reminders(invitation): its planned reminders' times, in order.
create function pg_temp.reminders(p_inv text) returns timestamptz[] language sql as $f$
  select array_agg(m.scheduled_for order by m.scheduled_for) from public.outbound_messages as m
  where m.invitation_id = pg_temp.id(p_inv) and m.purpose = 'reminder' and m.status = 'planned'
$f$;
-- claimed(purpose): whose messages of that purpose on the drives dw to dw5 and ds the claim would take 40 days from now
-- (operator path time travel); the claim itself is undone.
create function pg_temp.claimed(p_purpose text) returns text language plpgsql as $f$
declare v text;
begin
  select string_agg(k.k, ',' order by k.k) into v
  from private.claim_due_messages(now() + interval '40 days', 1000) as c
  join public.outbound_messages as m on m.id = c.id
  join pg_temp.ids as k on k.v = m.invitation_id
  where m.purpose = p_purpose
    and m.drive_id in (select pg_temp.id(d) from unnest(array['dw', 'dw2', 'dw3', 'dw4', 'dw5', 'ds']) as d);
  raise exception using errcode = 'ZZ001', message = coalesce(v, '');
exception when sqlstate 'ZZ001' then
  return sqlerrm;
end
$f$;
-- before: the deadlines, w1's planned 1 h reminder and m2's plan, read before the extension.
create table pg_temp.before (k text primary key, ts timestamptz, id uuid, v text);
insert into pg_temp.before (k, ts) select k, d.deadline_at from unnest(array['dw', 'dw2']) as k join public.drives as d on d.id = pg_temp.id(k);
insert into pg_temp.before (k, id) select 'w1_r1', pg_temp.msg('w1', 'reminder');
insert into pg_temp.before (k, v) select 'm2', pg_temp.plan('m2');
grant select on pg_temp.before to public;
select pg_temp.u('recruiter');
select is(pg_temp.try(format($$update public.invitations set status = 'revoked' where id = %L$$, pg_temp.id('w3'))), 'OK 1', 'setup: the recruiter revokes w3');
select is(pg_temp.declare_adult('w5', false), 'blocked_age', 'setup: w5 declares being under 18');
insert into pg_temp.before (k, v) select 'messages', pg_temp.messages();
select pg_temp.u('recruiter');
select is(pg_temp.try(format($$update public.drives set deadline_at = deadline_at + interval '2 days' where id = %L$$, pg_temp.id('dw'))) || '|' || pg_temp.try(format($$update public.drives set deadline_at = deadline_at + interval '1 day' where id in (%L, %L, %L)$$, pg_temp.id('dw4'), pg_temp.id('dw5'), pg_temp.id('ds'))), 'OK 1|OK 3', 'setup: the recruiter extends dw by two days, dw4, dw5 and ds by one');
select is((select string_agg(pg_temp.try(format($$update public.drives set deadline_at = deadline_at + interval '12 hours' where id = %L$$, pg_temp.id(k))), '|') from unnest(array['dw2', 'dw2', 'dw3']) as k), 'OK 1|OK 1|OK 1', 'setup: and dw2 twice by 12 hours before the worker runs, dw3 once');
select pg_temp.op();
select is(pg_temp.messages(), (select v from pg_temp.before where k = 'messages'), 'M2-REV-20 (db F1): the extension itself writes no message row, however many invitations the drive has');
select is(pg_temp.marks(array['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'y1', 'y2', 'q1', 'q2', 'm2']), 'w1:1:true w2:1:true w3:0:false w4:1:true w5:0:false w6:1:true y1:2:true y2:1:true q1:1:true q2:1:true m2:0:false', 'M2-REV-20: each extension gives a live open-window invitation a new plan number and marks its reminders stale; a revoked, a blocked_age and a scheduled-mode one keep theirs');
select is((select count(*)::int from public.invitations as i join public.drives as d on d.id = i.drive_id where i.id in (pg_temp.id('w1'), pg_temp.id('y1'), pg_temp.id('m2')) and i.expires_at = d.deadline_at + interval '7 days'), 3, 'R3-10: the same write still moves the expiry, scheduled mode included');
select pg_temp.api(pg_temp.id('A'));
select is(pg_temp.past_grants(format($$update public.invitations set session_id = gen_random_uuid() where id = %L$$, pg_temp.id('w6'))) || '|' || pg_temp.try(format($$update public.invitations set status = 'started', started_at = now() where id = %L$$, pg_temp.id('w6'))), 'OK 1|OK 1', 'setup: w6 starts before the worker runs');
select pg_temp.op();
select is(pg_temp.claimed('reminder'), 'm2,m2,m4,m4,w6,w6', 'M2-REV-20: a due reminder of a stale live invitation is not claimed (its time is the old deadline''s); other drives'' reminders and a started invitation''s are, as before');
select is(pg_temp.claimed('invite') like '%w2%', true, 'M2-REV-20: only reminders wait for the re-plan: the stale invitation''s invite is still claimed');
select pg_temp.u('recruiter');
select is(pg_temp.try(format($$update public.drives set status = 'cancelled' where id = %L$$, pg_temp.id('dw4'))) || '|' || pg_temp.try(format($$update public.drives set status = 'closed' where id = %L$$, pg_temp.id('dw5'))), 'OK 1|OK 1', 'setup: dw4 is cancelled and dw5 closed before the worker runs');
select pg_temp.w('trace_messaging_worker', null);
select is(private.replan_stale_reminders(2), 2, 'M2-REV-20: the worker (no job org) re-plans at most p_limit invitations');
select is(private.replan_stale_reminders(500), 5, 'M2-REV-20: the next batch takes the rest: every live stale invitation, not the started one');
select pg_temp.op();
select is(pg_temp.marks(array['w1', 'w2', 'w4', 'w6', 'y1', 'y2', 'q1', 'q2']), 'w1:1:false w2:1:false w4:1:false w6:1:true y1:2:false y2:1:false q1:1:false q2:1:false', 'M2-REV-20: the mark is cleared, on a cancelled and a closed drive too');
select is((select m.status || '|' || (m.scheduled_for = b.ts - interval '24 hours')::text from public.outbound_messages as m, pg_temp.before as b where m.id = pg_temp.id('w1_reminder_msg') and b.k = 'dw'), 'sent|true', 'M2-REV-20: a reminder already sent is untouched');
select is((select m.status from public.outbound_messages as m join pg_temp.before as b on b.id = m.id where b.k = 'w1_r1'), 'cancelled', 'M2-REV-20: the unsent reminder planned from the old deadline is cancelled');
select is(pg_temp.reminders('w1'), (select array[d.deadline_at - interval '24 hours', d.deadline_at - interval '1 hour'] from public.drives as d where d.id = pg_temp.id('dw')), 'M2-REV-20: new reminders at 24 h and 1 h before the new deadline');
select is((select count(*)::int from public.outbound_messages as m where m.invitation_id = pg_temp.id('w1') and m.status = 'planned' and m.purpose = 'reminder' and m.idempotency_key = m.invitation_id::text || ':reminder:1:' || floor(extract(epoch from m.scheduled_for))::bigint), 2, 'R4-2: the new reminders carry invitation:reminder:plan_no:epoch keys with the new plan number');
select is(pg_temp.plan('w2'), 'invite:planned,reminder:cancelled,reminder:cancelled,reminder:planned,reminder:planned', 'M2-REV-20: an invitation with nothing sent: both old reminders cancelled, two new ones planned');
select is((select count(*)::int from public.outbound_messages where invitation_id = pg_temp.id('w3') and status = 'planned'), 0, 'M2-REV-20: a revoked invitation gets nothing re-planned');
select is((select count(*)::int from public.outbound_messages where invitation_id = pg_temp.id('w5') and status = 'planned'), 0, 'rule 9 (sec F4): a blocked_age invitation has nothing planned after an extension and the worker''s pass');
select is(pg_temp.reminders('w4'), pg_temp.reminders('w2'), 'M2-REV-20: a consented invitation is re-planned too');
select is(pg_temp.plan('y1'), 'invite:planned,reminder:cancelled,reminder:cancelled,reminder:planned,reminder:planned', 'M2-REV-20: two extensions before one pass: the original reminders are cancelled and one new set is planned');
select is(pg_temp.reminders('y1'), (select array[b.ts - interval '24 hours', b.ts] from pg_temp.before as b where b.k = 'dw2'), 'M2-REV-20: y1''s reminders are 48 h and 24 h before its final deadline');
select is(pg_temp.plan('q1') || ' ' || pg_temp.plan('q2'), 'invite:cancelled,reminder:cancelled,reminder:cancelled invite:planned,reminder:cancelled,reminder:cancelled', 'M2-REV-20: a drive cancelled or closed since the extension gets no new reminder');
select is(pg_temp.plan('m2'), (select v from pg_temp.before where k = 'm2'), 'M2-REV-20: a scheduled-mode drive''s reminders (anchored to the slot) are unaffected');
select is((select count(*)::int from public.audit_log as a join public.outbound_messages as m on m.id = a.object_id where m.invitation_id = pg_temp.id('w2') and a.action = 'message.cancelled' and a.actor_kind = 'system'), 2, 'R2-21: the worker''s two cancellations of w2''s reminders are audited as the system');
update pg_temp.before set v = pg_temp.messages() where k = 'messages';
select pg_temp.w('trace_messaging_worker', null);
select is(private.replan_stale_reminders(500), 0, 'M2-REV-20: a second pass finds nothing to do');
select pg_temp.op();
select is(pg_temp.messages(), (select v from pg_temp.before where k = 'messages'), 'M2-REV-20: and writes nothing');
-- A-review db F2: y2 (offsets 48 h and 24 h) was extended by 12 hours and re-planned; a second 12-hour extension and
-- pass put its 48 h reminder on the original plan's 24 h time, whose cancelled row a key without the new plan number
-- would have repeated (the reminder was lost for good).
select pg_temp.u('recruiter');
select is(pg_temp.try(format($$update public.drives set deadline_at = deadline_at + interval '12 hours' where id = %L$$, pg_temp.id('dw3'))), 'OK 1', 'setup: the recruiter extends dw3 by another 12 hours after the pass');
select pg_temp.op();
select is(pg_temp.marks(array['y2']), 'y2:2:true', 'M2-REV-20: an extension after the pass marks the invitation stale again');
select pg_temp.w('trace_messaging_worker', null);
select is(private.replan_stale_reminders(1), 1, 'M2-REV-20: and the next pass takes it');
select pg_temp.op();
select is(pg_temp.reminders('y2'), (select array[d.deadline_at - interval '48 hours', d.deadline_at - interval '24 hours'] from public.drives as d where d.id = pg_temp.id('dw3')), 'M2-REV-20 (db F2): after two 12-hour extensions both reminders are planned (no key collision with a cancelled row)');
-- Who may run the pass.
select is((select string_agg(r, ',') from unnest(array['authenticated', 'trace_api', 'trace_messaging_worker', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_authoring_worker', 'trace_admin_worker', 'trace_candidate', 'trace_candidate_gateway', 'anon', 'service_role']) as r where has_function_privilege(r, 'private.replan_stale_reminders(int)', 'EXECUTE')) || '|' || (select (prosecdef and array_to_string(proconfig, ',') like '%search_path=%')::text from pg_catalog.pg_proc where oid = 'private.replan_stale_reminders(int)'::regprocedure), 'trace_messaging_worker|true', 'M2-REV-20: only the messaging worker executes the re-plan, a DEFINER with a pinned search_path');
select is((select count(*)::int from pg_catalog.pg_proc where proname = 'drives_replan_reminders') + (select count(*)::int from pg_catalog.pg_trigger where tgname = 'drives_replan_reminders'), 0, 'M2-REV-20 (db F1): no re-plan trigger is left on drives');
select pg_temp.w('trace_messaging_worker', null);
select is((select string_agg(left(pg_temp.try(format('select private.replan_stale_reminders(%s)', n)), 5), ',') from unnest(array['0', '1001', 'null']) as n), '22023,22023,22023', 'M2-REV-20: the batch is 1 to 1000');
select pg_temp.u('recruiter');
select matches(pg_temp.try('select private.replan_stale_reminders(1)'), '^42501 permission denied', 'M2-REV-20: staff cannot run the re-plan');
select pg_temp.op();
-- The guard's rule for reminders_stale, per role: inv_set_as(role, invitation, set list) runs the update inside a DEFINER
-- as that role (what a function running on its behalf could do), so the guard answers, not a missing grant. w1, w2 and
-- w4 are stale again after another extension; y1 is not, and dw2's deadline moves with the follow trigger off.
create function pg_temp.inv_set(p_inv text, p_set text) returns text language plpgsql security definer as $f$
begin
  return pg_temp.try(format('update public.invitations set %s where id = %L', p_set, pg_temp.id(p_inv)));
end
$f$;
create function pg_temp.inv_set_as(p_role text, p_inv text, p_set text) returns text language plpgsql as $f$
declare v text;
begin
  case p_role
    when 'operator' then perform pg_temp.op();
    when 'authenticated' then perform pg_temp.u('recruiter');
    when 'trace_api' then perform pg_temp.api(pg_temp.id('A'));
    else perform pg_temp.w(p_role, pg_temp.id('A'));
  end case;
  v := pg_temp.inv_set(p_inv, p_set);
  perform pg_temp.op();
  return v;
end
$f$;
grant execute on function pg_temp.inv_set(text, text) to public;
update public.drives set deadline_at = deadline_at + interval '1 day' where id = pg_temp.id('dw');
select is(pg_temp.marks(array['w1', 'w2', 'w4', 'w6', 'y1']), 'w1:2:true w2:2:true w4:2:true w6:1:true y1:2:false', 'M2-REV-20: another extension marks w1, w2 and w4 again; w6, started, keeps its plan number; y1''s drive did not move');
select matches(pg_temp.inv_set_as(r, 'w1', 'reminders_stale = false'), '^42501 TRACE_GUARD: invitation identity', 'M2-REV-20: ' || r || ' cannot clear reminders_stale')
from unnest(array['authenticated', 'trace_api', 'trace_worker']) as r;
select matches(pg_temp.inv_set_as(r, 'y1', 'reminders_stale = true'), '^42501 TRACE_GUARD: invitation identity', 'M2-REV-20: ' || r || ' cannot set reminders_stale on its own')
from unnest(array['authenticated', 'trace_api', 'trace_worker', 'trace_messaging_worker', 'operator']) as r;
select matches(pg_temp.inv_set_as('trace_messaging_worker', 'w1', 'reminders_stale = false, plan_no = plan_no + 1'), '^42501 TRACE_GUARD: invitation identity', 'M2-REV-20: the messaging worker clears the mark alone, never with the plan number');
select is(pg_temp.inv_set_as('trace_messaging_worker', 'w1', 'reminders_stale = false'), 'OK 1', 'M2-REV-20: the messaging worker clears the mark');
select is(pg_temp.inv_set_as('operator', 'w2', 'reminders_stale = false'), 'OK 1', 'M2-REV-20: so does the operator path');
alter table public.drives disable trigger drives_follow_end;
update public.drives set deadline_at = deadline_at + interval '1 day' where id = pg_temp.id('dw2');
alter table public.drives enable trigger drives_follow_end;
select matches(pg_temp.inv_set_as('operator', 'y1', s), '^42501 TRACE_GUARD: invitation identity', 'R5-42: refused: ' || s)
from unnest(array[
  'plan_no = plan_no + 1, reminders_stale = true',
  'expires_at = expires_at + interval ''1 day'', plan_no = plan_no + 1',
  'expires_at = expires_at + interval ''1 day'', reminders_stale = true',
  'expires_at = expires_at + interval ''1 day'', plan_no = plan_no + 2, reminders_stale = true',
  'expires_at = expires_at + interval ''2 days'', plan_no = plan_no + 1, reminders_stale = true',
  'expires_at = expires_at + interval ''1 day'', plan_no = plan_no + 1, reminders_stale = true, language = ''hi'''
]) as s;
select is(pg_temp.inv_set_as('operator', 'y1', 'expires_at = expires_at + interval ''1 day'', plan_no = plan_no + 1, reminders_stale = true'), 'OK 1', 'R5-42: accepted: exactly the follow-end write (expires_at to the drive end + 7 days, plan_no + 1, reminders_stale)');
select is((select count(*)::int from unnest(array['authenticated', 'trace_api', 'trace_worker', 'trace_messaging_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_authoring_worker', 'trace_admin_worker', 'trace_candidate', 'trace_candidate_gateway', 'anon', 'service_role']) as r where has_column_privilege(r, 'public.invitations', 'reminders_stale', 'SELECT, INSERT, UPDATE, REFERENCES')), 0, 'rule 5: no app role reads or writes reminders_stale directly');

-- ===== M2-FIX-N1: slot moves lock both slots in id order before the row is written (R2-22) =====
-- The deadlock of two concurrent opposite moves needs two sessions on committed rows; it is proven by a rolled-back
-- two-session probe (see the stream A report) and by the lead's scripts/test-concurrency-local.mjs R2-22 race. Here: the
-- guard takes the lock (pinned), and opposite moves, staff and self-reschedule, still book exactly one seat each.
select ok(pg_get_functiondef('private.invitations_guard()'::regprocedure) ~ 'new\.plan_no := old\.plan_no \+ 1;\s+(--[^\n]*\s+)*perform 1 from public\.slots as s\s+where s\.org_id = new\.org_id and s\.drive_id = new\.drive_id\s+and s\.id in \(old\.slot_id, new\.slot_id\)\s+order by s\.id\s+for update;', 'M2-FIX-N1: the guard locks the old and new slot of the invitation''s own drive in id order (FOR UPDATE) when the slot changes (A-review sec F2: no lock on another drive''s slot before authorization)');
select pg_temp.dinv('n1', 'ds', 's1', 'c18');
select pg_temp.dinv('n2', 'ds', 's2', 'c19');
create table pg_temp.n1_before as select pg_temp.booked('s1') as b1, pg_temp.booked('s2') as b2;
grant select on pg_temp.n1_before to public;
select pg_temp.u('recruiter');
select is(pg_temp.try(format($$select public.reschedule_invitation(%L, %L)$$, pg_temp.id('n1'), pg_temp.id('s2'))) || '|' || pg_temp.try(format($$select public.reschedule_invitation(%L, %L)$$, pg_temp.id('n2'), pg_temp.id('s1'))), 'OK 1|OK 1', 'M2-FIX-N1: opposite staff moves s1 -> s2 and s2 -> s1 both go through');
select pg_temp.op();
select is((select pg_temp.booked('s1') = b1 and pg_temp.booked('s2') = b2 from pg_temp.n1_before), true, 'M2-FIX-N1: each slot keeps its seat count (one released, one booked)');
select is((select count(*)::int from public.reschedule_events where invitation_id in (pg_temp.id('n1'), pg_temp.id('n2'))), 2, 'M2-FIX-N1: one reschedule event per move');
select pg_temp.api(pg_temp.id('A'));
select is(pg_temp.try(format($$select private.self_reschedule(%L, %L, %L)$$, pg_temp.id('A'), pg_temp.id('n1'), pg_temp.id('s1'))), 'OK 1', 'M2-FIX-N1: the candidate''s self-reschedule back to s1 goes through the guard lock');
select pg_temp.op();
select is((select pg_temp.booked('s1') = b1 + 1 and pg_temp.booked('s2') = b2 - 1 from pg_temp.n1_before), true, 'M2-FIX-N1: and moves exactly one seat');
select * from finish();
rollback;
