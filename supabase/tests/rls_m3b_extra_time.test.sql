-- rls_m3b_extra_time (spec specs/m3b-candidate-experience.md §12 row rls_m3b_extra_time; §1.9 F-M3b-2; W0-4; B-11; §3.5; §5.2 extra_time_requests; I-M3b-3, I-M3b-4; AT-M3b-08). Synthetic data.
begin;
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
    'payload_ct', pg_temp.ct('acc-' || p_key), 'key_version', 1, 'declaration_id', md5('decl-' || p_key)::uuid)
    || p_over)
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
select plan(142);
-- Org A's policy: 10 percent is automatic. ds: a scheduled-mode drive in workspace A1; w2: the workspace A2 version.
select pg_temp.pooltv('ta', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.pooltv('t2', pg_temp.id('A'), pg_temp.id('A2'));
select pg_temp.pooltv('tb', pg_temp.id('B'), pg_temp.id('BW'));
update public.org_policies set extra_time_auto_approve_max_pct = 10 where org_id = pg_temp.id('A');
select pg_temp.drive('ds', 'ta', 'scheduled');
select pg_temp.slot('s1', 'ds', 0.5, 20);
update public.drives set status = 'scheduled' where id = pg_temp.id('ds');
select pg_temp.cand('c' || n, pg_temp.id('A'), pg_temp.id('A1')) from generate_series(1, 6) as n;
select pg_temp.dinv('d' || n, 'ds', 's1', 'c' || n) from generate_series(1, 6) as n;
select pg_temp.agree('d' || n) from generate_series(1, 6) as n;
select pg_temp.cready('a' || n, 'ta') from generate_series(1, 9) as n;
select pg_temp.cready('n1', 'ta', false);
select pg_temp.cready('x1', 't2');
select pg_temp.cready('x2', 't2');
select pg_temp.cready('b1', 'tb');
update auth.users set email_confirmed_at = now() where id <> '00000000-0000-4000-8000-000000000006';

-- ===== Boundary =====
select is(pg_temp.policies('public.extra_time_requests') || ' ' || (select relrowsecurity from pg_catalog.pg_class where oid = 'public.extra_time_requests'::regclass), 'extra_time_requests_insert_candidate:a:trace_candidate extra_time_requests_select_api:r:trace_api extra_time_requests_select_candidate:r:trace_candidate extra_time_requests_select_staff:r:authenticated extra_time_requests_update_candidate:w:trace_candidate extra_time_requests_update_staff:w:authenticated true', 'RLS on, one policy per role and operation, no DELETE');
select is(pg_temp.privs('public.extra_time_requests', 'trace_candidate'), 'INSERT(choice,id,invitation_id,org_id,requested_pct) SELECT(choice,decided_at,decision_due_at,granted_pct,id,invitation_id,org_id,policy_max_pct,requested_at,requested_pct,status) UPDATE(choice)', 'DB-20: the candidate reads its request without who decided it, and writes the percentage and the choice');
select is(pg_temp.privs('public.extra_time_requests', 'authenticated'), 'SELECT(candidate_id,choice,decided_at,decided_by,decided_by_kind,decision_due_at,drive_id,granted_pct,id,invitation_id,org_id,policy_max_pct,reminded_at,requested_at,requested_pct,reschedule_used_at,status,workspace_id) UPDATE(status)', 'members read the request and write the decision only');
select is(pg_temp.privs('public.extra_time_requests', 'trace_api'), 'SELECT(choice,decision_due_at,granted_pct,id,invitation_id,org_id,policy_max_pct,requested_at,requested_pct,reschedule_used_at,status)', 'the api reads what sessionGrant and the candidate''s own state need');
select is((select string_agg(r, ' ') from unnest(array['anon', 'service_role', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker', 'trace_candidate_gateway', 'trace_authoring_worker', 'trace_admin_worker']) as r where pg_temp.privs('public.extra_time_requests', r) is not null), null, 'DB2-16: no other role, the worker included, has a privilege of its own');
select is((select string_agg(tgname || ':' || tgenabled::text, ' ' order by tgname) from pg_catalog.pg_trigger where not tgisinternal and tgrelid = 'public.extra_time_requests'::regclass), 'extra_time_requests_after:A extra_time_requests_guard:A extra_time_requests_no_truncate:A', 'triggers: ENABLE ALWAYS');
select is((select string_agg(r || ':' || p.proname, ' ' order by r, p.proname) from pg_catalog.pg_proc as p cross join unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker', 'trace_candidate', 'trace_candidate_gateway', 'trace_authoring_worker', 'trace_admin_worker']) as r where p.pronamespace = 'private'::regnamespace and p.proname like 'extra\_time\_%' and has_function_privilege(r, p.oid, 'EXECUTE')), 'trace_worker:extra_time_reminder_result trace_worker:extra_time_reminders trace_worker:extra_time_sla', 'EXECUTE: the three job functions, for trace_worker only');

-- ===== The request (candidate, lobby token) =====
select is((select string_agg(left(pg_temp.c('a1', pg_temp.xt('a1', 25, 'ask'), t), 5), ' ') from unnest(array['session', 'portal']) as t), '42501 42501', 'I: not with a session or a portal token');
select is((select string_agg(distinct pg_temp.d('a1', pg_temp.xt('a1', 25, 'ask'), 'lobby', o), ' ; ') from unnest(array['{"typ": "session"}', '{"typ": "portal"}', '{"typ": null}', '{"org_id": null}', '{"invitation_id": null}', '{"candidate_id": null}', '{"candidate_id": "x"}']::jsonb[]) as o), '42501 TRACE_GUARD: the invitation is outside the claims', 'I: wrong typ, NULL or malformed claims');
select is(pg_temp.d('a2', pg_temp.xt('a1', 25, 'ask')) || ' ; ' || pg_temp.d('b1', pg_temp.xt('a1', 25, 'ask')), '42501 TRACE_GUARD: the invitation is outside the claims ; 42501 TRACE_GUARD: the invitation is outside the claims', 'I: not for another invitation, nor across orgs');
select is(pg_temp.c('n1', pg_temp.xt('n1', 25, 'ask')), '42501 TRACE_GUARD: the invitation is not ready for this answer', 'I: not before the consent');
select is(pg_temp.c('b1', pg_temp.xt('b1', 25, 'auto')) || '|' || pg_temp.xr('b1'), 'OK 1|auto_approved|auto|25|25|25|policy|-|t', 'B-11: within the policy (25 of 25): approved at once');
select is(pg_temp.c('a1', pg_temp.xt('a1', 25, 'ask')) || '|' || pg_temp.xr('a1'), 'OK 1|pending|ask|25|10|-|-|-|f', 'B-11: above the policy (25 of 10): pending');
select is((select concat_ws('|', decision_due_at = requested_at + interval '47 hours 55 minutes', requested_at = now(), r.workspace_id = i.workspace_id, r.candidate_id = i.candidate_id, r.drive_id is null, r.reminded_at is null) from public.extra_time_requests as r join public.invitations as i on i.id = r.invitation_id where i.id = pg_temp.id('a1')), 't|t|t|t|t|t', 'B-11: due inside 48 hours; scope and time from the guard');
select is(pg_temp.c('a2', pg_temp.xt('a2', 50, 'start_now')) || '|' || pg_temp.xr('a2'), 'OK 1|auto_approved|start_now|50|10|10|policy|-|t', 'B-11: start now: the automatic amount only');
select is((select string_agg(left(pg_temp.c('a3', pg_temp.xt('a3', p, ch)), 5), ' ') from (values (25, 'auto'), (100, 'auto'), (30, 'ask'), (0, 'ask'), (125, 'ask'), (50, 'maybe')) as x(p, ch)) || ' ' || left(pg_temp.c('b1', pg_temp.xt('b1', 25, 'ask')), 5), '23514 23514 23514 23514 23514 23514 23514', 'I: no automatic approval above the policy, and no other percentage or choice');
select matches(pg_temp.c('a1', pg_temp.xt('a1', 50, 'ask')), '^23505', 'I: one request per invitation');
select is((select string_agg(distinct pg_temp.d('a3', pg_temp.xt('a3', 50, 'ask', o)), ' ; ') from unnest(array['{"status": "approved"}', '{"granted_pct": 50}', '{"policy_max_pct": 25}', '{"requested_at": "2026-01-01"}', '{"decision_due_at": "2026-01-01"}', '{"decided_by_kind": "member"}', '{"decided_by": "00000000-0000-4000-8000-000000000001"}', '{"decided_at": "2026-01-01"}', '{"reminded_at": "2026-01-01"}', '{"reschedule_used_at": "2026-01-01"}', '{"workspace_id": "b1000000-0000-4000-8000-000000000002"}', '{"candidate_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}', '{"drive_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}']::jsonb[]) as o), '42501 TRACE_GUARD: the state of a request is set by the database', 'I: every supplied value is refused');
select is(pg_temp.each(array['owner', 'recruiter', 'trace_api', 'trace_worker', 'service_role'], pg_temp.xt('a3', 50, 'ask')) || ' ' || left(pg_temp.a('op', pg_temp.xt('a3', 50, 'ask')), 17), 'owner:denied recruiter:denied trace_api:denied trace_worker:denied service_role:denied 42501 TRACE_GUARD', 'I: only the candidate asks');
select is(pg_temp.c('d1', pg_temp.xt('d1', 100, 'ask')) || '|' || pg_temp.opv('select (drive_id = pg_temp.id(''ds''))::text from public.extra_time_requests where invitation_id = pg_temp.id(''d1'')'), 'OK 1|true', 'I: a drive invitation''s request names its drive');
select is((select string_agg(distinct pg_temp.keys(details) || ':' || (details ->> 'status') || ':' || actor_kind || ':' || (candidate_id is not null), ' ' order by pg_temp.keys(details) || ':' || (details ->> 'status') || ':' || actor_kind || ':' || (candidate_id is not null)) from public.audit_log where action = 'extra_time.requested'), 'choice,invitation_id,requested_pct,status:auto_approved:candidate:true choice,invitation_id,requested_pct,status:pending:candidate:true', 'audit: each request, as the candidate');

-- ===== Start now after all (candidate) =====
select pg_temp.ask('a3', 75);
select is(pg_temp.c('a3', 'update public.extra_time_requests set choice = ''start_now''', 'session') || ' ' || pg_temp.c('a3', 'update public.extra_time_requests set choice = ''start_now''', 'portal') || ' ' || pg_temp.c('a4', 'update public.extra_time_requests set choice = ''start_now''') || ' ' || pg_temp.c('b1', 'update public.extra_time_requests set choice = ''start_now'''), 'OK 0 OK 0 OK 0 OK 0', 'U: only its own request, under a lobby token, while it is pending');
select is((select string_agg(distinct pg_temp.c('a3', 'update public.extra_time_requests set choice = ''start_now''', 'lobby', o), ' ; ') from unnest(array['{"typ": null}', '{"typ": "x"}', '{"typ": ["lobby"]}', '{"org_id": null}', '{"org_id": "x"}', '{"invitation_id": null}', '{"invitation_id": "1"}', '{"candidate_id": null}', '{"candidate_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}']::jsonb[]) as o), 'OK 0', 'U: NULL, malformed or foreign claims reach no request');
select is((select string_agg(distinct pg_temp.d('a3', format('update public.extra_time_requests set choice = ''start_now'' where id = %L', pg_temp.rid('a3')), 'lobby', o), ' ; ') from unnest(array['{"typ": null}', '{"typ": "x"}', '{"typ": ["lobby"]}', '{"org_id": null}', '{"org_id": "x"}', '{"invitation_id": null}', '{"invitation_id": "1"}', '{"candidate_id": null}', '{"candidate_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}']::jsonb[]) as o), '42501 TRACE_GUARD: the invitation is outside the claims', 'U: and the guard alone refuses each of them');
select pg_temp.clraw('{');
select is(pg_temp.try('update public.extra_time_requests set choice = ''start_now'''), 'OK 0', 'U: nor do claims that are not JSON');
select pg_temp.op();
select is(split_part(pg_temp.xr('a3'), '|', 1), 'pending', 'U: the request is unchanged by all of them');
select is(pg_temp.d('a3', format('update public.extra_time_requests set choice = ''start_now'' where id = %L', pg_temp.rid('a3')), 'session') || ' ; ' || pg_temp.d('a4', format('update public.extra_time_requests set choice = ''start_now'' where id = %L', pg_temp.rid('a3'))), '42501 TRACE_GUARD: the invitation is outside the claims ; 42501 TRACE_GUARD: the invitation is outside the claims', 'U: the guard alone says so too');
select matches(pg_temp.c('a3', 'update public.extra_time_requests set status = ''approved'''), '^42501 permission denied', 'U: the candidate cannot decide');
select is((select string_agg(distinct pg_temp.d('a3', format('update public.extra_time_requests set %s where id = %L', s, pg_temp.rid('a3'))), ' ; ') from unnest(array['status = ''approved''', 'granted_pct = 75', 'choice = ''auto''', 'choice = ''start_now'', granted_pct = 75', 'requested_pct = 25', 'policy_max_pct = 25', 'decision_due_at = now()']) as s), '42501 TRACE_GUARD: the candidate may only choose to start now', 'U: nor by any other column');
select is(pg_temp.c('a3', 'update public.extra_time_requests set choice = ''start_now''') || '|' || pg_temp.xr('a3') || '|' || pg_temp.opv('select (decision_due_at is not null)::text from public.extra_time_requests where id = pg_temp.rid(''a3'')'), 'OK 1|auto_approved|start_now|75|10|10|policy|-|t|true', 'B-11: pending to start now: the automatic amount');
select is(pg_temp.a('owner', format('update public.extra_time_requests set status = ''approved'' where id = %L', pg_temp.rid('a3'))), 'OK 0', 'U: a request that is no longer pending is not decided again');

-- ===== The member's decision =====
select is(pg_temp.each(array['reviewer', 'ws_recruiter', 'hm', 'cv', 'staff', 'outsider', 'b_admin', 'admin_aal1', 'recruiter_pw', 'trace_api', 'trace_worker', 'trace_messaging_worker', 'trace_candidate', 'service_role'], format('update public.extra_time_requests set status = ''approved'' where id = %L', pg_temp.rid('a1'))), 'reviewer:OK 0 ws_recruiter:OK 0 hm:OK 0 cv:OK 0 staff:OK 0 outsider:OK 0 b_admin:OK 0 admin_aal1:OK 0 recruiter_pw:OK 0 trace_api:denied trace_worker:denied trace_messaging_worker:denied trace_candidate:denied service_role:denied', 'U: a workspace, org or role outside the rule decides nothing');
create function pg_temp.dwho(p_who text, p_sql text, p_marker boolean default false) returns text language plpgsql as $f$
declare v text;
begin
  perform pg_temp.who(p_who);
  if p_marker then
    perform set_config('trace.extra_time_sla', 'on', true);
  end if;
  v := pg_temp.dtry(p_sql);
  perform pg_temp.op();
  perform set_config('trace.extra_time_sla', '', true);
  return v;
end
$f$;
select is((select string_agg(distinct pg_temp.dwho(w, format('update public.extra_time_requests set status = ''approved'' where id = %L', pg_temp.rid('a1')), m), ' ; ') from unnest(array['op', 'reviewer', 'ws_recruiter', 'hm', 'cv', 'staff', 'outsider', 'b_admin', 'trace_api', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker', 'service_role']) as w cross join unnest(array[true, false]) as m) ~ '^(42501 TRACE_GUARD: [a-z -]+( ; )?)+$', true, 'F-M3b-2: silence never approves: no role but a member of the workspace can approve, the operator and the worker with the SLA marker included');
select is(pg_temp.dwho('trace_worker', format('update public.extra_time_requests set status = ''approved'', granted_pct = 25, decided_by_kind = ''sla'' where id = %L', pg_temp.rid('a1')), true), '42501 TRACE_GUARD: the job may only close a due request or record its reminder', 'F-M3b-2: nor with the other columns filled in');
alter table public.extra_time_requests disable trigger extra_time_requests_guard;
select is((select string_agg(left(pg_temp.try(format('update public.extra_time_requests set %s where id = %L', s, pg_temp.rid('a1'))), 5), ' ') from unnest(array['status = ''approved'', granted_pct = 25, decided_by_kind = ''sla'', decided_at = now()', 'status = ''approved'', granted_pct = 25, decided_by_kind = ''policy'', decided_at = now()', 'status = ''approved'', granted_pct = 25, decided_by_kind = ''member'', decided_at = now()', 'status = ''approved'', granted_pct = 25, decided_at = now()', 'status = ''approved'', granted_pct = 25', 'status = ''expired'', granted_pct = 25, decided_by_kind = ''sla'', decided_at = now()', 'status = ''denied'', granted_pct = 25, decided_by_kind = ''member'', decided_by = gen_random_uuid(), decided_at = now()', 'status = ''approved'', granted_pct = 50, decided_by_kind = ''member'', decided_by = gen_random_uuid(), decided_at = now()', 'status = ''expired'', granted_pct = null, decided_by_kind = ''sla'', decided_at = now()', 'granted_pct = 10', 'decided_by = gen_random_uuid()', 'decision_due_at = null', 'decision_due_at = requested_at + interval ''48 hours''', 'choice = ''start_now''', 'policy_max_pct = 26', 'status = ''expired'', granted_pct = 10, decided_by_kind = ''sla''']) as s), '23514 23514 23514 23514 23514 23514 23514 23514 23514 23514 23514 23514 23514 23514 23514 23514', 'F-M3b-2, DB2-4: with the guard switched off the CHECKs alone refuse an approval without a member, any amount that is not the rule''s, and a half-decided row');
alter table public.extra_time_requests enable always trigger extra_time_requests_guard;
select is((select string_agg(distinct pg_temp.dwho('owner', format('update public.extra_time_requests set %s where id = %L', s, pg_temp.rid('a1'))), ' ; ') from unnest(array['status = ''expired''', 'status = ''auto_approved''', 'status = ''approved'', granted_pct = 100', 'granted_pct = 100', 'status = ''approved'', decided_by = gen_random_uuid()', 'reminded_at = now()', 'choice = ''start_now''']) as s), '42501 TRACE_GUARD: a member may only approve or deny a request', 'U: a member approves or denies, nothing else');
select is(pg_temp.a('recruiter', format('update public.extra_time_requests set status = ''approved'' where id = %L', pg_temp.rid('a1'))) || '|' || pg_temp.xr('a1'), 'OK 1|approved|ask|25|10|25|member|' || pg_temp.id('recruiter') || '|t', 'B-11: approved: the requested amount, with the member''s id');
select pg_temp.ask('x1', 50);
select is(pg_temp.a('ws_recruiter', format('update public.extra_time_requests set status = ''denied'' where id = %L', pg_temp.rid('x1'))) || '|' || pg_temp.xr('x1'), 'OK 1|denied|ask|50|10|10|member|' || pg_temp.id('ws_recruiter') || '|t', 'B-11: denied: the automatic amount (a recruiter of that workspace decides)');
select is((select string_agg(actor_kind || ':' || (details ->> 'status') || ':' || (details ->> 'granted_pct') || ':' || (actor_user_id is not null), ' ' order by details ->> 'status') from public.audit_log where action = 'extra_time.decided' and object_id in (pg_temp.rid('a1'), pg_temp.rid('x1'))), 'org_user:approved:25:true org_user:denied:10:true', 'audit: each decision, as the member');
select is((select count(*)::int from public.outbound_messages where purpose = 'extra_time'), 0, 'DB-9: an invitation without a drive gets no message');
select is(pg_temp.a('admin', format('update public.extra_time_requests set status = ''approved'' where id = %L', pg_temp.rid('d1'))) || '|' || pg_temp.opv('select string_agg(concat_ws('':'', m.status, m.channel, m.idempotency_key = pg_temp.id(''d1'') || '':extra_time:'' || pg_temp.rid(''d1''), m.scheduled_for = now(), m.workspace_id = pg_temp.id(''A1'')), '' '') from public.outbound_messages as m where m.purpose = ''extra_time'''), 'OK 1|planned:email:t:t:t', 'B-11: a drive row''s decision plans the one neutral message in the same transaction');

-- ===== SELECT =====
select is(pg_temp.each(array['owner', 'admin', 'recruiter', 'ws_recruiter', 'reviewer', 'hm', 'cv', 'staff', 'outsider', 'b_admin', 'admin_aal1', 'recruiter_pw'], 'select * from public.extra_time_requests'), 'owner:OK 5 admin:OK 5 recruiter:OK 5 ws_recruiter:OK 1 reviewer:OK 0 hm:OK 0 cv:OK 0 staff:OK 0 outsider:OK 0 b_admin:OK 1 admin_aal1:OK 0 recruiter_pw:OK 0', 'S: owners, admins and recruiters of the workspace');
select is((select string_agg(pg_temp.c('a1', 'select id, org_id, invitation_id, requested_pct, choice, policy_max_pct, status, granted_pct, requested_at, decision_due_at, decided_at from public.extra_time_requests', t), ' ') from unnest(array['lobby', 'session', 'portal']) as t) || ' ' || pg_temp.c('a4', 'select id from public.extra_time_requests') || ' ' || pg_temp.c('a1', 'select id from public.extra_time_requests', 'lobby', '{"typ": null}') || ' ' || pg_temp.c('a1', 'select id from public.extra_time_requests', 'lobby', '{"candidate_id": null}') || ' ' || pg_temp.c('a1', 'select id from public.extra_time_requests', 'lobby', jsonb_build_object('org_id', pg_temp.id('B'))) || ' ' || pg_temp.a('trace_candidate', 'select id from public.extra_time_requests'), 'OK 1 OK 1 OK 1 OK 0 OK 0 OK 0 OK 0 OK 0', 'S: the candidate reads its own only');
select is((select string_agg(left(pg_temp.c('a1', format('select %I from public.extra_time_requests', c)), 23), ' ; ') from unnest(array['decided_by', 'decided_by_kind', 'reminded_at']) as c), '42501 permission denied ; 42501 permission denied ; 42501 permission denied', 'SEC-11: and never who decided it');
select is(pg_temp.av('trace_api', format('select status || granted_pct from public.extra_time_requests where org_id = %L and invitation_id = %L', pg_temp.id('A'), pg_temp.id('a1'))) || ' ' || pg_temp.a('trace_api', 'select status from public.extra_time_requests where org_id <> ' || quote_literal(pg_temp.id('A'))), 'approved25 OK 0', 'S: the api reads its own org''s');
select is(pg_temp.a('trace_api', 'select requested_pct, requested_at from public.extra_time_requests') || ' ' || (select string_agg(left(pg_temp.a('trace_api', format('select %I from public.extra_time_requests', c)), 23), ' ') from unnest(array['decided_by', 'decided_by_kind', 'decided_at', 'candidate_id', 'workspace_id', 'drive_id', 'reminded_at']) as c), 'OK 5 ' || (select string_agg('42501 permission denied', ' ') from generate_series(1, 7)), 'S: the api reads what was asked and when, and not who decided or any other column');
select is(pg_temp.each(array['owner', 'trace_api', 'trace_worker', 'trace_candidate'], 'delete from public.extra_time_requests') || ' ' || pg_temp.dwho('owner', 'delete from public.extra_time_requests') || ' ; ' || pg_temp.a('op', 'truncate public.extra_time_requests cascade'), 'owner:denied trace_api:denied trace_worker:denied trace_candidate:denied 42501 TRACE_GUARD: an extra-time request is never deleted ; 42501 TRACE_GUARD: an extra-time request is never deleted', 'D: nobody');

-- ===== The SLA job =====
select pg_temp.ask(k, 100) from unnest(array['a4', 'a5', 'd2', 'x2']) as k;
select is((select string_agg(pg_temp.av(w, 'select count(*)::text from private.extra_time_sla(10)'), ' ; ') from unnest(array['op', 'owner', 'trace_api', 'trace_candidate', 'trace_messaging_worker', 'service_role']) as w) ~ '^42501 TRACE_GUARD: the extra-time job runs as the worker( ; 42501 permission denied for (function extra_time_sla|schema private)){5}$', true, 'SLA: trace_worker only');
select is((select string_agg(distinct left(pg_temp.sla(n), 23), ' ') from unnest(array[0, -1, 501, null]) as n), '22023 TRACE_BAD_INPUT: ', 'SLA: a limit of 1 to 500');
select is(pg_temp.sla(), '0', 'SLA: nothing is due yet');
select pg_temp.older('a4', interval '47 hours 54 minutes');
select is(pg_temp.sla(), '0', 'AT-M3b-08: nor at 47 h 54 min');
select is(pg_temp.dwho('trace_worker', format('update public.extra_time_requests set status = ''expired'' where id = %L', pg_temp.rid('a4')), true), '42501 TRACE_GUARD: the job may only close a due request or record its reminder', 'SLA: the guard holds the due time, whatever the job asks');
select pg_temp.older('a4', interval '1 minute');
select pg_temp.older('d2', interval '48 hours');
select is(pg_temp.dwho('trace_worker', format('update public.extra_time_requests set status = ''expired'' where id = %L', pg_temp.rid('a4'))), '42501 TRACE_GUARD: the job may only close a due request or record its reminder', 'DB2-2: nor without the marker');
select is(pg_temp.sla(1) || ' ' || pg_temp.xr('d2'), '1 expired|ask|100|10|10|sla|-|t', 'SLA: oldest first, up to the limit; closed as expired with the automatic amount');
select is(pg_temp.sla() || ' ' || pg_temp.xr('a4') || ' ' || pg_temp.xr('a5'), '1 expired|ask|100|10|10|sla|-|t pending|ask|100|10|-|-|-|f', 'F-M3b-2: the first run at 47 h 55 min closes it, never with the requested amount; one that is not due stays');
select is(pg_temp.sla(), '0', 'SLA: a second run does nothing');
select is((select count(*)::int from public.extra_time_requests where status = 'pending' and decision_due_at <= now()), 0, 'I-M3b-4: nothing stays pending past its due time');
select is(current_setting('trace.extra_time_sla', true), '', 'SLA: the marker does not outlive the call');
select is((select string_agg(concat_ws(':', actor_kind, coalesce(actor_user_id::text, '-'), details ->> 'decided_by_kind', details ->> 'granted_pct'), ' ') from public.audit_log where action = 'extra_time.decided' and object_id in (pg_temp.rid('a4'), pg_temp.rid('d2'))), 'system:-:sla:10 system:-:sla:10', 'audit: the job''s decisions, as the system');
select is((select count(*)::int from public.outbound_messages where purpose = 'extra_time' and invitation_id = pg_temp.id('d2')), 1, 'SLA: a drive row gets its message');

-- ===== No message where the messaging worker would refuse it =====
select pg_temp.ask('d3', 100);
select pg_temp.op();
update public.drives set status = 'cancelled' where id = pg_temp.id('ds');
select is(pg_temp.a('owner', format('update public.extra_time_requests set status = ''denied'' where id = %L', pg_temp.rid('d3'))), 'OK 1', 'M2-REV-1: a decision after the drive was cancelled stands');
select is((select count(*) || ' ' || string_agg(distinct status, ' ') from public.outbound_messages where purpose = 'extra_time') || ' ' || (select count(*) from public.outbound_messages where purpose = 'extra_time' and invitation_id = pg_temp.id('d3')), '2 cancelled 0', 'M2-REV-1: and sends nothing: no new message, and the two planned ones were cancelled with the drive');

-- ===== Reminders: an outbox (W0-4) =====
select is((select relrowsecurity || '|' || coalesce(pg_temp.policies('private.extra_time_reminder_sends'), 'no policy') || '|' || coalesce((select string_agg(r, ' ') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker', 'trace_candidate', 'trace_authoring_worker', 'trace_admin_worker']) as r where pg_temp.privs('private.extra_time_reminder_sends', r) is not null), 'no grant') from pg_catalog.pg_class where oid = 'private.extra_time_reminder_sends'::regclass), 'true|no policy|no grant', 'outbox: RLS on, no policy, no grant to any role');
select is((select string_agg(column_name || ':' || data_type, ' ' order by ordinal_position) from information_schema.columns where table_schema = 'private' and table_name = 'extra_time_reminder_sends'), 'org_id:uuid request_id:uuid user_id:uuid claim_id:uuid attempts:smallint available_at:timestamp with time zone sent_at:timestamp with time zone closed_at:timestamp with time zone created_at:timestamp with time zone', 'outbox: ids and times only, never an address');
select is((select string_agg(pg_temp.av(w, 'select count(*)::text from private.extra_time_reminders(10)'), ' ; ') from unnest(array['op', 'owner', 'trace_api', 'trace_candidate', 'trace_messaging_worker', 'service_role']) as w) ~ '^42501 TRACE_GUARD: the extra-time job runs as the worker( ; 42501 permission denied for (function extra_time_reminders|schema private)){5}$', true, 'reminders: trace_worker only');
select pg_temp.older('a5', interval '23 hours 59 minutes');
select is(pg_temp.rem(), 'none', 'AT-M3b-08: no reminder at 23 h 59 min');
select pg_temp.older('a5', interval '1 minute');
select is(pg_temp.rem(), 'p-admin p-admin-aal1 p-owner-admin p-recruiter-otp', 'W0-4: at 24 h: the active owners, admins and recruiters of the workspace with a confirmed address (not another workspace''s recruiter, a reviewer, a hiring manager or an unconfirmed member)');
select is((select concat_ws('|', reminded_at = now(), status) from public.extra_time_requests where id = pg_temp.rid('a5')) || ' ' || (select count(*) from public.audit_log where action = 'extra_time.reminded' and object_id = pg_temp.rid('a5') and actor_kind = 'system'), 't|pending 1', 'W0-4: the request is marked once and audited; it stays pending');
select is(pg_temp.rem(), 'none', 'W0-4: a claimed row is not given twice under its lease');
create function pg_temp.res(p_req text, p_user text, p_sent boolean, p_claim uuid default null) returns text language plpgsql as $f$
declare v_claim uuid; v_r uuid := pg_temp.rid(p_req); v_u uuid := pg_temp.id(p_user);
begin
  perform pg_temp.op();
  select coalesce(p_claim, s.claim_id) into v_claim from private.extra_time_reminder_sends as s where s.request_id = v_r and s.user_id = v_u;
  return pg_temp.av('trace_worker', format('select private.extra_time_reminder_result(%L, %L, %L, %L)::text', v_r, v_u, v_claim, p_sent));
end
$f$;
-- lease(user, interval): moves the row's next time back.
create function pg_temp.lease(p_user text, p_by interval) returns void language sql as $f$
  update private.extra_time_reminder_sends as s set available_at = s.available_at - p_by where s.user_id = pg_temp.id(p_user)
$f$;
select is(pg_temp.res('a5', 'owner', true, gen_random_uuid()) || ' ' || pg_temp.res('a5', 'owner', true) || ' ' || pg_temp.res('a5', 'owner', true) || ' ' || pg_temp.res('a5', 'owner', false), 'false true false false', 'W0-4: only the claim that holds records a result, once');
select is(pg_temp.res('a5', 'admin', false) || ' ' || pg_temp.opv('select concat_ws(''|'', claim_id is null, attempts, available_at = now() + interval ''2 minutes'', sent_at is null) from private.extra_time_reminder_sends where user_id = pg_temp.id(''admin'')'), 'true t|1|t|t', 'W0-4: a failed send waits 2 minutes after the first attempt');
select pg_temp.lease('admin', interval '2 minutes');
select is(pg_temp.rem(), 'p-admin', 'W0-4: and is then given again, alone');
select pg_temp.lease('recruiter', interval '9 minutes 59 seconds');
select is(pg_temp.rem(), 'none', 'W0-4: a killed run''s claim holds for 10 minutes');
create temp table old_claim as select claim_id from private.extra_time_reminder_sends where user_id = pg_temp.id('recruiter');
select pg_temp.lease('recruiter', interval '1 second');
select is(pg_temp.rem() || ' ' || pg_temp.res('a5', 'recruiter', true, (select claim_id from old_claim)) || ' ' || pg_temp.res('a5', 'recruiter', true), 'p-recruiter-otp false true', 'W0-4: then the next run sends it under a new claim, and the old one no longer counts');
update private.extra_time_reminder_sends set attempts = 9 where user_id = pg_temp.id('admin');
select is(pg_temp.res('a5', 'admin', false) || ' ' || pg_temp.opv('select (available_at = now() + interval ''60 minutes'')::text from private.extra_time_reminder_sends where user_id = pg_temp.id(''admin'')'), 'true true', 'W0-4: the wait never passes an hour');
-- A person who lost the role, or a request that was decided, closes the row unsent.
update public.memberships set status = 'suspended' where user_id = '00000000-0000-4000-8000-000000000004';
update private.extra_time_reminder_sends set available_at = now();
select is(pg_temp.rem() || ' ' || pg_temp.opv('select (closed_at is not null and sent_at is null)::text from private.extra_time_reminder_sends where user_id = ''00000000-0000-4000-8000-000000000004'''), 'p-admin true', 'W0-4: nobody who lost the role is written to');
update private.extra_time_reminder_sends set available_at = now() where sent_at is null;
select pg_temp.a('owner', format('update public.extra_time_requests set status = ''denied'' where id = %L', pg_temp.rid('a5')));
select is(pg_temp.rem() || ' ' || pg_temp.opv('select string_agg((sent_at is not null)::text || '':'' || (closed_at is not null), '' '' order by user_id) from private.extra_time_reminder_sends'), 'none true:false false:true false:true true:false', 'W0-4: a decided request closes what was not sent');
select is(pg_temp.dwho('trace_worker', format('update public.extra_time_requests set reminded_at = now() where id = %L', pg_temp.rid('x2')), true), '42501 TRACE_GUARD: the job may only close a due request or record its reminder', 'W0-4: no reminder before 24 hours, whatever the job asks');
select pg_temp.older('x2', interval '25 hours');
select is(pg_temp.av('trace_worker', 'select string_agg(split_part(email, ''@'', 1) || '':'' || org_name || '':'' || workspace_name || '':'' || (decision_due_at > now()), '' '' order by email) from private.extra_time_reminders(100)'), 'p-admin:Org A:Client A2:true p-owner-admin:Org A:Client A2:true p-recruiter-otp:Org A:Client A2:true p-ws-recruiter:Org A:Client A2:true', 'W0-4: a client workspace''s own recruiter is reminded of its request');

-- b2 is the only request of org B; its only member may be banned for a while.
update public.org_policies set extra_time_auto_approve_max_pct = 10 where org_id = pg_temp.id('B');
select pg_temp.cready('b2', 'tb');
select pg_temp.ask('b2', 50);
select pg_temp.older('b2', interval '25 hours');
update auth.users set banned_until = now() + interval '1 hour' where id = pg_temp.id('b_admin');
select is(pg_temp.rem(), 'none', 'W0-4: a banned member is not written to');
select is((select reminded_at is null from public.extra_time_requests where id = pg_temp.rid('b2')), true, 'W0-4: a request with nobody to remind is not marked as reminded');
update auth.users set banned_until = now() where id = pg_temp.id('b_admin');
select is(pg_temp.rem() || ' ' || pg_temp.opv(format('select (reminded_at = now())::text from public.extra_time_requests where id = %L', pg_temp.rid('b2'))), 'p-b-admin true', 'W0-4: it is looked at again, and reminds them once the ban has passed');

-- F5: a test that has started can no longer use the time. a6 and a8: started; a7 and a9: only the session row says so.
select pg_temp.ask(k, 50) from unnest(array['a6', 'a7', 'a8', 'a9']) as k;
insert into pg_temp.ids select k || '_sid', i.session_id from unnest(array['a7', 'a9']) as k join public.invitations as i on i.id = pg_temp.id(k);
insert into pg_temp.ids select k || '_consent', c.id from unnest(array['a7', 'a9']) as k join public.consents as c on c.invitation_id = pg_temp.id(k);
select pg_temp.api(pg_temp.id('A'));
update public.invitations set status = 'started', started_at = now() where id in (pg_temp.id('a6'), pg_temp.id('a8'));
select pg_temp.op();
select is((select string_agg(pg_temp.sins(k, '{"started_at": "2026-10-14 10:00:00+00", "server_deadline_at": "2026-10-14 10:30:00+00"}'), ' ') from unnest(array['a7', 'a9']) as k), 'OK 1 OK 1', 'fixture: a7 and a9 have a session row, and their invitations still say otp_verified');
select is((select string_agg(pg_temp.a('owner', format('update public.extra_time_requests set status = ''approved'' where id = %L', pg_temp.rid(k))), ' ; ') from unnest(array['a6', 'a7']) as k), '42501 TRACE_GUARD: the test has already started ; 42501 TRACE_GUARD: the test has already started', 'B-11: no approval that the candidate cannot use');
-- S1: nobody is asked for a decision they can no longer take. a6 and a7 are due for a reminder; one of a8 and of a9 was
-- waiting when the test started.
insert into private.extra_time_reminder_sends (org_id, request_id, user_id) values (pg_temp.id('A'), pg_temp.rid('a8'), pg_temp.id('owner')), (pg_temp.id('A'), pg_temp.rid('a9'), pg_temp.id('owner'));
select pg_temp.older(k, interval '25 hours') from unnest(array['a6', 'a7']) as k;
select is(pg_temp.rem(), 'none', 'W0-4: no reminder about a test that has started, by its invitation or by its session row alone');
select is((select string_agg((reminded_at is null)::text, ' ') from public.extra_time_requests where id in (pg_temp.rid('a6'), pg_temp.rid('a7'))) || ' ' || (select string_agg((closed_at is not null and sent_at is null)::text, ' ') from private.extra_time_reminder_sends where request_id in (pg_temp.rid('a8'), pg_temp.rid('a9'))), 'true true true true', 'W0-4: neither request is marked as reminded, and a reminder that was waiting is closed unsent');
-- e1 and e2 expired while the request was pending: e1 is due for a reminder, one of e2 was waiting.
select pg_temp.cready(k, 'ta') from unnest(array['e1', 'e2']) as k;
select pg_temp.ask(k, 50) from unnest(array['e1', 'e2']) as k;
insert into private.extra_time_reminder_sends (org_id, request_id, user_id) values (pg_temp.id('A'), pg_temp.rid('e2'), pg_temp.id('owner'));
select pg_temp.older('e1', interval '25 hours');
alter table public.invitations disable trigger invitations_guard;
update public.invitations set status = 'expired' where id in (pg_temp.id('e1'), pg_temp.id('e2'));
alter table public.invitations enable always trigger invitations_guard;
select is(pg_temp.rem(), 'none', 'DB re-review: no reminder about an expired invitation: nobody can use an approval there');
select is((select reminded_at is null from public.extra_time_requests where id = pg_temp.rid('e1')) and (select closed_at is not null and sent_at is null from private.extra_time_reminder_sends where request_id = pg_temp.rid('e2')), true, 'DB re-review: the request is not marked, and the waiting reminder is closed unsent');
select is(pg_temp.a('owner', format('update public.extra_time_requests set status = ''denied'' where id = %L', pg_temp.rid('a8'))), 'OK 1', 'B-11: a member may still close the request');
select pg_temp.older(k, interval '23 hours') from unnest(array['a6', 'a7']) as k;
select is(pg_temp.sla() || ' ' || split_part(pg_temp.xr('a6'), '|', 1) || ' ' || split_part(pg_temp.xr('a7'), '|', 1), '2 expired expired', 'I-M3b-4: and the job closes it when nobody does');

-- ===== The reschedule that is not the self-reschedule (B-11, DB-8, DB2-6) =====
-- dr: a drive with a slot near, one far, one full and one of another drive. r1 to r5 hold the near slot.
select pg_temp.drive('dr', 'ta', 'scheduled');
select pg_temp.slot('near', 'dr', 0.5, 20);
select pg_temp.slot('far', 'dr', 48, 20);
select pg_temp.slot('soon', 'dr', 0.25, 20);
select pg_temp.slot('full', 'dr', 49, 1);
update public.drives set status = 'scheduled', self_reschedule_allowed = false where id = pg_temp.id('dr');
select pg_temp.drive('dq', 'ta', 'scheduled');
select pg_temp.slot('other', 'dq', 48, 20);
select pg_temp.cand('q' || n, pg_temp.id('A'), pg_temp.id('A1')) from generate_series(1, 6) as n;
select pg_temp.dinv('r' || n, 'dr', case n when 6 then 'full' else 'near' end, 'q' || n) from generate_series(1, 6) as n;
select pg_temp.agree('r' || n) from generate_series(1, 6) as n;
select pg_temp.ask('r' || n, 50) from generate_series(1, 4) as n;
create function pg_temp.mv(p_key text, p_slot text, p_org text default 'A', p_as text default 'A') returns text language plpgsql as $f$
declare v text;
begin
  perform pg_temp.api(pg_temp.id(p_as));
  v := pg_temp.val(format('select (private.reschedule_for_extra_time(%L, %L, %L) = %L)::text', pg_temp.id(p_org), pg_temp.id(p_key), pg_temp.id(p_slot), pg_temp.id(p_slot)));
  perform pg_temp.op();
  return v;
end
$f$;
select is((select string_agg(r, ' ') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_worker', 'trace_messaging_worker', 'trace_candidate']) as r where has_function_privilege(r, 'private.reschedule_for_extra_time(uuid, uuid, uuid)', 'EXECUTE')), 'trace_api', 'reschedule: the caller role of the self-reschedule');
select is(pg_temp.mv('r1', 'far') || ' ; ' || pg_temp.mv('r5', 'far'), '42501 TRACE_GUARD: no decided extra-time request ; 42501 TRACE_GUARD: no decided extra-time request', 'reschedule: not while the request is pending, nor without one');
select pg_temp.a('owner', format('update public.extra_time_requests set status = ''approved'' where id = %L', pg_temp.rid('r1')));
select pg_temp.a('owner', format('update public.extra_time_requests set status = ''denied'' where id = %L', pg_temp.rid('r2')));
select pg_temp.c('r3', 'update public.extra_time_requests set choice = ''start_now''');
select is(pg_temp.mv('r3', 'far'), '42501 TRACE_GUARD: no decided extra-time request', 'reschedule: not after "start now"');
select is(pg_temp.mv('r1', 'far', 'A', 'B') || ' ; ' || pg_temp.mv('r1', 'far', 'B', 'B') || ' ; ' || pg_temp.mv('r1', 'other') || ' ; ' || pg_temp.mv('r1', 'near') || ' ; ' || pg_temp.mv('r1', 'full'), '42501 TRACE_GUARD: not the api org ; 42501 TRACE_GUARD: no decided extra-time request ; 42501 TRACE_GUARD: slot not in drive ; 42501 TRACE_GUARD: slot not in drive ; 42501 TRACE_GUARD: slot full', 'reschedule: its own org, an open slot of its own drive with space');
select is((select concat_ws('|', r.reschedule_used_at is null, i.slot_id = pg_temp.id('near')) from public.extra_time_requests as r join public.invitations as i on i.id = r.invitation_id where i.id = pg_temp.id('r1')), 't|t', 'reschedule: a refused move uses nothing up');
create temp table before as select id, session_id, session_grant_exp, plan_no from public.invitations where id in (pg_temp.id('r1'), pg_temp.id('r2'));
select is(pg_temp.mv('r1', 'far'), 'true', 'reschedule: moved, although the session grant is live and the slot starts in 30 minutes');
select is((select concat_ws('|', i.slot_id = pg_temp.id('far'), i.self_reschedules_used, i.plan_no = b.plan_no + 1, i.session_id = b.session_id, i.status, i.session_grant_exp = now() + interval '5460 seconds', b.session_grant_exp = now() + interval '45 minutes 60 seconds') from public.invitations as i join before as b on b.id = i.id where i.id = pg_temp.id('r1')), 't|0|t|t|otp_verified|t|t', 'DB2-6: the self-reschedule is not used, the session id stays, the grant follows the new slot');
select is((select concat_ws('|', e.actor_kind, e.reason_code, e.actor_user_id is null) from public.reschedule_events as e where e.invitation_id = pg_temp.id('r1')) || ' ' || (select booked from public.slots where id = pg_temp.id('near')) || ' ' || (select booked from public.slots where id = pg_temp.id('far')) || ' ' || (select count(*) from public.outbound_messages where invitation_id = pg_temp.id('r1') and purpose = 'reschedule' and status = 'planned'), 'candidate|extra_time|t 4 1 1', 'DB-8: the event says extra_time, the seat moved, the new time is sent');
select is(pg_temp.mv('r1', 'near'), '42501 TRACE_GUARD: reschedule_used', 'reschedule: once');
select is(pg_temp.mv('r2', 'soon') || ' ' || pg_temp.opv(format('select (i.session_grant_exp = now() + interval ''31 minutes'' and i.session_grant_exp < b.session_grant_exp)::text from public.invitations as i join pg_temp.before as b on b.id = i.id where i.id = %L', pg_temp.id('r2'))), 'true true', 'DB2-6: to an earlier slot too: the grant ends with that slot');
select is(current_setting('trace.extra_time_reschedule', true), '', 'reschedule: the marker does not outlive the call');
-- The guards alone: neither the marker nor a used request opens a move by itself.
select pg_temp.api(pg_temp.id('A'));
select set_config('trace.extra_time_reschedule', 'on', true) is not null as marker_set;
select is(pg_temp.dtry(format('update public.invitations set slot_id = %L where id = %L', pg_temp.id('far'), pg_temp.id('r3'))), '42501 TRACE_GUARD: the api moves a slot only through the one self-reschedule', 'DB-8: the marker without a used request moves nothing');
select is(pg_temp.dtry(format('update public.invitations set session_grant_exp = now() + interval ''1 minute'' where id = %L', pg_temp.id('r2'))), '42501 TRACE_GUARD: session_grant_exp follows the new slot', 'DB2-6: and the grant takes the formula value only');
select is(pg_temp.dtry(format('update public.extra_time_requests set granted_pct = 50 where id = %L', pg_temp.rid('r2'))) || ' ; ' || pg_temp.dtry(format('update public.extra_time_requests set reschedule_used_at = now() where id = %L', pg_temp.rid('r4'))), '42501 TRACE_GUARD: this role cannot change an extra-time request ; 23514 new row for relation "extra_time_requests" violates check constraint "extra_time_reschedule"', 'DB-8: nor does the api change a grant, or use up an undecided request');
select set_config('trace.extra_time_reschedule', '', true) is not null as marker_cleared;
select pg_temp.op();
-- F7: any trace_api session can set the marker. r7 moves with its self-reschedule while the marker is on.
select pg_temp.cand('q7', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.drive('dt', 'ta', 'scheduled');
select pg_temp.slot('mv1', 'dt', 48, 5);
select pg_temp.slot('mv2', 'dt', 72, 5);
update public.drives set status = 'scheduled' where id = pg_temp.id('dt');
select pg_temp.dinv('r7', 'dt', 'mv1', 'q7');
select pg_temp.api(pg_temp.id('A'));
select set_config('trace.extra_time_reschedule', 'on', true) is not null as marker_set;
select is(pg_temp.val(format('select (private.self_reschedule(%L, %L, %L) is not null)::text', pg_temp.id('A'), pg_temp.id('r7'), pg_temp.id('mv2'))), 'true', 'fixture: a self-reschedule with the marker set');
select set_config('trace.extra_time_reschedule', '', true) is not null as marker_cleared;
select pg_temp.op();
select is((select reason_code from public.reschedule_events where invitation_id = pg_temp.id('r7')), 'candidate_self', 'DB-8: the reason is extra_time only for a move that used up a decided request, not for the marker alone');
-- After the start, and on a cancelled drive.
select pg_temp.older('r4', interval '48 hours');
select is(pg_temp.sla(), '1', 'fixture: r4 is closed by the job');
select pg_temp.api(pg_temp.id('A'));
update public.invitations set status = 'started', started_at = now() where id = pg_temp.id('r4');
select pg_temp.op();
select is(pg_temp.mv('r4', 'far'), '42501 TRACE_GUARD: invitation not found', 'reschedule: not once the test has started');
select pg_temp.ask('r5', 50);
select pg_temp.a('owner', format('update public.extra_time_requests set status = ''denied'' where id = %L', pg_temp.rid('r5')));
update public.drives set status = 'cancelled' where id = pg_temp.id('dr');
select is(pg_temp.mv('r5', 'far'), '42501 TRACE_GUARD: the drive is not scheduled', 'reschedule: nor on a cancelled drive');
select is(pg_temp.a('trace_api', format('update public.invitations set session_grant_exp = now() + interval ''18301 seconds'' where id = %L', pg_temp.id('r3'))) || ' ; ' || pg_temp.a('trace_api', format('update public.invitations set session_grant_exp = now() + interval ''18300 seconds'' where id = %L', pg_temp.id('r3'))), '42501 TRACE_GUARD: session_grant_exp is past the cap ; OK 1', 'B-14: a token for 120 minutes with 100 percent extra time fits under the cap of 18,300 s, and no longer one');

-- ===== Nobody is asked to decide what no longer matters (M3B-REV-15) =====
-- k1: its link is over; k2: its drive was cancelled; k3: reminded, and its drive is cancelled before the mails left; k4: as it should be.
select pg_temp.cand('qk' || n, pg_temp.id('A'), pg_temp.id('A1')) from generate_series(1, 4) as n;
select pg_temp.drive('dk2', 'ta', 'scheduled'), pg_temp.drive('dk3', 'ta', 'scheduled');
select pg_temp.slot('sk2', 'dk2', 72, 5), pg_temp.slot('sk3', 'dk3', 72, 5);
update public.drives set status = 'scheduled' where id in (pg_temp.id('dk2'), pg_temp.id('dk3'));
select pg_temp.cready('k1', 'ta'), pg_temp.cready('k4', 'ta');
select pg_temp.dinv('k2', 'dk2', 'sk2', 'qk2'), pg_temp.dinv('k3', 'dk3', 'sk3', 'qk3');
select pg_temp.agree('k2'), pg_temp.agree('k3');
select pg_temp.ask('k' || n, 50) from generate_series(1, 4) as n;
select pg_temp.older('k' || n, interval '25 hours') from generate_series(1, 4) as n;
alter table public.invitations disable trigger invitations_guard;
update public.invitations set created_at = now() - interval '2 days', expires_at = now() where id = pg_temp.id('k1');
alter table public.invitations enable always trigger invitations_guard;
update public.drives set status = 'cancelled' where id = pg_temp.id('dk2');
create function pg_temp.asked(p_key text) returns text language sql volatile as $f$
  select pg_temp.opv(format('select concat_ws(''|'', (r.reminded_at is not null), (select count(*) from private.extra_time_reminder_sends as s where s.request_id = r.id and s.closed_at is null), (select count(*) from private.extra_time_reminder_sends as s where s.request_id = r.id and s.closed_at is not null)) from public.extra_time_requests as r where r.id = %L', pg_temp.rid(p_key)))
$f$;
select isnt(pg_temp.rem(), 'none', 'fixture: a run of the reminders');
select is(pg_temp.asked('k1') || ' ' || pg_temp.asked('k2'), 'f|0|0 f|0|0', 'M3B-REV-15: no reminder for a link that is over, nor on a cancelled drive');
select is(pg_temp.asked('k3') || ' ' || pg_temp.asked('k4'), pg_temp.asked('k4') || ' ' || pg_temp.asked('k3'), 'fixture: the two others were asked for alike');
select matches(pg_temp.asked('k4'), '^t[|][1-9][0-9]*[|]0$', 'control: a request that still matters is');
update public.drives set status = 'cancelled' where id = pg_temp.id('dk3');
update private.extra_time_reminder_sends set available_at = now() where sent_at is null and closed_at is null;
select isnt(pg_temp.rem(), 'none', 'fixture: the next run, with every lease over');
select matches(pg_temp.asked('k3'), '^t[|]0[|][1-9][0-9]*$', 'M3B-REV-15: what had not left when the drive was cancelled is closed unsent');
select matches(pg_temp.asked('k4'), '^t[|][1-9][0-9]*[|]0$', 'control: the other one goes on');
-- m5: its drive was closed; m6: reminded, and its link ends before the mails left.
select pg_temp.cand('qm' || n, pg_temp.id('A'), pg_temp.id('A1')) from generate_series(5, 6) as n;
select pg_temp.drive('dm5', 'ta', 'scheduled');
select pg_temp.slot('sm5', 'dm5', 72, 5);
update public.drives set status = 'scheduled' where id = pg_temp.id('dm5');
select pg_temp.dinv('m5', 'dm5', 'sm5', 'qm5'), pg_temp.cready('m6', 'ta');
select pg_temp.agree('m5');
select pg_temp.ask('m' || n, 50) from generate_series(5, 6) as n;
select pg_temp.older('m' || n, interval '25 hours') from generate_series(5, 6) as n;
update public.drives set status = 'closed' where id = pg_temp.id('dm5');
select isnt(pg_temp.rem(), 'none', 'fixture: a run with both');
select is(pg_temp.asked('m5'), 'f|0|0', 'M3B-REV-15: no reminder on a closed drive, where nobody can start any more');
select matches(pg_temp.asked('m6'), '^t[|][1-9][0-9]*[|]0$', 'control: the one whose link lives is asked for');
alter table public.invitations disable trigger invitations_guard;
update public.invitations set created_at = now() - interval '2 days', expires_at = now() where id = pg_temp.id('m6');
alter table public.invitations enable always trigger invitations_guard;
update private.extra_time_reminder_sends set available_at = now() where sent_at is null and closed_at is null;
select isnt(pg_temp.rem(), 'none', 'fixture: the next run');
select matches(pg_temp.asked('m6'), '^t[|]0[|][1-9][0-9]*$', 'M3B-REV-15: what had not left when the link ended is closed unsent');

-- ===== The constraints of extra_time_requests alone (M3B-REV-16) =====
-- The guard checks first in every case above. Here it is off. x: a row for k1's org that names no invitation of its own, so that a row
-- which passes every CHECK stops at the foreign key.
-- k5 to k9: invitations without a request, for the keys below; dw2 and db1: a drive of workspace A2 and one of org B.
select pg_temp.cready('k' || n, 'ta') from generate_series(5, 9) as n;
select pg_temp.drive('dw2', 't2', 'scheduled'), pg_temp.drive('db1', 'tb', 'scheduled');
alter table public.extra_time_requests disable trigger user;
create function pg_temp.x(p_over jsonb) returns text language sql as $f$
  select pg_temp.a('op', (select format('insert into public.extra_time_requests (%s) values (%s)', string_agg(quote_ident(e.key), ', ' order by e.key), string_agg(quote_nullable(e.value), ', ' order by e.key))
    from jsonb_each_text(jsonb_build_object('org_id', i.org_id, 'workspace_id', i.workspace_id, 'invitation_id', gen_random_uuid(), 'candidate_id', i.candidate_id,
      'requested_at', now(), 'requested_pct', 25, 'choice', 'auto', 'policy_max_pct', 25, 'status', 'auto_approved', 'granted_pct', 25, 'decided_by_kind', 'policy', 'decided_at', now()) || p_over) as e))
  from public.invitations as i where i.id = pg_temp.id('k1')
$f$;
select matches(pg_temp.x('{}'), '^23503.*extra_time_requests_org_id_invitation_id_workspace_id_fkey', 'control: 25 of 25 percent, automatic, passes every CHECK');
select matches(pg_temp.x('{"requested_pct": 50, "choice": "start_now"}'), '^23503', 'control: so does "start now" with the automatic part');
select matches(pg_temp.x('{"requested_pct": 50, "choice": "start_now", "granted_pct": 50}'), '^23514.*extra_time_auto"', 'CHECK extra_time_auto: "start now" never grants what was asked for');
select matches(pg_temp.x('{"granted_pct": 0}'), '^23514.*extra_time_auto"', 'CHECK extra_time_auto: nor does the automatic answer grant another number');
select matches(pg_temp.x('{"requested_pct": 50, "choice": "start_now", "policy_max_pct": 26, "granted_pct": 26}'), '^23514.*extra_time_requests_policy_max_pct_check', 'CHECK: the automatic part is 25 percent at most');
select matches(pg_temp.x('{"choice": "start_now", "policy_max_pct": -1, "granted_pct": -1}'), '^23514.*extra_time_requests_policy_max_pct_check', 'CHECK: and 0 at least');
-- xk(key, changes): that row for an invitation of its own, in the drive ds of workspace A1.
create function pg_temp.xk(p_key text, p_over jsonb default '{}') returns text language sql as $f$
  select pg_temp.x(jsonb_build_object('invitation_id', pg_temp.id(p_key), 'drive_id', pg_temp.id('ds')) || p_over)
$f$;
select is(pg_temp.xk('k5'), 'OK 1', 'control: an invitation and a drive of that workspace are taken');
select matches(pg_temp.xk('k6', jsonb_build_object('workspace_id', pg_temp.id('A2'), 'drive_id', null)), '^23503.*extra_time_requests_org_id_invitation_id_workspace_id_fkey', 'FK: the workspace of the invitation, no other');
select matches(pg_temp.xk('k7', jsonb_build_object('org_id', pg_temp.id('B'), 'drive_id', null)), '^23503.*extra_time_requests_org_id_invitation_id_workspace_id_fkey', 'FK: and its org');
select matches(pg_temp.xk('k8', jsonb_build_object('drive_id', pg_temp.id('dw2'))), '^23503.*extra_time_requests_org_id_drive_id_workspace_id_fkey', 'FK: no drive of another workspace');
select matches(pg_temp.xk('k9', jsonb_build_object('drive_id', pg_temp.id('db1'))), '^23503.*extra_time_requests_org_id_drive_id_workspace_id_fkey', 'FK: nor one of another org');

-- ===== The constraints of the reminder outbox (M3B-REV-16) =====
-- rs(user, changes): a reminder of the request of k1, which has none. left_(column, id): how many rows are left for it.
create function pg_temp.rs(p_user uuid, p_over jsonb default '{}') returns text language sql as $f$
  select pg_temp.a('op', pg_temp.ins('private.extra_time_reminder_sends', jsonb_build_object('org_id', pg_temp.id('A'), 'request_id', pg_temp.rid('k1'), 'user_id', p_user) || p_over))
$f$;
create function pg_temp.left_(p_col text, p_id uuid) returns text language sql volatile as $f$
  select pg_temp.opv(format('select count(*)::text from private.extra_time_reminder_sends where %I = %L', p_col, p_id))
$f$;
insert into auth.users (id, aud, role, email) values ('00000000-0000-4000-8000-0000000000f1', 'authenticated', 'authenticated', 'p-leaves@example.test');
select is(pg_temp.rs(pg_temp.id('owner')) || ' ' || pg_temp.rs('00000000-0000-4000-8000-0000000000f1'), 'OK 1 OK 1', 'control: one reminder for each of two users');
select matches(pg_temp.rs(pg_temp.id('owner')), '^23505.*extra_time_reminder_sends_pkey', 'PK: one reminder of a request for a user');
select matches(pg_temp.rs(pg_temp.id('admin'), '{"attempts": -1}'), '^23514.*extra_time_reminder_sends_attempts_check', 'CHECK: no attempts below 0');
select matches(pg_temp.rs(pg_temp.id('recruiter'), '{"sent_at": "2026-10-14 10:00:00+00", "closed_at": "2026-10-14 10:00:00+00"}'), '^23514.*extra_time_reminder_sends_check"', 'CHECK: never both sent and closed unsent');
select matches(pg_temp.rs(pg_temp.id('owner'), jsonb_build_object('request_id', gen_random_uuid())), '^23503.*extra_time_reminder_sends_org_id_request_id_fkey', 'FK: a request that exists');
select matches(pg_temp.rs(pg_temp.id('reviewer'), jsonb_build_object('org_id', pg_temp.id('B'))), '^23503.*extra_time_reminder_sends_org_id_request_id_fkey', 'FK: of the same org');
select matches(pg_temp.rs(gen_random_uuid()), '^23503.*extra_time_reminder_sends_user_id_fkey', 'FK: a user who exists');
select is(pg_temp.a('op', 'delete from auth.users where id = ''00000000-0000-4000-8000-0000000000f1''') || '|' || pg_temp.left_('user_id', '00000000-0000-4000-8000-0000000000f1'), 'OK 1|0', 'FK: the reminders of a user go with the user');
create temp table gone as select pg_temp.rid('k1') as id;
select matches(pg_temp.left_('request_id', (select id from gone)) || '|' || pg_temp.a('op', format('delete from public.extra_time_requests where id = %L', (select id from gone))) || '|' || pg_temp.left_('request_id', (select id from gone)), '^[1-9][0-9]*[|]OK 1[|]0$', 'FK: and the reminders of a request with the request');
select * from finish();
rollback;
