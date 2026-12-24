-- rls_m5_progress: section progress, the sweeps and what a notice covers (specs/m5-scoring.md §4.8, §5.1, M5-2, M5-22; A5-34, A5-36, A5-44).
begin;
select no_plan();
-- Notice version 2 needs the employer's grievance contact (B-31). Every org of this file has one; rolled back with the rest.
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
-- ===== M3b fixtures (specs/m3b-candidate-experience.md). Synthetic only. =====
-- raw(table, sql): one statement on the operator path with the table's own triggers off (constraints stay on), to build a
-- row that only another module may write. The transaction is rolled back, so nothing stays disabled.
create function pg_temp.raw(p_table text, p_sql text) returns text language plpgsql as $f$
declare v_r text;
begin
  perform pg_temp.op();
  v_r := pg_temp.try(format('alter table %s disable trigger user', p_table));
  if v_r not like 'OK%' then
    return v_r;
  end if;
  v_r := pg_temp.try(p_sql);
  execute format('alter table %s enable trigger user', p_table);
  return v_r;
end
$f$;
-- grant_(invitation key, kind): an extra-time request of that invitation. auto = +25 % by policy; approved = +100 % by a
-- member; pending = +100 % asked; denied and expired = the snapshot, 25 %; start_now = asked 50 %, given 25 %.
create function pg_temp.grant_(p_inv text, p_kind text) returns text language plpgsql as $f$
declare v_sql text;
begin
  select format($q$insert into public.extra_time_requests (org_id, workspace_id, invitation_id, candidate_id, requested_pct, choice,
      policy_max_pct, status, granted_pct, requested_at, decision_due_at, decided_at, decided_by, decided_by_kind)
    values (%L, %L, %L, %L, %s, %L, 25, %L, %s, now(), %s, %s, %s, %L)$q$,
    i.org_id, i.workspace_id, i.id, i.candidate_id,
    case p_kind when 'auto' then 25 when 'start_now' then 50 else 100 end,
    case p_kind when 'auto' then 'auto' when 'start_now' then 'start_now' else 'ask' end,
    case when p_kind in ('auto', 'start_now') then 'auto_approved' else p_kind end,
    case p_kind when 'pending' then 'null' when 'approved' then '100' else '25' end,
    case when p_kind = 'auto' then 'null' else $t$now() + interval '47 hours 55 minutes'$t$ end,
    case when p_kind = 'pending' then 'null' else 'now()' end,
    case when p_kind in ('approved', 'denied') then quote_literal(pg_temp.id('owner')) else 'null' end,
    case p_kind when 'pending' then null when 'expired' then 'sla' when 'approved' then 'member' when 'denied' then 'member'
      else 'policy' end)
    into v_sql
  from public.invitations as i where i.id = pg_temp.id(p_inv);
  return pg_temp.raw('public.extra_time_requests', v_sql);
end
$f$;
-- wreq(invitation key, stage): a withdrawal request of that invitation. inv_withdrawn(key): the invitation is withdrawn.
create function pg_temp.wreq(p_inv text, p_stage text) returns text language plpgsql as $f$
declare v_sql text;
begin
  select format('insert into public.withdrawal_requests (org_id, workspace_id, invitation_id, candidate_id, session_id, stage,
      requested_at, status) values (%L, %L, %L, %L, %L, %L, now(), %L)', i.org_id, i.workspace_id, i.id, i.candidate_id,
      i.session_id, p_stage, 'recorded') into v_sql
  from public.invitations as i where i.id = pg_temp.id(p_inv);
  return pg_temp.raw('public.withdrawal_requests', v_sql);
end
$f$;
create function pg_temp.inv_withdrawn(p_inv text) returns text language sql as $f$
  select pg_temp.raw('public.invitations', format('update public.invitations set status = %L where id = %L', 'withdrawn',
    pg_temp.id(p_inv)))
$f$;
-- vbank(key, org, workspace, status, changes): a voice bank item on the operator path, moved to the asked status (approver
-- = the org's owner). Records <key> and <key>_item.
create function pg_temp.vbank(p_key text, p_org uuid, p_ws uuid, p_status text default 'approved', p_prep int default 30,
  p_max int default 90) returns uuid language plpgsql as $f$
declare v_item uuid; v_ver uuid;
begin
  insert into public.items (org_id, workspace_id, format, skill_key, created_by)
    values (p_org, p_ws, 'voice', 'spoken_english', pg_temp.id('owner')) returning id into v_item;
  insert into public.item_versions (org_id, item_id, format, stem, skill_key, difficulty, prep_seconds, max_answer_seconds,
      content_sha256, created_by)
    values (p_org, v_item, 'voice', '[synthetic] Voice prompt ' || p_key, 'spoken_english', 0.50, p_prep, p_max,
      repeat('c', 64), pg_temp.id('owner')) returning id into v_ver;
  if p_status <> 'draft' then
    update public.item_versions set status = 'in_review' where id = v_ver;
  end if;
  if p_status = 'approved' then
    update public.item_versions set status = 'approved',
      approved_by = case when p_org = pg_temp.id('B') then pg_temp.id('b_admin') else pg_temp.id('owner') end where id = v_ver;
  end if;
  insert into pg_temp.ids values (p_key, v_ver), (p_key || '_item', v_item);
  return v_ver;
end
$f$;
-- voicedraft(key, org, workspace, items, draw): a draft version with one pool section <key>_s of <items> approved voice
-- items <key>_i<n>. voicetv(...): that version published.
create function pg_temp.voicedraft(p_key text, p_org uuid, p_ws uuid, p_items int default 5, p_draw int default 2)
returns uuid language plpgsql as $f$
declare v_pool uuid := gen_random_uuid(); v_sec uuid;
begin
  perform pg_temp.op();
  perform pg_temp.vbank(p_key || '_i' || n, p_org, p_ws) from generate_series(1, p_items) as n;
  insert into public.pools (id, org_id, workspace_id, name, format) values (v_pool, p_org, p_ws, 'Pool ' || p_key, 'voice');
  insert into public.pool_items (org_id, pool_id, item_version_id)
    select p_org, v_pool, pg_temp.id(p_key || '_i' || n) from generate_series(1, p_items) as n;
  perform pg_temp.tv(p_key, p_org, p_ws);
  insert into public.sections (org_id, test_version_id, position, name, format, weight, pool_id, draw_count, navigation)
    values (p_org, pg_temp.id(p_key), 1, 'Speaking', 'voice', 100, v_pool, p_draw, 'forward_only') returning id into v_sec;
  insert into pg_temp.ids values (p_key || '_pool', v_pool), (p_key || '_s', v_sec);
  perform pg_temp.preset(p_key, 'standard');
  return pg_temp.id(p_key);
end
$f$;
create function pg_temp.voicetv(p_key text, p_org uuid, p_ws uuid, p_items int default 5, p_draw int default 2) returns uuid
language plpgsql as $f$
begin
  perform pg_temp.voicedraft(p_key, p_org, p_ws, p_items, p_draw);
  perform pg_temp.publish(p_key);
  return pg_temp.id(p_key);
end
$f$;
-- wsql(table, base, changes): an INSERT with one column per JSON key. wins(session key, table, base, changes): that INSERT
-- as trace_worker of the session's org.
create function pg_temp.wsql(p_table text, p_base jsonb, p_over jsonb default '{}') returns text language sql as $f$
  select format('insert into %s (%s) values (%s)', p_table, string_agg(quote_ident(e.key), ', ' order by e.key),
    string_agg(quote_nullable(e.value), ', ' order by e.key))
  from jsonb_each_text(p_base || p_over) as e
$f$;
create function pg_temp.wins(p_key text, p_table text, p_base jsonb, p_over jsonb default '{}') returns text
language plpgsql as $f$
declare v_sql text; v_r text; v_org uuid;
begin
  perform pg_temp.op();
  v_sql := pg_temp.wsql(p_table, p_base, p_over);
  v_org := pg_temp.sorg(p_key);
  perform pg_temp.w('trace_worker', v_org);
  v_r := pg_temp.try(v_sql);
  perform pg_temp.op();
  return v_r;
end
$f$;
-- viewers(): a client viewer (a hiring manager fenced to one client workspace: the role list has no separate label), here
-- fenced to the workspace the rows are in, and a Trace staff member with a live support grant on org A and no membership.
-- v(name) = that persona, at aal2 for the staff member.
create function pg_temp.viewers() returns void language plpgsql as $f$
begin
  perform pg_temp.op();
  insert into auth.users (id, aud, role, email) values
    ('00000000-0000-4000-8000-000000000012', 'authenticated', 'authenticated', 'p-client-viewer@example.test'),
    ('00000000-0000-4000-8000-000000000013', 'authenticated', 'authenticated', 'p-staff@example.test'),
    ('00000000-0000-4000-8000-000000000014', 'authenticated', 'authenticated', 'p-staff-two@example.test');
  insert into pg_temp.ids values ('client_viewer', '00000000-0000-4000-8000-000000000012'), ('staff', '00000000-0000-4000-8000-000000000013');
  insert into public.memberships (org_id, user_id, roles, workspace_id, display_name, status) values
    (pg_temp.id('A'), pg_temp.id('client_viewer'), '{hiring_manager}', pg_temp.id('A1'), 'Persona Client Viewer', 'active');
  insert into public.orgs (id, kind, name, slug) values ('a1000000-0000-4000-8000-000000000009', 'trace_internal', 'Trace', 'trace-m3b-test');
  insert into public.platform_staff (user_id, org_id, capabilities) values
    (pg_temp.id('staff'), 'a1000000-0000-4000-8000-000000000009', '{support_read}'),
    ('00000000-0000-4000-8000-000000000014', 'a1000000-0000-4000-8000-000000000009', '{support_read}');
  perform private.grant_staff_access(pg_temp.id('A'), pg_temp.id('staff'), '00000000-0000-4000-8000-000000000014', 'TICKET-1',
    'support_read', now() + interval '1 hour', gen_random_uuid());
end
$f$;
create function pg_temp.v(p_who text) returns void language plpgsql as $f$
begin
  perform pg_temp.op();
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.id(p_who), 'role', 'authenticated', 'aal',
    case p_who when 'staff' then 'aal2' else 'aal1' end, 'amr', case p_who when 'staff' then
      '[{"method": "otp", "timestamp": 1760000000}, {"method": "totp", "timestamp": 1760000100}]'::jsonb
      else '[{"method": "otp", "timestamp": 1760000000}]'::jsonb end)::text, true);
end
$f$;
grant execute on function pg_temp.v(text) to public;
-- ===== M5 fixtures (specs/m5-scoring.md). Synthetic only. =====
-- m5(version key): that published version is scored by m5-scoring-v1 and uses Trace's rubrics only, as M5-b will pin it at publish.
create function pg_temp.m5(p_tv text, p_scoring text default 'm5-scoring-v1', p_org_rubric boolean default false) returns text
language sql as $f$
  select pg_temp.raw('public.test_versions', format('update public.test_versions set scoring_version = %L, has_org_rubric = %L where id = %L',
    p_scoring, p_org_rubric, pg_temp.id(p_tv)))
$f$;
-- over(keys): started, then submitted at 10:20 on 14 October 2026.
create function pg_temp.over(p_tv text, variadic p_keys text[]) returns text language plpgsql as $f$
declare k text; v text := '';
begin
  foreach k in array p_keys loop
    perform pg_temp.started(k, p_tv);
    v := v || pg_temp.sins(k, '{"state": "submitted", "submit_kind": "candidate", "submitted_at": "2026-10-14 10:20:00+00"}') || ' ';
  end loop;
  perform pg_temp.op();
  return btrim(v);
end
$f$;
-- served(session key, position, attempt): one served item of the first section, without its guard. Records <key>_<position>, with an
-- "r" behind it for the retake.
create function pg_temp.served(p_key text, p_pos int, p_attempt int default 1) returns text language plpgsql as $f$
declare v_id uuid := gen_random_uuid(); v_name text := p_key || '_' || p_pos || case p_attempt when 2 then 'r' else '' end; v text;
begin
  v := pg_temp.raw('public.session_items', (
    select format('insert into public.session_items (id, org_id, session_id, section_id, item_version_id, position, served_at, attempt, retake_of, retake_reason)
      values (%L, %L, %L, %L, %L, %s, now(), %s, %L, %L)', v_id, s.org_id, s.id, c.id,
      (select sp.item_version_id from public.section_pool_snapshot as sp where sp.org_id = s.org_id and sp.section_id = c.id
        order by sp.item_version_id offset p_pos - 1 + 5 * (p_attempt - 1) limit 1),
      p_pos, p_attempt, case p_attempt when 2 then pg_temp.id(p_key || '_' || p_pos) end, case p_attempt when 2 then 'interrupted' end)
    from public.sessions as s
    join public.sections as c on c.org_id = s.org_id and c.test_version_id = s.test_version_id and c.position = 1
    where s.id = pg_temp.id(p_key || '_sid')));
  insert into pg_temp.ids values (v_name, v_id);
  return v;
end
$f$;
-- q(org key, statement): one statement as the scoring worker of that org, ending as the operator. qi(...): an INSERT from JSON.
create function pg_temp.q(p_org text, p_sql text) returns text language plpgsql as $f$
declare v text;
begin
  perform pg_temp.w('trace_quality_worker', pg_temp.id(p_org));
  v := pg_temp.try(p_sql);
  perform pg_temp.op();
  return v;
end
$f$;
create function pg_temp.qi(p_org text, p_table text, p_base jsonb, p_over jsonb default '{}') returns text language sql as $f$
  select pg_temp.q(p_org, pg_temp.wsql(p_table, jsonb_strip_nulls(p_base || p_over)))
$f$;
-- as_(role or persona, org key, statement): the same as any other role.
create function pg_temp.as_(p_role text, p_org text, p_sql text) returns text language plpgsql as $f$
declare v text;
begin
  if p_role like 'trace\_%' then
    perform pg_temp.w(p_role, pg_temp.id(p_org));
  elsif p_role in ('anon', 'service_role') then
    perform pg_temp.op();
    perform set_config('role', p_role, true);
  else
    perform pg_temp.u(p_role);
  end if;
  v := pg_temp.try(p_sql);
  perform pg_temp.op();
  return v;
end
$f$;
create function pg_temp.config() returns uuid language sql as $f$ select id from quality.grader_configs where active $f$;
-- run(session item key, pass, changes): one run of the bound mock as the scoring worker of org A.
create function pg_temp.run(p_item text, p_pass int default 1, p_over jsonb default '{}') returns text language sql as $f$
  select pg_temp.qi('A', 'quality.grader_runs', jsonb_build_object('org_id', si.org_id, 'session_id', si.session_id,
    'session_item_id', si.id, 'pass_no', p_pass, 'grader_kind', 'llm', 'model_id', 'mock-grader-v2', 'adapter_version', 'mock-2',
    'prompt_version', 'grade-v1', 'rubric_version_id', (select r.id from public.rubric_versions as r where r.org_id = si.org_id
      and r.rubric_key = 'default' and r.version_no = 1), 'raw_score', 0.5, 'criteria', '[]'::jsonb, 'computed_at', now(),
    'scoring_version', 'm5-scoring-v1', 'grader_config_id', pg_temp.config(), 'source', 'typed', 'instruction_possible', 0,
    'instruction_certain', 0, 'input_tokens', 10, 'output_tokens', 5), p_over)
  from public.session_items as si where si.id = pg_temp.id(p_item)
$f$;
create function pg_temp.bind(p_tv text) returns text language sql as $f$
  select pg_temp.qi('A', 'quality.test_version_graders', jsonb_build_object('org_id', pg_temp.id('A'), 'test_version_id', pg_temp.id(p_tv),
    'grader_config_id', pg_temp.config()))
$f$;
grant execute on all functions in schema pg_temp to public;
select pg_temp.voicetv('ta', pg_temp.id('A'), pg_temp.id('A1'), 10, 2);
select pg_temp.voicetv('told', pg_temp.id('A'), pg_temp.id('A1'), 5, 2);
select pg_temp.pooltv('tm', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.pooltv('tn', pg_temp.id('A'), pg_temp.id('A1'));
select is(pg_temp.m5('ta') || pg_temp.m5('tn'), 'OK 1OK 1', 'fixture: a spoken and a multiple choice version of M5, and one of each from before');
select is(pg_temp.over('ta', 's1', 's2', 'w1') || ' ' || pg_temp.over('told', 'o1') || ' ' || pg_temp.over('tm', 'm1') || ' ' || pg_temp.over('tn', 'n1'), 'OK 1 OK 1 OK 1 OK 1 OK 1 OK 1', 'fixture: six submitted sessions');
select is(pg_temp.served(k, n), 'OK 1', format('fixture: %s, question %s', k, n)) from unnest(array['s1', 's2']) as k, generate_series(1, 2) as n;
select is(pg_temp.wreq('w1', 'after_end'), 'OK 1', 'fixture: w1 withdraws');
create function pg_temp.progress(p_key text, p_state text, p_score int default null, p_sec int default 1) returns text language sql as $f$
  select pg_temp.qi('A', 'public.quality_progress', jsonb_build_object('org_id', s.org_id, 'session_id', s.id, 'section_id', c.id, 'state', p_state, 'score_hundredths', p_score))
  from public.sessions as s join public.sections as c on c.test_version_id = s.test_version_id and c.position = p_sec where s.id = pg_temp.id(p_key || '_sid')
$f$;
create function pg_temp.move(p_key text, p_set text) returns text language sql as $f$
  select pg_temp.q('A', format('update public.quality_progress set %s where session_id = %L', p_set, pg_temp.id(p_key || '_sid')))
$f$;

-- What is unfinished: five sessions; the withdrawn one is nobody's work.
create function pg_temp.listed(p_versions text[] default '{m5-scoring-v1}') returns text language sql as $f$
  select coalesce(string_agg(i.k || ':' || s.stage, ' ' order by i.k, s.stage), '') from private.sweep_pending_scoring_m5(50, p_versions) as s join pg_temp.ids as i on i.v = s.session_id
$f$;
create function pg_temp.old_listed() returns text language sql as $f$
  select coalesce(string_agg(i.k || ':' || s.stage, ' ' order by i.k), '') from private.sweep_pending_scoring(50) as s join pg_temp.ids as i on i.v = s.session_id
$f$;
select is(pg_temp.listed(), 'n1_sid:scoring_fast s1_sid:scoring_fast s2_sid:scoring_fast', 'the sessions of M5 versions that nobody has started on');
select is(pg_temp.old_listed(), 'm1_sid:quality_score', 'the old sweep lists old tests only, and none with speech (A5-34)');
select is(pg_temp.listed('{}') || pg_temp.listed('{m6-scoring-v1}') || pg_temp.listed(null), '', 'a version the caller does not name is not listed (A5-44)');

-- Progress.
select is(pg_temp.progress('s1', 'grading'), 'OK 1', 'a section is being graded');
select is((select workspace_id || ' ' || test_id from public.quality_progress), pg_temp.id('A1') || ' ' || pg_temp.id('ta_test'), 'workspace and test come from the session');
select matches(pg_temp.progress('s2', 'ready', 5000), '^42501 TRACE_GUARD: a machine-graded section shows no early score', 'spoken answers show no number before the total (rule 6)');
select matches(pg_temp.progress('n1', 'grading', 5000), '^23514', 'nor does anything that is not ready');
select is(pg_temp.progress('n1', 'ready', 5000), 'OK 1', 'multiple choice does');
select matches(pg_temp.move('n1', 'state = ''grading'', score_hundredths = null'), '^42501 TRACE_GUARD: a finished section does not change', 'and stays');
select matches(pg_temp.move('n1', 'score_hundredths = 6000'), '^42501 TRACE_GUARD: a finished section does not change', 'with its number');
select matches(pg_temp.progress('w1', 'grading'), '^42501 TRACE_GUARD: a withdrawn candidate is not scored', 'none after a withdrawal');
select matches(pg_temp.q('A', format('insert into public.quality_progress (org_id, session_id, section_id, state) values (%L, %L, %L, ''grading'')', pg_temp.id('A'), pg_temp.id('s2_sid'), pg_temp.id('told_s'))), '^23503', 'not for a section of another test');
select is(pg_temp.listed(), 's2_sid:scoring_fast', 'what moved a moment ago is left alone');

-- Half an hour later.
create function pg_temp.age() returns void language plpgsql as $f$
begin
  perform pg_temp.raw('public.quality_progress', 'update public.quality_progress set updated_at = now() - interval ''31 minutes''');
  perform pg_temp.raw('quality.job_state', 'update quality.job_state set updated_at = now() - interval ''31 minutes''');
end
$f$;
create function pg_temp.base(p_item text) returns jsonb language sql as $f$
  select jsonb_build_object('org_id', si.org_id, 'session_id', si.session_id, 'session_item_id', si.id) from public.session_items as si where si.id = pg_temp.id(p_item)
$f$;
create function pg_temp.hold(p_item text, p_no int default 1) returns text language sql as $f$
  select pg_temp.qi('A', 'quality.item_holds', pg_temp.base(p_item) || jsonb_build_object('scoring_version', 'm5-scoring-v1', 'hold_no', p_no, 'reason', 'guard'))
$f$;
select pg_temp.age();
select is(pg_temp.listed(), 'n1_sid:scoring_fast s1_sid:scoring_fast s2_sid:scoring_fast', 'without a card they are listed again');
select is(pg_temp.qi('A', 'quality.job_state', pg_temp.base('s1_1') || '{"step": "grade"}'), 'OK 1', 'a step that waits for a budget');
select is(pg_temp.listed(), 'n1_sid:scoring_fast s2_sid:scoring_fast', 'counts as work in flight');
select pg_temp.age();
select is(pg_temp.hold('s1_1') || pg_temp.hold('s2_1') || pg_temp.hold('s2_2'), 'OK 1OK 1OK 1', 'fixture: one of two questions of s1 is held, both of s2');
select is(pg_temp.listed(), 'n1_sid:scoring_fast s1_sid:scoring_fast', 's2 waits for a person; the lost message of s1 is found although its other question is held');
select is(pg_temp.bind('ta') || pg_temp.run('s1_2'), 'OK 1OK 1', 'fixture: the other question of s1 is graded');
select is(pg_temp.listed(), 'n1_sid:scoring_fast', 'then s1 waits for a person too');
select is(private.ops_requeue_scoring(pg_temp.id('A'), pg_temp.id('s2_sid'), pg_temp.id('s2_1')), 1, 'the operator lets one go');
select is(pg_temp.listed(), 'n1_sid:scoring_fast s2_sid:scoring_fast', 'and it is sent again at once');
-- Two attempts are one question: a hold on the retake settles it.
select is(pg_temp.served('s2', 1, 2) || pg_temp.hold('s2_1r'), 'OK 1OK 1', 'fixture: the retake of that question is held');
select is(pg_temp.listed(), 'n1_sid:scoring_fast', 'a hold on either attempt settles the question');
select is(private.sweep_mark(jsonb_build_array(jsonb_build_object('org_id', pg_temp.id('A'), 'session_id', pg_temp.id('n1_sid'), 'stage', 'scoring_fast'))), 1, 'a listed session is marked');
select is(pg_temp.listed(), '', 'and not sent twice');
delete from private.sweep_marks;
-- Nothing of a test could be scored: finished without a card.
select is(pg_temp.over('ta', 'z1') || pg_temp.progress('z1', 'not_scorable'), 'OK 1OK 1', 'fixture: a session that cannot be scored');
select pg_temp.age();
select is(pg_temp.listed(), 'n1_sid:scoring_fast', 'it is not listed');
-- The probe.
select is(pg_temp.raw('public.sessions', format('update public.sessions set probe_answered = (id = %L) where id in (%L, %L)', pg_temp.id('z1_sid'), pg_temp.id('z1_sid'), pg_temp.id('s1_sid'))), 'OK 2', 'fixture: one candidate answered the last question');
select is(pg_temp.listed(), 'n1_sid:scoring_fast z1_sid:probe_check', 'its check is listed, whatever became of the score');
select is(pg_temp.q('A', format('insert into public.idempotency_keys (org_id, scope, key, expires_at) values (%L, ''probe_check'', %L, now() + interval ''1 day'')', pg_temp.id('A'), pg_temp.id('z1_sid') || ':probe_check:m5-scoring-v1')), 'OK 1', 'the check leaves its key');
select is(pg_temp.listed(), 'n1_sid:scoring_fast', 'and is done');
select is((select count(*)::int from private.sweep_pending_scoring_m5(0, '{m5-scoring-v1}')) + (select count(*)::int from private.sweep_pending_scoring_m5(null, '{m5-scoring-v1}')), 0, 'no limit, no rows');

-- What the accepted notice covers (A5-36).
create function pg_temp.covers(p_role text, p_job text, p_org text, p_key text, p_purpose text) returns text language plpgsql as $f$
declare v text;
begin
  if p_role is not null then
    perform pg_temp.w(p_role, pg_temp.id(p_job));
  end if;
  execute format('select private.notice_covers(%L, %L, %L)::text', pg_temp.id(p_org), pg_temp.id(p_key), p_purpose) into v;
  perform pg_temp.op();
  return v;
exception when others then
  return sqlstate;
end
$f$;
create function pg_temp.notice(p_version int) returns text language sql as $f$
  select pg_temp.raw('public.notice_versions', format('update public.notice_versions set version = %s where id = (select c.notice_version_id from public.consents as c join public.sessions as s on s.consent_id = c.id where s.id = %L)', p_version, pg_temp.id('s1_sid')))
$f$;
create temp table purposes as select unnest(array['grading', 'speech_to_text', 'speaking_level', 'grader_instruction', 'probe_consistency', 'staff_listening']) as p;
select is((select string_agg(distinct pg_temp.covers(null, null, 'A', 's1_sid', p), ' ') from purposes), 'false', 'the notice of today covers nothing of it');
select is(pg_temp.notice(903), 'OK 1', 'fixture: the accepted notice becomes a later version');
select is((select string_agg(distinct pg_temp.covers(null, null, 'A', 's1_sid', p), ' ') from purposes), 'true', 'a version from 3 on covers all six');
select is(pg_temp.covers('trace_quality_worker', 'A', 'A', 's1_sid', 'grading'), 'true', 'for the scoring worker in its own job');
select is(pg_temp.covers('trace_quality_worker', 'B', 'A', 's1_sid', 'grading'), 'false', 'not in the job of another org');
select is(pg_temp.covers(null, null, 'B', 's1_sid', 'grading'), 'false', 'a session of another org, also for the owner''s functions');
select is(pg_temp.covers(null, null, 'A', 's1_sid', x), 'false', format('purpose %s', coalesce(x, 'null'))) from unnest(array['client_pack', 'anything', '', null]) as x;
select is(coalesce((select private.notice_covers(o, s, 'grading'))::text, 'null'), 'false', 'a missing org or session') from (values (null::uuid, pg_temp.id('s1_sid')), (pg_temp.id('A'), null), (pg_temp.id('A'), gen_random_uuid())) as x(o, s);
select matches(pg_temp.as_(r, 'A', format('select private.notice_covers(%L, %L, ''grading'')', pg_temp.id('A'), pg_temp.id('s1_sid'))), '^42501', r || ' may not ask') from unnest(array['admin', 'anon', 'service_role', 'trace_api', 'trace_candidate', 'trace_worker', 'trace_integrity_worker']) as r;
select * from finish();
rollback;
