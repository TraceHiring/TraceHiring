-- rls_m3b_status (spec specs/m3b-candidate-experience.md §12 row rls_m3b_status; B-29, B-43, W0-5, W0-8; §5.3 cand_lobby, cand_status; rules 5 and 6; AT-M3b-20). Synthetic data.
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
create temp table swept (sid uuid, stage text);
grant insert on swept to public;
select pg_temp.w('trace_worker', pg_temp.id('A'));
insert into swept select session_id, stage from private.sweep_pending(500);
select pg_temp.op();
select is((select string_agg(stage, ' ' order by stage) from swept where sid = pg_temp.id('v1_sid')) || '|' || (select string_agg(stage, ' ' order by stage) from swept where sid = pg_temp.id('s1_sid')), 'integrity_band|integrity_band quality_score', 'W1-1: the sweep asks for no quality score of a test with a voice section; the band, a separate result, still runs (rule 1)');
