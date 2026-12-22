-- rls_m3b_accommodations (spec specs/m3b-candidate-experience.md §12 row rls_m3b_accommodations; B-7, B-10; §5.2 accommodations; I-M3b-2; AT-M3b-14). Synthetic data: the payload is a ciphertext shape, never a real one.
select pg_temp.pooltv('ta', pg_temp.id('A'), pg_temp.id('A1'));
select pg_temp.pooltv('tb', pg_temp.id('B'), pg_temp.id('BW'));
select pg_temp.cready(k, 'ta') from unnest(array['a1', 'a2', 'a3', 'a4', 'a5']) as k;
select pg_temp.cready('b1', 'tb');
select pg_temp.cready('n1', 'ta', false);
select pg_temp.d1inv('n2', 'ta');

-- ===== Boundary =====
select is(pg_temp.policies('public.accommodations') || ' ' || (select relrowsecurity from pg_catalog.pg_class where oid = 'public.accommodations'::regclass), 'accommodations_insert_candidate:a:trace_candidate true', 'RLS on, one policy: the candidate inserts');
select is(pg_temp.privs('public.accommodations', 'trace_candidate'), 'INSERT(declaration_id,id,invitation_id,key_version,kinds_count,org_id,payload_ct)', 'B-10: the candidate writes and never reads back');
select is((select string_agg(r, ' ') from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker', 'trace_candidate_gateway', 'trace_authoring_worker', 'trace_admin_worker']) as r where pg_temp.privs('public.accommodations', r) is not null), null, 'I-M3b-2: no org role and no worker holds any privilege');
select is((select string_agg(tgname || ':' || tgenabled::text, ' ' order by tgname) from pg_catalog.pg_trigger where not tgisinternal and tgrelid = 'public.accommodations'::regclass), 'accommodations_append_only:A accommodations_guard:A accommodations_no_truncate:A', 'triggers: ENABLE ALWAYS');
select is((select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_schema = 'public' and table_name = 'accommodations'), 'candidate_id,declaration_id,declared_at,id,invitation_id,key_version,kinds_count,org_id,payload_ct,workspace_id', 'B-10: no column names a kind');

-- ===== INSERT: own invitation, lobby token, after the consent and before the start =====
select is((select string_agg(left(pg_temp.c('a1', pg_temp.decl('a1'), t), 5), ' ') from unnest(array['session', 'portal']) as t), '42501 42501', 'I: not with a session or a portal token');
select is((select string_agg(distinct pg_temp.d('a1', pg_temp.decl('a1'), t), ' ; ') from unnest(array['session', 'portal']) as t), '42501 TRACE_GUARD: the invitation is outside the claims', 'I: the guard alone refuses a session or a portal token');
select is((select string_agg(distinct pg_temp.d('a1', pg_temp.decl('a1'), 'lobby', o), ' ; ') from unnest(array['{"typ": null}', '{"typ": "x"}', '{"org_id": null}', '{"invitation_id": null}', '{"invitation_id": "1"}', '{"candidate_id": null}', '{"candidate_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}']::jsonb[]) as o), '42501 TRACE_GUARD: the invitation is outside the claims', 'I: NULL, malformed or foreign claims');
select is((select string_agg(distinct left(pg_temp.c('a1', pg_temp.decl('a1'), 'lobby', o), 5), ' ; ') from unnest(array['{"typ": null}', '{"org_id": null}', '{"invitation_id": null}', '{"candidate_id": null}']::jsonb[]) as o), '42501', 'I: and with the policy in place');
select is(pg_temp.d('a2', pg_temp.decl('a1')) || ' ; ' || pg_temp.d('b1', pg_temp.decl('a1')) || ' ; ' || pg_temp.d('a1', pg_temp.decl('b1')), '42501 TRACE_GUARD: the invitation is outside the claims ; 42501 TRACE_GUARD: the invitation is outside the claims ; 42501 TRACE_GUARD: the invitation is outside the claims', 'I: not another invitation, nor across orgs');
select is(pg_temp.c('n1', pg_temp.decl('n1')) || ' ; ' || pg_temp.d('n2', pg_temp.decl('n2')), '42501 TRACE_GUARD: the invitation is not ready for this answer ; 42501 TRACE_GUARD: the invitation is not ready for this answer', 'I: not before the consent, nor before the one-time code');
select is(pg_temp.c('a1', pg_temp.decl('a1')), 'OK 1', 'I: the declaration is stored');
select is((select concat_ws('|', a.workspace_id = i.workspace_id, a.candidate_id = i.candidate_id, a.declared_at = now(), a.kinds_count, a.key_version) from public.accommodations as a join public.invitations as i on i.id = a.invitation_id where i.id = pg_temp.id('a1')), 't|t|t|2|1', 'I: scope and time come from the guard');
select is(pg_temp.c('a1', pg_temp.decl('a1')) || ' ' || pg_temp.c('a1', pg_temp.decl('a1', jsonb_build_object('payload_ct', pg_temp.ct('other')))), 'OK 0 OK 0', 'B-10: the same declaration again is a no-op');
select matches(pg_temp.c('a1', pg_temp.decl('a1', '{"declaration_id": "00000000-0000-4000-8000-0000000000d2"}')), '^23505', 'B-10: a second declaration is a conflict');
select matches(pg_temp.c('a2', pg_temp.decl('a2', jsonb_build_object('declaration_id', md5('decl-a1')::uuid))), '^23505', 'B-10: a declaration id belongs to one invitation');
select is(pg_temp.c('a2', pg_temp.decl('a2', '{"kinds_count": 0}')), 'OK 1', 'I: a declaration of none (extra time only)');
select is((select string_agg(left(pg_temp.c('a3', pg_temp.decl('a3', o)), 5), ' ') from unnest(array['{"kinds_count": 5}', '{"kinds_count": -1}', '{"payload_ct": "no_camera"}', '{"payload_ct": null}', '{"key_version": 0}', '{"declaration_id": null}', '{"kinds_count": null}']::jsonb[]) as o), '23514 23514 23514 23502 23514 23502 23502', 'CHECKs: a ciphertext, a key version, a count of 0 to 4');
select is((select string_agg(distinct pg_temp.d('a3', pg_temp.decl('a3', o)), ' ; ') from unnest(array['{"workspace_id": "b1000000-0000-4000-8000-000000000002"}', '{"candidate_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}', '{"declared_at": "2026-01-01"}']::jsonb[]) as o), '42501 TRACE_GUARD: the scope and the time are set by the database', 'I: supplied scope and time are refused');
-- After the start or the end of the invitation.
select pg_temp.op();
select pg_temp.api(pg_temp.id('A'));
update public.invitations set status = 'started', started_at = now() where id = pg_temp.id('a4');
select pg_temp.op();
select is(pg_temp.c('a4', pg_temp.decl('a4')), '42501 TRACE_GUARD: the invitation is not ready for this answer', 'I: not once the test has started');
select pg_temp.op();
alter table public.invitations disable trigger invitations_guard;
update public.invitations set created_at = now() - interval '2 days', expires_at = now() where id = pg_temp.id('a5');
alter table public.invitations enable always trigger invitations_guard;
select is(pg_temp.c('a5', pg_temp.decl('a5')), '42501 TRACE_GUARD: the invitation is outside the claims', 'I: not once the link has ended');

-- ===== Every other access =====
select is(pg_temp.each(array['owner', 'admin', 'recruiter', 'ws_recruiter', 'reviewer', 'hm', 'cv', 'staff', 'outsider', 'b_admin', 'trace_api', 'trace_worker', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker', 'trace_candidate', 'service_role', 'anon'], 'select id from public.accommodations'), 'owner:denied admin:denied recruiter:denied ws_recruiter:denied reviewer:denied hm:denied cv:denied staff:denied outsider:denied b_admin:denied trace_api:denied trace_worker:denied trace_quality_worker:denied trace_integrity_worker:denied trace_messaging_worker:denied trace_candidate:denied service_role:denied anon:denied', 'I-M3b-2: nobody reads it');
select matches(pg_temp.c('a1', 'select payload_ct from public.accommodations'), '^42501 permission denied', 'B-10: nor the candidate who wrote it');
select matches(pg_temp.c('a1', pg_temp.decl('a1') || ' returning payload_ct'), '^42501 permission denied', 'B-10: nor through RETURNING');
select is(pg_temp.each(array['owner', 'recruiter', 'trace_api', 'trace_worker', 'service_role'], pg_temp.decl('a3')), 'owner:denied recruiter:denied trace_api:denied trace_worker:denied service_role:denied', 'I: no other role writes it');
select matches(pg_temp.a('op', pg_temp.decl('a3')), '^42501 TRACE_GUARD', 'I: nor the operator');
select is((select string_agg(left(pg_temp.c('a1', s), 23), ' ; ') from unnest(array['update public.accommodations set kinds_count = 0', 'delete from public.accommodations']) as s), '42501 permission denied ; 42501 permission denied', 'U, D: not the candidate');
select is((select string_agg(distinct pg_temp.d('a1', s), ' ; ') from unnest(array['delete from public.accommodations', 'truncate public.accommodations']) as s), '42501 permission denied for table accommodations', 'D: not the owner role either (the consents recipe)');
select is((select count(*)::int from public.audit_log where object_table = 'accommodations' or details::text like '%kinds%'), 0, 'I-M3b-2: the audit log, which org admins read, says nothing of it');
