-- rls_m3b_items_voice (spec specs/m3b-candidate-experience.md §12; §5.2 session_items, item_versions, section_format; B-15, B-17, B-18, B-41, I-M3b-6, DB-2, DB-16): voice items in the bank, their import, copy and publish as package 3, and the one retake per voice position.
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
select plan(116);
-- Fixtures: org A pool va (6 voice items, 2 drawn), published; vr = a draft voice bank item written by the recruiter.
select pg_temp.voicetv('va', pg_temp.id('A'), pg_temp.id('A1'), 6, 2);
select pg_temp.voicetv('vb', pg_temp.id('B'), pg_temp.id('BW'));
select pg_temp.pooltv('ta', pg_temp.id('A'), pg_temp.id('A1'));
-- vnew(changes): one voice bank version on the operator path (a new item each time); the CHECKs and the guard answer.
create function pg_temp.vnew(p_over jsonb default '{}') returns text language plpgsql as $f$
declare v_item uuid := gen_random_uuid();
begin
  perform pg_temp.op();
  insert into public.items (id, org_id, workspace_id, format, skill_key) values (v_item, pg_temp.id('A'), pg_temp.id('A1'),
    coalesce(p_over ->> 'format', 'voice')::public.section_format, 'spoken_english');
  return pg_temp.try(pg_temp.wsql('public.item_versions', jsonb_build_object('org_id', pg_temp.id('A'), 'item_id', v_item,
    'format', 'voice', 'stem', '[synthetic] Speak about your day', 'skill_key', 'spoken_english', 'difficulty', 0.5,
    'prep_seconds', 30, 'max_answer_seconds', 90, 'content_sha256', repeat('c', 64)), p_over));
end
$f$;

-- reworded(key, item key, pool key): a second approved version of a voice bank item, added to a pool.
create function pg_temp.reworded(p_key text, p_of text, p_pool text) returns void language plpgsql as $f$
declare v_id uuid := gen_random_uuid();
begin
  insert into public.item_versions (id, org_id, item_id, format, stem, skill_key, difficulty, prep_seconds, max_answer_seconds, content_sha256)
    values (v_id, pg_temp.id('A'), pg_temp.id(p_of || '_item'), 'voice', '[synthetic] The same question, reworded', 'spoken_english', 0.5, 30, 90, repeat('e', 64));
  update public.item_versions set status = 'in_review' where id = v_id;
  update public.item_versions set status = 'approved', approved_by = pg_temp.id('owner') where id = v_id;
  insert into public.pool_items (org_id, pool_id, item_version_id) values (pg_temp.id('A'), pg_temp.id(p_pool), v_id);
  insert into pg_temp.ids values (p_key, v_id);
end
$f$;

-- ===== Bank columns (B-15, B-41) =====
select is(pg_temp.vnew(), 'OK 1', 'bank: a voice item has a prompt and two times');
select is(pg_temp.vnew('{"prep_seconds": 0, "max_answer_seconds": 15}'), 'OK 1', 'bank: the lower bounds');
select is(pg_temp.vnew('{"prep_seconds": 120, "max_answer_seconds": 300}'), 'OK 1', 'bank: the upper bounds');
select is((select string_agg(left(pg_temp.vnew(e), 5), ' ') from unnest(array['{"prep_seconds": -1}', '{"prep_seconds": 121}', '{"max_answer_seconds": 14}', '{"max_answer_seconds": 301}']::jsonb[]) as e), '23514 23514 23514 23514', 'bank: a time outside its bounds is refused');
select is((select string_agg(left(pg_temp.vnew(e), 5), ' ') from unnest(array['{"prep_seconds": null}', '{"max_answer_seconds": null}', '{"prep_seconds": null, "max_answer_seconds": null}']::jsonb[]) as e), '23514 23514 23514', 'bank: a voice item has both times');
select matches(pg_temp.vnew('{"format": "mcq", "options": "[{\"id\": \"o1\", \"text\": \"One\"}, {\"id\": \"o2\", \"text\": \"Two\"}]", "max_answer_seconds": null}'), '^23514.*item_versions_voice_times', 'bank: no other format has one, not even a single one');
select is(pg_temp.vnew(jsonb_build_object('stem', repeat('a', 2000))), 'OK 1', 'bank: a prompt of 2,000 characters');
select matches(pg_temp.vnew(jsonb_build_object('stem', repeat('a', 2001))), '^23514', 'bank: not of 2,001');
select matches(pg_temp.vnew('{"options": "[{\"id\": \"o1\", \"text\": \"One\"}, {\"id\": \"o2\", \"text\": \"Two\"}]"}'), '^23514', 'bank: a voice item has no options');
select matches(pg_temp.vnew(jsonb_build_object('rubric_version_id', (select id from public.rubric_versions where org_id = pg_temp.id('A') and rubric_key = 'default'))), '^23514', 'bank: nor a rubric (M5)');
select is(pg_temp.vnew('{"language": "hi"}'), 'OK 1', 'B-41: a Hindi item');
select matches(pg_temp.vnew('{"language": "ta"}'), '^23514', 'B-41: English and Hindi only');
select matches(pg_temp.try(format('insert into public.item_answer_keys (org_id, item_version_id, format, key) values (%L, %L, ''voice'', ''{"option_id": "o1"}'')', pg_temp.id('A'), pg_temp.id('va_i1'))), '^(23514|42501)', 'bank: a voice item has no answer key');
select pg_temp.tv('vd', pg_temp.id('A'), pg_temp.id('A1'));
insert into public.sections (id, org_id, test_version_id, position, name, format, weight) values ('5e000000-0000-4000-8000-000000000001', pg_temp.id('A'), pg_temp.id('vd'), 1, 'Speaking', 'voice', 100);
select matches(pg_temp.try(format('insert into public.item_versions (org_id, section_id, format, position, stem, prep_seconds, max_answer_seconds, content_sha256) values (%L, ''5e000000-0000-4000-8000-000000000001'', ''voice'', 1, ''[synthetic] Inline voice'', 30, 90, %L)', pg_temp.id('A'), repeat('c', 64))), '^23514.*item_versions_voice_bank', 'bank: a voice item is never inline (a retake needs a pool)');

-- ===== Through the bank function, as staff =====
create temp table got (k text primary key, v text);
grant select, insert, update on got to public;
create function pg_temp.vsave(p_extra jsonb, p_content jsonb default '{}') returns text language sql as $f$
  select pg_temp.val(format('select public.save_bank_draft(%L, %L)', pg_temp.id('A'), jsonb_build_object('mode', 'create',
    'workspaceId', pg_temp.id('A1'), 'keyOptionId', null, 'content', jsonb_build_object('format', 'voice', 'stem',
    '[synthetic] Tell us about a customer', 'options', null, 'rubric_version_id', null, 'skill_key', 'spoken_english',
    'difficulty', 0.5, 'is_parameterised', false, 'param_spec', null, 'media', null, 'content_sha256', repeat('c', 64),
    'prep_seconds', 20, 'max_answer_seconds', 60) || p_content) || p_extra))
$f$;
grant execute on function pg_temp.vsave(jsonb, jsonb) to public;
select pg_temp.u('recruiter');
insert into got values ('vr', pg_temp.vsave('{}'));
select matches((select v from got where k = 'vr'), '^[0-9a-f-]{36}$', 'save_bank_draft: a recruiter saves a voice item');
select is((select prep_seconds || '|' || max_answer_seconds || '|' || language || '|' || status || '|' || origin from public.item_versions where id = (select v::uuid from got where k = 'vr')), '20|60|en|draft|human', 'save_bank_draft: with its times, in English by default');
select matches(pg_temp.vsave('{}', '{"prep_seconds": null}'), '^23514', 'save_bank_draft: a missing time is refused');
select is(pg_temp.vsave(jsonb_build_object('mode', 'update', 'itemId', (select item_id from public.item_versions where id = (select v::uuid from got where k = 'vr')), 'versionId', (select v from got where k = 'vr')), '{"prep_seconds": 0, "language": "hi"}'), (select v from got where k = 'vr'), 'save_bank_draft: a draft is edited');
select is(pg_temp.vsave(jsonb_build_object('mode', 'update', 'itemId', (select item_id from public.item_versions where id = (select v::uuid from got where k = 'vr')), 'versionId', (select v from got where k = 'vr'))), (select v from got where k = 'vr'), 'save_bank_draft: and again, naming no language');
select is((select prep_seconds || '|' || language from public.item_versions where id = (select v::uuid from got where k = 'vr')), '20|hi', 'save_bank_draft: an update without a language keeps the stored one');
select matches(pg_temp.val(format('select public.save_bank_draft(%L, %L)', pg_temp.id('A'), jsonb_build_object('mode', 'create', 'workspaceId', pg_temp.id('A1'), 'keyOptionId', 'o1', 'content', jsonb_build_object('format', 'mcq', 'stem', '[synthetic] Pick one', 'options', '[{"id": "o1", "text": "One"}, {"id": "o2", "text": "Two"}]'::jsonb, 'rubric_version_id', null, 'skill_key', 'verbal', 'difficulty', 0.5, 'is_parameterised', false, 'param_spec', null, 'media', null, 'content_sha256', repeat('c', 64))))), '^[0-9a-f-]{36}$', 'save_bank_draft: today''s MCQ payload (no new key) still works');
-- The times freeze with the content (I-M1-3).
select is(pg_temp.try(format('update public.item_versions set prep_seconds = 25 where id = %L', (select v from got where k = 'vr'))), 'OK 1', 'freeze: a draft''s time changes');
select matches(pg_temp.try(format('update public.item_versions set prep_seconds = 26, status = ''in_review'' where id = %L', (select v from got where k = 'vr'))), '^42501 TRACE_GUARD: content and status change in separate updates', 'freeze: not together with its status');
select is(pg_temp.try(format('update public.item_versions set status = ''in_review'' where id = %L', (select v from got where k = 'vr'))), 'OK 1', 'item_version_ready: a complete voice item goes to review');
select matches(pg_temp.try(format('update public.item_versions set prep_seconds = 26 where id = %L', (select v from got where k = 'vr'))), '^42501 TRACE_GUARD: an item version is frozen', 'freeze: an in-review time is frozen');
select matches(pg_temp.try(format('update public.item_versions set max_answer_seconds = 26 where id = %L', pg_temp.id('va_i1'))), '^42501 TRACE_GUARD: an item version is frozen', 'freeze: an approved one too');
select pg_temp.op();
select matches(pg_temp.try(format('update public.item_versions set max_answer_seconds = 26 where id = %L', pg_temp.id('va_i1'))), '^42501 TRACE_GUARD: an item version is frozen', 'freeze: for the operator as well');
select matches(pg_temp.try(format('select private.item_version_ready(%L, %L, ''voice'', true, 0.5)', pg_temp.id('A'), pg_temp.id('va_i1'))), '^42501 TRACE_GUARD: a voice item needs', 'item_version_ready: a parameterised voice item is never ready');
select pg_temp.u('hm');
select matches(pg_temp.vsave('{}'), '^42501', 'save_bank_draft: a hiring manager cannot');
select pg_temp.u('ws_recruiter');
select matches(pg_temp.vsave('{}'), '^42501', 'save_bank_draft: nor a recruiter of another workspace');
select pg_temp.u('b_admin');
select matches(pg_temp.vsave('{}'), '^42501', 'save_bank_draft: nor another org');
select is((select count(*)::int from public.item_versions where format = 'voice' and org_id = pg_temp.id('A')), 0, 'S: org B reads no org A voice item');
select pg_temp.w('trace_worker', pg_temp.id('A'));
select matches(pg_temp.try('select prep_seconds from public.item_versions'), '^42501 permission denied', 'S: the mirror reads the layout columns only');

-- ===== Import (B-15) =====
select pg_temp.op();
insert into public.import_jobs (id, org_id, workspace_id, source_kind, template_version, created_by) values ('1a000000-0000-4000-8000-000000000001', pg_temp.id('A'), pg_temp.id('A1'), 'xlsx', 'trace-items-v1', pg_temp.id('recruiter'));
create function pg_temp.vrow(p_no int, p_over jsonb default '{}') returns jsonb language sql as $f$
  select jsonb_strip_nulls(jsonb_build_object('rowNo', p_no, 'format', 'voice', 'skillKey', 'spoken_english', 'difficulty', 0.5,
    'stem', '[synthetic] Imported prompt ' || p_no, 'contentSha256', pg_temp.h('import-' || p_no), 'prepSeconds', 30,
    'maxAnswerSeconds', 90) || p_over)
$f$;
create temp table imp as select jsonb_build_array(pg_temp.vrow(2), pg_temp.vrow(3, '{"prepSeconds": 0, "maxAnswerSeconds": 300, "language": "hi"}'), pg_temp.vrow(4, '{"prepSeconds": null}'), pg_temp.vrow(5, '{"maxAnswerSeconds": null}'), pg_temp.vrow(6, '{"prepSeconds": 121, "maxAnswerSeconds": 14}'), pg_temp.vrow(7, '{"prepSeconds": 1.5, "maxAnswerSeconds": "90"}'), pg_temp.vrow(8, jsonb_build_object('stem', repeat('a', 2001))), pg_temp.vrow(9, '{"language": "fr"}'), pg_temp.vrow(10, '{"paramSpec": {"params": {}}}'), pg_temp.vrow(11, '{"format": "typing"}'), jsonb_build_object('rowNo', 12, 'format', 'mcq', 'skillKey', 'verbal', 'difficulty', 0.5, 'stem', '[synthetic] Imported choice', 'contentSha256', pg_temp.h('import-12'), 'options', '["One", "Two"]'::jsonb, 'correct', 'a')) as rows;
grant select on imp to public;
select pg_temp.u('recruiter');
insert into got values ('imp', pg_temp.val(format('select public.import_item_batch(''1a000000-0000-4000-8000-000000000001'', %L)', (select rows from imp))));
select is((select (v::jsonb ->> 'accepted') from got where k = 'imp'), '3', 'import: two voice rows and an MCQ row as today sends it are stored');
select is((select string_agg((e ->> 'rowNo') || ':' || (e ->> 'field') || ':' || (e ->> 'code'), ' ' order by (e ->> 'rowNo')::int, e ->> 'field') from got, jsonb_array_elements(v::jsonb -> 'errors') as e where k = 'imp'), '4:prep_seconds:missing_field 5:max_answer_seconds:missing_field 6:max_answer_seconds:bad_format 6:prep_seconds:bad_format 7:max_answer_seconds:bad_format 7:prep_seconds:bad_format 8:stem:too_long 9:language:bad_format 10:param_spec_json:bad_param_spec 11:format:bad_format', 'import: every bad row names its field and code');
select is((select string_agg(import_row_no || ':' || format || ':' || coalesce(prep_seconds::text, '-') || ':' || coalesce(max_answer_seconds::text, '-') || ':' || language || ':' || status, ' ' order by import_row_no) from public.item_versions where import_job_id = '1a000000-0000-4000-8000-000000000001'), '2:voice:30:90:en:approved 3:voice:0:300:hi:approved 12:mcq:-:-:en:approved', 'import: stored with their times and language, approved by the importer (Q23)');
select is(pg_temp.val(format('select public.import_item_batch(''1a000000-0000-4000-8000-000000000001'', %L)', (select rows from imp))), (select v from got where k = 'imp'), 'import: a re-sent batch answers the same (E13)');

-- ===== Library copy =====
select pg_temp.op();
insert into public.items (id, org_id, workspace_id, format, skill_key, created_by) values ('1b000000-0000-4000-8000-000000000001', pg_temp.id('L'), pg_temp.id('LW'), 'voice', 'spoken_english', pg_temp.id('lib_author'));
insert into public.item_versions (id, org_id, item_id, format, stem, skill_key, difficulty, prep_seconds, max_answer_seconds, content_sha256, created_by) values ('1b000000-0000-4000-8000-000000000002', pg_temp.id('L'), '1b000000-0000-4000-8000-000000000001', 'voice', '[synthetic] Library prompt', 'spoken_english', 0.5, 45, 120, repeat('c', 64), pg_temp.id('lib_author'));
update public.item_versions set status = 'in_review' where id = '1b000000-0000-4000-8000-000000000002';
update public.item_versions set status = 'approved', approved_by = pg_temp.id('lib_expert'), reviewed_by = pg_temp.id('lib_expert'), key_reviewed_by = pg_temp.id('lib_expert') where id = '1b000000-0000-4000-8000-000000000002';
select pg_temp.u('recruiter');
select is(pg_temp.try(format('insert into public.library_copy_requests (org_id, workspace_id, library_item_version_ids) values (%L, %L, ''{1b000000-0000-4000-8000-000000000002}'')', pg_temp.id('A'), pg_temp.id('A1'))), 'OK 1', 'library copy: a voice item is copied');
select is((select prep_seconds || '|' || max_answer_seconds || '|' || status from public.item_versions where source_item_version_id = '1b000000-0000-4000-8000-000000000002' and org_id = pg_temp.id('A')), '45|120|approved', 'library copy: with its two times');

-- ===== Sections and publish: package 3 (B-15, AT-M3b-30) =====
select pg_temp.op();
select is((select string_agg(package_version || '|' || min_pool_ratio || '|' || (snapshot_digest is not null), ' ') from public.test_versions where id = pg_temp.id('va')), '3|3.00|true', 'publish: a version with a voice section is package 3, with its ratio and digest');
select is((select package_version::int from public.test_versions where id = pg_temp.id('ta')), 2, 'publish: one without stays package 2');
select is((select count(*)::int from public.section_pool_snapshot where test_version_id = pg_temp.id('va')), 6, 'publish: the snapshot holds the whole voice pool, the spares for a retake included');
select matches(pg_temp.try(format('update public.sections set navigation = ''free'' where id = %L', '5e000000-0000-4000-8000-000000000001')), '^23514.*sections_voice_forward_only', 'section: a voice section is forward-only');
select matches(pg_temp.try(format('update public.sections set navigation = ''forward_only'', paste_rule = ''blocked'' where id = %L', '5e000000-0000-4000-8000-000000000001')), '^(23514|42501)', 'section: and has no paste rule');
create function pg_temp.pub(p_tv text, p_digest text default null) returns text language sql as $f$
  select pg_temp.try(format('update public.test_versions set status = ''published'', content_sha256 = %L, snapshot_digest = %L where id = %L', repeat('b', 64), coalesce(p_digest, pg_temp.live_digest(p_tv)), pg_temp.id(p_tv)))
$f$;
select pg_temp.preset('vd', 'standard');
select is(pg_temp.pub('vd'), '42501 TRACE_GUARD: a voice section draws from a pool', 'publish: a voice section without a pool is refused, and the reason is named');
select pg_temp.voicedraft('v2', pg_temp.id('A'), pg_temp.id('A1'), 2, 2);
select is(pg_temp.pub('v2'), '42501 TRACE_GUARD: a voice section draws fewer items than its pool holds', 'publish (B-17): drawing the whole pool leaves no spare for a retake');
select pg_temp.voicedraft('v6', pg_temp.id('A'), pg_temp.id('A1'), 1, 1);
select pg_temp.reworded('v6_i2', 'v6_i1', 'v6_pool');
select is(pg_temp.pub('v6'), '42501 TRACE_GUARD: a voice section draws fewer items than its pool holds', 'publish (B-17, W0-16): two versions of one question are no spare');
select pg_temp.voicedraft('v3', pg_temp.id('A'), pg_temp.id('A1'), 3, 2);
select is(pg_temp.pub('v3', repeat('0', 64)), '40001 TRACE_GUARD: the package was built from another snapshot', 'publish: package 3 is compared with its digest (R5-56 d)');
select is(pg_temp.pub('v3'), 'OK 1', 'publish: one spare is enough');
select pg_temp.voicedraft('v4', pg_temp.id('A'), pg_temp.id('A1'), 3, 2);
update public.sections set navigation = null, weight = 50 where id = pg_temp.id('v4_s');
select is((select navigation from public.sections where id = pg_temp.id('v4_s')), 'forward_only', 'section: forward-only is also what the settings derive when none is named (R5-63 b)');
select is(pg_temp.pub('v4'), '42501 TRACE_GUARD: section weights must sum to 100', 'publish: the version 2 rules hold for package 3');
select pg_temp.voicedraft('v5', pg_temp.id('A'), pg_temp.id('A1'), 52, 51);
select is(pg_temp.pub('v5'), '42501 TRACE_GUARD: a candidate is served at most 100 items', 'publish (W0-13): 51 voice items may be served 102 times, retakes included');
update public.sections set draw_count = 50 where id = pg_temp.id('v5_s');
select is(pg_temp.pub('v5'), 'OK 1', 'publish (W0-13): 50 voice items fit');
select matches(pg_temp.try(format('update public.test_versions set status = ''retired'', package_version = 2 where id = %L', pg_temp.id('v3'))), '^42501 TRACE_GUARD: a published test version is frozen', 'publish: package_version freezes');
select pg_temp.u('recruiter');
select is((select string_agg(k, ',' order by k) from jsonb_object_keys(public.publish_source_v2(pg_temp.id('A'), pg_temp.id('va'), true) -> 'items' -> 0) as k), 'difficulty,format,id,is_parameterised,item_id,max_answer_seconds,media,options,position,prep_seconds,rubric_version_id,section_id,skill_key,stem,test_version_id', 'publish source: a voice item carries its times');
select is((select string_agg(distinct (i ->> 'prep_seconds') || '|' || (i ->> 'max_answer_seconds'), ' ') from jsonb_array_elements(public.publish_source_v2(pg_temp.id('A'), pg_temp.id('va'), true) -> 'items') as i), '30|90', 'publish source: as stored');
select is((select string_agg(distinct coalesce(i ->> 'language', '-') || ':' || (i ? 'prep_seconds'), ' ') from jsonb_array_elements(public.publish_source_v2(pg_temp.id('A'), pg_temp.id('ta'), true) -> 'items') as i), '-:false', 'publish source: an English MCQ item keeps the M1 columns only');
select pg_temp.op();
insert into public.pool_items (org_id, pool_id, item_version_id) select org_id, pg_temp.id('v4_pool'), id from public.item_versions where import_job_id = '1a000000-0000-4000-8000-000000000001' and import_row_no = 3;
select pg_temp.u('recruiter');
select is((select string_agg(coalesce(i ->> 'language', '-'), ' ' order by i ->> 'language') from jsonb_array_elements(public.publish_source_v2(pg_temp.id('A'), pg_temp.id('v4'), false) -> 'items') as i where i ? 'language'), 'hi', 'publish source (B-41): a Hindi item names its language');

-- ===== session_items: attempts (B-17, B-18, DB-2, I-M3b-6) =====
select pg_temp.op();
select pg_temp.started(k, tv) from (values ('v1', 'va'), ('v2s', 'va'), ('b1', 'vb'), ('m1', 'ta')) as x(k, tv);
select pg_temp.sins(k) from unnest(array['v1', 'v2s', 'b1', 'm1']) as k;
-- item(key, session, version key, n, position, changes): session item <key> as the mirror inserts it. retake(...): attempt 2
-- of <original key>, served five minutes later, for no audio.
create function pg_temp.item(p_key text, p_sess text, p_tv text, p_n int, p_pos int, p_over jsonb default '{}') returns text
language plpgsql as $f$
declare v_id uuid := gen_random_uuid(); v_r text;
begin
  v_r := pg_temp.wins(p_sess, 'public.session_items', jsonb_build_object('id', v_id, 'org_id', pg_temp.sorg(p_sess),
    'session_id', pg_temp.id(p_sess || '_sid'), 'section_id', pg_temp.id(p_tv || '_s'), 'item_version_id',
    pg_temp.id(p_tv || '_i' || p_n), 'position', p_pos, 'served_at', '2026-10-14 10:01:00+00'), p_over);
  if v_r = 'OK 1' then
    insert into pg_temp.ids values (p_key, v_id);
  end if;
  return v_r;
end
$f$;
create function pg_temp.retake(p_key text, p_orig text, p_sess text, p_tv text, p_n int, p_pos int, p_over jsonb default '{}')
returns text language sql as $f$
  select pg_temp.item(p_key, p_sess, p_tv, p_n, p_pos, jsonb_build_object('attempt', 2, 'retake_of', pg_temp.id(p_orig),
    'retake_reason', 'no_audio', 'served_at', '2026-10-14 10:06:00+00') || p_over)
$f$;
select is(pg_temp.item('i1', 'v1', 'va', 1, 1), 'OK 1', 'items: an M3a statement stores a voice item');
select is(pg_temp.item('i2', 'v1', 'va', 2, 2), 'OK 1', 'items: the draw is full');
select is((select attempt || '|' || coalesce(retake_of::text, '-') || '|' || coalesce(retake_reason, '-') from public.session_items where id = pg_temp.id('i1')), '1|-|-', 'items: as attempt 1');
select is(pg_temp.item('x', 'v1', 'va', 3, 2, '{"served_at": null}'), '42501 TRACE_GUARD: the section''s draw is full', 'items: a third attempt-1 row is still refused');
select matches(pg_temp.item('x', 'v1', 'va', 3, 1, '{"attempt": 2}'), '^23514.*session_items_attempt_retake_check', 'CHECK: attempt 2 names what it retakes');
select matches(pg_temp.retake('x', 'i1', 'v1', 'va', 3, 1, '{"attempt": 3}'), '^23514', 'CHECK: there is no third attempt');
select matches(pg_temp.retake('x', 'i1', 'v1', 'va', 3, 1, '{"retake_reason": "incomplete"}'), '^23514', 'B-17: an incomplete upload is no reason for a retake');
select matches(pg_temp.item('x', 'v2s', 'va', 3, 1, '{"retake_reason": "corrupt"}'), '^23514.*session_items_retake_has_reason', 'CHECK: only a retake has a reason');
select matches(pg_temp.retake('x', 'i1', 'v1', 'va', 3, 1, '{"retake_reason": null}'), '^23514.*session_items_retake_has_reason', 'CHECK: and every retake has one');
select matches(pg_temp.retake('x', 'i1', 'v1', 'va', 1, 1), '^23505', 'I-M3b-6: not the same item version');
select matches(pg_temp.retake('x', 'i1', 'v1', 'va', 2, 1), '^23505', 'I-M3b-6: nor one this session already drew');
-- vq: a pool with two approved versions of one bank item (vq_i1 and vq_i4), 2 of its 3 questions drawn.
select pg_temp.op();
select pg_temp.voicedraft('vq', pg_temp.id('A'), pg_temp.id('A1'), 3, 2);
select pg_temp.reworded('vq_i4', 'vq_i1', 'vq_pool');
select pg_temp.publish('vq');
select pg_temp.started('q1', 'vq');
select pg_temp.sins('q1');
select is(pg_temp.item('q1_i', 'q1', 'vq', 1, 1) || ' ' || pg_temp.item('q1_j', 'q1', 'vq', 2, 2), 'OK 1 OK 1', 'fixture: q1 was served bank items 1 and 2');
select is(pg_temp.retake('x', 'q1_i', 'q1', 'vq', 4, 1), '42501 TRACE_GUARD: a retake asks a new question', 'I-M3b-6, W0-16: not another version of the item it replaces');
select is(pg_temp.retake('x', 'q1_j', 'q1', 'vq', 4, 2), '42501 TRACE_GUARD: a retake asks a new question', 'W0-16: nor another version of any other item of the session');
select is(pg_temp.retake('q1_r', 'q1_j', 'q1', 'vq', 3, 2), 'OK 1', 'control: a question the session never drew');
select is(pg_temp.retake('x', 'i1', 'v1', 'va', 3, 2), '42501 TRACE_GUARD: a retake takes the section and position of its first attempt', 'B-18: the same position');
select is(pg_temp.retake('x', 'i1', 'v1', 'va', 3, 1, '{"served_at": null}'), '42501 TRACE_GUARD: a retake is served after its first attempt', 'B-18: a retake is served');
select is(pg_temp.retake('x', 'i1', 'v1', 'va', 3, 1, '{"served_at": "2026-10-14 10:00:59+00"}'), '42501 TRACE_GUARD: a retake is served after its first attempt', 'B-18: and not before its first attempt');
select is(pg_temp.item('j1', 'v2s', 'va', 1, 1, '{"served_at": null}'), 'OK 1', 'fixture: v2s drew item 1, not served');
select matches(pg_temp.item('x', 'v2s', 'va', 3, 2, jsonb_build_object('retake_of', pg_temp.id('j1'), 'retake_reason', 'no_audio')), '^23514.*session_items_attempt_retake_check', 'CHECK: attempt 1 retakes nothing, even with a reason and an original of its own session');
select is(pg_temp.retake('x', 'j1', 'v2s', 'va', 3, 1), '42501 TRACE_GUARD: a retake is served after its first attempt', 'B-17: nothing to retake when the first was never served');
select matches(pg_temp.retake('x', 'i1', 'v2s', 'va', 3, 1), '^23503', 'a retake stays in its session');
select is(pg_temp.item('m1_i', 'm1', 'ta', 1, 1), 'OK 1', 'fixture: an MCQ item');
select is(pg_temp.retake('x', 'm1_i', 'm1', 'ta', 2, 1), '42501 TRACE_GUARD: only a voice answer is retaken', 'B-17: voice only');
select is(pg_temp.retake('r1', 'i1', 'v1', 'va', 3, 1), 'OK 1', 'B-18: the retake is stored beside the full draw, with a new item');
select matches(pg_temp.retake('x', 'i1', 'v1', 'va', 4, 1), '^23505', 'I-M3b-6: one retake per position');
select matches(pg_temp.retake('x', 'r1', 'v1', 'va', 4, 1), '^23505', 'I-M3b-6: a retake is not retaken');
select is(pg_temp.retake('x', 'r1', 'v1', 'va', 4, 2), '42501 TRACE_GUARD: a retake takes the section and position of its first attempt', 'I-M3b-6: nor from another position');
select is(pg_temp.retake('r2', 'i2', 'v1', 'va', 4, 2, '{"retake_reason": "interrupted"}'), 'OK 1', 'I-M3b-6: each position has its own');
select is((select count(*)::int from public.item_exposure_events where session_item_id in (pg_temp.id('i1'), pg_temp.id('r1'))), 2, 'M1-6: both questions count as exposed');
select matches(pg_temp.wins('v1', 'public.responses', jsonb_build_object('org_id', pg_temp.id('A'), 'session_id', pg_temp.id('v1_sid'), 'session_item_id', pg_temp.id('i1'), 'answer_kind', 'choice', 'final_choice', 'o1', 'answer_sha256', repeat('a', 64), 'final_seq', 1, 'submitted_at', '2026-10-14 10:20:00+00')), '^42501 TRACE_GUARD: a voice answer is a recording', 'responses: a voice item has none (choice)');
select matches(pg_temp.wins('v1', 'public.responses', jsonb_build_object('org_id', pg_temp.id('A'), 'session_id', pg_temp.id('v1_sid'), 'session_item_id', pg_temp.id('i1'), 'answer_kind', 'text', 'final_text', 'x', 'answer_sha256', repeat('a', 64), 'final_seq', 1, 'submitted_at', '2026-10-14 10:20:00+00')), '^42501 TRACE_GUARD: a voice answer is a recording', 'responses: nor a text one');
select is(pg_temp.wins('m1', 'public.responses', jsonb_build_object('org_id', pg_temp.id('A'), 'session_id', pg_temp.id('m1_sid'), 'session_item_id', pg_temp.id('m1_i'), 'answer_kind', 'choice', 'final_choice', 'o1', 'answer_sha256', repeat('a', 64), 'final_seq', 1, 'submitted_at', '2026-10-14 10:20:00+00')), 'OK 1', 'control: an MCQ response as before');
-- Who writes and reads attempts (§5.4: as D1).
create temp table rq as select pg_temp.wsql('public.session_items', jsonb_build_object('org_id', pg_temp.id('A'), 'session_id', pg_temp.id('v2s_sid'), 'section_id', pg_temp.id('va_s'), 'item_version_id', pg_temp.id('va_i5'), 'position', 2, 'served_at', '2026-10-14 10:06:00+00', 'attempt', 1)) as q;
grant select on rq to public;
select pg_temp.w('trace_worker', pg_temp.id('B'));
select matches(pg_temp.try((select q from rq)), '^(42501|23503)', 'I: the org B mirror writes no org A item');
select pg_temp.w('trace_worker', pg_temp.id('A'));
select matches(pg_temp.try('update public.session_items set attempt = 2'), '^42501 permission denied', 'U: nobody rewrites an attempt');
select is((select count(*)::int from unnest(array['anon', 'service_role', 'authenticated', 'trace_api', 'trace_candidate', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker', 'trace_admin_worker', 'trace_authoring_worker']) as r, unnest(array['attempt', 'retake_of', 'retake_reason']) as c, unnest(array['INSERT', 'UPDATE']) as p where has_column_privilege(r, 'public.session_items', c, p)), 0, 'grants: only the mirror writes the attempt columns');
-- D1's table-wide SELECT reached every column added later. cols(role) = the attempt columns a role reads.
select is((select string_agg(r || ':' || coalesce((select string_agg(c, ',' order by c) from unnest(array['attempt', 'retake_of', 'retake_reason']) as c where has_column_privilege(r, 'public.session_items', c, 'SELECT')), '-'), ' ' order by r) from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_candidate', 'trace_integrity_worker', 'trace_quality_worker', 'trace_worker']) as r), 'anon:- authenticated:attempt,retake_of service_role:- trace_api:- trace_candidate:- trace_integrity_worker:- trace_quality_worker:- trace_worker:attempt,retake_of,retake_reason', 'S: why an answer was retaken reaches the mirror only; that it was, staff too');
select is((select string_agg(r || ':' || (select count(*) from pg_catalog.pg_attribute as a where a.attrelid = 'public.session_items'::regclass and a.attnum > 0 and not a.attisdropped and a.attname not in ('attempt', 'retake_of', 'retake_reason') and not has_column_privilege(r, a.attrelid, a.attnum, 'SELECT')), ' ' order by r) from unnest(array['authenticated', 'trace_quality_worker']) as r), 'authenticated:0 trace_quality_worker:0', 'S: every earlier column stays readable for staff and the quality worker');
select pg_temp.w('trace_quality_worker', pg_temp.id('A'));
select is(pg_temp.try('select id, item_version_id, section_id, position, item_variant_id from public.session_items where session_id = ' || quote_literal(pg_temp.id('v1_sid'))), 'OK 4', 'rule 1: the quality worker''s own query works');
select is((select count(*)::int from unnest(array['attempt', 'retake_of', 'retake_reason']) as c where pg_temp.try(format('select %I from public.session_items', c)) !~ '^42501 permission denied'), 0, 'rule 1: and it reads none of the attempt columns');
select pg_temp.u('reviewer');
select matches(pg_temp.try('select retake_reason from public.session_items'), '^42501 permission denied', 'S: a reviewer does not read the reason');
select pg_temp.u('recruiter');
select matches(pg_temp.try('select retake_reason from public.session_items'), '^42501 permission denied', 'S: nor does a recruiter');
select is((select count(*)::int from public.session_items where attempt = 2 and session_id = pg_temp.id('v1_sid')), 2, 'S: staff read the served items as in D1');
select pg_temp.u('hm');
select is((select count(*)::int from public.session_items), 0, 'S: a hiring manager reads none');
select pg_temp.u('b_admin');
select is((select count(*)::int from public.session_items where org_id = pg_temp.id('A')), 0, 'S: org B reads none of org A');
select pg_temp.op();
select is((select string_agg(p.proname, ' ' order by p.proname) from pg_catalog.pg_proc as p where p.pronamespace in ('private'::regnamespace, 'public'::regnamespace) and p.proname in ('item_version_ready', 'item_versions_guard', 'library_copy', 'save_bank_draft', 'import_item_batch', 'publish_source_v2', 'test_versions_guard', 'test_versions_snapshot_digest', 'session_items_guard', 'responses_guard') and p.prosrc ~ ('^\s*-- m3b:' || p.proname || '\n')), 'import_item_batch item_version_ready item_versions_guard library_copy publish_source_v2 responses_guard save_bank_draft session_items_guard test_versions_guard test_versions_snapshot_digest', 'the re-derived bodies carry their M3b marker');
select is((select string_agg(t.tgname || ':' || t.tgenabled::text, ' ' order by t.tgname) from pg_catalog.pg_trigger as t where t.tgname = 'session_items_retake_guard'), 'session_items_retake_guard:A', 'the retake guard is ENABLE ALWAYS');

-- ===== The attempts for the two viewers who read no served item (5.4) =====
select pg_temp.viewers();
select pg_temp.u('recruiter');
select isnt(pg_temp.try('select attempt, retake_of from public.session_items'), 'OK 0', 'control: a recruiter of that workspace reads the attempts');
select pg_temp.v('client_viewer');
select is(pg_temp.try('select attempt, retake_of from public.session_items'), 'OK 0', 'S: a client viewer of that workspace reads none');
select pg_temp.v('staff');
select is(pg_temp.try('select attempt, retake_of from public.session_items'), 'OK 0', 'S: nor does a Trace staff member with a live support grant on the org');
select pg_temp.op();

-- ===== The keys of session_items and media_objects alone (M3B-REV-16) =====
-- The guards refuse first in every case above. raw() takes them off. ri(n, original, changes): a retake in session v2s with item n, at a
-- position of its own. ma(item): a recording of that item in session v1.
create function pg_temp.ri(p_n int, p_of text, p_over jsonb default '{}') returns text language sql as $f$
  select pg_temp.raw('public.session_items', pg_temp.wsql('public.session_items', jsonb_build_object('org_id', s.org_id, 'workspace_id', s.workspace_id,
    'test_id', s.test_id, 'session_id', s.id, 'section_id', pg_temp.id('va_s'), 'item_version_id', pg_temp.id('va_i' || p_n), 'position', 10 + p_n,
    'attempt', 2, 'retake_of', pg_temp.id(p_of), 'retake_reason', 'no_audio', 'served_at', '2026-10-14 10:06:00+00'), p_over))
  from public.sessions as s where s.id = pg_temp.id('v2s_sid')
$f$;
create function pg_temp.ma(p_of text) returns text language sql as $f$
  select pg_temp.raw('public.media_objects', pg_temp.wsql('public.media_objects', jsonb_build_object('org_id', s.org_id, 'workspace_id', s.workspace_id,
    'test_id', s.test_id, 'session_id', s.id, 'kind', 'voice_answer_audio', 'r2_key', 'synthetic/' || p_of, 'sha256', repeat('a', 64), 'bytes', 1,
    'mime', 'audio/mp4', 'session_item_id', pg_temp.id(p_of), 'duration_ms', 1, 'complete', true)))
  from public.sessions as s where s.id = pg_temp.id('v1_sid')
$f$;
select is(pg_temp.item('b1_i', 'b1', 'vb', 1, 1), 'OK 1', 'fixture: an item of a session of org B');
select is(pg_temp.ri(2, 'j1'), 'OK 1', 'control: without the guards a retake of an item of its own session is taken');
select matches(pg_temp.ri(3, 'j1'), '^23505.*session_items_retake_of_key', 'UNIQUE: an item is retaken once, also from another position');
select matches(pg_temp.ri(4, 'q1_i'), '^23503.*session_items_retake_of_fk', 'FK: no retake of an item of another session');
select matches(pg_temp.ri(5, 'b1_i'), '^23503.*session_items_retake_of_fk', 'FK: nor of an item of another org');
select is(pg_temp.ma('i1'), 'OK 1', 'control: without the guard a recording of an item of its own session is taken');
select matches(pg_temp.ma('q1_i'), '^23503.*media_objects_session_item_fk', 'FK: no recording of an item of another session');
select matches(pg_temp.ma('b1_i'), '^23503.*media_objects_session_item_fk', 'FK: nor of an item of another org');
select * from finish();
rollback;
