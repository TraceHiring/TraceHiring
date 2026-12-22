-- rls_m1_rpcs (spec specs/m1-test-authoring.md revision 5 R5-71 d, e; migration M1-q: R5-63 f atomic create_test_from_template; R5-63 f / R5-64 b and A2a re-review Low 4 atomic save_bank_draft)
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
grant usage on schema extensions to authenticated, anon, service_role, trace_worker, trace_quality_worker,
  trace_integrity_worker, trace_api, trace_candidate, trace_authoring_worker, trace_admin_worker;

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
select plan(60);
-- Fixtures (operator path): approved and draft library items (lib1, lib_draft), the first published library template,
-- an approved org A bank item (bk1); request payloads as jsonb (pg_temp.batch) and function results (pg_temp.res).
create table pg_temp.batch (k text primary key, j jsonb not null);
grant select on pg_temp.batch to public;

-- ===== R5-71 d: public.create_test_from_template (job, test, draft, pools, library copies, settings: one transaction) =====
select pg_temp.op();
create table pg_temp.res (k text primary key, j jsonb);
grant select, insert on pg_temp.res to public;
select pg_temp.bank('lib1', pg_temp.id('L'), pg_temp.id('LW'), 'mcq', 'verbal', 0.50, 'approved');
select pg_temp.bank('lib_draft', pg_temp.id('L'), pg_temp.id('LW'), 'mcq', 'verbal', 0.50, 'draft');
insert into pg_temp.ids select 'tpl', t.id from public.role_templates as t where t.org_id = pg_temp.id('L') and t.status = 'published' order by t.template_key, t.version limit 1;
insert into pg_temp.batch values ('tpl', jsonb_build_object('workspaceId', pg_temp.id('A1'), 'jobTitle', '[synthetic] Template job', 'roleTemplateVersionId', pg_temp.id('tpl'), 'jdSha256', repeat('a', 64), 'templateMatchPermille', 500, 'totalTimeSeconds', 1800, 'qualityCutoff', 40, 'presetKey', 'standard', 'presetVersion', 1,
  'settings', (select p.preset_values from public.integrity_presets as p where p.preset_key = 'standard' and p.version = 1),
  'sections', jsonb_build_array(jsonb_build_object('name', '[synthetic] Verbal', 'format', 'mcq', 'weight', 100, 'drawCount', 1, 'skillKey', 'verbal', 'shuffleItems', true, 'shuffleOptions', true, 'navigation', 'free', 'libraryItemVersionIds', jsonb_build_array(pg_temp.id('lib1'))))));
insert into pg_temp.batch select 'tpl_bad', jsonb_set(j, '{sections,0,libraryItemVersionIds}', jsonb_build_array(pg_temp.id('lib1'), pg_temp.id('lib_draft'))) || '{"jobTitle": "[synthetic] Bad template job"}'::jsonb from pg_temp.batch where k = 'tpl';
insert into pg_temp.batch select 'tpl_many', jsonb_set(j, '{sections}', (select jsonb_agg(x.s) from (select j -> 'sections' -> 0 as s from generate_series(1, 11)) as x)) from pg_temp.batch where k = 'tpl';
select pg_temp.u('recruiter');
select is(pg_temp.try($$insert into pg_temp.res select 'ct', public.create_test_from_template(pg_temp.id('A'), (select j from pg_temp.batch where k = 'tpl'))$$), 'OK 1', 'from-template: a recruiter creates the job, test and draft in one call');
select pg_temp.op();
insert into pg_temp.ids select 'ct_test', (j ->> 'testId')::uuid from pg_temp.res where k = 'ct';
insert into pg_temp.ids select 'ct_ver', (j ->> 'versionId')::uuid from pg_temp.res where k = 'ct';
select is((select t.name || '|' || j.title || '|' || (j.jd_sha256 = repeat('a', 64))::text || '|' || j.template_match_permille || '|' || (j.role_template_version_id = pg_temp.id('tpl'))::text || '|' || (j.id = (select (r.j ->> 'jobId')::uuid from pg_temp.res as r where r.k = 'ct'))::text from public.tests as t join public.jobs as j on j.id = t.job_id where t.id = pg_temp.id('ct_test')), '[synthetic] Template job|[synthetic] Template job|true|500|true|true', 'from-template: the job keeps the JD hash and match only; the test names it');
select is((select v.test_id = pg_temp.id('ct_test') and v.status = 'draft' and v.total_time_seconds = 1800 and v.quality_cutoff = 40 from public.test_versions as v where v.id = pg_temp.id('ct_ver')), true, 'from-template: the draft version has the template time and the default cutoff');
select is((select s.name || ':' || s.draw_count || ':' || s.shuffle_items || ':' || s.navigation || ':' || p.name || ':' || p.skill_key || ':' || (select count(*) from public.pool_items as pi where pi.pool_id = s.pool_id) || ':' || (select string_agg(i.origin::text || '/' || i.status::text, ',') from public.pool_items as pi join public.item_versions as i on i.id = pi.item_version_id where pi.pool_id = s.pool_id) from public.sections as s join public.pools as p on p.id = s.pool_id where s.test_version_id = pg_temp.id('ct_ver')), '[synthetic] Verbal:1:true:free:[synthetic] Verbal:verbal:1:library/approved', 'from-template: a pool section draws from a new pool holding the library copy');
select is((select r.preset_key || '|' || r.preset_version || '|' || (r.settings ->> 'paste_written') from public.ruleset_versions as r join public.test_versions as v on v.ruleset_version_id = r.id where v.id = pg_temp.id('ct_ver')), 'standard|1|allowed_logged', 'from-template: the preset is stored with the catalog version whose values were checked');
select pg_temp.u('recruiter');
select matches(pg_temp.try($$select public.create_test_from_template(pg_temp.id('A'), (select j from pg_temp.batch where k = 'tpl_bad'))$$), 'TRACE_GUARD: only approved library items can be copied$', 'from-template: a library item that is not approved fails the whole call');
select pg_temp.op();
select is((select count(*)::int from public.jobs where title = '[synthetic] Bad template job') || '|' || (select count(*)::int from public.tests where name = '[synthetic] Bad template job') || '|' || (select count(*)::int from public.pools where name = '[synthetic] Verbal' and org_id = pg_temp.id('A')), '0|0|1', 'from-template: after a failed call no job, test or pool is left (atomic, R5-63 f)');
select pg_temp.u('recruiter');
select matches(pg_temp.try($$select public.create_test_from_template(pg_temp.id('A'), (select j from pg_temp.batch where k = 'tpl_many'))$$), '^22023 TRACE_BAD_INPUT', 'from-template: more than 10 sections is bad input');
select pg_temp.u('ws_recruiter');
select matches(pg_temp.try($$select public.create_test_from_template(pg_temp.id('A'), (select j from pg_temp.batch where k = 'tpl'))$$), '^42501', 'from-template: a workspace A2 recruiter cannot create in workspace A1');
select pg_temp.u('reviewer');
select matches(pg_temp.try($$select public.create_test_from_template(pg_temp.id('A'), (select j from pg_temp.batch where k = 'tpl'))$$), '^42501', 'from-template: a reviewer cannot create a test');
select pg_temp.u('b_admin');
select matches(pg_temp.try($$select public.create_test_from_template(pg_temp.id('A'), (select j from pg_temp.batch where k = 'tpl'))$$), '^42501', 'from-template: org B admin cannot create in org A');
select pg_temp.op();
select is((select count(*)::int from public.jobs where title = '[synthetic] Template job'), 1, 'from-template: the refused calls wrote nothing');
select pg_temp.api(pg_temp.id('A'));
select matches(pg_temp.try($$select public.create_test_from_template(pg_temp.id('A'), (select j from pg_temp.batch where k = 'tpl'))$$), '^42501 permission denied', 'from-template: trace_api cannot execute it');
select pg_temp.op();
select is((select p.prosecdef::text || '|' || array_to_string(p.proconfig, ',') || '|' || has_function_privilege('anon', p.oid, 'EXECUTE')::text || '|' || has_function_privilege('authenticated', p.oid, 'EXECUTE')::text from pg_proc as p where p.oid = 'public.create_test_from_template(uuid, jsonb)'::regprocedure), 'false|search_path=""|false|true', 'from-template: SECURITY INVOKER, empty search_path, EXECUTE for authenticated only');

-- ===== R5-71 e: public.save_bank_draft (create, edit, clone with the key in one transaction; R5-64 b, Low 4) =====
select pg_temp.bank('bk1', pg_temp.id('A'), pg_temp.id('A1'), 'mcq', 'verbal', 0.50, 'approved');
insert into pg_temp.batch values ('bd_create', jsonb_build_object('mode', 'create', 'workspaceId', pg_temp.id('A1'), 'keyOptionId', 'o2', 'content', jsonb_build_object('format', 'mcq', 'stem', '[synthetic] Bank MCQ', 'options', '[{"id": "o1", "text": "One"}, {"id": "o2", "text": "Two"}]'::jsonb, 'rubric_version_id', null, 'skill_key', 'verbal', 'difficulty', 0.5, 'is_parameterised', false, 'param_spec', null, 'media', null, 'content_sha256', repeat('6', 64))));
select pg_temp.u('recruiter');
select is(pg_temp.try($$insert into pg_temp.res select 'bd1', to_jsonb(public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_create')))$$), 'OK 1', 'bank draft: a recruiter creates an item, its draft version and its key in one call');
select pg_temp.op();
insert into pg_temp.ids select 'bd1', (j #>> '{}')::uuid from pg_temp.res where k = 'bd1';
insert into pg_temp.ids select 'bd1_item', item_id from public.item_versions where id = pg_temp.id('bd1');
select is((select v.status || ':' || v.origin || ':' || v.version_no || ':' || v.stem || ':' || (k.key ->> 'option_id') from public.item_versions as v join public.item_answer_keys as k on k.item_version_id = v.id where v.id = pg_temp.id('bd1')), 'draft:human:1:[synthetic] Bank MCQ:o2', 'bank draft: the guard sets status, origin and number; the key is stored with it');
insert into pg_temp.batch values
  ('bd_update', jsonb_build_object('mode', 'update', 'itemId', pg_temp.id('bd1_item'), 'versionId', pg_temp.id('bd1'), 'keyOptionId', 'o3', 'content', jsonb_build_object('format', 'mcq', 'stem', '[synthetic] Bank MCQ edited', 'options', '[{"id": "o1", "text": "One"}, {"id": "o3", "text": "Three"}]'::jsonb, 'rubric_version_id', null, 'skill_key', 'verbal', 'difficulty', 0.6, 'is_parameterised', false, 'param_spec', null, 'media', null, 'content_sha256', repeat('7', 64)))),
  ('bd_clone', jsonb_build_object('mode', 'clone', 'itemId', pg_temp.id('bk1_item'), 'keyOptionId', 'o1', 'content', jsonb_build_object('format', 'mcq', 'stem', '[synthetic] Bank item bk1', 'options', '[{"id": "o1", "text": "One"}, {"id": "o2", "text": "Two"}]'::jsonb, 'rubric_version_id', null, 'skill_key', 'verbal', 'difficulty', 0.5, 'is_parameterised', false, 'param_spec', null, 'media', null, 'content_sha256', repeat('c', 64)))),
  ('bd_update_approved', jsonb_build_object('mode', 'update', 'itemId', pg_temp.id('bk1_item'), 'versionId', pg_temp.id('bk1'), 'keyOptionId', 'o2', 'content', jsonb_build_object('format', 'mcq', 'stem', '[synthetic] Not stored', 'options', '[{"id": "o1", "text": "One"}, {"id": "o2", "text": "Two"}]'::jsonb, 'rubric_version_id', null, 'skill_key', 'verbal', 'difficulty', 0.5, 'is_parameterised', false, 'param_spec', null, 'media', null, 'content_sha256', repeat('8', 64))));
insert into pg_temp.batch select 'bd_update_badkey', jsonb_set(j, '{content,stem}', '"[synthetic] Not stored"') || '{"keyOptionId": "zz"}'::jsonb from pg_temp.batch where k = 'bd_update';
insert into pg_temp.batch select 'bd_badmode', j || '{"mode": "delete"}'::jsonb from pg_temp.batch where k = 'bd_update';
select pg_temp.u('recruiter');
select is(pg_temp.try($$insert into pg_temp.res select 'bd2', to_jsonb(public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_update')))$$), 'OK 1', 'bank draft: an edit of the draft');
select is((select (j #>> '{}')::uuid = pg_temp.id('bd1') from pg_temp.res where k = 'bd2'), true, 'bank draft: an edit answers the same version');
select is((select v.stem || ':' || v.difficulty || ':' || (v.options -> 1 ->> 'id') || ':' || (k.key ->> 'option_id') from public.item_versions as v join public.item_answer_keys as k on k.item_version_id = v.id where v.id = pg_temp.id('bd1')), '[synthetic] Bank MCQ edited:0.6:o3:o3', 'bank draft: content and key change together');
select matches(pg_temp.try($$select public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_update_badkey'))$$), '^23514', 'bank draft: a key on no current option fails the whole edit');
select is((select v.stem || ':' || (k.key ->> 'option_id') from public.item_versions as v join public.item_answer_keys as k on k.item_version_id = v.id where v.id = pg_temp.id('bd1')), '[synthetic] Bank MCQ edited:o3', 'bank draft: after a failed edit the content and key are as before (atomic, Low 4)');
select is(pg_temp.try($$insert into pg_temp.res select 'bd_na', to_jsonb(public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_update_approved')))$$), 'OK 1', 'bank draft: an edit naming an approved version runs');
select is((select j is null or j = 'null'::jsonb from pg_temp.res where k = 'bd_na'), true, 'bank draft: it answers null (only a draft is edited, I-M1-3)');
select is((select v.stem from public.item_versions as v where v.id = pg_temp.id('bk1')), '[synthetic] Bank item bk1', 'bank draft: the approved version is unchanged');
select is(pg_temp.try($$insert into pg_temp.res select 'bd3', to_jsonb(public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_clone')))$$), 'OK 1', 'bank draft: a new version of an approved item');
select is((select v.item_id = pg_temp.id('bk1_item') and v.status = 'draft' and v.version_no = 2 and v.origin = 'human' and k.key ->> 'option_id' = 'o1' from public.item_versions as v join public.item_answer_keys as k on k.item_version_id = v.id where v.id = (select (j #>> '{}')::uuid from pg_temp.res where k = 'bd3')), true, 'bank draft: the clone is draft version 2 with its key');
select matches(pg_temp.try($$select public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_clone'))$$), '^23505', 'bank draft: a second open version of one item is refused (R5-64 a)');
select matches(pg_temp.try($$select public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_badmode'))$$), '^22023 TRACE_BAD_INPUT', 'bank draft: an unknown mode is bad input');
select pg_temp.u('reviewer');
select matches(pg_temp.try($$select public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_create'))$$), '^42501', 'bank draft: a reviewer cannot create an item');
select pg_temp.u('b_admin');
select is(pg_temp.try($$insert into pg_temp.res select 'bd_b', to_jsonb(public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_update')))$$), 'OK 1', 'bank draft: org B admin''s edit of an org A draft runs');
select is((select j is null or j = 'null'::jsonb from pg_temp.res where k = 'bd_b'), true, 'bank draft: and finds nothing (RLS), answering null');
select pg_temp.op();
select is((select v.stem from public.item_versions as v where v.id = pg_temp.id('bd1')), '[synthetic] Bank MCQ edited', 'bank draft: org A''s draft is unchanged');
select is((select count(*)::int from public.items where org_id = pg_temp.id('A') and created_by = pg_temp.id('reviewer')), 0, 'bank draft: the refused create left no item');
select is((select p.prosecdef::text || '|' || array_to_string(p.proconfig, ',') || '|' || has_function_privilege('anon', p.oid, 'EXECUTE')::text || '|' || has_function_privilege('authenticated', p.oid, 'EXECUTE')::text || '|' || has_function_privilege('trace_api', p.oid, 'EXECUTE')::text from pg_proc as p where p.oid = 'public.save_bank_draft(uuid, jsonb)'::regprocedure), 'false|search_path=""|false|true|false', 'bank draft: SECURITY INVOKER, empty search_path, EXECUTE for authenticated only');


-- ===== M1-s (M1-q first reviews: database 1, 3, 4, 2; security 2; a8 review Medium 1) =====
select pg_temp.op();
select pg_temp.bank('lib2', pg_temp.id('L'), pg_temp.id('LW'), 'mcq', 'verbal', 0.50, 'approved');
insert into pg_temp.batch select 'tpl_zero', jsonb_set(j, '{sections}', '[]'::jsonb) || '{"jobTitle": "[synthetic] Voice only job"}'::jsonb from pg_temp.batch where k = 'tpl';
insert into pg_temp.batch select 'tpl_dup', jsonb_set(j, '{sections,0,libraryItemVersionIds}', jsonb_build_array(pg_temp.id('lib2'), pg_temp.id('lib2'), pg_temp.id('lib1'))) || '{"jobTitle": "[synthetic] Duplicate ids job"}'::jsonb from pg_temp.batch where k = 'tpl';
insert into pg_temp.batch select 'tpl_over', jsonb_set(j, '{sections}', (select jsonb_agg(x.s) from (select jsonb_set(j -> 'sections' -> 0, '{libraryItemVersionIds}', (select jsonb_agg(gen_random_uuid()) from generate_series(1, 700))) as s from generate_series(1, 3)) as x)) || '{"jobTitle": "[synthetic] Over cap job"}'::jsonb from pg_temp.batch where k = 'tpl';
insert into pg_temp.batch select 'tpl_owner', j || '{"jobTitle": "[synthetic] Owner template job"}'::jsonb from pg_temp.batch where k = 'tpl';
insert into pg_temp.batch select 'tpl_admin', j || '{"jobTitle": "[synthetic] Admin template job"}'::jsonb from pg_temp.batch where k = 'tpl';
select pg_temp.u('recruiter');
select is(pg_temp.try($$insert into pg_temp.res select 'ct0', public.create_test_from_template(pg_temp.id('A'), (select j from pg_temp.batch where k = 'tpl_zero'))$$), 'OK 1', 'from-template (a8 review 1): a template with no servable section still creates its job, test and empty draft (M1-16, E18)');
select is((select count(*)::int from public.sections where test_version_id = (select (j ->> 'versionId')::uuid from pg_temp.res where k = 'ct0')) || '|' || (select r.preset_key from public.ruleset_versions as r join public.test_versions as v on v.ruleset_version_id = r.id where v.id = (select (j ->> 'versionId')::uuid from pg_temp.res where k = 'ct0')), '0|standard', 'from-template: the empty draft has no section and keeps its settings');
select is(pg_temp.try($$insert into pg_temp.res select 'ctd', public.create_test_from_template(pg_temp.id('A'), (select j from pg_temp.batch where k = 'tpl_dup'))$$), 'OK 1', 'from-template (database 4): an id named twice in a section is copied once, never refused');
select is((select count(*)::int from public.pool_items as pi join public.sections as s on s.pool_id = pi.pool_id where s.test_version_id = (select (j ->> 'versionId')::uuid from pg_temp.res where k = 'ctd')), 2, 'from-template: the pool holds each distinct library item once');
select is((select string_agg((r.library_item_version_ids = array[pg_temp.id('lib2'), pg_temp.id('lib1')])::text, ',') from public.library_copy_requests as r where pg_temp.id('lib2') = any (r.library_item_version_ids)), 'true', 'from-template: the copy request names each id once, first position kept (re-review note)');
select matches(pg_temp.try($$select public.create_test_from_template(pg_temp.id('A'), (select j from pg_temp.batch where k = 'tpl_over'))$$), '^22023 TRACE_BAD_INPUT', 'from-template (database 2): more than 2,000 library ids in one call is bad input (one statement timeout, the daily copy cap)');
select pg_temp.u('owner');
select is(pg_temp.try($$select public.create_test_from_template(pg_temp.id('A'), (select j from pg_temp.batch where k = 'tpl_owner'))$$), 'OK 1', 'from-template (database 1): an owner creates from a template');
select pg_temp.u('admin');
select is(pg_temp.try($$select public.create_test_from_template(pg_temp.id('A'), (select j from pg_temp.batch where k = 'tpl_admin'))$$), 'OK 1', 'from-template: an admin creates from a template');
select pg_temp.u('hm');
select matches(pg_temp.try($$select public.create_test_from_template(pg_temp.id('A'), (select j from pg_temp.batch where k = 'tpl'))$$), '^42501', 'from-template: a hiring manager cannot create a test');
select pg_temp.op();
select is(has_function_privilege('trace_candidate', 'public.create_test_from_template(uuid, jsonb)', 'EXECUTE')::text || '|' || has_function_privilege('trace_candidate', 'public.save_bank_draft(uuid, jsonb)', 'EXECUTE')::text, 'false|false', 'rpcs: the candidate role cannot execute either function');
insert into pg_temp.batch select 'bd_create_owner', jsonb_set(j, '{content,stem}', '"[synthetic] Owner bank MCQ"') from pg_temp.batch where k = 'bd_create';
insert into pg_temp.batch select 'bd_create_admin', jsonb_set(j, '{content,stem}', '"[synthetic] Admin bank MCQ"') from pg_temp.batch where k = 'bd_create';
insert into pg_temp.batch select 'bd_create_a2', jsonb_set(j, '{workspaceId}', to_jsonb(pg_temp.id('A2'))) from pg_temp.batch where k = 'bd_create';
insert into pg_temp.batch select 'bd_noflag', (j #- '{content,is_parameterised}') || '{"keyOptionId": null}'::jsonb from pg_temp.batch where k = 'bd_update';
insert into pg_temp.batch select 'bd_wrong_item', jsonb_set(j, '{itemId}', to_jsonb(pg_temp.id('bk1_item'))) from pg_temp.batch where k = 'bd_update';
select pg_temp.u('owner');
select is(pg_temp.try($$select public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_create_owner'))$$), 'OK 1', 'bank draft (database 1): an owner creates a bank draft');
select pg_temp.u('admin');
select is(pg_temp.try($$select public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_create_admin'))$$), 'OK 1', 'bank draft: an admin creates a bank draft');
select pg_temp.u('ws_recruiter');
select matches(pg_temp.try($$select public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_create'))$$), '^42501', 'bank draft (security 2): a workspace A2 recruiter cannot create in workspace A1');
select is(pg_temp.try($$select public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_create_a2'))$$), 'OK 1', 'bank draft: a workspace A2 recruiter creates in their own workspace');
select is(pg_temp.try($$insert into pg_temp.res select 'bd_ws', to_jsonb(public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_update')))$$), 'OK 1', 'bank draft: a workspace A2 recruiter''s edit of a workspace A1 draft runs');
select is((select j is null or j = 'null'::jsonb from pg_temp.res where k = 'bd_ws'), true, 'bank draft: and finds nothing (fence), answering null');
select matches(pg_temp.try($$select public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_clone'))$$), '^42501', 'bank draft: a workspace A2 recruiter cannot clone a workspace A1 item');
select pg_temp.u('hm');
select matches(pg_temp.try($$select public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_create'))$$), '^42501', 'bank draft: a hiring manager cannot create a bank draft');
select pg_temp.u('reviewer');
select is(pg_temp.try($$insert into pg_temp.res select 'bd_rv', to_jsonb(public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_update')))$$), 'OK 1', 'bank draft: a reviewer''s edit runs');
select is((select j is null or j = 'null'::jsonb from pg_temp.res where k = 'bd_rv'), true, 'bank draft: and changes nothing (only an author edits a draft)');
select pg_temp.u('b_admin');
select matches(pg_temp.try($$select public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_create'))$$), '^42501', 'bank draft: org B admin cannot create in org A');
select pg_temp.api(pg_temp.id('A'));
select matches(pg_temp.try($$select public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_create'))$$), '^42501 permission denied', 'bank draft: trace_api cannot execute it');
select pg_temp.u('recruiter');
select is(pg_temp.try($$insert into pg_temp.res select 'bd_wi', to_jsonb(public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_wrong_item')))$$), 'OK 1', 'bank draft: an edit naming another item runs');
select is((select j is null or j = 'null'::jsonb from pg_temp.res where k = 'bd_wi'), true, 'bank draft: and matches nothing (the version must belong to the named item)');
select is(pg_temp.try($$insert into pg_temp.res select 'bd_nf', to_jsonb(public.save_bank_draft(pg_temp.id('A'), (select j from pg_temp.batch where k = 'bd_noflag')))$$), 'OK 1', 'bank draft (database 3): an edit without is_parameterised is not parameterised (never a 23502)');
select is((select v.is_parameterised::text || '|' || (select count(*) from public.item_answer_keys as k where k.item_version_id = v.id) from public.item_versions as v where v.id = pg_temp.id('bd1')), 'false|0', 'bank draft: a null keyOptionId removes the key with the content edit');
select * from finish();
rollback;
