-- rls_d1_cards (spec specs/d1-demo-slice.md 3.6 row "rls_d1_cards"; 3.2 "Read-model cards and the report pointer"; 3.3 rows quality_cards,
-- integrity_cards, integrity_timeline_entries; R-1, R-2; decisions L-3, L-4, L-7, L-28; invariants I-1, I-9, I-10).
-- RED first: targets migration <ts3>_d1_results.sql (fixtures also need <ts1>, <ts2>). Personas are synthetic.
-- Session fixtures follow the 3.2 migration-2 column lists (see NOTES.md for what was assumed).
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
-- keys() lists the top-level keys of an audit details object, sorted and comma-joined.
create function pg_temp.keys(p_details jsonb) returns text language sql as $f$
  select coalesce(string_agg(k, ',' order by k), '') from jsonb_object_keys(p_details) as k
$f$;
grant execute on function pg_temp.keys(jsonb) to public;
grant usage on schema extensions to authenticated, anon, service_role;
select plan(175);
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
-- Personas (spec D1 3.6): synthetic users, fixed ids, created on the operator path (postgres, no claims).
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'p-owner-admin@example.test'),
  ('00000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'p-admin@example.test'),
  ('00000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'p-admin-aal1@example.test'),
  ('00000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'p-recruiter-otp@example.test'),
  ('00000000-0000-4000-8000-000000000007', 'authenticated', 'authenticated', 'p-reviewer-asg@example.test'),
  ('00000000-0000-4000-8000-000000000008', 'authenticated', 'authenticated', 'p-hm@example.test'),
  ('00000000-0000-4000-8000-000000000009', 'authenticated', 'authenticated', 'p-ws-recruiter@example.test'),
  ('00000000-0000-4000-8000-000000000014', 'authenticated', 'authenticated', 'p-reviewer-other@example.test'),
  ('00000000-0000-4000-8000-00000000000e', 'authenticated', 'authenticated', 'p-b-admin@example.test');
-- Orgs A and B (customers). The org-seed trigger of migration 3 gives each a notice, band rules v1 and a rubric.
insert into public.orgs (id, kind, name, slug) values
  ('a1000000-0000-4000-8000-000000000001', 'customer', 'Org A', 'org-a-test'),
  ('a1000000-0000-4000-8000-000000000003', 'customer', 'Org B', 'org-b-test');
-- Operator-inserted test rule table v2 for org A (D1-DB-1): the four d1-v1 rules plus two validated T3 soft rules, so
-- the two-soft-families Review fixtures below carry flags the session's rule table really holds. INSERT is allowed on
-- the operator path; only UPDATE, DELETE and TRUNCATE are frozen. Org A's drafts pin v2 (the L-8 trigger takes the
-- latest version).
insert into integrity.band_rule_versions (org_id, version_no, families, coverage_floor_permille, coverage_photo_missing_factor_permille, rules, content_sha256) values
  ('a1000000-0000-4000-8000-000000000001', 2, array['paste', 'input_origin', 'focus'], 700, 750,
   (select b.rules from integrity.band_rule_versions b where b.org_id = 'a1000000-0000-4000-8000-000000000001' and b.version_no = 1)
     || '[{"id": "X-SOFT-FOCUS", "kinds": ["tab_hidden"], "family": "focus", "tier": "T3", "severity": "soft", "validated": true}, {"id": "X-SOFT-PASTE", "kinds": ["drop"], "family": "paste", "tier": "T3", "severity": "soft", "validated": true}, {"id": "X-RAW-PASTE", "kinds": ["paste"], "family": "paste", "tier": "T3", "severity": "soft", "validated": true, "rawMedia": true}]'::jsonb,
   repeat('f', 64));
insert into public.workspaces (id, org_id, name, kind, is_default) values
  ('b1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'Default', 'default', true),
  ('b1000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'Client A2', 'client', false),
  ('b1000000-0000-4000-8000-000000000004', 'a1000000-0000-4000-8000-000000000003', 'Default', 'default', true);
insert into public.memberships (org_id, user_id, roles, workspace_id, display_name, status) values
  ('a1000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', '{org_owner,admin}', null, 'Persona Owner Admin', 'active'),
  ('a1000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003', '{admin}', null, 'Persona Admin', 'active'),
  ('a1000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000004', '{admin}', null, 'Persona Admin Aal1', 'active'),
  ('a1000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000005', '{recruiter}', null, 'Persona Recruiter Otp', 'active'),
  ('a1000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000007', '{reviewer}', null, 'Persona Reviewer Assigned', 'active'),
  ('a1000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000008', '{hiring_manager}', null, 'Persona Hiring Manager', 'active'),
  ('a1000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000009', '{recruiter}', 'b1000000-0000-4000-8000-000000000002', 'Persona Ws Recruiter', 'active'),
  ('a1000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000014', '{reviewer}', null, 'Persona Reviewer Other', 'active'),
  ('a1000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-00000000000e', '{org_owner,admin}', null, 'Persona B Admin', 'active');
-- Authoring fixtures on the operator path: T1 (ws A1), T2 (ws A2), TB (org B), each with version 1, one mcq section,
-- one item and its key. The L-8 trigger (migration 3) creates each draft ruleset row and pins the notice; the
-- versions are then published on the operator path (published_by/creator assignment stay null/skipped there).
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
-- The assigned reviewer persona is assigned to T1 on the operator path (so the S* arm has something to see).
insert into public.assignments (org_id, membership_id, scope, test_id, as_role)
  select m.org_id, m.id, 'test', 'e1000000-0000-4000-8000-000000000001', 'reviewer'
  from public.memberships m where m.org_id = 'a1000000-0000-4000-8000-000000000001' and m.user_id = '00000000-0000-4000-8000-000000000007';
-- Session fixtures through the real roles, in the real order (spec 3.2 migration 2 columns):
-- operator inserts the invitations; trace_api sends, verifies, adds the age step, consent, session_id, started;
-- trace_worker mirrors the sessions row, marks the invitation submitted and creates the report pointer row.
insert into public.invitations (id, org_id, workspace_id, test_id, test_version_id, candidate_label, contact_email, link_token_hash, adult_confirmed_by_inviter, status, expires_at) values
  ('a2000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Candidate 0', 'c01@example.test', '0000000000000000000000000000000000000000000000000000000000abc001', true, 'created', '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Candidate 0', 'c02@example.test', '0000000000000000000000000000000000000000000000000000000000abc002', true, 'created', '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Candidate 0', 'c03@example.test', '0000000000000000000000000000000000000000000000000000000000abc003', true, 'created', '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000004', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Candidate 0', 'c04@example.test', '0000000000000000000000000000000000000000000000000000000000abc004', true, 'created', '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000005', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Candidate 0', 'c05@example.test', '0000000000000000000000000000000000000000000000000000000000abc005', true, 'created', '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000006', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Candidate 0', 'c06@example.test', '0000000000000000000000000000000000000000000000000000000000abc006', true, 'created', '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000007', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Candidate 0', 'c07@example.test', '0000000000000000000000000000000000000000000000000000000000abc007', true, 'created', '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000008', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Candidate 0', 'c08@example.test', '0000000000000000000000000000000000000000000000000000000000abc008', true, 'created', '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000009', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Candidate 0', 'c09@example.test', '0000000000000000000000000000000000000000000000000000000000abc009', true, 'created', '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Candidate 0', 'c0a@example.test', '0000000000000000000000000000000000000000000000000000000000abc00a', true, 'created', '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Candidate 0', 'c0b@example.test', '0000000000000000000000000000000000000000000000000000000000abc00b', true, 'created', '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-00000000000c', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Candidate 0', 'c0c@example.test', '0000000000000000000000000000000000000000000000000000000000abc00c', true, 'created', '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-00000000000d', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Candidate 0', 'c0d@example.test', '0000000000000000000000000000000000000000000000000000000000abc00d', true, 'created', '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-00000000000e', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Candidate 0', 'c0e@example.test', '0000000000000000000000000000000000000000000000000000000000abc00e', true, 'created', '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-00000000000f', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000002', 'Candidate 0', 'c0f@example.test', '0000000000000000000000000000000000000000000000000000000000abc00f', true, 'created', '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000010', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Candidate 0', 'c10@example.test', '0000000000000000000000000000000000000000000000000000000000abc010', true, 'created', '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000011', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Candidate 0', 'c11@example.test', '0000000000000000000000000000000000000000000000000000000000abc011', true, 'created', '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000012', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Candidate 0', 'c12@example.test', '0000000000000000000000000000000000000000000000000000000000abc012', true, 'created', '2030-01-01 00:00:00+00'),
  ('a2000000-0000-4000-8000-000000000040', 'a1000000-0000-4000-8000-000000000003', 'b1000000-0000-4000-8000-000000000004', 'e1000000-0000-4000-8000-00000000000b', 'f1000000-0000-4000-8000-00000000000b', 'Candidate 0', 'c40@example.test', '0000000000000000000000000000000000000000000000000000000000abc040', true, 'created', '2030-01-01 00:00:00+00');
set local role trace_api;
set local trace.api_org_id = 'a1000000-0000-4000-8000-000000000001';
update public.invitations set status = 'sent' where id in ('a2000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000003', 'a2000000-0000-4000-8000-000000000004', 'a2000000-0000-4000-8000-000000000005', 'a2000000-0000-4000-8000-000000000006', 'a2000000-0000-4000-8000-000000000007', 'a2000000-0000-4000-8000-000000000008', 'a2000000-0000-4000-8000-000000000009', 'a2000000-0000-4000-8000-00000000000a', 'a2000000-0000-4000-8000-00000000000b', 'a2000000-0000-4000-8000-00000000000c', 'a2000000-0000-4000-8000-00000000000d', 'a2000000-0000-4000-8000-00000000000e', 'a2000000-0000-4000-8000-00000000000f', 'a2000000-0000-4000-8000-000000000010', 'a2000000-0000-4000-8000-000000000011', 'a2000000-0000-4000-8000-000000000012');
update public.invitations set status = 'otp_verified' where id in ('a2000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000003', 'a2000000-0000-4000-8000-000000000004', 'a2000000-0000-4000-8000-000000000005', 'a2000000-0000-4000-8000-000000000006', 'a2000000-0000-4000-8000-000000000007', 'a2000000-0000-4000-8000-000000000008', 'a2000000-0000-4000-8000-000000000009', 'a2000000-0000-4000-8000-00000000000a', 'a2000000-0000-4000-8000-00000000000b', 'a2000000-0000-4000-8000-00000000000c', 'a2000000-0000-4000-8000-00000000000d', 'a2000000-0000-4000-8000-00000000000e', 'a2000000-0000-4000-8000-00000000000f', 'a2000000-0000-4000-8000-000000000010', 'a2000000-0000-4000-8000-000000000011', 'a2000000-0000-4000-8000-000000000012');
select pg_temp.cand_adult(true, 'a2000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000003', 'a2000000-0000-4000-8000-000000000004', 'a2000000-0000-4000-8000-000000000005', 'a2000000-0000-4000-8000-000000000006', 'a2000000-0000-4000-8000-000000000007', 'a2000000-0000-4000-8000-000000000008', 'a2000000-0000-4000-8000-000000000009', 'a2000000-0000-4000-8000-00000000000a', 'a2000000-0000-4000-8000-00000000000b', 'a2000000-0000-4000-8000-00000000000c', 'a2000000-0000-4000-8000-00000000000d', 'a2000000-0000-4000-8000-00000000000e', 'a2000000-0000-4000-8000-00000000000f', 'a2000000-0000-4000-8000-000000000010', 'a2000000-0000-4000-8000-000000000011', 'a2000000-0000-4000-8000-000000000012');
select pg_temp.cand_consent(c.cid, c.iid) from (values ('a3000000-0000-4000-8000-000000000001'::uuid, 'a2000000-0000-4000-8000-000000000001'::uuid), ('a3000000-0000-4000-8000-000000000002'::uuid, 'a2000000-0000-4000-8000-000000000002'::uuid), ('a3000000-0000-4000-8000-000000000003'::uuid, 'a2000000-0000-4000-8000-000000000003'::uuid), ('a3000000-0000-4000-8000-000000000004'::uuid, 'a2000000-0000-4000-8000-000000000004'::uuid), ('a3000000-0000-4000-8000-000000000005'::uuid, 'a2000000-0000-4000-8000-000000000005'::uuid), ('a3000000-0000-4000-8000-000000000006'::uuid, 'a2000000-0000-4000-8000-000000000006'::uuid), ('a3000000-0000-4000-8000-000000000007'::uuid, 'a2000000-0000-4000-8000-000000000007'::uuid), ('a3000000-0000-4000-8000-000000000008'::uuid, 'a2000000-0000-4000-8000-000000000008'::uuid), ('a3000000-0000-4000-8000-000000000009'::uuid, 'a2000000-0000-4000-8000-000000000009'::uuid), ('a3000000-0000-4000-8000-00000000000a'::uuid, 'a2000000-0000-4000-8000-00000000000a'::uuid), ('a3000000-0000-4000-8000-00000000000b'::uuid, 'a2000000-0000-4000-8000-00000000000b'::uuid), ('a3000000-0000-4000-8000-00000000000c'::uuid, 'a2000000-0000-4000-8000-00000000000c'::uuid), ('a3000000-0000-4000-8000-00000000000d'::uuid, 'a2000000-0000-4000-8000-00000000000d'::uuid), ('a3000000-0000-4000-8000-00000000000e'::uuid, 'a2000000-0000-4000-8000-00000000000e'::uuid), ('a3000000-0000-4000-8000-00000000000f'::uuid, 'a2000000-0000-4000-8000-00000000000f'::uuid), ('a3000000-0000-4000-8000-000000000010'::uuid, 'a2000000-0000-4000-8000-000000000010'::uuid), ('a3000000-0000-4000-8000-000000000011'::uuid, 'a2000000-0000-4000-8000-000000000011'::uuid), ('a3000000-0000-4000-8000-000000000012'::uuid, 'a2000000-0000-4000-8000-000000000012'::uuid)) as c (cid, iid);
select pg_temp.fixture_session(c.iid, c.sid) from (values ('a2000000-0000-4000-8000-000000000001'::uuid, 'a4000000-0000-4000-8000-000000000001'::uuid), ('a2000000-0000-4000-8000-000000000002'::uuid, 'a4000000-0000-4000-8000-000000000002'::uuid), ('a2000000-0000-4000-8000-000000000003'::uuid, 'a4000000-0000-4000-8000-000000000003'::uuid), ('a2000000-0000-4000-8000-000000000004'::uuid, 'a4000000-0000-4000-8000-000000000004'::uuid), ('a2000000-0000-4000-8000-000000000005'::uuid, 'a4000000-0000-4000-8000-000000000005'::uuid), ('a2000000-0000-4000-8000-000000000006'::uuid, 'a4000000-0000-4000-8000-000000000006'::uuid), ('a2000000-0000-4000-8000-000000000007'::uuid, 'a4000000-0000-4000-8000-000000000007'::uuid), ('a2000000-0000-4000-8000-000000000008'::uuid, 'a4000000-0000-4000-8000-000000000008'::uuid), ('a2000000-0000-4000-8000-000000000009'::uuid, 'a4000000-0000-4000-8000-000000000009'::uuid), ('a2000000-0000-4000-8000-00000000000a'::uuid, 'a4000000-0000-4000-8000-00000000000a'::uuid), ('a2000000-0000-4000-8000-00000000000b'::uuid, 'a4000000-0000-4000-8000-00000000000b'::uuid), ('a2000000-0000-4000-8000-00000000000c'::uuid, 'a4000000-0000-4000-8000-00000000000c'::uuid), ('a2000000-0000-4000-8000-00000000000d'::uuid, 'a4000000-0000-4000-8000-00000000000d'::uuid), ('a2000000-0000-4000-8000-00000000000e'::uuid, 'a4000000-0000-4000-8000-00000000000e'::uuid), ('a2000000-0000-4000-8000-00000000000f'::uuid, 'a4000000-0000-4000-8000-00000000000f'::uuid), ('a2000000-0000-4000-8000-000000000010'::uuid, 'a4000000-0000-4000-8000-000000000010'::uuid), ('a2000000-0000-4000-8000-000000000011'::uuid, 'a4000000-0000-4000-8000-000000000011'::uuid), ('a2000000-0000-4000-8000-000000000012'::uuid, 'a4000000-0000-4000-8000-000000000012'::uuid)) as c (iid, sid);
update public.invitations i set status = 'started', started_at = c.st
  from (values ('a2000000-0000-4000-8000-000000000001'::uuid, '2026-10-14 10:00:00+00'::timestamptz), ('a2000000-0000-4000-8000-000000000002'::uuid, '2026-10-14 10:00:00+00'::timestamptz), ('a2000000-0000-4000-8000-000000000003'::uuid, '2026-10-14 10:00:00+00'::timestamptz), ('a2000000-0000-4000-8000-000000000004'::uuid, '2026-10-14 10:00:00+00'::timestamptz), ('a2000000-0000-4000-8000-000000000005'::uuid, '2026-10-14 10:00:00+00'::timestamptz), ('a2000000-0000-4000-8000-000000000006'::uuid, '2026-10-14 10:00:00+00'::timestamptz), ('a2000000-0000-4000-8000-000000000007'::uuid, '2026-10-14 10:00:00+00'::timestamptz), ('a2000000-0000-4000-8000-000000000008'::uuid, '2026-10-14 10:00:00+00'::timestamptz), ('a2000000-0000-4000-8000-000000000009'::uuid, '2026-10-14 10:00:00+00'::timestamptz), ('a2000000-0000-4000-8000-00000000000a'::uuid, '2026-10-14 10:00:00+00'::timestamptz), ('a2000000-0000-4000-8000-00000000000b'::uuid, '2026-10-14 10:00:00+00'::timestamptz), ('a2000000-0000-4000-8000-00000000000c'::uuid, '2026-10-14 10:00:00+00'::timestamptz), ('a2000000-0000-4000-8000-00000000000d'::uuid, '2026-10-14 10:00:00+00'::timestamptz), ('a2000000-0000-4000-8000-00000000000e'::uuid, '2026-10-14 10:00:00+00'::timestamptz), ('a2000000-0000-4000-8000-00000000000f'::uuid, '2026-10-14 10:00:00+00'::timestamptz), ('a2000000-0000-4000-8000-000000000010'::uuid, '2026-10-14 10:00:00+00'::timestamptz), ('a2000000-0000-4000-8000-000000000011'::uuid, '2026-10-14 10:00:00+00'::timestamptz), ('a2000000-0000-4000-8000-000000000012'::uuid, '2026-10-14 10:00:00+00'::timestamptz)) as c (iid, st)
  where i.id = c.iid;
reset role;
reset trace.api_org_id;
set local role trace_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
insert into public.sessions (id, org_id, test_version_id, ruleset_version_id, invitation_id, consent_id, state, submit_kind, adult_confirmed_at_start, started_at, server_deadline_at, submitted_at, mirror_seq, receipt_ref)
  select 'a4000000-0000-4000-8000-000000000001'::uuid, i.org_id, i.test_version_id, c.ruleset_version_id, i.id, c.id, 'submitted', 'candidate', true, '2026-10-14 10:00:00+00'::timestamptz, '2026-10-14 10:31:00+00'::timestamptz, '2026-10-14 10:20:00+00'::timestamptz, 1, 'RCPT0001' from public.invitations i join public.consents c on c.org_id = i.org_id and c.invitation_id = i.id where i.id = 'a2000000-0000-4000-8000-000000000001'
union all
  select 'a4000000-0000-4000-8000-000000000002'::uuid, i.org_id, i.test_version_id, c.ruleset_version_id, i.id, c.id, 'submitted', 'candidate', true, '2026-10-14 10:00:00+00'::timestamptz, '2026-10-14 10:31:00+00'::timestamptz, '2026-10-14 10:20:00+00'::timestamptz, 1, 'RCPT0002' from public.invitations i join public.consents c on c.org_id = i.org_id and c.invitation_id = i.id where i.id = 'a2000000-0000-4000-8000-000000000002'
union all
  select 'a4000000-0000-4000-8000-000000000003'::uuid, i.org_id, i.test_version_id, c.ruleset_version_id, i.id, c.id, 'submitted', 'candidate', true, '2026-10-14 10:00:00+00'::timestamptz, '2026-10-14 10:31:00+00'::timestamptz, '2026-10-14 10:20:00+00'::timestamptz, 1, 'RCPT0003' from public.invitations i join public.consents c on c.org_id = i.org_id and c.invitation_id = i.id where i.id = 'a2000000-0000-4000-8000-000000000003'
union all
  select 'a4000000-0000-4000-8000-000000000004'::uuid, i.org_id, i.test_version_id, c.ruleset_version_id, i.id, c.id, 'submitted', 'candidate', true, '2026-10-14 10:00:00+00'::timestamptz, '2026-10-14 10:31:00+00'::timestamptz, '2026-10-14 10:20:00+00'::timestamptz, 1, 'RCPT0004' from public.invitations i join public.consents c on c.org_id = i.org_id and c.invitation_id = i.id where i.id = 'a2000000-0000-4000-8000-000000000004'
union all
  select 'a4000000-0000-4000-8000-000000000005'::uuid, i.org_id, i.test_version_id, c.ruleset_version_id, i.id, c.id, 'submitted', 'candidate', true, '2026-10-14 10:00:00+00'::timestamptz, '2026-10-14 10:31:00+00'::timestamptz, '2026-10-14 10:20:00+00'::timestamptz, 1, 'RCPT0005' from public.invitations i join public.consents c on c.org_id = i.org_id and c.invitation_id = i.id where i.id = 'a2000000-0000-4000-8000-000000000005'
union all
  select 'a4000000-0000-4000-8000-000000000006'::uuid, i.org_id, i.test_version_id, c.ruleset_version_id, i.id, c.id, 'submitted', 'candidate', true, '2026-10-14 10:00:00+00'::timestamptz, '2026-10-14 10:31:00+00'::timestamptz, '2026-10-14 10:20:00+00'::timestamptz, 1, 'RCPT0006' from public.invitations i join public.consents c on c.org_id = i.org_id and c.invitation_id = i.id where i.id = 'a2000000-0000-4000-8000-000000000006'
union all
  select 'a4000000-0000-4000-8000-000000000007'::uuid, i.org_id, i.test_version_id, c.ruleset_version_id, i.id, c.id, 'submitted', 'candidate', true, '2026-10-14 10:00:00+00'::timestamptz, '2026-10-14 10:31:00+00'::timestamptz, '2026-10-14 10:20:00+00'::timestamptz, 1, 'RCPT0007' from public.invitations i join public.consents c on c.org_id = i.org_id and c.invitation_id = i.id where i.id = 'a2000000-0000-4000-8000-000000000007'
union all
  select 'a4000000-0000-4000-8000-000000000008'::uuid, i.org_id, i.test_version_id, c.ruleset_version_id, i.id, c.id, 'submitted', 'candidate', true, '2026-10-14 10:00:00+00'::timestamptz, '2026-10-14 10:31:00+00'::timestamptz, '2026-10-14 10:20:00+00'::timestamptz, 1, 'RCPT0008' from public.invitations i join public.consents c on c.org_id = i.org_id and c.invitation_id = i.id where i.id = 'a2000000-0000-4000-8000-000000000008'
union all
  select 'a4000000-0000-4000-8000-000000000009'::uuid, i.org_id, i.test_version_id, c.ruleset_version_id, i.id, c.id, 'submitted', 'candidate', true, '2026-10-14 10:00:00+00'::timestamptz, '2026-10-14 10:31:00+00'::timestamptz, '2026-10-14 10:20:00+00'::timestamptz, 1, 'RCPT0009' from public.invitations i join public.consents c on c.org_id = i.org_id and c.invitation_id = i.id where i.id = 'a2000000-0000-4000-8000-000000000009'
union all
  select 'a4000000-0000-4000-8000-00000000000a'::uuid, i.org_id, i.test_version_id, c.ruleset_version_id, i.id, c.id, 'submitted', 'candidate', true, '2026-10-14 10:00:00+00'::timestamptz, '2026-10-14 10:31:00+00'::timestamptz, '2026-10-14 10:20:00+00'::timestamptz, 1, 'RCPT000A' from public.invitations i join public.consents c on c.org_id = i.org_id and c.invitation_id = i.id where i.id = 'a2000000-0000-4000-8000-00000000000a'
union all
  select 'a4000000-0000-4000-8000-00000000000b'::uuid, i.org_id, i.test_version_id, c.ruleset_version_id, i.id, c.id, 'submitted', 'candidate', true, '2026-10-14 10:00:00+00'::timestamptz, '2026-10-14 10:31:00+00'::timestamptz, '2026-10-14 10:20:00+00'::timestamptz, 1, 'RCPT000B' from public.invitations i join public.consents c on c.org_id = i.org_id and c.invitation_id = i.id where i.id = 'a2000000-0000-4000-8000-00000000000b'
union all
  select 'a4000000-0000-4000-8000-00000000000c'::uuid, i.org_id, i.test_version_id, c.ruleset_version_id, i.id, c.id, 'submitted', 'candidate', true, '2026-10-14 10:00:00+00'::timestamptz, '2026-10-14 10:31:00+00'::timestamptz, '2026-10-14 10:20:00+00'::timestamptz, 1, 'RCPT000C' from public.invitations i join public.consents c on c.org_id = i.org_id and c.invitation_id = i.id where i.id = 'a2000000-0000-4000-8000-00000000000c'
union all
  select 'a4000000-0000-4000-8000-00000000000d'::uuid, i.org_id, i.test_version_id, c.ruleset_version_id, i.id, c.id, 'submitted', 'candidate', true, '2026-10-14 10:00:00+00'::timestamptz, '2026-10-14 10:31:00+00'::timestamptz, '2026-10-14 10:20:00+00'::timestamptz, 1, 'RCPT000D' from public.invitations i join public.consents c on c.org_id = i.org_id and c.invitation_id = i.id where i.id = 'a2000000-0000-4000-8000-00000000000d'
union all
  select 'a4000000-0000-4000-8000-00000000000e'::uuid, i.org_id, i.test_version_id, c.ruleset_version_id, i.id, c.id, 'submitted', 'candidate', true, '2026-10-14 10:00:00+00'::timestamptz, '2026-10-14 10:31:00+00'::timestamptz, '2026-10-14 10:20:00+00'::timestamptz, 1, 'RCPT000E' from public.invitations i join public.consents c on c.org_id = i.org_id and c.invitation_id = i.id where i.id = 'a2000000-0000-4000-8000-00000000000e'
union all
  select 'a4000000-0000-4000-8000-00000000000f'::uuid, i.org_id, i.test_version_id, c.ruleset_version_id, i.id, c.id, 'submitted', 'candidate', true, '2026-10-14 10:00:00+00'::timestamptz, '2026-10-14 10:31:00+00'::timestamptz, '2026-10-14 10:20:00+00'::timestamptz, 1, 'RCPT000F' from public.invitations i join public.consents c on c.org_id = i.org_id and c.invitation_id = i.id where i.id = 'a2000000-0000-4000-8000-00000000000f'
union all
  select 'a4000000-0000-4000-8000-000000000010'::uuid, i.org_id, i.test_version_id, c.ruleset_version_id, i.id, c.id, 'submitted', 'candidate', true, '2026-10-14 10:00:00+00'::timestamptz, '2026-10-14 10:31:00+00'::timestamptz, '2026-10-14 10:20:00+00'::timestamptz, 1, 'RCPT0010' from public.invitations i join public.consents c on c.org_id = i.org_id and c.invitation_id = i.id where i.id = 'a2000000-0000-4000-8000-000000000010'
union all
  select 'a4000000-0000-4000-8000-000000000011'::uuid, i.org_id, i.test_version_id, c.ruleset_version_id, i.id, c.id, 'submitted', 'candidate', true, '2026-10-14 10:00:00+00'::timestamptz, '2026-10-14 10:31:00+00'::timestamptz, '2026-10-14 10:20:00+00'::timestamptz, 1, 'RCPT0011' from public.invitations i join public.consents c on c.org_id = i.org_id and c.invitation_id = i.id where i.id = 'a2000000-0000-4000-8000-000000000011'
union all
  select 'a4000000-0000-4000-8000-000000000012'::uuid, i.org_id, i.test_version_id, c.ruleset_version_id, i.id, c.id, 'submitted', 'candidate', true, '2026-10-14 10:00:00+00'::timestamptz, '2026-10-14 10:31:00+00'::timestamptz, '2026-10-14 10:20:00+00'::timestamptz, 1, 'RCPT0012' from public.invitations i join public.consents c on c.org_id = i.org_id and c.invitation_id = i.id where i.id = 'a2000000-0000-4000-8000-000000000012';
update public.invitations set status = 'submitted' where id in ('a2000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000003', 'a2000000-0000-4000-8000-000000000004', 'a2000000-0000-4000-8000-000000000005', 'a2000000-0000-4000-8000-000000000006', 'a2000000-0000-4000-8000-000000000007', 'a2000000-0000-4000-8000-000000000008', 'a2000000-0000-4000-8000-000000000009', 'a2000000-0000-4000-8000-00000000000a', 'a2000000-0000-4000-8000-00000000000b', 'a2000000-0000-4000-8000-00000000000c', 'a2000000-0000-4000-8000-00000000000d', 'a2000000-0000-4000-8000-00000000000e', 'a2000000-0000-4000-8000-00000000000f', 'a2000000-0000-4000-8000-000000000010', 'a2000000-0000-4000-8000-000000000011', 'a2000000-0000-4000-8000-000000000012');
reset role;
reset trace.job_org_id;
set local role trace_api;
set local trace.api_org_id = 'a1000000-0000-4000-8000-000000000003';
update public.invitations set status = 'sent' where id in ('a2000000-0000-4000-8000-000000000040');
update public.invitations set status = 'otp_verified' where id in ('a2000000-0000-4000-8000-000000000040');
select pg_temp.cand_adult(true, 'a2000000-0000-4000-8000-000000000040');
select pg_temp.cand_consent(c.cid, c.iid) from (values ('a3000000-0000-4000-8000-000000000040'::uuid, 'a2000000-0000-4000-8000-000000000040'::uuid)) as c (cid, iid);
select pg_temp.fixture_session(c.iid, c.sid) from (values ('a2000000-0000-4000-8000-000000000040'::uuid, 'a4000000-0000-4000-8000-000000000040'::uuid)) as c (iid, sid);
update public.invitations i set status = 'started', started_at = c.st
  from (values ('a2000000-0000-4000-8000-000000000040'::uuid, '2026-10-14 10:00:00+00'::timestamptz)) as c (iid, st)
  where i.id = c.iid;
reset role;
reset trace.api_org_id;
set local role trace_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000003';
insert into public.sessions (id, org_id, test_version_id, ruleset_version_id, invitation_id, consent_id, state, submit_kind, adult_confirmed_at_start, started_at, server_deadline_at, submitted_at, mirror_seq, receipt_ref)
  select 'a4000000-0000-4000-8000-000000000040'::uuid, i.org_id, i.test_version_id, c.ruleset_version_id, i.id, c.id, 'submitted', 'candidate', true, '2026-10-14 10:00:00+00'::timestamptz, '2026-10-14 10:31:00+00'::timestamptz, '2026-10-14 10:20:00+00'::timestamptz, 1, 'RCPT0040' from public.invitations i join public.consents c on c.org_id = i.org_id and c.invitation_id = i.id where i.id = 'a2000000-0000-4000-8000-000000000040';
update public.invitations set status = 'submitted' where id in ('a2000000-0000-4000-8000-000000000040');
reset role;
reset trace.job_org_id;
-- Fixture: quality scores for every session but C05, and the quality cards that are not under test, as the quality worker.
set local role trace_quality_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 80, '[{"position": 1, "weight": 1, "score": 80}]', 40, true, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000001', 20, '[{"position": 1, "weight": 1, "score": 20}]', 40, false, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-000000000001', 70, '[{"position": 1, "weight": 1, "score": 70}]', 40, true, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-000000000004', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', 'f1000000-0000-4000-8000-000000000001', 90, '[{"position": 1, "weight": 1, "score": 90}]', 40, true, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-000000000006', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000006', 'f1000000-0000-4000-8000-000000000001', 60, '[{"position": 1, "weight": 1, "score": 60}]', 40, true, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-000000000007', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000007', 'f1000000-0000-4000-8000-000000000001', 10, '[{"position": 1, "weight": 1, "score": 10}]', 40, false, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-000000000008', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000008', 'f1000000-0000-4000-8000-000000000001', 80, '[{"position": 1, "weight": 1, "score": 80}]', 40, true, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-000000000009', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000009', 'f1000000-0000-4000-8000-000000000001', 80, '[{"position": 1, "weight": 1, "score": 80}]', 40, true, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000a', 'f1000000-0000-4000-8000-000000000001', 80, '[{"position": 1, "weight": 1, "score": 80}]', 40, true, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000b', 'f1000000-0000-4000-8000-000000000001', 80, '[{"position": 1, "weight": 1, "score": 80}]', 40, true, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-00000000000c', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000c', 'f1000000-0000-4000-8000-000000000001', 80, '[{"position": 1, "weight": 1, "score": 80}]', 40, true, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-00000000000d', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000d', 'f1000000-0000-4000-8000-000000000001', 80, '[{"position": 1, "weight": 1, "score": 80}]', 40, true, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-00000000000e', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000e', 'f1000000-0000-4000-8000-000000000001', 80, '[{"position": 1, "weight": 1, "score": 80}]', 40, true, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-00000000000f', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000f', 'f1000000-0000-4000-8000-000000000002', 80, '[{"position": 1, "weight": 1, "score": 80}]', 40, true, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-000000000010', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000010', 'f1000000-0000-4000-8000-000000000001', 10, '[{"position": 1, "weight": 1, "score": 10}]', 40, false, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-000000000011', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000011', 'f1000000-0000-4000-8000-000000000001', 10, '[{"position": 1, "weight": 1, "score": 10}]', 40, false, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-000000000012', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'f1000000-0000-4000-8000-000000000001', 70, '[{"position": 1, "weight": 1, "score": 70}]', 40, true, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', 'a5000000-0000-4000-8000-000000000004');
insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000006', 'a5000000-0000-4000-8000-000000000006');
insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000007', 'a5000000-0000-4000-8000-000000000007');
insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000008', 'a5000000-0000-4000-8000-000000000008');
insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000009', 'a5000000-0000-4000-8000-000000000009');
insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000a', 'a5000000-0000-4000-8000-00000000000a');
insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000b', 'a5000000-0000-4000-8000-00000000000b');
insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000c', 'a5000000-0000-4000-8000-00000000000c');
insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000d', 'a5000000-0000-4000-8000-00000000000d');
insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000e', 'a5000000-0000-4000-8000-00000000000e');
insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000f', 'a5000000-0000-4000-8000-00000000000f');
insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000011', 'a5000000-0000-4000-8000-000000000011');
reset role;
reset trace.job_org_id;
set local role trace_quality_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000003';
insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version, computed_at) values ('a5000000-0000-4000-8000-000000000040', 'a1000000-0000-4000-8000-000000000003', 'a4000000-0000-4000-8000-000000000040', 'f1000000-0000-4000-8000-00000000000b', 80, '[{"position": 1, "weight": 1, "score": 80}]', 40, true, 'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', '2026-10-14 10:21:00+00');
insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000003', 'a4000000-0000-4000-8000-000000000040', 'a5000000-0000-4000-8000-000000000040');
reset role;
reset trace.job_org_id;
-- Fixture: integrity results for every session, then the flags the cases need (the flag trigger needs the quality card).
set local role trace_integrity_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000001', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000001'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000001')), 'band-engine-1', 'clear', 1.00, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000002'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000002')), 'band-engine-1', 'review', 0.67, 800, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000003', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000003'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000003')), 'band-engine-1', 'clear', 1.00, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-000000000004', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000004'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000004')), 'band-engine-1', 'review', 0.67, 900, 700, true, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-000000000005', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000005', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000005'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000005')), 'band-engine-1', 'clear', 1.00, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-000000000006', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000006', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000006'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000006')), 'band-engine-1', 'clear', 1.00, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-000000000007', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000007', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000007'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000007')), 'band-engine-1', 'review', 0.67, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-000000000008', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000008', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000008'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000008')), 'band-engine-1', 'strong_concern', 0.67, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-000000000009', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000009', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000009'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000009')), 'band-engine-1', 'review', 0.67, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000a', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-00000000000a'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-00000000000a')), 'band-engine-1', 'clear', 1.00, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000b', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-00000000000b'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-00000000000b')), 'band-engine-1', 'review', 0.67, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-00000000000c', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000c', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-00000000000c'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-00000000000c')), 'band-engine-1', 'review', 0.67, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-00000000000d', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000d', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-00000000000d'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-00000000000d')), 'band-engine-1', 'strong_concern', 0.67, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-00000000000e', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000e', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-00000000000e'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-00000000000e')), 'band-engine-1', 'strong_concern', 0.67, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-00000000000f', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000f', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-00000000000f'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-00000000000f')), 'band-engine-1', 'clear', 1.00, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-000000000010', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000010', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000010'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000010')), 'band-engine-1', 'clear', 1.00, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-000000000011', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000011', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000011'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000011')), 'band-engine-1', 'clear', 1.00, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-000000000012', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000012'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000012')), 'band-engine-1', 'clear', 1.00, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', 'D1-PASTE', 'paste', 'T3', 'medium', false, false, 1, 1000, 'pending', '{1}');
insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000007', 'D1-PASTE', 'paste', 'T3', 'medium', false, false, 1, 1000, 'not_used', '{1}');
insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000a', 'D1-PASTE', 'paste', 'T3', 'medium', false, false, 1, 1000, 'pending', '{1}');
insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-000000000004', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000b', 'X-SOFT-FOCUS', 'focus', 'T3', 'soft', false, false, 1, 1000, 'pending', '{1}');
insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-000000000005', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000b', 'X-SOFT-PASTE', 'paste', 'T3', 'soft', false, false, 1, 1000, 'pending', '{1}');
insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-000000000006', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000c', 'X-SOFT-FOCUS', 'focus', 'T3', 'soft', false, false, 1, 1000, 'pending', '{1}');
insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-000000000007', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000d', 'D1-UNTRUSTED-INPUT', 'input_origin', 'T3', 'hard', true, false, 1, 1000, 'pending', '{1}');
insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-000000000008', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000e', 'D1-PASTE', 'paste', 'T3', 'medium', false, false, 1, 1000, 'pending', '{1}');
insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-000000000009', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000011', 'D1-PASTE', 'paste', 'T3', 'medium', false, false, 1, 1000, 'not_used', '{1}');
reset role;
reset trace.job_org_id;
set local role trace_integrity_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000003';
insert into integrity.results (id, org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength, coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at) values ('a6000000-0000-4000-8000-000000000040', 'a1000000-0000-4000-8000-000000000003', 'a4000000-0000-4000-8000-000000000040', (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000040'), (select r.band_rule_version_id from public.ruleset_versions r where r.id = (select ruleset_version_id from public.sessions where id = 'a4000000-0000-4000-8000-000000000040')), 'band-engine-1', 'clear', 1.00, 900, 700, false, repeat('e', 64), '2026-10-14 10:22:00+00');
reset role;
reset trace.job_org_id;
-- ===== public.quality_cards: written by the quality worker only; fill trigger overwrites every value (R-1) =====
set local role trace_quality_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
select is(pg_temp.try($$insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-000000000001')$$), 'OK 1', 'quality_cards I: the quality worker inserts a card from the ids alone');
select matches(pg_temp.try($$insert into public.quality_cards (org_id, session_id, quality_score_id, score, meets_cutoff, quality_cutoff, scoring_version) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002', 'a5000000-0000-4000-8000-000000000002', 100, true, 0, 'forged')$$), '^(OK 1|42501)', 'quality_cards I: supplied value columns are overwritten by the fill trigger or refused (never stored as given)');
select matches(pg_temp.try($$insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002', 'a5000000-0000-4000-8000-000000000002') on conflict do nothing$$), '^OK [01]$', 'quality_cards I: the ids-only insert for the same session is idempotent (on conflict do nothing)');
select matches(pg_temp.try($$insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-000000000001')$$), '^23505', 'quality_cards I: a second card for the same session is refused (unique org, session; L-5)');
select matches(pg_temp.try($$insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'a5000000-0000-4000-8000-000000000001')$$), '^(23503|42501|P0001)', 'quality_cards I: a card pointing at another session''s score is refused (composite FK to quality.scores)');
select matches(pg_temp.try($$insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000003', 'a4000000-0000-4000-8000-000000000040', 'a5000000-0000-4000-8000-000000000040')$$), '^42501', 'quality_cards I: job org A cannot insert a card for an org B session (cross-org)');
select matches(pg_temp.try($$update public.quality_cards set score = 0$$), '^42501 permission denied', 'quality_cards U: the quality worker holds no UPDATE (immutable card)');
select matches(pg_temp.try($$delete from public.quality_cards$$), '^42501 permission denied', 'quality_cards D: the quality worker holds no DELETE');
reset role;
reset trace.job_org_id;
set local role trace_quality_worker;
select matches(pg_temp.try($$insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'a5000000-0000-4000-8000-000000000012')$$), '^42501', 'quality_cards I: with no job org the quality worker cannot insert');
select is((select count(*)::int from public.quality_cards), 0, 'quality_cards S: with no job org the quality worker sees nothing');
reset role;
reset trace.job_org_id;
set local role trace_quality_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000003';
select is((select count(*)::int from public.quality_cards), 1, 'quality_cards S: job org B sees only its own card (cross-org)');
reset role;
reset trace.job_org_id;
select matches(pg_temp.try($$update public.quality_cards set score = 0$$), '^(42501|P0001)', 'quality_cards U: even the operator cannot rewrite a card (immutable)');
select is((select count(*)::int from public.quality_cards c join quality.scores s on s.org_id = c.org_id and s.id = c.quality_score_id where c.score is distinct from s.score or c.section_scores is distinct from s.section_scores or c.quality_cutoff is distinct from s.quality_cutoff or c.meets_cutoff is distinct from s.meets_cutoff or c.scoring_version is distinct from s.scoring_version or c.rubric_set_sha256 is distinct from s.rubric_set_sha256 or c.rubric_version_ids is distinct from s.rubric_version_ids or c.grader_model_id is distinct from s.grader_model_id or c.grader_adapter_version is distinct from s.grader_adapter_version or c.test_version_id is distinct from s.test_version_id or c.computed_at is distinct from s.computed_at), 0, 'quality_cards: every card equals its quality.scores source on every value column (fill trigger)');
select is((select array_agg(meets_cutoff order by session_id) from public.quality_cards where session_id in ('a4000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002')), array[true, false], 'quality_cards: meets_cutoff is derived (80 of 40 meets it, 20 of 40 does not) and never null');
select is((select c.workspace_id::text || '|' || c.test_id::text from public.quality_cards c where c.session_id = 'a4000000-0000-4000-8000-00000000000f'), 'b1000000-0000-4000-8000-000000000002|e1000000-0000-4000-8000-000000000002', 'quality_cards: workspace_id and test_id are copied from the session (L-27)');
select ok((select count(*) = 0 from information_schema.columns where table_schema = 'public' and table_name = 'quality_cards' and column_name ~* '(band|integrity|flag|evidence|review_state)'), 'quality_cards: no integrity column exists on the quality card (rule 1)');
-- ===== public.integrity_cards: written by the integrity worker; fill trigger; L-4 flow; L-28 guard =====
set local role trace_integrity_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
select is(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000001', 'a6000000-0000-4000-8000-000000000001', 'reviewed', false)$$), 'OK 1', 'integrity_cards I: direct-final insert as reviewed when the quality card exists with meets_cutoff = true');
select matches(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing, band, evidence_strength, coverage_permille, rule_table_version, engine_version) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000f', 'a6000000-0000-4000-8000-00000000000f', 'reviewed', false, 'strong_concern', 0.01, 1, 'forged', 'forged')$$), '^(OK 1|42501)', 'integrity_cards I: supplied value columns are overwritten by the fill trigger or refused (never stored as given)');
select matches(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000f', 'a6000000-0000-4000-8000-00000000000f', 'reviewed', false) on conflict do nothing$$), '^OK [01]$', 'integrity_cards I: the ids-only insert for the same session is idempotent');
select is(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', 'a6000000-0000-4000-8000-000000000004', 'reviewed', false)$$), 'OK 1', 'integrity_cards I: a Review band with a pending T3 paste flag is stored reviewed; the supplied photo_missing is overwritten');
select is(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000b', 'a6000000-0000-4000-8000-00000000000b', 'reviewed', false)$$), 'OK 1', 'integrity_cards I: Review from soft flags in two families is stored reviewed (L-28 positive)');
select is(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000d', 'a6000000-0000-4000-8000-00000000000d', 'reviewed', false)$$), 'OK 1', 'integrity_cards I: Strong concern from an untrusted T3 flag is stored reviewed (L-28 positive)');
select matches(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000001', 'a6000000-0000-4000-8000-000000000001', 'reviewed', false)$$), '^23505', 'integrity_cards I: a second card for the same (session, ruleset) is refused');
insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002', 'D1-PASTE', 'paste', 'T3', 'medium', false, false, 1, 1000, 'not_used', '{1}');
select is(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002', 'a6000000-0000-4000-8000-000000000002', 'not_reviewed_below_cutoff', false)$$), 'OK 1', 'integrity_cards I: below the cutoff the band is stored with not_reviewed_below_cutoff and every flag not_used (rule 6)');
-- L-4 flow A: awaiting_quality first, the quality card lands late, exactly one UPDATE to the final state.
select is(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000003', 'a6000000-0000-4000-8000-000000000003', 'awaiting_quality', false)$$), 'OK 1', 'integrity_cards I: no quality card yet: the card is stored awaiting_quality with no flags (L-4)');
select matches(pg_temp.try($$update public.integrity_cards set review_state = 'reviewed' where session_id = 'a4000000-0000-4000-8000-000000000003'$$), '^(42501 TRACE_GUARD|P0001|23514)', 'integrity_cards U: awaiting_quality cannot flip to reviewed while the quality card is missing (L-28)');
reset role;
reset trace.job_org_id;
set local role trace_quality_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
select is(pg_temp.try($$insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000003', 'a5000000-0000-4000-8000-000000000003')$$), 'OK 1', 'quality_cards I: the late quality card lands (meets_cutoff = true)');
reset role;
reset trace.job_org_id;
set local role trace_integrity_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
select is(pg_temp.try($$update public.integrity_cards set review_state = 'reviewed' where session_id = 'a4000000-0000-4000-8000-000000000003'$$), 'OK 1', 'integrity_cards U: exactly one UPDATE moves awaiting_quality to reviewed once the quality card exists (L-4)');
select matches(pg_temp.try($$update public.integrity_cards set review_state = 'reviewed' where session_id = 'a4000000-0000-4000-8000-000000000003'$$), '^(42501 TRACE_GUARD|P0001|23514)', 'integrity_cards U: a second UPDATE is refused (forward-only, exactly one flip)');
select matches(pg_temp.try($$update public.integrity_cards set review_state = 'awaiting_quality' where session_id = 'a4000000-0000-4000-8000-000000000003'$$), '^(42501 TRACE_GUARD|P0001|23514)', 'integrity_cards U: a backward move to awaiting_quality is refused');
select matches(pg_temp.try($$update public.integrity_cards set review_state = 'not_reviewed_below_cutoff' where session_id = 'a4000000-0000-4000-8000-000000000003'$$), '^(42501 TRACE_GUARD|P0001|23514)', 'integrity_cards U: reviewed cannot become not_reviewed_below_cutoff (meets_cutoff is true)');
-- L-4 flow B: awaiting_quality, then the quality card says below cutoff, then the single flip to not_reviewed_below_cutoff.
select is(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000010', 'a6000000-0000-4000-8000-000000000010', 'awaiting_quality', false)$$), 'OK 1', 'integrity_cards I: a second awaiting_quality card (below-cutoff session)');
reset role;
reset trace.job_org_id;
set local role trace_quality_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
select is(pg_temp.try($$insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000010', 'a5000000-0000-4000-8000-000000000010')$$), 'OK 1', 'quality_cards I: the late quality card lands (meets_cutoff = false)');
reset role;
reset trace.job_org_id;
set local role trace_integrity_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
select matches(pg_temp.try($$update public.integrity_cards set review_state = 'reviewed' where session_id = 'a4000000-0000-4000-8000-000000000010'$$), '^(42501 TRACE_GUARD|P0001|23514)', 'integrity_cards U: reviewed is refused when meets_cutoff = false (L-28)');
select is(pg_temp.try($$update public.integrity_cards set review_state = 'not_reviewed_below_cutoff' where session_id = 'a4000000-0000-4000-8000-000000000010'$$), 'OK 1', 'integrity_cards U: the single flip to not_reviewed_below_cutoff passes');
select is(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'a6000000-0000-4000-8000-000000000012', 'awaiting_quality', false)$$), 'OK 1', 'integrity_cards I: a card whose quality job never finishes stays awaiting_quality (invisible to org roles, UI shows Pending)');
-- L-28: every forbidden review_state / meets_cutoff / flag combination is refused on INSERT.
select matches(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000005', 'a6000000-0000-4000-8000-000000000005', 'reviewed', false)$$), '^(42501 TRACE_GUARD|P0001|23514)', 'L-28 I: reviewed with no quality card is refused');
select matches(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000005', 'a6000000-0000-4000-8000-000000000005', 'not_reviewed_below_cutoff', false)$$), '^(42501 TRACE_GUARD|P0001|23514)', 'L-28 I: not_reviewed_below_cutoff with no quality card is refused');
select matches(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000006', 'a6000000-0000-4000-8000-000000000006', 'awaiting_quality', false)$$), '^(42501 TRACE_GUARD|P0001|23514)', 'L-28 I: awaiting_quality while a quality card exists is refused');
select matches(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000006', 'a6000000-0000-4000-8000-000000000006', 'not_reviewed_below_cutoff', false)$$), '^(42501 TRACE_GUARD|P0001|23514)', 'L-28 I: not_reviewed_below_cutoff when meets_cutoff = true is refused');
select matches(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000007', 'a6000000-0000-4000-8000-000000000007', 'reviewed', false)$$), '^(42501 TRACE_GUARD|P0001|23514)', 'L-28 I: reviewed when meets_cutoff = false is refused (rule 6)');
select matches(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000007', 'a6000000-0000-4000-8000-000000000007', 'awaiting_quality', false)$$), '^(42501 TRACE_GUARD|P0001|23514)', 'L-28 I: awaiting_quality when a quality card and flags exist is refused');
select matches(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000011', 'a6000000-0000-4000-8000-000000000011', 'not_reviewed_below_cutoff', false)$$), '^(42501 TRACE_GUARD|P0001|23514)', 'L-28 I: a Clear band is refused while a not_used flag satisfies the Review condition (the check counts not_used flags too)');
select matches(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000008', 'a6000000-0000-4000-8000-000000000008', 'reviewed', false)$$), '^(42501 TRACE_GUARD|P0001|23514)', 'L-28 I: Strong concern without a T1/T2/untrusted/raw_media flag is refused');
select matches(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000e', 'a6000000-0000-4000-8000-00000000000e', 'reviewed', false)$$), '^(42501 TRACE_GUARD|P0001|23514)', 'L-28 I: Strong concern from a T3 paste flag alone is refused (T3 caps at Review, rule 3)');
select matches(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000009', 'a6000000-0000-4000-8000-000000000009', 'reviewed', false)$$), '^(42501 TRACE_GUARD|P0001|23514)', 'L-28 I: Review without a T3 medium/hard flag or soft flags in two families is refused');
select matches(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000c', 'a6000000-0000-4000-8000-00000000000c', 'reviewed', false)$$), '^(42501 TRACE_GUARD|P0001|23514)', 'L-28 I: Review from soft flags in a single family is refused');
select matches(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000a', 'a6000000-0000-4000-8000-00000000000a', 'reviewed', false)$$), '^(42501 TRACE_GUARD|P0001|23514)', 'L-28 I: a Clear band while a T3 medium flag exists is refused');
select is((select count(*)::int from public.integrity_cards where session_id in ('a4000000-0000-4000-8000-000000000005', 'a4000000-0000-4000-8000-000000000006', 'a4000000-0000-4000-8000-000000000007', 'a4000000-0000-4000-8000-000000000008', 'a4000000-0000-4000-8000-000000000009', 'a4000000-0000-4000-8000-00000000000a', 'a4000000-0000-4000-8000-00000000000c', 'a4000000-0000-4000-8000-00000000000e', 'a4000000-0000-4000-8000-000000000011')), 0, 'L-28: none of the refused combinations left a card behind');
select matches(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000003', 'a4000000-0000-4000-8000-000000000040', 'a6000000-0000-4000-8000-000000000040', 'reviewed', false)$$), '^42501', 'integrity_cards I: job org A cannot insert a card for an org B session (cross-org)');
select matches(pg_temp.try($$update public.integrity_cards set band = 'clear'$$), '^42501 permission denied', 'integrity_cards U: the integrity worker may update review_state only (column grant)');
select matches(pg_temp.try($$delete from public.integrity_cards$$), '^42501 permission denied', 'integrity_cards D: the integrity worker holds no DELETE');
reset role;
reset trace.job_org_id;
set local role trace_integrity_worker;
select matches(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000005', 'a6000000-0000-4000-8000-000000000005', 'awaiting_quality', false)$$), '^42501', 'integrity_cards I: with no job org the integrity worker cannot insert');
select is((select count(*)::int from public.integrity_cards), 0, 'integrity_cards S: with no job org the integrity worker sees nothing');
reset role;
reset trace.job_org_id;
set local role trace_integrity_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000003';
select is(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000003', 'a4000000-0000-4000-8000-000000000040', 'a6000000-0000-4000-8000-000000000040', 'reviewed', false)$$), 'OK 1', 'integrity_cards I: job org B stores its own reviewed card');
select is((select count(*)::int from public.integrity_cards), 1, 'integrity_cards S: job org B sees only its own card (cross-org)');
reset role;
reset trace.job_org_id;
select matches(pg_temp.try($$update public.integrity_cards set band = 'clear'$$), '^(42501|P0001)', 'integrity_cards U: even the operator cannot rewrite a card value (immutable)');
select is((select count(*)::int from public.integrity_cards c join integrity.results r on r.org_id = c.org_id and r.id = c.integrity_result_id and r.session_id = c.session_id join integrity.band_rule_versions b on b.org_id = r.org_id and b.id = r.band_rule_version_id where c.band is distinct from r.band::text or c.evidence_strength is distinct from r.evidence_strength or c.coverage_permille is distinct from r.coverage_permille or c.coverage_floor_permille is distinct from r.coverage_floor_permille or c.ruleset_version_id is distinct from r.ruleset_version_id or c.band_rule_version_id is distinct from r.band_rule_version_id or c.engine_version is distinct from r.engine_version or c.computed_at is distinct from r.computed_at or c.rule_table_version is distinct from ('d1-v' || b.version_no)), 0, 'integrity_cards: every card equals its integrity.results source, and rule_table_version is d1-v<version_no> of the rule table (fill trigger, L-7)');
select is((select rule_table_version from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000001'), 'd1-v2', 'integrity_cards: rule_table_version is ''d1-v2'' for the pinned rule table version 2 (L-7), so the api never reads integrity.*');
select is((select rule_table_version from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000040'), 'd1-v1', 'integrity_cards: rule_table_version is ''d1-v1'' for the seeded rule table (org B, L-7)');
select is((select photo_missing from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000004'), true, 'integrity_cards: photo_missing is the result''s flag (R-11, fill trigger; DB review m3 m-3), shown as No start photo');
select is((select c.workspace_id::text || '|' || c.test_id::text from public.integrity_cards c where c.session_id = 'a4000000-0000-4000-8000-00000000000f'), 'b1000000-0000-4000-8000-000000000002|e1000000-0000-4000-8000-000000000002', 'integrity_cards: workspace_id and test_id are copied from the session (L-27)');
select ok((select count(*) = 0 from information_schema.columns where table_schema = 'public' and table_name = 'integrity_cards' and column_name ~* '(score|quality|cutoff|grade|outcome)'), 'integrity_cards: no quality column exists on the integrity card (rule 1)');
-- ===== public.integrity_timeline_entries (append-only; reviewed cards only; flag_state pending only, L-3) =====
set local role trace_integrity_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
select is(pg_temp.try($$insert into public.integrity_timeline_entries (org_id, workspace_id, test_id, session_id, integrity_card_id, position, entry_kind, signal_kind, family, rule_id, tier, offset_ms, count, observed, flag_state, signal_seqs) values ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', (select id from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000004'), 1, 'flag', 'paste', 'paste', 'D1-PASTE', 'T3', 1000, 1, '{"len": 120}', 'pending', '{1}')$$), 'OK 1', 'timeline I: a flag entry (rule, tier, offset, observed length, pending) lands for a reviewed card');
select is(pg_temp.try($$insert into public.integrity_timeline_entries (org_id, workspace_id, test_id, session_id, integrity_card_id, position, entry_kind, signal_kind, family, rule_id, tier, offset_ms, count, observed, flag_state, signal_seqs) values ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', (select id from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000004'), 2, 'context', 'tab_hidden', 'focus', null, null, 1000, 1, '{"duration_ms": 4000}', null, '{1}')$$), 'OK 1', 'timeline I: a context entry (no rule, tier or flag_state) lands');
select is(pg_temp.try($$insert into public.integrity_timeline_entries (org_id, workspace_id, test_id, session_id, integrity_card_id, position, entry_kind, signal_kind, family, rule_id, tier, offset_ms, count, observed, flag_state, signal_seqs) values ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', (select id from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000004'), 3, 'context', 'connectivity_gap', 'connectivity', null, null, 1000, 1, '{"duration_ms": 9000}', null, '{1}')$$), 'OK 1', 'timeline I: a connectivity gap is a context entry labelled connectivity');
select matches(pg_temp.try($$insert into public.integrity_timeline_entries (org_id, workspace_id, test_id, session_id, integrity_card_id, position, entry_kind, signal_kind, family, rule_id, tier, offset_ms, count, observed, flag_state, signal_seqs) values ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', (select id from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000004'), 4, 'context', 'connectivity_gap', 'focus', null, null, 1000, 1, '{"len": 120}', null, '{1}')$$), '^23514', 'timeline I: a connectivity gap is never counted as focus (D1-6)');
select matches(pg_temp.try($$insert into public.integrity_timeline_entries (org_id, workspace_id, test_id, session_id, integrity_card_id, position, entry_kind, signal_kind, family, rule_id, tier, offset_ms, count, observed, flag_state, signal_seqs) values ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', (select id from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000004'), 4, 'flag', 'connectivity_gap', 'connectivity', 'D1-PASTE', 'T3', 1000, 1, '{"len": 120}', 'pending', '{1}')$$), '^23514', 'timeline I: connectivity is always context, never a flag');
select matches(pg_temp.try($$insert into public.integrity_timeline_entries (org_id, workspace_id, test_id, session_id, integrity_card_id, position, entry_kind, signal_kind, family, rule_id, tier, offset_ms, count, observed, flag_state, signal_seqs) values ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', (select id from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000004'), 4, 'flag', 'paste', 'paste', 'D1-PASTE', 'T3', 1000, 1, '{"len": 120}', 'not_used', '{1}')$$), '^23514', 'timeline I: flag_state ''not_used'' is refused; not_used lives on integrity.flags and no entry exists below the cutoff (L-3)');
select matches(pg_temp.try($$insert into public.integrity_timeline_entries (org_id, workspace_id, test_id, session_id, integrity_card_id, position, entry_kind, signal_kind, family, rule_id, tier, offset_ms, count, observed, flag_state, signal_seqs) values ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', (select id from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000004'), 4, 'flag', 'paste', 'paste', 'D1-PASTE', 'T3', 1000, 1, '{"len": 120}', 'confirmed', '{1}')$$), '^23514', 'timeline I: flag_state confirmed is refused (no confirm action in D1)');
select matches(pg_temp.try($$insert into public.integrity_timeline_entries (org_id, workspace_id, test_id, session_id, integrity_card_id, position, entry_kind, signal_kind, family, rule_id, tier, offset_ms, count, observed, flag_state, signal_seqs) values ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', (select id from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000004'), 4, 'flag', 'paste', 'paste', null, 'T3', 1000, 1, '{"len": 120}', 'pending', '{1}')$$), '^23514', 'timeline I: a flag entry without a rule id violates the flag/context CHECK');
select matches(pg_temp.try($$insert into public.integrity_timeline_entries (org_id, workspace_id, test_id, session_id, integrity_card_id, position, entry_kind, signal_kind, family, rule_id, tier, offset_ms, count, observed, flag_state, signal_seqs) values ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', (select id from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000004'), 4, 'context', 'tab_hidden', 'focus', 'D1-TAB-HIDDEN', null, 1000, 1, '{"len": 120}', null, '{1}')$$), '^23514', 'timeline I: a context entry that carries a rule id violates the flag/context CHECK');
select matches(pg_temp.try($$insert into public.integrity_timeline_entries (org_id, workspace_id, test_id, session_id, integrity_card_id, position, entry_kind, signal_kind, family, rule_id, tier, offset_ms, count, observed, flag_state, signal_seqs) values ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', (select id from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000004'), 1, 'context', 'tab_hidden', 'focus', null, null, 1000, 1, '{"len": 120}', null, '{1}')$$), '^23505', 'timeline I: a second entry at the same position of a card is refused');
select matches(pg_temp.try($$insert into public.integrity_timeline_entries (org_id, workspace_id, test_id, session_id, integrity_card_id, position, entry_kind, signal_kind, family, rule_id, tier, offset_ms, count, observed, flag_state, signal_seqs) values ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', (select id from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000004'), 4, 'flag', 'paste', 'paste', 'D1-PASTE', 'T3', 1000, 1, '{"text": "pasted words"}', 'pending', '{1}')$$), '^23514', 'timeline I: observed keys are limited to len, duration_ms and count (never content)');
select matches(pg_temp.try($$insert into public.integrity_timeline_entries (org_id, workspace_id, test_id, session_id, integrity_card_id, position, entry_kind, signal_kind, family, rule_id, tier, offset_ms, count, observed, flag_state, signal_seqs) values ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', (select id from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000004'), 4, 'flag', 'paste', 'paste', 'D1-PASTE', 'T3', 1000, 1, ('{"len": "' || repeat('x', 600) || '"}')::jsonb, 'pending', '{1}')$$), '^23514', 'timeline I: observed over 512 bytes violates the size CHECK');
select matches(pg_temp.try($$insert into public.integrity_timeline_entries (org_id, workspace_id, test_id, session_id, integrity_card_id, position, entry_kind, signal_kind, family, rule_id, tier, offset_ms, count, observed, flag_state, signal_seqs) values ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', (select id from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000004'), 4, 'flag', 'paste', 'paste', 'D1-PASTE', 'T3', 1000, 1, '{"len": 120}', 'pending', (select array_agg(g)::int[] from generate_series(1, 51) as g))$$), '^23514', 'timeline I: more than 50 signal_seqs violate the CHECK');
select matches(pg_temp.try($$insert into public.integrity_timeline_entries (org_id, workspace_id, test_id, session_id, integrity_card_id, position, entry_kind, signal_kind, family, rule_id, tier, offset_ms, count, observed, flag_state, signal_seqs) values ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002', (select id from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000002'), 1, 'context', 'tab_hidden', 'focus', null, null, 1000, 1, '{"len": 120}', null, '{1}')$$), '^(42501 TRACE_GUARD|P0001|23514)', 'timeline I: an entry for a not_reviewed_below_cutoff card is refused (none below the cutoff, R-2)');
select matches(pg_temp.try($$insert into public.integrity_timeline_entries (org_id, workspace_id, test_id, session_id, integrity_card_id, position, entry_kind, signal_kind, family, rule_id, tier, offset_ms, count, observed, flag_state, signal_seqs) values ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', (select id from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000012'), 1, 'context', 'tab_hidden', 'focus', null, null, 1000, 1, '{"len": 120}', null, '{1}')$$), '^(42501 TRACE_GUARD|P0001|23514)', 'timeline I: an entry for an awaiting_quality card is refused');
select matches(pg_temp.try($$insert into public.integrity_timeline_entries (org_id, workspace_id, test_id, session_id, integrity_card_id, position, entry_kind, signal_kind, family, rule_id, tier, offset_ms, count, observed, flag_state, signal_seqs) values ('a1000000-0000-4000-8000-000000000003', 'b1000000-0000-4000-8000-000000000004', 'e1000000-0000-4000-8000-00000000000b', 'a4000000-0000-4000-8000-000000000040', (select id from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000040'), 1, 'context', 'tab_hidden', 'focus', null, null, 1000, 1, '{"len": 120}', null, '{1}')$$), '^42501', 'timeline I: job org A cannot insert an entry for an org B card (cross-org)');
select matches(pg_temp.try($$update public.integrity_timeline_entries set offset_ms = 0$$), '^42501 permission denied', 'timeline U: the integrity worker holds no UPDATE');
select matches(pg_temp.try($$delete from public.integrity_timeline_entries$$), '^42501 permission denied', 'timeline D: the integrity worker holds no DELETE');
insert into public.integrity_timeline_entries (org_id, workspace_id, test_id, session_id, integrity_card_id, position, entry_kind, signal_kind, family, rule_id, tier, offset_ms, count, observed, flag_state, signal_seqs) values ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-000000000002', 'a4000000-0000-4000-8000-00000000000f', (select id from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-00000000000f'), 1, 'context', 'tab_hidden', 'focus', null, null, 1000, 1, '{"len": 120}', null, '{1}');
reset role;
reset trace.job_org_id;
set local role trace_integrity_worker;
select matches(pg_temp.try($$insert into public.integrity_timeline_entries (org_id, workspace_id, test_id, session_id, integrity_card_id, position, entry_kind, signal_kind, family, rule_id, tier, offset_ms, count, observed, flag_state, signal_seqs) values ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-000000000002', 'a4000000-0000-4000-8000-00000000000f', (select id from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-00000000000f'), 2, 'context', 'tab_hidden', 'focus', null, null, 1000, 1, '{"len": 120}', null, '{1}')$$), '^42501', 'timeline I: with no job org the integrity worker cannot insert');
select is((select count(*)::int from public.integrity_timeline_entries), 0, 'timeline S: with no job org the integrity worker sees nothing');
reset role;
reset trace.job_org_id;
set local role trace_integrity_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000003';
select is(pg_temp.try($$insert into public.integrity_timeline_entries (org_id, workspace_id, test_id, session_id, integrity_card_id, position, entry_kind, signal_kind, family, rule_id, tier, offset_ms, count, observed, flag_state, signal_seqs) values ('a1000000-0000-4000-8000-000000000003', 'b1000000-0000-4000-8000-000000000004', 'e1000000-0000-4000-8000-00000000000b', 'a4000000-0000-4000-8000-000000000040', (select id from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000040'), 1, 'context', 'tab_hidden', 'focus', null, null, 1000, 1, '{"len": 120}', null, '{1}')$$), 'OK 1', 'timeline I: job org B writes an entry for its own reviewed card');
select is((select count(*)::int from public.integrity_timeline_entries), 1, 'timeline S: job org B sees only its own entry (cross-org)');
reset role;
reset trace.job_org_id;
set local role trace_quality_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
select matches(pg_temp.try($$select * from public.integrity_timeline_entries$$), '^42501 permission denied', 'timeline S: the quality worker has no privilege');
select matches(pg_temp.try($$select * from public.integrity_cards$$), '^42501 permission denied', 'integrity_cards S: the quality worker selects nothing (matrix: no cell)');
reset role;
reset trace.job_org_id;
select is((select string_agg(p, ',' order by p) from unnest(array['UPDATE', 'DELETE', 'TRUNCATE']) as p where has_table_privilege('postgres', 'public.integrity_timeline_entries', p)), null::text, 'integrity_timeline_entries: UPDATE, DELETE and TRUNCATE are revoked from the owner (append-only)');
select matches(pg_temp.try($$update public.integrity_timeline_entries set offset_ms = 0$$), '^42501 permission denied', 'integrity_timeline_entries: an UPDATE by the operator is refused by the revoked privilege');
select matches(pg_temp.try($$delete from public.integrity_timeline_entries$$), '^42501 permission denied', 'integrity_timeline_entries: a DELETE by the operator is refused by the revoked privilege');
select matches(pg_temp.try($$truncate public.integrity_timeline_entries$$), '^42501 permission denied', 'integrity_timeline_entries: a TRUNCATE by the operator is refused by the revoked privilege');
grant update, delete, truncate on public.integrity_timeline_entries to postgres;
select is(pg_temp.try($$update public.integrity_timeline_entries set offset_ms = 0$$), 'P0001 TRACE_APPEND_ONLY', 'integrity_timeline_entries: with the privilege re-granted the UPDATE trigger raises TRACE_APPEND_ONLY');
select is(pg_temp.try($$delete from public.integrity_timeline_entries$$), 'P0001 TRACE_APPEND_ONLY', 'integrity_timeline_entries: the DELETE trigger raises TRACE_APPEND_ONLY');
select is(pg_temp.try($$truncate public.integrity_timeline_entries$$), 'P0001 TRACE_APPEND_ONLY', 'integrity_timeline_entries: the TRUNCATE trigger raises TRACE_APPEND_ONLY');
set local session_replication_role = replica;
select is(pg_temp.try($$update public.integrity_timeline_entries set offset_ms = 0$$), 'P0001 TRACE_APPEND_ONLY', 'integrity_timeline_entries: replica mode (ENABLE ALWAYS) still raises TRACE_APPEND_ONLY on UPDATE');
select is(pg_temp.try($$delete from public.integrity_timeline_entries$$), 'P0001 TRACE_APPEND_ONLY', 'integrity_timeline_entries: replica mode still raises TRACE_APPEND_ONLY on DELETE');
select is(pg_temp.try($$truncate public.integrity_timeline_entries$$), 'P0001 TRACE_APPEND_ONLY', 'integrity_timeline_entries: replica mode still raises TRACE_APPEND_ONLY on TRUNCATE');
set local session_replication_role = origin;
revoke update, delete, truncate on public.integrity_timeline_entries from postgres;
-- ===== the integrity worker sees one boolean of the quality card, never the score (rule 6 gate) =====
set local role trace_integrity_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
select is(pg_temp.try($$select org_id, session_id, meets_cutoff from public.quality_cards$$), 'OK 16', 'gate: the integrity worker reads (org_id, session_id, meets_cutoff) of its org');
select matches(pg_temp.try($$select score from public.quality_cards$$), '^42501 permission denied', 'gate: the integrity worker cannot read score');
select matches(pg_temp.try($$select section_scores from public.quality_cards$$), '^42501 permission denied', 'gate: the integrity worker cannot read section_scores');
select matches(pg_temp.try($$select * from public.quality_cards$$), '^42501 permission denied', 'gate: select * on quality_cards is refused for the integrity worker');
select matches(pg_temp.try($$insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'a5000000-0000-4000-8000-000000000012')$$), '^42501 permission denied', 'gate: the integrity worker cannot write a quality card');
reset role;
reset trace.job_org_id;
select is(has_column_privilege('trace_integrity_worker', 'public.quality_cards', 'meets_cutoff', 'SELECT') and not has_column_privilege('trace_integrity_worker', 'public.quality_cards', 'quality_cutoff', 'SELECT'), true, 'gate: column catalogue: meets_cutoff yes, quality_cutoff no');
select is(has_any_column_privilege('trace_quality_worker', 'public.integrity_cards', 'SELECT'), false, 'gate: the quality worker holds no column privilege on integrity_cards');
-- ===== SELECT arms: OW/AD/RC org-wide, RV assigned, authenticated sees reviewed integrity only =====
set local role authenticated;
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-000000000001", "aal": "aal2", "amr": [{"method": "password", "timestamp": 1760000000}, {"method": "totp", "timestamp": 1760000100}], "role": "authenticated"}';
select is((select array[(select count(*) from public.quality_cards), (select count(*) from public.integrity_cards), (select count(*) from public.integrity_timeline_entries)]::int[]), array[16, 6, 4], 'cards S: org_owner sees quality cards, integrity cards and timeline entries [16, 6, 4]');
reset role;
reset request.jwt.claims;
set local role authenticated;
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-000000000003", "aal": "aal2", "amr": [{"method": "password", "timestamp": 1760000000}, {"method": "totp", "timestamp": 1760000100}], "role": "authenticated"}';
select is((select array[(select count(*) from public.quality_cards), (select count(*) from public.integrity_cards), (select count(*) from public.integrity_timeline_entries)]::int[]), array[16, 6, 4], 'cards S: admin sees quality cards, integrity cards and timeline entries [16, 6, 4]');
reset role;
reset request.jwt.claims;
set local role authenticated;
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-000000000005", "aal": "aal1", "amr": [{"method": "otp", "timestamp": 1760000000}], "role": "authenticated"}';
select is((select array[(select count(*) from public.quality_cards), (select count(*) from public.integrity_cards), (select count(*) from public.integrity_timeline_entries)]::int[]), array[16, 6, 4], 'cards S: recruiter (aal1, email OTP) sees quality cards, integrity cards and timeline entries [16, 6, 4]');
reset role;
reset request.jwt.claims;
set local role authenticated;
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-000000000007", "aal": "aal2", "amr": [{"method": "otp", "timestamp": 1760000000}, {"method": "totp", "timestamp": 1760000100}], "role": "authenticated"}';
select is((select array[(select count(*) from public.quality_cards), (select count(*) from public.integrity_cards), (select count(*) from public.integrity_timeline_entries)]::int[]), array[15, 5, 3], 'cards S: assigned reviewer (S*) sees quality cards, integrity cards and timeline entries [15, 5, 3]');
reset role;
reset request.jwt.claims;
set local role authenticated;
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-000000000014", "aal": "aal2", "amr": [{"method": "otp", "timestamp": 1760000000}, {"method": "totp", "timestamp": 1760000100}], "role": "authenticated"}';
select is((select array[(select count(*) from public.quality_cards), (select count(*) from public.integrity_cards), (select count(*) from public.integrity_timeline_entries)]::int[]), array[0, 0, 0], 'cards S: unassigned reviewer sees quality cards, integrity cards and timeline entries [0, 0, 0]');
reset role;
reset request.jwt.claims;
set local role authenticated;
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-000000000008", "aal": "aal1", "amr": [{"method": "otp", "timestamp": 1760000000}], "role": "authenticated"}';
select is((select array[(select count(*) from public.quality_cards), (select count(*) from public.integrity_cards), (select count(*) from public.integrity_timeline_entries)]::int[]), array[0, 0, 0], 'cards S: hiring_manager sees quality cards, integrity cards and timeline entries [0, 0, 0]');
reset role;
reset request.jwt.claims;
set local role authenticated;
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-000000000009", "aal": "aal1", "amr": [{"method": "otp", "timestamp": 1760000000}], "role": "authenticated"}';
select is((select array[(select count(*) from public.quality_cards), (select count(*) from public.integrity_cards), (select count(*) from public.integrity_timeline_entries)]::int[]), array[1, 1, 1], 'cards S: workspace-A2 recruiter sees quality cards, integrity cards and timeline entries [1, 1, 1]');
reset role;
reset request.jwt.claims;
set local role authenticated;
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-000000000004", "aal": "aal1", "amr": [{"method": "otp", "timestamp": 1760000000}], "role": "authenticated"}';
select is((select array[(select count(*) from public.quality_cards), (select count(*) from public.integrity_cards), (select count(*) from public.integrity_timeline_entries)]::int[]), array[0, 0, 0], 'cards S: admin at aal1 [AT-B6] sees quality cards, integrity cards and timeline entries [0, 0, 0]');
reset role;
reset request.jwt.claims;
set local role authenticated;
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-000000000007", "aal": "aal1", "amr": [{"method": "otp", "timestamp": 1760000000}], "role": "authenticated"}';
select is((select array[(select count(*) from public.quality_cards), (select count(*) from public.integrity_cards), (select count(*) from public.integrity_timeline_entries)]::int[]), array[0, 0, 0], 'cards S: assigned reviewer at aal1 [AT-B6] sees quality cards, integrity cards and timeline entries [0, 0, 0]');
reset role;
reset request.jwt.claims;
set local role authenticated;
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-00000000000e", "aal": "aal2", "amr": [{"method": "password", "timestamp": 1760000000}, {"method": "totp", "timestamp": 1760000100}], "role": "authenticated"}';
select is((select array[(select count(*) from public.quality_cards), (select count(*) from public.integrity_cards), (select count(*) from public.integrity_timeline_entries)]::int[]), array[1, 1, 1], 'cards S: org B admin (cross-org) sees quality cards, integrity cards and timeline entries [1, 1, 1]');
reset role;
reset request.jwt.claims;
set local role authenticated;
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-000000000001", "aal": "aal2", "amr": [{"method": "password", "timestamp": 1760000000}, {"method": "totp", "timestamp": 1760000100}], "role": "authenticated"}';
select is((select count(*)::int from public.integrity_cards where review_state <> 'reviewed'), 0, 'rule 6: no org role reads an awaiting_quality or not_reviewed_below_cutoff card (the band cannot leak through PostgREST)');
select is((select count(*)::int from public.integrity_cards where session_id in ('a4000000-0000-4000-8000-000000000002', 'a4000000-0000-4000-8000-000000000010', 'a4000000-0000-4000-8000-000000000012')), 0, 'rule 6: the three below-cutoff or awaiting sessions have no readable integrity card');
select is((select meets_cutoff from public.quality_cards where session_id = 'a4000000-0000-4000-8000-000000000002'), false, 'rule 6: the api derives "Not reviewed (below cutoff)" from quality_cards.meets_cutoff = false');
select matches(pg_temp.try($$insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'a5000000-0000-4000-8000-000000000012')$$), '^42501 permission denied', 'quality_cards I: authenticated (an org owner) has no INSERT');
select matches(pg_temp.try($$update public.quality_cards set score = 0$$), '^42501 permission denied', 'quality_cards U: authenticated has no UPDATE');
select matches(pg_temp.try($$insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'a6000000-0000-4000-8000-000000000012', 'reviewed', false)$$), '^42501 permission denied', 'integrity_cards I: authenticated has no INSERT');
select matches(pg_temp.try($$update public.integrity_cards set review_state = 'reviewed'$$), '^42501 permission denied', 'integrity_cards U: authenticated has no UPDATE');
select matches(pg_temp.try($$insert into public.integrity_timeline_entries (org_id, workspace_id, test_id, session_id, integrity_card_id, position, entry_kind, signal_kind, family, rule_id, tier, offset_ms, count, observed, flag_state, signal_seqs) values ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000004', (select id from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000004'), 9, 'context', 'tab_hidden', 'focus', null, null, 1000, 1, '{"len": 120}', null, '{1}')$$), '^42501 permission denied', 'timeline I: authenticated has no INSERT');
select matches(pg_temp.try($$delete from public.integrity_timeline_entries$$), '^42501 permission denied', 'timeline D: authenticated has no DELETE');
reset role;
reset request.jwt.claims;
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename in ('integrity_cards', 'integrity_timeline_entries') and cmd = 'SELECT' and 'authenticated' = any (roles) and qual !~ 'reviewed'), 0, 'rule 6: every authenticated SELECT policy on integrity_cards and integrity_timeline_entries carries the review_state = ''reviewed'' clause');
set local role trace_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
select matches(pg_temp.try($$select * from public.quality_cards$$), '^42501 permission denied', 'quality_cards S: trace_worker has no privilege');
reset role;
reset trace.job_org_id;
set local role trace_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
select matches(pg_temp.try($$select * from public.integrity_cards$$), '^42501 permission denied', 'integrity_cards S: trace_worker has no privilege');
reset role;
reset trace.job_org_id;
set local role trace_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
select matches(pg_temp.try($$select * from public.integrity_timeline_entries$$), '^42501 permission denied', 'integrity_timeline_entries S: trace_worker has no privilege');
reset role;
reset trace.job_org_id;
set local role trace_api;
select matches(pg_temp.try($$select * from public.quality_cards$$), '^42501 permission denied', 'quality_cards S: trace_api has no privilege');
reset role;
reset trace.api_org_id;
set local role trace_api;
select matches(pg_temp.try($$select * from public.integrity_cards$$), '^42501 permission denied', 'integrity_cards S: trace_api has no privilege');
reset role;
reset trace.api_org_id;
set local role trace_api;
select matches(pg_temp.try($$select * from public.integrity_timeline_entries$$), '^42501 permission denied', 'integrity_timeline_entries S: trace_api has no privilege');
reset role;
reset trace.api_org_id;
set local role anon;
select matches(pg_temp.try($$select * from public.integrity_cards$$), '^42501 permission denied', 'integrity_cards S: anon has no privilege');
reset role;
set local role trace_candidate;
select matches(pg_temp.try($$select * from public.quality_cards$$), '^42501 permission denied', 'quality_cards S: trace_candidate has no privilege');
reset role;
select is((select coalesce(string_agg(r, ',' order by r), '') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_candidate', 'trace_candidate_gateway', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker']) as r where has_table_privilege(r, 'public.quality_cards', 'select')), 'authenticated,trace_quality_worker', 'quality_cards: exactly authenticated and trace_quality_worker can read it (the other roles hold no SELECT)');
select is((select coalesce(string_agg(r, ',' order by r), '') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_candidate', 'trace_candidate_gateway', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker']) as r where has_table_privilege(r, 'public.quality_cards', 'insert')), 'trace_quality_worker', 'quality_cards: exactly trace_quality_worker can insert');
select is((select coalesce(string_agg(r, ',' order by r), '') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_candidate', 'trace_candidate_gateway', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker']) as r where has_table_privilege(r, 'public.quality_cards', 'update,delete,truncate,references,trigger')), '', 'quality_cards: no role holds UPDATE, DELETE, TRUNCATE, REFERENCES or TRIGGER');
select is((select coalesce(string_agg(r, ',' order by r), '') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_candidate', 'trace_candidate_gateway', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker']) as r where has_table_privilege(r, 'public.integrity_cards', 'select')), 'authenticated,trace_integrity_worker', 'integrity_cards: exactly authenticated and trace_integrity_worker can read it (the other roles hold no SELECT)');
select is((select coalesce(string_agg(r, ',' order by r), '') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_candidate', 'trace_candidate_gateway', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker']) as r where has_table_privilege(r, 'public.integrity_cards', 'insert')), 'trace_integrity_worker', 'integrity_cards: exactly trace_integrity_worker can insert');
select is((select coalesce(string_agg(r, ',' order by r), '') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_candidate', 'trace_candidate_gateway', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker']) as r where has_table_privilege(r, 'public.integrity_cards', 'update,delete,truncate,references,trigger')), '', 'integrity_cards: no role holds UPDATE, DELETE, TRUNCATE, REFERENCES or TRIGGER');
select is((select coalesce(string_agg(r, ',' order by r), '') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_candidate', 'trace_candidate_gateway', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker']) as r where has_table_privilege(r, 'public.integrity_timeline_entries', 'select')), 'authenticated,trace_integrity_worker', 'integrity_timeline_entries: exactly authenticated and trace_integrity_worker can read it (the other roles hold no SELECT)');
select is((select coalesce(string_agg(r, ',' order by r), '') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_candidate', 'trace_candidate_gateway', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker']) as r where has_table_privilege(r, 'public.integrity_timeline_entries', 'insert')), 'trace_integrity_worker', 'integrity_timeline_entries: exactly trace_integrity_worker can insert');
select is((select coalesce(string_agg(r, ',' order by r), '') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_candidate', 'trace_candidate_gateway', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker']) as r where has_table_privilege(r, 'public.integrity_timeline_entries', 'update,delete,truncate,references,trigger')), '', 'integrity_timeline_entries: no role holds UPDATE, DELETE, TRUNCATE, REFERENCES or TRIGGER');

-- ===== DB review m3 m-1: no flag is added once the session's integrity card is final =====
set local role trace_integrity_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
select matches(pg_temp.try($$insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-000000000020', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000001', 'D1-UNTRUSTED-INPUT', 'input_origin', 'T3', 'hard', true, false, 1, 1000, 'pending', '{1}')$$), '^42501 TRACE_GUARD', 'flags I: no flag is added once the session''s integrity card is final (its band could no longer match, I-3)');
reset role;
reset trace.job_org_id;
-- ===== DB review m3 m-7b: the single flip re-checks the cutoff and the band against the flags =====
-- C12 is parked awaiting_quality with a Clear band; its quality card (70 of 40, meets the cutoff) lands now, then a
-- pending T3 medium flag is added while the card still waits. Neither final state may be reached.
set local role trace_quality_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
select is(pg_temp.try($$insert into public.quality_cards (org_id, session_id, quality_score_id) values ('a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'a5000000-0000-4000-8000-000000000012')$$), 'OK 1', 'm-7b fixture: the late quality card of C12 lands (meets_cutoff = true)');
reset role;
reset trace.job_org_id;
set local role trace_integrity_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
select is(pg_temp.try($$insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-000000000021', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'D1-PASTE', 'paste', 'T3', 'medium', false, false, 1, 1000, 'pending', '{1}')$$), 'OK 1', 'm-7b fixture: a pending T3 medium flag is added while the card waits');
select matches(pg_temp.try($$update public.integrity_cards set review_state = 'not_reviewed_below_cutoff' where session_id = 'a4000000-0000-4000-8000-000000000012'$$), '^42501 TRACE_GUARD: not_reviewed_below_cutoff needs', 'integrity_cards U: the flip to not_reviewed_below_cutoff is refused while meets_cutoff = true (DB review m3 m-7b)');
select matches(pg_temp.try($$update public.integrity_cards set review_state = 'reviewed' where session_id = 'a4000000-0000-4000-8000-000000000012'$$), '^42501 TRACE_GUARD: the band is lower than its flags', 'integrity_cards U: the flip to reviewed is refused when the Clear band no longer matches a T3 medium flag (rule 3, DB review m3 m-7b)');
select is((select review_state::text from public.integrity_cards where session_id = 'a4000000-0000-4000-8000-000000000012'), 'awaiting_quality', 'integrity_cards: after the refused flips C12 still waits (no partial state)');
reset role;
reset trace.job_org_id;
-- ===== D1-DB-1: a flag must match a validated rule of the session's pinned rule table (rule 3, defence in depth) =====
-- C12 meets its cutoff and its card still waits, so only the rule-table check can refuse these rows.
set local role trace_integrity_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
select matches(pg_temp.try($$insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-000000000022', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'D1-TAB-HIDDEN', 'focus', 'T3', 'soft', false, false, 1, 1000, 'pending', '{1}')$$), '^42501 TRACE_GUARD: a flag needs a validated rule', 'D1-DB-1 flags I: a flag for an unvalidated (context-only) rule is refused, even with the rule''s own tier and severity');
select matches(pg_temp.try($$insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-000000000023', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'D1-TAB-HIDDEN', 'focus', 'T1', 'hard', false, false, 1, 1000, 'pending', '{1}')$$), '^42501 TRACE_GUARD: a flag needs a validated rule', 'D1-DB-1 flags I: an unvalidated rule raised to T1 hard is refused (the reviewer probe)');
select matches(pg_temp.try($$insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-000000000024', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'NOT-IN-TABLE', 'paste', 'T3', 'medium', false, false, 1, 1000, 'pending', '{1}')$$), '^42501 TRACE_GUARD: a flag needs a validated rule', 'D1-DB-1 flags I: a rule id that is not in the session''s rule table is refused');
select matches(pg_temp.try($$insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-000000000025', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'X-GAZE', 'gaze', 'T2', 'hard', false, false, 1, 1000, 'pending', '{1}')$$), '^42501 TRACE_GUARD: a flag needs a validated rule', 'D1-DB-1 flags I: a family outside the rule table''s families (gaze) is refused (rules 3, 7)');
select matches(pg_temp.try($$insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-000000000026', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'X-SOFT-FOCUS', 'gaze', 'T3', 'soft', false, false, 1, 1000, 'pending', '{1}')$$), '^42501 TRACE_GUARD: the flag does not match its rule', 'D1-DB-1 flags I: a known rule id with another family is refused');
select matches(pg_temp.try($$insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-000000000027', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'X-SOFT-FOCUS', 'focus', 'T1', 'soft', false, false, 1, 1000, 'pending', '{1}')$$), '^42501 TRACE_GUARD: the flag does not match its rule', 'D1-DB-1 flags I: a tier other than the rule''s is refused (T3 claimed as T1)');
select matches(pg_temp.try($$insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-000000000028', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'X-SOFT-FOCUS', 'focus', 'T3', 'hard', false, false, 1, 1000, 'pending', '{1}')$$), '^42501 TRACE_GUARD: the flag does not match its rule', 'D1-DB-1 flags I: a severity other than the rule''s is refused');
select matches(pg_temp.try($$insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-000000000029', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'X-SOFT-FOCUS', 'focus', 'T3', 'soft', true, false, 1, 1000, 'pending', '{1}')$$), '^42501 TRACE_GUARD: the flag does not match its rule', 'D1-DB-1 flags I: untrusted on a flag whose rule is not untrusted is refused (T3 cap, rule 3)');
select matches(pg_temp.try($$insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-00000000002a', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'X-SOFT-FOCUS', 'focus', 'T3', 'soft', false, true, 1, 1000, 'pending', '{1}')$$), '^42501 TRACE_GUARD: the flag does not match its rule', 'D1-DB-1 flags I: raw_media on a flag whose rule has no rawMedia is refused (T3 cap, rule 3)');
select matches(pg_temp.try($$insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-00000000002b', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'D1-UNTRUSTED-INPUT', 'input_origin', 'T3', 'hard', false, false, 1, 1000, 'pending', '{1}')$$), '^42501 TRACE_GUARD: the flag does not match its rule', 'D1-DB-1 flags I: a flag that drops its rule''s untrusted marker is refused');
select matches(pg_temp.try($$insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-00000000002c', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'X-SOFT-PASTE', 'paste', 'T3', 'soft', false, false, 1, 1000, 'pending', '{1}')$$), '^OK 1', 'D1-DB-1 flags I: a flag that matches a validated rule of the pinned table v2 lands');
select is((select count(*)::int from integrity.flags where session_id = 'a4000000-0000-4000-8000-000000000012'), 2, 'D1-DB-1: C12 holds only the two matching flags after the refusals');
select matches(pg_temp.try($$insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-00000000002e', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'X-RAW-PASTE', 'paste', 'T3', 'soft', false, true, 1, 1000, 'pending', '{1}')$$), '^OK 1', 'D1-DB-1 flags I: a raw_media flag lands when its rule has rawMedia (the T3 raw-media path stays open)');
select matches(pg_temp.try($$insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-00000000002f', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'X-SOFT-PASTE', 'paste', 'T1', 'soft', true, false, 1, 1000, 'pending', '{1}')$$), '^23514 TRACE_GUARD: untrusted or raw_media needs a T3', 'D1-DB-1 flags I: the guard itself refuses untrusted on a T1 row with the CHECK''s code (23514)');
reset role;
reset trace.job_org_id;
-- Version scoping inside one org: a newer rule table (v3) does not reach a session pinned to v2.
insert into integrity.band_rule_versions (org_id, version_no, families, coverage_floor_permille, coverage_photo_missing_factor_permille, rules, content_sha256) values
  ('a1000000-0000-4000-8000-000000000001', 3, array['paste', 'input_origin', 'focus'], 700, 750,
   '[{"id": "X-V3-ONLY", "kinds": ["paste"], "family": "paste", "tier": "T3", "severity": "medium", "validated": true}]'::jsonb, repeat('a', 64));
set local role trace_integrity_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000001';
select matches(pg_temp.try($$insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-000000000030', 'a1000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000012', 'X-V3-ONLY', 'paste', 'T3', 'medium', false, false, 1, 1000, 'pending', '{1}')$$), '^42501 TRACE_GUARD: a flag needs a validated rule', 'D1-DB-1 flags I: only the session''s pinned rule table counts, not a newer table of the same org');
reset role;
reset trace.job_org_id;
-- Org B's sessions pin the seeded d1-v1 table, which has no X-SOFT-PASTE rule: the same row is refused there.
set local role trace_integrity_worker;
set local trace.job_org_id = 'a1000000-0000-4000-8000-000000000003';
select matches(pg_temp.try($$insert into integrity.flags (id, org_id, session_id, rule_id, family, tier, severity, untrusted, raw_media, count, first_offset_ms, state, signal_seqs) values ('a7000000-0000-4000-8000-00000000002d', 'a1000000-0000-4000-8000-000000000003', 'a4000000-0000-4000-8000-000000000040', 'X-SOFT-PASTE', 'paste', 'T3', 'soft', false, false, 1, 1000, 'pending', '{1}')$$), '^42501 TRACE_GUARD: a flag needs a validated rule', 'D1-DB-1 flags I: the rule table is the session''s own (a v2-only rule is refused for an org B session on d1-v1)');
reset role;
reset trace.job_org_id;
-- ===== DB review m3 m-4: the immutable result tables refuse TRUNCATE (cascade reaches the timeline, whose TRUNCATE is revoked) =====
grant truncate on public.integrity_timeline_entries to postgres;
select matches(pg_temp.try($$truncate quality.scores cascade$$), '^42501 TRACE_GUARD', 'quality.scores: TRUNCATE is refused for the operator (immutable, DB review m3 m-4)');
select matches(pg_temp.try($$truncate public.quality_cards cascade$$), '^42501 TRACE_GUARD', 'quality_cards: TRUNCATE is refused for the operator (immutable, DB review m3 m-4)');
select matches(pg_temp.try($$truncate public.reports$$), '^42501 TRACE_GUARD', 'reports: TRUNCATE is refused for the operator (immutable, DB review m3 m-4)');
select matches(pg_temp.try($$truncate integrity.flags$$), '^42501 TRACE_GUARD', 'integrity.flags: TRUNCATE is refused for the operator (immutable, DB review m3 m-4)');
select matches(pg_temp.try($$truncate integrity.results cascade$$), '^42501 TRACE_GUARD', 'integrity.results: TRUNCATE is refused for the operator (immutable, DB review m3 m-4)');
select matches(pg_temp.try($$truncate public.integrity_cards cascade$$), '^42501 TRACE_GUARD', 'integrity_cards: TRUNCATE is refused for the operator (immutable, DB review m3 m-4)');
set local session_replication_role = replica;
select matches(pg_temp.try($$truncate quality.scores cascade$$), '^42501 TRACE_GUARD', 'replica: quality.scores: TRUNCATE is refused for the operator (immutable, DB review m3 m-4)');
select matches(pg_temp.try($$truncate public.quality_cards cascade$$), '^42501 TRACE_GUARD', 'replica: quality_cards: TRUNCATE is refused for the operator (immutable, DB review m3 m-4)');
select matches(pg_temp.try($$truncate public.reports$$), '^42501 TRACE_GUARD', 'replica: reports: TRUNCATE is refused for the operator (immutable, DB review m3 m-4)');
select matches(pg_temp.try($$truncate integrity.flags$$), '^42501 TRACE_GUARD', 'replica: integrity.flags: TRUNCATE is refused for the operator (immutable, DB review m3 m-4)');
select matches(pg_temp.try($$truncate integrity.results cascade$$), '^42501 TRACE_GUARD', 'replica: integrity.results: TRUNCATE is refused for the operator (immutable, DB review m3 m-4)');
select matches(pg_temp.try($$truncate public.integrity_cards cascade$$), '^42501 TRACE_GUARD', 'replica: integrity_cards: TRUNCATE is refused for the operator (immutable, DB review m3 m-4)');
set local session_replication_role = origin;
revoke truncate on public.integrity_timeline_entries from postgres;

select * from finish();
rollback;
