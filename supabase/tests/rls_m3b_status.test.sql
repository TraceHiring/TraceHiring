-- rls_m3b_status (spec specs/m3b-candidate-experience.md §12 row rls_m3b_status; B-29, B-43, W0-5, W0-8; §5.3 cand_lobby, cand_status; rules 5 and 6; AT-M3b-20). Synthetic data.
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
select plan(36);
select pg_temp.pooltv('ta', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.pooltv('tb', pg_temp.id('B'), pg_temp.id('BW'));
update public.org_policies set grievance_contact = 'grievance@example.test', support_email = 'help@example.test', support_whatsapp = '+919876543210', extra_time_auto_approve_max_pct = 10 where org_id = pg_temp.id('A');
select pg_temp.pin2(true);
select pg_temp.pooltv('t2', pg_temp.id('A'), pg_temp.id('A1'));
-- td: a D1-style draft (no settings); tv: a draft with a voice section. An invitation cannot pin a draft, so cand_lobby reads
-- them through a pin the operator moves.
select pg_temp.tv('td', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.tv('tv', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.preset('tv', 'standard');
insert into public.pools (id, org_id, workspace_id, name, format) values ('5b000000-0000-4000-8000-000000000001', pg_temp.id('A'), pg_temp.id('A1'), 'Pool tv', 'voice');
insert into public.sections (org_id, test_version_id, position, name, format, weight, pool_id, draw_count, navigation)
  values (pg_temp.id('A'), pg_temp.id('tv'), 1, 'Speaking', 'voice', 100, '5b000000-0000-4000-8000-000000000001', 1, 'forward_only');
select pg_temp.pin2(false);
select pg_temp.cready('a' || n, 'ta') from generate_series(1, 6) as n;
select pg_temp.cready('b1', 'tb');
select pg_temp.cready('n1', 'ta', false);
select pg_temp.cready('h1', 't2', false);

-- ===== cand_lobby =====
create function pg_temp.lob(p_key text, p_cols text, p_typ text default 'lobby', p_over jsonb default '{}') returns text language plpgsql as $f$
declare v text;
begin
  perform pg_temp.cl(p_key, p_typ, p_over);
  v := pg_temp.val(format('select concat_ws(''|'', %s) from private.cand_lobby() as l', p_cols));
  perform pg_temp.op();
  return coalesce(v, 'none');
end
$f$;
select is((select string_agg(x, ', ' order by n) from (select x, n from unnest(string_to_array((select pg_get_function_result(p.oid) from pg_catalog.pg_proc as p where p.oid = 'private.cand_lobby()'::regprocedure), ', ')) with ordinality as t(x, n) where n > 11) as y), 'notice_version integer, notice_hi_id uuid, notice_hi_body_template text, org_policies_version integer, fiduciary_legal_name text, grievance_contact text, support_email text, support_whatsapp text, signal_settings jsonb, extra_time_auto_max_pct smallint, accommodations_declared boolean, extra_time_status text, extra_time_requested_pct smallint, extra_time_granted_pct smallint, extra_time_decision_due_at timestamp with time zone, settings jsonb, settings_catalog_version text, has_voice_section boolean)', 'W0-5: the columns after M3a''s eleven, in the fixed order');
select is(pg_temp.lob('a1', 'l.notice_version, l.notice_hi_id is null, l.notice_hi_body_template is null, l.org_policies_version, l.fiduciary_legal_name, l.grievance_contact, l.support_email, l.support_whatsapp, l.extra_time_auto_max_pct'), '1|t|t|2|Org A|grievance@example.test|help@example.test|+919876543210|10', 'lobby: a version pinned to v1 has no Hindi notice; the employer block is the current one');
select is(pg_temp.lob('h1', 'l.notice_version, l.notice_version_id = ' || quote_literal((select id from public.notice_versions where org_id = pg_temp.id('A') and version = 2 and language = 'en')) || ', l.notice_hi_id = ' || quote_literal((select id from public.notice_versions where org_id = pg_temp.id('A') and version = 2 and language = 'hi')) || ', l.notice_body_template like ''%[[record]] We record%'', l.notice_hi_body_template like ''%[[record]] हम%'''), '2|t|t|t|t', 'lobby: a version pinned to v2 gives both languages');
select is(pg_temp.lob('a1', 'l.signal_settings = ' || quote_literal((select r.signal_settings from public.ruleset_versions as r join public.test_versions as v on v.ruleset_version_id = r.id where v.id = pg_temp.id('ta'))) || '::jsonb, l.settings = ' || quote_literal((select r.settings from public.ruleset_versions as r join public.test_versions as v on v.ruleset_version_id = r.id where v.id = pg_temp.id('ta'))) || '::jsonb, l.settings_catalog_version = ' || quote_literal((select r.catalog_version from public.ruleset_versions as r join public.test_versions as v on v.ruleset_version_id = r.id where v.id = pg_temp.id('ta'))) || ', l.has_voice_section'), 't|t|t|f', 'W0-8: the frozen settings of the pinned version, and no voice section');
alter table public.invitations disable trigger invitations_guard;
update public.invitations set test_version_id = pg_temp.id('td'), test_id = pg_temp.id('td_test') where id = pg_temp.id('n1');
select is(pg_temp.lob('n1', 'l.signal_settings is not null, l.settings is null, l.settings_catalog_version is null'), 't|t|t', 'W0-8: a D1 test has no settings');
update public.invitations set test_version_id = pg_temp.id('tv'), test_id = pg_temp.id('tv_test') where id = pg_temp.id('n1');
alter table public.invitations enable always trigger invitations_guard;
select is(pg_temp.lob('n1', 'l.has_voice_section'), 't', 'B-6: a version with a voice section says so');
select is(pg_temp.lob('a1', 'l.accommodations_declared, coalesce(l.extra_time_status, ''-''), coalesce(l.extra_time_requested_pct::text, ''-''), coalesce(l.extra_time_granted_pct::text, ''-''), l.extra_time_decision_due_at is null'), 'f|-|-|-|t', 'B-43: nothing declared yet');
select is(pg_temp.c('a1', pg_temp.decl('a1')) || ' ' || pg_temp.c('a1', pg_temp.xt('a1', 50, 'ask')), 'OK 1 OK 1', 'fixture: a declaration and a request');
select is(pg_temp.lob('a1', 'l.accommodations_declared, l.extra_time_status, l.extra_time_requested_pct, coalesce(l.extra_time_granted_pct::text, ''-''), l.extra_time_decision_due_at = now() + interval ''47 hours 55 minutes'''), 't|pending|50|-|t', 'B-43: the state of its own request, and that a declaration exists (never which)');
update public.org_policies set extra_time_auto_approve_max_pct = 25 where org_id = pg_temp.id('A');
select is(pg_temp.lob('a1', 'l.extra_time_auto_max_pct') || ' ' || pg_temp.lob('h1', 'l.extra_time_auto_max_pct'), '10 25', 'B-11: with a request the maximum is the one fixed with it, without one the current policy');
select is((select string_agg(distinct pg_temp.lob('a1', 'l.status', t, o), ' ') from (values ('session', '{}'::jsonb), ('portal', '{}'), ('lobby', '{"typ": null}'), ('lobby', '{"org_id": null}'), ('lobby', '{"candidate_id": null}'), ('lobby', '{"invitation_id": "x"}'), ('lobby', jsonb_build_object('invitation_id', pg_temp.id('a2'))), ('lobby', jsonb_build_object('org_id', pg_temp.id('B')))) as x(t, o)), 'none', 'lobby: nothing for another typ, malformed claims, another invitation or another org');

-- ===== cand_status =====
create function pg_temp.st(p_key text, p_cols text default 's.invitation_status', p_typ text default 'portal', p_over jsonb default '{}') returns text language plpgsql as $f$
declare v text;
begin
  perform pg_temp.cl(p_key, p_typ, p_over);
  v := pg_temp.val(format('select concat_ws(''|'', %s) from private.cand_status() as s', p_cols));
  perform pg_temp.op();
  return coalesce(v, 'none');
end
$f$;
select is((select concat_ws(' ', p.provolatile, p.prosecdef, array_to_string(p.proconfig, ','), pg_get_function_result(p.oid)) from pg_catalog.pg_proc as p where p.oid = 'private.cand_status()'::regprocedure), 's t search_path="" TABLE(test_title text, invitation_status invitation_status, consent_language text, session_state text, submitted_at timestamp with time zone, receipt_ref text, report_release_due_at timestamp with time zone, extra_time_status text, extra_time_requested_pct smallint, extra_time_granted_pct smallint, extra_time_decision_due_at timestamp with time zone, withdrawal_status text, withdrawal_requested_at timestamp with time zone, start_photo_stored boolean, voice_answers jsonb, support_email text, support_whatsapp text)', 'W0-5: STABLE, DEFINER, exactly the fixed columns');
select is((select coalesce(string_agg(a, ' '), 'none') from unnest((select p.proargnames from pg_catalog.pg_proc as p where p.oid = 'private.cand_status()'::regprocedure)) as a where a ~ 'score|band|flag|integrity|quality|reviewer|not_used|outcome|decision$|reject|shortlist|rank|percentile'), 'none', 'rules 5, 6: no such column');
select is((select string_agg(r, ' ') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker', 'trace_candidate_gateway', 'trace_candidate']) as r where has_function_privilege(r, 'private.cand_status()', 'EXECUTE')), 'trace_candidate', 'EXECUTE: trace_candidate only');
select is((select string_agg(distinct pg_temp.st('a1', 's.invitation_status', t, o), ' ') from (values ('lobby', '{}'::jsonb), ('session', '{}'), ('portal', '{"typ": null}'), ('portal', '{"typ": "x"}'), ('portal', '{"org_id": null}'), ('portal', '{"candidate_id": null}'), ('portal', '{"candidate_id": "x"}'), ('portal', '{"invitation_id": null}'), ('portal', jsonb_build_object('invitation_id', pg_temp.id('a2'))), ('portal', jsonb_build_object('org_id', pg_temp.id('B')))) as x(t, o)), 'none', 'status: portal claims only, its own invitation only, nothing for NULL or malformed claims');
select pg_temp.clraw('{');
select is(pg_temp.val('select count(*)::text from private.cand_status()'), '0', 'status: nothing, and no error, for claims that are not JSON');
select pg_temp.op();
select is(pg_temp.st('a1', 's.test_title, s.invitation_status, s.consent_language, coalesce(s.session_state, ''-''), s.submitted_at is null, s.receipt_ref is null, s.report_release_due_at is null, s.extra_time_status, s.extra_time_requested_pct, s.extra_time_granted_pct is null, s.extra_time_decision_due_at is not null, s.withdrawal_status is null, s.start_photo_stored, s.voice_answers'), 'Test ta|otp_verified|en|-|t|t|t|pending|50|t|t|t|f|[]', 'status: before the test: the pending request, no session, no media');
select is(pg_temp.st('a1', 's.support_email, s.support_whatsapp') || ' ' || pg_temp.st('b1', 's.support_email is null, s.support_whatsapp is null'), 'help@example.test|+919876543210 t|t', 'B-25: the support contact of its own org, or none');
select is(pg_temp.st('n1') || ' ' || pg_temp.st('b1'), 'none otp_verified', 'status: nothing without a granted consent; an org B token reads its own');
select is(pg_temp.c('a2', pg_temp.wreq('a2'), 'portal') || ' ' || pg_temp.c('a2', pg_temp.wcons('a2'), 'portal'), 'OK 1 OK 1', 'fixture: a withdrawal from the status page');
select is(pg_temp.st('a2', 's.invitation_status, s.withdrawal_status, s.withdrawal_requested_at = now(), s.consent_language'), 'withdrawn|recorded|t|en', 'B-29: a withdrawn candidate still reads its status, once');
-- A submitted session with its start photo, a suspended one, a revoked and a blocked invitation.
select pg_temp.started('s1', 'ta');
select pg_temp.started('s2', 'ta');
select pg_temp.started('s3', 'ta');
select pg_temp.sins('s3', '{"state": "submitted", "submit_kind": "candidate", "submitted_at": "2026-10-14 10:20:00+00"}');
select is(pg_temp.sins('s1', '{"state": "submitted", "submit_kind": "candidate", "submitted_at": "2026-10-14 10:20:00+00"}') || ' ' || pg_temp.sins('s2', '{"state": "suspended_awaiting_reschedule", "suspended_at": "2026-10-14 10:20:00+00"}'), 'OK 1 OK 1', 'fixture: a submitted and a suspended session');
select is(pg_temp.mw('s1', format('insert into public.media_objects (org_id, session_id, kind, r2_key, sha256, bytes, mime, blurred_on_device) values (%L, %L, ''start_photo'', %L, repeat(''a'', 64), 1000, ''image/jpeg'', true)', pg_temp.id('A'), pg_temp.id('s1_sid'), 'media/' || pg_temp.id('A') || '/' || pg_temp.id('s1_sid') || '/start_photo.jpg')), 'OK 1', 'fixture: the start photo');
select is(pg_temp.st('s1', 's.session_state, s.submitted_at = ''2026-10-14 10:20:00+00'', s.receipt_ref, s.report_release_due_at = ''2026-10-21 10:20:00+00'', s.start_photo_stored, s.voice_answers'), 'submitted|t|RC' || upper(substr(pg_temp.h('s1'), 1, 10)) || '|t|t|[]', 'status: submitted: time, reference, report date (7 days), the stored photo');
select is(pg_temp.c('s3', pg_temp.wreq('s3'), 'portal') || ' ' || pg_temp.st('s3', 's.invitation_status, s.session_state, s.submitted_at is not null, s.receipt_ref is not null, s.withdrawal_status, s.report_release_due_at is null'), 'OK 1 started|submitted|t|t|recorded|t', '§3.6: after a withdrawal no result is produced, so no report date is shown');
select is(pg_temp.st('s2', 's.invitation_status, s.session_state, s.receipt_ref is null, s.report_release_due_at is null, s.start_photo_stored'), 'started|suspended_awaiting_reschedule|t|t|f', 'status: on hold: no reference and no date yet');
alter table public.invitations disable trigger invitations_guard;
update public.invitations set status = 'revoked' where id = pg_temp.id('a3');
update public.invitations set status = 'expired' where id = pg_temp.id('a4');
update public.invitations set status = 'blocked_age', adult_self_declared = false, age_block_source = 'self_declared' where id = pg_temp.id('a5');
alter table public.invitations enable always trigger invitations_guard;
select is(pg_temp.st('a3') || ' ' || pg_temp.st('a4') || ' ' || pg_temp.st('a5'), 'revoked expired none', 'W0-27: a revoked and an expired invitation with a consent are shown; a blocked one never');
-- W0-27: r1 was revoked before any consent. a3 withdraws from the status page.
select pg_temp.cready('r1', 'ta', false);
alter table public.invitations disable trigger invitations_guard;
update public.invitations set status = 'revoked' where id = pg_temp.id('r1');
alter table public.invitations enable always trigger invitations_guard;
select is(pg_temp.st('r1'), 'none', 'W0-27: without a granted consent a revoked invitation stays invisible');
select is((select string_agg(distinct pg_temp.st('a3', 's.invitation_status', t, o), ' ') from (values ('lobby', '{}'::jsonb), ('session', '{}'), ('portal', '{"typ": null}'), ('portal', '{"typ": "x"}'), ('portal', '{"org_id": null}'), ('portal', '{"org_id": "x"}'), ('portal', '{"candidate_id": null}'), ('portal', '{"invitation_id": null}'), ('portal', jsonb_build_object('org_id', pg_temp.id('B'))), ('portal', jsonb_build_object('invitation_id', pg_temp.id('r1')))) as x(t, o)), 'none', 'W0-27: its row needs its own portal claims, like any other');
create temp table lob3 as select pg_temp.lob('a3', 'l.*') as before;
select is(pg_temp.c('a3', pg_temp.wreq('a3'), 'portal') || ' ' || pg_temp.c('a3', pg_temp.wcons('a3'), 'portal') || ' ' || pg_temp.st('a3', 's.invitation_status, s.withdrawal_status, s.withdrawal_requested_at = now(), s.session_state is null, s.report_release_due_at is null, s.start_photo_stored, s.voice_answers'), 'OK 1 OK 1 revoked|recorded|t|t|t|f|[]', 'W0-27: it shows the withdrawal, and nothing else that is new');
select is(pg_temp.lob('a3', 'l.*') = (select before from lob3) and (select before like '(revoked,%' from lob3), true, 'W0-27: the lobby answers for it as before: the same row, still revoked');

-- ===== The stored voice answers (AT-M3b-20) =====
-- va: a published version with two voice sections (fixtures as in rls_m3b_media_voice): va_s draws 2 of 5 items, va_t draws
-- 1 of 5, so its only question is the third of the test. v1 answered the first question twice (a retake), the second not at
-- all and the third incompletely; v2 is another candidate of the same test, who answered the second.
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
select pg_temp.voicedraft('va', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.vbank('vt_i' || n, pg_temp.id('A'), pg_temp.id('A1')) from generate_series(1, 5) as n;
insert into public.pools (id, org_id, workspace_id, name, format) values ('5b000000-0000-4000-8000-000000000002', pg_temp.id('A'), pg_temp.id('A1'), 'Pool vt', 'voice');
insert into public.pool_items (org_id, pool_id, item_version_id) select pg_temp.id('A'), '5b000000-0000-4000-8000-000000000002', pg_temp.id('vt_i' || n) from generate_series(1, 5) as n;
update public.sections set weight = 50 where id = pg_temp.id('va_s');
insert into pg_temp.ids values ('vt_s', '5c000000-0000-4000-8000-000000000001');
insert into public.sections (id, org_id, test_version_id, position, name, format, weight, pool_id, draw_count, navigation)
  values (pg_temp.id('vt_s'), pg_temp.id('A'), pg_temp.id('va'), 2, 'Speaking 2', 'voice', 50, '5b000000-0000-4000-8000-000000000002', 1, 'forward_only');
select pg_temp.publish('va');
select pg_temp.started(k, 'va') from unnest(array['v1', 'v2']) as k;
select pg_temp.sins(k) from unnest(array['v1', 'v2']) as k;
create function pg_temp.voice(p_sess text, p_tv text, p_n int, p_pos int, p_att int, p_retake uuid, p_ms int, p_complete boolean) returns uuid language plpgsql as $f$
declare v_id uuid := gen_random_uuid(); v_r text;
begin
  v_r := pg_temp.mw(p_sess, pg_temp.ins('public.session_items', jsonb_build_object('id', v_id, 'org_id', pg_temp.sorg(p_sess),
    'session_id', pg_temp.id(p_sess || '_sid'), 'section_id', pg_temp.id(p_tv || '_s'), 'item_version_id', pg_temp.id(p_tv || '_i' || p_n),
    'position', p_pos, 'served_at', '2026-10-14 10:01:00+00', 'attempt', p_att, 'retake_of', p_retake,
    'retake_reason', case when p_retake is not null then 'no_audio' end)));
  v_r := v_r || pg_temp.mw(p_sess, pg_temp.ins('public.media_objects', jsonb_build_object('org_id', pg_temp.sorg(p_sess),
    'session_id', pg_temp.id(p_sess || '_sid'), 'kind', 'voice_answer_audio', 'r2_key', 'media/' || pg_temp.sorg(p_sess) || '/'
      || pg_temp.id(p_sess || '_sid') || '/voice/' || pg_temp.id(p_tv || '_s') || '-' || p_pos || '-' || p_att || '.webm',
    'sha256', repeat('a', 64), 'bytes', 360000, 'mime', 'audio/webm;codecs=opus', 'session_item_id', v_id,
    'duration_ms', p_ms, 'complete', p_complete)));
  if v_r <> 'OK 1OK 1' then
    raise exception 'voice(%): %', p_sess, v_r;
  end if;
  return v_id;
end
$f$;
select pg_temp.voice('v1', 'vt', 2, 1, 1, null, 41000, false);
insert into pg_temp.ids select 'v1_first', pg_temp.voice('v1', 'va', 1, 1, 1, null, 3000, false);
select pg_temp.voice('v1', 'va', 3, 1, 2, pg_temp.id('v1_first'), 88000, true);
select pg_temp.voice('v2', 'va', 1, 2, 1, null, 77000, true);
select is((pg_temp.st('v1', 's.voice_answers'))::jsonb, '[{"number": 1, "attempt": 1, "durationMs": 3000, "complete": false}, {"number": 1, "attempt": 2, "durationMs": 88000, "complete": true}, {"number": 3, "attempt": 1, "durationMs": 41000, "complete": false}]'::jsonb, 'AT-M3b-20: every stored voice answer in order, by the number of its question in the test (both attempts share it, an unanswered question keeps its own), and nobody else''s');
select is(pg_temp.st('v1', 's.session_state, s.start_photo_stored') || ' ' || pg_temp.st('v2', 's.voice_answers -> 0 ->> ''number'', jsonb_array_length(s.voice_answers)'), 'in_progress|f 2|1', 'AT-M3b-20: each candidate reads its own inventory');
-- W1-1: a submitted test with a voice section has no report date and is not scored before M5.
select is(pg_temp.supd('v1', '{"state": "submitted", "submit_kind": "candidate", "submitted_at": "2026-10-14 10:20:00+00", "mirror_seq": 9}'), 'OK 1', 'fixture: v1 submits');
select is(pg_temp.st('v1', 's.session_state, s.submitted_at is not null, s.receipt_ref is not null, s.report_release_due_at is null') || ' ' || pg_temp.st('s1', 's.report_release_due_at is null'), 'submitted|t|t|t f', 'W1-1: the status page promises no report date for a test with a voice section; any other test keeps its date');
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
create temp table swept (sid uuid, stage text);
grant insert on swept to public;
select pg_temp.w('trace_worker', pg_temp.id('A'));
insert into swept select session_id, stage from pg_temp.sweep_pending(500);
select pg_temp.op();
select is((select string_agg(stage, ' ' order by stage) from swept where sid = pg_temp.id('v1_sid')) || '|' || (select string_agg(stage, ' ' order by stage) from swept where sid = pg_temp.id('s1_sid')), 'integrity_band|integrity_band quality_score', 'W1-1: the sweep asks for no quality score of a test with a voice section; the band, a separate result, still runs (rule 1)');
select * from finish();
rollback;
