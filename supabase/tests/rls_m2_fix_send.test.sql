-- rls_m2_fix_send (M2 FIX stream B; docs/reviews/M2.md M2-REV-4, M2-REV-19; spec specs/m2-scheduling-invites.md §3.3, §6.3, R2-15, R3-6, E17): the 15-minute reclaim of private.claim_due_messages is bounded (reclaims column, 8 at most, then failed `reclaim_exhausted`), a stale claim whose provider call may have been accepted (the send_claim_id mark set by rotate_link_for_send or mark_send_started and not cleared by record_send_failure) ends failed `timeout` instead of a second link and email, and rotate_link_for_send / mark_send_started refuse a claim older than 12 minutes on the database clock. Fixture preamble copied from rls_m2_messages.test.sql. RED first. Synthetic data.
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
select plan(80);
-- Fixtures: ta = a 10x version (A1); drive ds (scheduled mode, slot s1 at +48 h with room for 40). Invitations i1 to i4
-- (candidates c1 to c4); their invites are claimed at now(), their reminders are not due during the test.
select pg_temp.pooltv('ta', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.drive('ds', 'ta', 'scheduled');
select pg_temp.slot('s1', 'ds', 48, 40);
update public.drives set status = 'scheduled' where id = pg_temp.id('ds');
select pg_temp.cand('c' || n, pg_temp.id('A'), pg_temp.id('A1')) from generate_series(1, 30) as n;
select pg_temp.dinv('i' || n, 'ds', 's1', 'c' || n) from generate_series(1, 4) as n;
-- claimed: what each claim returned. claim(p_now): the operator's claim (time travel, R2-8); wclaim(): the worker's.
create table pg_temp.claimed (org_id uuid, id uuid, claim_id uuid, reclaimed boolean, at timestamptz default clock_timestamp());
grant all on pg_temp.claimed to public;
create function pg_temp.claim(p_now timestamptz) returns int language plpgsql as $f$
declare v_n int;
begin
  perform pg_temp.op();
  insert into pg_temp.claimed (org_id, id, claim_id, reclaimed) select * from private.claim_due_messages(p_now, 1000);
  get diagnostics v_n = row_count;
  return v_n;
end
$f$;
create function pg_temp.wclaim() returns int language plpgsql as $f$
declare v_n int;
begin
  perform pg_temp.w('trace_messaging_worker', null);
  insert into pg_temp.claimed (org_id, id, claim_id, reclaimed) select * from private.claim_due_messages(null, 1000);
  get diagnostics v_n = row_count;
  perform pg_temp.op();
  return v_n;
end
$f$;
-- msg(invitation): its invite message. st(invitation): status|last_error_code|reclaims|attempts of that message (the
-- reclaims column is read through to_jsonb so the file runs, and fails, before the column exists). claims(invitation):
-- how many claims handed that message out.
create function pg_temp.msg(p_inv text) returns uuid language sql as $f$
  select m.id from public.outbound_messages as m where m.invitation_id = pg_temp.id(p_inv) and m.purpose = 'invite'
$f$;
create function pg_temp.st(p_inv text) returns text language sql as $f$
  select m.status || '|' || coalesce(m.last_error_code, '-') || '|' || coalesce(to_jsonb(m) ->> 'reclaims', '?') || '|'
    || m.attempts
  from public.outbound_messages as m where m.id = pg_temp.msg(p_inv)
$f$;
create function pg_temp.claims(p_inv text) returns int language sql as $f$
  select count(*)::int from pg_temp.claimed where id = pg_temp.msg(p_inv)
$f$;
-- as_worker(invitation, sql, role, org, claim): runs format(sql, org, message, claim) through try() as `role` (a worker
-- role bound to `org`, default the message's org; or trace_api), with the message's current claim unless one is given.
create function pg_temp.as_worker(p_inv text, p_sql text, p_role text default 'trace_messaging_worker',
  p_org uuid default null, p_claim uuid default null) returns text language plpgsql as $f$
declare v_org uuid; v_id uuid; v_claim uuid; v_r text;
begin
  perform pg_temp.op();
  select m.org_id, m.id, coalesce(p_claim, m.claim_id) into v_org, v_id, v_claim
  from public.outbound_messages as m where m.id = pg_temp.msg(p_inv);
  if p_role = 'trace_api' then
    perform pg_temp.api(coalesce(p_org, v_org));
  else
    perform pg_temp.w(p_role, coalesce(p_org, v_org));
  end if;
  v_r := pg_temp.try(format(p_sql, v_org, v_id, v_claim));
  perform pg_temp.op();
  return v_r;
end
$f$;
-- rot(invitation): rotate_link_for_send under the current claim; mark(...): mark_send_started; fail(...):
-- record_send_failure, by default from the delivery that made the provider call (p_started). Each returns try()'s text.
create function pg_temp.rot(p_inv text) returns text language sql as $f$
  select pg_temp.as_worker(p_inv, 'select private.rotate_link_for_send(%L, %L, %L, '
    || quote_literal(pg_temp.h('rot-' || p_inv || clock_timestamp()::text)) || ')')
$f$;
create function pg_temp.mark(p_inv text, p_role text default 'trace_messaging_worker', p_org uuid default null,
  p_claim uuid default null) returns text language sql as $f$
  select pg_temp.as_worker(p_inv, 'select private.mark_send_started(%L, %L, %L)', p_role, p_org, p_claim)
$f$;
create function pg_temp.fail(p_inv text, p_code text, p_final boolean, p_started boolean default true) returns text
language plpgsql as $f$
declare v_org uuid; v_id uuid; v_claim uuid; v_r text;
begin
  perform pg_temp.op();
  select m.org_id, m.id, m.claim_id into v_org, v_id, v_claim from public.outbound_messages as m
  where m.id = pg_temp.msg(p_inv);
  perform pg_temp.w('trace_messaging_worker', v_org);
  v_r := private.record_send_failure(v_org, v_id, v_claim, p_code, p_final, p_started);
  perform pg_temp.op();
  return coalesce(v_r, 'null');
end
$f$;
grant execute on function pg_temp.claim(timestamptz), pg_temp.wclaim(), pg_temp.msg(text), pg_temp.st(text),
  pg_temp.claims(text), pg_temp.as_worker(text, text, text, uuid, uuid), pg_temp.rot(text),
  pg_temp.mark(text, text, uuid, uuid), pg_temp.fail(text, text, boolean, boolean) to public;

-- ===== M2-REV-4: the 15-minute reclaim is bounded, and a provider call under a lost claim is never repeated =====
select pg_temp.claim(now());
select is(pg_temp.rot('i2'), 'OK 1', 'M2-REV-4 setup: the worker rotates i2''s link under its claim (its provider call follows)');
select is(pg_temp.rot('i3'), 'OK 1', 'M2-REV-4 setup: and i3''s');
select is(pg_temp.fail('i3', 'provider_unavailable', false), 'queued', 'M2-REV-4 setup: i3''s provider call failed and the failure is recorded under the claim');
select is(pg_temp.mark('i4'), 'OK 1', 'M2-REV-4: mark_send_started records a provider call about to start under the claim (a reminder''s path)');
select matches(pg_temp.mark('i4', 'trace_messaging_worker', null, gen_random_uuid()), '^42501 TRACE_GUARD: message not claimed', 'M2-REV-4: mark_send_started only under the current claim');
select matches(pg_temp.mark('i4', 'trace_messaging_worker', pg_temp.id('B')), '^42501 TRACE_GUARD: not the job org', 'R5-9: mark_send_started is bound to the job org');
select matches(pg_temp.mark('i4', 'trace_api'), '^42501 permission denied', 'R3-11: only the messaging worker marks a send');
select pg_temp.claim(now() + interval '16 minutes');
select is(pg_temp.st('i1'), 'queued|-|1|0', 'M2-REV-4: a stale claim that started no provider call is reclaimed and the reclaim is counted');
select is(pg_temp.st('i2'), 'failed|timeout|1|0', 'M2-REV-4: a stale claim whose provider call may have been accepted ends failed timeout (the recruiter resends)');
select is(pg_temp.claims('i2'), 1, 'M2-REV-4: so the reclaim hands it out no more (no second link, no second email)');
select is(pg_temp.st('i3'), 'queued|provider_unavailable|1|1', 'M2-REV-4: a recorded failure clears the provider-call mark, so the stale claim is reclaimed for a retry');
select is(pg_temp.st('i4'), 'failed|timeout|1|0', 'M2-REV-4: a mark_send_started mark is honoured the same way');
select pg_temp.claim(now() + make_interval(mins => 16 * k)) from generate_series(2, 7) as k;
select is(pg_temp.st('i1'), 'queued|-|7|0', 'M2-REV-4: seven reclaims with nothing recorded keep the row queued');
select is(pg_temp.claims('i1'), 8, 'M2-REV-4: handed out eight times in all (the claim and seven reclaims)');
select matches(pg_temp.try(format($$update public.outbound_messages set reclaims = 0 where id = %L$$, pg_temp.msg('i1'))), '^42501 TRACE_GUARD: reclaims only grow', 'M2-REV-4: the reclaim count never goes down');
update public.outbound_messages set queued_at = now() - interval '16 minutes' where id = pg_temp.msg('i1');
select pg_temp.wclaim();
select is(pg_temp.st('i1'), 'failed|reclaim_exhausted|8|0', 'M2-REV-4: the eighth stale claim (the worker''s) ends the row failed reclaim_exhausted (never sent), a code staff can see');
select is((select count(*)::int from public.audit_log where action = 'message.failed' and object_id = pg_temp.msg('i1') and actor_kind = 'system' and details ->> 'error_code' = 'reclaim_exhausted'), 1, 'R2-21, M2-REV-4: the capped failure is audited as the system with its code');
select is(pg_temp.claims('i1'), 8, 'M2-REV-4: and it is not handed out a ninth time');
select pg_temp.claim(now() + interval '128 minutes');
select is(pg_temp.st('i3'), 'failed|reclaim_exhausted|8|1', 'M2-REV-4: the operator path caps the same way (the last transient code gives way to reclaim_exhausted)');
select pg_temp.claim(now() + interval '1 day');
select is(pg_temp.claims('i1') + pg_temp.claims('i2') + pg_temp.claims('i3') + pg_temp.claims('i4'), 18, 'M2-REV-4: a failed row is never claimed again');

-- ===== M2-REV-19: the claim lease is fenced on the database clock (12 minutes, under the 15-minute reclaim) =====
-- i5 and i7 are claimed 13 minutes ago, i6 11 minutes ago (queued_at set on the operator path).
select pg_temp.dinv('i' || n, 'ds', 's1', 'c' || n) from generate_series(5, 7) as n;
select pg_temp.claim(now());
update public.outbound_messages set queued_at = now() - interval '13 minutes' where id in (pg_temp.msg('i5'), pg_temp.msg('i7'));
update public.outbound_messages set queued_at = now() - interval '11 minutes' where id = pg_temp.msg('i6');
select matches(pg_temp.rot('i5'), '^42501 TRACE_GUARD: claim lease expired', 'M2-REV-19: a claim older than 12 minutes on the database clock rotates nothing');
select is((select token_version from public.invitations where id = pg_temp.id('i5')), 1, 'M2-REV-19: the link is unchanged');
select is((select to_jsonb(m) ->> 'send_claim_id' from public.outbound_messages as m where m.id = pg_temp.msg('i5')), null, 'M2-REV-19: and no provider call is marked');
select matches(pg_temp.mark('i7'), '^42501 TRACE_GUARD: claim lease expired', 'M2-REV-19: mark_send_started has the same fence');
select is(pg_temp.rot('i6'), 'OK 1', 'M2-REV-19: an 11-minute-old claim still rotates');
select pg_temp.claim(now() + interval '16 minutes');
select is(pg_temp.st('i5'), 'queued|-|1|0', 'M2-REV-19: the fenced claim is left to the reclaim, which retries it');

-- ===== M2-REV-4 fix round 1 (db F1, sec F1): a second delivery of a marked claim starts no second provider call =====
select pg_temp.dinv('i' || n, 'ds', 's1', 'c' || n) from generate_series(8, 10) as n;
select pg_temp.claim(now());
select is(pg_temp.rot('i8'), 'OK 1', 'fix round 1 setup: the first rotation under i8''s claim');
select matches(pg_temp.rot('i8'), '^42501 TRACE_GUARD: send already started', 'M2-REV-4: a second rotation under a marked claim is refused (a redelivery after the provider call)');
select is((select token_version from public.invitations where id = pg_temp.id('i8')), 2, 'M2-REV-4: so the emailed link stays the working one');
select is(pg_temp.mark('i9'), 'OK 1', 'fix round 1 setup: i9''s provider call is marked');
select matches(pg_temp.mark('i9'), '^42501 TRACE_GUARD: send already started', 'M2-REV-4: a second mark under a marked claim is refused');
select matches(pg_temp.rot('i9'), '^42501 TRACE_GUARD: send already started', 'M2-REV-4: and so is a rotation after the mark');
select is(pg_temp.rot('i10'), 'OK 1', 'fix round 1 setup: i10 rotated');
select is(pg_temp.fail('i10', 'provider_unavailable', false), 'queued', 'fix round 1 setup: its provider call failed, recorded as transient');
select is(pg_temp.rot('i10'), 'OK 1', 'M2-REV-4: after a recorded transient failure the retry under the same claim rotates again');

-- ===== M2-REV-4 fix round 1 (db F3, sec F3): a late record_send corrects a reclaim's `timeout` =====
-- rsend(invitation, provider message id, claim): record_send as the worker, with the message's claim unless one is given.
create function pg_temp.rsend(p_inv text, p_pmid text, p_claim uuid default null) returns text language plpgsql as $f$
declare v_org uuid; v_id uuid; v_claim uuid; v_r text;
begin
  perform pg_temp.op();
  select m.org_id, m.id, coalesce(p_claim, m.claim_id) into v_org, v_id, v_claim from public.outbound_messages as m
  where m.id = pg_temp.msg(p_inv);
  perform pg_temp.w('trace_messaging_worker', v_org);
  v_r := private.record_send(v_org, v_id, v_claim, 'loadsim', p_pmid)::text;
  perform pg_temp.op();
  return v_r;
end
$f$;
grant execute on function pg_temp.rsend(text, text, uuid) to public;
select pg_temp.dinv('i' || n, 'ds', 's1', 'c' || n) from generate_series(11, 14) as n;
select pg_temp.claim(now());
select pg_temp.rot('i' || n) from generate_series(11, 14) as n;
select pg_temp.fail('i13', 'bad_recipient', true);
select pg_temp.fail('i14', 'timeout', true);
select pg_temp.claim(now() + interval '16 minutes');
select is(pg_temp.st('i11') || '|' || pg_temp.st('i12'), 'failed|timeout|1|0|failed|timeout|1|0', 'fix round 1 setup: the reclaim failed i11 and i12 timeout (their provider calls were marked)');
select is(pg_temp.rsend('i11', 'pm-late-11'), 'true', 'M2-REV-4: the late consumer of the marked claim records its send after the reclaim failed it timeout');
select is((select status || '|' || provider_message_id || '|' || coalesce(last_error_code, '-') || '|' || attempts from public.outbound_messages where id = pg_temp.msg('i11')), 'sent|pm-late-11|-|1', 'M2-REV-4: failed timeout -> sent with the provider id; the code is cleared');
select is((select status::text from public.invitations where id = pg_temp.id('i11')), 'sent', 'M2-REV-4: the invitation moves created -> sent');
select is((select count(*)::int from public.audit_log where action = 'message.sent' and object_id = pg_temp.msg('i11') and details ->> 'old_status' = 'failed'), 1, 'R2-21: the correction is audited as the system');
select is(pg_temp.rsend('i12', 'pm-late-12', gen_random_uuid()), 'false', 'M2-REV-4: not under another claim');
select is(pg_temp.rsend('i13', 'pm-late-13'), 'false', 'M2-REV-4: not for a row failed with another code');
select is(pg_temp.rsend('i14', 'pm-late-14'), 'false', 'M2-REV-4: not for a timeout the consumer recorded itself (no mark left)');
select matches(pg_temp.try(format($$update public.outbound_messages set status = 'sent', provider = 'loadsim', provider_message_id = 'pm-x13' where id = %L$$, pg_temp.msg('i13'))), '^42501 TRACE_GUARD: message status moves forward only', 'M2-REV-4: the guard allows failed -> sent only for a marked timeout');
select matches(pg_temp.try(format($$update public.outbound_messages set status = 'sent', provider = 'loadsim', provider_message_id = 'pm-x14' where id = %L$$, pg_temp.msg('i14'))), '^42501 TRACE_GUARD: message status moves forward only', 'M2-REV-4 fix round 2: nor for a timeout with no mark (a null send_claim_id)');
select matches(pg_temp.try(format($$update public.outbound_messages set status = 'sent', claim_id = null, provider = 'loadsim', provider_message_id = 'pm-x12' where id = %L$$, pg_temp.msg('i12'))), '^42501 TRACE_GUARD: message status moves forward only', 'M2-REV-4 fix round 2: nor when the update drops the claim');
select is(pg_temp.st('i12') || '|' || pg_temp.st('i13'), 'failed|timeout|1|0|failed|bad_recipient|0|1', 'M2-REV-4: the refused rows are unchanged');

-- ===== M2-REV-4 fix round 1 (db F4): marked and exhausted at once; the worker path's timeout is audited =====
select pg_temp.dinv('i15', 'ds', 's1', 'c15');
select pg_temp.claim(now());
update public.outbound_messages set reclaims = 7 where id = pg_temp.msg('i15');
select pg_temp.rot('i15');
update public.outbound_messages set queued_at = now() - interval '16 minutes' where id = pg_temp.msg('i15');
select pg_temp.wclaim();
select is(pg_temp.st('i15'), 'failed|timeout|8|0', 'M2-REV-4: a stale claim that is both marked and at the cap ends timeout (may have been delivered wins over never sent)');
select is((select count(*)::int from public.audit_log where action = 'message.failed' and object_id = pg_temp.msg('i15') and actor_kind = 'system' and details ->> 'error_code' = 'timeout'), 1, 'R2-21, M2-REV-4: the worker path''s timeout failure is audited as the system with its code');

-- ===== M2-REV-1 (stream A review-sec F3): no rotation or mark once the invitation's drive is not scheduled =====
-- Drive dc (scheduled, slot dcs at +48 h): i16's invite and i17's invite are claimed, then the recruiter cancels dc.
select pg_temp.drive('dc', 'ta', 'scheduled');
select pg_temp.slot('dcs', 'dc', 48, 5);
update public.drives set status = 'scheduled' where id = pg_temp.id('dc');
select pg_temp.dinv('i' || n, 'dc', 'dcs', 'c' || n) from generate_series(16, 17) as n;
select pg_temp.claim(now());
select pg_temp.u('recruiter');
select is(pg_temp.try(format($$update public.drives set status = 'cancelled' where id = %L$$, pg_temp.id('dc'))), 'OK 1', 'M2-REV-1 setup: the recruiter cancels drive dc after the claim');
select pg_temp.op();
select matches(pg_temp.rot('i16'), '^42501 TRACE_GUARD: invitation_closed', 'M2-REV-1: a claimed invite of a cancelled drive is not rotated (the consumer fails it invitation_closed, no send)');
select is((select token_version from public.invitations where id = pg_temp.id('i16')), 1, 'M2-REV-1: the link is unchanged');
select matches(pg_temp.mark('i17'), '^42501 TRACE_GUARD: invitation_closed', 'M2-REV-1: mark_send_started refuses the same way');

-- ===== sec F2 (M2 fix review): drive_invitations says when the last link may have been delivered =====
-- unsure(invitation): delivery_uncertain of its row in the drive list of ds, read by the owner at aal2 through trace_api.
create function pg_temp.unsure(p_inv text) returns boolean language sql as $f$
  select x.delivery_uncertain from private.drive_invitations(pg_temp.id('owner'), 'aal2', array['otp', 'totp'],
    pg_temp.id('ds'), null, null, 200) as x where x.invitation_id = pg_temp.id(p_inv)
$f$;
grant execute on function pg_temp.unsure(text) to public;
select pg_temp.api(pg_temp.id('A'));
select is(pg_temp.unsure('i12')::text || '|' || pg_temp.unsure('i14') || '|' || pg_temp.unsure('i13') || '|' || pg_temp.unsure('i11') || '|' || pg_temp.unsure('i1'), 'true|true|false|false|false', 'sec F2: delivery_uncertain is true only while the latest invite or reschedule is failed timeout (reclaim or consumer), not for another code, a corrected send or a planned invite');
-- A resend one minute later (the operator inserts its planned invite with that created_at: inside this one test
-- transaction now() never moves, so a real resend would tie with the failed invite on created_at).
select pg_temp.op();
select is(pg_temp.try(format($$insert into public.outbound_messages (org_id, workspace_id, drive_id, invitation_id, template_id, channel, purpose, idempotency_key, scheduled_for, created_at) select org_id, workspace_id, drive_id, invitation_id, template_id, channel, purpose, invitation_id || ':invite:1', now(), created_at + interval '1 minute' from public.outbound_messages where id = %L$$, pg_temp.msg('i12'))), 'OK 1', 'sec F2 setup: a later resend plans a new invite for i12');
select pg_temp.api(pg_temp.id('A'));
select is(pg_temp.unsure('i12'), false, 'sec F2: after the resend the new planned invite is the latest; the row is no longer uncertain');
select pg_temp.op();

-- ===== M2-REV-4 fix round 2 (sec 1, db B1, db B3): only the delivery that made the provider call may record a failure =====
-- mk(invitation): status|last_error_code|reclaims|attempts|the mark is this claim's, of its invite message.
create function pg_temp.mk(p_inv text) returns text language sql as $f$
  select pg_temp.st(p_inv) || '|' || coalesce(m.send_claim_id = m.claim_id, false)
  from public.outbound_messages as m where m.id = pg_temp.msg(p_inv)
$f$;
-- i18: delivery 1 rotates and sends and its outcome is lost; delivery 2 fails before its provider call; delivery 3
-- rotates. i19: the same for a reminder's mark. i20: nothing was marked.
select pg_temp.dinv('i' || n, 'ds', 's1', 'c' || n) from generate_series(18, 20) as n;
select pg_temp.claim(now());
select is(pg_temp.rot('i18'), 'OK 1', 'fix round 2 setup: delivery 1 rotates i18 (its provider call starts, its outcome is lost)');
select is(pg_temp.fail('i18', 'crypto_unavailable', false, false), 'send_started', 'M2-REV-4: delivery 2 fails before its own provider call: the marked claim is left to the reclaim (no retry)');
select is(pg_temp.mk('i18'), 'queued|-|0|0|true', 'M2-REV-4: and the row is unchanged: status, code, attempts and the mark');
select is(pg_temp.fail('i18', 'invitation_closed', true, false), 'send_started', 'M2-REV-4: a final failure before the provider call is refused the same way');
select is(pg_temp.fail('i18', 'unknown', true, null), 'send_started', 'M2-REV-4: an unknown p_send_started counts as not started');
select is(pg_temp.mk('i18'), 'queued|-|0|0|true', 'M2-REV-4: the row is still unchanged');
select matches(pg_temp.rot('i18'), '^42501 TRACE_GUARD: send already started', 'M2-REV-4: so delivery 3 rotates nothing');
select is((select token_version from public.invitations where id = pg_temp.id('i18')), 2, 'M2-REV-4: one rotation in all');
select is(pg_temp.mark('i19'), 'OK 1', 'fix round 2 setup: i19''s provider call is marked');
select is(pg_temp.fail('i19', 'provider_unavailable', false, false), 'send_started', 'M2-REV-4: the same for a mark_send_started mark');
select is(pg_temp.fail('i20', 'crypto_unavailable', false, false), 'queued', 'M2-REV-4: with no mark, a failure before the provider call is recorded as before');
select is(pg_temp.st('i20'), 'queued|crypto_unavailable|0|1', 'M2-REV-4: code and attempt counted');
select is(pg_temp.rot('i20'), 'OK 1', 'M2-REV-4: and its retry rotates');
select is(pg_temp.fail('i20', 'provider_unavailable', false, true), 'queued', 'M2-REV-4: the delivery that made the provider call records its transient failure');
select is(pg_temp.mk('i20'), 'queued|provider_unavailable|0|2|false', 'M2-REV-4: which clears the mark');
select is(pg_temp.rot('i20'), 'OK 1', 'M2-REV-4: so a real retry sends again');
-- A drive cancelled while the marked provider call runs (drive dd): the mark wins over invitation_closed.
select pg_temp.drive('dd', 'ta', 'scheduled');
select pg_temp.slot('dds', 'dd', 48, 5);
update public.drives set status = 'scheduled' where id = pg_temp.id('dd');
select pg_temp.dinv('i' || n, 'dd', 'dds', 'c' || n) from generate_series(21, 22) as n;
select pg_temp.claim(now());
select is(pg_temp.rot('i21') || '|' || pg_temp.mark('i22'), 'OK 1|OK 1', 'fix round 2 setup: i21 rotated and i22 marked');
select pg_temp.u('recruiter');
select is(pg_temp.try(format($$update public.drives set status = 'cancelled' where id = %L$$, pg_temp.id('dd'))), 'OK 1', 'fix round 2 setup: the recruiter cancels drive dd while both provider calls run');
select pg_temp.op();
select matches(pg_temp.rot('i21'), '^42501 TRACE_GUARD: send already started', 'M2-REV-4: a marked claim of a cancelled drive reads as send already started, never invitation_closed (the email may be out)');
select matches(pg_temp.mark('i22'), '^42501 TRACE_GUARD: send already started', 'M2-REV-4: mark_send_started the same way');
select is(pg_temp.rsend('i22', 'pm-cancel-22'), 'true', 'M2-REV-4: and the running call still records its send');
select pg_temp.claim(now() + interval '16 minutes');
select is(pg_temp.st('i18') || '|' || pg_temp.st('i19') || '|' || pg_temp.st('i21'), 'failed|timeout|1|0|failed|timeout|1|0|failed|timeout|1|0', 'M2-REV-4: the reclaim ends every marked row failed timeout');
select is(pg_temp.fail('i18', 'crypto_unavailable', true, false), 'null', 'M2-REV-4: after which a late failure records nothing (the claim no longer holds a queued row)');
select pg_temp.api(pg_temp.id('A'));
select is(pg_temp.unsure('i18'), true, 'M2-REV-4, sec F2: staff see that i18 may have been delivered');
select pg_temp.op();
select * from finish();
rollback;
