-- rls_m2_results (spec specs/m2-scheduling-invites.md revision 5 R5-44, R5-64 g, R5-65 b; AT-M2-29 database half; rules 1, 5, 6). RED first: written before migration 20261027070000_m2_wave2_reads.sql (Wave 2 lead part, 2026-11-28).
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
select plan(76);
-- public.results_page(p_test, p_after, p_limit): SECURITY INVOKER (staff RLS applies), quality only (rule 1), in D1's
-- score-first order (services/api/src/modules/reports/results.ts: score desc, pending last, then newest submit, then
-- report id asc), keyset pages strictly after {score, submittedAt, reportId}.
-- Fixtures: rp (org A, workspace A1) with twelve submitted sessions distinct at the millisecond except two exact ties
-- (d/e: score 75 and the same submit; p2/p3: pending and the same submit), one in-progress session with a report (x),
-- a second test rq of org A (y) and a test rb of org B (z). Times are synthetic.
select pg_temp.pooltv('rp', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.pooltv('rq', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.pooltv('rb', pg_temp.id('B'), pg_temp.id('BW'));
-- rs(key, version key, submitted at or null (in progress), score or null (no card), attach the card to the report):
-- one session through the real roles (D1 order, as pg_temp.session), its report row on the operator path (so a fixed
-- report id can order same-millisecond ties, DB-5a; the worker insert grant and RLS are covered by the D1 report tests)
-- and, with a score, the quality score and card as trace_quality_worker. Records <key> (session) and <key>_rep (report).
create function pg_temp.rs(p_key text, p_tv text, p_at timestamptz, p_score int, p_attach boolean default true,
  p_rep uuid default null) returns uuid language plpgsql as $f$
declare v_org uuid; v_ws uuid; v_test uuid; v_rs uuid; v_nv uuid; v_rep uuid; v_score uuid := gen_random_uuid();
  v_card uuid; v_inv uuid := gen_random_uuid(); v_cons uuid := gen_random_uuid(); v_sid uuid := gen_random_uuid();
  v_start timestamptz := coalesce(p_at, '2026-10-20 10:00:00+00'::timestamptz) - interval '10 minutes';
begin
  perform pg_temp.op();
  select v.org_id, v.workspace_id, v.test_id, v.ruleset_version_id, v.notice_version_id into v_org, v_ws, v_test, v_rs, v_nv
  from public.test_versions as v where v.id = pg_temp.id(p_tv);
  insert into public.invitations (id, org_id, workspace_id, test_id, test_version_id, candidate_label, contact_email,
      link_token_hash, adult_confirmed_by_inviter, status, expires_at)
    values (v_inv, v_org, v_ws, v_test, pg_temp.id(p_tv), 'Candidate 0', 'w2r-' || p_key || '@example.test',
      pg_temp.h('w2r-' || p_key), true, 'created', '2030-01-01 00:00:00+00');
  perform pg_temp.api(v_org);
  update public.invitations set status = 'sent' where id = v_inv;
  update public.invitations set status = 'otp_verified' where id = v_inv;
  perform pg_temp.cand_adult(true, v_inv);
  perform pg_temp.cand_consent(v_cons, v_inv);
  select i.session_id into v_sid from public.invitations as i where i.id = v_inv;
  update public.invitations set status = 'started', started_at = v_start where id = v_inv;
  perform pg_temp.w('trace_worker', v_org);
  insert into public.sessions (id, org_id, test_version_id, ruleset_version_id, invitation_id, consent_id, state,
      submit_kind, adult_confirmed_at_start, started_at, server_deadline_at, submitted_at, mirror_seq, receipt_ref)
    values (v_sid, v_org, pg_temp.id(p_tv), v_rs, v_inv, v_cons, case when p_at is null then 'in_progress' else 'submitted' end,
      case when p_at is not null then 'candidate' end, true, v_start, v_start + interval '31 minutes', p_at, 1,
      'RCPTW2' || upper(substr(md5(p_key), 1, 8)));
  perform pg_temp.op();
  insert into public.reports (id, org_id, session_id) values (coalesce(p_rep, gen_random_uuid()), v_org, v_sid)
    returning id into v_rep;
  if p_score is not null then
    perform pg_temp.w('trace_quality_worker', v_org);
    insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff,
        meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version,
        computed_at)
      values (v_score, v_org, v_sid, pg_temp.id(p_tv), p_score,
        jsonb_build_array(jsonb_build_object('position', 1, 'weight', 100, 'score', p_score)), 40, p_score >= 40,
        'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', coalesce(p_at, v_start) + interval '1 minute');
    insert into public.quality_cards (org_id, session_id, quality_score_id) values (v_org, v_sid, v_score)
      returning id into v_card;
    if p_attach then
      update public.reports set quality_card_id = v_card where id = v_rep;
    end if;
  end if;
  perform pg_temp.op();
  insert into pg_temp.ids values (p_key, v_sid), (p_key || '_rep', v_rep);
  return v_sid;
end
$f$;
select pg_temp.rs('a', 'rp', '2026-10-20 10:00:01.001+00', 90);
select pg_temp.rs('b', 'rp', '2026-10-20 10:00:05.000+00', 75);
select pg_temp.rs('c', 'rp', '2026-10-20 10:00:03.000+00', 75);
select pg_temp.rs('d', 'rp', '2026-10-20 10:00:04.000+00', 75);
select pg_temp.rs('e', 'rp', '2026-10-20 10:00:04.000+00', 75);
select pg_temp.rs('f', 'rp', '2026-10-20 10:00:02.000+00', 40);
select pg_temp.rs('g', 'rp', '2026-10-20 10:00:09.000+00', 39);
select pg_temp.rs('h', 'rp', '2026-10-20 10:00:00.500+00', 0);
select pg_temp.rs('p1', 'rp', '2026-10-20 10:00:08.000+00', null);
select pg_temp.rs('p2', 'rp', '2026-10-20 10:00:07.000+00', 55, false);
select pg_temp.rs('p3', 'rp', '2026-10-20 10:00:07.000+00', null);
select pg_temp.rs('p4', 'rp', '2026-10-20 10:00:06.002+00', null);
select pg_temp.rs('x', 'rp', null, null);
select pg_temp.rs('y', 'rq', '2026-10-20 10:00:10.000+00', 99);
select pg_temp.rs('z', 'rb', '2026-10-20 10:00:11.000+00', 98);
-- Fix round 1 (DB-5; rule 6): test rm of org A holds m1 and m2 in the same millisecond (different microseconds) and m3
-- one millisecond earlier, all score 60. D1 orders by Date.parse (milliseconds), so m1/m2 are a tie broken by report id.
select pg_temp.pooltv('rm', pg_temp.id('A'), pg_temp.id('A1'));
-- DB-5a: report ids are fixed here so the lower report id (m2) has the EARLIER microsecond; a mutant that orders by the
-- full-precision time (later first) then puts m1 first and fails the tie assertions every run, not by coincidence.
select pg_temp.rs('m1', 'rm', '2026-10-20 10:00:00.001700+00', 60, true, '00000000-0000-4000-8000-0000000000b2');
select pg_temp.rs('m2', 'rm', '2026-10-20 10:00:00.001200+00', 60, true, '00000000-0000-4000-8000-0000000000b1');
select pg_temp.rs('m3', 'rm', '2026-10-20 10:00:00.000900+00', 60);
insert into public.assignments (org_id, membership_id, scope, test_id, as_role)
  select m.org_id, m.id, 'test', pg_temp.id('rp_test'), 'reviewer'
  from public.memberships as m where m.org_id = pg_temp.id('A') and m.user_id = pg_temp.id('reviewer');
-- pure_owner (…030): org A owner only, no admin role (the rls_m1_members persona; synthetic).
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-000000000030', 'authenticated', 'authenticated', 'p-pure-owner@example.test');
insert into public.memberships (org_id, user_id, roles, display_name, status) values
  (pg_temp.id('A'), '00000000-0000-4000-8000-000000000030', '{org_owner}', 'Persona Pure Owner', 'active');
-- tie(k1, k2): the two reports of an exact tie in report id order (uuid order = its text order, as D1 compares).
create function pg_temp.tie(p_a text, p_b text) returns uuid[] language sql stable as $f$
  select case when pg_temp.id(p_a || '_rep') < pg_temp.id(p_b || '_rep')
    then array[pg_temp.id(p_a || '_rep'), pg_temp.id(p_b || '_rep')]
    else array[pg_temp.id(p_b || '_rep'), pg_temp.id(p_a || '_rep')] end
$f$;
-- expected(): every submitted rp report in D1's order.
create function pg_temp.expected() returns uuid[] language sql stable as $f$
  select array[pg_temp.id('a_rep'), pg_temp.id('b_rep')] || pg_temp.tie('d', 'e')
    || array[pg_temp.id('c_rep'), pg_temp.id('f_rep'), pg_temp.id('g_rep'), pg_temp.id('h_rep'), pg_temp.id('p1_rep')]
    || pg_temp.tie('p2', 'p3') || array[pg_temp.id('p4_rep')]
$f$;
-- cur(report key): the keyset cursor of that row as the api builds it from a returned row.
create function pg_temp.cur(p_key text) returns jsonb language sql stable as $f$
  select jsonb_build_object('score', r.score, 'submittedAt', s.submitted_at, 'reportId', r.id)
  from (select p.id, case when q.session_id = p.session_id then q.score::int end as score, p.session_id
        from public.reports as p left join public.quality_cards as q on q.org_id = p.org_id and q.id = p.quality_card_id
        where p.id = pg_temp.id(p_key || '_rep')) as r
  join public.sessions as s on s.id = r.session_id
$f$;
-- walk(test, limit): every page from the first, each cursor built from the previous page's last row; the report ids in
-- page order and the largest page seen. Runs as the caller (pg_temp functions are SECURITY INVOKER).
create function pg_temp.walk(p_test uuid, p_limit int) returns table (ids uuid[], pages int, biggest int)
language plpgsql as $f$
declare v_after jsonb; v_page record; v_n int; v_ids uuid[] := '{}'; v_pages int := 0; v_big int := 0;
begin
  loop
    v_n := 0;
    for v_page in select * from public.results_page(p_test, v_after, p_limit) loop
      v_n := v_n + 1;
      v_ids := v_ids || v_page.report_id;
      v_after := jsonb_build_object('score', v_page.score, 'submittedAt', v_page.submitted_at, 'reportId',
        v_page.report_id);
    end loop;
    v_pages := v_pages + 1;
    v_big := greatest(v_big, v_n);
    exit when v_n < p_limit or v_pages > 100;
  end loop;
  return query select v_ids, v_pages, v_big;
end
$f$;
-- walk_ms(test, limit): as walk, but each cursor's submittedAt is cut to the millisecond and written as the api's
-- Date.toISOString() would write it (a cursor built from the contract row, DB-5).
create function pg_temp.walk_ms(p_test uuid, p_limit int) returns uuid[]
language plpgsql as $f$
declare v_after jsonb; v_page record; v_n int; v_ids uuid[] := '{}'; v_pages int := 0;
begin
  loop
    v_n := 0;
    for v_page in select * from public.results_page(p_test, v_after, p_limit) loop
      v_n := v_n + 1;
      v_ids := v_ids || v_page.report_id;
      v_after := jsonb_build_object('score', v_page.score, 'submittedAt',
        to_char(v_page.submitted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'reportId', v_page.report_id);
    end loop;
    v_pages := v_pages + 1;
    exit when v_n < p_limit or v_pages > 100;
  end loop;
  return v_ids;
end
$f$;
-- page(test, after, limit): one page's report ids in the order the function returns them.
create function pg_temp.page(p_test uuid, p_after jsonb, p_limit int) returns uuid[] language sql as $f$
  select coalesce(array_agg(t.report_id order by t.n), '{}')
  from public.results_page(p_test, p_after, p_limit) with ordinality
    as t(report_id, candidate_label, submitted_at, score, meets_cutoff, n)
$f$;
grant execute on function pg_temp.tie(text, text), pg_temp.expected(), pg_temp.cur(text), pg_temp.walk(uuid, int),
  pg_temp.walk_ms(uuid, int), pg_temp.page(uuid, jsonb, int) to public;

-- ===== The function as built (R5-65 b) =====
select is((select p.prosecdef::text || '|' || p.provolatile::text || '|' || l.lanname::text || '|' || coalesce(array_to_string(p.proconfig, ','), '') from pg_catalog.pg_proc as p join pg_catalog.pg_language as l on l.oid = p.prolang where p.oid = 'public.results_page(uuid, jsonb, int)'::regprocedure), 'false|s|sql|search_path=""', 'R5-65 b: results_page is a SECURITY INVOKER SQL function (staff RLS applies) with search_path pinned');
select is((select proargnames::text from pg_catalog.pg_proc where oid = 'public.results_page(uuid, jsonb, int)'::regprocedure), '{p_test,p_after,p_limit,report_id,candidate_label,submitted_at,score,meets_cutoff}', 'R5-44: it returns the report id, the candidate label, the submit time, the score and meets_cutoff only');
select is((select count(*)::int from unnest(array['anon', 'service_role', 'trace_candidate', 'trace_candidate_gateway', 'trace_api', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_authoring_worker', 'trace_admin_worker', 'trace_messaging_worker']) as r where has_function_privilege(r, 'public.results_page(uuid, jsonb, int)', 'EXECUTE')), 0, 'R5-65 b: no role but authenticated may execute it (anon, service_role, candidate and worker roles refused)');
select is(has_function_privilege('authenticated', 'public.results_page(uuid, jsonb, int)', 'EXECUTE'), true, 'R5-65 b: authenticated may execute it');
select is((select prosrc ~* 'integrity|band|flag|signal' from pg_catalog.pg_proc where oid = 'public.results_page(uuid, jsonb, int)'::regprocedure), false, 'rule 1: the body names no integrity table, band, flag or signal (quality only)');
select is((select prosrc ~* 'public\.quality_cards' and prosrc !~* 'quality\.' from pg_catalog.pg_proc where oid = 'public.results_page(uuid, jsonb, int)'::regprocedure), true, 'rule 1: the score comes from the public quality card, never the quality schema');
select is((select prosrc ~ 'r\.org_id = \(select t\.org_id from public\.tests as t where t\.id = p_test\)' from pg_catalog.pg_proc where oid = 'public.results_page(uuid, jsonb, int)'::regprocedure), true, 'DB-2: the body pins reports to the test''s own org');
select is((select count(*)::int from pg_catalog.pg_proc as p, regexp_matches(p.prosrc, '\mas t\M', 'g') where p.oid = 'public.results_page(uuid, jsonb, int)'::regprocedure), 1, 'DB-2a: the alias t names only public.tests (the millisecond column has its own alias)');

-- ===== Score-first order, quality only (R5-44, R5-64 g; rule 6) =====
select pg_temp.u('owner');
select is(pg_temp.page(pg_temp.id('rp_test'), null, 200), pg_temp.expected(), 'R5-44: the owner sees every submitted report of the test in D1''s order (score desc, pending last, newest submit, report id)');
select is((select string_agg(coalesce(score::text, '-') || ':' || coalesce(meets_cutoff::text, '-'), ',' order by n) from public.results_page(pg_temp.id('rp_test'), null, 200) with ordinality as t(report_id, candidate_label, submitted_at, score, meets_cutoff, n)), '90:true,75:true,75:true,75:true,75:true,40:true,39:false,0:false,-:-,-:-,-:-,-:-', 'R5-44: scores with meets_cutoff; pending rows carry neither');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200) as r join public.invitations as i on i.candidate_label = r.candidate_label join public.sessions as s on s.invitation_id = i.id and s.submitted_at = r.submitted_at join public.reports as p on p.session_id = s.id and p.id = r.report_id), 12, 'R5-44: each row carries its own invitation''s label and its own session''s submit time');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200) where report_id in (pg_temp.id('x_rep'), pg_temp.id('y_rep'), pg_temp.id('z_rep'))), 0, 'R5-44: an in-progress session, another test''s report and another org''s report are never listed');
select is((select score is null and meets_cutoff is null from public.results_page(pg_temp.id('rp_test'), null, 200) where report_id = pg_temp.id('p2_rep')), true, 'D1 resultRows: a card the report does not point at is pending (the join is the report''s quality_card_id)');
select is(pg_temp.page(pg_temp.id('rp_test'), null, 3), (pg_temp.expected())[1:3], 'R5-44: the first page is the top of the order, never the newest rows');

-- ===== Keyset pages (R5-44): every row once, in order, the null-score segment included =====
select is((select ids from pg_temp.walk(pg_temp.id('rp_test'), 1)), pg_temp.expected(), 'R5-44: pages of 1 return every row once in order');
select is((select ids from pg_temp.walk(pg_temp.id('rp_test'), 2)), pg_temp.expected(), 'R5-44: pages of 2 return every row once in order (a page boundary inside the d/e tie)');
select is((select ids from pg_temp.walk(pg_temp.id('rp_test'), 5)), pg_temp.expected(), 'R5-44: pages of 5 return every row once in order (a boundary at the score/pending edge)');
select is((select pages || '|' || biggest from pg_temp.walk(pg_temp.id('rp_test'), 5)), '3|5', 'R5-44: no page holds more than the limit');
select is(pg_temp.page(pg_temp.id('rp_test'), pg_temp.cur('h'), 200), (pg_temp.expected())[9:12], 'R5-44: after the last scored row come the pending rows, newest first');
select is(pg_temp.page(pg_temp.id('rp_test'), jsonb_build_object('score', null, 'submittedAt', (select submitted_at from public.sessions where id = pg_temp.id('p2')), 'reportId', (pg_temp.tie('p2', 'p3'))[1]), 200), array[(pg_temp.tie('p2', 'p3'))[2], pg_temp.id('p4_rep')], 'R5-44: inside the pending segment the cursor continues by submit time, then report id');
select is(pg_temp.page(pg_temp.id('rp_test'), jsonb_build_object('score', 75, 'submittedAt', (select submitted_at from public.sessions where id = pg_temp.id('d')), 'reportId', (pg_temp.tie('d', 'e'))[1]), 2), array[(pg_temp.tie('d', 'e'))[2], pg_temp.id('c_rep')], 'R5-44: inside a score tie the cursor continues by submit time, then report id');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), pg_temp.cur('p4'), 200)), 0, 'R5-44: after the last row the page is empty');
select is(pg_temp.page(pg_temp.id('rm_test'), null, 200), pg_temp.tie('m1', 'm2') || pg_temp.id('m3_rep'), 'DB-5: rows in the same millisecond tie as in D1 (Date.parse) and are ordered by report id, whatever their microseconds');
select is(pg_temp.walk_ms(pg_temp.id('rm_test'), 1), pg_temp.tie('m1', 'm2') || pg_temp.id('m3_rep'), 'DB-5, rule 6: pages of 1 with a cursor cut to the millisecond return every row once in order (none skipped)');
select is((select ids from pg_temp.walk(pg_temp.id('rm_test'), 1)), pg_temp.tie('m1', 'm2') || pg_temp.id('m3_rep'), 'DB-5: pages of 1 with the function''s full-precision cursor return the same rows in the same order');
select is(pg_temp.walk_ms(pg_temp.id('rp_test'), 2), pg_temp.expected(), 'DB-5: the millisecond cursor walks the main fixture the same way');

-- ===== p_limit and cursor bounds (R5-31: pages of at most 200) =====
select matches(pg_temp.try(format($$select * from public.results_page(%L, null, 0)$$, pg_temp.id('rp_test'))), '^22P02 .*TRACE_BAD_INPUT: p_limit', 'p_limit 0 is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, null, 201)$$, pg_temp.id('rp_test'))), '^22P02 .*TRACE_BAD_INPUT: p_limit', 'p_limit 201 is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, null, null)$$, pg_temp.id('rp_test'))), '^22P02 .*TRACE_BAD_INPUT: p_limit', 'a null p_limit is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, null, -1)$$, pg_temp.id('rp_test'))), '^22P02 .*TRACE_BAD_INPUT: p_limit', 'a negative p_limit is refused');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 1)) || '|' || (select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), '1|12', 'p_limit 1 and 200 are accepted');
select matches(pg_temp.try(format($$select * from public.results_page(%L, '[]', 10)$$, pg_temp.id('rp_test'))), '^22P02 .*TRACE_BAD_INPUT: p_after', 'a cursor that is not an object is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, '{"score": 1}', 10)$$, pg_temp.id('rp_test'))), '^22P02 .*TRACE_BAD_INPUT: p_after', 'a cursor missing keys is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"band": "clear"}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'a cursor with an extra key is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"score": "90"}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'a string score is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"score": 72.5}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'a fractional score is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"score": 101}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'a score above 100 is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"submittedAt": "now"}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'a submit time that is not an ISO timestamp with offset is refused');
-- Fix round 1 (DB-4, SEC-W2L-3, W2L-2): a shape-valid submit time that is not a real timestamp is refused as a bad cursor
-- (22P02 TRACE_BAD_INPUT), never as the cast's 22007/22008.
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"submittedAt": "2026-13-45T25:00:00Z"}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'DB-4: an impossible month, day and hour is refused as a bad cursor');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"submittedAt": "2026-13-01T00:00:00Z"}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'SEC-W2L-3: month 13 is refused as a bad cursor');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"submittedAt": "2026-01-01T00:00:00+99:99"}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'SEC-W2L-3: an offset of +99:99 is refused as a bad cursor');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"submittedAt": "2026-02-30T00:00:00Z"}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'W2L-2: 30 February is refused as a bad cursor');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"submittedAt": null}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'a null submit time is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"reportId": "x"}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'a report id that is not a uuid is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rq_test'), pg_temp.cur('a') || '{"reportId": "x"}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'a bad cursor is refused even when the page would be empty');

-- ===== Staff RLS applies (INVOKER): allowed and denied per role, cross-org, workspace fence =====
select pg_temp.u('admin');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 12, 'admin of org A sees the rows');
select pg_temp.u('recruiter');
select is(pg_temp.page(pg_temp.id('rp_test'), null, 200), pg_temp.expected(), 'an org-wide recruiter (aal1 + OTP) sees the rows in the same order');
select pg_temp.u('reviewer');
select is((select ids from pg_temp.walk(pg_temp.id('rp_test'), 4)), pg_temp.expected(), 'a reviewer assigned to the test sees the rows (reviewer policies) and pages them');
select is((select count(*)::int from public.results_page(pg_temp.id('rq_test'), null, 200)), 0, 'a reviewer sees nothing of a test not assigned to them');
select pg_temp.u('ws_reviewer');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 0, 'an unassigned reviewer fenced to another workspace sees nothing');
select pg_temp.u('ws_recruiter');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 0, 'a recruiter fenced to workspace A2 sees nothing of an A1 test');
select pg_temp.u('hm');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 0, 'a hiring manager sees nothing (no report policy)');
select pg_temp.u('outsider');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 0, 'a user with no membership sees nothing');
-- DB-2 (fix round 1): the org pin is checked in the body above, not through a plan (plans move with statistics); a
-- member of another org with every staff role there still reads none of the test's rows.
select pg_temp.u('lib_author');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 0, 'DB-2: a non-member of the test''s org (owner, admin and recruiter of the library org, aal2) sees nothing');
-- Fix round 1 (DB-6): the aal/amr gate of private.membership_counts_for applies through the INVOKER function (owner,
-- admin and reviewer need aal2; a recruiter at aal1 needs OTP or magic link and no password), the library org's
-- reviewer is not a member of org A, and an owner with no admin role reads the rows like the owner.
select pg_temp.u('admin_aal1');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 0, 'DB-6: an org-wide admin at aal1 (OTP, no second factor) sees nothing');
select pg_temp.u('recruiter_pw');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 0, 'DB-6: an org-wide recruiter signed in with a password (aal1) sees nothing');
select pg_temp.u('reviewer_aal1');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 0, 'DB-6: the reviewer assigned to the test sees nothing at aal1');
select pg_temp.u('lib_expert');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 0, 'DB-6: a reviewer of the library org sees nothing of org A''s test');
select pg_temp.u('pure_owner');
select is(pg_temp.page(pg_temp.id('rp_test'), null, 200), pg_temp.expected(), 'DB-6: an owner with no admin role (org_owner only, aal2) sees the rows in the same order');
select is((select count(*)::int from public.results_page(pg_temp.id('rb_test'), null, 200)), 0, 'DB-6: that owner sees nothing of org B''s test');
select pg_temp.u('b_admin');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 0, 'cross-org: org B''s admin sees nothing of org A''s test');
select is((select array_agg(report_id) from public.results_page(pg_temp.id('rb_test'), null, 200)), array[pg_temp.id('z_rep')], 'org B''s admin sees its own test''s row');
select pg_temp.u('owner');
select is((select count(*)::int from public.results_page(pg_temp.id('rb_test'), null, 200)), 0, 'cross-org: org A''s owner sees nothing of org B''s test');
select pg_temp.op();
set local role trace_candidate;
select matches(pg_temp.try(format($$select * from public.results_page(%L, null, 10)$$, pg_temp.id('rp_test'))), '^42501 permission denied', 'rule 5: trace_candidate cannot call results_page');
reset role;
set local role anon;
select matches(pg_temp.try(format($$select * from public.results_page(%L, null, 10)$$, pg_temp.id('rp_test'))), '^42501 permission denied', 'anon cannot call results_page');
reset role;
select pg_temp.api(pg_temp.id('A'));
select matches(pg_temp.try(format($$select * from public.results_page(%L, null, 10)$$, pg_temp.id('rp_test'))), '^42501 permission denied', 'trace_api cannot call results_page (the api reads it as the signed-in staff user)');
-- ===== M2-REV-11: R5-44's equality on a 500-row fixture =====
-- Test rv (org A, workspace A1): 500 submitted sessions through the real roles. Row n has score (m * 37) mod 101 and is
-- pending (no card) when m is a multiple of 25, where m = n except n = 71, 141, ... (n mod 70 = 1, 7 rows): those take
-- the previous row's m, so they tie it exactly (score, submit time; scored ties and one pending tie). Every other submit
-- time is distinct at the millisecond (m * 1013 ms). The reference order is computed from the raw tables with a plain
-- ORDER BY (score desc, pending last, submit time at the millisecond desc, report id asc), not from results_page.
select pg_temp.pooltv('rv', pg_temp.id('A'), pg_temp.id('A1'));
-- Fix round 1 (db F5): every row also carries sub-millisecond jitter (50..949 microseconds), so a regression to full
-- precision reorders the exact ties; and every row with n mod 10 = 3 copies the previous row's score and lands 137 ms
-- from it inside the same second, so a regression to second precision reorders those same-score neighbours.
select pg_temp.rs('v' || g.n, 'rv', '2026-10-20 12:00:00+00'::timestamptz + interval '1 millisecond' * g.ms
    + interval '1 microsecond' * g.us,
  case when g.m % 25 = 0 then null else (g.m * 37) % 101 end)
from (select h.n, h.m,
    case when h.n % 10 = 3 then (h.n - 1) * 1013 + case when ((h.n - 1) * 1013) % 1000 < 800 then 137 else -137 end
      else h.m * 1013 end as ms,
    (h.n * 131) % 900 + 50 as us
  from (select n, case when n % 10 = 3 then n - 1
      else n - case when n % 70 = 1 and n > 1 then 1 else 0 end end as m
    from generate_series(1, 500) as n) as h) as g
order by g.n;
select pg_temp.op();
create table pg_temp.rv_ref as
  select array_agg(r.id order by q.score desc nulls last, date_trunc('milliseconds', s.submitted_at) desc, r.id) as ids
  from public.reports as r
  join public.sessions as s on s.org_id = r.org_id and s.id = r.session_id
  left join public.quality_cards as q on q.org_id = r.org_id and q.id = r.quality_card_id
  where s.test_id = pg_temp.id('rv_test') and s.state = 'submitted';
grant select on pg_temp.rv_ref to public;
select is((select count(*)::int || '|' || count(distinct date_trunc('milliseconds', s.submitted_at))::int || '|' || count(*) filter (where q.id is null)::int
  from public.reports as r join public.sessions as s on s.id = r.session_id left join public.quality_cards as q on q.id = r.quality_card_id
  where s.test_id = pg_temp.id('rv_test')), '500|493|21', 'M2-REV-11: the fixture holds 500 reports, 493 distinct milliseconds (7 exact ties) and 21 pending');
select is((select (select count(*) from public.sessions as s where s.test_id = pg_temp.id('rv_test') and s.submitted_at <> date_trunc('milliseconds', s.submitted_at))::text || '|' ||
  (select count(*) from public.reports as r1 join public.sessions as s1 on s1.id = r1.session_id join public.quality_cards as q1 on q1.id = r1.quality_card_id
   join public.reports as r2 on r2.id > r1.id join public.sessions as s2 on s2.id = r2.session_id join public.quality_cards as q2 on q2.id = r2.quality_card_id
   where s1.test_id = pg_temp.id('rv_test') and s2.test_id = pg_temp.id('rv_test') and q1.score = q2.score
     and date_trunc('second', s1.submitted_at) = date_trunc('second', s2.submitted_at)
     and date_trunc('milliseconds', s1.submitted_at) <> date_trunc('milliseconds', s2.submitted_at))::text), '500|50', 'M2-REV-11: all 500 submit times carry microseconds and 50 same-score pairs share a second but not a millisecond');
select is((select cardinality(ids) from pg_temp.rv_ref), 500,'M2-REV-11: the reference order covers every report');
select pg_temp.u('owner');
select is(pg_temp.page(pg_temp.id('rv_test'), null, 200), (select ids[1:200] from pg_temp.rv_ref), 'M2-REV-11: the first page of 200 is the top 200 of the reference order');
select is((select ids from pg_temp.walk(pg_temp.id('rv_test'), 200)), (select ids from pg_temp.rv_ref), 'M2-REV-11, R5-44: pages of 200 concatenate to the reference ORDER BY');
select is((select ids from pg_temp.walk(pg_temp.id('rv_test'), 73)), (select ids from pg_temp.rv_ref), 'M2-REV-11, R5-44: pages of 73 concatenate to the reference ORDER BY');
select is((select pages || '|' || biggest from pg_temp.walk(pg_temp.id('rv_test'), 200)), '3|200', 'M2-REV-11: 500 rows in pages of 200 are 3 pages, none larger than the limit');
select is((select ids from pg_temp.walk(pg_temp.id('rv_test'), 41)), (select ids from pg_temp.rv_ref), 'M2-REV-11, R5-44: pages of 41 (13 pages) concatenate to the reference ORDER BY');
select is(pg_temp.walk_ms(pg_temp.id('rv_test'), 50), (select ids from pg_temp.rv_ref), 'M2-REV-11, DB-5: pages of 50 with a cursor cut to the millisecond concatenate to the reference ORDER BY');
-- A page boundary inside each exact tie: the cursor at the first member returns the next three reference rows.
select is((
  with ref as (select u.id, u.n from pg_temp.rv_ref as v, unnest(v.ids) with ordinality as u(id, n)),
  rw as (select ref.n, ref.id, q.score, s.submitted_at from ref
    join public.reports as r on r.id = ref.id join public.sessions as s on s.id = r.session_id
    left join public.quality_cards as q on q.id = r.quality_card_id),
  ties as (select a.n from rw as a join rw as b on b.n = a.n + 1 and b.score is not distinct from a.score
    and date_trunc('milliseconds', b.submitted_at) = date_trunc('milliseconds', a.submitted_at))
  select (count(*) filter (where pg_temp.page(pg_temp.id('rv_test'),
      jsonb_build_object('score', a.score, 'submittedAt', a.submitted_at, 'reportId', a.id), 3)
      = (select v.ids[a.n + 1:a.n + 3] from pg_temp.rv_ref as v)))::text || '|' || count(*)::text
  from rw as a join ties as t on t.n = a.n), '7|7', 'M2-REV-11, R5-44: with the page boundary inside each of the 7 exact ties, the next page is the next reference rows');
select pg_temp.op();
select * from finish();
rollback;
