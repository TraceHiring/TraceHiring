-- rls_m2_drives (spec specs/m2-scheduling-invites.md revision 5 §10 row rls_m2_drives; §3.2 drives; §3.4 row drives; §4 Drive; M2-8, M2-17, M2-18, R2-13, R5-4, R5-10, R5-46, R5-51; AT-M2-06, AT-M2-14, AT-M2-17). RED first: written from the spec before migration M2-b. Synthetic data.
begin;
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
select plan(90);
-- rb(sql): runs one statement in its own subtransaction, returns 'OK <rows>' (or '<sqlstate> <message>'), and rolls the
-- statement back, so a WHERE-less UPDATE or DELETE can be counted without changing the fixture.
create function pg_temp.rb(p_sql text) returns text language plpgsql as $f$
declare n bigint; d text;
begin
  begin
    execute p_sql;
    get diagnostics n = row_count;
    raise exception 'rolled back' using errcode = 'P0777', detail = n::text;
  exception when others then
    if sqlstate = 'P0777' then
      get stacked diagnostics d = pg_exception_detail;
      return 'OK ' || d;
    end if;
    return sqlstate || ' ' || sqlerrm;
  end;
end
$f$;
grant execute on function pg_temp.rb(text) to public;
-- Fixtures: ta = a published 10x pool version (workspace A1); t9 = 9x; tin = a D1-style inline version; tdr = a draft;
-- ta2 = a newer published version of ta's test; tb = org B; tw = a 10x version in workspace A2.
select pg_temp.pooltv('ta', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.pooltv('t9', pg_temp.id('A'), pg_temp.id('A1'), 9);
select pg_temp.pooltv('tw', pg_temp.id('A'), pg_temp.id('A2'));
select pg_temp.pooltv('tb', pg_temp.id('B'), pg_temp.id('BW'));
select pg_temp.tv('tin', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.sec('tin_s', 'tin', 1, 'mcq', null, null, 100);
select pg_temp.inline('tin_i', 'tin_s');
select pg_temp.preset('tin', 'standard');
select pg_temp.publish('tin');
select pg_temp.tv('tdr', pg_temp.id('A'), pg_temp.id('A1'));
insert into public.test_versions (org_id, test_id, total_time_seconds, quality_cutoff)
  values (pg_temp.id('A'), pg_temp.id('ta_test'), 1800, 40);
insert into pg_temp.ids select 'ta2', id from public.test_versions where test_id = pg_temp.id('ta_test') and version_no = 2;
select pg_temp.sec('ta2_s', 'ta2', 1, 'mcq', pg_temp.id('ta_pool'), 1, 100);
select pg_temp.preset('ta2', 'standard');
select pg_temp.publish('ta2');
-- The reviewer persona is assigned to ta's test.
insert into public.assignments (org_id, membership_id, scope, test_id, as_role)
  select m.org_id, m.id, 'test', pg_temp.id('ta_test'), 'reviewer'
  from public.memberships as m where m.org_id = pg_temp.id('A') and m.user_id = pg_temp.id('reviewer');
-- ins(version key, mode, status): the INSERT a recruiter sends into org A (no workspace: the guard copies it from the
-- test). Values, not a SELECT, so a caller who cannot read the version still reaches the guard.
create function pg_temp.ins(p_tv text, p_mode text, p_status text) returns text language sql as $f$
  select pg_temp.try(format($s$insert into public.drives (org_id, test_id, default_test_version_id, name, mode, status, opens_at, deadline_at) values (%L, %L, %L, 'Drive', %L, %L, now(), now() + interval '10 days')$s$,
    pg_temp.id('A'), pg_temp.id(p_tv || '_test'), pg_temp.id(p_tv), p_mode, p_status))
$f$;
grant execute on function pg_temp.ins(text, text, text) to public;

-- ===== Shape (M2-8, AT-M2-06) =====
select pg_temp.u('recruiter');
select is(pg_temp.ins('ta', 'scheduled', 'draft'), 'OK 1', 'I recruiter: a draft scheduled-mode drive on a 10x version');
select is((select workspace_id from public.drives where default_test_version_id = pg_temp.id('ta')), pg_temp.id('A1'), 'I: the guard copies the workspace from the test');
select is((select created_by from public.drives where default_test_version_id = pg_temp.id('ta')), pg_temp.id('recruiter'), 'I: created_by is the caller');
select is((select array_to_string(reminder_offsets, ',') || '|' || timezone || '|' || self_reschedule_allowed::text || '|' || lab_mode::text from public.drives where default_test_version_id = pg_temp.id('ta')), '24:00:00,01:00:00|Asia/Kolkata|true|false', 'defaults: reminders 24 h and 1 h, IST, self-reschedule on, lab mode off');
select matches(pg_temp.try(format($$insert into public.drives (org_id, test_id, default_test_version_id, name, mode, opens_at, deadline_at) values (%L, %L, %L, 'D', 'open_window', now(), now() - interval '1 hour')$$, pg_temp.id('A'), pg_temp.id('ta_test'), pg_temp.id('ta'))), '^23514', 'shape: the deadline is after the opening');
select matches(pg_temp.try(format($$insert into public.drives (org_id, test_id, default_test_version_id, name, mode, opens_at, deadline_at, timezone) values (%L, %L, %L, 'D', 'open_window', now(), now() + interval '1 day', 'UTC')$$, pg_temp.id('A'), pg_temp.id('ta_test'), pg_temp.id('ta'))), '^23514', 'shape: the display time zone is IST only');
select matches(pg_temp.try(format($$insert into public.drives (org_id, test_id, default_test_version_id, name, mode, opens_at, deadline_at, reminder_offsets) values (%L, %L, %L, 'D', 'open_window', now(), now() + interval '1 day', '{1 hour,2 hours,3 hours,4 hours,5 hours}')$$, pg_temp.id('A'), pg_temp.id('ta_test'), pg_temp.id('ta'))), '^23514', 'AT-M2-06: at most 4 reminder offsets');
select matches(pg_temp.try(format($$insert into public.drives (org_id, test_id, default_test_version_id, name, mode, opens_at, deadline_at, reminder_offsets) values (%L, %L, %L, 'D', 'open_window', now(), now() + interval '1 day', '{10 minutes}')$$, pg_temp.id('A'), pg_temp.id('ta_test'), pg_temp.id('ta'))), '^23514', 'AT-M2-06: an offset under 15 minutes is refused');
select matches(pg_temp.try(format($$insert into public.drives (org_id, test_id, default_test_version_id, name, mode, opens_at, deadline_at, reminder_offsets) values (%L, %L, %L, 'D', 'open_window', now(), now() + interval '1 day', '{8 days}')$$, pg_temp.id('A'), pg_temp.id('ta_test'), pg_temp.id('ta'))), '^23514', 'AT-M2-06: an offset over 7 days is refused');
select matches(pg_temp.try(format($$insert into public.drives (org_id, test_id, default_test_version_id, name, mode, opens_at, deadline_at, reminder_offsets) values (%L, %L, %L, 'D', 'open_window', now(), now() + interval '1 day', '{1 day,24 hours}')$$, pg_temp.id('A'), pg_temp.id('ta_test'), pg_temp.id('ta'))), '^23514', 'AT-M2-06: offsets are distinct');
select is(pg_temp.try(format($$insert into public.drives (org_id, test_id, default_test_version_id, name, mode, opens_at, deadline_at, reminder_offsets) values (%L, %L, %L, 'D0', 'open_window', now(), now() + interval '1 day', '{}')$$, pg_temp.id('A'), pg_temp.id('ta_test'), pg_temp.id('ta'))), 'OK 1', 'AT-M2-06: zero reminders is allowed');
select matches(pg_temp.try(format($$insert into public.drives (org_id, test_id, default_test_version_id, name, mode, opens_at, deadline_at, expected_candidates) values (%L, %L, %L, 'D', 'open_window', now(), now() + interval '1 day', 100001)$$, pg_temp.id('A'), pg_temp.id('ta_test'), pg_temp.id('ta'))), '^23514', 'shape: expected candidates at most 100,000');
select is(pg_temp.rb(format($$insert into public.drives (org_id, test_id, default_test_version_id, name, mode, opens_at, deadline_at, self_reschedule_allowed, lab_mode) values (%L, %L, %L, 'D', 'open_window', now(), now() + interval '1 day', false, true)$$, pg_temp.id('A'), pg_temp.id('ta_test'), pg_temp.id('ta'))), 'OK 1', 'I recruiter: self-reschedule and lab mode are the recruiter''s to set');

-- ===== Version rules (M2-17, M2-18, R5-10, AT-M2-14, AT-M2-17) =====
select matches(pg_temp.ins('t9', 'scheduled', 'draft'), '^42501 TRACE_GUARD: pool must be at least 10x the draw for drives', 'AT-M2-14: a scheduled-mode drive on a 9x version is refused');
select matches(pg_temp.ins('tin', 'scheduled', 'draft'), '^42501 TRACE_GUARD: pool must be at least 10x the draw for drives', 'AT-M2-14: an inline-only (D1-style) version is refused for a scheduled-mode drive');
select matches(pg_temp.ins('tdr', 'scheduled', 'draft'), '^23503 TRACE_GUARD: published test version not found', 'AT-M2-14: a draft default version is refused');
select matches(pg_temp.ins('tdr', 'open_window', 'draft'), '^23503 TRACE_GUARD: published test version not found', 'AT-M2-17: an open-window drive needs a published version too');
select is(pg_temp.ins('t9', 'open_window', 'draft'), 'OK 1', 'AT-M2-14: an open-window drive on a 9x version is allowed (warning only)');
select is((select min_pool_ratio::text from public.test_versions where id = pg_temp.id('t9')), '9.00', 'AT-M2-14: the warning reads min_pool_ratio, which staff can select');
select matches(pg_temp.try(format($$insert into public.drives (org_id, test_id, default_test_version_id, name, mode, opens_at, deadline_at) values (%L, %L, %L, 'D', 'open_window', now(), now() + interval '1 day')$$, pg_temp.id('A'), pg_temp.id('tin_test'), pg_temp.id('ta'))), '^42501 TRACE_GUARD: drive not found', 'R5-46: a version of another test is refused with the one not-found error');
select pg_temp.op();
select is((select prosecdef::text || '|' || (select rolname from pg_catalog.pg_roles where oid = proowner) from pg_catalog.pg_proc where oid = 'private.drives_guard()'::regprocedure), 'true|postgres', 'R5-10: the drives guard is SECURITY DEFINER owned by postgres');
select is((select count(*)::int from unnest(array['authenticated', 'trace_api', 'trace_messaging_worker', 'trace_worker']) as r where has_function_privilege(r, 'private.assert_drive_pool_ratio(uuid, uuid)', 'EXECUTE')), 0, 'R5-10: no grant on assert_drive_pool_ratio is added');

-- ===== Fence and oracle (R5-46) =====
select pg_temp.u('ws_recruiter');
select matches(pg_temp.ins('ta', 'open_window', 'draft'), '^42501 TRACE_GUARD: drive not found', 'I ws_recruiter: a test outside its workspace is not found');
select is(pg_temp.ins('tw', 'open_window', 'draft'), 'OK 1', 'I ws_recruiter: a drive in its own workspace');
select pg_temp.u('b_admin');
select matches(pg_temp.ins('ta', 'scheduled', 'draft'), '^42501 TRACE_GUARD: drive not found', 'R5-46: org B gets the same not-found error for org A''s 10x version');
select matches(pg_temp.ins('t9', 'scheduled', 'draft'), '^42501 TRACE_GUARD: drive not found', 'R5-46: org B learns nothing about org A''s pool ratio (no 42501 pool oracle)');
select matches(pg_temp.ins('tdr', 'scheduled', 'draft'), '^42501 TRACE_GUARD: drive not found', 'R5-46: org B learns nothing about a draft version (no 23503 oracle)');
select pg_temp.u('reviewer');
select matches(pg_temp.ins('ta', 'open_window', 'draft'), '^42501', 'I reviewer: refused');
select pg_temp.u('hm');
select matches(pg_temp.ins('ta', 'open_window', 'draft'), '^42501', 'I hiring manager: refused');

-- ===== S =====
select pg_temp.u('owner');
select is((select count(*)::int from public.drives), 4, 'S owner: all four org A drives');
select pg_temp.u('admin');
select is((select count(*)::int from public.drives), 4, 'M2-REV-7 S admin: all four org A drives');
select pg_temp.u('ws_recruiter');
select is((select count(*)::int from public.drives), 1, 'S ws_recruiter: only the A2 drive');
select pg_temp.u('reviewer');
select is((select count(*)::int from public.drives), 2, 'S reviewer: the drives of its assigned test only');
select pg_temp.u('hm');
select is((select count(*)::int from public.drives), 0, 'S hiring manager: nothing');
select pg_temp.u('b_admin');
select is((select count(*)::int from public.drives), 0, 'S org B admin: nothing of org A');

-- ===== Status machine (§4) =====
select pg_temp.op();
insert into pg_temp.ids select 'dsch', id from public.drives where default_test_version_id = pg_temp.id('ta') and name = 'Drive';
select pg_temp.u('recruiter');
select matches(pg_temp.try(format($$update public.drives set status = 'scheduled' where id = %L$$, pg_temp.id('dsch'))), '^42501 TRACE_GUARD: a scheduled drive needs a slot', '§4: a scheduled-mode drive cannot be scheduled without a slot');
select matches(pg_temp.ins('ta', 'scheduled', 'scheduled'), '^42501 TRACE_GUARD: a scheduled drive needs a slot', '§4: nor inserted as scheduled');
select pg_temp.slot('s1', 'dsch', 48, 10);
select pg_temp.u('recruiter');
select is(pg_temp.try(format($$update public.drives set status = 'scheduled' where id = %L$$, pg_temp.id('dsch'))), 'OK 1', '§4: draft -> scheduled with a slot and a 10x version');
select matches(pg_temp.try(format($$update public.drives set status = 'draft' where id = %L$$, pg_temp.id('dsch'))), '^42501 TRACE_GUARD: drive status moves forward only', '§4: scheduled -> draft is refused');
select matches(pg_temp.try(format($$update public.drives set mode = 'open_window' where id = %L$$, pg_temp.id('dsch'))), '^42501 permission denied', 'U: mode is outside the update grant');
select pg_temp.op();
select matches(pg_temp.try(format($$update public.drives set mode = 'open_window' where id = %L$$, pg_temp.id('dsch'))), '^42501 TRACE_GUARD: drive test, workspace and mode are immutable', 'U: the guard keeps the mode immutable even for the owner');
select pg_temp.u('recruiter');
select matches(pg_temp.try(format($$update public.drives set deadline_at = deadline_at - interval '1 day' where id = %L$$, pg_temp.id('dsch'))), '^42501 TRACE_GUARD: a drive deadline can only be extended', 'R3-10: a scheduled drive''s deadline is never shortened');
select is(pg_temp.try(format($$update public.drives set deadline_at = deadline_at + interval '1 day' where id = %L$$, pg_temp.id('dsch'))), 'OK 1', 'R3-10: the deadline may be extended');
select is(pg_temp.try(format($$update public.drives set reminder_offsets = '{2 hours}' where id = %L$$, pg_temp.id('dsch'))), 'OK 1', 'AT-M2-06: the reminder offsets are configurable per drive');
-- Default version (M2-18, AT-M2-17): forward only, to a published version of the same test.
select is(pg_temp.try(format($$update public.drives set default_test_version_id = %L where id = %L$$, pg_temp.id('ta2'), pg_temp.id('dsch'))), 'OK 1', 'AT-M2-17: the default version moves forward to a newer published version');
select matches(pg_temp.try(format($$update public.drives set default_test_version_id = %L where id = %L$$, pg_temp.id('ta'), pg_temp.id('dsch'))), '^42501 TRACE_GUARD: the default version moves forward only', 'AT-M2-17: never backwards');
select matches(pg_temp.try(format($$update public.drives set default_test_version_id = %L where id = %L$$, pg_temp.id('tw'), pg_temp.id('dsch'))), '^42501 TRACE_GUARD: drive not found', 'AT-M2-17: never to another test''s version');
-- Terminal states.
select is(pg_temp.try(format($$update public.drives set status = 'cancelled' where id = %L$$, pg_temp.id('dsch'))), 'OK 1', '§4: scheduled -> cancelled');
select matches(pg_temp.try(format($$update public.drives set name = 'Renamed' where id = %L$$, pg_temp.id('dsch'))), '^42501 TRACE_GUARD: a closed or cancelled drive cannot change', '§4: a cancelled drive is terminal');
select pg_temp.u('ws_recruiter');
select is(pg_temp.try(format($$update public.drives set name = 'Mine' where workspace_id = %L$$, pg_temp.id('A2'))), 'OK 1', 'U ws_recruiter: its own drive');
select is(pg_temp.try(format($$update public.drives set name = 'Theirs' where workspace_id = %L$$, pg_temp.id('A1'))), 'OK 0', 'U ws_recruiter: another workspace''s drive is invisible to the update');
select pg_temp.u('reviewer');
select is(pg_temp.try('update public.drives set name = ''Reviewer'''), 'OK 0', 'U reviewer: no staff arm, nothing updated');

-- ===== D: draft drives only =====
select pg_temp.u('recruiter');
select is(pg_temp.try(format($$delete from public.drives where id = %L$$, pg_temp.id('dsch'))), 'OK 0', 'D recruiter: a cancelled (non-draft) drive is not deleted');
select is(pg_temp.try($$delete from public.drives where name = 'D0'$$), 'OK 1', 'D recruiter: a draft drive is deleted');
select pg_temp.u('reviewer');
select is(pg_temp.try('delete from public.drives'), 'OK 0', 'D reviewer: nothing');
-- M2-REV-7: the remaining §3.4 cells. The admin owns a draft drive (da); everyone else tries to change or delete it.
select pg_temp.u('admin');
select is(pg_temp.ins('ta', 'open_window', 'draft'), 'OK 1', 'M2-REV-7 I admin: a draft drive');
select pg_temp.op();
insert into pg_temp.ids select 'da', id from public.drives where created_by = pg_temp.id('admin');
select pg_temp.u('hm');
select is(pg_temp.try(format($$update public.drives set name = 'HM' where id = %L$$, pg_temp.id('da'))), 'OK 0', 'M2-REV-7 U hiring manager: nothing');
select is(pg_temp.try(format($$delete from public.drives where id = %L$$, pg_temp.id('da'))), 'OK 0', 'M2-REV-7 D hiring manager: nothing');
select pg_temp.u('b_admin');
select is(pg_temp.try(format($$update public.drives set name = 'B' where id = %L$$, pg_temp.id('da'))), 'OK 0', 'M2-REV-7 U org B admin: nothing of org A');
select is(pg_temp.try(format($$delete from public.drives where id = %L$$, pg_temp.id('da'))), 'OK 0', 'M2-REV-7 D org B admin: nothing of org A');
select pg_temp.u('ws_recruiter');
select is(pg_temp.try(format($$delete from public.drives where id = %L$$, pg_temp.id('da'))), 'OK 0', 'M2-REV-7 D ws_recruiter: another workspace''s draft drive is not deleted (fence)');
-- Fix round 1 (db F2): WHERE-less statements reference no column, so SELECT visibility cannot hide the row and the
-- U/D policy itself decides. Each runs in its own rolled-back subtransaction and must change exactly the rows the
-- caller may see (hm, org B: none; ws_recruiter: its own workspace only).
select pg_temp.u('hm');
select is(pg_temp.rb('update public.drives set name = ''X'''), 'OK 0', 'M2-REV-7 U hiring manager: a WHERE-less update changes nothing');
select is(pg_temp.rb('delete from public.drives'), 'OK 0', 'M2-REV-7 D hiring manager: a WHERE-less delete removes nothing');
select pg_temp.u('b_admin');
select is(pg_temp.rb('update public.drives set name = ''X'''), 'OK 0', 'M2-REV-7 U org B admin: a WHERE-less update changes nothing');
select is(pg_temp.try('delete from public.drives'), 'OK 0', 'M2-REV-7 D org B admin: a WHERE-less delete removes nothing');
select pg_temp.op();
select is((select count(*)::int from public.drives where org_id = pg_temp.id('A')), 4, 'M2-REV-7: org A''s drives are all still there');
select pg_temp.u('ws_recruiter');
select is(pg_temp.rb('update public.drives set name = ''X'''), 'OK ' || (select count(*) from public.drives), 'M2-REV-7 U ws_recruiter: a WHERE-less update reaches only its own workspace''s drives');
select is(pg_temp.rb('delete from public.drives'), 'OK ' || (select count(*) from public.drives where status = 'draft'), 'M2-REV-7 D ws_recruiter: a WHERE-less delete reaches only its own workspace''s draft drives');
select pg_temp.u('admin');
select is(pg_temp.try(format($$update public.drives set name = 'Admin' where id = %L$$, pg_temp.id('da'))), 'OK 1', 'M2-REV-7 U admin: its own draft drive');
select is(pg_temp.try(format($$delete from public.drives where id = %L$$, pg_temp.id('da'))), 'OK 1', 'M2-REV-7 D admin: a draft drive is deleted');

-- ===== Audit and other roles =====
select pg_temp.op();
select is((select string_agg(action, ',' order by action) from public.audit_log where object_table = 'drives' and object_id = pg_temp.id('dsch')), 'drive.cancel,drive.create,drive.schedule,drive.update,drive.update,drive.update', 'audit: create, schedule, three updates and cancel, each with the drive id only');
select is((select count(*)::int from public.audit_log where object_table = 'drives' and details ? 'name'), 0, 'audit: details never carry free text');
select pg_temp.api(pg_temp.id('A'));
select matches(pg_temp.try('select * from public.drives'), '^42501 permission denied', 'S api: trace_api reads drives only through private functions');
select pg_temp.w('trace_messaging_worker', pg_temp.id('A'));
select matches(pg_temp.try('select * from public.drives'), '^42501 permission denied', 'S messaging worker: no grant (close_due_drives is DEFINER, R5-6)');
select pg_temp.op();
select is((select relrowsecurity from pg_catalog.pg_class where oid = 'public.drives'::regclass), true, 'RLS: enabled on drives');

-- ===== Drive auto-close (R5-6, R5-46 f, R5-51, R5-58 a; AT-M2-35; migration M2-c) =====
-- dc1: open window, scheduled, deadline +30 days, one invitation; dc2: a draft; dc3: scheduled, deadline +30 days.
select pg_temp.drive('dc1', 'ta', 'open_window', 'scheduled');
select pg_temp.drive('dc2', 'ta', 'open_window', 'draft');
select pg_temp.cand('cc1', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.dinv('ic1', 'dc1', null, 'cc1');
select pg_temp.op();
-- LEAD-DRV60: the assertions read the fixture drives' resulting statuses, never the global return count (it also counts
-- any other committed due drive in the database).
select lives_ok($$select private.close_due_drives(now())$$, 'AT-M2-35: the sweep runs before the drive end');
select is((select status::text from public.drives where id = pg_temp.id('dc1')), 'scheduled', 'AT-M2-35: nothing of the fixture is due before the drive end');
select lives_ok($$select private.close_due_drives(now() + interval '31 days')$$, 'AT-M2-35: the sweep runs with operator time travel');
select is((select status::text from public.drives where id = pg_temp.id('dc1')), 'closed', 'AT-M2-35: a scheduled drive closes after its end (operator time travel)');
select is((select status::text from public.drives where id = pg_temp.id('dc2')), 'draft', 'AT-M2-35: draft drives are untouched');
select is((select status::text from public.invitations where id = pg_temp.id('ic1')) || '|' || (select count(*) from public.outbound_messages where invitation_id = pg_temp.id('ic1') and status <> 'planned'), 'created|0', 'R5-6: closing changes no invitation and no message');
select pg_temp.drive('dc3', 'ta', 'open_window', 'scheduled');
select pg_temp.w('trace_messaging_worker', null);
select lives_ok($$select private.close_due_drives(now() + interval '31 days')$$, 'AT-M2-35: the worker may sweep with a p_now');
select pg_temp.op();
select is((select status::text from public.drives where id = pg_temp.id('dc3')), 'scheduled', 'AT-M2-35: p_now is ignored for the worker (dc3 stays scheduled)');
insert into public.drives (org_id, test_id, default_test_version_id, name, mode, status, opens_at, deadline_at)
  values (pg_temp.id('A'), pg_temp.id('ta_test'), pg_temp.id('ta'), 'Drive dc4', 'open_window', 'scheduled', now() - interval '2 days', now() - interval '1 day');
insert into pg_temp.ids select 'dc4', id from public.drives where name = 'Drive dc4';
-- M2-REV-16: dc5 was scheduled, is past its end and was cancelled; the sweep must leave it cancelled.
insert into public.drives (org_id, test_id, default_test_version_id, name, mode, status, opens_at, deadline_at)
  values (pg_temp.id('A'), pg_temp.id('ta_test'), pg_temp.id('ta'), 'Drive dc5', 'open_window', 'scheduled', now() - interval '2 days', now() - interval '1 day');
insert into pg_temp.ids select 'dc5', id from public.drives where name = 'Drive dc5';
update public.drives set status = 'cancelled' where id = pg_temp.id('dc5');
select pg_temp.w('trace_messaging_worker', null);
select lives_ok($$select private.close_due_drives(null)$$, 'AT-M2-35: the worker sweeps with the real clock');
select pg_temp.op();
select is((select status::text from public.drives where id = pg_temp.id('dc4')) || '|' || (select status::text from public.drives where id = pg_temp.id('dc3')), 'closed|scheduled', 'AT-M2-35: only the due drive');
select is((select status::text from public.drives where id = pg_temp.id('dc5')), 'cancelled', 'M2-REV-16, AT-M2-35: a cancelled drive past its end is untouched');
select is((select count(*)::int from public.audit_log where action = 'drive.close' and object_id = pg_temp.id('dc4') and actor_kind = 'system'), 1, 'R2-21, R5-46: the worker''s close is audited as the system');
select pg_temp.w('trace_messaging_worker', pg_temp.id('A'));
select matches(pg_temp.try(format($$update public.drives set name = 'x' where id = %L$$, pg_temp.id('dc3'))), '^42501 permission denied', 'R5-46: the worker changes drives only through close_due_drives');
select pg_temp.api(pg_temp.id('A'));
select matches(pg_temp.try('select private.close_due_drives(now())'), '^42501 permission denied', 'R5-6: trace_api cannot close drives');
select pg_temp.u('owner');
select matches(pg_temp.try('select private.close_due_drives(now())'), '^42501 permission denied', 'R5-6: nor can staff');
select pg_temp.op();
select * from finish();
rollback;
