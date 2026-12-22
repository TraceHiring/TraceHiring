-- rls_m2_results (spec specs/m2-scheduling-invites.md revision 5 R5-44, R5-64 g, R5-65 b; AT-M2-29 database half; rules 1, 5, 6). RED first: written before migration 20261027070000_m2_wave2_reads.sql (Wave 2 lead part, 2026-11-28).
-- public.results_page(p_test, p_after, p_limit): SECURITY INVOKER (staff RLS applies), quality only (rule 1), in D1's
-- score-first order (services/api/src/modules/reports/results.ts: score desc, pending last, then newest submit, then
-- report id asc), keyset pages strictly after {score, submittedAt, reportId}.
-- Fixtures: rp (org A, workspace A1) with twelve submitted sessions distinct at the millisecond except two exact ties
-- (d/e: score 75 and the same submit; p2/p3: pending and the same submit), one in-progress session with a report (x),
-- a second test rq of org A (y) and a test rb of org B (z). Times are synthetic.
select pg_temp.pooltv('rp', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.pooltv('rq', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.pooltv('rb', pg_temp.id('B'), pg_temp.id('BW'));
-- rs(key, version key, submitted at or null (in progress), score or null (no card), attach the card to the report):
-- one session through the real roles (D1 order, as pg_temp.session), its report row on the operator path (so a fixed
-- report id can order same-millisecond ties, DB-5a; the worker insert grant and RLS are covered by the D1 report tests)
-- and, with a score, the quality score and card as trace_quality_worker. Records <key> (session) and <key>_rep (report).
create function pg_temp.rs(p_key text, p_tv text, p_at timestamptz, p_score int, p_attach boolean default true,
  p_rep uuid default null) returns uuid language plpgsql as $f$
declare v_org uuid; v_ws uuid; v_test uuid; v_rs uuid; v_nv uuid; v_rep uuid; v_score uuid := gen_random_uuid();
  v_card uuid; v_inv uuid := gen_random_uuid(); v_cons uuid := gen_random_uuid(); v_sid uuid := gen_random_uuid();
  v_start timestamptz := coalesce(p_at, '2026-10-20 10:00:00+00'::timestamptz) - interval '10 minutes';
begin
  perform pg_temp.op();
  select v.org_id, v.workspace_id, v.test_id, v.ruleset_version_id, v.notice_version_id into v_org, v_ws, v_test, v_rs, v_nv
  from public.test_versions as v where v.id = pg_temp.id(p_tv);
  insert into public.invitations (id, org_id, workspace_id, test_id, test_version_id, candidate_label, contact_email,
      link_token_hash, adult_confirmed_by_inviter, status, expires_at)
    values (v_inv, v_org, v_ws, v_test, pg_temp.id(p_tv), 'Candidate 0', 'w2r-' || p_key || '@example.test',
      pg_temp.h('w2r-' || p_key), true, 'created', '2030-01-01 00:00:00+00');
  perform pg_temp.api(v_org);
  update public.invitations set status = 'sent' where id = v_inv;
  update public.invitations set status = 'otp_verified', adult_self_declared = true where id = v_inv;
  insert into public.consents (id, org_id, invitation_id, test_version_id, ruleset_version_id, notice_version_id,
      rendered_sha256, language, event)
    values (v_cons, v_org, v_inv, pg_temp.id(p_tv), v_rs, v_nv, repeat('d', 64), 'en', 'granted');
  update public.invitations set session_id = v_sid where id = v_inv;
  update public.invitations set status = 'started', started_at = v_start where id = v_inv;
  perform pg_temp.w('trace_worker', v_org);
  insert into public.sessions (id, org_id, test_version_id, ruleset_version_id, invitation_id, consent_id, state,
      submit_kind, adult_confirmed_at_start, started_at, server_deadline_at, submitted_at, mirror_seq, receipt_ref)
    values (v_sid, v_org, pg_temp.id(p_tv), v_rs, v_inv, v_cons, case when p_at is null then 'in_progress' else 'submitted' end,
      case when p_at is not null then 'candidate' end, true, v_start, v_start + interval '31 minutes', p_at, 1,
      'RCPTW2' || upper(substr(md5(p_key), 1, 8)));
  perform pg_temp.op();
  insert into public.reports (id, org_id, session_id) values (coalesce(p_rep, gen_random_uuid()), v_org, v_sid)
    returning id into v_rep;
  if p_score is not null then
    perform pg_temp.w('trace_quality_worker', v_org);
    insert into quality.scores (id, org_id, session_id, test_version_id, score, section_scores, quality_cutoff,
        meets_cutoff, scoring_version, rubric_set_sha256, rubric_version_ids, grader_model_id, grader_adapter_version,
        computed_at)
      values (v_score, v_org, v_sid, pg_temp.id(p_tv), p_score,
        jsonb_build_array(jsonb_build_object('position', 1, 'weight', 100, 'score', p_score)), 40, p_score >= 40,
        'd1-scoring-v1', repeat('d', 64), '{}', 'mock-grader-v1', 'mock-1', coalesce(p_at, v_start) + interval '1 minute');
    insert into public.quality_cards (org_id, session_id, quality_score_id) values (v_org, v_sid, v_score)
      returning id into v_card;
    if p_attach then
      update public.reports set quality_card_id = v_card where id = v_rep;
    end if;
  end if;
  perform pg_temp.op();
  insert into pg_temp.ids values (p_key, v_sid), (p_key || '_rep', v_rep);
  return v_sid;
end
$f$;
select pg_temp.rs('a', 'rp', '2026-10-20 10:00:01.001+00', 90);
select pg_temp.rs('b', 'rp', '2026-10-20 10:00:05.000+00', 75);
select pg_temp.rs('c', 'rp', '2026-10-20 10:00:03.000+00', 75);
select pg_temp.rs('d', 'rp', '2026-10-20 10:00:04.000+00', 75);
select pg_temp.rs('e', 'rp', '2026-10-20 10:00:04.000+00', 75);
select pg_temp.rs('f', 'rp', '2026-10-20 10:00:02.000+00', 40);
select pg_temp.rs('g', 'rp', '2026-10-20 10:00:09.000+00', 39);
select pg_temp.rs('h', 'rp', '2026-10-20 10:00:00.500+00', 0);
select pg_temp.rs('p1', 'rp', '2026-10-20 10:00:08.000+00', null);
select pg_temp.rs('p2', 'rp', '2026-10-20 10:00:07.000+00', 55, false);
select pg_temp.rs('p3', 'rp', '2026-10-20 10:00:07.000+00', null);
select pg_temp.rs('p4', 'rp', '2026-10-20 10:00:06.002+00', null);
select pg_temp.rs('x', 'rp', null, null);
select pg_temp.rs('y', 'rq', '2026-10-20 10:00:10.000+00', 99);
select pg_temp.rs('z', 'rb', '2026-10-20 10:00:11.000+00', 98);
-- Fix round 1 (DB-5; rule 6): test rm of org A holds m1 and m2 in the same millisecond (different microseconds) and m3
-- one millisecond earlier, all score 60. D1 orders by Date.parse (milliseconds), so m1/m2 are a tie broken by report id.
select pg_temp.pooltv('rm', pg_temp.id('A'), pg_temp.id('A1'));
-- DB-5a: report ids are fixed here so the lower report id (m2) has the EARLIER microsecond; a mutant that orders by the
-- full-precision time (later first) then puts m1 first and fails the tie assertions every run, not by coincidence.
select pg_temp.rs('m1', 'rm', '2026-10-20 10:00:00.001700+00', 60, true, '00000000-0000-4000-8000-0000000000b2');
select pg_temp.rs('m2', 'rm', '2026-10-20 10:00:00.001200+00', 60, true, '00000000-0000-4000-8000-0000000000b1');
select pg_temp.rs('m3', 'rm', '2026-10-20 10:00:00.000900+00', 60);
insert into public.assignments (org_id, membership_id, scope, test_id, as_role)
  select m.org_id, m.id, 'test', pg_temp.id('rp_test'), 'reviewer'
  from public.memberships as m where m.org_id = pg_temp.id('A') and m.user_id = pg_temp.id('reviewer');
-- pure_owner (…030): org A owner only, no admin role (the rls_m1_members persona; synthetic).
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-000000000030', 'authenticated', 'authenticated', 'p-pure-owner@example.test');
insert into public.memberships (org_id, user_id, roles, display_name, status) values
  (pg_temp.id('A'), '00000000-0000-4000-8000-000000000030', '{org_owner}', 'Persona Pure Owner', 'active');
-- tie(k1, k2): the two reports of an exact tie in report id order (uuid order = its text order, as D1 compares).
create function pg_temp.tie(p_a text, p_b text) returns uuid[] language sql stable as $f$
  select case when pg_temp.id(p_a || '_rep') < pg_temp.id(p_b || '_rep')
    then array[pg_temp.id(p_a || '_rep'), pg_temp.id(p_b || '_rep')]
    else array[pg_temp.id(p_b || '_rep'), pg_temp.id(p_a || '_rep')] end
$f$;
-- expected(): every submitted rp report in D1's order.
create function pg_temp.expected() returns uuid[] language sql stable as $f$
  select array[pg_temp.id('a_rep'), pg_temp.id('b_rep')] || pg_temp.tie('d', 'e')
    || array[pg_temp.id('c_rep'), pg_temp.id('f_rep'), pg_temp.id('g_rep'), pg_temp.id('h_rep'), pg_temp.id('p1_rep')]
    || pg_temp.tie('p2', 'p3') || array[pg_temp.id('p4_rep')]
$f$;
-- cur(report key): the keyset cursor of that row as the api builds it from a returned row.
create function pg_temp.cur(p_key text) returns jsonb language sql stable as $f$
  select jsonb_build_object('score', r.score, 'submittedAt', s.submitted_at, 'reportId', r.id)
  from (select p.id, case when q.session_id = p.session_id then q.score::int end as score, p.session_id
        from public.reports as p left join public.quality_cards as q on q.org_id = p.org_id and q.id = p.quality_card_id
        where p.id = pg_temp.id(p_key || '_rep')) as r
  join public.sessions as s on s.id = r.session_id
$f$;
-- walk(test, limit): every page from the first, each cursor built from the previous page's last row; the report ids in
-- page order and the largest page seen. Runs as the caller (pg_temp functions are SECURITY INVOKER).
create function pg_temp.walk(p_test uuid, p_limit int) returns table (ids uuid[], pages int, biggest int)
language plpgsql as $f$
declare v_after jsonb; v_page record; v_n int; v_ids uuid[] := '{}'; v_pages int := 0; v_big int := 0;
begin
  loop
    v_n := 0;
    for v_page in select * from public.results_page(p_test, v_after, p_limit) loop
      v_n := v_n + 1;
      v_ids := v_ids || v_page.report_id;
      v_after := jsonb_build_object('score', v_page.score, 'submittedAt', v_page.submitted_at, 'reportId',
        v_page.report_id);
    end loop;
    v_pages := v_pages + 1;
    v_big := greatest(v_big, v_n);
    exit when v_n < p_limit or v_pages > 100;
  end loop;
  return query select v_ids, v_pages, v_big;
end
$f$;
-- walk_ms(test, limit): as walk, but each cursor's submittedAt is cut to the millisecond and written as the api's
-- Date.toISOString() would write it (a cursor built from the contract row, DB-5).
create function pg_temp.walk_ms(p_test uuid, p_limit int) returns uuid[]
language plpgsql as $f$
declare v_after jsonb; v_page record; v_n int; v_ids uuid[] := '{}'; v_pages int := 0;
begin
  loop
    v_n := 0;
    for v_page in select * from public.results_page(p_test, v_after, p_limit) loop
      v_n := v_n + 1;
      v_ids := v_ids || v_page.report_id;
      v_after := jsonb_build_object('score', v_page.score, 'submittedAt',
        to_char(v_page.submitted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'reportId', v_page.report_id);
    end loop;
    v_pages := v_pages + 1;
    exit when v_n < p_limit or v_pages > 100;
  end loop;
  return v_ids;
end
$f$;
-- page(test, after, limit): one page's report ids in the order the function returns them.
create function pg_temp.page(p_test uuid, p_after jsonb, p_limit int) returns uuid[] language sql as $f$
  select coalesce(array_agg(t.report_id order by t.n), '{}')
  from public.results_page(p_test, p_after, p_limit) with ordinality
    as t(report_id, candidate_label, submitted_at, score, meets_cutoff, n)
$f$;
grant execute on function pg_temp.tie(text, text), pg_temp.expected(), pg_temp.cur(text), pg_temp.walk(uuid, int),
  pg_temp.walk_ms(uuid, int), pg_temp.page(uuid, jsonb, int) to public;

-- ===== The function as built (R5-65 b) =====
select is((select p.prosecdef::text || '|' || p.provolatile::text || '|' || l.lanname::text || '|' || coalesce(array_to_string(p.proconfig, ','), '') from pg_catalog.pg_proc as p join pg_catalog.pg_language as l on l.oid = p.prolang where p.oid = 'public.results_page(uuid, jsonb, int)'::regprocedure), 'false|s|sql|search_path=""', 'R5-65 b: results_page is a SECURITY INVOKER SQL function (staff RLS applies) with search_path pinned');
select is((select proargnames::text from pg_catalog.pg_proc where oid = 'public.results_page(uuid, jsonb, int)'::regprocedure), '{p_test,p_after,p_limit,report_id,candidate_label,submitted_at,score,meets_cutoff}', 'R5-44: it returns the report id, the candidate label, the submit time, the score and meets_cutoff only');
select is((select count(*)::int from unnest(array['anon', 'service_role', 'trace_candidate', 'trace_candidate_gateway', 'trace_api', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_authoring_worker', 'trace_admin_worker', 'trace_messaging_worker']) as r where has_function_privilege(r, 'public.results_page(uuid, jsonb, int)', 'EXECUTE')), 0, 'R5-65 b: no role but authenticated may execute it (anon, service_role, candidate and worker roles refused)');
select is(has_function_privilege('authenticated', 'public.results_page(uuid, jsonb, int)', 'EXECUTE'), true, 'R5-65 b: authenticated may execute it');
select is((select prosrc ~* 'integrity|band|flag|signal' from pg_catalog.pg_proc where oid = 'public.results_page(uuid, jsonb, int)'::regprocedure), false, 'rule 1: the body names no integrity table, band, flag or signal (quality only)');
select is((select prosrc ~* 'public\.quality_cards' and prosrc !~* 'quality\.' from pg_catalog.pg_proc where oid = 'public.results_page(uuid, jsonb, int)'::regprocedure), true, 'rule 1: the score comes from the public quality card, never the quality schema');
select is((select prosrc ~ 'r\.org_id = \(select t\.org_id from public\.tests as t where t\.id = p_test\)' from pg_catalog.pg_proc where oid = 'public.results_page(uuid, jsonb, int)'::regprocedure), true, 'DB-2: the body pins reports to the test''s own org');
select is((select count(*)::int from pg_catalog.pg_proc as p, regexp_matches(p.prosrc, '\mas t\M', 'g') where p.oid = 'public.results_page(uuid, jsonb, int)'::regprocedure), 1, 'DB-2a: the alias t names only public.tests (the millisecond column has its own alias)');

-- ===== Score-first order, quality only (R5-44, R5-64 g; rule 6) =====
select pg_temp.u('owner');
select is(pg_temp.page(pg_temp.id('rp_test'), null, 200), pg_temp.expected(), 'R5-44: the owner sees every submitted report of the test in D1''s order (score desc, pending last, newest submit, report id)');
select is((select string_agg(coalesce(score::text, '-') || ':' || coalesce(meets_cutoff::text, '-'), ',' order by n) from public.results_page(pg_temp.id('rp_test'), null, 200) with ordinality as t(report_id, candidate_label, submitted_at, score, meets_cutoff, n)), '90:true,75:true,75:true,75:true,75:true,40:true,39:false,0:false,-:-,-:-,-:-,-:-', 'R5-44: scores with meets_cutoff; pending rows carry neither');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200) as r join public.invitations as i on i.candidate_label = r.candidate_label join public.sessions as s on s.invitation_id = i.id and s.submitted_at = r.submitted_at join public.reports as p on p.session_id = s.id and p.id = r.report_id), 12, 'R5-44: each row carries its own invitation''s label and its own session''s submit time');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200) where report_id in (pg_temp.id('x_rep'), pg_temp.id('y_rep'), pg_temp.id('z_rep'))), 0, 'R5-44: an in-progress session, another test''s report and another org''s report are never listed');
select is((select score is null and meets_cutoff is null from public.results_page(pg_temp.id('rp_test'), null, 200) where report_id = pg_temp.id('p2_rep')), true, 'D1 resultRows: a card the report does not point at is pending (the join is the report''s quality_card_id)');
select is(pg_temp.page(pg_temp.id('rp_test'), null, 3), (pg_temp.expected())[1:3], 'R5-44: the first page is the top of the order, never the newest rows');

-- ===== Keyset pages (R5-44): every row once, in order, the null-score segment included =====
select is((select ids from pg_temp.walk(pg_temp.id('rp_test'), 1)), pg_temp.expected(), 'R5-44: pages of 1 return every row once in order');
select is((select ids from pg_temp.walk(pg_temp.id('rp_test'), 2)), pg_temp.expected(), 'R5-44: pages of 2 return every row once in order (a page boundary inside the d/e tie)');
select is((select ids from pg_temp.walk(pg_temp.id('rp_test'), 5)), pg_temp.expected(), 'R5-44: pages of 5 return every row once in order (a boundary at the score/pending edge)');
select is((select pages || '|' || biggest from pg_temp.walk(pg_temp.id('rp_test'), 5)), '3|5', 'R5-44: no page holds more than the limit');
select is(pg_temp.page(pg_temp.id('rp_test'), pg_temp.cur('h'), 200), (pg_temp.expected())[9:12], 'R5-44: after the last scored row come the pending rows, newest first');
select is(pg_temp.page(pg_temp.id('rp_test'), jsonb_build_object('score', null, 'submittedAt', (select submitted_at from public.sessions where id = pg_temp.id('p2')), 'reportId', (pg_temp.tie('p2', 'p3'))[1]), 200), array[(pg_temp.tie('p2', 'p3'))[2], pg_temp.id('p4_rep')], 'R5-44: inside the pending segment the cursor continues by submit time, then report id');
select is(pg_temp.page(pg_temp.id('rp_test'), jsonb_build_object('score', 75, 'submittedAt', (select submitted_at from public.sessions where id = pg_temp.id('d')), 'reportId', (pg_temp.tie('d', 'e'))[1]), 2), array[(pg_temp.tie('d', 'e'))[2], pg_temp.id('c_rep')], 'R5-44: inside a score tie the cursor continues by submit time, then report id');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), pg_temp.cur('p4'), 200)), 0, 'R5-44: after the last row the page is empty');
select is(pg_temp.page(pg_temp.id('rm_test'), null, 200), pg_temp.tie('m1', 'm2') || pg_temp.id('m3_rep'), 'DB-5: rows in the same millisecond tie as in D1 (Date.parse) and are ordered by report id, whatever their microseconds');
select is(pg_temp.walk_ms(pg_temp.id('rm_test'), 1), pg_temp.tie('m1', 'm2') || pg_temp.id('m3_rep'), 'DB-5, rule 6: pages of 1 with a cursor cut to the millisecond return every row once in order (none skipped)');
select is((select ids from pg_temp.walk(pg_temp.id('rm_test'), 1)), pg_temp.tie('m1', 'm2') || pg_temp.id('m3_rep'), 'DB-5: pages of 1 with the function''s full-precision cursor return the same rows in the same order');
select is(pg_temp.walk_ms(pg_temp.id('rp_test'), 2), pg_temp.expected(), 'DB-5: the millisecond cursor walks the main fixture the same way');

-- ===== p_limit and cursor bounds (R5-31: pages of at most 200) =====
select matches(pg_temp.try(format($$select * from public.results_page(%L, null, 0)$$, pg_temp.id('rp_test'))), '^22P02 .*TRACE_BAD_INPUT: p_limit', 'p_limit 0 is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, null, 201)$$, pg_temp.id('rp_test'))), '^22P02 .*TRACE_BAD_INPUT: p_limit', 'p_limit 201 is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, null, null)$$, pg_temp.id('rp_test'))), '^22P02 .*TRACE_BAD_INPUT: p_limit', 'a null p_limit is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, null, -1)$$, pg_temp.id('rp_test'))), '^22P02 .*TRACE_BAD_INPUT: p_limit', 'a negative p_limit is refused');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 1)) || '|' || (select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), '1|12', 'p_limit 1 and 200 are accepted');
select matches(pg_temp.try(format($$select * from public.results_page(%L, '[]', 10)$$, pg_temp.id('rp_test'))), '^22P02 .*TRACE_BAD_INPUT: p_after', 'a cursor that is not an object is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, '{"score": 1}', 10)$$, pg_temp.id('rp_test'))), '^22P02 .*TRACE_BAD_INPUT: p_after', 'a cursor missing keys is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"band": "clear"}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'a cursor with an extra key is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"score": "90"}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'a string score is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"score": 72.5}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'a fractional score is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"score": 101}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'a score above 100 is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"submittedAt": "now"}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'a submit time that is not an ISO timestamp with offset is refused');
-- Fix round 1 (DB-4, SEC-W2L-3, W2L-2): a shape-valid submit time that is not a real timestamp is refused as a bad cursor
-- (22P02 TRACE_BAD_INPUT), never as the cast's 22007/22008.
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"submittedAt": "2026-13-45T25:00:00Z"}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'DB-4: an impossible month, day and hour is refused as a bad cursor');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"submittedAt": "2026-13-01T00:00:00Z"}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'SEC-W2L-3: month 13 is refused as a bad cursor');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"submittedAt": "2026-01-01T00:00:00+99:99"}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'SEC-W2L-3: an offset of +99:99 is refused as a bad cursor');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"submittedAt": "2026-02-30T00:00:00Z"}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'W2L-2: 30 February is refused as a bad cursor');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"submittedAt": null}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'a null submit time is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rp_test'), pg_temp.cur('a') || '{"reportId": "x"}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'a report id that is not a uuid is refused');
select matches(pg_temp.try(format($$select * from public.results_page(%L, %L, 10)$$, pg_temp.id('rq_test'), pg_temp.cur('a') || '{"reportId": "x"}')), '^22P02 .*TRACE_BAD_INPUT: p_after', 'a bad cursor is refused even when the page would be empty');

-- ===== Staff RLS applies (INVOKER): allowed and denied per role, cross-org, workspace fence =====
select pg_temp.u('admin');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 12, 'admin of org A sees the rows');
select pg_temp.u('recruiter');
select is(pg_temp.page(pg_temp.id('rp_test'), null, 200), pg_temp.expected(), 'an org-wide recruiter (aal1 + OTP) sees the rows in the same order');
select pg_temp.u('reviewer');
select is((select ids from pg_temp.walk(pg_temp.id('rp_test'), 4)), pg_temp.expected(), 'a reviewer assigned to the test sees the rows (reviewer policies) and pages them');
select is((select count(*)::int from public.results_page(pg_temp.id('rq_test'), null, 200)), 0, 'a reviewer sees nothing of a test not assigned to them');
select pg_temp.u('ws_reviewer');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 0, 'an unassigned reviewer fenced to another workspace sees nothing');
select pg_temp.u('ws_recruiter');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 0, 'a recruiter fenced to workspace A2 sees nothing of an A1 test');
select pg_temp.u('hm');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 0, 'a hiring manager sees nothing (no report policy)');
select pg_temp.u('outsider');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 0, 'a user with no membership sees nothing');
-- DB-2 (fix round 1): the org pin is checked in the body above, not through a plan (plans move with statistics); a
-- member of another org with every staff role there still reads none of the test's rows.
select pg_temp.u('lib_author');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 0, 'DB-2: a non-member of the test''s org (owner, admin and recruiter of the library org, aal2) sees nothing');
-- Fix round 1 (DB-6): the aal/amr gate of private.membership_counts_for applies through the INVOKER function (owner,
-- admin and reviewer need aal2; a recruiter at aal1 needs OTP or magic link and no password), the library org's
-- reviewer is not a member of org A, and an owner with no admin role reads the rows like the owner.
select pg_temp.u('admin_aal1');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 0, 'DB-6: an org-wide admin at aal1 (OTP, no second factor) sees nothing');
select pg_temp.u('recruiter_pw');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 0, 'DB-6: an org-wide recruiter signed in with a password (aal1) sees nothing');
select pg_temp.u('reviewer_aal1');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 0, 'DB-6: the reviewer assigned to the test sees nothing at aal1');
select pg_temp.u('lib_expert');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 0, 'DB-6: a reviewer of the library org sees nothing of org A''s test');
select pg_temp.u('pure_owner');
select is(pg_temp.page(pg_temp.id('rp_test'), null, 200), pg_temp.expected(), 'DB-6: an owner with no admin role (org_owner only, aal2) sees the rows in the same order');
select is((select count(*)::int from public.results_page(pg_temp.id('rb_test'), null, 200)), 0, 'DB-6: that owner sees nothing of org B''s test');
select pg_temp.u('b_admin');
select is((select count(*)::int from public.results_page(pg_temp.id('rp_test'), null, 200)), 0, 'cross-org: org B''s admin sees nothing of org A''s test');
select is((select array_agg(report_id) from public.results_page(pg_temp.id('rb_test'), null, 200)), array[pg_temp.id('z_rep')], 'org B''s admin sees its own test''s row');
select pg_temp.u('owner');
select is((select count(*)::int from public.results_page(pg_temp.id('rb_test'), null, 200)), 0, 'cross-org: org A''s owner sees nothing of org B''s test');
select pg_temp.op();
set local role trace_candidate;
select matches(pg_temp.try(format($$select * from public.results_page(%L, null, 10)$$, pg_temp.id('rp_test'))), '^42501 permission denied', 'rule 5: trace_candidate cannot call results_page');
reset role;
set local role anon;
select matches(pg_temp.try(format($$select * from public.results_page(%L, null, 10)$$, pg_temp.id('rp_test'))), '^42501 permission denied', 'anon cannot call results_page');
reset role;
select pg_temp.api(pg_temp.id('A'));
select matches(pg_temp.try(format($$select * from public.results_page(%L, null, 10)$$, pg_temp.id('rp_test'))), '^42501 permission denied', 'trace_api cannot call results_page (the api reads it as the signed-in staff user)');
select pg_temp.op();
