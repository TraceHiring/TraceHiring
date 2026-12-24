-- rls_d1_sweep (spec specs/d1-demo-slice.md 3.6 row "rls_d1_sweep"; 3.4 private.sweep_pending; decision L-18; 10-DB "Mirror lost or a stage never ran"; invariants I-9, I-11).
-- RED first: targets migration <ts3>_d1_results.sql (fixtures also need <ts1>, <ts2>). Personas are not needed: the sweep is a worker-side function.
-- "Old" rows carry 2020 timestamps; "fresh" rows carry now(). The age threshold is a constant in the function body (spec), so only clearly old and clearly fresh rows are asserted.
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
-- Helpers live in pg_temp (rolled back with the transaction). try() runs one statement as the current
-- role and returns 'OK <rows>' or '<sqlstate> <message>', so a denial is an assertion, not an abort.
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
grant usage on schema extensions to authenticated, anon, service_role;
select plan(63);
grant trace_worker to postgres with inherit false, set true;
grant usage on schema extensions to trace_worker;
grant trace_quality_worker to postgres with inherit false, set true;
grant usage on schema extensions to trace_quality_worker;
grant trace_integrity_worker to postgres with inherit false, set true;
grant usage on schema extensions to trace_integrity_worker;
grant trace_api to postgres with inherit false, set true;
grant usage on schema extensions to trace_api;
grant trace_candidate to postgres with inherit false, set true;
grant usage on schema extensions to trace_candidate;
grant trace_candidate_gateway to postgres with inherit false, set true;
grant usage on schema extensions to trace_candidate_gateway;
create function pg_temp.rs(p_v uuid) returns uuid language sql security definer as $f$
  select ruleset_version_id from public.test_versions where id = p_v
$f$;
grant execute on function pg_temp.rs(uuid) to public;
create function pg_temp.nt(p_v uuid) returns uuid language sql security definer as $f$
  select notice_version_id from public.test_versions where id = p_v
$f$;
grant execute on function pg_temp.nt(uuid) to public;
create function pg_temp.qc(p_session uuid) returns uuid language plpgsql security definer as $f$
begin
  return (select c.id from public.quality_cards c where c.session_id = p_session);
end
$f$;
grant execute on function pg_temp.qc(uuid) to public;
create function pg_temp.ic(p_session uuid) returns uuid language plpgsql security definer as $f$
begin
  return (select c.id from public.integrity_cards c where c.session_id = p_session);
end
$f$;
grant execute on function pg_temp.ic(uuid) to public;
-- Orgs A and B (customers). The org-seed trigger of migration 3 gives each a notice, band rules v1 and a rubric.
insert into public.orgs (id, kind, name, slug) values
  ('a1000000-0000-4000-8000-000000000001', 'customer', 'Org A', 'org-a-test'),
  ('a1000000-0000-4000-8000-000000000003', 'customer', 'Org B', 'org-b-test');
insert into public.workspaces (id, org_id, name, kind, is_default) values
  ('b1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'Default', 'default', true),
  ('b1000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'Client A2', 'client', false),
  ('b1000000-0000-4000-8000-000000000004', 'a1000000-0000-4000-8000-000000000003', 'Default', 'default', true);
-- Authoring fixtures on the operator path: T1 (ws A1), T2 (ws A2), TB (org B), each with version 1, one mcq section,
-- one item and its key. The L-8 trigger (migration 3) creates each draft ruleset row and pins the notice; the
-- versions are then published on the operator path.
insert into public.tests (id, org_id, workspace_id, name) values
  ('e1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'Test One'),
  ('e1000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000002', 'Test Two'),
  ('e1000000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000003', 'b1000000-0000-4000-8000-000000000004', 'Test B');
insert into public.test_versions (id, org_id, test_id, version_no, total_time_seconds, quality_cutoff) values
  ('f1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 1, 1800, 40),
  ('f1000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000002', 1, 1800, 40),
  ('f1000000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-00000000000b', 1, 1800, 40);
insert into public.sections (id, org_id, test_version_id, position, name, format, weight) values
  ('51000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 1, 'Choices', 'mcq', 1),
  ('51000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000002', 1, 'Choices', 'mcq', 1),
  ('51000000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-00000000000b', 1, 'Choices', 'mcq', 1);
insert into public.item_versions (id, org_id, test_version_id, section_id, format, position, stem, options, rubric_version_id, origin, content_sha256) values
  ('61000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000001', 'mcq', 1, 'Pick one.', '[{"id": "o1", "text": "One"}, {"id": "o2", "text": "Two"}]', null, 'human', repeat('c', 64)),
  ('61000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000002', '51000000-0000-4000-8000-000000000002', 'mcq', 1, 'Pick one.', '[{"id": "o1", "text": "One"}, {"id": "o2", "text": "Two"}]', null, 'human', repeat('c', 64)),
  ('61000000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-00000000000b', '51000000-0000-4000-8000-00000000000b', 'mcq', 1, 'Pick one.', '[{"id": "o1", "text": "One"}, {"id": "o2", "text": "Two"}]', null, 'human', repeat('c', 64));
insert into public.item_answer_keys (org_id, item_version_id, format, key) values
  ('a1000000-0000-4000-8000-000000000001', '61000000-0000-4000-8000-000000000001', 'mcq', '{"option_id": "o1"}'),
  ('a1000000-0000-4000-8000-000000000001', '61000000-0000-4000-8000-000000000002', 'mcq', '{"option_id": "o1"}'),
  ('a1000000-0000-4000-8000-000000000003', '61000000-0000-4000-8000-00000000000b', 'mcq', '{"option_id": "o1"}');
update public.test_versions set status = 'published', content_sha256 = repeat('b', 64) where id in ('f1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-00000000000b');
-- Invitations on the operator path, then trace_api walks them (sent, otp_verified, age step, consent, session id, started) per org.
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
insert into public.invitations (id, org_id, test_id, test_version_id, contact_email, link_token_hash, adult_confirmed_by_inviter, expires_at) values
  ('a2000000-0000-4000-8000-000000000011', 'a1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'c11@example.test', '1111111111111111111111111111111111111111111111111111111111111111', true, '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000012', 'a1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'c12@example.test', '1212121212121212121212121212121212121212121212121212121212121212', true, '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000013', 'a1000000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-00000000000b', 'f1000000-0000-4000-8000-00000000000b', 'c13@example.test', '1313131313131313131313131313131313131313131313131313131313131313', true, '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000014', 'a1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'c14@example.test', '1414141414141414141414141414141414141414141414141414141414141414', true, '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000015', 'a1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'c15@example.test', '1515151515151515151515151515151515151515151515151515151515151515', true, '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'c01@example.test', '0101010101010101010101010101010101010101010101010101010101010101', true, '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'c02@example.test', '0202020202020202020202020202020202020202020202020202020202020202', true, '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'c03@example.test', '0303030303030303030303030303030303030303030303030303030303030303', true, '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000004', 'a1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'c04@example.test', '0404040404040404040404040404040404040404040404040404040404040404', true, '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000005', 'a1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'c05@example.test', '0505050505050505050505050505050505050505050505050505050505050505', true, '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000006', 'a1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'c06@example.test', '0606060606060606060606060606060606060606060606060606060606060606', true, '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000040', 'a1000000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-00000000000b', 'f1000000-0000-4000-8000-00000000000b', 'c40@example.test', '4040404040404040404040404040404040404040404040404040404040404040', true, '2030-01-01 00:00:00+00');
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role trace_api;
set local trace.api_org_id = 'a1000000-0000-4000-8000-000000000001';
update public.invitations set status = 'sent' where id in ('a2000000-0000-4000-8000-000000000011', 'a2000000-0000-4000-8000-000000000012', 'a2000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000003', 'a2000000-0000-4000-8000-000000000004', 'a2000000-0000-4000-8000-000000000005', 'a2000000-0000-4000-8000-000000000006');
update public.invitations set status = 'otp_verified' where id in ('a2000000-0000-4000-8000-000000000011', 'a2000000-0000-4000-8000-000000000012', 'a2000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000003', 'a2000000-0000-4000-8000-000000000004', 'a2000000-0000-4000-8000-000000000005', 'a2000000-0000-4000-8000-000000000006');
select pg_temp.cand_adult(true, 'a2000000-0000-4000-8000-000000000011', 'a2000000-0000-4000-8000-000000000012', 'a2000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000003', 'a2000000-0000-4000-8000-000000000004', 'a2000000-0000-4000-8000-000000000005', 'a2000000-0000-4000-8000-000000000006');
select pg_temp.cand_consent('a3000000-0000-4000-8000-000000000011', 'a2000000-0000-4000-8000-000000000011', repeat('a', 64));
select pg_temp.cand_consent('a3000000-0000-4000-8000-000000000012', 'a2000000-0000-4000-8000-000000000012', repeat('a', 64));
select pg_temp.cand_consent('a3000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001', repeat('a', 64));
select pg_temp.cand_consent('a3000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000002', repeat('a', 64));
select pg_temp.cand_consent('a3000000-0000-4000-8000-000000000003', 'a2000000-0000-4000-8000-000000000003', repeat('a', 64));
select pg_temp.cand_consent('a3000000-0000-4000-8000-000000000004', 'a2000000-0000-4000-8000-000000000004', repeat('a', 64));
select pg_temp.cand_consent('a3000000-0000-4000-8000-000000000005', 'a2000000-0000-4000-8000-000000000005', repeat('a', 64));
select pg_temp.cand_consent('a3000000-0000-4000-8000-000000000006', 'a2000000-0000-4000-8000-000000000006', repeat('a', 64));
select pg_temp.fixture_session('a2000000-0000-4000-8000-000000000011', 'a4000000-0000-4000-8000-000000000011');
select pg_temp.fixture_session('a2000000-0000-4000-8000-000000000012', 'a4000000-0000-4000-8000-000000000012');
select pg_temp.fixture_session('a2000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000001');
select pg_temp.fixture_session('a2000000-0000-4000-8000-000000000002', 'a4000000-0000-4000-8000-000000000002');
select pg_temp.fixture_session('a2000000-0000-4000-8000-000000000003', 'a4000000-0000-4000-8000-000000000003');
select pg_temp.fixture_session('a2000000-0000-4000-8000-000000000004', 'a4000000-0000-4000-8000-000000000004');
select pg_temp.fixture_session('a2000000-0000-4000-8000-000000000005', 'a4000000-0000-4000-8000-000000000005');
select pg_temp.fixture_session('a2000000-0000-4000-8000-000000000006', 'a4000000-0000-4000-8000-000000000006');
update public.invitations set status = 'started', started_at = '2020-01-01 10:00:00+00' where id = 'a2000000-0000-4000-8000-000000000011';
update public.invitations set status = 'started', started_at = now() where id = 'a2000000-0000-4000-8000-000000000012';
update public.invitations set status = 'started', started_at = '2020-01-01 10:00:00+00' where id = 'a2000000-0000-4000-8000-000000000001';
update public.invitations set status = 'started', started_at = '2020-01-01 10:00:00+00' where id = 'a2000000-0000-4000-8000-000000000002';
update public.invitations set status = 'started', started_at = '2020-01-01 10:00:00+00' where id = 'a2000000-0000-4000-8000-000000000003';
update public.invitations set status = 'started', started_at = '2020-01-01 10:00:00+00' where id = 'a2000000-0000-4000-8000-000000000004';
update public.invitations set status = 'started', started_at = '2020-01-01 10:00:00+00' where id = 'a2000000-0000-4000-8000-000000000005';
update public.invitations set status = 'started', started_at = '2020-01-01 10:00:00+00' where id = 'a2000000-0000-4000-8000-000000000006';
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role trace_api;
set local trace.api_org_id = 'a1000000-0000-4000-8000-000000000003';
update public.invitations set status = 'sent' where id in ('a2000000-0000-4000-8000-000000000013', 'a2000000-0000-4000-8000-000000000040');
update public.invitations set status = 'otp_verified' where id in ('a2000000-0000-4000-8000-000000000013', 'a2000000-0000-4000-8000-000000000040');
select pg_temp.cand_adult(true, 'a2000000-0000-4000-8000-000000000013', 'a2000000-0000-4000-8000-000000000040');
select pg_temp.cand_consent('a3000000-0000-4000-8000-000000000013', 'a2000000-0000-4000-8000-000000000013', repeat('a', 64));
select pg_temp.cand_consent('a3000000-0000-4000-8000-000000000040', 'a2000000-0000-4000-8000-000000000040', repeat('a', 64));
select pg_temp.fixture_session('a2000000-0000-4000-8000-000000000013', 'a4000000-0000-4000-8000-000000000013');
select pg_temp.fixture_session('a2000000-0000-4000-8000-000000000040', 'a4000000-0000-4000-8000-000000000040');
update public.invitations set status = 'started', started_at = '2020-01-01 10:00:00+00' where id = 'a2000000-0000-4000-8000-000000000013';
update public.invitations set status = 'started', started_at = '2020-01-01 10:00:00+00' where id = 'a2000000-0000-4000-8000-000000000040';
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role trace_api;
set local trace.api_org_id = 'a1000000-0000-4000-8000-000000000001';
update public.invitations set status = 'sent' where id in ('a2000000-0000-4000-8000-000000000015');
update public.invitations set status = 'otp_verified' where id in ('a2000000-0000-4000-8000-000000000015');
select pg_temp.cand_adult(true, 'a2000000-0000-4000-8000-000000000015');
select pg_temp.cand_consent('a3000000-0000-4000-8000-000000000015', 'a2000000-0000-4000-8000-000000000015', repeat('a', 64));
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role trace_api;
set local trace.api_org_id = 'a1000000-0000-4000-8000-000000000001';
update public.invitations set status = 'sent' where id = 'a2000000-0000-4000-8000-000000000014';
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role trace_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
-- The sessions rows of the old sessions, written as the mirror does (trace_worker). Their DO-supplied times are in 2020; created_at cannot be set (the sweep ages on DO times, spec 10-DB clock skew).
insert into public.sessions (id, org_id, test_version_id, ruleset_version_id, invitation_id, consent_id, state, submit_kind, submitted_at, adult_confirmed_at_start, started_at, server_deadline_at, mirror_seq, receipt_ref) values
  ('a4000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', pg_temp.rs('f1000000-0000-4000-8000-000000000001'), 'a2000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', 'submitted', 'candidate', '2020-01-01 10:20:00+00', true, '2020-01-01 10:00:00+00', '2020-01-01 10:31:00+00', 1, 'RCPT0001'),
  ('a4000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', pg_temp.rs('f1000000-0000-4000-8000-000000000001'), 'a2000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-000000000002', 'submitted', 'candidate', '2020-01-01 10:20:00+00', true, '2020-01-01 10:00:00+00', '2020-01-01 10:31:00+00', 1, 'RCPT0002'),
  ('a4000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', pg_temp.rs('f1000000-0000-4000-8000-000000000001'), 'a2000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-000000000003', 'submitted', 'candidate', '2020-01-01 10:20:00+00', true, '2020-01-01 10:00:00+00', '2020-01-01 10:31:00+00', 1, 'RCPT0003'),
  ('a4000000-0000-4000-8000-000000000004', 'a1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', pg_temp.rs('f1000000-0000-4000-8000-000000000001'), 'a2000000-0000-4000-8000-000000000004', 'a3000000-0000-4000-8000-000000000004', 'submitted', 'candidate', '2020-01-01 10:20:00+00', true, '2020-01-01 10:00:00+00', '2020-01-01 10:31:00+00', 1, 'RCPT0004'),
  ('a4000000-0000-4000-8000-000000000005', 'a1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', pg_temp.rs('f1000000-0000-4000-8000-000000000001'), 'a2000000-0000-4000-8000-000000000005', 'a3000000-0000-4000-8000-000000000005', 'submitted', 'candidate', '2020-01-01 10:20:00+00', true, '2020-01-01 10:00:00+00', '2020-01-01 10:31:00+00', 1, 'RCPT0005'),
  ('a4000000-0000-4000-8000-000000000006', 'a1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', pg_temp.rs('f1000000-0000-4000-8000-000000000001'), 'a2000000-0000-4000-8000-000000000006', 'a3000000-0000-4000-8000-000000000006', 'submitted', 'candidate', '2020-01-01 10:20:00+00', true, '2020-01-01 10:00:00+00', '2020-01-01 10:31:00+00', 1, 'RCPT0006');
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role trace_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000003';
insert into public.sessions (id, org_id, test_version_id, ruleset_version_id, invitation_id, consent_id, state, submit_kind, submitted_at, adult_confirmed_at_start, started_at, server_deadline_at, mirror_seq, receipt_ref) values
  ('a4000000-0000-4000-8000-000000000040', 'a1000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-00000000000b', pg_temp.rs('f1000000-0000-4000-8000-00000000000b'), 'a2000000-0000-4000-8000-000000000040', 'a3000000-0000-4000-8000-000000000040', 'submitted', 'candidate', '2020-01-01 10:20:00+00', true, '2020-01-01 10:00:00+00', '2020-01-01 10:31:00+00', 1, 'RCPT0040');
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role trace_quality_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000001', 80, '[{"position": 1, "weight": 1, "score": 80}]', 40, true, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002', 'a5000000-0000-4000-8000-000000000002');
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-000000000001', 80, '[{"position": 1, "weight": 1, "score": 80}]', 40, true, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000003', 'a5000000-0000-4000-8000-000000000003');
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-000000000006', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000006', 'f1000000-0000-4000-8000-000000000001', 10, '[{"position": 1, "weight": 1, "score": 10}]', 40, false, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000006', 'a5000000-0000-4000-8000-000000000006');
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role trace_integrity_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000003', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000003'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000003')), 'band-engine-1', 'clear', 1.00, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-000000000004', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000004'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000004')), 'band-engine-1', 'clear', 1.00, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-000000000005', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000005', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000005'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000005')), 'band-engine-1', 'clear', 1.00, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-000000000006', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000006', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000006'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000006')), 'band-engine-1', 'clear', 1.00, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000003', 'a6000000-0000-4000-8000-000000000003', 'reviewed', false);
insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', 'a6000000-0000-4000-8000-000000000004', 'awaiting_quality', false);
insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000005', 'a6000000-0000-4000-8000-000000000005', 'awaiting_quality', false);
insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000006', 'a6000000-0000-4000-8000-000000000006', 'not_reviewed_below_cutoff', false);
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role trace_quality_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
-- SE: the quality card arrives after its integrity card was parked as awaiting_quality.
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-000000000005', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000005', 'f1000000-0000-4000-8000-000000000001', 80, '[{"position": 1, "weight": 1, "score": 80}]', 40, true, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000005', 'a5000000-0000-4000-8000-000000000005');
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
create temp table sweep_snap as select (select count(*) from public.idempotency_keys)::text || '/' || (select count(*) from public.sessions) || '/' || (select count(*) from public.quality_cards) || '/' || (select count(*) from public.integrity_cards) || '/' || (select count(*) from public.invitations) as v;
-- ===== private.sweep_pending: STABLE DEFINER, search_path = '', EXECUTE to trace_worker only (L-18, MT-7) =====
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
select ok((select to_regprocedure('private.sweep_pending_mirror(integer)') is not null), 'sweep_pending_mirror: private.sweep_pending_mirror(integer) exists');
select ok((select to_regprocedure('private.sweep_pending_scoring(integer)') is not null), 'sweep_pending_scoring: private.sweep_pending_scoring(integer) exists');
select ok((select to_regprocedure('private.sweep_pending_integrity(integer)') is not null), 'sweep_pending_integrity: private.sweep_pending_integrity(integer) exists');
select is((select prosecdef from pg_proc where oid = 'private.sweep_pending_mirror(integer)'::regprocedure), true, 'sweep_pending_mirror: SECURITY DEFINER');
select is((select prosecdef from pg_proc where oid = 'private.sweep_pending_scoring(integer)'::regprocedure), true, 'sweep_pending_scoring: SECURITY DEFINER');
select is((select prosecdef from pg_proc where oid = 'private.sweep_pending_integrity(integer)'::regprocedure), true, 'sweep_pending_integrity: SECURITY DEFINER');
select is((select provolatile::text from pg_proc where oid = 'private.sweep_pending_mirror(integer)'::regprocedure), 's', 'sweep_pending_mirror: STABLE');
select is((select provolatile::text from pg_proc where oid = 'private.sweep_pending_scoring(integer)'::regprocedure), 's', 'sweep_pending_scoring: STABLE');
select is((select provolatile::text from pg_proc where oid = 'private.sweep_pending_integrity(integer)'::regprocedure), 's', 'sweep_pending_integrity: STABLE');
select is((select proconfig @> array['search_path=""'] from pg_proc where oid = 'private.sweep_pending_mirror(integer)'::regprocedure), true, 'sweep_pending_mirror: search_path is pinned to the empty path (MT-7)');
select is((select proconfig @> array['search_path=""'] from pg_proc where oid = 'private.sweep_pending_scoring(integer)'::regprocedure), true, 'sweep_pending_scoring: search_path is pinned to the empty path (MT-7)');
select is((select proconfig @> array['search_path=""'] from pg_proc where oid = 'private.sweep_pending_integrity(integer)'::regprocedure), true, 'sweep_pending_integrity: search_path is pinned to the empty path (MT-7)');
select is((select string_agg(g, ',' order by g) from (select distinct coalesce(r.rolname, 'PUBLIC') as g from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a left join pg_roles r on r.oid = a.grantee where p.oid = 'private.sweep_pending_mirror(integer)'::regprocedure and a.privilege_type = 'EXECUTE') s), 'postgres,trace_worker', 'sweep_pending_mirror: EXECUTE is held by the owner and trace_worker only (not PUBLIC)');
select is((select string_agg(g, ',' order by g) from (select distinct coalesce(r.rolname, 'PUBLIC') as g from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a left join pg_roles r on r.oid = a.grantee where p.oid = 'private.sweep_pending_scoring(integer)'::regprocedure and a.privilege_type = 'EXECUTE') s), 'postgres,trace_quality_worker', 'sweep_pending_scoring: EXECUTE is held by the owner and trace_quality_worker only (not PUBLIC)');
select is((select string_agg(g, ',' order by g) from (select distinct coalesce(r.rolname, 'PUBLIC') as g from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a left join pg_roles r on r.oid = a.grantee where p.oid = 'private.sweep_pending_integrity(integer)'::regprocedure and a.privilege_type = 'EXECUTE') s), 'postgres,trace_integrity_worker', 'sweep_pending_integrity: EXECUTE is held by the owner and trace_integrity_worker only (not PUBLIC)');
select is((select coalesce(string_agg(r, ',' order by r), '') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_quality_worker', 'trace_integrity_worker', 'trace_candidate', 'trace_candidate_gateway']) r where has_function_privilege(r, 'private.sweep_pending_mirror(integer)', 'execute')), '', 'sweep_pending_mirror: no other role may execute it');
select is((select coalesce(string_agg(r, ',' order by r), '') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_worker', 'trace_integrity_worker', 'trace_candidate', 'trace_candidate_gateway']) r where has_function_privilege(r, 'private.sweep_pending_scoring(integer)', 'execute')), '', 'sweep_pending_scoring: no other role may execute it');
select is((select coalesce(string_agg(r, ',' order by r), '') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_worker', 'trace_quality_worker', 'trace_candidate', 'trace_candidate_gateway']) r where has_function_privilege(r, 'private.sweep_pending_integrity(integer)', 'execute')), '', 'sweep_pending_integrity: no other role may execute it');
select is((select prosrc ~ '(^|[^a-z_])(quality|integrity)[.][a-z_]' from pg_proc where oid = 'private.sweep_pending_mirror(integer)'::regprocedure), false, 'sweep_pending_mirror: the body names neither quality.* nor integrity.* (reads public tables only, MT-5)');
select is((select prosrc ~ '(^|[^a-z_])(quality|integrity)[.][a-z_]' from pg_proc where oid = 'private.sweep_pending_scoring(integer)'::regprocedure), false, 'sweep_pending_scoring: the body names neither quality.* nor integrity.* (reads public tables only, MT-5)');
select is((select prosrc ~ '(^|[^a-z_])(quality|integrity)[.][a-z_]' from pg_proc where oid = 'private.sweep_pending_integrity(integer)'::regprocedure), false, 'sweep_pending_integrity: the body names neither quality.* nor integrity.* (reads public tables only, MT-5)');
select is((select has_schema_privilege('trace_worker', 'private', 'USAGE')), true, 'sweep_pending: trace_worker can reach the private schema');
-- ===== EXECUTE denied to every other role =====
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role authenticated;
select matches(pg_temp.try($$select * from private.sweep_pending_mirror(5)$$), '^42501 permission denied', 'sweep_pending_mirror: authenticated cannot call it');
select matches(pg_temp.try($$select * from private.sweep_pending_scoring(5)$$), '^42501 permission denied', 'sweep_pending_scoring: authenticated cannot call it');
select matches(pg_temp.try($$select * from private.sweep_pending_integrity(5)$$), '^42501 permission denied', 'sweep_pending_integrity: authenticated cannot call it');
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role anon;
select matches(pg_temp.try($$select * from private.sweep_pending_mirror(5)$$), '^42501 permission denied', 'sweep_pending_mirror: anon cannot call it');
select matches(pg_temp.try($$select * from private.sweep_pending_scoring(5)$$), '^42501 permission denied', 'sweep_pending_scoring: anon cannot call it');
select matches(pg_temp.try($$select * from private.sweep_pending_integrity(5)$$), '^42501 permission denied', 'sweep_pending_integrity: anon cannot call it');
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role service_role;
select matches(pg_temp.try($$select * from private.sweep_pending_mirror(5)$$), '^42501 permission denied', 'sweep_pending_mirror: service_role cannot call it');
select matches(pg_temp.try($$select * from private.sweep_pending_scoring(5)$$), '^42501 permission denied', 'sweep_pending_scoring: service_role cannot call it');
select matches(pg_temp.try($$select * from private.sweep_pending_integrity(5)$$), '^42501 permission denied', 'sweep_pending_integrity: service_role cannot call it');
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role trace_api;
select matches(pg_temp.try($$select * from private.sweep_pending_mirror(5)$$), '^42501 permission denied', 'sweep_pending_mirror: trace_api cannot call it');
select matches(pg_temp.try($$select * from private.sweep_pending_scoring(5)$$), '^42501 permission denied', 'sweep_pending_scoring: trace_api cannot call it');
select matches(pg_temp.try($$select * from private.sweep_pending_integrity(5)$$), '^42501 permission denied', 'sweep_pending_integrity: trace_api cannot call it');
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role trace_quality_worker;
select matches(pg_temp.try($$select * from private.sweep_pending_mirror(5)$$), '^42501 permission denied', 'sweep_pending_mirror: trace_quality_worker cannot call it');
select matches(pg_temp.try($$select * from private.sweep_pending_integrity(5)$$), '^42501 permission denied', 'sweep_pending_integrity: trace_quality_worker cannot call it');
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role trace_integrity_worker;
select matches(pg_temp.try($$select * from private.sweep_pending_mirror(5)$$), '^42501 permission denied', 'sweep_pending_mirror: trace_integrity_worker cannot call it');
select matches(pg_temp.try($$select * from private.sweep_pending_scoring(5)$$), '^42501 permission denied', 'sweep_pending_scoring: trace_integrity_worker cannot call it');
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role trace_candidate;
select matches(pg_temp.try($$select * from private.sweep_pending_mirror(5)$$), '^42501 permission denied', 'sweep_pending_mirror: trace_candidate cannot call it');
select matches(pg_temp.try($$select * from private.sweep_pending_scoring(5)$$), '^42501 permission denied', 'sweep_pending_scoring: trace_candidate cannot call it');
select matches(pg_temp.try($$select * from private.sweep_pending_integrity(5)$$), '^42501 permission denied', 'sweep_pending_integrity: trace_candidate cannot call it');
-- ===== behaviour: three stages for crafted states, nothing for complete sessions =====
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role trace_worker;
select matches(pg_temp.try($$select org_id, session_id, ruleset_version_id, stage from pg_temp.sweep_pending(1) limit 0$$), '^OK 0$', 'sweep_pending: returns (org_id, session_id, ruleset_version_id, stage)');
select is((select string_agg(stage || ':' || org_id || ':' || session_id, ',' order by (stage || ':' || org_id || ':' || session_id) collate "C") from pg_temp.sweep_pending(1000) where session_id not in ('a4000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000040')), 'integrity_band:a1000000-0000-4000-8000-000000000001:a4000000-0000-4000-8000-000000000002,integrity_band:a1000000-0000-4000-8000-000000000001:a4000000-0000-4000-8000-000000000005,quality_score:a1000000-0000-4000-8000-000000000001:a4000000-0000-4000-8000-000000000004,session_mirror:a1000000-0000-4000-8000-000000000001:a4000000-0000-4000-8000-000000000011,session_mirror:a1000000-0000-4000-8000-000000000003:a4000000-0000-4000-8000-000000000013', 'sweep_pending: exactly the crafted stalled stages (Sb and SE integrity_band, SD quality_score, X1 and X3 session_mirror), cross-org rows carry their own org_id');
select is((select count(*)::int from pg_temp.sweep_pending(1000) where stage = 'session_mirror'), 2, 'sweep_pending: session_mirror lists only the started invitations without a sessions row whose deadline is long past (X1, X3)');
select is((select count(*)::int from pg_temp.sweep_pending(1000) where session_id = 'a4000000-0000-4000-8000-000000000012'), 0, 'sweep_pending: a freshly started invitation (deadline not yet past) is not listed');
select is((select count(*)::int from pg_temp.sweep_pending(1000) where stage = 'quality_score' and session_id = 'a4000000-0000-4000-8000-000000000001' and org_id = 'a1000000-0000-4000-8000-000000000001'), 1, 'sweep_pending: a session with no cards at all is listed for quality_score');
select is((select count(*)::int from pg_temp.sweep_pending(1000) where stage = 'quality_score' and session_id = 'a4000000-0000-4000-8000-000000000040' and org_id = 'a1000000-0000-4000-8000-000000000003'), 1, 'sweep_pending: an org B session with no cards is listed for quality_score under org B');
select is((select count(*)::int from pg_temp.sweep_pending(1000) where session_id in ('a4000000-0000-4000-8000-000000000003', 'a4000000-0000-4000-8000-000000000006')), 0, 'sweep_pending: complete sessions (reviewed card, and below-cutoff card) produce no row');
select is((select count(*)::int from pg_temp.sweep_pending(1000) where session_id = 'a4000000-0000-4000-8000-000000000005' and stage <> 'integrity_band'), 0, 'sweep_pending: an awaiting_quality card whose quality card now exists is an integrity_band row only');
select is((select count(*)::int from pg_temp.sweep_pending(1000) where session_id = 'a4000000-0000-4000-8000-000000000004' and stage <> 'quality_score'), 0, 'sweep_pending: an awaiting_quality card with no quality card yet waits for quality_score only');
select is((select count(*)::int from pg_temp.sweep_pending(1000) where ruleset_version_id is distinct from (case org_id when 'a1000000-0000-4000-8000-000000000001' then pg_temp.rs('f1000000-0000-4000-8000-000000000001') else pg_temp.rs('f1000000-0000-4000-8000-00000000000b') end)), 0, 'sweep_pending: every row carries the ruleset version pinned by its test version');
-- p_limit
select is((select count(*)::int from pg_temp.sweep_pending(2)), 2, 'sweep_pending: p_limit 2 returns two rows');
select is((select count(*)::int from pg_temp.sweep_pending(1)), 1, 'sweep_pending: p_limit 1 returns one row');
select is((select count(*)::int from pg_temp.sweep_pending(0)), 0, 'sweep_pending: p_limit 0 returns no row');
select ok((select count(*) >= 7 from pg_temp.sweep_pending(1000)), 'sweep_pending: a large p_limit returns every stalled stage');
-- the sweep is called by the jobs cron; whether a set job org filters it is an open question (NOTES), so only that the call works is asserted
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role trace_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
select matches(pg_temp.try($$select * from pg_temp.sweep_pending(5)$$), '^OK 5$', 'sweep_pending: callable with a job org set (it is a cron sweep across orgs, see NOTES)');
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
select is((select (select count(*) from public.idempotency_keys)::text || '/' || (select count(*) from public.sessions) || '/' || (select count(*) from public.quality_cards) || '/' || (select count(*) from public.integrity_cards) || '/' || (select count(*) from public.invitations)), (select v from sweep_snap), 'sweep_pending: it writes nothing (idempotency keys, sessions, cards and invitations unchanged)');
-- ===== convergence: finishing a stage removes its row; a stored sessions row moves the session to the next stage =====
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role trace_integrity_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000002'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000002')), 'band-engine-1', 'clear', 1.00, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002', 'a6000000-0000-4000-8000-000000000002', 'reviewed', false);
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role trace_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
insert into public.sessions (id, org_id, test_version_id, ruleset_version_id, invitation_id, consent_id, state, submit_kind, submitted_at, adult_confirmed_at_start, started_at, server_deadline_at, mirror_seq, receipt_ref) values
  ('a4000000-0000-4000-8000-000000000011', 'a1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', pg_temp.rs('f1000000-0000-4000-8000-000000000001'), 'a2000000-0000-4000-8000-000000000011', 'a3000000-0000-4000-8000-000000000011', 'submitted', 'candidate', '2020-01-01 10:20:00+00', true, '2020-01-01 10:00:00+00', '2020-01-01 10:31:00+00', 1, 'RCPT0011');
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role trace_worker;
select is((select count(*)::int from pg_temp.sweep_pending(1000) where session_id = 'a4000000-0000-4000-8000-000000000002'), 0, 'sweep_pending: once Sb has its integrity card the session is complete and drops out');
select is((select count(*)::int from pg_temp.sweep_pending(1000) where stage = 'session_mirror' and session_id = 'a4000000-0000-4000-8000-000000000011'), 0, 'sweep_pending: once X1 has a sessions row it is no longer a session_mirror row');
select is((select count(*)::int from pg_temp.sweep_pending(1000) where stage = 'quality_score' and session_id = 'a4000000-0000-4000-8000-000000000011'), 1, 'sweep_pending: X1 moves on to quality_score (no quality card yet)');
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
-- DB review m3 m-7a: X2 is mirrored just now (DO times = now()) with no card at all, so only the age guard keeps it off
-- the quality_score and integrity_band stages.
set local role trace_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
insert into public.sessions (id, org_id, test_version_id, ruleset_version_id, invitation_id, consent_id, state, submit_kind, submitted_at, adult_confirmed_at_start, started_at, server_deadline_at, mirror_seq, receipt_ref) values
  ('a4000000-0000-4000-8000-000000000012', 'a1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', pg_temp.rs('f1000000-0000-4000-8000-000000000001'), 'a2000000-0000-4000-8000-000000000012', 'a3000000-0000-4000-8000-000000000012', 'submitted', 'candidate', now(), true, (select started_at from public.invitations where id = 'a2000000-0000-4000-8000-000000000012'), now() + interval '30 minutes', 1, 'RCPT0012');
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;
set local role trace_worker;
select is((select count(*)::int from pg_temp.sweep_pending(1000) where session_id = 'a4000000-0000-4000-8000-000000000012' and stage = 'quality_score'), 0, 'sweep_pending: a freshly submitted session with no quality card is not a quality_score row yet (age guard, DB review m3 m-7a)');
select is((select count(*)::int from pg_temp.sweep_pending(1000) where session_id = 'a4000000-0000-4000-8000-000000000012' and stage = 'integrity_band'), 0, 'sweep_pending: a freshly submitted session with no integrity card is not an integrity_band row yet (age guard, DB review m3 m-7a)');
reset role;
reset request.jwt.claims;
reset trace.job_org_id;
reset trace.api_org_id;

select is((select count(distinct stage)::int from pg_temp.sweep_pending(3)), 3, 'sweep_pending: a small p_limit still returns every stalled stage (round-robin by age, so one stage''s poison rows cannot starve the others; DB review m3 m-5)');

select * from finish();
rollback;
