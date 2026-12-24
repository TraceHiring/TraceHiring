-- rls_m3b_guards_alone (gate G12; docs/progress/m3b-coverage.md, "Guards and functions"). The other half of
-- rls_m3b_policy_alone: a grant or a policy refuses most of these statements before the trigger is asked, so in the other
-- files the guard could lose the rule and no case would notice. Here the guard stands alone: g(who, sql) runs the statement
-- as the owner of the tables while the role setting stays the caller's, as a DEFINER function with a mistake would. The rows
-- are synthetic and hold only what the guard reads: put() takes the constraints of that one table away for this transaction.
begin;
grant usage on schema extensions to authenticated;
grant trace_candidate, trace_api, trace_worker, trace_quality_worker, trace_integrity_worker, trace_authoring_worker,
  trace_admin_worker, trace_messaging_worker to postgres with inherit false, set true;
select plan(204);
set local client_min_messages = warning;

-- Org A with two workspaces, org B, and the library org of migration M1-a (@L). The recruiter is fenced to workspace A1.
insert into auth.users (id, aud, role, email, is_sso_user) values
  ('00000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'p-admin@example.test', false),
  ('00000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'p-recruiter@example.test', false),
  ('00000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'p-twin@example.test', false),
  ('00000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'P-Twin@example.test', false),
  ('00000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'p-reviewer@example.test', false);
insert into public.orgs (id, kind, name, slug) values
  ('a1000000-0000-4000-8000-000000000001', 'customer', 'Org A', 'org-a-test'),
  ('a1000000-0000-4000-8000-000000000002', 'customer', 'Org B', 'org-b-test');
insert into public.workspaces (id, org_id, name, kind, is_default) values
  ('b1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'Default', 'default', true),
  ('b1000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'Client A2', 'client', false);
insert into public.memberships (id, org_id, user_id, roles, workspace_id, display_name, status) values
  ('c1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', '{org_owner,admin}', null, 'Persona Admin', 'active'),
  ('c1000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '{recruiter}', 'b1000000-0000-4000-8000-000000000001', 'Persona Recruiter', 'active'),
  ('c1000000-0000-4000-8000-000000000005', 'a1000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000005', '{reviewer}', null, 'Persona Reviewer', 'active');
set constraints all immediate;

-- fix(sql): #123 is a fixed id, @A and @L org A and the library, @1 and @2 the workspaces of A, @W the
-- library's, @H a hash.
create function pg_temp.fix(p_sql text) returns text language plpgsql stable as $f$
declare v text := regexp_replace(p_sql, '#(\d{3})', '''f0000000-0000-4000-8000-000000000\1''', 'g');
begin
  v := replace(v, '@A', '''a1000000-0000-4000-8000-000000000001''');
  v := replace(v, '@L', '(select o.id from public.orgs as o where o.kind = ''trace_library'')');
  v := replace(v, '@W', '(select w.id from public.workspaces as w join public.orgs as o on o.id = w.org_id where o.kind = ''trace_library'' and w.is_default)');
  v := replace(v, '@H', 'repeat(''a'', 64)');
  return regexp_replace(v, '@([12])', '''b1000000-0000-4000-8000-00000000000\1''', 'g');
end
$f$;
create table pg_temp.bared (t text primary key);
create function pg_temp.put(p_table text, p_rest text) returns void language plpgsql as $f$
declare r record;
begin
  if not exists (select 1 from pg_temp.bared where t = p_table) then
    insert into pg_temp.bared values (p_table);
    for r in select c.conname from pg_catalog.pg_constraint as c where c.conrelid = p_table::regclass and c.contype in ('c', 'f', 'p', 'u') loop
      execute format('alter table %s drop constraint if exists %I cascade', p_table, r.conname);
    end loop;
    for r in select c.relnamespace::regnamespace as n, c.relname from pg_catalog.pg_index as i
      join pg_catalog.pg_class as c on c.oid = i.indexrelid where i.indrelid = p_table::regclass and i.indisunique
    loop
      execute format('drop index if exists %s.%I', r.n, r.relname);
    end loop;
    for r in select a.attname from pg_catalog.pg_attribute as a
      where a.attrelid = p_table::regclass and a.attnum > 0 and not a.attisdropped and a.attnotnull and a.attidentity = ''
    loop
      execute format('alter table %s alter column %I drop not null', p_table, r.attname);
    end loop;
  end if;
  execute format('alter table %s disable trigger user', p_table);
  execute pg_temp.fix(format('insert into %s %s', p_table, p_rest));
  execute format('alter table %s enable trigger user', p_table);
end
$f$;
create function pg_temp.op() returns void language plpgsql as $f$
begin
  perform set_config('role', 'none', true), set_config('request.jwt.claims', '', true),
    set_config('trace.job_org_id', '', true), set_config('trace.api_org_id', '', true);
end
$f$;
grant execute on function pg_temp.op() to public;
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
create function pg_temp.try(p_sql text) returns text language plpgsql as $f$
begin
  execute p_sql;
  return 'OK';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end
$f$;
grant execute on function pg_temp.try(text) to public;
-- g(who, sql): op = the operator; admin and recruiter = members of org A; a trace_* role bound to org A; the candidate of
-- invitation #100.
create function pg_temp.g(p_who text, p_sql text) returns text language plpgsql as $f$
declare
  v_org text := 'a1000000-0000-4000-8000-000000000001';
  v_sql text := pg_temp.fix(p_sql);
  v_out text;
begin
  if p_who = 'reviewer!' then -- the one caller here who meets the grants and policies as they are
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-000000000005", "aal": "aal2", "role": "authenticated", "amr": [{"method": "otp", "timestamp": 1760000000}, {"method": "totp", "timestamp": 1760000100}]}', true),
      set_config('role', 'authenticated', true);
    v_out := pg_temp.try(v_sql);
    perform pg_temp.op();
    return v_out;
  elsif p_who in ('admin', 'recruiter') then
    perform set_config('request.jwt.claims', jsonb_build_object('sub', '00000000-0000-4000-8000-00000000000' || case p_who when 'admin' then '1' else '2' end,
      'aal', 'aal2', 'role', 'authenticated', 'amr', '[{"method": "otp", "timestamp": 1760000000}, {"method": "totp", "timestamp": 1760000100}]'::jsonb)::text, true),
      set_config('role', 'authenticated', true);
  elsif p_who = 'trace_candidate' then
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'e1000000-0000-4000-8000-000000000001', 'org_id', v_org,
      'invitation_id', 'f0000000-0000-4000-8000-000000000100', 'candidate_id', 'e1000000-0000-4000-8000-000000000001', 'typ', 'lobby')::text, true),
      set_config('role', p_who, true);
  elsif p_who <> 'op' then
    perform set_config('trace.job_org_id', v_org, true), set_config('trace.api_org_id', v_org, true), set_config('role', p_who, true);
  end if;
  v_out := pg_temp.dtry(v_sql);
  perform pg_temp.op();
  return v_out;
end
$f$;

-- ===== The rows =====
select pg_temp.put('public.tests', '(id, org_id, workspace_id, invitation_seq) values (#501, @A, @1, 5), (#502, @A, @2, 0)');
select pg_temp.put('public.test_versions', '(id, org_id, workspace_id, test_id, status, version_no, package_version) values
  (#601, @A, @1, #501, ''published'', 1, 1), (#602, @A, @1, #501, ''published'', 2, 2), (#603, @A, @1, #501, ''draft'', 3, 2), (#604, @A, @1, #501, ''retired'', 4, 1)');
select pg_temp.put('public.test_versions', '(id, org_id, workspace_id, test_id, status, version_no, ruleset_version_id, notice_version_id) values
  (#605, @A, @1, #501, ''draft'', 5, #911, #001), (#606, @A, @1, #501, ''draft'', 6, #911, #001)');
select pg_temp.put('public.assignments', '(org_id, workspace_id, membership_id, test_id, as_role) values
  (@A, @1, ''c1000000-0000-4000-8000-000000000001'', #501, ''admin''), (@A, @1, ''c1000000-0000-4000-8000-000000000005'', #501, ''reviewer'')');
select pg_temp.put('public.sections', '(id, org_id, workspace_id, test_id, test_version_id, format) values (#711, @A, @1, #501, #601, ''mcq''), (#713, @A, @1, #501, #603, ''mcq'')');
select pg_temp.put('public.sections', '(id, org_id, workspace_id, test_id, test_version_id, format, pool_id) values (#714, @A, @1, #501, #605, ''mcq'', #751), (#717, @A, @1, #501, #606, ''written'', null)');
select pg_temp.put('public.drives', '(id, org_id, workspace_id, test_id, default_test_version_id, mode, status, opens_at, deadline_at) values
  (#301, @A, @1, #501, #601, ''scheduled'', ''scheduled'', now() - interval ''1 day'', now() + interval ''30 days''),
  (#302, @A, @1, #501, #601, ''open_window'', ''scheduled'', now() - interval ''1 day'', now() + interval ''30 days''),
  (#303, @A, @1, #501, #601, ''scheduled'', ''closed'', now() - interval ''9 days'', now() - interval ''1 day''),
  (#304, @A, @1, #501, #601, ''scheduled'', ''scheduled'', now() - interval ''1 day'', now() + interval ''30 days''),
  (#305, @A, @1, #501, #601, ''open_window'', ''closed'', now() - interval ''9 days'', now() - interval ''1 day'')');
select pg_temp.put('public.slots', '(id, org_id, workspace_id, test_id, drive_id, starts_at, capacity, booked, status) values
  (#401, @A, @1, #501, #398, now(), 5, 1, ''open''), (#402, @A, @1, #501, #301, now() + interval ''1 day'', 5, 0, ''open''),
  (#403, @A, @1, #501, #301, now() + interval ''1 day'', 5, 1, ''open'')');
select pg_temp.put('public.invitations', '(id, org_id, workspace_id, test_id, test_version_id, candidate_id, drive_id, slot_id, status, session_id, adult_self_declared, adult_confirmed_by_inviter) values
  (#101, @A, @1, #501, #601, #001, null, null, ''otp_verified'', null, null, null),
  (#102, @A, @1, #501, #601, #002, null, null, ''otp_verified'', #202, true, null),
  (#103, @A, @1, #501, #601, #003, null, null, ''otp_verified'', #203, null, true),
  (#104, @A, @1, #501, #601, #004, #301, #402, ''created'', null, null, true),
  (#106, @A, @1, #501, #601, #006, #301, #402, ''sent'', #206, null, true),
  (#108, @A, @1, #501, #601, #008, null, null, ''otp_verified'', #208, true, false)');
select pg_temp.put('public.extra_time_requests', '(id, org_id, workspace_id, invitation_id, choice, status, reschedule_used_at) values (#011, @A, @1, #106, ''ask'', ''approved'', now())');
select pg_temp.put('public.ruleset_versions', '(id, org_id, workspace_id, test_id, version_no, band_rule_version_id) select #911, @A, @1, #501, 1, b.id from integrity.band_rule_versions as b where b.org_id = @A limit 1');
select pg_temp.put('public.sessions', '(id, org_id, workspace_id, test_id, test_version_id, ruleset_version_id, invitation_id, state) values
  (#201, @A, @1, #501, #601, #911, #109, ''suspended_awaiting_reschedule''), (#221, @A, @1, #501, #601, #911, #109, ''in_progress''),
  (#222, @A, @1, #501, #602, #911, #109, ''submitted'')');
select pg_temp.put('public.items', '(id, org_id, workspace_id, format, skill_key) values (#731, @A, @1, ''mcq'', ''verbal''), (#732, @L, @W, ''mcq'', ''verbal'')');
select pg_temp.put('public.item_versions', '(id, org_id, workspace_id, item_id, section_id, test_version_id, test_id, format, status, origin, skill_key, difficulty, is_parameterised, created_by, options) values
  (#701, @A, @1, null, #711, #601, #501, ''mcq'', ''approved'', ''human'', null, null, false, null, null),
  (#702, @A, @1, null, #713, #603, null, ''mcq'', ''draft'', ''human'', null, null, false, null, null),
  (#703, @A, @1, #731, null, null, null, ''mcq'', ''draft'', ''human'', ''verbal'', 0.5, false, null, null),
  (#704, @A, @1, #731, null, null, null, ''mcq'', ''draft'', ''human'', ''verbal'', null, true, null, null),
  (#705, @A, @1, #731, null, null, null, ''written'', ''draft'', ''human'', ''verbal'', 0.5, false, null, null),
  (#707, @A, @1, null, #713, #603, #501, ''mcq'', ''draft'', ''human'', null, null, false, null, null),
  (#708, @L, @W, #732, null, null, null, ''mcq'', ''draft'', ''import'', ''verbal'', 0.5, false, null, null),
  (#709, @A, @2, #731, null, null, null, ''mcq'', ''in_review'', ''human'', ''verbal'', 0.5, false, null, null),
  (#710, @A, @2, #731, null, null, null, ''mcq'', ''approved'', ''human'', ''verbal'', 0.5, false, null, null),
  (#718, @A, @1, #731, null, null, null, ''mcq'', ''approved'', ''human'', ''verbal'', 0.5, false, null, null),
  (#719, @A, @1, null, #717, #606, #501, ''written'', ''draft'', ''human'', null, null, false, null, null),
  (#715, @A, @1, #731, null, null, null, ''mcq'', ''in_review'', ''human'', ''verbal'', 0.5, false, null, null),
  (#716, @L, @W, #732, null, null, null, ''mcq'', ''in_review'', ''human'', ''verbal'', 0.5, false, #009, ''[{"id": "o1", "text": "One"}, {"id": "o2", "text": "Two"}]'')');
select pg_temp.put('public.item_answer_keys', '(org_id, workspace_id, item_version_id, format, key) values (@L, @W, #716, ''mcq'', ''{"option_id": "o1"}'')');
select pg_temp.put('public.item_variants', '(id, org_id, workspace_id, item_version_id, variant_no) values (#721, @A, @1, #704, 1)');
select pg_temp.put('public.item_variant_keys', '(org_id, workspace_id, item_variant_id, library_sourced) values (@A, @1, #721, false)');
select pg_temp.put('public.rubric_versions', '(id, org_id, rubric_key, version_no) values (#743, @A, ''unused'', 1)');
select pg_temp.put('public.rubric_versions', '(id, org_id, rubric_key, version_no, content_sha256) values (#741, @L, ''k'', 1, @H), (#742, @A, ''library-k'', 1, repeat(''b'', 64))');
create unique index on public.rubric_versions (org_id, rubric_key, version_no);
select pg_temp.put('public.item_versions', '(id, org_id, workspace_id, item_id, format, status, origin, skill_key, difficulty, is_parameterised, rubric_version_id) values (#720, @L, @W, #732, ''written'', ''approved'', ''human'', ''verbal'', 0.5, false, #741)');
select pg_temp.put('public.pools', '(id, org_id, workspace_id, format, skill_key, status) values (#751, @A, @1, ''mcq'', ''verbal'', ''active'')');
select pg_temp.put('public.pool_items', '(org_id, workspace_id, pool_id, item_version_id) values (@A, @1, #751, #718)');
select pg_temp.put('public.section_pool_snapshot', '(org_id, section_id, item_version_id, test_version_id) values (@A, #711, #701, #602)');
select pg_temp.put('public.session_items', '(id, org_id, session_id, item_version_id, position) values (#211, @A, #221, #701, 1)');
select pg_temp.put('public.media_objects', '(id, org_id, workspace_id, test_id, session_id, kind, r2_key) values (#801, @A, @1, #501, #221, ''start_photo'', ''k'')');
select pg_temp.put('public.reports', '(id, org_id, session_id) values (#811, @A, #222)');
select pg_temp.put('public.responses', '(id, org_id, session_id) values (#821, @A, #221)');
select pg_temp.put('public.ai_draft_jobs', '(id, org_id, workspace_id, status, count) values (#831, @A, @1, ''queued'', 5)');
select pg_temp.put('public.import_jobs', '(id, org_id, workspace_id, status) values (#841, @A, @1, ''open''), (#842, @A, @1, ''completed'')');
select pg_temp.put('public.integrity_cards', '(id, org_id, session_id, band, review_state) values (#851, @A, #222, ''review'', ''awaiting_quality'')');
select pg_temp.put('integrity.flags', '(id, org_id, session_id) values (#852, @A, #221)');
select pg_temp.put('integrity.results', '(id, org_id, session_id, band_rule_version_id, band, coverage_permille, coverage_floor_permille)
  select #861, @A, #222, b.id, ''clear'', 100, 900 from integrity.band_rule_versions as b where b.org_id = @A limit 1');
select pg_temp.put('quality.scores', '(id, org_id, session_id) values (#863, @A, #222)');
select pg_temp.put('public.quality_cards', '(id, org_id, session_id, meets_cutoff) values (#862, @A, #222, true)');
select pg_temp.put('public.invite_uploads', '(id, org_id, workspace_id, drive_id, status) values (#871, @A, @1, #302, ''completed''), (#872, @A, @1, #302, ''open''),
  (#873, @A, @1, #301, ''open''), (#874, @A, @1, #304, ''open''), (#875, @A, @1, #305, ''open'')');
select pg_temp.put('public.integrity_presets', '(org_id, catalog_version, preset_key) values (@L, ''zz'', ''one'')');
select pg_temp.put('public.invite_upload_errors', '(org_id, upload_id, row_no) values (@A, #871, 1)');
select pg_temp.put('public.nudges', '(org_id, session_id) values (@A, #221)');
select pg_temp.put('public.diary_entries', '(org_id, session_id) values (@A, #221)');
select pg_temp.put('public.import_row_errors', '(org_id, import_job_id, row_no) values (@A, #841, 900)');
select pg_temp.put('public.org_policies', '(org_id, version) values (#001, 1)');
select pg_temp.put('public.member_invites', '(id, org_id, roles, status, invited_by) values (#881, @A, ''{recruiter}'', ''pending'', ''00000000-0000-4000-8000-000000000001''), (#882, @A, ''{recruiter}'', ''failed'', null)');
select pg_temp.put('public.outbound_messages', '(id, org_id, workspace_id, provider_message_id, status, attempts) values (#891, @A, @1, ''m-1'', ''sent'', 3)');
create unique index on public.outbound_messages (org_id, idempotency_key);
select pg_temp.put('public.staff_access_grants', '(id, org_id, ticket_ref) values (#894, @A, ''TKT-1'')');
select pg_temp.put('public.teams', '(id, org_id, name) values (#895, @A, ''Team'')');
select pg_temp.put('public.accommodations', '(org_id, invitation_id) values (@A, #101)');
select pg_temp.put('public.item_exposure_events', '(org_id) values (@A)');
select pg_temp.put('public.message_events', '(org_id) values (@A)');
select pg_temp.put('public.reschedule_events', '(org_id, invitation_id) values (@A, #101)');
select pg_temp.put('public.library_copy_requests', '(org_id, workspace_id) values (@A, @1)');
select pg_temp.put('public.org_policy_versions', '(org_id, version) values (@A, 99)');

-- ===== Kept as they were written =====
-- The owner itself holds no right to change these; it gets them back here, for this transaction.
grant update, delete, truncate on public.accommodations, public.org_policy_versions, public.item_exposure_events, public.reschedule_events,
  public.message_events, public.integrity_presets, public.nudges, public.diary_entries to postgres;
select is(pg_temp.g('op', format('update %s set org_id = org_id', t)) || ' ' || pg_temp.g('op', 'delete from ' || t) || ' ' || pg_temp.g('op', 'truncate ' || t),
  'P0001 TRACE_APPEND_ONLY P0001 TRACE_APPEND_ONLY P0001 TRACE_APPEND_ONLY', 'G: ' || t || ' is append-only, also for its owner')
from unnest(array['public.accommodations', 'public.org_policy_versions', 'public.item_exposure_events', 'public.reschedule_events', 'public.message_events']) as t;
select is(pg_temp.g('op', 'truncate public.integrity_presets'), '42501 TRACE_GUARD: the settings catalog and presets are immutable', 'G: public.integrity_presets is never emptied, also by its owner');

-- ===== The guards. A "want" without a code is TRACE_GUARD with 42501; "nf:" is TRACE_GUARD with 23503. =====
select is(pg_temp.g(who, sql), case when want ~ '^([0-9P]\d{4}|OK) ' then want when want like 'nf:%' then '23503 TRACE_GUARD: ' || substr(want, 4)
  else '42501 TRACE_GUARD: ' || want end, 'G: ' || what)
from (values
-- The candidate's data: invitations, consents, sessions, media, withdrawal, extra time.
('invitations: only the api moves the grant', 'trace_worker', 'update public.invitations set session_grant_exp = now() + interval ''1 hour'' where id = #102', 'only the api sets session_grant_exp'),
('invitations: the grant moves after the consent', 'trace_api', 'update public.invitations set session_grant_exp = now() + interval ''1 hour'' where id = #106', 'session_grant_exp moves only for a consented or started invitation'),
('invitations: an org user gives no age answer', 'recruiter', 'update public.invitations set adult_self_declared = true where id = #101', 'org users may only revoke an invitation'),
('invitations: a scheduled one keeps a slot', 'recruiter', 'update public.invitations set slot_id = null where id = #104', 'a scheduled-mode drive invitation needs a slot'),
('invitations: a resend counts one', 'recruiter', 'update public.invitations set invite_resend_no = 5 where id = #104', 'a resend bumps the counter by one for a created or sent invitation'),
('invitations: the extra-time move is for a test not started', 'trace_api', 'set local trace.extra_time_reschedule = ''on''; update public.invitations set slot_id = #403 where id = #106', 'the extra-time move is for a test that has not started'),
('invitations: the block names its answer', 'trace_api', 'update public.invitations set age_block_source = ''inviter'' where id = #101', 'age_block_source follows the self-declared answer'),
('invitations: nobody is blocked without the answer (rule 9)', 'trace_api', 'update public.invitations set status = ''blocked_age'' where id = #101', 'blocked_age needs a self-declared minor'),
('invitations: no start without the 18+ answer (rule 9)', 'trace_api', 'update public.invitations set status = ''started'', started_at = now() where id = #103', 'started needs an adult self-declaration'),
('invitations: no start when the inviter says minor (rule 9)', 'trace_api', 'update public.invitations set status = ''started'', started_at = now() where id = #108', 'started needs an adult self-declaration'),
('invitations: no start without a consent', 'trace_api', 'update public.invitations set status = ''started'', started_at = now() where id = #102', 'started needs a consent'),
('invitations: the start time comes with the start', 'trace_api', 'update public.invitations set started_at = now() where id = #101', 'started_at is set only with the started transition'),
('invitations: the messaging worker and a D1 row', 'trace_messaging_worker', 'update public.invitations set status = ''sent'' where id = #101', 'the messaging worker may only rotate the link and mark a drive invitation sent'),
('invitations: a new link has a new version', 'trace_messaging_worker', 'update public.invitations set link_token_hash = @H where id = #104', 'a link rotation bumps token_version by one'),
('invitations: the messaging worker marks sent only', 'trace_messaging_worker', 'update public.invitations set status = ''otp_verified'' where id = #104', 'the messaging worker may only mark a created invitation sent'),
('invitations: a candidate withdraws the own one only', 'trace_candidate', 'update public.invitations set status = ''withdrawn'' where id = #101', 'the invitation is outside the claims'),
('invitations: made by org users', 'trace_api', 'insert into public.invitations (org_id) values (@A)', 'invitations are created by org users only'),
('invitations: to a drive that is there', 'op', 'insert into public.invitations (org_id, drive_id) values (@A, #399)', 'not allowed to invite to this test'),
('invitations: an open window has no slots', 'op', 'insert into public.invitations (org_id, drive_id, slot_id) values (@A, #302, #402)', 'an open-window drive invitation has no slot'),
('invitations: of an open upload', 'op', 'insert into public.invitations (org_id, drive_id, upload_id) values (@A, #302, #871)', 'the upload is not open'),
('invitations: to a candidate with a contact', 'op', 'insert into public.invitations (org_id, drive_id, candidate_ref_id) values (@A, #302, #902)', 'nf:candidate contact not found'),
('consents: the mirror, of an invitation that is there', 'trace_worker', 'insert into public.consents (org_id, invitation_id, event) values (@A, #999, ''withdrawn'')', 'nf:invitation not found'),
('consents: the api, of an invitation that is there', 'trace_api', 'insert into public.consents (org_id, invitation_id, event) values (@A, #999, ''granted'')', 'nf:invitation not found'),
('consents: the api records no withdrawal', 'trace_api', 'insert into public.consents (org_id, invitation_id, event) values (@A, #101, ''withdrawn'')', '23514 TRACE_GUARD: the api records only a granted consent'),
('sessions: nobody brings the report date', 'trace_worker', 'insert into public.sessions (org_id, report_release_due_at) values (@A, now())', 'the report date is set by the database'),
('sessions: of an invitation that is there', 'trace_worker', 'insert into public.sessions (org_id, invitation_id) values (@A, #999)', 'nf:invitation not found'),
('sessions: a suspended one stays so', 'trace_worker', 'update public.sessions set state = ''submitted'' where id = #201', 'a suspended session stays suspended'),
('session_items: insert-only', 'trace_worker', 'update public.session_items set position = 2 where id = #211', 'session items are insert-only'),
('session_items: the mirror only', 'trace_api', 'insert into public.session_items (org_id, session_id) values (@A, #221)', 'session items are written by the mirror only'),
('session_items: of an item that is there', 'trace_worker', 'insert into public.session_items (org_id, session_id, item_version_id) values (@A, #221, #999)', 'nf:item version not found'),
('session_items: in its own section', 'trace_worker', 'insert into public.session_items (org_id, session_id, item_version_id, section_id) values (@A, #221, #701, #713)', 'the item belongs to another section'),
('session_items: version 1 draws nothing', 'trace_worker', 'insert into public.session_items (org_id, session_id, item_version_id, served_at, draw_seed_sha256) values (@A, #221, #701, now(), @H)', 'a version 1 item has no variant, option order or draw seed'),
('session_items: a retake of an item of this session', 'trace_worker', 'insert into public.session_items (org_id, session_id, item_version_id, section_id, position, attempt, retake_of, served_at) values (@A, #222, #701, #711, 1, 2, #999, now())', 'nf:the retaken item was not found in this session'),
('diary_entries: the workspace is the session''s', 'trace_worker', 'insert into public.diary_entries (org_id, session_id, workspace_id) values (@A, #221, @2)', 'the workspace is copied from the session'),
('diary_entries: never deleted', 'op', 'delete from public.diary_entries where session_id = #221', 'P0001 TRACE_APPEND_ONLY'),
('nudges: never deleted', 'op', 'delete from public.nudges where session_id = #221', 'P0001 TRACE_APPEND_ONLY'),
('nudges: the same', 'trace_worker', 'insert into public.nudges (org_id, session_id, workspace_id) values (@A, #221, @2)', 'the workspace is copied from the session'),
('media_objects: insert-only', 'trace_worker', 'update public.media_objects set kind = kind where id = #801', 'media objects are insert-only'),
-- No proof of that one line: without it the missing audit row of the link refuses in the same words.
('media_view_grant: a view without a link id is refused', 'trace_api', 'select private.media_view_grant(#801, ''00000000-0000-4000-8000-000000000001'', ''aal2'', ''{}'', null)', 'media access denied'),
('responses: insert-only', 'trace_worker', 'update public.responses set session_id = session_id where id = #821', 'responses are insert-only'),
('responses: the mirror only', 'trace_api', 'insert into public.responses (org_id, session_id) values (@A, #221)', 'responses are written by the mirror only'),
('withdrawal_requests: of an invitation that is there', 'trace_worker', 'insert into public.withdrawal_requests (org_id, invitation_id) values (@A, #999)', 'nf:invitation not found'),
('extra_time_reminders: 1 to 500', 'trace_worker', 'select private.extra_time_reminders(0)', '22023 TRACE_BAD_INPUT: the limit is 1 to 500'),
('extra_time_reminder_result: the worker only', 'trace_api', 'select private.extra_time_reminder_result(#001, #001, #001, true)', 'the extra-time job runs as the worker'),
('extra_time_reminder_result: sent or not', 'trace_worker', 'select private.extra_time_reminder_result(#001, #001, #001, null)', '22023 TRACE_BAD_INPUT: sent is true or false'),
('org_policies: owners and admins', 'recruiter', 'update public.org_policies set support_email = ''support@example.test'' where org_id = @A', 'owner or admin required'),
-- Results: quality and integrity, each by itself (rule 1).
('reports: never deleted', 'op', 'delete from public.reports where id = #811', 'a report pointer is never deleted'),
('reports: starts empty', 'trace_worker', 'insert into public.reports (org_id, session_id, quality_card_id) values (@A, #221, #862)', 'a report pointer starts with both card ids null'),
('quality_cards: of a session that is there', 'trace_quality_worker', 'insert into public.quality_cards (org_id, session_id) values (@A, #999)', 'nf:session not found'),
('quality.scores: of the session''s test version', 'trace_quality_worker', 'insert into quality.scores (org_id, session_id, test_version_id) values (@A, #222, #601)', 'the score names another test version than the session'),
('integrity_cards: of a session that is there', 'trace_integrity_worker', 'insert into public.integrity_cards (org_id, session_id) values (@A, #999)', 'nf:session not found'),
('integrity_cards: of a result that is there', 'trace_integrity_worker', 'insert into public.integrity_cards (org_id, session_id, integrity_result_id) values (@A, #222, #999)', 'nf:integrity result not found'),
('integrity_cards: never deleted', 'op', 'delete from public.integrity_cards where id = #851', 'an integrity card is never deleted'),
('integrity_cards: the band never changes (rule 3)', 'trace_integrity_worker', 'update public.integrity_cards set band = ''clear'' where id = #851', 'only review_state of an integrity card can change'),
('integrity_cards: clear needs coverage (rule 3)', 'trace_integrity_worker', 'insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state) values (@A, #222, #861, ''reviewed'')', 'clear needs coverage at or above the floor'),
('integrity.flags: never changed', 'trace_integrity_worker', 'update integrity.flags set state = ''not_used'' where id = #852', 'flags are immutable in D1'),
('quality.scores: never deleted (rule 1)', 'op', 'delete from quality.scores where id = #863', 'a quality score is immutable'),
('integrity.flags: never deleted', 'op', 'delete from integrity.flags where id = #852', 'flags are immutable in D1'),
('integrity.results: never deleted (rule 3)', 'op', 'delete from integrity.results where id = #861', 'an integrity result is immutable'),
('quality_cards: never deleted (rule 1)', 'op', 'delete from public.quality_cards where id = #862', 'a quality card is immutable'),
('integrity.results: of a session that is there', 'trace_integrity_worker', 'insert into integrity.results (org_id, session_id) values (@A, #999)', 'nf:session not found'),
('integrity.results: with the session''s ruleset (rule 3)', 'trace_integrity_worker', 'insert into integrity.results (org_id, session_id, ruleset_version_id) values (@A, #222, #912)', 'the result names another ruleset or rule table than the session'),
('integrity settings: a catalog that is there', 'op', 'select private.integrity_settings_check(@A, ''{}'', ''nope'')', 'unknown settings catalog'),
-- Members, orgs and access.
('memberships: the invite worker needs the invite', 'trace_admin_worker', 'insert into public.memberships (org_id, user_id, roles, status) values (@A, #001, ''{recruiter}'', ''invited'')', 'an invited membership needs its pending invite'),
('memberships: and makes nobody active', 'trace_admin_worker', 'set local trace.provision_invite = #881; insert into public.memberships (org_id, user_id, roles, status) values (@A, #001, ''{recruiter}'', ''active'')', 'the invite worker inserts an invited membership only'),
('memberships: of others, by owners and admins', 'recruiter', 'update public.memberships set display_name = ''x'' where roles @> ''{admin}'' and org_id = @A', 'owner or admin required'),
('memberships: an org''s first member is an owner', 'op', 'insert into public.orgs (id, kind, name, slug) values (#010, ''customer'', ''Org C'', ''org-c-test''); insert into public.memberships (org_id, user_id, roles, display_name, status) values (#010, ''00000000-0000-4000-8000-000000000002'', ''{recruiter}'', ''Persona'', ''active''); set constraints all immediate', '23514 TRACE_LAST_OWNER'),
('member_invites: only the status changes', 'op', 'update public.member_invites set roles = ''{admin}'' where id = #881', 'an invite is immutable except its status'),
('member_invites: no membership before it is provisioned', 'op', 'update public.member_invites set membership_id = #001 where id = #881', 'the membership is set when the invite is provisioned'),
('member_invites: nor with a cancellation', 'op', 'update public.member_invites set status = ''cancelled'', membership_id = #001 where id = #881', 'the membership is set when the invite is provisioned'),
('member_invites: an admin does not provision', 'admin', 'update public.member_invites set status = ''provisioned'' where id = #881', 'the invite worker provisions an invite'),
('member_invites: a change of nothing, also of a settled one', 'op', 'update public.member_invites set status = status where id = #882', 'OK 1'),
('auth_user_id_for_invite: one account per address', 'trace_admin_worker', 'select private.auth_user_id_for_invite(#881, ''p-twin@example.test'')', 'more than one account holds the invited address'),
('orgs: the status is the operator''s', 'admin', 'update public.orgs set status = ''suspended'' where id = @A', 'only the operator changes org status'),
('orgs: owners and admins', 'recruiter', 'update public.orgs set name = ''x'' where id = @A', 'owner or admin required'),
('workspaces: only a client''s is added', 'admin', 'insert into public.workspaces (org_id, name, kind) values (@A, ''x'', ''default'')', 'only client workspaces can be added'),
('workspaces: added by owners and admins', 'recruiter', 'insert into public.workspaces (org_id, name, kind) values (@A, ''x'', ''client'')', 'owner or admin required'),
('workspaces: owners and admins', 'recruiter', 'update public.workspaces set name = ''x'' where id = @2', 'owner or admin required'),
('teams: added by an admin', 'recruiter', 'insert into public.teams (org_id, name) values (@A, ''Mine'')', 'admin required'),
('teams: and removed by one', 'recruiter', 'delete from public.teams where id = #895', 'admin required'),
('teams: identity', 'op', 'update public.teams set created_at = now() - interval ''1 day'' where id = #895', 'team id, org and created_at are immutable'),
('staff_access_grants: an update revokes', 'admin', 'update public.staff_access_grants set revoked_at = null where id = #894', 'an update must revoke the grant'),
('staff_access_grants: owners and admins revoke', 'recruiter', 'update public.staff_access_grants set revoked_at = now() where id = #894', 'owner or admin required'),
-- Drives, slots, messages, uploads.
('drives: the messaging worker only closes', 'trace_messaging_worker', 'update public.drives set name = ''x'' where id = #301', 'the messaging worker may only close a scheduled drive'),
('drives: changed by org users', 'trace_api', 'update public.drives set name = ''x'' where id = #301', 'drives are changed by org users only'),
('drives: how one starts', 'op', 'insert into public.drives (org_id, test_id, status) values (@A, #501, ''closed'')', 'a drive starts as draft or scheduled'),
('drives: a scheduled one keeps its opening', 'op', 'update public.drives set opens_at = now() where id = #301', 'a scheduled drive keeps its opening time'),
('slots: changed by org users', 'trace_api', 'insert into public.slots (org_id, drive_id) values (@A, #301)', 'slots are changed by org users only'),
('slots: a booked one is not deleted, even after its drive', 'op', 'delete from public.slots where id = #401', 'move the slot''s invitations first'),
('slots: not of a closed drive', 'op', 'insert into public.slots (org_id, drive_id) values (@A, #303)', 'a closed or cancelled drive cannot change'),
('slots: identity', 'op', 'update public.slots set created_at = now() - interval ''1 day'' where id = #402', 'a slot stays in its drive'),
('slots: a booked one keeps its times', 'recruiter', 'update public.slots set starts_at = starts_at + interval ''1 hour'' where id = #403', 'a booked slot keeps its times'),
('book_slot_seat: a slot of that drive', 'op', 'select private.book_slot_seat(@A, #302, #402)', 'slot not in drive'),
('claim_due_messages: the messaging worker', 'trace_api', 'select private.claim_due_messages(now(), 1)', 'the claim runs as the messaging worker'),
('close_due_drives: the messaging worker', 'trace_api', 'select private.close_due_drives(now())', 'the drive close runs as the messaging worker'),
('purge_unmatched_events: the messaging worker', 'trace_api', 'select private.purge_unmatched_events()', 'the purge runs as the messaging worker'),
('replan_stale_reminders: the messaging worker', 'trace_api', 'select private.replan_stale_reminders(1)', 'the re-plan runs as the messaging worker'),
('record_message_event: the api or the messaging worker', 'trace_worker', 'select private.record_message_event(''ses'', ''e-1'', ''m-1'', ''delivered'', null, now(), null)', 'provider events come from the api or the messaging worker'),
('record_send: with the provider''s id', 'trace_messaging_worker', 'select private.record_send(@A, #891, #001, ''ses'', '''')', '22023 TRACE_BAD_INPUT: provider and provider message id'),
('outbound_messages: the provider''s id is set once', 'op', 'update public.outbound_messages set provider_message_id = ''m-2'' where id = #891', 'the provider message id is set once'),
('outbound_messages: attempts only grow', 'op', 'update public.outbound_messages set attempts = 1 where id = #891', 'attempts only grow'),
('invite_uploads: changed by org users', 'trace_api', 'insert into public.invite_uploads (org_id, drive_id) values (@A, #302)', 'uploads are changed by org users only'),
('invite_uploads: only the status', 'op', 'update public.invite_uploads set drive_id = #301 where id = #872', 'an upload changes only its status, to completed or cancelled'),
('invite_upload_errors: never changed', 'op', 'update public.invite_upload_errors set row_no = 2 where upload_id = #871', 'invite upload errors are insert-once'),
('invite_upload_errors: of an open upload', 'op', 'insert into public.invite_upload_errors (org_id, upload_id) values (@A, #871)', 'the upload is not open'),
-- Tests, items and keys.
('tests: the invitation number only grows', 'op', 'update public.tests set invitation_seq = 1 where id = #501', 'invitation_seq only grows'),
-- No proof of that one line: without it the guard of the ruleset it seeds refuses in the same words.
('test_versions: one of a test that is not there is refused', 'op', 'insert into public.test_versions (org_id, test_id) values (@A, #999)', 'nf:test not found'),
('test_versions: starts as a draft', 'op', 'insert into public.test_versions (org_id, test_id, status) values (@A, #502, ''published'')', 'a test version starts as a draft'),
('test_versions: identity and pins', 'op', 'update public.test_versions set notice_version_id = #001 where id = #603', 'test version id, org, workspace, test, number, creator and pins are immutable'),
('test_versions: a retired one is final', 'op', 'update public.test_versions set total_time_seconds = 60 where id = #604', 'a retired test version is terminal'),
('test_versions: a retired one and a change of nothing', 'op', 'update public.test_versions set status = status where id = #604', 'OK 1'),
('test_versions: published with its pins', 'op', 'update public.test_versions set status = ''published'', content_sha256 = @H where id = #603', 'publish needs the pinned ruleset and notice'),
('ruleset_versions: of a test that is there', 'op', 'insert into public.ruleset_versions (org_id, test_id) values (@A, #999)', 'nf:test not found'),
('ruleset_versions: identity', 'op', 'update public.ruleset_versions set version_no = 2 where id = #911', 'ruleset id, org, workspace, test and version are immutable'),
('sections: of a version that is there', 'op', 'insert into public.sections (org_id, test_version_id) values (@A, #999)', 'nf:test version not found'),
('rubric_versions: identity', 'op', 'update public.rubric_versions set rubric_key = ''x'' where id = #743', 'rubric id, org, key, version and creator are immutable'),
('rubric_versions: an unused one can go', 'op', 'delete from public.rubric_versions where id = #743', 'OK 1'),
('pools: identity', 'op', 'update public.pools set created_at = now() - interval ''1 day'' where id = #751', 'pool id, org, workspace, format and creator are immutable'),
('pools: a skill that is there', 'op', 'update public.pools set skill_key = ''nope'' where id = #751', 'nf:skill not found'),
('pool_items: of a pool that is there', 'op', 'insert into public.pool_items (org_id, pool_id, item_version_id) values (@A, #999, #703)', 'nf:pool not found'),
('items: identity', 'op', 'update public.items set created_at = now() - interval ''1 day'' where id = #731', 'item id, org, workspace, format and creator are immutable'),
('items: a skill that is there', 'op', 'update public.items set skill_key = ''nope'' where id = #731', 'nf:skill not found'),
('item_variants: of an item that is there', 'op', 'insert into public.item_variants (org_id, item_version_id) values (@A, #999)', 'nf:item version not found'),
('item_variants: after the difficulty', 'op', 'insert into public.item_variants (org_id, item_version_id) values (@A, #704)', 'set the item difficulty before its variants'),
('item_variant_keys: of a variant that is there', 'op', 'insert into public.item_variant_keys (org_id, item_variant_id) values (@A, #999)', 'nf:item variant not found'),
('item_variant_keys: identity', 'op', 'update public.item_variant_keys set library_sourced = true where item_variant_id = #721', 'variant key org, variant and scope are immutable'),
('item_answer_keys: of an item that is there', 'op', 'insert into public.item_answer_keys (org_id, item_version_id) values (@A, #999)', 'nf:item version not found'),
('item_answer_keys: an inline one has its test', 'op', 'insert into public.item_answer_keys (org_id, item_version_id) values (@A, #702)', '23514 TRACE_GUARD: an inline answer key needs its test'),
('item_version_ready: a written item has its rubric', 'op', 'select private.item_version_ready(@A, #705, ''written'', false, 0.5)', 'a written item needs its rubric'),
('item_versions: in a section that is there', 'op', 'insert into public.item_versions (org_id, section_id) values (@A, #999)', 'nf:section not found'),
('item_versions: an inline one has no variants', 'op', 'insert into public.item_versions (org_id, section_id, format, is_parameterised) values (@A, #713, ''mcq'', true)', 'an inline item has no bank provenance or variants'),
('item_versions: nor a review', 'op', 'update public.item_versions set reviewed_by = #001 where id = #707', 'an inline item has no review state, variants or provenance'),
('item_versions: written by org users and the drafts'' worker', 'trace_api', 'insert into public.item_versions (org_id, item_id) values (@A, #731)', 'bank items are written by org users and the authoring worker only'),
('item_versions: a skill that is there', 'op', 'insert into public.item_versions (org_id, item_id, format, skill_key) values (@A, #731, ''mcq'', ''nope'')', 'nf:skill not found'),
('item_versions: also in a draft', 'op', 'update public.item_versions set skill_key = ''nope'' where id = #703', 'nf:skill not found'),
('item_versions: an AI draft has no variants', 'trace_authoring_worker', 'insert into public.item_versions (org_id, item_id, format, is_parameterised) values (@A, #731, ''mcq'', true)', 'an AI draft is not parameterised'),
('item_versions: a copy of an approved library item', 'op', 'insert into public.item_versions (org_id, item_id, format, origin, source_item_version_id) values (@A, #731, ''mcq'', ''library'', #708)', 'a library copy names an approved library item'),
('item_versions: identity', 'op', 'update public.item_versions set created_at = now() - interval ''1 day'' where id = #703', 'item version identity and provenance are immutable'),
('item_versions: nobody approves by hand', 'recruiter', 'update public.item_versions set approved_by = #001 where id = #703', 'approval columns are set by the approval only'),
('item_versions: nor with the review', 'recruiter', 'update public.item_versions set status = ''in_review'', approved_by = #001 where id = #703', 'approval columns are set by the approval only'),
('item_versions: nor with a refusal', 'recruiter', 'update public.item_versions set status = ''not_approved'', approved_by = #001 where id = #715', 'approval columns are set by the approval only'),
('item_versions: a library item is reviewed first', 'op', 'update public.item_versions set status = ''approved'' where id = #708', 'a library item is approved by an expert review'),
('item_versions: approved in the own workspace', 'recruiter', 'update public.item_versions set status = ''approved'' where id = #709', 'an approver role in the item workspace is required'),
('item_versions: retired in the own workspace', 'recruiter', 'update public.item_versions set status = ''retired'' where id = #710', 'retiring an item needs an owner, admin or recruiter'),
('item_versions: retired as it was approved', 'op', 'update public.item_versions set status = ''retired'', approved_by = #001 where id = #710', 'an item version is frozen once it leaves draft'),
('item_versions: the key review is a library member''s', 'op', 'update public.item_versions set key_reviewed_by = #001 where id = #716', 'the key reviewer is an active library member'),
('item_versions: by a role in the item''s workspace', 'recruiter', 'update public.item_versions set key_reviewed_by = ''00000000-0000-4000-8000-000000000002'' where id = #716', 'an approver role in the item workspace is required'),
('item_versions: and with the approval too', 'op', 'update public.item_versions set status = ''approved'', reviewed_by = #001, key_reviewed_by = #002 where id = #716', 'the key reviewer is an active library member'),
('ai_draft_jobs: asked for by org users', 'trace_api', 'insert into public.ai_draft_jobs (org_id) values (@A)', 'a drafting job is requested by an org user'),
('ai_draft_jobs: the request is kept', 'trace_authoring_worker', 'update public.ai_draft_jobs set count = 6 where id = #831', 'a drafting job request is immutable'),
('ai_draft_jobs: moved by its worker', 'recruiter', 'update public.ai_draft_jobs set status = ''running'' where id = #831', 'only the authoring worker moves a drafting job'),
('import_jobs: started by org users', 'trace_api', 'insert into public.import_jobs (org_id) values (@A)', 'an import job is started by an org user'),
('import_jobs: identity', 'op', 'update public.import_jobs set created_at = now() - interval ''1 day'' where id = #841', 'import job id, org, workspace, source and creator are immutable'),
('import_row_errors: never deleted', 'op', 'delete from public.import_row_errors where row_no = 900', 'import row errors are never changed'),
('import_row_errors: of a job that is there', 'op', 'insert into public.import_row_errors (org_id, import_job_id) values (@A, #999)', 'nf:import job not found'),
('import_row_errors: of a job that runs', 'op', 'insert into public.import_row_errors (org_id, import_job_id) values (@A, #842)', 'the import job is not open'),
('library_copy_requests: never changed', 'op', 'update public.library_copy_requests set org_id = org_id', 'library copy requests are immutable'),
('library_copy_requests: never deleted', 'op', 'delete from public.library_copy_requests', 'library copy requests are immutable'),
('library_copy_requests: each item once', 'recruiter', 'insert into public.library_copy_requests (org_id, workspace_id, library_item_version_ids) values (@A, @1, array[#708, #708]::uuid[])', 'a library item is named twice'),
('library_copy_requests: with the rubric of its source', 'recruiter', 'insert into public.library_copy_requests (org_id, workspace_id, library_item_version_ids) values (@A, @1, array[#720]::uuid[])', 'the library rubric copy differs from its source'),
('test_versions: a drawn item has its key', 'op', 'update public.test_versions set status = ''published'', content_sha256 = @H where id = #605', 'every multiple-choice item needs a valid answer key'),
('test_versions: a written item has its rubric', 'op', 'update public.test_versions set status = ''published'', content_sha256 = @H where id = #606', 'every written item needs a rubric'),
('item_versions: a draft gets a rubric', 'op', 'update public.item_versions set rubric_version_id = #741 where id = #705', 'OK 1'),
('item_versions: an inline one too', 'op', 'update public.item_versions set rubric_version_id = #741 where id = #719', 'OK 1'),
('integrity presets: a new catalog is open until it is sealed', 'op', 'insert into public.integrity_presets (org_id, catalog_version, preset_key) values (@L, ''zz'', ''two'')', 'OK 1'),
-- The batch functions: what a caller may not send.
('ingest_invite_batch: rows', 'op', 'select public.ingest_invite_batch(#872, ''[]'')', '22023 TRACE_GUARD: a batch is a non-empty array of rows'),
('ingest_invite_batch: a row number', 'op', 'select public.ingest_invite_batch(#872, ''[{"rowNo": "x"}]'')', '22023 TRACE_GUARD: rowNo is a number'),
('ingest_invite_batch: from 1', 'op', 'select public.ingest_invite_batch(#872, ''[{"rowNo": 0}]'')', '22023 TRACE_GUARD: rowNo is 1 to 5000'),
('ingest_invite_batch: no minor is ever inserted (rule 9)', 'op', 'select public.ingest_invite_batch(#872, ''[{"rowNo": 1, "adult": false}]'')', '22023 TRACE_GUARD: a minor row is refused by the api, never inserted'),
('ingest_invite_batch: a field of the wrong type', 'op', 'select public.ingest_invite_batch(#872, ''[{"rowNo": 1, "keyVersion": "x"}]'')', '22023 TRACE_GUARD: a row field has the wrong type'),
('save_item_variants: 1 to 200', 'op', 'select public.save_item_variants(#704, ''[]'')', '22023 TRACE_BAD_INPUT: 1 to 200 variants'),
('save_item_variants: whole ones', 'op', 'select public.save_item_variants(#704, ''[{}]'')', '22023 TRACE_BAD_INPUT: a variant is {variantNo, params, stem, options, difficulty, contentSha256, correctOptionId}'),
('save_test_draft: an object', 'op', 'select public.save_test_draft(#603, ''[]'')', '22023 TRACE_BAD_INPUT: a draft is an object with at most 10 sections'),
('save_test_draft: who reads a draft may still not save it', 'reviewer!', 'select public.save_test_draft(#603, ''{"sections": []}'')', 'nf:test version not found'),
('save_test_draft: with a ruleset that is there', 'op', 'select public.save_test_draft(#603, ''{"sections": [], "settings": {}}'')', 'nf:ruleset version not found'),
('create_test_from_template: the items of a section', 'op', 'select public.create_test_from_template(@A, ''{"sections": [{}], "settings": {}}'')', '22023 TRACE_BAD_INPUT: every section names at most 1,000 library items'),
('import_item_batch: a row number', 'op', 'select public.import_item_batch(#841, ''[{}]'')', '22023 TRACE_BAD_INPUT: every row has an integer rowNo'),
('import_item_batch: a hash', 'op', 'select public.import_item_batch(#841, ''[{"rowNo": 2}]'')', '22023 TRACE_BAD_INPUT: every row carries its contentSha256')
) as v(what, who, sql, want);
select is(private.ai_draft_job_has_room('a1000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000999'), false, 'G: ai_draft_job_has_room: none in a job that is not there');

-- ===== Batches: the rows that are refused, and what is not a row's fault =====
create function pg_temp.imported(p_rows text) returns text language sql as $f$
  select string_agg(e ->> 'rowNo' || ' ' || (e ->> 'field') || ' ' || (e ->> 'code'), ', ' order by (e ->> 'rowNo')::int, e ->> 'field')
  from jsonb_array_elements(public.import_item_batch('f0000000-0000-4000-8000-000000000841', (
    select jsonb_agg('{"stem": "[synthetic] Item", "skillKey": "verbal", "difficulty": 0.5}'::jsonb || jsonb_build_object('contentSha256', repeat('e', 64)) || r)
    from jsonb_array_elements(p_rows::jsonb) as r)) -> 'errors') as e
$f$;
select is(pg_temp.imported('[{"rowNo": 2, "skillKey": null, "difficulty": null}, {"rowNo": 3, "format": "mcq", "skillKey": "X"},
  {"rowNo": 4, "format": "mcq", "options": ["a"]}, {"rowNo": 5, "format": "mcq", "options": ["a", "b"]}, {"rowNo": 6, "format": "written"},
  {"rowNo": 7, "format": "written", "rubricKey": "nope"}]'), '2 difficulty missing_field, 2 format missing_field, 2 skill missing_field, '
  '3 options missing_field, 3 skill bad_skill, 4 options bad_options, 5 correct missing_field, 6 rubric_key missing_field, 7 rubric_key bad_format',
  'import_item_batch: each row says what is missing or wrong');
select is(pg_temp.imported(replace(format('[{"rowNo": 8, "format": "mcq", "options": ["a", "b"], "correct": "a", "imageKey": "KEY"},
  {"rowNo": 9, "format": "mcq", "options": ["a", "b"], "correct": "a", "imageKey": "KEY", "imageAlt": "%s"},
  {"rowNo": 10, "format": "mcq", "options": ["a", "b"], "paramSpec": {}, "variants": []}]', repeat('x', 301)), 'KEY',
  'item-media/a1000000-0000-4000-8000-000000000001/' || repeat('a', 64) || '.png')),
  '8 image_alt missing_field, 9 image_alt too_long, 10 param_spec_json variant_generation_failed', 'import_item_batch: an image has its text, a parameterised item its variants');
alter table public.item_versions add constraint zz_other check (import_row_no is distinct from 11) not valid;
select matches(pg_temp.g('op', $q$select public.import_item_batch(#841, '[{"rowNo": 11, "format": "mcq", "stem": "[synthetic] Item", "skillKey": "verbal", "difficulty": 0.5, "options": ["a", "b"], "correct": "a", "contentSha256": "$q$ || repeat('d', 64) || $q$"}]')$q$),
  '^23514 .*zz_other', 'import_item_batch: any other fault fails the whole batch');
-- inv(upload, row, changes): one row of an upload with a candidate of its own; the reason it was refused for, or the error.
create function pg_temp.inv(p_upload text, p_no int, p_more jsonb default '{}') returns text language plpgsql as $f$
begin
  return coalesce(public.ingest_invite_batch(pg_temp.fix(p_upload)::text::uuid, jsonb_build_array(jsonb_build_object('rowNo', p_no, 'fullNameCt', 'v1.1.bg',
    'keyVersion', 1, 'fingerprint', lpad(p_no::text, 64, 'c'), 'emailCt', 'v1.1.ZQ', 'emailBidx', lpad(p_no::text, 64, 'd'),
    'emailHint', 'c•••@example.test', 'linkTokenHash', lpad(p_no::text, 64, 'e')) || p_more)) -> 0 ->> 'reason', 'invited');
exception when others then
  return sqlstate || ' ' || sqlerrm;
end
$f$;
create unique index zz_link on public.invitations (link_token_hash) where link_token_hash is not null;
select is(pg_temp.inv('f0000000-0000-4000-8000-000000000872', 1) || ', ' || pg_temp.inv('f0000000-0000-4000-8000-000000000873', 2, '{"slotStartsAt": "2020-01-01T00:00:00Z"}')
  || ', ' || pg_temp.inv('f0000000-0000-4000-8000-000000000874', 3), 'invited, bad_slot, slot_full', 'ingest_invite_batch: a row without its slot, or without a free one, is refused by itself');
select is(pg_temp.inv('f0000000-0000-4000-8000-000000000875', 4), '42501 TRACE_GUARD: invitations need a scheduled drive', 'ingest_invite_batch: a refusal that is not a row''s fault fails the batch');
select matches(pg_temp.inv('f0000000-0000-4000-8000-000000000872', 5, jsonb_build_object('linkTokenHash', lpad('1', 64, 'e'))), '^23505 .*zz_link', 'ingest_invite_batch: and so does any other double');
select is(public.save_test_draft('f0000000-0000-4000-8000-000000000606', jsonb_build_object('name', 'Test', 'totalTimeSeconds', 600, 'qualityCutoff', 40, 'sections',
  jsonb_build_array(jsonb_build_object('name', 'S', 'format', 'written', 'weight', 100, 'items', jsonb_build_array(jsonb_build_object('format', 'written',
    'stem', '[synthetic] Item', 'rubricVersionId', 'f0000000-0000-4000-8000-000000000741', 'contentSha256', repeat('a', 64))))))), '{"items": 1, "sections": 1}'::jsonb, 'save_test_draft: a written item that names its rubric');
select is((select i.rubric_version_id from public.item_versions as i where i.test_version_id = 'f0000000-0000-4000-8000-000000000606'), 'f0000000-0000-4000-8000-000000000741', 'save_test_draft: keeps it');

-- ===== The audit log: a change of nothing leaves no line; a workspace that comes back leaves one =====
create function pg_temp.audited(p_sql text) returns text language plpgsql as $f$
declare v_before uuid[]; v text;
begin
  select coalesce(array_agg(a.id), '{}') into v_before from public.audit_log as a;
  execute pg_temp.fix(p_sql);
  select string_agg(a.action || ' ' || coalesce(a.details ->> 'changed', ''), ', ' order by a.id) into v from public.audit_log as a where a.id <> all (v_before);
  return coalesce(v, 'nothing');
end
$f$;
select is(pg_temp.audited('update public.drives set name = name where id = #301') || ' ' || pg_temp.audited('update public.import_jobs set status = status where id = #841')
  || ' ' || pg_temp.audited('update public.member_invites set status = status where id = #881'), 'nothing nothing nothing', 'audit: a change of nothing');
select is(pg_temp.audited('update public.workspaces set archived_at = now() where id = @2') || ', ' || pg_temp.audited('update public.workspaces set archived_at = null where id = @2'),
  'workspace.archive , workspace.update ["archived_at"]', 'audit: a workspace is archived, and comes back');

-- ===== What follows a change: a slot moved to the end of its drive, and the label of a provider's event =====
alter table public.invitations disable trigger user;
update public.invitations as i set expires_at = d.deadline_at + interval '7 days', reminders_stale = false, plan_no = 0
from public.drives as d where d.id = i.drive_id and i.id = 'f0000000-0000-4000-8000-000000000104';
alter table public.invitations enable trigger user;
select is(pg_temp.g('op', 'update public.slots as s set starts_at = d.deadline_at, start_window_minutes = 60 from public.drives as d where d.id = s.drive_id and s.id = #402'), 'OK 1', 'slots: moved to the end of the drive');
select is((select i.expires_at - d.deadline_at from public.invitations as i join public.drives as d on d.id = i.drive_id where i.id = 'f0000000-0000-4000-8000-000000000104'),
  interval '7 days 1 hour', 'slots: and the links of the drive live until seven days after its last start');
select is(pg_temp.g('op', 'insert into public.test_versions (org_id, test_id, snapshot_digest) values (@A, #502, @H)') || ' ' || pg_temp.g('recruiter', 'insert into public.rubric_versions (org_id, rubric_key, version_no, created_by) values (@A, ''mine'', 1, #001)')
  || ' ' || pg_temp.g('op', 'update public.ruleset_versions set settings = null where id = #911'), 'OK 1 OK 1 OK 1', 'three writes that a trigger completes, or leaves alone');
select is((select count(*)::int || ' ' || count(v.snapshot_digest) from public.test_versions as v where v.test_id = 'f0000000-0000-4000-8000-000000000502'), '1 0', 'test_versions: a draft starts without a digest, whatever is sent');
select is((select r.created_by from public.rubric_versions as r where r.rubric_key = 'mine'), '00000000-0000-4000-8000-000000000002', 'rubric_versions: made by who made it, whatever is sent');
select is((select s.navigation from public.sections as s where s.id = 'f0000000-0000-4000-8000-000000000714'), null, 'sections: no settings, nothing derived from them');
insert into public.org_policies (org_id, version) values ('f0000000-0000-4000-8000-000000000002', 7);
select is((select p.version from public.org_policies as p where p.org_id = 'f0000000-0000-4000-8000-000000000002')::int, 1, 'org_policies: the first policy of an org is version 1, whatever is sent');
insert into public.message_events (org_id, outbound_message_id) values ('a1000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000891');
select is((select e.workspace_id from public.message_events as e where e.outbound_message_id = 'f0000000-0000-4000-8000-000000000891'),
  'b1000000-0000-4000-8000-000000000001', 'message_events: an event takes the workspace of its message');

-- ===== Never emptied: each table with a truncate trigger, by its owner, with the right to do it and no foreign key in the way =====
create function pg_temp.emptied(p_table text) returns text language plpgsql as $f$
declare r record;
begin
  for r in select c.conrelid::regclass as t, c.conname from pg_catalog.pg_constraint as c where c.confrelid = p_table::regclass and c.contype = 'f' and c.conparentid = 0 loop
    execute format('alter table %s drop constraint %I', r.t, r.conname);
  end loop;
  execute format('grant truncate on %s to postgres', p_table);
  return pg_temp.g('op', 'truncate ' || p_table);
end
$f$;
select is(string_agg(t || ': ' || v, ', ' order by t) filter (where v !~ '^(P0001 TRACE_APPEND_ONLY|42501 TRACE_GUARD: .*)$'), null, 'G: not one of these ' || count(*) || ' tables is emptied by a truncate')
from (select t, pg_temp.emptied(t) as v from (
  select 'public.' || x from unnest(array['accommodations', 'consents', 'diary_entries', 'extra_time_requests', 'integrity_cards', 'integrity_presets',
    'integrity_setting_defs', 'integrity_timeline_entries', 'item_answer_keys', 'item_exposure_events', 'item_variant_keys', 'item_variants',
    'message_events', 'nudges', 'org_policy_versions', 'quality_cards', 'reports', 'reschedule_events', 'section_pool_snapshot',
    'session_disconnects', 'withdrawal_requests', 'audit_log', 'audit_log_default']) as x
  union all select 'public.audit_log_' || to_char(m, 'YYYY_MM') from generate_series('2026-10-01'::timestamp, '2027-12-01', interval '1 month') as m
  union all select unnest(array['integrity.band_rule_versions', 'integrity.flags', 'integrity.results', 'integrity.signals', 'quality.grader_runs', 'quality.scores'])
) as l(t) offset 0) as x;
select * from finish();
rollback;
