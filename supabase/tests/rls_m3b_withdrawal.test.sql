-- rls_m3b_withdrawal (spec specs/m3b-candidate-experience.md §12 row rls_m3b_withdrawal; B-27, W0-3; §3.6; §5.2 consents, invitations, withdrawal_requests; I-M3b-1, I-M3b-8; AT-M3b-23, AT-M3b-36). Synthetic data.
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
-- This file reads both notices, so its first tests pin version 1, as every test made before M3b does.
select pg_temp.pin2(false);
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
select plan(120);
select pg_temp.pooltv('ta', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.pooltv('tb', pg_temp.id('B'), pg_temp.id('BW'));
select pg_temp.pin2(true);
select pg_temp.pooltv('t2', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.pin2(false);
select pg_temp.cready('l' || n, 'ta') from generate_series(1, 6) as n;
select pg_temp.cready('n1', 'ta', false);
select pg_temp.cready('b1', 'tb');
select pg_temp.started('s' || n, 'ta') from generate_series(1, 7) as n;
select pg_temp.drive('ds', 'ta', 'scheduled');
select pg_temp.slot('s_near', 'ds', 0.5, 1);
update public.drives set status = 'scheduled' where id = pg_temp.id('ds');
select pg_temp.cand('c1', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.dinv('d1', 'ds', 's_near', 'c1');
select pg_temp.agree('d1');

-- ===== The granted consent (W0-3, SEC-8, DB-3) =====
select is((select string_agg(distinct concat_ws('|', c.renderer, c.org_policies_version, c.language), ' ') from public.consents as c where c.org_id = pg_temp.id('A')), 'notice-v1|1|en', 'W0-3: every consent, by the candidate or by the api, records the renderer and the policy version');
select pg_temp.cready('e1', 'ta', false);
select is((select string_agg(distinct pg_temp.d('e1', pg_temp.csql('e1', o)), ' ; ') from unnest(array['{"org_policies_version": 1}', '{"renderer": "notice-v1"}']::jsonb[]) as o), '42501 TRACE_GUARD: the policy version and the renderer are set by the database', 'W0-3: a caller that supplies either is refused');
select matches(pg_temp.c('e1', pg_temp.csql('e1', '{"renderer": "notice-v1"}')), '^42501 permission denied', 'W0-3: and holds no grant on them');
select is(pg_temp.c('e1', pg_temp.csql('e1', '{"language": "hi"}')), '23514 TRACE_GUARD: the consent is in the language of its notice', 'DB-3: v1 is English only');
select is(pg_temp.c('e1', pg_temp.csql('e1', jsonb_build_object('notice_version_id', (select id from public.notice_versions where org_id = pg_temp.id('A') and version = 2 and language = 'en')))), '42501 TRACE_GUARD: consent uses the pinned notice of the test version', 'DB-3: not another version than the pinned one');
select pg_temp.cready(k, 't2', false) from unnest(array['h1', 'h2', 'h3']) as k;
select is(pg_temp.c('h1', pg_temp.csql('h1')), '42501 TRACE_GUARD: the notice needs a grievance contact', 'E25: no consent to notice v2 while the org has no grievance contact');
update public.org_policies set grievance_contact = 'grievance@example.test' where org_id = pg_temp.id('A');
select is(pg_temp.c('h1', pg_temp.csql('h1')) || ' ' || pg_temp.c('h2', pg_temp.csql('h2', pg_temp.notice('h2', 'hi'))), 'OK 1 OK 1', 'DB-3: notice v2 in English, and in Hindi');
select is((select string_agg(concat_ws('|', c.language, c.renderer, c.org_policies_version), ' ' order by c.language) from public.consents as c where c.invitation_id in (pg_temp.id('h1'), pg_temp.id('h2'))), 'en|notice-v2|2 hi|notice-v2|2', 'SEC-8: with the policy version it was rendered from');
select is(pg_temp.c('h3', pg_temp.csql('h3', pg_temp.notice('h3', 'hi') || '{"language": "en"}')) || ' ; ' || pg_temp.c('h3', pg_temp.csql('h3', pg_temp.notice('h3', 'en') || '{"language": "hi"}')), '23514 TRACE_GUARD: the consent is in the language of its notice ; 23514 TRACE_GUARD: the consent is in the language of its notice', 'DB-3: the language is the notice''s');
select matches(pg_temp.try('update public.org_policy_versions set version = 7'), '^42501', 'SEC-8: the version a consent names is never rewritten');

-- ===== Boundary =====
select is(pg_temp.policies('public.withdrawal_requests') || ' ' || (select relrowsecurity from pg_catalog.pg_class where oid = 'public.withdrawal_requests'::regclass), 'withdrawal_requests_insert_candidate:a:trace_candidate withdrawal_requests_insert_worker:a:trace_worker withdrawal_requests_select_candidate:r:trace_candidate withdrawal_requests_select_staff:r:authenticated withdrawal_requests_select_worker:r:trace_worker true', 'RLS on, one policy per role and operation');
select is((select string_agg(r || ' ' || pg_temp.privs('public.withdrawal_requests', r), ' / ' order by r) from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker', 'trace_candidate', 'trace_candidate_gateway', 'trace_authoring_worker', 'trace_admin_worker']) as r), 'authenticated SELECT(id,invitation_id,org_id,requested_at,stage,status,workspace_id) / trace_candidate INSERT(id,invitation_id,org_id) SELECT(id,invitation_id,org_id,requested_at,stage,status) / trace_worker INSERT(id,invitation_id,org_id,requested_at) SELECT(id,invitation_id,org_id,requested_at,stage,status)', 'grants: nobody names the stage, and nobody updates or deletes');
select is((select string_agg(tgname || ':' || tgenabled::text, ' ' order by tgname) from pg_catalog.pg_trigger where not tgisinternal and tgrelid = 'public.withdrawal_requests'::regclass), 'withdrawal_requests_apply:A withdrawal_requests_guard:A withdrawal_requests_no_truncate:A', 'triggers: ENABLE ALWAYS');
select is((select string_agg(a.attname, ',' order by a.attname) from pg_catalog.pg_attribute as a where a.attrelid = 'public.consents'::regclass and a.attnum > 0 and not a.attisdropped and has_column_privilege('trace_worker', a.attrelid, a.attnum, 'INSERT')), 'event,invitation_id,org_id', 'grants: the mirror may insert a withdrawal, never a hash, a notice or a language');

-- ===== Lobby stage (candidate, before the start) =====
select matches(pg_temp.c('l1', pg_temp.wcons('l1'), 'session'), '^42501', 'withdraw: not with a session token (the test ends in the SessionDO)');
select is((select string_agg(distinct pg_temp.d('l1', s, 'lobby', o), ' ; ' order by pg_temp.d('l1', s, 'lobby', o)) from unnest(array['{"typ": "session"}', '{"typ": null}', '{"typ": "x"}', '{"org_id": null}', '{"invitation_id": null}', '{"candidate_id": null}']::jsonb[]) as o cross join unnest(array[pg_temp.wcons('l1'), pg_temp.wreq('l1')]) as s), '42501 TRACE_GUARD: consent is outside the claims ; 42501 TRACE_GUARD: the invitation is outside the claims', 'withdraw: no other typ, no NULL or malformed claims');
select is(pg_temp.d('l2', pg_temp.wcons('l1')) || ' ; ' || pg_temp.d('b1', pg_temp.wreq('l1'), 'portal'), '42501 TRACE_GUARD: consent is outside the claims ; 42501 TRACE_GUARD: the invitation is outside the claims', 'withdraw: not for another candidate, nor across orgs');
select is(pg_temp.c('n1', pg_temp.wcons('n1')) || ' ; ' || pg_temp.c('n1', pg_temp.wreq('n1')), '23514 TRACE_GUARD: a withdrawal needs a granted consent ; 23514 TRACE_GUARD: a withdrawal needs a granted consent', 'I-M3b-8: there is nothing to withdraw before the consent');
select is((select string_agg(distinct pg_temp.d('l1', pg_temp.wcons('l1', o)), ' ; ') from unnest(array[jsonb_build_object('rendered_sha256', repeat('e', 64)), jsonb_build_object('notice_version_id', gen_random_uuid()), jsonb_build_object('ruleset_version_id', gen_random_uuid()), jsonb_build_object('test_version_id', gen_random_uuid()), '{"language": "en"}', '{"renderer": "notice-v1"}', '{"org_policies_version": 1}', jsonb_build_object('workspace_id', gen_random_uuid())]) as o), '42501 TRACE_GUARD: a withdrawal copies the consent it ends', 'I-M3b-8: every supplied copy is refused');
select is((select string_agg(distinct pg_temp.d('l1', pg_temp.wreq('l1', o)), ' ; ') from unnest(array['{"stage": "after_end"}', '{"requested_at": "2026-01-01"}', '{"status": "done"}', jsonb_build_object('session_id', gen_random_uuid()), jsonb_build_object('candidate_id', gen_random_uuid()), jsonb_build_object('workspace_id', gen_random_uuid())]::jsonb[]) as o), '42501 TRACE_GUARD: the stage, scope and state of a withdrawal are set by the database', '§3.6: the stage comes from the rows, never from the caller');
select is(pg_temp.c('l1', pg_temp.wcons('l1')) || ' ; ' || pg_temp.c('l1', pg_temp.wcons('l1'), 'portal') || ' ; ' || pg_temp.c('s3', pg_temp.wcons('s3'), 'portal'), '42501 TRACE_GUARD: the withdrawal is requested first ; 42501 TRACE_GUARD: the withdrawal is requested first ; 42501 TRACE_GUARD: the withdrawal is requested first', 'W0-24: a withdrawn consent without a request would stop nothing: refused, before and after the start');
select is(pg_temp.c('l1', pg_temp.wreq('l1')) || ' ' || pg_temp.c('l1', pg_temp.wcons('l1')), 'OK 1 OK 1', 'lobby: the candidate withdraws');
select is((select concat_ws('|', w.stage, w.status, w.requested_at = now(), w.session_id = i.session_id, w.candidate_id = i.candidate_id, w.workspace_id = i.workspace_id, i.status) from public.withdrawal_requests as w join public.invitations as i on i.id = w.invitation_id where i.id = pg_temp.id('l1')), 'lobby|recorded|t|t|t|t|withdrawn', 'lobby: the request, and the invitation is withdrawn');
select is((select concat_ws('|', w.notice_version_id = g.notice_version_id, w.ruleset_version_id = g.ruleset_version_id, w.test_version_id = g.test_version_id, w.rendered_sha256 = g.rendered_sha256, w.language = g.language, w.renderer = g.renderer, w.org_policies_version = g.org_policies_version, w.occurred_at = now()) from public.consents as w join public.consents as g on g.invitation_id = w.invitation_id and g.event = 'granted' where w.event = 'withdrawn' and w.invitation_id = pg_temp.id('l1')), 't|t|t|t|t|t|t|t', 'I-M3b-8: the withdrawn row copies the consent it ends');
select is(pg_temp.c('l1', pg_temp.wcons('l1')) || ' ' || pg_temp.c('l1', pg_temp.wreq('l1'), 'portal') || ' ' || pg_temp.c('l1', pg_temp.csql('l1')), 'OK 0 OK 0 OK 0', 'withdraw: a repeated call is a no-op, and no consent comes back');
select is((select string_agg(action || ':' || actor_kind || ':' || (candidate_id is not null), ' ' order by action) from public.audit_log where action in ('consent.withdrawn', 'withdrawal.recorded') and details ->> 'invitation_id' = pg_temp.id('l1')::text), 'consent.withdrawn:candidate:true withdrawal.recorded:candidate:true', 'audit: both, as the candidate');
select is((select string_agg(distinct pg_temp.d('l1', s), ' ; ') from unnest(array[format('update public.invitations set status = ''otp_verified'' where id = %L', pg_temp.id('l1')), format('update public.invitations set session_id = null where id = %L', pg_temp.id('l1'))]) as s) || ' ; ' || pg_temp.a('trace_api', format('update public.invitations set status = ''started'', started_at = now() where id = %L', pg_temp.id('l1'))) || ' ; ' || pg_temp.a('owner', format('update public.invitations set status = ''revoked'' where id = %L', pg_temp.id('l1'))), '42501 TRACE_GUARD: the invitation is in a terminal state ; 42501 TRACE_GUARD: the invitation is in a terminal state ; OK 0', 'I-M3b-1: withdrawn is terminal for the candidate, the api and the org');
select is(pg_temp.c('l1', pg_temp.decl('l1')) || ' ; ' || pg_temp.c('l1', pg_temp.xt('l1', 50, 'ask')), '42501 TRACE_GUARD: the invitation is not ready for this answer ; 42501 TRACE_GUARD: the invitation is not ready for this answer', 'withdraw: nothing else is declared afterwards');
insert into pg_temp.ids select 'l1_sid', session_id from public.invitations where id = pg_temp.id('l1');
insert into pg_temp.ids select 'l1_consent', id from public.consents where invitation_id = pg_temp.id('l1') and event = 'granted';
select is(pg_temp.sins('l1', '{"started_at": "2026-12-22 08:00:00+00", "server_deadline_at": "2026-12-22 08:30:00+00"}'), '42501 TRACE_GUARD: a withdrawn invitation takes no other session', 'withdraw: no session for a withdrawn invitation');
select is(pg_temp.c('l2', pg_temp.wreq('l2'), 'portal') || ' ' || pg_temp.opv(format('select stage || i.status from public.withdrawal_requests as w join public.invitations as i on i.id = w.invitation_id where i.id = %L', pg_temp.id('l2'))), 'OK 1 lobbywithdrawn', '§3.6: a status token on an invitation that never started is the lobby stage too');
-- l3: expired after the consent; l4: its link has ended but nothing marked it expired.
alter table public.invitations disable trigger invitations_guard;
update public.invitations set status = 'expired' where id = pg_temp.id('l3');
update public.invitations set created_at = now() - interval '9 days', expires_at = now() - interval '1 day' where id = pg_temp.id('l4');
alter table public.invitations enable always trigger invitations_guard;
select is(pg_temp.c('l3', pg_temp.wreq('l3'), 'portal') || ' ' || pg_temp.c('l3', pg_temp.wcons('l3'), 'portal') || ' ' || pg_temp.opv(format('select stage || i.status from public.withdrawal_requests as w join public.invitations as i on i.id = w.invitation_id where i.id = %L', pg_temp.id('l3'))), 'OK 1 OK 1 lobbyexpired', 'DPDP s.6: an expired invitation can still withdraw, and stays expired');
select is(pg_temp.c('l4', pg_temp.wreq('l4')) || ' ' || pg_temp.c('l4', pg_temp.wcons('l4')) || ' ' || pg_temp.opv(format('select status::text from public.invitations where id = %L', pg_temp.id('l4'))), 'OK 1 OK 1 withdrawn', 'DPDP s.6: no expiry or window limit');
select is(pg_temp.d('l5', format('update public.invitations set status = ''withdrawn'' where id = %L', pg_temp.id('l5'))) || ' ; ' || left(pg_temp.c('l5', 'update public.invitations set status = ''withdrawn'''), 23), '42501 TRACE_GUARD: the invitation is not ready for this answer ; 42501 permission denied', '§5.2: the status moves only behind a recorded request');
select is(pg_temp.dtry(format('update public.invitations set status = ''withdrawn'' where id = %L', pg_temp.id('l5'))) || ' ; ' || pg_temp.a('trace_api', format('update public.invitations set status = ''withdrawn'' where id = %L', pg_temp.id('l5'))) || ' ; ' || pg_temp.a('owner', format('update public.invitations set status = ''withdrawn'' where id = %L', pg_temp.id('l6'))) || ' ; ' || pg_temp.mw('l5', format('update public.invitations set status = ''withdrawn'' where id = %L', pg_temp.id('l5'))), '42501 TRACE_GUARD: this role cannot change an invitation ; 42501 TRACE_GUARD: the api cannot set this invitation status ; OK 0 ; 42501 TRACE_GUARD: the mirror may only set submitted', 'rule 2: no other role withdraws for the candidate');

-- The same person, the same test, without a drive: a withdrawn invitation does not count as the live one.
insert into public.invitations (org_id, test_id, test_version_id, contact_email, link_token_hash, adult_confirmed_by_inviter, expires_at)
  select org_id, test_id, test_version_id, contact_email, pg_temp.h('l-again'), true, now() + interval '1 day' from public.invitations where id = pg_temp.id('l1');
select is((select count(*) || '|' || count(*) filter (where status = 'withdrawn') from public.invitations where contact_email = (select contact_email from public.invitations where id = pg_temp.id('l1'))), '2|1', 'a person who withdrew may be invited to the test again');
select matches(pg_temp.a('op', format('insert into public.invitations (org_id, test_id, test_version_id, contact_email, link_token_hash, adult_confirmed_by_inviter, expires_at) select org_id, test_id, test_version_id, contact_email, pg_temp.h(''l-twice''), true, now() + interval ''1 day'' from public.invitations where id = %L', pg_temp.id('l1'))), '^23505', 'and still has one live invitation at most');

-- W0-27: revoked after the consent (v1 with a lobby token, v2 with a portal token) or before it (v3); v4 is blocked (rule 9).
select pg_temp.cready('v' || n, 'ta', n <> 3) from generate_series(1, 3) as n;
select pg_temp.d1inv('v4', 'ta');
select pg_temp.otp('v4');
select pg_temp.cage('v4', false);
alter table public.invitations disable trigger invitations_guard;
update public.invitations set status = 'revoked' where id in (pg_temp.id('v1'), pg_temp.id('v2'), pg_temp.id('v3'));
alter table public.invitations enable always trigger invitations_guard;
select is((select string_agg(distinct pg_temp.d('v1', s, t, o), ' ; ' order by pg_temp.d('v1', s, t, o)) from (values ('session', '{}'::jsonb), ('lobby', '{"typ": null}'), ('lobby', '{"typ": "x"}'), ('portal', '{"org_id": null}'), ('portal', '{"invitation_id": null}'), ('portal', '{"candidate_id": null}'), ('portal', '{"candidate_id": "x"}')) as x(t, o) cross join unnest(array[pg_temp.wcons('v1'), pg_temp.wreq('v1')]) as s), '42501 TRACE_GUARD: consent is outside the claims ; 42501 TRACE_GUARD: the invitation is outside the claims', 'W0-27: a revoked invitation is withdrawn under its own lobby or portal claims only');
select is(pg_temp.d('v2', pg_temp.wreq('v1'), 'portal') || ' ; ' || pg_temp.d('b1', pg_temp.wreq('v1'), 'portal'), '42501 TRACE_GUARD: the invitation is outside the claims ; 42501 TRACE_GUARD: the invitation is outside the claims', 'W0-27: not for another candidate, nor across orgs');
create function pg_temp.wst(p_key text) returns text language sql volatile as $f$
  select concat_ws('|', w.stage, w.status, i.status, (select count(*) from public.consents as c where c.invitation_id = i.id and c.event = 'withdrawn'))
  from public.withdrawal_requests as w join public.invitations as i on i.id = w.invitation_id where i.id = pg_temp.id(p_key)
$f$;
select is(pg_temp.c('v1', pg_temp.wreq('v1')) || ' ' || pg_temp.c('v1', pg_temp.wcons('v1')) || ' ' || pg_temp.wst('v1'), 'OK 1 OK 1 lobby|recorded|revoked|1', 'W0-27: with a lobby token: stage lobby, and the invitation stays revoked');
select is(pg_temp.c('v2', pg_temp.wreq('v2'), 'portal') || ' ' || pg_temp.c('v2', pg_temp.wcons('v2'), 'portal') || ' ' || pg_temp.wst('v2'), 'OK 1 OK 1 lobby|recorded|revoked|1', 'W0-27: and with a portal token');
select is((select string_agg(pg_temp.c(k, pg_temp.wreq(k), 'portal'), ' ; ') from unnest(array['v3', 'v4']) as k), '23514 TRACE_GUARD: a withdrawal needs a granted consent ; 23514 TRACE_GUARD: a withdrawal needs a granted consent', 'W0-27: there is nothing to withdraw without a consent, and never for a blocked invitation');

-- A drive invitation: its seat, its messages and a new invitation (DB-6, DB-22).
select is((select booked from public.slots where id = pg_temp.id('s_near')) || '|' || (select count(*) from public.outbound_messages where invitation_id = pg_temp.id('d1') and status = 'planned'), '1|1', 'drive: one seat taken, one message planned');
select pg_temp.ask('d1', 50);
select is(pg_temp.c('d1', pg_temp.wreq('d1')) || ' ' || pg_temp.c('d1', pg_temp.wcons('d1')), 'OK 1 OK 1', 'drive: the candidate withdraws');
select is((select booked from public.slots where id = pg_temp.id('s_near')) || '|' || (select string_agg(distinct status, ' ') from public.outbound_messages where invitation_id = pg_temp.id('d1')), '0|cancelled', 'DB-6: the seat is free again and nothing planned is sent');
select is(pg_temp.a('owner', format('update public.extra_time_requests set status = ''approved'' where id = %L', pg_temp.rid('d1'))) || ' ' || pg_temp.opv('select count(*)::text from public.outbound_messages where purpose = ''extra_time'''), 'OK 1 0', '§3.5: a decision about a withdrawn invitation sends no message');
select isnt(pg_temp.dinv('d2', 'ds', 's_near', 'c1'), null, 'DB-22: the same person may be invited to the drive again');
select pg_temp.agree('d2');
select pg_temp.ask('d2', 50);
select is(pg_temp.c('d2', pg_temp.wreq('d2')), 'OK 1', 'drive: withdrawn while a request is pending');
select pg_temp.older('d2', interval '48 hours');
update auth.users set email_confirmed_at = now();
select is(pg_temp.rem() || ' ' || pg_temp.opv(format('select (reminded_at is null)::text from public.extra_time_requests where id = %L', pg_temp.rid('d2'))) || ' ' || pg_temp.sla() || ' ' || split_part(pg_temp.xr('d2'), '|', 1) || ' ' || pg_temp.opv('select count(*)::text from public.outbound_messages where purpose = ''extra_time'''), 'none true 1 expired 0', '§3.5: no reminder for it; the job still closes it, without a message');

-- ===== In the test (the mirror) =====
select is(pg_temp.c('s1', pg_temp.wreq('s1')) || ' ; ' || pg_temp.mw('s1', pg_temp.wreq('s1')) || ' ; ' || pg_temp.mw('s1', pg_temp.wcons('s1')), '42501 TRACE_GUARD: no withdrawal at this stage ; 42501 TRACE_GUARD: no withdrawal at this stage ; 42501 TRACE_GUARD: the withdrawal is requested first', 'in_test: a lobby token cannot, nor the mirror without a session row');
select is(pg_temp.sins('s1') || ' ' || pg_temp.mw('s1', pg_temp.wreq('s1')) || ' ; ' || pg_temp.mw('s1', pg_temp.wcons('s1')), 'OK 1 42501 TRACE_GUARD: no withdrawal at this stage ; 42501 TRACE_GUARD: the withdrawal is requested first', 'in_test: nor while the session runs');
select is(pg_temp.mw('s1', format('update public.invitations set status = ''withdrawn'' where id = %L', pg_temp.id('s1'))), '42501 TRACE_GUARD: the mirror may only set submitted', 'in_test: nor close the invitation');
select is(pg_temp.wd('s1') || ' ' || pg_temp.mw('s1', pg_temp.wcons('s1')), 'OK 1 42501 TRACE_GUARD: the withdrawal is requested first', 'W0-24: the mirror too, also when the session row is withdrawn');
select is(pg_temp.mw('s1', format('update public.invitations set status = ''withdrawn'' where id = %L', pg_temp.id('s1'))) || ' ' || pg_temp.mw('s1', pg_temp.wreq('s1')) || ' ' || pg_temp.mw('s1', pg_temp.wcons('s1')), 'OK 1 OK 1 OK 1', 'in_test: with the withdrawn session row the mirror records all three');
select is((select concat_ws('|', w.stage, i.status, w.requested_at = s.withdrawn_at, w.session_id = s.id) from public.withdrawal_requests as w join public.invitations as i on i.id = w.invitation_id join public.sessions as s on s.invitation_id = i.id where i.id = pg_temp.id('s1')), 'in_test|withdrawn|t|t', 'in_test: the stage and the DO''s time come from the session row');
select is(pg_temp.mw('s1', pg_temp.wcons('s1')) || ' ' || pg_temp.mw('s1', pg_temp.wreq('s1') || ' on conflict do nothing') || ' ' || pg_temp.mw('s1', pg_temp.wreq('s1') || ' on conflict (org_id, invitation_id) do nothing'), 'OK 0 OK 0 OK 0', 'in_test: a replayed mirror is a no-op');
select is(pg_temp.mw('s2', format('insert into public.consents (org_id, invitation_id, event) values (%L, %L, ''granted'')', pg_temp.id('A'), pg_temp.id('s2'))) || ' ; ' || pg_temp.mw('b1', pg_temp.wcons('s1')), '42501 TRACE_GUARD: the mirror records only a withdrawal in its org ; 42501 TRACE_GUARD: the mirror records only a withdrawal in its org', 'in_test: the mirror grants nothing, and only in its org');
select is(pg_temp.mw('b1', pg_temp.wreq('s2')), '42501 TRACE_GUARD: not the job org', 'in_test: a request only in its org');
-- s7: sessionStarted never reached Postgres, so the invitation is still otp_verified (DB2-7).
alter table public.invitations disable trigger invitations_guard;
update public.invitations set status = 'otp_verified' where id = pg_temp.id('s7');
alter table public.invitations enable always trigger invitations_guard;
select is(pg_temp.sins('s7') || ' ' || pg_temp.wd('s7') || ' ' || pg_temp.mw('s7', format('update public.invitations set status = ''withdrawn'' where id = %L', pg_temp.id('s7'))), 'OK 1 OK 1 OK 1', 'DB2-7: also from otp_verified, when the start was lost');

-- ===== After the end =====
select is(pg_temp.sins('s3', '{"state": "submitted", "submit_kind": "candidate", "submitted_at": "2026-10-14 10:20:00+00"}') || ' ' || pg_temp.sins('s4', '{"state": "suspended_awaiting_reschedule", "suspended_at": "2026-10-14 10:20:00+00"}') || ' ' || pg_temp.sins('s5') || ' ' || pg_temp.sins('s6', '{"state": "auto_submitted", "submit_kind": "deadline", "submitted_at": "2026-10-14 10:30:00+00"}') || ' ' || pg_temp.mw('s3', format('update public.invitations set status = ''submitted'' where id = %L', pg_temp.id('s3'))), 'OK 1 OK 1 OK 1 OK 1 OK 1', 'after_end fixtures: submitted, suspended, still settling, submitted at the deadline');
select is((select string_agg(pg_temp.c(k, pg_temp.wreq(k)), ' ; ') from unnest(array['s3', 's4', 's5']) as k), '42501 TRACE_GUARD: no withdrawal at this stage ; 42501 TRACE_GUARD: no withdrawal at this stage ; 42501 TRACE_GUARD: no withdrawal at this stage', 'after_end: not with a lobby token');
select is((select string_agg(pg_temp.c(k, pg_temp.wreq(k), 'portal') || pg_temp.c(k, pg_temp.wcons(k), 'portal'), ' ') from unnest(array['s3', 's4', 's5']) as k), 'OK 1OK 1 OK 1OK 1 OK 1OK 1', 'after_end: with a portal token, also while Postgres still shows the session in progress');
select is((select string_agg(concat_ws('|', w.stage, i.status, s.state), ' ' order by s.state) from public.withdrawal_requests as w join public.invitations as i on i.id = w.invitation_id join public.sessions as s on s.invitation_id = i.id where i.id in (pg_temp.id('s3'), pg_temp.id('s4'), pg_temp.id('s5'))), 'after_end|started|in_progress after_end|submitted|submitted after_end|started|suspended_awaiting_reschedule', '§3.6: neither the invitation nor the session changes: the request is the marker');
select is(pg_temp.mw('s6', pg_temp.wcons('s6')) || ' ; ' || pg_temp.mw('s6', pg_temp.wreq('s6', '{"requested_at": "2026-10-14 10:31:00+00"}')) || ' ' || pg_temp.mw('s6', pg_temp.wcons('s6')), '42501 TRACE_GUARD: the withdrawal is requested first ; OK 1 OK 1', 'SR3-3: from the final mirror: the request first, then the consent');
select is((select stage || '|' || (requested_at = '2026-10-14 10:31:00+00') from public.withdrawal_requests where invitation_id = pg_temp.id('s6')), 'after_end|true', 'after_end: with the DO''s time');
select is(pg_temp.mw('s2', pg_temp.wreq('s2')), '42501 TRACE_GUARD: no withdrawal at this stage', 'after_end: not without a session row');
select is(pg_temp.c('s2', pg_temp.wreq('s2', '{}'), 'portal') || ' ' || pg_temp.opv(format('select stage from public.withdrawal_requests where invitation_id = %L', pg_temp.id('s2'))), 'OK 1 after_end', 'after_end: started_at is enough when the mirror has not arrived');

-- ===== Reads and every other write =====
select is(pg_temp.each(array['owner', 'admin', 'recruiter', 'ws_recruiter', 'reviewer', 'hm', 'cv', 'staff', 'outsider', 'b_admin', 'admin_aal1', 'trace_api', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker', 'trace_candidate', 'service_role', 'anon'], 'select invitation_id, stage, status, requested_at from public.withdrawal_requests'), 'owner:OK 14 admin:OK 14 recruiter:OK 14 ws_recruiter:OK 0 reviewer:OK 0 hm:OK 0 cv:OK 0 staff:OK 0 outsider:OK 0 b_admin:OK 0 admin_aal1:OK 0 trace_api:denied trace_quality_worker:denied trace_integrity_worker:denied trace_messaging_worker:denied trace_candidate:OK 0 service_role:denied anon:denied', 'S: owners, admins and recruiters of the workspace');
select is((select string_agg(pg_temp.c('l1', 'select id, org_id, invitation_id, stage, status, requested_at from public.withdrawal_requests', t), ' ') from unnest(array['lobby', 'session', 'portal']) as t) || ' ' || pg_temp.c('l5', 'select id from public.withdrawal_requests') || ' ' || pg_temp.c('l1', 'select id from public.withdrawal_requests', 'lobby', '{"typ": null}') || ' ' || pg_temp.c('l1', 'select id from public.withdrawal_requests', 'lobby', '{"org_id": "x"}'), 'OK 1 OK 1 OK 1 OK 0 OK 0 OK 0', 'S: the candidate reads its own');
select is(pg_temp.a('trace_worker', 'select id from public.withdrawal_requests') || ' ' || pg_temp.mw('b1', 'select id from public.withdrawal_requests'), 'OK 14 OK 0', 'S: the mirror, its own org''s');
select is(pg_temp.each(array['owner', 'recruiter', 'trace_api', 'service_role'], pg_temp.wreq('l5')) || ' ' || pg_temp.each(array['owner', 'trace_candidate', 'trace_worker'], 'update public.withdrawal_requests set status = ''done''') || ' ' || pg_temp.each(array['owner', 'trace_candidate', 'trace_worker'], 'delete from public.withdrawal_requests'), 'owner:denied recruiter:denied trace_api:denied service_role:denied owner:denied trace_candidate:denied trace_worker:denied owner:denied trace_candidate:denied trace_worker:denied', 'I, U, D: nobody else');
select is((select string_agg(distinct pg_temp.a('op', s), ' ; ' order by pg_temp.a('op', s)) from unnest(array[pg_temp.wreq('l5'), 'update public.withdrawal_requests set status = ''done''', 'delete from public.withdrawal_requests', 'truncate public.withdrawal_requests']) as s), '42501 TRACE_GUARD: a withdrawal is recorded once and kept ; 42501 TRACE_GUARD: only the candidate withdraws', 'I, U, D: nor the operator');
select is((select string_agg(distinct left(pg_temp.a(w, pg_temp.wcons('l5')), 23), ' ; ' order by left(pg_temp.a(w, pg_temp.wcons('l5')), 23)) from unnest(array['owner', 'service_role', 'trace_api', 'trace_quality_worker', 'op']) as w), '42501 permission denied ; 42501 TRACE_GUARD: cons', 'consents: nobody else records a withdrawal (trace_api has no INSERT since B-30)');

-- ===== A withdrawal stops messages and reminders at every stage (W0-24) =====
-- dz: a drive with a slot in 48 hours, so each invitation has an invite and two reminders planned. w1: the start was lost, its
-- session is submitted while the invitation still says otp_verified; w2 expired; w3 revoked; w4 withdraws in the test, through
-- the mirror; w5 submitted.
select pg_temp.drive('dz', 'ta', 'scheduled');
select pg_temp.slot('sz', 'dz', 48, 9);
update public.drives set status = 'scheduled' where id = pg_temp.id('dz');
select pg_temp.cand('cz' || n, pg_temp.id('A'), pg_temp.id('A1')) from generate_series(1, 5) as n;
select pg_temp.dinv('w' || n, 'dz', 'sz', 'cz' || n) from generate_series(1, 5) as n;
select pg_temp.agree('w' || n) from generate_series(1, 5) as n;
select pg_temp.ask('w' || n, 50) from generate_series(1, 3) as n;
insert into pg_temp.ids select 'w' || n || '_sid', i.session_id from generate_series(1, 5) as n join public.invitations as i on i.id = pg_temp.id('w' || n);
insert into pg_temp.ids select 'w' || n || '_consent', c.id from generate_series(1, 5) as n join public.consents as c on c.invitation_id = pg_temp.id('w' || n);
-- planned(key): how many messages are still planned for the invitation.
create function pg_temp.planned(p_key text) returns text language sql volatile as $f$
  select count(*)::text from public.outbound_messages as m where m.invitation_id = pg_temp.id(p_key) and m.status = 'planned'
$f$;
select is((select string_agg(pg_temp.planned('w' || n), ' ') from generate_series(1, 5) as n), '3 3 3 3 3', 'fixture: an invite and two reminders planned for each');
select is(pg_temp.sins('w1', '{"started_at": "2026-10-14 10:00:00+00", "server_deadline_at": "2026-10-14 10:30:00+00", "state": "submitted", "submit_kind": "candidate", "submitted_at": "2026-10-14 10:20:00+00"}'), 'OK 1', 'fixture: w1 has a submitted session');
select is(pg_temp.c('w1', pg_temp.wreq('w1'), 'portal') || ' ' || pg_temp.planned('w1') || ' ' || pg_temp.opv(format('select w.stage || ''|'' || i.status from public.withdrawal_requests as w join public.invitations as i on i.id = w.invitation_id where i.id = %L', pg_temp.id('w1'))), 'OK 1 0 after_end|otp_verified', 'W0-24: after the end, when the start was lost: nothing stays planned, although the invitation looks open');
alter table public.invitations disable trigger invitations_guard;
update public.invitations set reminders_stale = true where id = pg_temp.id('w1');
alter table public.invitations enable always trigger invitations_guard;
select is(pg_temp.av('trace_messaging_worker', 'select private.replan_stale_reminders(10)::text') || ' ' || pg_temp.planned('w1'), '1 0', 'W0-24: the re-plan after a drive change plans nothing for them');
select private.plan_one(i, 'extra_time', gen_random_uuid()::text), private.plan_one(i, 'invite', '7'), private.plan_reminders(i) from public.invitations as i where i.id = pg_temp.id('w1');
select is(pg_temp.planned('w1'), '0', 'W0-24: nor does any other plan');
select is(pg_temp.a('owner', format('update public.extra_time_requests set status = ''denied'' where id = %L', pg_temp.rid('w1'))) || ' ' || pg_temp.planned('w1'), 'OK 1 0', 'W0-24: nor a decision about the request');
-- w2: its reminder was already claimed once when the invitation expired and the candidate withdrew.
select pg_temp.older('w2', interval '25 hours');
select isnt(pg_temp.rem(), 'none', 'fixture: staff are reminded of w2');
update private.extra_time_reminder_sends set available_at = now() where request_id = pg_temp.rid('w2');
alter table public.invitations disable trigger invitations_guard;
update public.invitations set status = 'expired' where id = pg_temp.id('w2');
alter table public.invitations enable always trigger invitations_guard;
select is(pg_temp.c('w2', pg_temp.wreq('w2'), 'portal') || ' ' || pg_temp.rem() || ' ' || pg_temp.opv(format('select bool_and(closed_at is not null)::text from private.extra_time_reminder_sends where request_id = %L', pg_temp.rid('w2'))), 'OK 1 none true', 'W0-24: an expired invitation that withdrew: the open reminders are closed unsent');
-- w3: revoked by the org while the request was pending.
select pg_temp.older('w3', interval '25 hours');
alter table public.invitations disable trigger invitations_guard;
update public.invitations set status = 'revoked' where id = pg_temp.id('w3');
alter table public.invitations enable always trigger invitations_guard;
select is(pg_temp.rem() || ' ' || pg_temp.opv(format('select (reminded_at is null)::text from public.extra_time_requests where id = %L', pg_temp.rid('w3'))), 'none true', 'W0-24: nobody is reminded of a revoked invitation');
insert into private.extra_time_reminder_sends (org_id, request_id, user_id) values (pg_temp.id('A'), pg_temp.rid('w3'), pg_temp.id('owner'));
select is(pg_temp.rem() || ' ' || pg_temp.opv(format('select (closed_at is not null)::text from private.extra_time_reminder_sends where request_id = %L', pg_temp.rid('w3'))), 'none true', 'W0-24: and a reminder that was waiting is closed');
insert into public.outbound_messages (org_id, workspace_id, drive_id, invitation_id, template_id, channel, purpose, idempotency_key, scheduled_for) select m.org_id, m.workspace_id, m.drive_id, m.invitation_id, m.template_id, m.channel, 'reminder', m.invitation_id || ':reminder:9:9', now() from public.outbound_messages as m where m.invitation_id = pg_temp.id('w3') limit 1;
select is(pg_temp.planned('w3') || ' ' || pg_temp.c('w3', pg_temp.wreq('w3'), 'portal') || ' ' || pg_temp.planned('w3') || ' ' || pg_temp.rem(), '1 OK 1 0 none', 'W0-27: its withdrawal cancels whatever is still planned, and staff hear nothing');
-- w5: submitted in the usual way; the reminder that was planned after the start is still there.
select pg_temp.api(pg_temp.id('A'));
update public.invitations set status = 'started', started_at = '2026-10-14 10:00:00+00' where id in (pg_temp.id('w4'), pg_temp.id('w5'));
select pg_temp.op();
select is(pg_temp.sins('w5', '{"state": "submitted", "submit_kind": "candidate", "submitted_at": "2026-10-14 10:20:00+00"}') || ' ' || pg_temp.mw('w5', format('update public.invitations set status = ''submitted'' where id = %L', pg_temp.id('w5'))) || ' ' || pg_temp.planned('w5'), 'OK 1 OK 1 3', 'fixture: w5 submitted, three messages still planned');
-- One of the three is already claimed by the sender when the withdrawal comes (W1-11).
insert into pg_temp.ids select 'w5_msg', m.id from public.outbound_messages as m where m.invitation_id = pg_temp.id('w5') and m.status = 'planned' order by m.id limit 1;
insert into pg_temp.ids values ('w5_claim', gen_random_uuid());
alter table public.outbound_messages disable trigger outbound_messages_guard;
update public.outbound_messages set status = 'queued', claim_id = pg_temp.id('w5_claim') where id = pg_temp.id('w5_msg');
alter table public.outbound_messages enable always trigger outbound_messages_guard;
create function pg_temp.sendable(p_key text) returns text language plpgsql as $f$
declare v text;
begin
  perform pg_temp.w('trace_messaging_worker', pg_temp.id('A'));
  select string_agg(x.invitation_status::text, ' ') into v from private.message_send_context(pg_temp.id('A'), pg_temp.id(p_key || '_msg'), pg_temp.id(p_key || '_claim')) as x;
  perform pg_temp.op();
  return coalesce(v, 'none');
end
$f$;
select is(pg_temp.sendable('w5'), 'submitted', 'fixture: the sender sees the state of w5''s invitation');
select is(pg_temp.mw('w5', pg_temp.wreq('w5')) || ' ' || pg_temp.planned('w5') || ' ' || pg_temp.opv(format('select string_agg(distinct actor_kind::text, '' '') from public.audit_log where action = ''message.cancelled'' and details ->> ''invitation_id'' = %L', pg_temp.id('w5'))), 'OK 1 0 system', 'W0-24: after the end, through the mirror too: they are cancelled, and audited');
select is(pg_temp.sendable('w5') || ' ' || (select status from public.outbound_messages where id = pg_temp.id('w5_msg')) || ' ' || (select status::text from public.invitations where id = pg_temp.id('w5')), 'withdrawn queued submitted', 'W1-11: for a message that was already queued the sender is told withdrawn, though the invitation still says submitted');

-- ===== A lobby withdrawal of a test that was over (F3) =====
-- An outage: neither the start nor the session had reached Postgres when the candidate withdrew on the status page, so the
-- request was derived as lobby. Then the final mirror arrives. o1 submitted, o2 suspended, o3 withdrawn in the test, o4 none.
select pg_temp.cready('o' || n, 'ta') from generate_series(1, 4) as n;
insert into pg_temp.ids select 'o' || n || '_sid', i.session_id from generate_series(1, 4) as n join public.invitations as i on i.id = pg_temp.id('o' || n);
insert into pg_temp.ids select 'o' || n || '_consent', c.id from generate_series(1, 4) as n join public.consents as c on c.invitation_id = pg_temp.id('o' || n);
create temp table ob as select '{"started_at": "2026-10-14 10:00:00+00", "server_deadline_at": "2026-10-14 10:30:00+00"}'::jsonb as t;
create function pg_temp.wr(p_key text) returns text language sql volatile as $f$
  select concat_ws('|', w.stage, w.session_id = i.session_id, w.status, i.status)
  from public.withdrawal_requests as w join public.invitations as i on i.id = w.invitation_id where i.id = pg_temp.id(p_key)
$f$;
select is((select string_agg(pg_temp.c('o' || n, pg_temp.wreq('o' || n), 'portal') || ' ' || pg_temp.wr('o' || n), ' ' order by n) from generate_series(1, 4) as n), 'OK 1 lobby|t|recorded|withdrawn OK 1 lobby|t|recorded|withdrawn OK 1 lobby|t|recorded|withdrawn OK 1 lobby|t|recorded|withdrawn', 'fixture: four lobby withdrawals');
select is(pg_temp.sins('o1', (select t from ob) || '{"state": "submitted", "submit_kind": "candidate", "submitted_at": "2026-10-14 10:20:00+00"}') || ' ' || pg_temp.wr('o1'), 'OK 1 after_end|t|recorded|withdrawn', 'DB-2: the final mirror is stored, and the request says after_end');
select is(pg_temp.sins('o2', (select t from ob) || '{"state": "suspended_awaiting_reschedule", "suspended_at": "2026-10-14 10:20:00+00"}') || ' ' || pg_temp.wr('o2'), 'OK 1 after_end|t|recorded|withdrawn', 'DB-2: a suspended session too');
select is(pg_temp.sins('o3', (select t from ob) || '{"state": "withdrawn", "withdrawn_at": "2026-10-14 10:20:00+00"}') || ' ' || pg_temp.wr('o3'), 'OK 1 in_test|t|recorded|withdrawn', 'DB re-review: a late row that was withdrawn in the test makes it in_test: a test did take place');
-- l3 expired after the consent and then withdrew (above); x1 expired and did not; x2 withdrew and was revoked.
insert into pg_temp.ids select 'l3_sid', i.session_id from public.invitations as i where i.id = pg_temp.id('l3');
insert into pg_temp.ids select 'l3_consent', c.id from public.consents as c where c.invitation_id = pg_temp.id('l3') and c.event = 'granted';
select pg_temp.cready('x' || n, 'ta') from generate_series(1, 2) as n;
insert into pg_temp.ids select 'x' || n || '_sid', i.session_id from generate_series(1, 2) as n join public.invitations as i on i.id = pg_temp.id('x' || n);
insert into pg_temp.ids select 'x' || n || '_consent', c.id from generate_series(1, 2) as n join public.consents as c on c.invitation_id = pg_temp.id('x' || n);
select is(pg_temp.c('x2', pg_temp.wreq('x2'), 'portal'), 'OK 1', 'fixture: x2 withdrew');
alter table public.invitations disable trigger invitations_guard;
update public.invitations set status = 'expired' where id = pg_temp.id('x1');
update public.invitations set status = 'revoked' where id = pg_temp.id('x2');
alter table public.invitations enable always trigger invitations_guard;
create temp table osub as select t || '{"state": "submitted", "submit_kind": "candidate", "submitted_at": "2026-10-14 10:20:00+00"}'::jsonb as s from ob;
select is(pg_temp.sins('l3', (select t from ob)) || ' ; ' || pg_temp.wr('l3'), '42501 TRACE_GUARD: no session for a blocked, expired or revoked invitation ; lobby|t|recorded|expired', 'DB-2: an expired invitation takes no running session, also after a withdrawal');
select is(pg_temp.sins('l3', (select s from osub)) || ' ' || pg_temp.wr('l3'), 'OK 1 after_end|t|recorded|expired', 'DB-2: with a withdrawal it takes the session that had ended, so its files can be found and deleted, and the stage is corrected');
-- W1-11: a missing request is refused at the commit. A test file never commits, so this asks for the check, and undoes the row.
create function pg_temp.late(p_key text, p_over jsonb) returns text language plpgsql as $f$
declare a text; b text;
begin
  begin
    a := pg_temp.sins(p_key, p_over);
    b := pg_temp.dtry('set constraints public.sessions_closed_need_request immediate');
    raise exception 'undo' using errcode = 'P0099';
  exception when sqlstate 'P0099' then
    null;
  end;
  return a || ' ; ' || b;
end
$f$;
select is(pg_temp.late('x1', (select s from osub)), 'OK 1 ; 42501 TRACE_GUARD: no session for a closed invitation without a withdrawal', 'DB-2: not without a withdrawal, as in M3a');
select is(pg_temp.sins('x2', (select t from ob)) || ' ; ' || pg_temp.sins('x2', (select s from osub)) || ' ' || pg_temp.wr('x2'), '42501 TRACE_GUARD: no session for a blocked, expired or revoked invitation ; OK 1 after_end|t|recorded|revoked', 'W0-27: a revoked invitation that was withdrawn takes its ended session too, never a running one');
-- Withdrawn in the test, every earlier message lost, and the invitation closed meanwhile: y1 expired, y2 revoked. The session
-- row comes first and proves the withdrawal; the mirror's request and consent follow. y3 revoked, y4 blocked: no withdrawal.
select pg_temp.cready('y' || n, 'ta') from generate_series(1, 4) as n;
insert into pg_temp.ids select 'y' || n || '_sid', i.session_id from generate_series(1, 4) as n join public.invitations as i on i.id = pg_temp.id('y' || n);
insert into pg_temp.ids select 'y' || n || '_consent', c.id from generate_series(1, 4) as n join public.consents as c on c.invitation_id = pg_temp.id('y' || n);
alter table public.invitations disable trigger invitations_guard;
update public.invitations set status = 'expired' where id = pg_temp.id('y1');
update public.invitations set status = 'revoked' where id in (pg_temp.id('y2'), pg_temp.id('y3'));
update public.invitations set status = 'blocked_age', adult_self_declared = false, age_block_source = 'self_declared' where id = pg_temp.id('y4');
alter table public.invitations enable always trigger invitations_guard;
create temp table owd as select t || '{"state": "withdrawn", "withdrawn_at": "2026-10-14 10:20:00+00"}'::jsonb as s from ob;
select is((select string_agg(pg_temp.sins(k, (select s from owd)) || ' ' || pg_temp.mw(k, pg_temp.wreq(k)) || ' ' || pg_temp.mw(k, pg_temp.wcons(k)) || ' ' || coalesce(pg_temp.wr(k), '-'), ' ' order by k) from unnest(array['y1', 'y2']) as k), 'OK 1 OK 1 OK 1 in_test|t|recorded|expired OK 1 OK 1 OK 1 in_test|t|recorded|revoked', 'DB re-review: a session withdrawn in the test is stored for an expired and a revoked invitation, and its request says in_test');
select is(pg_temp.late('y3', (select s from osub)) || ' ; ' || pg_temp.sins('y3', (select t from ob)) || ' ; ' || pg_temp.sins('y4', (select s from owd)), 'OK 1 ; 42501 TRACE_GUARD: no session for a closed invitation without a withdrawal ; 42501 TRACE_GUARD: no session for a blocked, expired or revoked invitation ; 42501 TRACE_GUARD: no session for a blocked, expired or revoked invitation', 'DB re-review: a revoked one takes no other session without a withdrawal, and a blocked one none at all (rule 9)');
-- W1-11: the candidate withdrew after the end, the first try to record it failed, and the invitation closed meanwhile. The mirror
-- brings the ended session and its request in one transaction, the session first: qz1 expired, qz2 revoked. qz3: no request comes.
select pg_temp.cready('qz' || n, 'ta') from generate_series(1, 3) as n;
insert into pg_temp.ids select 'qz' || n || '_sid', i.session_id from generate_series(1, 3) as n join public.invitations as i on i.id = pg_temp.id('qz' || n);
insert into pg_temp.ids select 'qz' || n || '_consent', c.id from generate_series(1, 3) as n join public.consents as c on c.invitation_id = pg_temp.id('qz' || n);
alter table public.invitations disable trigger invitations_guard;
update public.invitations set status = 'expired' where id in (pg_temp.id('qz1'), pg_temp.id('qz3'));
update public.invitations set status = 'revoked' where id = pg_temp.id('qz2');
alter table public.invitations enable always trigger invitations_guard;
select is((select string_agg(pg_temp.sins(k, (select s from osub)) || ' ' || pg_temp.mw(k, pg_temp.wreq(k)) || ' ' || pg_temp.mw(k, pg_temp.wcons(k)) || ' ' || coalesce(pg_temp.wr(k), '-'), ' ' order by k) from unnest(array['qz1', 'qz2']) as k), 'OK 1 OK 1 OK 1 after_end|t|recorded|expired OK 1 OK 1 OK 1 after_end|t|recorded|revoked', 'W1-11: an ended session of a closed invitation is stored together with its withdrawal');
select is(pg_temp.dtry('set constraints public.sessions_closed_need_request immediate'), 'OK 0', 'W1-11: and passes the check at the commit');
set constraints public.sessions_closed_need_request deferred;
select is(pg_temp.late('qz3', (select s from owd)) || ' ; ' || pg_temp.late('qz3', (select t from ob)), 'OK 1 ; 42501 TRACE_GUARD: no session for a closed invitation without a withdrawal ; 42501 TRACE_GUARD: no session for a blocked, expired or revoked invitation ; OK 0', 'W1-11: a session withdrawn in the test needs its request at the commit too, and a running one is refused at once');
select is((select string_agg(actor_kind || ':' || (details ->> 'stage'), ' ' order by details ->> 'stage') from public.audit_log where action = 'withdrawal.stage_corrected' and object_id in (select id from public.withdrawal_requests where invitation_id in (pg_temp.id('o1'), pg_temp.id('o2'), pg_temp.id('o3')))), 'system:after_end system:after_end system:in_test', 'audit: each correction, as the system');
create function pg_temp.wup(p_who text, p_set text, p_key text) returns text language plpgsql as $f$
declare v text; v_id uuid := pg_temp.id(p_key);
begin
  perform pg_temp.who(p_who);
  v := pg_temp.dtry(format('update public.withdrawal_requests set %s where invitation_id = %L', p_set, v_id));
  perform pg_temp.op();
  return v;
end
$f$;
select is((select string_agg(distinct pg_temp.wup(w, s, k), ' ; ') from (values ('trace_worker', 'stage = ''lobby''', 'o1'), ('trace_worker', 'stage = ''in_test''', 'o1'), ('trace_worker', 'status = ''done''', 'o1'), ('trace_worker', 'requested_at = now()', 'o1'), ('trace_worker', 'stage = ''after_end''', 'o4'), ('trace_worker', 'stage = ''after_end''', 'o3'), ('trace_worker', 'stage = ''lobby''', 'o3'), ('trace_worker', 'stage = ''in_test''', 'o4'), ('trace_worker', 'session_id = null', 'o1'), ('op', 'stage = ''after_end''', 'o4'), ('trace_api', 'stage = ''after_end''', 'o4'), ('trace_candidate', 'stage = ''after_end''', 'o4')) as x(w, s, k)), '42501 TRACE_GUARD: a withdrawal is recorded once and kept', 'DB-2: no other change of a request, for any role, with grants and policies out of the way');
-- sweep_pending(n): the three lists taken in turn, as the jobs cron does since the bridge (workers/jobs/src/sweep/pending.ts).
create function pg_temp.sweep_pending(p_limit int)
returns table (org_id uuid, session_id uuid, ruleset_version_id uuid, stage text)
language sql stable security definer set search_path = ''
as $$
  select q.org_id, q.session_id, q.ruleset_version_id, q.stage
  from (
    select * from private.sweep_pending_mirror(p_limit) with ordinality as a(org_id, session_id, ruleset_version_id, stage, rn)
    union all select * from private.sweep_pending_scoring(p_limit) with ordinality as b(org_id, session_id, ruleset_version_id, stage, rn)
    union all select * from private.sweep_pending_integrity(p_limit) with ordinality as c(org_id, session_id, ruleset_version_id, stage, rn)
  ) as q
  order by q.rn, q.stage
  limit greatest(coalesce(p_limit, 0), 0)
$$;
grant execute on function pg_temp.sweep_pending(int) to public;
create temp table oswept (sid uuid, stage text);
grant insert on oswept to public;
select pg_temp.w('trace_worker', pg_temp.id('A'));
insert into oswept select session_id, stage from pg_temp.sweep_pending(500);
select pg_temp.op();
select is((select count(*)::int from oswept where sid in (pg_temp.id('o1_sid'), pg_temp.id('o2_sid'), pg_temp.id('o3_sid'), pg_temp.id('l3_sid'), pg_temp.id('x2_sid'), pg_temp.id('y1_sid'), pg_temp.id('y2_sid'))), 0, 'I-M3b-1: and such a session is not scored, banded or replayed');

-- ===== In the test, through the mirror: the seat and the messages (F10) =====
select is(pg_temp.sins('w4') || ' ' || pg_temp.planned('w4') || ' ' || (select booked from public.slots where id = pg_temp.id('sz')), 'OK 1 3 3', 'fixture: w4 in the test, its messages planned, three seats taken (w2 expired and w3 revoked gave theirs back)');
select is(pg_temp.wd('w4') || ' ' || pg_temp.mw('w4', pg_temp.wreq('w4')) || ' ' || pg_temp.mw('w4', pg_temp.wcons('w4')) || ' ' || pg_temp.mw('w4', format('update public.invitations set status = ''withdrawn'' where id = %L', pg_temp.id('w4'))), 'OK 1 OK 1 OK 1 OK 1', 'in_test: the mirror records the withdrawal of a drive candidate');
select is((select booked from public.slots where id = pg_temp.id('sz')) || ' ' || pg_temp.planned('w4') || ' ' || pg_temp.wr('w4'), '2 0 in_test|t|recorded|withdrawn', 'DB-6: the seat is free again and nothing planned is sent');

-- ===== Nothing runs on a withdrawn candidate (I-M3b-1) =====
-- z1: submitted, no withdrawal (the control). l5 and l6: started, no session row, 25 percent (450 s) granted; the replay
-- comes 1,800 + 450 + 1,800 (credit) + 60 + 900 (settle) + 900 s after the start.
select pg_temp.session('z1', 'ta', 1);
select pg_temp.c(k, pg_temp.xt(k, 50, 'start_now')) from unnest(array['l5', 'l6']) as k;
select pg_temp.api(pg_temp.id('A'));
update public.invitations set status = 'started', started_at = now() - interval '5910 seconds' where id = pg_temp.id('l5');
update public.invitations set status = 'started', started_at = now() - interval '5911 seconds' where id = pg_temp.id('l6');
select pg_temp.op();
create temp table swept (sid uuid, stage text);
grant insert on swept to public;
select pg_temp.w('trace_worker', pg_temp.id('A'));
insert into swept select session_id, stage from pg_temp.sweep_pending(500);
select pg_temp.op();
select is((select string_agg(stage, ' ' order by stage) from swept where sid = pg_temp.id('z1')) || '|' || (select count(*) from swept where stage <> 'session_mirror' and sid in (select session_id from public.withdrawal_requests)), 'integrity_band quality_score|0', 'I-M3b-1, DB-6: the sweep starts scoring and the band for a submitted session, and neither after a withdrawal');
select is((select count(*)::int from swept as w join public.invitations as i on i.session_id = w.sid where i.status = 'withdrawn'), 0, 'DB-6: and replays no withdrawn invitation');
select is((select string_agg((i.id = pg_temp.id('l6'))::text, ' ') from swept as w join public.invitations as i on i.session_id = w.sid where i.id in (pg_temp.id('l5'), pg_temp.id('l6'))), 'true', 'L5: a started invitation without a row is replayed one second past its granted extra time and the settle window, not before');

-- ===== An assigned reviewer does not learn that a candidate withdrew (M3B-REV-14, W2-2) =====
-- Each role counts the consents of the test: how many were granted, how many withdrawn.
insert into public.assignments (org_id, workspace_id, membership_id, test_id, as_role)
  select m.org_id, i.workspace_id, m.id, i.test_id, 'reviewer' from public.memberships as m
  join public.invitations as i on i.id = pg_temp.id('l1') where m.org_id = pg_temp.id('A') and m.user_id = pg_temp.id('reviewer')
  on conflict do nothing;
create temp table evq as select format('select 1 from public.consents where test_id = %L and event = %%L', i.test_id) as q,
  (select count(*) from public.consents as c where c.test_id = i.test_id and c.event = 'granted') as granted,
  (select count(*) from public.consents as c where c.test_id = i.test_id and c.event = 'withdrawn') as withdrawn
  from public.invitations as i where i.id = pg_temp.id('l1');
select ok((select granted > 0 and withdrawn > 0 from evq), 'fixture: the test has consents of both kinds');
select is((select pg_temp.a('recruiter', format(q, 'granted')) || ' ' || pg_temp.a('recruiter', format(q, 'withdrawn')) from evq), (select 'OK ' || granted || ' OK ' || withdrawn from evq), 'S: a recruiter reads both');
select is((select pg_temp.a('reviewer', format(q, 'granted')) || ' ' || pg_temp.a('reviewer', format(q, 'withdrawn')) from evq), (select 'OK ' || granted || ' OK 0' from evq), 'M3B-REV-14: an assigned reviewer reads the consent that was given, and no withdrawal');

-- ===== The constraints of withdrawal_requests alone (M3B-REV-16) =====
-- The guard checks first in every case above. Here it is off, as a DEFINER function with a mistake could leave it.
alter table public.withdrawal_requests disable trigger user;
create function pg_temp.bare(p_over jsonb) returns text language sql as $f$
  select pg_temp.a('op', pg_temp.ins('public.withdrawal_requests', jsonb_build_object('org_id', i.org_id, 'workspace_id', i.workspace_id, 'invitation_id', i.id,
    'candidate_id', i.candidate_id, 'stage', 'lobby', 'requested_at', now()) || p_over)) from public.invitations as i where i.id = pg_temp.id('l5')
$f$;
select matches(pg_temp.bare('{"stage": "later"}'), '^23514.*withdrawal_requests_stage_check', 'CHECK: three stages');
select matches(pg_temp.bare('{"status": "lost"}'), '^23514.*withdrawal_requests_status_check', 'CHECK: three states');
select matches(pg_temp.bare(jsonb_build_object('workspace_id', pg_temp.id('A2'))), '^23503.*withdrawal_requests_org_id_invitation_id_workspace_id_fkey', 'FK: the workspace of the invitation');
select matches(pg_temp.bare(jsonb_build_object('session_id', gen_random_uuid())), '^23503.*withdrawal_requests_org_id_invitation_id_session_id_fkey', 'FK: the session of the invitation');
select matches(pg_temp.bare(jsonb_build_object('org_id', pg_temp.id('B'))), '^23503', 'FK: an invitation of the same org');
select is(pg_temp.bare('{}'), 'OK 1', 'control: as it should be it is taken');
select matches(pg_temp.bare('{}'), '^23505.*withdrawal_requests_org_id_invitation_id_key', 'UNIQUE: one request for an invitation');
select * from finish();
rollback;
