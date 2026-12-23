-- rls_m2_api_statements (DB-B2-8; spec specs/m2-scheduling-invites.md §3.3 trace_api column, R5-47, R5-63, R5-66 a, b, d):
-- trace_api statements services/api exports, copied verbatim (kept so by the drift tests below; candidate/store.ts SQL: invitation, window,
-- recipient, orgKey, moveGrantExp, portalSlots, selfReschedule, resolve, markExpired; candidates/org-keys.ts ORG_KEY_SQL;
-- webhooks/ses.ts RECORD_SQL; drives/backend.ts DRIVE_INVITATIONS_SQL), run as trace_api with trace.api_org_id set:
-- allowed cases and a denied case per statement for another org's invitation (SQL.resolve, SQL.markExpired added in
-- W2M-2; their branches, drive vs D1 rows and each status, in W2D-5; M2-REV-10 aligned SQL.markExpired with R3-3, R4-4
-- and R5-48, with `guard:` cases for the D1 refusal and the seats the booking trigger released). A cross-org denied case on invitations binds org B's own row under the org A binding, so only RLS stops it,
-- and an "RLS proof" case runs the same statement through pg_temp.unpoliced to show it reaches the row once the
-- trace_api policies are opened (W2D-3). Synthetic data. Not generated. Drift is checked in two halves:
-- services/api/src/modules/candidate/sql-drift.test.ts keeps the snapshot
-- services/api/src/modules/candidate/sql-statements.snapshot.json equal to the TS exports, and
-- scripts/test/api-sql-drift.test.mjs keeps every case here equal to that snapshot (labels, heads, plan count). The
-- exported statements still without a case are listed in the snapshot's `notCopied`, each with its text and a reason.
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
-- unpoliced(org, sql) (W2D-3): what one statement does as trace_api bound to <org> when the two trace_api policies on
-- invitations (invitations_select_api, invitations_update_api) are opened to every row. It runs in a subtransaction
-- that is always rolled back (the TT001 raise), so the policies come back and nothing the statement wrote survives;
-- it returns try()'s result. A cross-org "denied" case is real only if its statement, run here, reaches the row.
-- Opening only the UPDATE policy is not enough: Postgres also applies the SELECT policy to the rows an UPDATE's WHERE
-- reads (tried on 2026-12-08: every proof then stays 'OK 0').
create function pg_temp.unpoliced(p_org uuid, p_sql text) returns text language plpgsql as $f$
declare v_r text;
begin
  begin
    perform pg_temp.op();
    alter policy invitations_select_api on public.invitations using (true);
    alter policy invitations_update_api on public.invitations using (true) with check (true);
    perform pg_temp.api(p_org);
    v_r := pg_temp.try(p_sql);
    raise exception using errcode = 'TT001', message = 'trace_test: undo the opened policies';
  exception when sqlstate 'TT001' then
    null;
  end;
  return v_r;
end
$f$;
grant execute on function pg_temp.unpoliced(uuid, text) to public;
grant execute on function pg_temp.pooltv(text, uuid, uuid, int), pg_temp.drive(text, text, text, text),
  pg_temp.slot(text, text, numeric, int), pg_temp.cand(text, uuid, uuid, text), pg_temp.dinv(text, text, text, text),
  pg_temp.consent(text), pg_temp.session(text, text, int) to public;

-- Fixtures (the rls_m2_reschedule set, smaller): ta = a 10x version; drive ds (scheduled) with slots s1 (+48 h), s2 (+72 h),
-- s3 (+1 h), sx (+96 h, full); org B's own version, drive and invitation bi1; i9 a submitted drive row.
select pg_temp.pooltv('ta', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.drive('ds', 'ta', 'scheduled');
select pg_temp.slot('s1', 'ds', 48, 10);
select pg_temp.slot('s2', 'ds', 72, 10);
select pg_temp.slot('s3', 'ds', 1, 10);
select pg_temp.slot('sx', 'ds', 96, 1);
update public.drives set status = 'scheduled' where id = pg_temp.id('ds');
select pg_temp.cand('c' || n, pg_temp.id('A'), pg_temp.id('A1')) from generate_series(1, 9) as n;
select pg_temp.dinv('i1', 'ds', 's1', 'c1');
select pg_temp.dinv('i4', 'ds', 's1', 'c4');
select pg_temp.dinv('i7', 'ds', 'sx', 'c7');
select pg_temp.dinv('i8', 'ds', 's1', 'c8');
select pg_temp.dinv('i9', 'ds', 's1', 'c9');
select pg_temp.dinv('i6', 'ds', 's1', 'c6');
select pg_temp.consent('i8');
select pg_temp.consent('i9');
-- i9: session id, started, the mirror's sessions row, submitted (the D1 order on the real roles).
select pg_temp.api(pg_temp.id('A'));
select pg_temp.fixture_session(pg_temp.id('i9'), gen_random_uuid());
update public.invitations set status = 'started', started_at = now() where id = pg_temp.id('i9');
-- The ruleset version is read on the operator path (trace_worker has no grant on test_versions), then the mirror's
-- sessions row is written as trace_worker.
select pg_temp.op();
select set_config('trace_test.i9_ruleset', (select v.ruleset_version_id::text from public.invitations as i
  join public.test_versions as v on v.id = i.test_version_id where i.id = pg_temp.id('i9')), true);
select pg_temp.w('trace_worker', pg_temp.id('A'));
insert into public.sessions (id, org_id, test_version_id, ruleset_version_id, invitation_id, consent_id, state,
    submit_kind, adult_confirmed_at_start, started_at, server_deadline_at, submitted_at, mirror_seq, receipt_ref)
  select i.session_id, i.org_id, i.test_version_id, current_setting('trace_test.i9_ruleset')::uuid, i.id,
    pg_temp.id('i9_consent'), 'submitted', 'candidate', true, now(), now() + interval '31 minutes', now(), 1, 'RCPTAPI01'
  from public.invitations as i where i.id = pg_temp.id('i9');
update public.invitations set status = 'submitted' where id = pg_temp.id('i9');
select pg_temp.op();
select pg_temp.pooltv('tb', pg_temp.id('B'), pg_temp.id('BW'));
select pg_temp.drive('db', 'tb', 'scheduled');
select pg_temp.slot('b1', 'db', 48, 10);
update public.drives set status = 'scheduled' where id = pg_temp.id('db');
select pg_temp.cand('cb1', pg_temp.id('B'), pg_temp.id('BW'));
select pg_temp.dinv('bi1', 'db', 'b1', 'cb1');
-- bi3: org B, consented, session id set with a grant one hour ahead (the cross-org moveGrantExp target), written by
-- trace_api bound to org B (D1 order). bi2 (the cross-org setSessionId target) left with that statement: the candidate
-- gateway's consent mints the session id now (M3a A-17, A-18; rls_m3a_gateway.test.sql).
select pg_temp.cand('cb3', pg_temp.id('B'), pg_temp.id('BW'));
select pg_temp.dinv('bi3', 'db', 'b1', 'cb3');
select pg_temp.consent('bi3');
select pg_temp.api(pg_temp.id('B'));
select pg_temp.fixture_session(pg_temp.id('bi3'), gen_random_uuid(), now() + interval '1 hour');
select pg_temp.op();
-- W2D-5 fixtures (org A). Drive de (scheduled, slots e1 and, for i13 only, e2): i2 sent; i3 consented, no session id; i5 consented with a
-- session id whose grant passed a minute ago (no sessions row); i10 revoked by the owner; i11 (M2-REV-10) like i5 but
-- with the mirror's sessions row; i12 like i5 but started (a running test is never cut short); i13 blocked_age.
-- D1 rows (drive_id null): d1a created; d1s consented with a session id (the guard
-- defaults its grant).
select pg_temp.drive('de', 'ta', 'scheduled');
select pg_temp.slot('e1', 'de', 48, 20);
update public.drives set status = 'scheduled' where id = pg_temp.id('de');
select pg_temp.cand('c10', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.dinv('i2', 'de', 'e1', 'c2');
select pg_temp.dinv('i3', 'de', 'e1', 'c3');
select pg_temp.dinv('i5', 'de', 'e1', 'c5');
select pg_temp.dinv('i10', 'de', 'e1', 'c10');
select pg_temp.cand('c11', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.dinv('i11', 'de', 'e1', 'c11');
select pg_temp.cand('c12', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.dinv('i12', 'de', 'e1', 'c12');
select pg_temp.cand('c13', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.slot('e2', 'de', 72, 20);
select pg_temp.dinv('i13', 'de', 'e2', 'c13');
-- d1inv(key, version key, expires_at): a D1 invitation (no drive) on the operator path. Records <key>.
create function pg_temp.d1inv(p_key text, p_tv text, p_expires timestamptz) returns uuid language plpgsql as $f$
declare v_id uuid;
begin
  perform pg_temp.op();
  insert into public.invitations (org_id, workspace_id, test_id, test_version_id, candidate_label, contact_email,
      link_token_hash, adult_confirmed_by_inviter, status, expires_at)
    select v.org_id, t.workspace_id, v.test_id, v.id, 'Candidate 0', 'm2-api-' || p_key || '@example.test',
      pg_temp.h('l-' || p_key), true, 'created', p_expires
    from public.test_versions as v join public.tests as t on t.org_id = v.org_id and t.id = v.test_id
    where v.id = pg_temp.id(p_tv)
    returning id into v_id;
  insert into pg_temp.ids values (p_key, v_id);
  return v_id;
end
$f$;
select pg_temp.d1inv('d1a', 'ta', now() + interval '1 day');
select pg_temp.d1inv('d1s', 'ta', now() + interval '1 day');
select pg_temp.consent('i3');
select pg_temp.consent('i5');
select pg_temp.consent('i11');
select pg_temp.consent('i12');
select pg_temp.consent('d1s');
select pg_temp.api(pg_temp.id('A'));
update public.invitations set status = 'sent' where id = pg_temp.id('i2');
-- i8: the session id with a grant one hour ahead, as a minted consent leaves it (the moveGrantExp target).
select pg_temp.fixture_session(pg_temp.id('i8'), gen_random_uuid(), now() + interval '1 hour');
select pg_temp.fixture_session(pg_temp.id('i5'), gen_random_uuid(), now() - interval '1 minute');
select pg_temp.fixture_session(pg_temp.id('d1s'), gen_random_uuid());
select pg_temp.fixture_session(pg_temp.id('i11'), gen_random_uuid(), now() - interval '1 minute');
select pg_temp.fixture_session(pg_temp.id('i12'), gen_random_uuid(), now() - interval '1 minute');
update public.invitations set status = 'started', started_at = now() - interval '5 minutes' where id = pg_temp.id('i12');
update public.invitations set status = 'otp_verified' where id = pg_temp.id('i13');
select pg_temp.cand_adult(false, pg_temp.id('i13'));
-- i11: the mirror's sessions row exists (a lagging sessionStarted left the invitation otp_verified), written as trace_worker.
select pg_temp.op();
select set_config('trace_test.i11_ruleset', (select v.ruleset_version_id::text from public.invitations as i
  join public.test_versions as v on v.id = i.test_version_id where i.id = pg_temp.id('i11')), true);
select pg_temp.w('trace_worker', pg_temp.id('A'));
insert into public.sessions (id, org_id, test_version_id, ruleset_version_id, invitation_id, consent_id, state,
    submit_kind, adult_confirmed_at_start, started_at, server_deadline_at, submitted_at, mirror_seq, receipt_ref)
  select i.session_id, i.org_id, i.test_version_id, current_setting('trace_test.i11_ruleset')::uuid, i.id,
    pg_temp.id('i11_consent'), 'in_progress', null, true, now() - interval '20 minutes', now() + interval '11 minutes',
    null, 1, 'RCPTAPI11'
  from public.invitations as i where i.id = pg_temp.id('i11');
select pg_temp.u('owner');
update public.invitations set status = 'revoked' where id = pg_temp.id('i10');
select pg_temp.op();
insert into public.org_keys (org_id, purpose, key_version, kms_key_ref, wrapped_dek) values
  (pg_temp.id('A'), 'contacts', 1, 'dev:1', 'AAAAAAAAAAAAAAAAAAAAAA=='),
  (pg_temp.id('A'), 'bidx', 1, 'dev:1', 'AAAAAAAAAAAAAAAAAAAAAA=='),
  (pg_temp.id('B'), 'contacts', 1, 'dev:1', 'AAAAAAAAAAAAAAAAAAAAAA==');

select plan(73);
select pg_temp.api(pg_temp.id('A'));
select is((select count(*)::int from (select id, org_id, status::text as status, candidate_id, session_id, to_char(started_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as started_at, test_version_id, candidate_label, contact_email, adult_confirmed_by_inviter, adult_self_declared, to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as expires_at, drive_id, to_char(session_grant_exp at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as session_grant_exp from public.invitations where org_id = (pg_temp.id('A')) and id = (pg_temp.id('i1'))) as x), 1, 'SQL.invitation: reads its own org drive row with drive_id and session_grant_exp');
select is((select count(*)::int from (select id, org_id, status::text as status, candidate_id, session_id, to_char(started_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as started_at, test_version_id, candidate_label, contact_email, adult_confirmed_by_inviter, adult_self_declared, to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as expires_at, drive_id, to_char(session_grant_exp at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as session_grant_exp from public.invitations where org_id = (pg_temp.id('B')) and id = (pg_temp.id('bi1'))) as x), 0, 'SQL.invitation: denied: org B''s own row under the org A binding (RLS)');
select is(pg_temp.unpoliced(pg_temp.id('A'), 'select id, org_id, status::text as status, candidate_id, session_id, to_char(started_at at time zone ''UTC'', ''YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'') as started_at, test_version_id, candidate_label, contact_email, adult_confirmed_by_inviter, adult_self_declared, to_char(expires_at at time zone ''UTC'', ''YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'') as expires_at, drive_id, to_char(session_grant_exp at time zone ''UTC'', ''YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'') as session_grant_exp from public.invitations where org_id = (pg_temp.id(''B'')) and id = (pg_temp.id(''bi1''))'), 'OK 1', 'SQL.invitation: RLS proof: the denied read reaches the org B row once the trace_api policies are opened (rolled back)');
select is((select count(*)::int from (select mode::text as mode, to_char(nb at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as nb, to_char(na at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as na, to_char(lobby_opens_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as lobby_opens_at, to_char(drive_end at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as drive_end, drive_status::text as drive_status, to_char(deadline_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as deadline_at, self_reschedule_allowed, self_reschedules_used from private.invitation_window((pg_temp.id('i1'))::uuid)) as x), 1, 'SQL.window: the widened window of a scheduled drive row');
select is((select self_reschedule_allowed::text || '|' || self_reschedules_used || '|' || drive_status from (select mode::text as mode, to_char(nb at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as nb, to_char(na at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as na, to_char(lobby_opens_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as lobby_opens_at, to_char(drive_end at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as drive_end, drive_status::text as drive_status, to_char(deadline_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as deadline_at, self_reschedule_allowed, self_reschedules_used from private.invitation_window((pg_temp.id('i1'))::uuid)) as x), 'true|0|scheduled', 'SQL.window: the Wave 2 columns by name');
select is((select count(*)::int from (select mode::text as mode, to_char(nb at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as nb, to_char(na at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as na, to_char(lobby_opens_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as lobby_opens_at, to_char(drive_end at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as drive_end, drive_status::text as drive_status, to_char(deadline_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as deadline_at, self_reschedule_allowed, self_reschedules_used from private.invitation_window((pg_temp.id('bi1'))::uuid)) as x), 0, 'SQL.window: denied: another org invitation');
select is((select count(*)::int from (select email_ct, key_version from private.invitation_recipient_ct((pg_temp.id('i1'))::uuid)) as x), 1, 'SQL.recipient: the recipient ciphertext of a drive row');
select is((select count(*)::int from (select email_ct, key_version from private.invitation_recipient_ct((pg_temp.id('bi1'))::uuid)) as x), 0, 'SQL.recipient: denied: another org invitation');
select is((select count(*)::int from (select purpose, key_version, kms_key_ref, wrapped_dek from public.org_keys where org_id = (pg_temp.id('A')) and purpose = ('contacts') and key_version = (1)) as x), 1, 'SQL.orgKey: the org contacts key v1');
select is((select count(*)::int from (select purpose, key_version, kms_key_ref, wrapped_dek from public.org_keys where org_id = (pg_temp.id('B')) and purpose = ('contacts') and key_version = (1)) as x), 0, 'SQL.orgKey: denied: org B key under org A binding');
select is((select count(*)::int from (select purpose, key_version, kms_key_ref, wrapped_dek from public.org_keys where org_id = (pg_temp.id('A')) and purpose = ('contacts') and key_version = (1)) as x), 1, 'ORG_KEY_SQL.byVersion: by version');
select is((select count(*)::int from (select purpose, key_version, kms_key_ref, wrapped_dek from public.org_keys where org_id = (pg_temp.id('A')) and purpose = ('bidx') and retired_at is null order by key_version desc limit 1) as x), 1, 'ORG_KEY_SQL.latest: latest bidx');
select is(pg_temp.try('insert into public.org_keys (org_id, purpose, key_version, kms_key_ref, wrapped_dek) values ((pg_temp.id(''A'')), (''contacts''), (1), (''dev:1''), (''AAAAAAAAAAAAAAAAAAAAAA=='')) on conflict do nothing'), 'OK 0', 'ORG_KEY_SQL.insert: on conflict do nothing');
select matches(pg_temp.try('insert into public.org_keys (org_id, purpose, key_version, kms_key_ref, wrapped_dek) values ((pg_temp.id(''B'')), (''contacts''), (2), (''dev:1''), (''AAAAAAAAAAAAAAAAAAAAAA=='')) on conflict do nothing'), '^42501', 'ORG_KEY_SQL.insert: denied: another org');
select is((select count(*)::int from (select slot_id, to_char(starts_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as starts_at, available from private.portal_slots((pg_temp.id('A'))::uuid, (pg_temp.id('i4'))::uuid) limit 500) as x), 3, 'SQL.portalSlots: the future open slots other than the current one');
select is((select count(*)::int from (select slot_id, to_char(starts_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as starts_at, available from private.portal_slots((pg_temp.id('A'))::uuid, (pg_temp.id('bi1'))::uuid) limit 500) as x), 0, 'SQL.portalSlots: denied: another org invitation');
select pg_temp.op();
select is((select (session_id is not null and session_grant_exp between now() + interval '59 minutes' and now() + interval '61 minutes')::text from public.invitations where id = pg_temp.id('i8')), 'true', 'guard: an explicit session_grant_exp of a drive row is stored as written');
select pg_temp.api(pg_temp.id('A'));
select is(pg_temp.try('update public.invitations set session_grant_exp = (now() + interval ''2 hours'')::text::timestamptz where org_id = (pg_temp.id(''A'')) and id = (pg_temp.id(''i8'')) and drive_id is not null and session_id is not null and status in (''otp_verified'', ''started'') and (session_grant_exp is null or session_grant_exp < (now() + interval ''2 hours'')::text::timestamptz) returning id'), 'OK 1', 'SQL.moveGrantExp: moves an otp_verified row forward');
select is(pg_temp.try('update public.invitations set session_grant_exp = (now() + interval ''90 minutes'')::text::timestamptz where org_id = (pg_temp.id(''A'')) and id = (pg_temp.id(''i8'')) and drive_id is not null and session_id is not null and status in (''otp_verified'', ''started'') and (session_grant_exp is null or session_grant_exp < (now() + interval ''90 minutes'')::text::timestamptz) returning id'), 'OK 0', 'SQL.moveGrantExp: never backwards');
select is(pg_temp.try('update public.invitations set session_grant_exp = (now() + interval ''2 hours'')::text::timestamptz where org_id = (pg_temp.id(''A'')) and id = (pg_temp.id(''i9'')) and drive_id is not null and session_id is not null and status in (''otp_verified'', ''started'') and (session_grant_exp is null or session_grant_exp < (now() + interval ''2 hours'')::text::timestamptz) returning id'), 'OK 0', 'SQL.moveGrantExp: no UPDATE for a submitted row (R5-66 b)');
select is(pg_temp.try('update public.invitations set session_grant_exp = (now() + interval ''2 hours'')::text::timestamptz where org_id = (pg_temp.id(''B'')) and id = (pg_temp.id(''bi3'')) and drive_id is not null and session_id is not null and status in (''otp_verified'', ''started'') and (session_grant_exp is null or session_grant_exp < (now() + interval ''2 hours'')::text::timestamptz) returning id'), 'OK 0', 'SQL.moveGrantExp: denied: org B''s own row under the org A binding (RLS)');
select is(pg_temp.unpoliced(pg_temp.id('A'), 'update public.invitations set session_grant_exp = (now() + interval ''2 hours'')::text::timestamptz where org_id = (pg_temp.id(''B'')) and id = (pg_temp.id(''bi3'')) and drive_id is not null and session_id is not null and status in (''otp_verified'', ''started'') and (session_grant_exp is null or session_grant_exp < (now() + interval ''2 hours'')::text::timestamptz) returning id'), 'OK 1', 'SQL.moveGrantExp: RLS proof: the denied case reaches the org B row once the trace_api policies are opened (rolled back)');
select is(pg_temp.try('select private.self_reschedule((pg_temp.id(''A''))::uuid, (pg_temp.id(''i1''))::uuid, (pg_temp.id(''s2''))::uuid) as slot_id'), 'OK 1', 'SQL.selfReschedule: moves once');
select matches(pg_temp.try('select private.self_reschedule((pg_temp.id(''A''))::uuid, (pg_temp.id(''bi1''))::uuid, (pg_temp.id(''s2''))::uuid) as slot_id'), '^42501 TRACE_GUARD: invitation not found', 'SQL.selfReschedule: denied: another org invitation');
select is((select count(*)::int from (select invitation_id, candidate_label, status::text as status, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at, to_char(slot_starts_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as slot_starts_at, full_name_ct, name_key_version, email_hint, phone_hint, invite_status, reminder_status, reschedule_status, delivery_uncertain from private.drive_invitations((pg_temp.id('recruiter'))::uuid, ('aal1')::text, ('{otp}')::text[], (pg_temp.id('ds'))::uuid, (null)::text::timestamptz, (null)::uuid, (101)::int)) as x), 6, 'DRIVE_INVITATIONS_SQL: a recruiter of the org lists the drive');
select is((select count(*)::int from (select invitation_id, candidate_label, status::text as status, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at, to_char(slot_starts_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as slot_starts_at, full_name_ct, name_key_version, email_hint, phone_hint, invite_status, reminder_status, reschedule_status, delivery_uncertain from private.drive_invitations((pg_temp.id('reviewer'))::uuid, ('aal2')::text, ('{otp,totp}')::text[], (pg_temp.id('ds'))::uuid, (null)::text::timestamptz, (null)::uuid, (101)::int)) as x), 0, 'DRIVE_INVITATIONS_SQL: denied: a reviewer');
select is((select count(*)::int from (select invitation_id, candidate_label, status::text as status, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at, to_char(slot_starts_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as slot_starts_at, full_name_ct, name_key_version, email_hint, phone_hint, invite_status, reminder_status, reschedule_status, delivery_uncertain from private.drive_invitations((pg_temp.id('b_admin'))::uuid, ('aal2')::text, ('{otp,totp}')::text[], (pg_temp.id('ds'))::uuid, (null)::text::timestamptz, (null)::uuid, (101)::int)) as x), 0, 'DRIVE_INVITATIONS_SQL: denied: an admin of another org');
select pg_temp.api(null);
select is((select private.record_message_event('ses', ('sns-evt-1'), ('ses-unknown-1'), ('delivery'), (null), (now())::text::timestamptz, (null)::uuid) as outcome), 'dropped', 'RECORD_SQL: an unknown message with no org tag is dropped');
select is((select private.record_message_event('ses', ('sns-evt-2'), ('ses-unknown-2'), ('delivery'), (null), (now())::text::timestamptz, (pg_temp.id('A'))::uuid) as outcome), 'unmatched', 'RECORD_SQL: an unknown message with an org tag is kept as unmatched');
select pg_temp.api(null);
select is((select count(*)::int from (select org_id, id, status::text as status, candidate_id, session_id, test_version_id, to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as expires_at, drive_id from private.resolve_invitation_by_hash((pg_temp.h('l-i1')))) as x), 1, 'SQL.resolve: a drive row resolves by its link hash');
select is((select org_id from (select org_id, id, status::text as status, candidate_id, session_id, test_version_id, to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as expires_at, drive_id from private.resolve_invitation_by_hash((pg_temp.h('l-bi1')))) as x), pg_temp.id('B'), 'SQL.resolve: the cross-org lookup (no org bound) returns the owning org of the row');
select is((select count(*)::int from (select org_id, id, status::text as status, candidate_id, session_id, test_version_id, to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as expires_at, drive_id from private.resolve_invitation_by_hash((pg_temp.h('l-none')))) as x), 0, 'SQL.resolve: denied: a hash no invitation has');
select is((select count(*)::int from (select org_id, id, status::text as status, candidate_id, session_id, test_version_id, to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as expires_at, drive_id from private.resolve_invitation_by_hash(('not-a-hash'))) as x), 0, 'SQL.resolve: denied: text that is not a SHA-256 hex digest');
select is((select status || '|' || (drive_id is null)::text from (select org_id, id, status::text as status, candidate_id, session_id, test_version_id, to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as expires_at, drive_id from private.resolve_invitation_by_hash((pg_temp.h('l-d1a')))) as x), 'created|true', 'SQL.resolve: a D1 row resolves, with drive_id null');
select is((select status || '|' || (session_id is not null)::text from (select org_id, id, status::text as status, candidate_id, session_id, test_version_id, to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as expires_at, drive_id from private.resolve_invitation_by_hash((pg_temp.h('l-i9')))) as x), 'submitted|true', 'SQL.resolve: a submitted row resolves with its session id');
select is((select status from (select org_id, id, status::text as status, candidate_id, session_id, test_version_id, to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as expires_at, drive_id from private.resolve_invitation_by_hash((pg_temp.h('l-i10')))) as x), 'revoked', 'SQL.resolve: a revoked drive row resolves (the api refuses it, not the function)');
select is((select count(*)::int from (select org_id, id, status::text as status, candidate_id, session_id, test_version_id, to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as expires_at, drive_id from private.resolve_invitation_by_hash((upper(pg_temp.h('l-i1'))))) as x), 0, 'SQL.resolve: denied: an upper-case digest (the function matches lower-case hex only)');
select pg_temp.api(pg_temp.id('A'));
select is(pg_temp.try('update public.invitations set status = ''expired'' where org_id = (pg_temp.id(''A'')) and id = (pg_temp.id(''i6'')) and (session_id is null or (drive_id is not null and session_grant_exp < now())) and status in (''created'', ''sent'', ''otp_verified'') returning id'), 'OK 1', 'SQL.markExpired: expires an unstarted drive row of its org');
select is(pg_temp.try('update public.invitations set status = ''expired'' where org_id = (pg_temp.id(''A'')) and id = (pg_temp.id(''i6'')) and (session_id is null or (drive_id is not null and session_grant_exp < now())) and status in (''created'', ''sent'', ''otp_verified'') returning id'), 'OK 0', 'SQL.markExpired: replay changes nothing (already expired)');
select is(pg_temp.try('update public.invitations set status = ''expired'' where org_id = (pg_temp.id(''A'')) and id = (pg_temp.id(''i8'')) and (session_id is null or (drive_id is not null and session_grant_exp < now())) and status in (''created'', ''sent'', ''otp_verified'') returning id'), 'OK 0', 'SQL.markExpired: denied: a drive row whose session grant is still live (R4-4)');
select is(pg_temp.try('update public.invitations set status = ''expired'' where org_id = (pg_temp.id(''A'')) and id = (pg_temp.id(''i9'')) and (session_id is null or (drive_id is not null and session_grant_exp < now())) and status in (''created'', ''sent'', ''otp_verified'') returning id'), 'OK 0', 'SQL.markExpired: denied: a submitted row');
select is(pg_temp.try('update public.invitations set status = ''expired'' where org_id = (pg_temp.id(''A'')) and id = (pg_temp.id(''i2'')) and (session_id is null or (drive_id is not null and session_grant_exp < now())) and status in (''created'', ''sent'', ''otp_verified'') returning id'), 'OK 1', 'SQL.markExpired: expires a sent drive row');
select is(pg_temp.try('update public.invitations set status = ''expired'' where org_id = (pg_temp.id(''A'')) and id = (pg_temp.id(''i3'')) and (session_id is null or (drive_id is not null and session_grant_exp < now())) and status in (''created'', ''sent'', ''otp_verified'') returning id'), 'OK 1', 'SQL.markExpired: expires a consented drive row that has no session id yet');
select is(pg_temp.try('update public.invitations set status = ''expired'' where org_id = (pg_temp.id(''A'')) and id = (pg_temp.id(''i5'')) and (session_id is null or (drive_id is not null and session_grant_exp < now())) and status in (''created'', ''sent'', ''otp_verified'') returning id'), 'OK 1', 'SQL.markExpired: expires a consented drive row whose grant passed and that has no sessions row (R3-3, R4-4, R5-48)');
select matches(pg_temp.try('update public.invitations set status = ''expired'' where org_id = (pg_temp.id(''A'')) and id = (pg_temp.id(''i11'')) and (session_id is null or (drive_id is not null and session_grant_exp < now())) and status in (''created'', ''sent'', ''otp_verified'') returning id'), '^42501 TRACE_GUARD: a live session grant blocks this change', 'SQL.markExpired: denied by the guard: a drive row whose grant passed but whose sessions row exists (the api maps this 42501 to not expired)');
select is(pg_temp.try('update public.invitations set status = ''expired'' where org_id = (pg_temp.id(''A'')) and id = (pg_temp.id(''i10'')) and (session_id is null or (drive_id is not null and session_grant_exp < now())) and status in (''created'', ''sent'', ''otp_verified'') returning id'), 'OK 0', 'SQL.markExpired: denied: a revoked drive row');
select is(pg_temp.try('update public.invitations set status = ''expired'' where org_id = (pg_temp.id(''A'')) and id = (pg_temp.id(''i12'')) and (session_id is null or (drive_id is not null and session_grant_exp < now())) and status in (''created'', ''sent'', ''otp_verified'') returning id'), 'OK 0', 'SQL.markExpired: denied: a started drive row whose grant passed (a running test is never cut short)');
select is(pg_temp.try('update public.invitations set status = ''expired'' where org_id = (pg_temp.id(''A'')) and id = (pg_temp.id(''i13'')) and (session_id is null or (drive_id is not null and session_grant_exp < now())) and status in (''created'', ''sent'', ''otp_verified'') returning id'), 'OK 0', 'SQL.markExpired: denied: a blocked_age drive row');
select is(pg_temp.try('update public.invitations set status = ''expired'' where org_id = (pg_temp.id(''A'')) and id = (pg_temp.id(''d1a'')) and (session_id is null or (drive_id is not null and session_grant_exp < now())) and status in (''created'', ''sent'', ''otp_verified'') returning id'), 'OK 1', 'SQL.markExpired: expires a created D1 row');
select is(pg_temp.try('update public.invitations set status = ''expired'' where org_id = (pg_temp.id(''A'')) and id = (pg_temp.id(''d1s'')) and (session_id is null or (drive_id is not null and session_grant_exp < now())) and status in (''created'', ''sent'', ''otp_verified'') returning id'), 'OK 0', 'SQL.markExpired: denied: a D1 row with a session id');
select matches(pg_temp.try('update public.invitations as i set status = ''expired'' where i.org_id = (pg_temp.id(''A'')) and i.id = (pg_temp.id(''d1s''))'), '^42501 TRACE_GUARD: an invitation with a session cannot expire', 'guard: a D1 row with a session id never expires (L-32, R5-48)');
select is(pg_temp.try('update public.invitations set status = ''expired'' where org_id = (pg_temp.id(''B'')) and id = (pg_temp.id(''bi1'')) and (session_id is null or (drive_id is not null and session_grant_exp < now())) and status in (''created'', ''sent'', ''otp_verified'') returning id'), 'OK 0', 'SQL.markExpired: denied: org B''s own row under the org A binding (RLS)');
select is(pg_temp.unpoliced(pg_temp.id('A'), 'update public.invitations set status = ''expired'' where org_id = (pg_temp.id(''B'')) and id = (pg_temp.id(''bi1'')) and (session_id is null or (drive_id is not null and session_grant_exp < now())) and status in (''created'', ''sent'', ''otp_verified'') returning id'), 'OK 1', 'SQL.markExpired: RLS proof: the denied case reaches the org B row once the trace_api policies are opened (rolled back)');
select is((select string_agg(policyname || ':' || (position('api_org_id' in qual) > 0)::text || ':' || coalesce((position('api_org_id' in with_check) > 0)::text, '-'), ',' order by policyname) from pg_policies where schemaname = 'public' and tablename = 'invitations' and policyname in ('invitations_select_api', 'invitations_update_api')), 'invitations_select_api:true:-,invitations_update_api:true:true', 'RLS proof: both trace_api policies on invitations are back after the proofs');
select pg_temp.op();
select is((select booked::text || '|' || (select status::text from public.invitations where id = pg_temp.id('i11')) from public.slots where id = pg_temp.id('e1')), '2|otp_verified', 'guard: the booking trigger released the seats of the expired drive rows i2, i3 and i5; only i11 (sessions row) and i12 (started) still hold e1');
select is((select string_agg(x.k || ':' || x.st, ',' order by x.k) from (select f.k, string_agg(distinct m.status::text, '+') as st from pg_temp.ids as f join public.outbound_messages as m on m.org_id = pg_temp.id('A') and m.invitation_id = f.v where f.k in ('i2', 'i3', 'i5', 'i11') group by f.k) as x), 'i11:planned,i2:cancelled,i3:cancelled,i5:cancelled', 'guard: the planner trigger cancelled the planned messages of the expired drive rows i2, i3 and i5; those of i11 (not expired) stay planned');
select pg_temp.api(null);
select is((select status from (select org_id, id, status::text as status, candidate_id, session_id, test_version_id, to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as expires_at, drive_id from private.resolve_invitation_by_hash((pg_temp.h('l-i6')))) as x), 'expired', 'SQL.resolve: an expired row resolves (after markExpired above)');
-- M3b (specs/m3b-candidate-experience.md §3.5, §3.6): what sessionGrant and the portal read, and the move of a decided
-- extra-time request. i14: a request of 50 percent, approved. d1s: withdrawn on the candidate's own path.
select pg_temp.op();
select pg_temp.cand('c14', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.dinv('i14', 'de', 'e1', 'c14');
select pg_temp.consented('i14');
select pg_temp.op();
update public.org_policies set support_email = 'help-a@example.test', extra_time_auto_approve_max_pct = 25 where org_id = pg_temp.id('A');
select pg_temp.cand_write(pg_temp.id('i14'), format('insert into public.extra_time_requests (org_id, invitation_id, requested_pct, choice) values (%L, %L, 50, ''ask'')', pg_temp.id('A'), pg_temp.id('i14')));
select pg_temp.cand_write(pg_temp.id('d1s'), format('insert into public.withdrawal_requests (org_id, invitation_id) values (%L, %L)', pg_temp.id('A'), pg_temp.id('d1s')));
select pg_temp.cand_write(pg_temp.id('d1s'), format('insert into public.consents (org_id, invitation_id, event) values (%L, %L, ''withdrawn'')', pg_temp.id('A'), pg_temp.id('d1s')));
select pg_temp.u('owner');
update public.extra_time_requests set status = 'approved' where invitation_id = pg_temp.id('i14');
select pg_temp.op();
select pg_temp.api(pg_temp.id('A'));
select is((select status || '|' || candidate_id::text || '|' || (session_id is not null) from (select id, org_id, status::text as status, candidate_id, session_id, to_char(started_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as started_at, test_version_id, candidate_label, contact_email, adult_confirmed_by_inviter, adult_self_declared, to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as expires_at, drive_id, to_char(session_grant_exp at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as session_grant_exp from public.invitations where org_id = (pg_temp.id('A')) and id = (pg_temp.id('i14')) for no key update) as x), 'otp_verified|' || (select candidate_id::text || '|true' from public.invitations where id = pg_temp.id('i14')), 'SQL.lockedInvitation: the row that SQL.invitation reads, held until the grant commits');
select is((select count(*)::int from (select id, org_id, status::text as status, candidate_id, session_id, to_char(started_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as started_at, test_version_id, candidate_label, contact_email, adult_confirmed_by_inviter, adult_self_declared, to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as expires_at, drive_id, to_char(session_grant_exp at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as session_grant_exp from public.invitations where org_id = (pg_temp.id('B')) and id = (pg_temp.id('bi1')) for no key update) as x), 0, 'SQL.lockedInvitation: denied: another org');
select is((select count(*)::int from (select id from public.consents where org_id = (pg_temp.id('A')) and invitation_id = (pg_temp.id('d1s')) and event = 'withdrawn') as x), 1, 'SQL.withdrawn: the candidate withdrew');
select is((select count(*)::int from (select id from public.consents where org_id = (pg_temp.id('A')) and invitation_id = (pg_temp.id('i14')) and event = 'withdrawn') as x), 0, 'SQL.withdrawn: a consent alone is no withdrawal');
select is((select email || '|' || coalesce(whatsapp, '-') from (select support_email as email, support_whatsapp as whatsapp from public.org_policies where org_id = (pg_temp.id('A'))) as x), 'help-a@example.test|-', 'SQL.support: the employers contact');
select is((select choice || '|' || status || '|' || requested_pct || '|' || granted_pct || '|' || moved from (select choice, status, requested_pct, granted_pct, reschedule_used_at is not null as moved from public.extra_time_requests where org_id = (pg_temp.id('A')) and invitation_id = (pg_temp.id('i14'))) as x), 'ask|approved|50|50|false', 'SQL.extraTime: the decision, its move unused');
select is((select count(*)::int from (select choice, status, requested_pct, granted_pct, reschedule_used_at is not null as moved from public.extra_time_requests where org_id = (pg_temp.id('A')) and invitation_id = (pg_temp.id('i5'))) as x), 0, 'SQL.extraTime: no request');
select is(pg_temp.try('select private.reschedule_for_extra_time((pg_temp.id(''A''))::uuid, (pg_temp.id(''i5''))::uuid, (pg_temp.id(''e2''))::uuid) as slot_id'), '42501 TRACE_GUARD: no decided extra-time request', 'SQL.extraTimeReschedule: refused without a request (the text the api maps)');
select is(pg_temp.try('select private.reschedule_for_extra_time((pg_temp.id(''A''))::uuid, (pg_temp.id(''i14''))::uuid, (pg_temp.id(''e2''))::uuid) as slot_id'), 'OK 1', 'SQL.extraTimeReschedule: moves the invitation');
select is(pg_temp.try('select private.reschedule_for_extra_time((pg_temp.id(''A''))::uuid, (pg_temp.id(''i14''))::uuid, (pg_temp.id(''e1''))::uuid) as slot_id'), '42501 TRACE_GUARD: reschedule_used', 'SQL.extraTimeReschedule: once');
select is((select choice || '|' || status || '|' || requested_pct || '|' || granted_pct || '|' || moved from (select choice, status, requested_pct, granted_pct, reschedule_used_at is not null as moved from public.extra_time_requests where org_id = (pg_temp.id('A')) and invitation_id = (pg_temp.id('i14'))) as x), 'ask|approved|50|50|true', 'SQL.extraTime: and its move used (D2-DB-3)');
select pg_temp.api(pg_temp.id('B'));
select is((select count(*)::int from (select id from public.consents where org_id = (pg_temp.id('A')) and invitation_id = (pg_temp.id('d1s')) and event = 'withdrawn') as x), 0, 'SQL.withdrawn: denied: another org');
select is((select count(*)::int from (select choice, status, requested_pct, granted_pct, reschedule_used_at is not null as moved from public.extra_time_requests where org_id = (pg_temp.id('A')) and invitation_id = (pg_temp.id('i14'))) as x), 0, 'SQL.extraTime: denied: another org');
select is((select count(*)::int from (select support_email as email, support_whatsapp as whatsapp from public.org_policies where org_id = (pg_temp.id('A'))) as x), 0, 'SQL.support: denied: another org');
select is(pg_temp.try('select private.reschedule_for_extra_time((pg_temp.id(''A''))::uuid, (pg_temp.id(''i14''))::uuid, (pg_temp.id(''e1''))::uuid) as slot_id'), '42501 TRACE_GUARD: not the api org', 'SQL.extraTimeReschedule: denied: another org');
select pg_temp.api(null);
select is((select count(*)::int from (select support_email as email, support_whatsapp as whatsapp from public.org_policies where org_id = (pg_temp.id('A'))) as x), 0, 'SQL.support: denied: no org bound');
select pg_temp.op();
select * from finish();
rollback;
