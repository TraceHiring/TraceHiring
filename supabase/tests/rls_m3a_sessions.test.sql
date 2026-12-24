-- rls_m3a_sessions (spec specs/m3a-session-authority.md revision 3: §12 row rls_m3a_sessions; §1.6 SR-8, DB-1, DB-4, DB-5, DB-8, DB-16; §1.7 SR2-4, DB2-1, DB2-5; §4.1, §4.2, §4.3, §4.5, §4.6 I-M3a-1 to 4 and 8; AT-M3a-10, AT-M3a-12; lead rulings L6; rules 1, 2, 3, 9). RED first: written from the spec before migration M3a-a. Synthetic data.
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
-- mirror_session(org, message): private.mirror_session past its revoked EXECUTE (B-30), under the caller's role setting, so its
-- guards still answer as for the worker. The jobs write these rows themselves (workers/jobs/src/mirror).
create function pg_temp.mirror_session(p_org uuid, p_msg jsonb) returns text language sql security definer as $f$
  select private.mirror_session(p_org, p_msg)
$f$;
grant execute on function pg_temp.mirror_session(uuid, jsonb) to public;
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
select plan(156);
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
-- M3b (specs/m3b-candidate-experience.md 5.2 sessions): eight columns staff read; the integrity worker gets none of them.
create function pg_temp.m3b() returns text[] language sql immutable as $f$
  select array['accommodation_applied', 'device_policy', 'device_tier', 'extra_time_seconds', 'input_method',
    'monitoring_level', 'report_release_due_at', 'withdrawn_at']
$f$;
create function pg_temp.sorted(p_a text[]) returns text[] language sql immutable as $f$
  select array_agg(x order by x) from unnest(p_a) as x
$f$;
create function pg_temp.counters() returns text[] language sql immutable as $f$
  select array['clock_regressions', 'nonce_mismatches', 'outages_near_threshold', 'paused_edit_refusals', 'relogin_count']
$f$;
grant execute on function pg_temp.allowed(), pg_temp.m3b(), pg_temp.sorted(text[]), pg_temp.counters() to public;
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
select is((select array_agg(a.attname::text order by a.attname::text) from pg_catalog.pg_attribute as a where a.attrelid = 'public.sessions'::regclass and a.attnum > 0 and not a.attisdropped), pg_temp.sorted(pg_temp.allowed() || pg_temp.m3b() || pg_temp.counters() || 'probe_answered'::text), 'columns: sessions holds exactly the D1 columns, the ten operational columns, M3b''s eight and the five context counters (no score, band or outcome column: rules 1 and 2)');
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
select pg_temp.cand_adult(false, pg_temp.id('m1'));
select pg_temp.op();
select matches(pg_temp.sins('m1', '{"started_at": "2026-10-14 10:00:00+00", "server_deadline_at": "2026-10-14 10:30:00+00"}'), '^42501 TRACE_GUARD: no session for a blocked, expired or revoked invitation', 'rule 9: no session for a blocked invitation');
-- The same guard for the two other dead ends. No role can revoke or expire an invitation after its consent, so the rows are
-- made with the triggers off: they differ from e16 below in their status only.
select pg_temp.d1inv('dead_r', 'ta');
select pg_temp.consent('dead_r');
select pg_temp.d1inv('dead_e', 'ta');
select pg_temp.consent('dead_e');
alter table public.invitations disable trigger user;
update public.invitations set status = 'revoked' where id = pg_temp.id('dead_r');
update public.invitations set status = 'expired' where id = pg_temp.id('dead_e');
alter table public.invitations enable trigger user;
insert into pg_temp.ids values ('dead_r_sid', gen_random_uuid()), ('dead_e_sid', gen_random_uuid());
select is((select string_agg(status::text || '/' || adult_self_declared, ' ' order by status::text) from public.invitations where id in (pg_temp.id('dead_r'), pg_temp.id('dead_e'))), 'expired/true revoked/true', 'setup: a revoked and an expired invitation, both with their consent');
select matches(pg_temp.sins('dead_r', '{"started_at": "2026-10-14 10:00:00+00", "server_deadline_at": "2026-10-14 10:30:00+00"}'), '^42501 TRACE_GUARD: no session for a blocked, expired or revoked invitation', 'no session for a revoked invitation');
select matches(pg_temp.sins('dead_e', '{"started_at": "2026-10-14 10:00:00+00", "server_deadline_at": "2026-10-14 10:30:00+00"}'), '^42501 TRACE_GUARD: no session for a blocked, expired or revoked invitation', 'no session for an expired invitation');
-- E16: the start progress may land while the invitation is still otp_verified.
select pg_temp.d1inv('e16', 'ta');
select pg_temp.consent('e16');
insert into pg_temp.ids values ('e16_sid', gen_random_uuid());
select pg_temp.api(pg_temp.id('A'));
select pg_temp.fixture_session(pg_temp.id('e16'), pg_temp.id('e16_sid'));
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
select is(pg_temp.val(format('select pg_temp.mirror_session(%L, %L)', pg_temp.id('A'), (select m from msg))), 'stored', 'DB2-1: mirror_session moves an in_progress row to submitted through the new guard');
select is(pg_temp.val(format('select pg_temp.mirror_session(%L, %L)', pg_temp.id('A'), (select m from msg))), 'duplicate', 'DB2-1: its replay is a no-op');
select pg_temp.op();
select is((select state || '|' || mirror_seq || '|' || submit_kind from public.sessions where id = pg_temp.id('k10_sid')), 'submitted|2|candidate', 'DB2-1: the row is final at seq 2');
select is(has_function_privilege('trace_worker', 'private.mirror_session(uuid, jsonb)', 'EXECUTE'), false, 'DB2-1, B-30: trace_worker kept EXECUTE on mirror_session through M3a; M3b closes it');

-- ===== Column grants: the context counters reach no app role and not the integrity worker (rules 3, 6; AT-M3a-12; I-M3a-8) =====
select is(pg_temp.cols('authenticated', 'SELECT'), pg_temp.sorted(pg_temp.allowed() || pg_temp.m3b()), 'S: authenticated may read exactly the operational columns and M3b''s eight');
select is(pg_temp.cols('trace_integrity_worker', 'SELECT'), pg_temp.allowed(), 'S: trace_integrity_worker may read exactly the operational columns');
select is(pg_temp.cols('trace_quality_worker', 'SELECT'), array['id', 'org_id', 'probe_answered', 'ruleset_version_id', 'state', 'submitted_at', 'test_version_id'], 'S: trace_quality_worker reads two columns more (M4 B-9; M5: when it was submitted)');
select is(pg_temp.cols('trace_worker', 'SELECT'), pg_temp.sorted(pg_temp.allowed() || pg_temp.m3b() || pg_temp.counters() || 'probe_answered'::text), 'S: trace_worker reads every column');
select is((select count(*)::int from unnest(array['anon', 'service_role', 'trace_api', 'trace_candidate', 'trace_candidate_gateway', 'trace_authoring_worker', 'trace_admin_worker', 'trace_messaging_worker']) as r where pg_temp.cols(r, 'SELECT') || pg_temp.cols(r, 'INSERT') || pg_temp.cols(r, 'UPDATE') || pg_temp.cols(r, 'REFERENCES') <> '{}'), 0, 'grants: no other role holds anything on sessions');
select is((select count(*)::int from unnest(array['authenticated', 'trace_integrity_worker', 'trace_quality_worker']) as r where pg_temp.cols(r, 'INSERT') || pg_temp.cols(r, 'UPDATE') || pg_temp.cols(r, 'REFERENCES') <> '{}'), 0, 'grants: no reader may write');
select is(pg_temp.cols('trace_worker', 'INSERT'), (select array_agg(x order by x) from unnest(pg_temp.allowed() || pg_temp.m3b() || pg_temp.counters() || 'probe_answered'::text) as x where x not in ('workspace_id', 'test_id', 'created_at', 'report_release_due_at')), 'I: trace_worker may insert every column but the copied and stamped ones');
select is(pg_temp.cols('trace_worker', 'UPDATE'), array['accommodation_applied', 'chain_head', 'chain_length', 'clock_regressions', 'connectivity_policy', 'credited_resumes', 'credited_seconds', 'device_policy', 'device_tier', 'extra_time_seconds', 'input_method', 'last_event_seq', 'mirror_seq', 'monitoring_level', 'nonce_mismatches', 'outage_count', 'outage_seconds_total', 'outages_near_threshold', 'paused_edit_refusals', 'probe_answered', 'relogin_count', 'server_deadline_at', 'state', 'stream_count', 'submit_kind', 'submitted_at', 'suspended_at', 'withdrawn_at'], 'U: trace_worker may update the D1 columns, the deadline and the new columns (the guard refuses a policy change and a second value of a set-once column)');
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
select * from finish();
rollback;
