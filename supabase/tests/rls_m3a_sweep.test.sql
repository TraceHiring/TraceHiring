-- rls_m3a_sweep (spec specs/m3a-session-authority.md revision 3: §12 row rls_m3a_sweep; §1.6 DB-1, DB-14; §4.3 private.sweep_pending; §4.6 I-M3a-4; rules 1, 2). RED first: written from the spec before migration M3a-a. Synthetic data.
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
select plan(84);
-- Times are exact against now(), which is constant in this transaction. conn-v1 credits at most 1,800 s, so the slack of
-- a row past its deadline is 1,800 s + 60 s + 900 s settle (M3b L5) + 15 min = 2,760 s; a started invitation without a row adds the version's
-- total of 1,800 s = 4,560 s. Rows are read by their own ids with a large limit: other rows in the database do not count.
-- Fixtures (org A, version ta, total_time_seconds 1800), each <key> an invitation with a session id:
--   n1 no row, started 4,561 s ago; n2 no row, started exactly 4,560 s ago; n3 no row, started 1,900 s ago
--   p1 in_progress, deadline 2,761 s ago; p2 deadline exactly 2,760 s ago; p3 deadline in the future
--   p4 in_progress, deadline 2,761 s ago, credited the full 1,800 s; p5 in_progress, deadline 1 day ago
--   u1 suspended long ago; u2 suspended 2,761 s past its deadline
--   q1 submitted long ago; q2 auto_submitted long ago; q3 submitted 10 min ago; b1 as p5 in org B
select pg_temp.pooltv('ta', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.pooltv('tb', pg_temp.id('B'), pg_temp.id('BW'));
select pg_temp.started('n1', 'ta', now() - interval '5461 seconds');
select pg_temp.started('n2', 'ta', now() - interval '5460 seconds');
select pg_temp.started('n3', 'ta', now() - interval '1900 seconds');
select pg_temp.started('p1', 'ta', now() - interval '5461 seconds');
select pg_temp.started('p2', 'ta', now() - interval '5460 seconds');
select pg_temp.started('p3', 'ta', now() - interval '100 seconds');
select pg_temp.started('p4', 'ta', now() - interval '7261 seconds');
select pg_temp.started('p5', 'ta', now() - interval '2 days');
select pg_temp.started('u1', 'ta', now() - interval '2 days');
select pg_temp.started('u2', 'ta', now() - interval '5461 seconds');
select pg_temp.started('q1', 'ta', now() - interval '2 days');
select pg_temp.started('q2', 'ta', now() - interval '2 days');
select pg_temp.started('q3', 'ta', now() - interval '20 minutes');
select pg_temp.started('b1', 'tb', now() - interval '2 days');
-- row(key, deadline offset from the start in seconds, changes): the sessions row of a started invitation.
create function pg_temp.row_(p_key text, p_total int, p_over jsonb default '{}') returns text language plpgsql as $f$
declare v_start timestamptz;
begin
  perform pg_temp.op();
  select started_at into v_start from public.invitations where id = pg_temp.id(p_key);
  return pg_temp.sins(p_key, jsonb_build_object('server_deadline_at', v_start + make_interval(secs => p_total)) || p_over);
end
$f$;
-- at(key, seconds after the start): that instant, as text.
create function pg_temp.at_(p_key text, p_secs int) returns text language sql as $f$
  select (i.started_at + make_interval(secs => p_secs))::text from public.invitations as i where i.id = pg_temp.id(p_key)
$f$;
select is(pg_temp.row_('p1', 1800), 'OK 1', 'fixture: p1 in progress');
select is(pg_temp.row_('p2', 1800), 'OK 1', 'fixture: p2 in progress');
select is(pg_temp.row_('p3', 1800), 'OK 1', 'fixture: p3 in progress, deadline in the future');
select is(pg_temp.row_('p4', 3600, '{"credited_seconds": 1800, "credited_resumes": 3}'), 'OK 1', 'fixture: p4 in progress at the credit cap');
select is(pg_temp.row_('p5', 1800), 'OK 1', 'fixture: p5 in progress a day past its deadline');
select is(pg_temp.row_('b1', 1800), 'OK 1', 'fixture: b1 in progress in org B');
select is(pg_temp.row_('u1', 1800, jsonb_build_object('state', 'suspended_awaiting_reschedule', 'suspended_at', pg_temp.at_('u1', 900))), 'OK 1', 'fixture: u1 suspended long ago');
select is(pg_temp.row_('u2', 1800, jsonb_build_object('state', 'suspended_awaiting_reschedule', 'suspended_at', pg_temp.at_('u2', 900))), 'OK 1', 'fixture: u2 suspended');
select is(pg_temp.row_('q1', 1800, jsonb_build_object('state', 'submitted', 'submit_kind', 'candidate', 'submitted_at', pg_temp.at_('q1', 900))), 'OK 1', 'fixture: q1 submitted');
select is(pg_temp.row_('q2', 1800, jsonb_build_object('state', 'auto_submitted', 'submit_kind', 'deadline', 'submitted_at', pg_temp.at_('q2', 1801))), 'OK 1', 'fixture: q2 auto-submitted');
select is(pg_temp.row_('q3', 1800, jsonb_build_object('state', 'submitted', 'submit_kind', 'candidate', 'submitted_at', pg_temp.at_('q3', 600))), 'OK 1', 'fixture: q3 submitted ten minutes ago');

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
-- stages(key): what the sweep lists for that session, as trace_worker calls it (the cron is bound to no org).
create function pg_temp.stages(p_key text) returns text language plpgsql as $f$
declare v text;
begin
  perform pg_temp.w('trace_worker', null);
  select coalesce(string_agg(s.stage, ',' order by s.stage), 'none') into v
  from pg_temp.sweep_pending(1000000) as s where s.session_id = pg_temp.id(p_key || '_sid');
  perform pg_temp.op();
  return v;
end
$f$;

-- ===== The mirror stage: a started invitation without a row (DB-14) =====
select is(pg_temp.stages('n1'), 'session_mirror', 'DB-14: a started invitation without a row is replayed one second past start + total + creditMax + 60 s + 900 s settle (M3b L5) + 15 min');
select is(pg_temp.stages('n2'), 'none', 'DB-14: not at the exact boundary');
select is(pg_temp.stages('n3'), 'none', 'DB-14: nor just after its uncredited deadline (the session may still be earning credit)');

-- ===== The mirror stage: an in_progress row past its cap =====
select is(pg_temp.stages('p1'), 'session_mirror', 'an in_progress row is replayed one second past its deadline + creditMax + 60 s + 900 s settle (M3b L5) + 15 min');
select is(pg_temp.stages('p2'), 'none', 'not at the exact boundary');
select is(pg_temp.stages('p3'), 'none', 'a running session is never listed');
select is(pg_temp.stages('p4'), 'session_mirror', 'a session at the credit cap keeps the same slack after its moved deadline');
select is(pg_temp.stages('p5'), 'session_mirror', 'an in_progress row long past its deadline is only ever replayed: never scored, never banded');
select is(pg_temp.stages('b1'), 'session_mirror', 'the sweep covers every org');

-- ===== A suspended session is listed for nothing (DB-1, I-M3a-4: never scored or banded) =====
select is(pg_temp.stages('u1'), 'none', 'DB-1: an old suspended session reaches neither quality nor integrity, and has nothing to replay');
select is(pg_temp.stages('u2'), 'none', 'DB-1: nor a session suspended past its deadline and cap');

-- ===== The quality and integrity stages: submitted and auto_submitted only =====
select is(pg_temp.stages('q1'), 'integrity_band,quality_score', 'a submitted session without cards is listed for both stages, separately (rule 1)');
select is(pg_temp.stages('q2'), 'integrity_band,quality_score', 'and an auto-submitted one');
select is(pg_temp.stages('q3'), 'none', 'a session submitted ten minutes ago is still with the queue');
-- A suspended session that becomes final in M3b is out of scope: in M3a nothing moves it (rls_m3a_sessions).
select is(pg_temp.supd('p3', jsonb_build_object('mirror_seq', 2, 'state', 'suspended_awaiting_reschedule', 'suspended_at', now())), 'OK 1', 'setup: p3 is suspended by a progress mirror');
select is(pg_temp.stages('p3'), 'none', 'DB-1: a session suspended today is listed for nothing');
select is(pg_temp.supd('p1', '{"mirror_seq": 2, "chain_length": 3, "chain_head": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}'), 'OK 1', 'setup: a late progress mirror for p1');
select is(pg_temp.stages('p1'), 'session_mirror', 'a progress mirror that leaves the row in progress does not hide it from the replay');

-- ===== Shape kept from D1 (rls_d1_sweep pins the ACL, the pinned search_path and the round-robin) =====
select pg_temp.op();
select is((select pg_get_function_result(p.oid) from pg_catalog.pg_proc as p where p.oid = 'private.sweep_pending_mirror(integer)'::regprocedure), 'TABLE(org_id uuid, session_id uuid, ruleset_version_id uuid, stage text)', 'the result is unchanged (sweep.ts reads it)');
select is((select pg_get_function_result(p.oid) from pg_catalog.pg_proc as p where p.oid = 'private.sweep_pending_scoring(integer)'::regprocedure), 'TABLE(org_id uuid, session_id uuid, ruleset_version_id uuid, stage text)', 'the result is unchanged (sweep.ts reads it)');
select is((select pg_get_function_result(p.oid) from pg_catalog.pg_proc as p where p.oid = 'private.sweep_pending_integrity(integer)'::regprocedure), 'TABLE(org_id uuid, session_id uuid, ruleset_version_id uuid, stage text)', 'the result is unchanged (sweep.ts reads it)');
select is((select count(*)::int from pg_temp.sweep_pending(1000000) as s join public.sessions as x on x.id = s.session_id where x.state = 'suspended_awaiting_reschedule'), 0, 'DB-1: no suspended session of any org is listed');
select is((select count(*)::int from pg_temp.sweep_pending(1000000) as s join public.sessions as x on x.id = s.session_id where s.stage <> 'session_mirror' and x.state not in ('submitted', 'auto_submitted')), 0, 'DB-1: only submitted and auto_submitted sessions are listed for quality or integrity');
select is((select count(*)::int from pg_temp.sweep_pending(1000000) as s where s.ruleset_version_id is distinct from (select v.ruleset_version_id from public.invitations as i join public.test_versions as v on v.org_id = i.org_id and v.id = i.test_version_id where i.session_id = s.session_id and i.org_id = s.org_id)), 0, 'every row carries its own version''s ruleset');
select is((select count(*)::int from pg_catalog.pg_index as x where x.indrelid = 'public.sessions'::regclass and pg_get_indexdef(x.indexrelid) ~ '\(server_deadline_at\) WHERE \(state = ''in_progress''::text\)$'), 1, 'DB-14: the partial index on the deadline of in_progress rows');
select is((select count(*)::int from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_candidate', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker']) as r where has_function_privilege(r, 'private.sweep_pending_mirror(integer)', 'EXECUTE')), 0, 'DB2-5: the recreated function is callable by trace_worker only: sweep_pending_mirror');
select is((select count(*)::int from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_candidate', 'trace_worker', 'trace_integrity_worker', 'trace_messaging_worker']) as r where has_function_privilege(r, 'private.sweep_pending_scoring(integer)', 'EXECUTE')), 0, 'DB2-5: the recreated function is callable by trace_quality_worker only: sweep_pending_scoring');
select is((select count(*)::int from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_candidate', 'trace_worker', 'trace_quality_worker', 'trace_messaging_worker']) as r where has_function_privilege(r, 'private.sweep_pending_integrity(integer)', 'EXECUTE')), 0, 'DB2-5: the recreated function is callable by trace_integrity_worker only: sweep_pending_integrity');

-- ===== Sweep memory (W1-14): private.sweep_marks, written by private.sweep_mark only =====
-- A listed row that was replayed, or that has nothing to replay, is left out for 3 hours, so a stuck row neither costs a
-- queue message every minute nor holds a slot. Marks are throttling memory only: losing one costs one more replay.
-- mark(role, org key, session key, stage): one mark through the function, as that role with no job org (the cron).
create function pg_temp.mark(p_role text, p_org text, p_key text, p_stage text, p_extra jsonb default '{}') returns text language plpgsql as $f$
declare v text;
begin
  perform pg_temp.w(p_role, null);
  v := pg_temp.try(format('do $d$ begin if private.sweep_mark(%L::jsonb) <> 1 then raise exception ''marked nothing''; end if; end $d$',
    jsonb_build_array(jsonb_build_object('org_id', pg_temp.id(p_org), 'session_id', pg_temp.id(p_key || '_sid'), 'stage', p_stage) || p_extra)));
  perform pg_temp.op();
  return v;
end
$f$;
-- marks(key): the marks of a session, as the owner sees them: stage and age in seconds.
create function pg_temp.marks(p_key text) returns text language sql as $f$
  select coalesce(string_agg(m.stage || '@' || extract(epoch from now() - m.marked_at)::int, ',' order by m.stage), 'none')
  from private.sweep_marks as m where m.session_id = pg_temp.id(p_key || '_sid')
$f$;
-- age(key, seconds): every mark of the session becomes that old.
create function pg_temp.age_(p_key text, p_secs int) returns void language sql as $f$
  update private.sweep_marks set marked_at = now() - make_interval(secs => p_secs) where session_id = pg_temp.id(p_key || '_sid')
$f$;
select is((select c.relrowsecurity from pg_catalog.pg_class as c where c.oid = 'private.sweep_marks'::regclass), true, 'W1-14: row level security is on');
select is((select count(*)::int from pg_catalog.pg_policy as p where p.polrelid = 'private.sweep_marks'::regclass), 0, 'W1-14: and has no policy, so nothing but the owner reads or writes the table');
select is((select coalesce(string_agg(distinct coalesce(r.rolname, 'PUBLIC'), ','), 'none') from pg_catalog.pg_class as c cross join lateral aclexplode(c.relacl) as a left join pg_catalog.pg_roles as r on r.oid = a.grantee where c.oid = 'private.sweep_marks'::regclass and a.grantee <> c.relowner), 'none', 'W1-14: no role but the owner holds a privilege on the table');
select is((select string_agg(a.attname, ',' order by x.ord) from pg_catalog.pg_index as i cross join lateral unnest(i.indkey::int2[]) with ordinality as x(attnum, ord) join pg_catalog.pg_attribute as a on a.attrelid = i.indrelid and a.attnum = x.attnum where i.indrelid = 'private.sweep_marks'::regclass and i.indisprimary), 'org_id,session_id,stage', 'W1-14: one mark per org, session and stage');
select is((select c.confrelid::regclass::text || ':' || c.confdeltype::text from pg_catalog.pg_constraint as c where c.conrelid = 'private.sweep_marks'::regclass and c.contype = 'f'), 'invitations:c', 'W1-14: a mark belongs to an invitation and never blocks its deletion');
select is((select p.prosecdef::text || '/' || p.provolatile::text || '/' || array_to_string(p.proconfig, ',') from pg_catalog.pg_proc as p where p.oid = 'private.sweep_mark(jsonb)'::regprocedure), 'true/v/search_path=""', 'W1-14: sweep_mark is a DEFINER with an empty search path');
select is((select coalesce(string_agg(r, ',' order by r), 'none') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_candidate', 'trace_candidate_gateway', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_authoring_worker', 'trace_admin_worker', 'trace_messaging_worker']) as r where has_function_privilege(r, 'private.sweep_mark(jsonb)', 'EXECUTE')), 'trace_integrity_worker,trace_quality_worker,trace_worker', 'W1-14, M4 B-6: trace_worker and the two scoring roles may call sweep_mark');
select is((select p.prosrc ~ '(^|[^a-z_])(quality|integrity)[.][a-z_]' from pg_catalog.pg_proc as p where p.oid = 'private.sweep_mark(jsonb)'::regprocedure), false, 'W1-14, rule 1: its body names neither quality.* nor integrity.*');
select is((select string_agg(r || ':' || left(pg_temp.mark(r, 'A', 'n1', 'session_mirror'), 23), ',') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_candidate', 'trace_authoring_worker', 'trace_admin_worker', 'trace_messaging_worker']) as r where pg_temp.mark(r, 'A', 'n1', 'session_mirror') !~ '^42501 permission denied'), null, 'W1-14: every other role is refused when it calls sweep_mark');
select pg_temp.w('trace_worker', pg_temp.id('A'));
select matches(pg_temp.try('select 1 from private.sweep_marks'), '^42501 permission denied', 'W1-14: trace_worker cannot read the table itself');
select matches(pg_temp.try(format('insert into private.sweep_marks (org_id, session_id, stage) values (%L, %L, %L)', pg_temp.id('A'), pg_temp.id('n1_sid'), 'session_mirror')), '^42501 permission denied', 'W1-14: nor insert');
select matches(pg_temp.try('update private.sweep_marks set marked_at = now()'), '^42501 permission denied', 'W1-14: nor update');
select matches(pg_temp.try('delete from private.sweep_marks'), '^42501 permission denied', 'W1-14: nor delete');
select pg_temp.op();

-- A mark hides its own stage of its own session, for every branch of the function.
select is(pg_temp.mark('trace_worker', 'A', 'n1', 'session_mirror'), 'OK 0', 'W1-14: trace_worker marks a started invitation without a row, with no job org');
select is(pg_temp.stages('n1'), 'none', 'W1-14: which the sweep then leaves out');
select is(pg_temp.stages('p5'), 'session_mirror', 'W1-14: and only that session');
select is(pg_temp.mark('trace_worker', 'A', 'p5', 'session_mirror'), 'OK 0', 'W1-14: an in_progress row past its cap is marked');
select is(pg_temp.stages('p5'), 'none', 'W1-14: and left out');
select is(pg_temp.mark('trace_worker', 'B', 'b1', 'session_mirror'), 'OK 0', 'W1-14: a session of another org too');
select is(pg_temp.stages('b1'), 'none', 'W1-14: and left out');
select is(pg_temp.mark('trace_worker', 'A', 'q1', 'quality_score'), 'OK 0', 'W1-14: a submitted session is marked for one stage');
select is(pg_temp.stages('q1'), 'integrity_band', 'W1-14: the other stage stays listed (rule 1: two stages, two marks)');
select is(pg_temp.mark('trace_worker', 'A', 'q1', 'integrity_band'), 'OK 0', 'W1-14: then for the other');
select is(pg_temp.stages('q1'), 'none', 'W1-14: and neither is listed');
select is(pg_temp.stages('q2'), 'integrity_band,quality_score', 'W1-14: an unmarked submitted session keeps both');

-- Three hours: longer than one message lives in the queue (15 retries, 6,930 s), then the row is tried again.
select pg_temp.age_('n1', 10799);
select is(pg_temp.stages('n1'), 'none', 'W1-14: a mark holds for one second short of 3 hours');
select pg_temp.age_('n1', 10800);
select is(pg_temp.stages('n1'), 'session_mirror', 'W1-14: at 3 hours the row is listed again');
select pg_temp.age_('q1', 10800);
select is(pg_temp.stages('q1'), 'integrity_band,quality_score', 'W1-14: and so are both stages of a submitted session');
select pg_temp.age_('p5', 60);
select is(pg_temp.mark('trace_worker', 'A', 'n1', 'session_mirror', jsonb_build_object('marked_at', now() + interval '1 year')), 'OK 0', 'W1-14: an expired mark is renewed');
select is(pg_temp.marks('n1'), 'session_mirror@0', 'W1-14: with the time of the database, whatever the caller sends');
select is(pg_temp.marks('q1'), 'none', 'W1-14: the same call purges the expired marks of other sessions');
select is(pg_temp.marks('p5'), 'session_mirror@60', 'W1-14: and keeps the ones that still hold');

-- What the function refuses or ignores.
select pg_temp.w('trace_worker', null);
select is(private.sweep_mark('[]'), 0, 'W1-14: an empty batch marks nothing');
select is(private.sweep_mark(jsonb_build_array(jsonb_build_object('org_id', pg_temp.id('B'), 'session_id', pg_temp.id('n1_sid'), 'stage', 'session_mirror'))), 0, 'W1-14: a session under another org is not marked');
select is(private.sweep_mark(jsonb_build_array(jsonb_build_object('org_id', pg_temp.id('A'), 'session_id', gen_random_uuid(), 'stage', 'session_mirror'))), 0, 'W1-14: nor an unknown session, which is no error');
select is(private.sweep_mark((select jsonb_agg(jsonb_build_object('org_id', pg_temp.id('A'), 'session_id', pg_temp.id('q2_sid'), 'stage', s)) from unnest(array['quality_score', 'integrity_band', 'quality_score']) as s)), 2, 'W1-14: one call marks a batch, and a row named twice counts once');
select matches(pg_temp.try(format('select private.sweep_mark(%L)', jsonb_build_array(jsonb_build_object('org_id', pg_temp.id('A'), 'session_id', pg_temp.id('n1_sid'), 'stage', 'reject')))), '^23514', 'W1-14: a stage the sweep does not know is refused');
select matches(pg_temp.try('select private.sweep_mark(null)'), '^22023', 'W1-14: null is refused');
select matches(pg_temp.try($$select private.sweep_mark('{"org_id": 1}')$$), '^22023', 'W1-14: anything but an array is refused');
select matches(pg_temp.try($$select private.sweep_mark((select jsonb_agg('{}'::jsonb) from generate_series(1, 501)))$$), '^22023', 'W1-14: more rows than one sweep can list are refused');
select pg_temp.op();

-- A stuck row frees its slot: the no-fresh-mark test sits inside each branch, before the round-robin and the limit.
create table pg_temp.first_ as select * from pg_temp.sweep_pending(1);
grant select on pg_temp.first_ to trace_worker;
select is((select count(*)::int from pg_temp.first_), 1, 'setup: the sweep of one slot lists a row');
select pg_temp.w('trace_worker', null);
select is(private.sweep_mark((select jsonb_agg(jsonb_build_object('org_id', f.org_id, 'session_id', f.session_id, 'stage', f.stage)) from pg_temp.first_ as f)), 1, 'setup: which is marked');
select pg_temp.op();
select is((select count(*)::int || '/' || count(*) filter (where (s.session_id, s.stage) in (select f.session_id, f.stage from pg_temp.first_ as f)) from pg_temp.sweep_pending(1) as s), '1/0', 'W1-14: the one slot goes to the next row, not to the marked one');

-- Lock order (database review M-1): every new mark takes a KEY SHARE lock on its invitation (the foreign key), and the
-- drive functions that lock many invitations do so in id order (invitations_follow_end, drives_cancel_messages). Marks are
-- written in the same order, so a sweep and a deadline change cannot deadlock. Rows land in the table as they are inserted.
delete from private.sweep_marks;
select pg_temp.w('trace_worker', null);
select is(private.sweep_mark((select jsonb_agg(jsonb_build_object('org_id', pg_temp.id('A'), 'session_id', pg_temp.id(k || '_sid'), 'stage', 'session_mirror')) from unnest(array['n1', 'n2', 'n3', 'p1', 'p2', 'p3', 'p4', 'p5', 'u1', 'u2']) as k)), 10, 'setup: ten sessions are marked in one call');
select pg_temp.op();
select is((select array_agg(i.id order by m.ctid) from private.sweep_marks as m join public.invitations as i on i.org_id = m.org_id and i.session_id = m.session_id), (select array_agg(i.id order by i.id) from private.sweep_marks as m join public.invitations as i on i.org_id = m.org_id and i.session_id = m.session_id), 'DB review M-1: marks lock their invitations in id order, as the drive functions do');
select * from finish();
rollback;
