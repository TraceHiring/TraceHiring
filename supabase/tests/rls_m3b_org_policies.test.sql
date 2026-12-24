-- rls_m3b_org_policies (spec specs/m3b-candidate-experience.md §12 row rls_m3b_org_policies; B-31, W0-2, W0-8; §5.2 org_policies, org_policy_versions, notice_versions; §5.3 seed_org, create_org; AT-M3b-38). Synthetic data.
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
select plan(54);
-- ===== Seed: every org has its policy, version 1 of its history and both v2 notices =====
select is((select count(*)::int from public.orgs as o where not exists (select 1 from public.org_policies as p where p.org_id = o.id) or not exists (select 1 from public.org_policy_versions as v where v.org_id = o.id and v.version = 1)), 0, 'B-31: every org has a policy row and version 1 of its history');
select is((select extra_time_auto_approve_max_pct || '|' || fiduciary_legal_name || '|' || coalesce(grievance_contact, '-') || coalesce(support_email, '-') || coalesce(support_whatsapp, '-') || '|' || version || '|' || coalesce(updated_by::text, '-') from public.org_policies where org_id = pg_temp.id('A')), '25|Org A|---|1|-', 'B-31: the defaults: 25 percent, the org name, no contact, version 1');
insert into public.orgs (id, kind, name, slug) values
  ('a1000000-0000-4000-8000-000000000011', 'customer', E' Acme\n[[never]] {{fiduciaryName}}\u2028\u0085\u202e]] Ltd\t', 'org-names-test'),
  ('a1000000-0000-4000-8000-000000000012', 'customer', E'\n[[{{', 'org-empty-test'),
  ('a1000000-0000-4000-8000-000000000013', 'customer', repeat('n', 200), 'org-long-test'),
  ('a1000000-0000-4000-8000-000000000014', 'customer', E'[{{[ [}}] x', 'org-nested-test'),
  ('a1000000-0000-4000-8000-000000000015', 'customer', E'\ufeffक्\u200dष {\u200b{Ac\u200bme\u200f}\u061c} \u2067Ltd', 'org-marks-test'),
  ('a1000000-0000-4000-8000-000000000016', 'customer', E'\u200b\u202e', 'org-hidden-test');
select is((select fiduciary_legal_name from public.org_policies where org_id = 'a1000000-0000-4000-8000-000000000011'), 'Acme never fiduciaryName Ltd', 'B-31: the name is sanitised: control and separator characters and section markers become one space');
select is((select fiduciary_legal_name from public.org_policies where org_id = 'a1000000-0000-4000-8000-000000000012'), 'org-empty-test', 'B-31: a name with nothing left falls back to the slug, so an org insert never fails');
select is((select char_length(fiduciary_legal_name) from public.org_policies where org_id = 'a1000000-0000-4000-8000-000000000013'), 200, 'B-31: the longest name fits');
select ok((select fiduciary_legal_name !~ '\{\{|\}\}|\[\[|\]\]' from public.org_policies where org_id = 'a1000000-0000-4000-8000-000000000014'), 'B-31: removing one marker cannot make another');
select is((select string_agg(fiduciary_legal_name, ' / ' order by org_id) from public.org_policies where org_id in ('a1000000-0000-4000-8000-000000000015', 'a1000000-0000-4000-8000-000000000016')), E'क्\u200dष Acme Ltd / org-hidden-test', 'B-31: invisible marks are removed, no marker is joined by that, and the joiner of a Hindi word stays');
select is(pg_temp.a('op', format('select private.seed_org(%L)', pg_temp.id('A'))), 'OK 1', 'seed_org: runs again');
select is((select count(*) || '|' || max(version) from public.org_policy_versions where org_id = pg_temp.id('A')), '1|1', 'seed_org: and changes nothing');

-- ===== Notices (W0-2, DB-3) =====
select is((select string_agg(version || ':' || language, ' ' order by version, language) from public.notice_versions where org_id = pg_temp.id('A') and notice_key = 'candidate-notice'), '1:en 2:en 2:hi', 'DB-3: v1 in English, v2 in both languages');
select is((select count(*)::int from public.orgs as o where (select count(*) from public.notice_versions as n where n.org_id = o.id and n.notice_key = 'candidate-notice' and n.version = 2) <> 2), 0, 'DB-3: for every org');
select ok((select bool_and(template_sha256 = encode(sha256(convert_to(body_template, 'UTF8')), 'hex')) from public.notice_versions where org_id = pg_temp.id('A')), 'DB-3: each stored hash is the template''s');
select is((select string_agg(language || ':' || template_sha256, ' ' order by language) from public.notice_versions where org_id = pg_temp.id('A') and version = 2), 'en:ddedcfe9ee095b50e527a60e927a399f2827bbd8b88f9c336f2174fade63a382 hi:34834cb55cfd01d50e3ec384aeb0c34d0ccf19f2747d5d7108807fe3768fcb64', 'the v2 templates are the lead''s files, byte for byte');
select is((select string_agg(distinct (select string_agg(m[1], ' ' order by m[1]) from regexp_matches(n.body_template, '\{\{([a-zA-Z]+)\}\}|^\[\[([a-z]+)\]\]', 'gn') as m where m[1] is not null), ' / ') from public.notice_versions as n where n.org_id = pg_temp.id('A') and version = 2), 'fiduciaryName fiduciaryName fiduciaryName grievanceContact grievanceContact notedSignals recordedSignals', 'W0-8: both languages carry the same placeholders');
select matches(pg_temp.try(format('insert into public.notice_versions (org_id, notice_key, version, language, body_template, template_sha256) values (%L, ''candidate-notice'', 2, ''hi'', ''x'', repeat(''a'', 64))', pg_temp.id('A'))), '^23505', 'DB-3: one template per version and language');
select matches(pg_temp.try(format('insert into public.notice_versions (org_id, notice_key, version, language, body_template, template_sha256) values (%L, ''candidate-notice'', 3, ''fr'', ''x'', repeat(''a'', 64))', pg_temp.id('A'))), '^23514', 'DB-3: English and Hindi only');
select pg_temp.tv('ta', pg_temp.id('A'), pg_temp.id('A1'));
select is((select n.version || ':' || n.language from public.test_versions as v join public.notice_versions as n on n.id = v.notice_version_id where v.id = pg_temp.id('ta')), '2:en', 'W0-2: a new test version pins notice v2');

-- ===== Boundary =====
select is(pg_temp.policies('public.org_policies') || ' / ' || pg_temp.policies('public.org_policy_versions'), 'org_policies_select_api:r:trace_api org_policies_select_staff:r:authenticated org_policies_update_admin:w:authenticated / org_policy_versions_select_admin:r:authenticated', 'policies: one per operation');
select is((select bool_and(relrowsecurity) from pg_catalog.pg_class where oid in ('public.org_policies'::regclass, 'public.org_policy_versions'::regclass)), true, 'RLS is on');
select is(pg_temp.privs('public.org_policies', 'authenticated'), 'SELECT(extra_time_auto_approve_max_pct,fiduciary_legal_name,grievance_contact,org_id,support_email,support_whatsapp,updated_at,updated_by,version) UPDATE(extra_time_auto_approve_max_pct,fiduciary_legal_name,grievance_contact,support_email,support_whatsapp)', 'grants: the five settings are the only columns to write');
select is(pg_temp.privs('public.org_policy_versions', 'authenticated'), 'SELECT(created_at,fiduciary_legal_name,grievance_contact,org_id,support_email,support_whatsapp,version)', 'grants: the history is read only');
select is((select string_agg(r || ':' || t, ' ') from unnest(array['anon', 'service_role', 'trace_api', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker', 'trace_candidate', 'trace_candidate_gateway', 'trace_authoring_worker', 'trace_admin_worker']) as r cross join unnest(array['public.org_policies', 'public.org_policy_versions']) as t where pg_temp.privs(t, r) is not null), 'trace_api:public.org_policies', 'grants: of the other roles only the api reads the policy');
select is(pg_temp.privs('public.org_policies', 'trace_api'), 'SELECT(org_id,support_email,support_whatsapp)', 'B-25: the api reads the support contact, for the help panel, and nothing else');
select is(pg_temp.a('trace_api', 'select org_id, support_email, support_whatsapp from public.org_policies') || ' ' || pg_temp.a('trace_api', format('select org_id from public.org_policies where org_id <> %L', pg_temp.id('A'))) || ' ' || (select string_agg(left(pg_temp.a('trace_api', format('select %I from public.org_policies', c)), 23), ' ') from unnest(array['grievance_contact', 'fiduciary_legal_name', 'extra_time_auto_approve_max_pct', 'updated_by', 'version']) as c), 'OK 1 OK 0 42501 permission denied 42501 permission denied 42501 permission denied 42501 permission denied 42501 permission denied', 'B-25: of its own org only');
select is((select string_agg(tgrelid::regclass || '.' || tgname || ':' || tgenabled::text, ' ' order by tgrelid::regclass::text, tgname) from pg_catalog.pg_trigger where not tgisinternal and tgrelid in ('public.org_policies'::regclass, 'public.org_policy_versions'::regclass)), 'org_policies.org_policies_guard:A org_policies.org_policies_history:A org_policy_versions.org_policy_versions_append_only:A org_policy_versions.org_policy_versions_no_truncate:A', 'triggers: every guard is ENABLE ALWAYS');

-- ===== SELECT and UPDATE per role =====
select is(pg_temp.each(array['owner', 'admin', 'recruiter', 'ws_recruiter', 'reviewer', 'hm', 'cv', 'staff', 'outsider', 'b_admin', 'admin_aal1', 'recruiter_pw'], format('select version from public.org_policies where org_id = %L', pg_temp.id('A'))), 'owner:OK 1 admin:OK 1 recruiter:OK 1 ws_recruiter:OK 1 reviewer:OK 0 hm:OK 0 cv:OK 0 staff:OK 0 outsider:OK 0 b_admin:OK 0 admin_aal1:OK 0 recruiter_pw:OK 0', 'S: owner, admin and recruiter of the org only');
select is(pg_temp.each(array['owner', 'admin', 'recruiter', 'ws_recruiter', 'reviewer', 'hm', 'cv', 'staff', 'outsider', 'b_admin', 'admin_aal1'], format('select version from public.org_policy_versions where org_id = %L', pg_temp.id('A'))), 'owner:OK 1 admin:OK 1 recruiter:OK 0 ws_recruiter:OK 0 reviewer:OK 0 hm:OK 0 cv:OK 0 staff:OK 0 outsider:OK 0 b_admin:OK 0 admin_aal1:OK 0', 'S: the history: owner and admin only');
select is(pg_temp.each(array['recruiter', 'ws_recruiter', 'reviewer', 'hm', 'cv', 'staff', 'outsider', 'b_admin', 'admin_aal1', 'trace_api', 'trace_worker', 'trace_candidate'], format('update public.org_policies set support_email = ''x@example.test'' where org_id = %L', pg_temp.id('A'))), 'recruiter:OK 0 ws_recruiter:OK 0 reviewer:OK 0 hm:OK 0 cv:OK 0 staff:OK 0 outsider:OK 0 b_admin:OK 0 admin_aal1:OK 0 trace_api:denied trace_worker:denied trace_candidate:denied', 'U: nobody else changes it');
select is(pg_temp.a('owner', format('update public.org_policies set grievance_contact = ''grievance@example.test'', extra_time_auto_approve_max_pct = 10 where org_id = %L', pg_temp.id('A'))), 'OK 1', 'U: the owner sets the contact and the automatic amount');
select is(pg_temp.a('admin', format('update public.org_policies set support_email = ''help@example.test'', support_whatsapp = ''+919876543210'', fiduciary_legal_name = ''Org A (India) Pvt. Ltd.'' where org_id = %L', pg_temp.id('A'))), 'OK 1', 'U: the admin sets the rest');
select is((select version || '|' || (updated_by = pg_temp.id('admin')) || '|' || (updated_at = now()) from public.org_policies where org_id = pg_temp.id('A')), '3|true|true', 'U: each update is one version, with its time and author');
select is((select string_agg(version || ':' || fiduciary_legal_name || ':' || coalesce(grievance_contact, '-') || ':' || coalesce(support_email, '-') || ':' || coalesce(support_whatsapp, '-'), ' ' order by version) from public.org_policy_versions where org_id = pg_temp.id('A')), '1:Org A:-:-:- 2:Org A:grievance@example.test:-:- 3:Org A (India) Pvt. Ltd.:grievance@example.test:help@example.test:+919876543210', 'SEC-8: every version is kept, so an old notice can be rendered again');
select is((select string_agg(actor_user_id::text || pg_temp.keys(details) || (details ->> 'changed'), ' ' order by details ->> 'version') from public.audit_log where action = 'org_policies.updated' and org_id = pg_temp.id('A')), pg_temp.id('owner') || 'changed,version["extra_time_auto_approve_max_pct", "grievance_contact"] ' || pg_temp.id('admin') || 'changed,version["fiduciary_legal_name", "support_email", "support_whatsapp"]', 'audit: who, which fields, which version, and never a value');
select is(pg_temp.each(array['owner', 'admin'], format('update public.org_policies set version = 9 where org_id = %L', pg_temp.id('A'))) || ' ' || pg_temp.each(array['owner'], format('update public.org_policies set org_id = %L', pg_temp.id('B'))) || ' ' || pg_temp.each(array['owner'], 'update public.org_policies set updated_by = null'), 'owner:denied admin:denied owner:denied owner:denied', 'U: no other column by grant');
select is((select string_agg(pg_temp.a('op', format('update public.org_policies set %s where org_id = %L', s, pg_temp.id('A'))), ' ; ') from unnest(array['version = 9', 'updated_by = gen_random_uuid()', 'updated_at = now() - interval ''1 day''', 'org_id = ''a1000000-0000-4000-8000-000000000099''']) as s), '42501 TRACE_GUARD: the policy version, author and time are set by the database ; 42501 TRACE_GUARD: the policy version, author and time are set by the database ; 42501 TRACE_GUARD: the policy version, author and time are set by the database ; 42501 TRACE_GUARD: the policy version, author and time are set by the database', 'U: nor by the guard');
select is(pg_temp.each(array['owner', 'admin', 'trace_api', 'service_role'], format('insert into public.org_policies (org_id, fiduciary_legal_name) values (%L, ''x'')', pg_temp.id('A'))), 'owner:denied admin:denied trace_api:denied service_role:denied', 'I: only the org seed');
select is(pg_temp.each(array['owner', 'admin', 'trace_api', 'service_role'], 'delete from public.org_policies'), 'owner:denied admin:denied trace_api:denied service_role:denied', 'D: nobody');
select matches(pg_temp.a('op', 'delete from public.org_policies'), '^42501 TRACE_GUARD', 'D: nor the operator');
select is(pg_temp.each(array['owner', 'admin', 'trace_worker'], format('insert into public.org_policy_versions (org_id, version, fiduciary_legal_name) values (%L, 9, ''x'')', pg_temp.id('A'))) || ' ' || pg_temp.each(array['owner', 'admin'], 'update public.org_policy_versions set fiduciary_legal_name = ''x''') || ' ' || pg_temp.each(array['owner'], 'delete from public.org_policy_versions'), 'owner:denied admin:denied trace_worker:denied owner:denied admin:denied owner:denied', 'the history: no app role writes it');
select is((select string_agg(distinct left(pg_temp.a('op', s), 23), ' ; ') from unnest(array['update public.org_policy_versions set fiduciary_legal_name = ''x''', 'delete from public.org_policy_versions', 'truncate public.org_policy_versions cascade']) as s), '42501 permission denied', 'the history: append-only for the owner role too');

-- ===== CHECKs: what the notice may contain (the renderer refuses the same) =====
create function pg_temp.pol_set(p_col text, p_val text) returns text language sql as $f$
  select left(pg_temp.a('owner', format('update public.org_policies set %I = %L where org_id = %L', p_col, p_val, pg_temp.id('A'))), 5)
$f$;
select is((select string_agg(distinct pg_temp.pol_set('fiduciary_legal_name', v), ' ') from unnest(array['', ' ', ' x', 'x ', E'a\nb', E'a\tb', E'a\rb', E'a\u0085b', E'a\u2028b', E'a\u2029b', E'a\u202eb', E'a\u2066b', E'a\u061cb', E'a\u200bb', E'a\u200eb', E'a\u200fb', E'a\u202ab', E'a\u2069b', E'a\ufeffb', 'a {{b', 'a }} b', '[[full]] x', 'x ]]', repeat('n', 201)]) as v), '23514', 'the legal name is one line of 1 to 200 characters with no marker, control, separator or direction character');
select is((select string_agg(distinct pg_temp.pol_set('fiduciary_legal_name', v), ' ') from unnest(array['Ābc & Söhne', 'आर्म्भ डेटा प्राइवेट लिमिटेड', 'X [India] Ltd', 'A{1}', E'क्\u200dष र\u200cय', repeat('n', 200)]) as v), 'OK 1', 'the legal name may be in any script, with single brackets');
select is((select string_agg(distinct pg_temp.pol_set(c, v), ' ') from unnest(array['grievance_contact', 'support_email']) as c cross join unnest(array['', 'x', 'a@b', 'a b@example.test', 'a@exa mple.test', 'a@example.test?cc=x', 'a&b@example.test', 'a#b@example.test', 'a%b@example.test', E'a@example.test\n', '{{x}}@example.test', E'a\u200b@example.test', E'a@example.test\u202e', '[[x]]@example.test', 'a@b@example.test', 'a@-.', repeat('a', 243) || '@example.test']) as v), '23514', 'the two addresses are plain email addresses of at most 254 characters, with nothing a mailto link would read');
select is((select string_agg(distinct pg_temp.pol_set(c, v), ' ') from unnest(array['grievance_contact', 'support_email']) as c cross join unnest(array['grievance.officer+in@mail.example.test', null]) as v), 'OK 1', 'an address, or none');
select is((select string_agg(distinct pg_temp.pol_set('support_whatsapp', v), ' ') from unnest(array['', '919876543210', '+0123456789', '+91 98765 43210', '+1234567', '+1234567890123456', E'+919876543210\n']) as v), '23514', 'the WhatsApp number is E.164');
select is((select string_agg(distinct pg_temp.pol_set('extra_time_auto_approve_max_pct', v), ' ') from unnest(array['-1', '26', '100']) as v) || '|' || pg_temp.pol_set('extra_time_auto_approve_max_pct', '0') || '|' || pg_temp.pol_set('extra_time_auto_approve_max_pct', '25'), '23514|OK 1|OK 1', 'I-M3b-3: the automatic amount is 0 to 25 percent');

-- ===== create_org =====
insert into auth.users (id, aud, role, email) values ('00000000-0000-4000-8000-000000000032', 'authenticated', 'authenticated', 'p-new-owner@example.test');
select is((select string_agg(pg_get_function_arguments(p.oid), ' / ') from pg_catalog.pg_proc as p where p.pronamespace = 'private'::regnamespace and p.proname = 'create_org'), 'p_name text, p_slug text, p_kind org_kind, p_owner_user_id uuid, p_display_name text, p_request_id uuid, p_fiduciary_legal_name text DEFAULT NULL::text, p_grievance_contact text DEFAULT NULL::text, p_support_email text DEFAULT NULL::text, p_support_whatsapp text DEFAULT NULL::text', 'create_org: one function, the four new parameters last and optional');
select is(pg_temp.a('op', 'select private.create_org(''Org N'', ''org-n-test'', ''customer'', ''00000000-0000-4000-8000-000000000032'', ''Persona New'', gen_random_uuid())'), 'OK 1', 'create_org: today''s call (scripts/ops/lib.mjs) still works');
select is((select p.fiduciary_legal_name || '|' || p.version from public.org_policies as p join public.orgs as o on o.id = p.org_id where o.slug = 'org-n-test'), 'Org N|1', 'create_org: and leaves the seeded policy');
select is(pg_temp.a('op', 'select private.create_org(''Org M'', ''org-m-test'', ''customer'', ''00000000-0000-4000-8000-000000000032'', ''Persona New'', gen_random_uuid(), p_fiduciary_legal_name => ''Org M Pvt. Ltd.'', p_grievance_contact => ''grievance@example.test'')'), 'OK 1', 'create_org: with a legal name and a contact');
select is((select p.fiduciary_legal_name || '|' || p.grievance_contact || '|' || coalesce(p.support_email, '-') || '|' || p.version from public.org_policies as p join public.orgs as o on o.id = p.org_id where o.slug = 'org-m-test'), 'Org M Pvt. Ltd.|grievance@example.test|-|2', 'create_org: they are the next version of the policy');
select is((select count(*)::int from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_worker', 'trace_candidate']) as r cross join pg_catalog.pg_proc as p where p.pronamespace = 'private'::regnamespace and p.proname in ('create_org', 'seed_org', 'org_policies_guard', 'org_policies_history', 'org_policy_versions_append_only', 'test_versions_ruleset_seed') and has_function_privilege(r, p.oid, 'EXECUTE')), 0, 'EXECUTE: nobody but the owner');
select is((select string_agg(left(pg_temp.a('admin', format('update public.org_policies set fiduciary_legal_name = %L where org_id = %L', v, pg_temp.id('A'))), 5), ' ') from unnest(array[E'\u3164', E'\u2060', E'Ac\u00adme', E'\u2800', '***', 'Acme' || repeat(E'\u0301', 6), E'Acme\U000e0041']) as v), '23514 23514 23514 23514 23514 23514 23514', 'B-31: a name nobody can see, invisible characters and stacked marks are refused');
select is(pg_temp.a('admin', format('update public.org_policies set fiduciary_legal_name = %L where org_id = %L', E'\u0905\u0924\u0941\u0932\u094d\u092f \u0915\u094d\u200d\u0937 \u0932\u093f\u092e\u093f\u091f\u0947\u0921 & Soci\u0301t\u00e9 24x7', pg_temp.id('A'))) || ' ' || pg_temp.a('admin', format('update public.org_policies set fiduciary_legal_name = ''Org A (India) Pvt. Ltd.'' where org_id = %L', pg_temp.id('A'))), 'OK 1 OK 1', 'B-31: Hindi with a joiner, accents and signs stay allowed');
select * from finish();
rollback;
