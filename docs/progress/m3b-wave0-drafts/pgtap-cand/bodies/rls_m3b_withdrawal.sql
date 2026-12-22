-- rls_m3b_withdrawal (spec specs/m3b-candidate-experience.md §12 row rls_m3b_withdrawal; B-27, W0-3; §3.6; §5.2 consents, invitations, withdrawal_requests; I-M3b-1, I-M3b-8; AT-M3b-23, AT-M3b-36). Synthetic data.
select pg_temp.pooltv('ta', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.pooltv('tb', pg_temp.id('B'), pg_temp.id('BW'));
select pg_temp.pin2(true);
select pg_temp.pooltv('t2', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.pin2(false);
select pg_temp.cready('l' || n, 'ta') from generate_series(1, 6) as n;
select pg_temp.cready('n1', 'ta', false);
select pg_temp.cready('b1', 'tb');
select pg_temp.started('s' || n, 'ta') from generate_series(1, 7) as n;
select pg_temp.drive('ds', 'ta', 'scheduled');
select pg_temp.slot('s_near', 'ds', 0.5, 1);
update public.drives set status = 'scheduled' where id = pg_temp.id('ds');
select pg_temp.cand('c1', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.dinv('d1', 'ds', 's_near', 'c1');
select pg_temp.agree('d1');

-- ===== The granted consent (W0-3, SEC-8, DB-3) =====
select is((select string_agg(distinct concat_ws('|', c.renderer, c.org_policies_version, c.language), ' ') from public.consents as c where c.org_id = pg_temp.id('A')), 'notice-v1|1|en', 'W0-3: every consent, by the candidate or by the api, records the renderer and the policy version');
select pg_temp.cready('e1', 'ta', false);
select is((select string_agg(distinct pg_temp.d('e1', pg_temp.csql('e1', o)), ' ; ') from unnest(array['{"org_policies_version": 1}', '{"renderer": "notice-v1"}']::jsonb[]) as o), '42501 TRACE_GUARD: the policy version and the renderer are set by the database', 'W0-3: a caller that supplies either is refused');
select matches(pg_temp.c('e1', pg_temp.csql('e1', '{"renderer": "notice-v1"}')), '^42501 permission denied', 'W0-3: and holds no grant on them');
select is(pg_temp.c('e1', pg_temp.csql('e1', '{"language": "hi"}')), '23514 TRACE_GUARD: the consent is in the language of its notice', 'DB-3: v1 is English only');
select is(pg_temp.c('e1', pg_temp.csql('e1', jsonb_build_object('notice_version_id', (select id from public.notice_versions where org_id = pg_temp.id('A') and version = 2 and language = 'en')))), '42501 TRACE_GUARD: consent uses the pinned notice of the test version', 'DB-3: not another version than the pinned one');
select pg_temp.cready(k, 't2', false) from unnest(array['h1', 'h2', 'h3']) as k;
select is(pg_temp.c('h1', pg_temp.csql('h1')), '42501 TRACE_GUARD: the notice needs a grievance contact', 'E25: no consent to notice v2 while the org has no grievance contact');
update public.org_policies set grievance_contact = 'grievance@example.test' where org_id = pg_temp.id('A');
select is(pg_temp.c('h1', pg_temp.csql('h1')) || ' ' || pg_temp.c('h2', pg_temp.csql('h2', pg_temp.notice('h2', 'hi'))), 'OK 1 OK 1', 'DB-3: notice v2 in English, and in Hindi');
select is((select string_agg(concat_ws('|', c.language, c.renderer, c.org_policies_version), ' ' order by c.language) from public.consents as c where c.invitation_id in (pg_temp.id('h1'), pg_temp.id('h2'))), 'en|notice-v2|2 hi|notice-v2|2', 'SEC-8: with the policy version it was rendered from');
select is(pg_temp.c('h3', pg_temp.csql('h3', pg_temp.notice('h3', 'hi') || '{"language": "en"}')) || ' ; ' || pg_temp.c('h3', pg_temp.csql('h3', pg_temp.notice('h3', 'en') || '{"language": "hi"}')), '23514 TRACE_GUARD: the consent is in the language of its notice ; 23514 TRACE_GUARD: the consent is in the language of its notice', 'DB-3: the language is the notice''s');
select matches(pg_temp.try('update public.org_policy_versions set version = 7'), '^42501', 'SEC-8: the version a consent names is never rewritten');

-- ===== Boundary =====
select is(pg_temp.policies('public.withdrawal_requests') || ' ' || (select relrowsecurity from pg_catalog.pg_class where oid = 'public.withdrawal_requests'::regclass), 'withdrawal_requests_insert_candidate:a:trace_candidate withdrawal_requests_insert_worker:a:trace_worker withdrawal_requests_select_candidate:r:trace_candidate withdrawal_requests_select_staff:r:authenticated withdrawal_requests_select_worker:r:trace_worker true', 'RLS on, one policy per role and operation');
select is((select string_agg(r || ' ' || pg_temp.privs('public.withdrawal_requests', r), ' / ' order by r) from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker', 'trace_candidate', 'trace_candidate_gateway', 'trace_authoring_worker', 'trace_admin_worker']) as r), 'authenticated SELECT(id,invitation_id,org_id,requested_at,stage,status,workspace_id) / trace_candidate INSERT(id,invitation_id,org_id) SELECT(id,invitation_id,org_id,requested_at,stage,status) / trace_worker INSERT(id,invitation_id,org_id,requested_at) SELECT(id,invitation_id,org_id,requested_at,stage,status)', 'grants: nobody names the stage, and nobody updates or deletes');
select is((select string_agg(tgname || ':' || tgenabled::text, ' ' order by tgname) from pg_catalog.pg_trigger where not tgisinternal and tgrelid = 'public.withdrawal_requests'::regclass), 'withdrawal_requests_apply:A withdrawal_requests_guard:A withdrawal_requests_no_truncate:A', 'triggers: ENABLE ALWAYS');
select is((select string_agg(a.attname, ',' order by a.attname) from pg_catalog.pg_attribute as a where a.attrelid = 'public.consents'::regclass and a.attnum > 0 and not a.attisdropped and has_column_privilege('trace_worker', a.attrelid, a.attnum, 'INSERT')), 'event,id,invitation_id,org_id', 'grants: the mirror may insert a withdrawal, never a hash, a notice or a language');

-- ===== Lobby stage (candidate, before the start) =====
select matches(pg_temp.c('l1', pg_temp.wcons('l1'), 'session'), '^42501', 'withdraw: not with a session token (the test ends in the SessionDO)');
select is((select string_agg(distinct pg_temp.d('l1', s, 'lobby', o), ' ; ' order by pg_temp.d('l1', s, 'lobby', o)) from unnest(array['{"typ": "session"}', '{"typ": null}', '{"typ": "x"}', '{"org_id": null}', '{"invitation_id": null}', '{"candidate_id": null}']::jsonb[]) as o cross join unnest(array[pg_temp.wcons('l1'), pg_temp.wreq('l1')]) as s), '42501 TRACE_GUARD: consent is outside the claims ; 42501 TRACE_GUARD: the invitation is outside the claims', 'withdraw: no other typ, no NULL or malformed claims');
select is(pg_temp.d('l2', pg_temp.wcons('l1')) || ' ; ' || pg_temp.d('b1', pg_temp.wreq('l1'), 'portal'), '42501 TRACE_GUARD: consent is outside the claims ; 42501 TRACE_GUARD: the invitation is outside the claims', 'withdraw: not for another candidate, nor across orgs');
select is(pg_temp.c('n1', pg_temp.wcons('n1')) || ' ; ' || pg_temp.c('n1', pg_temp.wreq('n1')), '23514 TRACE_GUARD: a withdrawal needs a granted consent ; 23514 TRACE_GUARD: a withdrawal needs a granted consent', 'I-M3b-8: there is nothing to withdraw before the consent');
select is((select string_agg(distinct pg_temp.d('l1', pg_temp.wcons('l1', o)), ' ; ') from unnest(array[jsonb_build_object('rendered_sha256', repeat('e', 64)), jsonb_build_object('notice_version_id', gen_random_uuid()), jsonb_build_object('ruleset_version_id', gen_random_uuid()), jsonb_build_object('test_version_id', gen_random_uuid()), '{"language": "en"}', '{"renderer": "notice-v1"}', '{"org_policies_version": 1}', jsonb_build_object('workspace_id', gen_random_uuid())]) as o), '42501 TRACE_GUARD: a withdrawal copies the consent it ends', 'I-M3b-8: every supplied copy is refused');
select is((select string_agg(distinct pg_temp.d('l1', pg_temp.wreq('l1', o)), ' ; ') from unnest(array['{"stage": "after_end"}', '{"requested_at": "2026-01-01"}', '{"status": "done"}', jsonb_build_object('session_id', gen_random_uuid()), jsonb_build_object('candidate_id', gen_random_uuid()), jsonb_build_object('workspace_id', gen_random_uuid())]::jsonb[]) as o), '42501 TRACE_GUARD: the stage, scope and state of a withdrawal are set by the database', '§3.6: the stage comes from the rows, never from the caller');
select is(pg_temp.c('l1', pg_temp.wcons('l1')) || ' ; ' || pg_temp.c('l1', pg_temp.wcons('l1'), 'portal') || ' ; ' || pg_temp.c('s3', pg_temp.wcons('s3'), 'portal'), '42501 TRACE_GUARD: the withdrawal is requested first ; 42501 TRACE_GUARD: the withdrawal is requested first ; 42501 TRACE_GUARD: the withdrawal is requested first', 'W0-24: a withdrawn consent without a request would stop nothing: refused, before and after the start');
select is(pg_temp.c('l1', pg_temp.wreq('l1')) || ' ' || pg_temp.c('l1', pg_temp.wcons('l1')), 'OK 1 OK 1', 'lobby: the candidate withdraws');
select is((select concat_ws('|', w.stage, w.status, w.requested_at = now(), w.session_id = i.session_id, w.candidate_id = i.candidate_id, w.workspace_id = i.workspace_id, i.status) from public.withdrawal_requests as w join public.invitations as i on i.id = w.invitation_id where i.id = pg_temp.id('l1')), 'lobby|recorded|t|t|t|t|withdrawn', 'lobby: the request, and the invitation is withdrawn');
select is((select concat_ws('|', w.notice_version_id = g.notice_version_id, w.ruleset_version_id = g.ruleset_version_id, w.test_version_id = g.test_version_id, w.rendered_sha256 = g.rendered_sha256, w.language = g.language, w.renderer = g.renderer, w.org_policies_version = g.org_policies_version, w.occurred_at = now()) from public.consents as w join public.consents as g on g.invitation_id = w.invitation_id and g.event = 'granted' where w.event = 'withdrawn' and w.invitation_id = pg_temp.id('l1')), 't|t|t|t|t|t|t|t', 'I-M3b-8: the withdrawn row copies the consent it ends');
select is(pg_temp.c('l1', pg_temp.wcons('l1')) || ' ' || pg_temp.c('l1', pg_temp.wreq('l1'), 'portal') || ' ' || pg_temp.c('l1', pg_temp.csql('l1')), 'OK 0 OK 0 OK 0', 'withdraw: a repeated call is a no-op, and no consent comes back');
select is((select string_agg(action || ':' || actor_kind || ':' || (candidate_id is not null), ' ' order by action) from public.audit_log where action in ('consent.withdrawn', 'withdrawal.recorded') and details ->> 'invitation_id' = pg_temp.id('l1')::text), 'consent.withdrawn:candidate:true withdrawal.recorded:candidate:true', 'audit: both, as the candidate');
select is((select string_agg(distinct pg_temp.d('l1', s), ' ; ') from unnest(array[format('update public.invitations set status = ''otp_verified'' where id = %L', pg_temp.id('l1')), format('update public.invitations set session_id = null where id = %L', pg_temp.id('l1'))]) as s) || ' ; ' || pg_temp.a('trace_api', format('update public.invitations set status = ''started'', started_at = now() where id = %L', pg_temp.id('l1'))) || ' ; ' || pg_temp.a('owner', format('update public.invitations set status = ''revoked'' where id = %L', pg_temp.id('l1'))), '42501 TRACE_GUARD: the invitation is in a terminal state ; 42501 TRACE_GUARD: the invitation is in a terminal state ; OK 0', 'I-M3b-1: withdrawn is terminal for the candidate, the api and the org');
select is(pg_temp.c('l1', pg_temp.decl('l1')) || ' ; ' || pg_temp.c('l1', pg_temp.xt('l1', 50, 'ask')), '42501 TRACE_GUARD: the invitation is not ready for this answer ; 42501 TRACE_GUARD: the invitation is not ready for this answer', 'withdraw: nothing else is declared afterwards');
insert into pg_temp.ids select 'l1_sid', session_id from public.invitations where id = pg_temp.id('l1');
insert into pg_temp.ids select 'l1_consent', id from public.consents where invitation_id = pg_temp.id('l1') and event = 'granted';
select is(pg_temp.sins('l1', '{"started_at": "2026-12-22 08:00:00+00", "server_deadline_at": "2026-12-22 08:30:00+00"}'), '42501 TRACE_GUARD: a withdrawn invitation takes no other session', 'withdraw: no session for a withdrawn invitation');
select is(pg_temp.c('l2', pg_temp.wreq('l2'), 'portal') || ' ' || pg_temp.opv(format('select stage || i.status from public.withdrawal_requests as w join public.invitations as i on i.id = w.invitation_id where i.id = %L', pg_temp.id('l2'))), 'OK 1 lobbywithdrawn', '§3.6: a status token on an invitation that never started is the lobby stage too');
-- l3: expired after the consent; l4: its link has ended but nothing marked it expired.
alter table public.invitations disable trigger invitations_guard;
update public.invitations set status = 'expired' where id = pg_temp.id('l3');
update public.invitations set created_at = now() - interval '9 days', expires_at = now() - interval '1 day' where id = pg_temp.id('l4');
alter table public.invitations enable always trigger invitations_guard;
select is(pg_temp.c('l3', pg_temp.wreq('l3'), 'portal') || ' ' || pg_temp.c('l3', pg_temp.wcons('l3'), 'portal') || ' ' || pg_temp.opv(format('select stage || i.status from public.withdrawal_requests as w join public.invitations as i on i.id = w.invitation_id where i.id = %L', pg_temp.id('l3'))), 'OK 1 OK 1 lobbyexpired', 'DPDP s.6: an expired invitation can still withdraw, and stays expired');
select is(pg_temp.c('l4', pg_temp.wreq('l4')) || ' ' || pg_temp.c('l4', pg_temp.wcons('l4')) || ' ' || pg_temp.opv(format('select status::text from public.invitations where id = %L', pg_temp.id('l4'))), 'OK 1 OK 1 withdrawn', 'DPDP s.6: no expiry or window limit');
select is(pg_temp.d('l5', format('update public.invitations set status = ''withdrawn'' where id = %L', pg_temp.id('l5'))) || ' ; ' || left(pg_temp.c('l5', 'update public.invitations set status = ''withdrawn'''), 23), '42501 TRACE_GUARD: the invitation is not ready for this answer ; 42501 permission denied', '§5.2: the status moves only behind a recorded request');
select is(pg_temp.dtry(format('update public.invitations set status = ''withdrawn'' where id = %L', pg_temp.id('l5'))) || ' ; ' || pg_temp.a('trace_api', format('update public.invitations set status = ''withdrawn'' where id = %L', pg_temp.id('l5'))) || ' ; ' || pg_temp.a('owner', format('update public.invitations set status = ''withdrawn'' where id = %L', pg_temp.id('l6'))) || ' ; ' || pg_temp.mw('l5', format('update public.invitations set status = ''withdrawn'' where id = %L', pg_temp.id('l5'))), '42501 TRACE_GUARD: this role cannot change an invitation ; 42501 TRACE_GUARD: the api cannot set this invitation status ; OK 0 ; 42501 TRACE_GUARD: the mirror may only set submitted', 'rule 2: no other role withdraws for the candidate');

-- The same person, the same test, without a drive: a withdrawn invitation does not count as the live one.
insert into public.invitations (org_id, test_id, test_version_id, contact_email, link_token_hash, adult_confirmed_by_inviter, expires_at)
  select org_id, test_id, test_version_id, contact_email, pg_temp.h('l-again'), true, now() + interval '1 day' from public.invitations where id = pg_temp.id('l1');
select is((select count(*) || '|' || count(*) filter (where status = 'withdrawn') from public.invitations where contact_email = (select contact_email from public.invitations where id = pg_temp.id('l1'))), '2|1', 'a person who withdrew may be invited to the test again');
select matches(pg_temp.a('op', format('insert into public.invitations (org_id, test_id, test_version_id, contact_email, link_token_hash, adult_confirmed_by_inviter, expires_at) select org_id, test_id, test_version_id, contact_email, pg_temp.h(''l-twice''), true, now() + interval ''1 day'' from public.invitations where id = %L', pg_temp.id('l1'))), '^23505', 'and still has one live invitation at most');

-- W0-27: revoked after the consent (v1 with a lobby token, v2 with a portal token) or before it (v3); v4 is blocked (rule 9).
select pg_temp.cready('v' || n, 'ta', n <> 3) from generate_series(1, 3) as n;
select pg_temp.d1inv('v4', 'ta');
select pg_temp.otp('v4');
select pg_temp.cage('v4', false);
alter table public.invitations disable trigger invitations_guard;
update public.invitations set status = 'revoked' where id in (pg_temp.id('v1'), pg_temp.id('v2'), pg_temp.id('v3'));
alter table public.invitations enable always trigger invitations_guard;
select is((select string_agg(distinct pg_temp.d('v1', s, t, o), ' ; ' order by pg_temp.d('v1', s, t, o)) from (values ('session', '{}'::jsonb), ('lobby', '{"typ": null}'), ('lobby', '{"typ": "x"}'), ('portal', '{"org_id": null}'), ('portal', '{"invitation_id": null}'), ('portal', '{"candidate_id": null}'), ('portal', '{"candidate_id": "x"}')) as x(t, o) cross join unnest(array[pg_temp.wcons('v1'), pg_temp.wreq('v1')]) as s), '42501 TRACE_GUARD: consent is outside the claims ; 42501 TRACE_GUARD: the invitation is outside the claims', 'W0-27: a revoked invitation is withdrawn under its own lobby or portal claims only');
select is(pg_temp.d('v2', pg_temp.wreq('v1'), 'portal') || ' ; ' || pg_temp.d('b1', pg_temp.wreq('v1'), 'portal'), '42501 TRACE_GUARD: the invitation is outside the claims ; 42501 TRACE_GUARD: the invitation is outside the claims', 'W0-27: not for another candidate, nor across orgs');
create function pg_temp.wst(p_key text) returns text language sql volatile as $f$
  select concat_ws('|', w.stage, w.status, i.status, (select count(*) from public.consents as c where c.invitation_id = i.id and c.event = 'withdrawn'))
  from public.withdrawal_requests as w join public.invitations as i on i.id = w.invitation_id where i.id = pg_temp.id(p_key)
$f$;
select is(pg_temp.c('v1', pg_temp.wreq('v1')) || ' ' || pg_temp.c('v1', pg_temp.wcons('v1')) || ' ' || pg_temp.wst('v1'), 'OK 1 OK 1 lobby|recorded|revoked|1', 'W0-27: with a lobby token: stage lobby, and the invitation stays revoked');
select is(pg_temp.c('v2', pg_temp.wreq('v2'), 'portal') || ' ' || pg_temp.c('v2', pg_temp.wcons('v2'), 'portal') || ' ' || pg_temp.wst('v2'), 'OK 1 OK 1 lobby|recorded|revoked|1', 'W0-27: and with a portal token');
select is((select string_agg(pg_temp.c(k, pg_temp.wreq(k), 'portal'), ' ; ') from unnest(array['v3', 'v4']) as k), '23514 TRACE_GUARD: a withdrawal needs a granted consent ; 23514 TRACE_GUARD: a withdrawal needs a granted consent', 'W0-27: there is nothing to withdraw without a consent, and never for a blocked invitation');

-- A drive invitation: its seat, its messages and a new invitation (DB-6, DB-22).
select is((select booked from public.slots where id = pg_temp.id('s_near')) || '|' || (select count(*) from public.outbound_messages where invitation_id = pg_temp.id('d1') and status = 'planned'), '1|1', 'drive: one seat taken, one message planned');
select pg_temp.ask('d1', 50);
select is(pg_temp.c('d1', pg_temp.wreq('d1')) || ' ' || pg_temp.c('d1', pg_temp.wcons('d1')), 'OK 1 OK 1', 'drive: the candidate withdraws');
select is((select booked from public.slots where id = pg_temp.id('s_near')) || '|' || (select string_agg(distinct status, ' ') from public.outbound_messages where invitation_id = pg_temp.id('d1')), '0|cancelled', 'DB-6: the seat is free again and nothing planned is sent');
select is(pg_temp.a('owner', format('update public.extra_time_requests set status = ''approved'' where id = %L', pg_temp.rid('d1'))) || ' ' || pg_temp.opv('select count(*)::text from public.outbound_messages where purpose = ''extra_time'''), 'OK 1 0', '§3.5: a decision about a withdrawn invitation sends no message');
select isnt(pg_temp.dinv('d2', 'ds', 's_near', 'c1'), null, 'DB-22: the same person may be invited to the drive again');
select pg_temp.agree('d2');
select pg_temp.ask('d2', 50);
select is(pg_temp.c('d2', pg_temp.wreq('d2')), 'OK 1', 'drive: withdrawn while a request is pending');
select pg_temp.older('d2', interval '48 hours');
update auth.users set email_confirmed_at = now();
select is(pg_temp.rem() || ' ' || pg_temp.opv(format('select (reminded_at is null)::text from public.extra_time_requests where id = %L', pg_temp.rid('d2'))) || ' ' || pg_temp.sla() || ' ' || split_part(pg_temp.xr('d2'), '|', 1) || ' ' || pg_temp.opv('select count(*)::text from public.outbound_messages where purpose = ''extra_time'''), 'none true 1 expired 0', '§3.5: no reminder for it; the job still closes it, without a message');

-- ===== In the test (the mirror) =====
select is(pg_temp.c('s1', pg_temp.wreq('s1')) || ' ; ' || pg_temp.mw('s1', pg_temp.wreq('s1')) || ' ; ' || pg_temp.mw('s1', pg_temp.wcons('s1')), '42501 TRACE_GUARD: no withdrawal at this stage ; 42501 TRACE_GUARD: no withdrawal at this stage ; 42501 TRACE_GUARD: the withdrawal is requested first', 'in_test: a lobby token cannot, nor the mirror without a session row');
select is(pg_temp.sins('s1') || ' ' || pg_temp.mw('s1', pg_temp.wreq('s1')) || ' ; ' || pg_temp.mw('s1', pg_temp.wcons('s1')), 'OK 1 42501 TRACE_GUARD: no withdrawal at this stage ; 42501 TRACE_GUARD: the withdrawal is requested first', 'in_test: nor while the session runs');
select is(pg_temp.mw('s1', format('update public.invitations set status = ''withdrawn'' where id = %L', pg_temp.id('s1'))), '42501 TRACE_GUARD: the mirror may only set submitted', 'in_test: nor close the invitation');
select is(pg_temp.wd('s1') || ' ' || pg_temp.mw('s1', pg_temp.wcons('s1')), 'OK 1 42501 TRACE_GUARD: the withdrawal is requested first', 'W0-24: the mirror too, also when the session row is withdrawn');
select is(pg_temp.mw('s1', format('update public.invitations set status = ''withdrawn'' where id = %L', pg_temp.id('s1'))) || ' ' || pg_temp.mw('s1', pg_temp.wreq('s1')) || ' ' || pg_temp.mw('s1', pg_temp.wcons('s1')), 'OK 1 OK 1 OK 1', 'in_test: with the withdrawn session row the mirror records all three');
select is((select concat_ws('|', w.stage, i.status, w.requested_at = s.withdrawn_at, w.session_id = s.id) from public.withdrawal_requests as w join public.invitations as i on i.id = w.invitation_id join public.sessions as s on s.invitation_id = i.id where i.id = pg_temp.id('s1')), 'in_test|withdrawn|t|t', 'in_test: the stage and the DO''s time come from the session row');
select is(pg_temp.mw('s1', pg_temp.wcons('s1')) || ' ' || pg_temp.mw('s1', pg_temp.wreq('s1') || ' on conflict do nothing') || ' ' || pg_temp.mw('s1', pg_temp.wreq('s1') || ' on conflict (org_id, invitation_id) do nothing'), 'OK 0 OK 0 OK 0', 'in_test: a replayed mirror is a no-op');
select is(pg_temp.mw('s2', format('insert into public.consents (org_id, invitation_id, event) values (%L, %L, ''granted'')', pg_temp.id('A'), pg_temp.id('s2'))) || ' ; ' || pg_temp.mw('b1', pg_temp.wcons('s1')), '42501 TRACE_GUARD: the mirror records only a withdrawal in its org ; 42501 TRACE_GUARD: the mirror records only a withdrawal in its org', 'in_test: the mirror grants nothing, and only in its org');
select is(pg_temp.mw('b1', pg_temp.wreq('s2')), '42501 TRACE_GUARD: not the job org', 'in_test: a request only in its org');
-- s7: sessionStarted never reached Postgres, so the invitation is still otp_verified (DB2-7).
alter table public.invitations disable trigger invitations_guard;
update public.invitations set status = 'otp_verified' where id = pg_temp.id('s7');
alter table public.invitations enable always trigger invitations_guard;
select is(pg_temp.sins('s7') || ' ' || pg_temp.wd('s7') || ' ' || pg_temp.mw('s7', format('update public.invitations set status = ''withdrawn'' where id = %L', pg_temp.id('s7'))), 'OK 1 OK 1 OK 1', 'DB2-7: also from otp_verified, when the start was lost');

-- ===== After the end =====
select is(pg_temp.sins('s3', '{"state": "submitted", "submit_kind": "candidate", "submitted_at": "2026-10-14 10:20:00+00"}') || ' ' || pg_temp.sins('s4', '{"state": "suspended_awaiting_reschedule", "suspended_at": "2026-10-14 10:20:00+00"}') || ' ' || pg_temp.sins('s5') || ' ' || pg_temp.sins('s6', '{"state": "auto_submitted", "submit_kind": "deadline", "submitted_at": "2026-10-14 10:30:00+00"}') || ' ' || pg_temp.mw('s3', format('update public.invitations set status = ''submitted'' where id = %L', pg_temp.id('s3'))), 'OK 1 OK 1 OK 1 OK 1 OK 1', 'after_end fixtures: submitted, suspended, still settling, submitted at the deadline');
select is((select string_agg(pg_temp.c(k, pg_temp.wreq(k)), ' ; ') from unnest(array['s3', 's4', 's5']) as k), '42501 TRACE_GUARD: no withdrawal at this stage ; 42501 TRACE_GUARD: no withdrawal at this stage ; 42501 TRACE_GUARD: no withdrawal at this stage', 'after_end: not with a lobby token');
select is((select string_agg(pg_temp.c(k, pg_temp.wreq(k), 'portal') || pg_temp.c(k, pg_temp.wcons(k), 'portal'), ' ') from unnest(array['s3', 's4', 's5']) as k), 'OK 1OK 1 OK 1OK 1 OK 1OK 1', 'after_end: with a portal token, also while Postgres still shows the session in progress');
select is((select string_agg(concat_ws('|', w.stage, i.status, s.state), ' ' order by s.state) from public.withdrawal_requests as w join public.invitations as i on i.id = w.invitation_id join public.sessions as s on s.invitation_id = i.id where i.id in (pg_temp.id('s3'), pg_temp.id('s4'), pg_temp.id('s5'))), 'after_end|started|in_progress after_end|submitted|submitted after_end|started|suspended_awaiting_reschedule', '§3.6: neither the invitation nor the session changes: the request is the marker');
select is(pg_temp.mw('s6', pg_temp.wcons('s6')) || ' ; ' || pg_temp.mw('s6', pg_temp.wreq('s6', '{"requested_at": "2026-10-14 10:31:00+00"}')) || ' ' || pg_temp.mw('s6', pg_temp.wcons('s6')), '42501 TRACE_GUARD: the withdrawal is requested first ; OK 1 OK 1', 'SR3-3: from the final mirror: the request first, then the consent');
select is((select stage || '|' || (requested_at = '2026-10-14 10:31:00+00') from public.withdrawal_requests where invitation_id = pg_temp.id('s6')), 'after_end|true', 'after_end: with the DO''s time');
select is(pg_temp.mw('s2', pg_temp.wreq('s2')), '42501 TRACE_GUARD: no withdrawal at this stage', 'after_end: not without a session row');
select is(pg_temp.c('s2', pg_temp.wreq('s2', '{}'), 'portal') || ' ' || pg_temp.opv(format('select stage from public.withdrawal_requests where invitation_id = %L', pg_temp.id('s2'))), 'OK 1 after_end', 'after_end: started_at is enough when the mirror has not arrived');

-- ===== Reads and every other write =====
select is(pg_temp.each(array['owner', 'admin', 'recruiter', 'ws_recruiter', 'reviewer', 'hm', 'cv', 'staff', 'outsider', 'b_admin', 'admin_aal1', 'trace_api', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker', 'trace_candidate', 'service_role', 'anon'], 'select invitation_id, stage, status, requested_at from public.withdrawal_requests'), 'owner:OK 14 admin:OK 14 recruiter:OK 14 ws_recruiter:OK 0 reviewer:OK 0 hm:OK 0 cv:OK 0 staff:OK 0 outsider:OK 0 b_admin:OK 0 admin_aal1:OK 0 trace_api:denied trace_quality_worker:denied trace_integrity_worker:denied trace_messaging_worker:denied trace_candidate:OK 0 service_role:denied anon:denied', 'S: owners, admins and recruiters of the workspace');
select is((select string_agg(pg_temp.c('l1', 'select id, org_id, invitation_id, stage, status, requested_at from public.withdrawal_requests', t), ' ') from unnest(array['lobby', 'session', 'portal']) as t) || ' ' || pg_temp.c('l5', 'select id from public.withdrawal_requests') || ' ' || pg_temp.c('l1', 'select id from public.withdrawal_requests', 'lobby', '{"typ": null}') || ' ' || pg_temp.c('l1', 'select id from public.withdrawal_requests', 'lobby', '{"org_id": "x"}'), 'OK 1 OK 1 OK 1 OK 0 OK 0 OK 0', 'S: the candidate reads its own');
select is(pg_temp.a('trace_worker', 'select id from public.withdrawal_requests') || ' ' || pg_temp.mw('b1', 'select id from public.withdrawal_requests'), 'OK 14 OK 0', 'S: the mirror, its own org''s');
select is(pg_temp.each(array['owner', 'recruiter', 'trace_api', 'service_role'], pg_temp.wreq('l5')) || ' ' || pg_temp.each(array['owner', 'trace_candidate', 'trace_worker'], 'update public.withdrawal_requests set status = ''done''') || ' ' || pg_temp.each(array['owner', 'trace_candidate', 'trace_worker'], 'delete from public.withdrawal_requests'), 'owner:denied recruiter:denied trace_api:denied service_role:denied owner:denied trace_candidate:denied trace_worker:denied owner:denied trace_candidate:denied trace_worker:denied', 'I, U, D: nobody else');
select is((select string_agg(distinct pg_temp.a('op', s), ' ; ' order by pg_temp.a('op', s)) from unnest(array[pg_temp.wreq('l5'), 'update public.withdrawal_requests set status = ''done''', 'delete from public.withdrawal_requests', 'truncate public.withdrawal_requests']) as s), '42501 TRACE_GUARD: a withdrawal is recorded once and kept ; 42501 TRACE_GUARD: only the candidate withdraws', 'I, U, D: nor the operator');
select is((select string_agg(distinct left(pg_temp.a(w, pg_temp.wcons('l5')), 23), ' ; ' order by left(pg_temp.a(w, pg_temp.wcons('l5')), 23)) from unnest(array['owner', 'service_role', 'trace_api', 'trace_quality_worker', 'op']) as w), '42501 permission denied ; 42501 TRACE_GUARD: cons', 'consents: nobody else records a withdrawal (trace_api has no INSERT since B-30)');

-- ===== A withdrawal stops messages and reminders at every stage (W0-24) =====
-- dz: a drive with a slot in 48 hours, so each invitation has an invite and two reminders planned. w1: the start was lost, its
-- session is submitted while the invitation still says otp_verified; w2 expired; w3 revoked; w4 withdraws in the test, through
-- the mirror; w5 submitted.
select pg_temp.drive('dz', 'ta', 'scheduled');
select pg_temp.slot('sz', 'dz', 48, 9);
update public.drives set status = 'scheduled' where id = pg_temp.id('dz');
select pg_temp.cand('cz' || n, pg_temp.id('A'), pg_temp.id('A1')) from generate_series(1, 5) as n;
select pg_temp.dinv('w' || n, 'dz', 'sz', 'cz' || n) from generate_series(1, 5) as n;
select pg_temp.agree('w' || n) from generate_series(1, 5) as n;
select pg_temp.ask('w' || n, 50) from generate_series(1, 3) as n;
insert into pg_temp.ids select 'w' || n || '_sid', i.session_id from generate_series(1, 5) as n join public.invitations as i on i.id = pg_temp.id('w' || n);
insert into pg_temp.ids select 'w' || n || '_consent', c.id from generate_series(1, 5) as n join public.consents as c on c.invitation_id = pg_temp.id('w' || n);
-- planned(key): how many messages are still planned for the invitation.
create function pg_temp.planned(p_key text) returns text language sql volatile as $f$
  select count(*)::text from public.outbound_messages as m where m.invitation_id = pg_temp.id(p_key) and m.status = 'planned'
$f$;
select is((select string_agg(pg_temp.planned('w' || n), ' ') from generate_series(1, 5) as n), '3 3 3 3 3', 'fixture: an invite and two reminders planned for each');
select is(pg_temp.sins('w1', '{"started_at": "2026-10-14 10:00:00+00", "server_deadline_at": "2026-10-14 10:30:00+00", "state": "submitted", "submit_kind": "candidate", "submitted_at": "2026-10-14 10:20:00+00"}'), 'OK 1', 'fixture: w1 has a submitted session');
select is(pg_temp.c('w1', pg_temp.wreq('w1'), 'portal') || ' ' || pg_temp.planned('w1') || ' ' || pg_temp.opv(format('select w.stage || ''|'' || i.status from public.withdrawal_requests as w join public.invitations as i on i.id = w.invitation_id where i.id = %L', pg_temp.id('w1'))), 'OK 1 0 after_end|otp_verified', 'W0-24: after the end, when the start was lost: nothing stays planned, although the invitation looks open');
alter table public.invitations disable trigger invitations_guard;
update public.invitations set reminders_stale = true where id = pg_temp.id('w1');
alter table public.invitations enable always trigger invitations_guard;
select is(pg_temp.av('trace_messaging_worker', 'select private.replan_stale_reminders(10)::text') || ' ' || pg_temp.planned('w1'), '1 0', 'W0-24: the re-plan after a drive change plans nothing for them');
select private.plan_one(i, 'extra_time', gen_random_uuid()::text), private.plan_one(i, 'invite', '7'), private.plan_reminders(i) from public.invitations as i where i.id = pg_temp.id('w1');
select is(pg_temp.planned('w1'), '0', 'W0-24: nor does any other plan');
select is(pg_temp.a('owner', format('update public.extra_time_requests set status = ''denied'' where id = %L', pg_temp.rid('w1'))) || ' ' || pg_temp.planned('w1'), 'OK 1 0', 'W0-24: nor a decision about the request');
-- w2: its reminder was already claimed once when the invitation expired and the candidate withdrew.
select pg_temp.older('w2', interval '25 hours');
select isnt(pg_temp.rem(), 'none', 'fixture: staff are reminded of w2');
update private.extra_time_reminder_sends set available_at = now() where request_id = pg_temp.rid('w2');
alter table public.invitations disable trigger invitations_guard;
update public.invitations set status = 'expired' where id = pg_temp.id('w2');
alter table public.invitations enable always trigger invitations_guard;
select is(pg_temp.c('w2', pg_temp.wreq('w2'), 'portal') || ' ' || pg_temp.rem() || ' ' || pg_temp.opv(format('select bool_and(closed_at is not null)::text from private.extra_time_reminder_sends where request_id = %L', pg_temp.rid('w2'))), 'OK 1 none true', 'W0-24: an expired invitation that withdrew: the open reminders are closed unsent');
-- w3: revoked by the org while the request was pending.
select pg_temp.older('w3', interval '25 hours');
alter table public.invitations disable trigger invitations_guard;
update public.invitations set status = 'revoked' where id = pg_temp.id('w3');
alter table public.invitations enable always trigger invitations_guard;
select is(pg_temp.rem() || ' ' || pg_temp.opv(format('select (reminded_at is null)::text from public.extra_time_requests where id = %L', pg_temp.rid('w3'))), 'none true', 'W0-24: nobody is reminded of a revoked invitation');
insert into private.extra_time_reminder_sends (org_id, request_id, user_id) values (pg_temp.id('A'), pg_temp.rid('w3'), pg_temp.id('owner'));
select is(pg_temp.rem() || ' ' || pg_temp.opv(format('select (closed_at is not null)::text from private.extra_time_reminder_sends where request_id = %L', pg_temp.rid('w3'))), 'none true', 'W0-24: and a reminder that was waiting is closed');
insert into public.outbound_messages (org_id, workspace_id, drive_id, invitation_id, template_id, channel, purpose, idempotency_key, scheduled_for) select m.org_id, m.workspace_id, m.drive_id, m.invitation_id, m.template_id, m.channel, 'reminder', m.invitation_id || ':reminder:9:9', now() from public.outbound_messages as m where m.invitation_id = pg_temp.id('w3') limit 1;
select is(pg_temp.planned('w3') || ' ' || pg_temp.c('w3', pg_temp.wreq('w3'), 'portal') || ' ' || pg_temp.planned('w3') || ' ' || pg_temp.rem(), '1 OK 1 0 none', 'W0-27: its withdrawal cancels whatever is still planned, and staff hear nothing');
-- w5: submitted in the usual way; the reminder that was planned after the start is still there.
select pg_temp.api(pg_temp.id('A'));
update public.invitations set status = 'started', started_at = '2026-10-14 10:00:00+00' where id in (pg_temp.id('w4'), pg_temp.id('w5'));
select pg_temp.op();
select is(pg_temp.sins('w5', '{"state": "submitted", "submit_kind": "candidate", "submitted_at": "2026-10-14 10:20:00+00"}') || ' ' || pg_temp.mw('w5', format('update public.invitations set status = ''submitted'' where id = %L', pg_temp.id('w5'))) || ' ' || pg_temp.planned('w5'), 'OK 1 OK 1 3', 'fixture: w5 submitted, three messages still planned');
select is(pg_temp.mw('w5', pg_temp.wreq('w5')) || ' ' || pg_temp.planned('w5') || ' ' || pg_temp.opv(format('select string_agg(distinct actor_kind::text, '' '') from public.audit_log where action = ''message.cancelled'' and details ->> ''invitation_id'' = %L', pg_temp.id('w5'))), 'OK 1 0 system', 'W0-24: after the end, through the mirror too: they are cancelled, and audited');

-- ===== A lobby withdrawal of a test that was over (F3) =====
-- An outage: neither the start nor the session had reached Postgres when the candidate withdrew on the status page, so the
-- request was derived as lobby. Then the final mirror arrives. o1 submitted, o2 suspended, o3 withdrawn in the test, o4 none.
select pg_temp.cready('o' || n, 'ta') from generate_series(1, 4) as n;
insert into pg_temp.ids select 'o' || n || '_sid', i.session_id from generate_series(1, 4) as n join public.invitations as i on i.id = pg_temp.id('o' || n);
insert into pg_temp.ids select 'o' || n || '_consent', c.id from generate_series(1, 4) as n join public.consents as c on c.invitation_id = pg_temp.id('o' || n);
create temp table ob as select '{"started_at": "2026-10-14 10:00:00+00", "server_deadline_at": "2026-10-14 10:30:00+00"}'::jsonb as t;
create function pg_temp.wr(p_key text) returns text language sql volatile as $f$
  select concat_ws('|', w.stage, w.session_id = i.session_id, w.status, i.status)
  from public.withdrawal_requests as w join public.invitations as i on i.id = w.invitation_id where i.id = pg_temp.id(p_key)
$f$;
select is((select string_agg(pg_temp.c('o' || n, pg_temp.wreq('o' || n), 'portal') || ' ' || pg_temp.wr('o' || n), ' ' order by n) from generate_series(1, 4) as n), 'OK 1 lobby|t|recorded|withdrawn OK 1 lobby|t|recorded|withdrawn OK 1 lobby|t|recorded|withdrawn OK 1 lobby|t|recorded|withdrawn', 'fixture: four lobby withdrawals');
select is(pg_temp.sins('o1', (select t from ob) || '{"state": "submitted", "submit_kind": "candidate", "submitted_at": "2026-10-14 10:20:00+00"}') || ' ' || pg_temp.wr('o1'), 'OK 1 after_end|t|recorded|withdrawn', 'DB-2: the final mirror is stored, and the request says after_end');
select is(pg_temp.sins('o2', (select t from ob) || '{"state": "suspended_awaiting_reschedule", "suspended_at": "2026-10-14 10:20:00+00"}') || ' ' || pg_temp.wr('o2'), 'OK 1 after_end|t|recorded|withdrawn', 'DB-2: a suspended session too');
select is(pg_temp.sins('o3', (select t from ob) || '{"state": "withdrawn", "withdrawn_at": "2026-10-14 10:20:00+00"}') || ' ' || pg_temp.wr('o3'), 'OK 1 in_test|t|recorded|withdrawn', 'DB re-review: a late row that was withdrawn in the test makes it in_test: a test did take place');
-- l3 expired after the consent and then withdrew (above); x1 expired and did not; x2 withdrew and was revoked.
insert into pg_temp.ids select 'l3_sid', i.session_id from public.invitations as i where i.id = pg_temp.id('l3');
insert into pg_temp.ids select 'l3_consent', c.id from public.consents as c where c.invitation_id = pg_temp.id('l3') and c.event = 'granted';
select pg_temp.cready('x' || n, 'ta') from generate_series(1, 2) as n;
insert into pg_temp.ids select 'x' || n || '_sid', i.session_id from generate_series(1, 2) as n join public.invitations as i on i.id = pg_temp.id('x' || n);
insert into pg_temp.ids select 'x' || n || '_consent', c.id from generate_series(1, 2) as n join public.consents as c on c.invitation_id = pg_temp.id('x' || n);
select is(pg_temp.c('x2', pg_temp.wreq('x2'), 'portal'), 'OK 1', 'fixture: x2 withdrew');
alter table public.invitations disable trigger invitations_guard;
update public.invitations set status = 'expired' where id = pg_temp.id('x1');
update public.invitations set status = 'revoked' where id = pg_temp.id('x2');
alter table public.invitations enable always trigger invitations_guard;
create temp table osub as select t || '{"state": "submitted", "submit_kind": "candidate", "submitted_at": "2026-10-14 10:20:00+00"}'::jsonb as s from ob;
select is(pg_temp.sins('l3', (select t from ob)) || ' ; ' || pg_temp.wr('l3'), '42501 TRACE_GUARD: no session for a blocked, expired or revoked invitation ; lobby|t|recorded|expired', 'DB-2: an expired invitation takes no running session, also after a withdrawal');
select is(pg_temp.sins('l3', (select s from osub)) || ' ' || pg_temp.wr('l3'), 'OK 1 after_end|t|recorded|expired', 'DB-2: with a withdrawal it takes the session that had ended, so its files can be found and deleted, and the stage is corrected');
select is(pg_temp.sins('x1', (select s from osub)), '42501 TRACE_GUARD: no session for a blocked, expired or revoked invitation', 'DB-2: not without a withdrawal, as in M3a');
select is(pg_temp.sins('x2', (select t from ob)) || ' ; ' || pg_temp.sins('x2', (select s from osub)) || ' ' || pg_temp.wr('x2'), '42501 TRACE_GUARD: no session for a blocked, expired or revoked invitation ; OK 1 after_end|t|recorded|revoked', 'W0-27: a revoked invitation that was withdrawn takes its ended session too, never a running one');
-- Withdrawn in the test, every earlier message lost, and the invitation closed meanwhile: y1 expired, y2 revoked. The session
-- row comes first and proves the withdrawal; the mirror's request and consent follow. y3 revoked, y4 blocked: no withdrawal.
select pg_temp.cready('y' || n, 'ta') from generate_series(1, 4) as n;
insert into pg_temp.ids select 'y' || n || '_sid', i.session_id from generate_series(1, 4) as n join public.invitations as i on i.id = pg_temp.id('y' || n);
insert into pg_temp.ids select 'y' || n || '_consent', c.id from generate_series(1, 4) as n join public.consents as c on c.invitation_id = pg_temp.id('y' || n);
alter table public.invitations disable trigger invitations_guard;
update public.invitations set status = 'expired' where id = pg_temp.id('y1');
update public.invitations set status = 'revoked' where id in (pg_temp.id('y2'), pg_temp.id('y3'));
update public.invitations set status = 'blocked_age', adult_self_declared = false, age_block_source = 'self_declared' where id = pg_temp.id('y4');
alter table public.invitations enable always trigger invitations_guard;
create temp table owd as select t || '{"state": "withdrawn", "withdrawn_at": "2026-10-14 10:20:00+00"}'::jsonb as s from ob;
select is((select string_agg(pg_temp.sins(k, (select s from owd)) || ' ' || pg_temp.mw(k, pg_temp.wreq(k)) || ' ' || pg_temp.mw(k, pg_temp.wcons(k)) || ' ' || coalesce(pg_temp.wr(k), '-'), ' ' order by k) from unnest(array['y1', 'y2']) as k), 'OK 1 OK 1 OK 1 in_test|t|recorded|expired OK 1 OK 1 OK 1 in_test|t|recorded|revoked', 'DB re-review: a session withdrawn in the test is stored for an expired and a revoked invitation, and its request says in_test');
select is(pg_temp.sins('y3', (select s from osub)) || ' ; ' || pg_temp.sins('y3', (select t from ob)) || ' ; ' || pg_temp.sins('y4', (select s from owd)), '42501 TRACE_GUARD: no session for a blocked, expired or revoked invitation ; 42501 TRACE_GUARD: no session for a blocked, expired or revoked invitation ; 42501 TRACE_GUARD: no session for a blocked, expired or revoked invitation', 'DB re-review: a revoked one takes no other session without a withdrawal, and a blocked one none at all (rule 9)');
select is((select string_agg(actor_kind || ':' || (details ->> 'stage'), ' ' order by details ->> 'stage') from public.audit_log where action = 'withdrawal.stage_corrected' and object_id in (select id from public.withdrawal_requests where invitation_id in (pg_temp.id('o1'), pg_temp.id('o2'), pg_temp.id('o3')))), 'system:after_end system:after_end system:in_test', 'audit: each correction, as the system');
create function pg_temp.wup(p_who text, p_set text, p_key text) returns text language plpgsql as $f$
declare v text; v_id uuid := pg_temp.id(p_key);
begin
  perform pg_temp.who(p_who);
  v := pg_temp.dtry(format('update public.withdrawal_requests set %s where invitation_id = %L', p_set, v_id));
  perform pg_temp.op();
  return v;
end
$f$;
select is((select string_agg(distinct pg_temp.wup(w, s, k), ' ; ') from (values ('trace_worker', 'stage = ''lobby''', 'o1'), ('trace_worker', 'stage = ''in_test''', 'o1'), ('trace_worker', 'status = ''done''', 'o1'), ('trace_worker', 'requested_at = now()', 'o1'), ('trace_worker', 'stage = ''after_end''', 'o4'), ('trace_worker', 'stage = ''after_end''', 'o3'), ('trace_worker', 'stage = ''lobby''', 'o3'), ('trace_worker', 'stage = ''in_test''', 'o4'), ('trace_worker', 'session_id = null', 'o1'), ('op', 'stage = ''after_end''', 'o4'), ('trace_api', 'stage = ''after_end''', 'o4'), ('trace_candidate', 'stage = ''after_end''', 'o4')) as x(w, s, k)), '42501 TRACE_GUARD: a withdrawal is recorded once and kept', 'DB-2: no other change of a request, for any role, with grants and policies out of the way');
create temp table oswept (sid uuid, stage text);
grant insert on oswept to public;
select pg_temp.w('trace_worker', pg_temp.id('A'));
insert into oswept select session_id, stage from private.sweep_pending(500);
select pg_temp.op();
select is((select count(*)::int from oswept where sid in (pg_temp.id('o1_sid'), pg_temp.id('o2_sid'), pg_temp.id('o3_sid'), pg_temp.id('l3_sid'), pg_temp.id('x2_sid'), pg_temp.id('y1_sid'), pg_temp.id('y2_sid'))), 0, 'I-M3b-1: and such a session is not scored, banded or replayed');

-- ===== In the test, through the mirror: the seat and the messages (F10) =====
select is(pg_temp.sins('w4') || ' ' || pg_temp.planned('w4') || ' ' || (select booked from public.slots where id = pg_temp.id('sz')), 'OK 1 3 3', 'fixture: w4 in the test, its messages planned, three seats taken (w2 expired and w3 revoked gave theirs back)');
select is(pg_temp.wd('w4') || ' ' || pg_temp.mw('w4', pg_temp.wreq('w4')) || ' ' || pg_temp.mw('w4', pg_temp.wcons('w4')) || ' ' || pg_temp.mw('w4', format('update public.invitations set status = ''withdrawn'' where id = %L', pg_temp.id('w4'))), 'OK 1 OK 1 OK 1 OK 1', 'in_test: the mirror records the withdrawal of a drive candidate');
select is((select booked from public.slots where id = pg_temp.id('sz')) || ' ' || pg_temp.planned('w4') || ' ' || pg_temp.wr('w4'), '2 0 in_test|t|recorded|withdrawn', 'DB-6: the seat is free again and nothing planned is sent');

-- ===== Nothing runs on a withdrawn candidate (I-M3b-1) =====
-- z1: submitted, no withdrawal (the control). l5 and l6: started, no session row, 25 percent (450 s) granted; the replay
-- comes 1,800 + 450 + 1,800 (credit) + 60 + 900 (settle) + 900 s after the start.
select pg_temp.session('z1', 'ta', 1);
select pg_temp.c(k, pg_temp.xt(k, 50, 'start_now')) from unnest(array['l5', 'l6']) as k;
select pg_temp.api(pg_temp.id('A'));
update public.invitations set status = 'started', started_at = now() - interval '5910 seconds' where id = pg_temp.id('l5');
update public.invitations set status = 'started', started_at = now() - interval '5911 seconds' where id = pg_temp.id('l6');
select pg_temp.op();
create temp table swept (sid uuid, stage text);
grant insert on swept to public;
select pg_temp.w('trace_worker', pg_temp.id('A'));
insert into swept select session_id, stage from private.sweep_pending(500);
select pg_temp.op();
select is((select string_agg(stage, ' ' order by stage) from swept where sid = pg_temp.id('z1')) || '|' || (select count(*) from swept where stage <> 'session_mirror' and sid in (select session_id from public.withdrawal_requests)), 'integrity_band quality_score|0', 'I-M3b-1, DB-6: the sweep starts scoring and the band for a submitted session, and neither after a withdrawal');
select is((select count(*)::int from swept as w join public.invitations as i on i.session_id = w.sid where i.status = 'withdrawn'), 0, 'DB-6: and replays no withdrawn invitation');
select is((select string_agg((i.id = pg_temp.id('l6'))::text, ' ') from swept as w join public.invitations as i on i.session_id = w.sid where i.id in (pg_temp.id('l5'), pg_temp.id('l6'))), 'true', 'L5: a started invitation without a row is replayed one second past its granted extra time and the settle window, not before');
