-- rls_m3b_policy_alone (specs/m3b-candidate-experience.md §5.4, gate G12; docs/progress/m3b-coverage.md, "Policies"). Most
-- tables are guarded twice: a trigger refuses a foreign row before the policy is asked, and an UPDATE that reads a column is
-- filtered by the SELECT policy too. In the other files such a policy could be opened wide and no case would notice. Here
-- each of them stands alone: bare(table) takes the triggers, constraints and unique indexes of that one table away, for
-- this transaction, so nothing but the policy can refuse. Synthetic rows that hold only the columns a policy reads.
begin;
create function pg_temp.try(p_sql text) returns text language plpgsql as $f$
begin
  execute p_sql;
  return 'OK';
exception when others then
  return case when sqlstate = '42501' and sqlerrm like 'new row violates row-level security policy%' then 'refused'
    else sqlstate || ' ' || sqlerrm end;
end
$f$;
grant execute on function pg_temp.try(text) to public;
grant usage on schema extensions to authenticated;
grant trace_candidate, trace_api, trace_worker, trace_quality_worker, trace_integrity_worker, trace_authoring_worker,
  trace_admin_worker to postgres with inherit false, set true;
select plan(48);
set local client_min_messages = warning;

-- Org A with two workspaces, org B with one. The recruiter is fenced to the first workspace of A.
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'p-admin@example.test'),
  ('00000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'p-recruiter@example.test'),
  ('00000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'p-invited@example.test'),
  ('00000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'p-b-admin@example.test');
insert into public.orgs (id, kind, name, slug) values
  ('a1000000-0000-4000-8000-000000000001', 'customer', 'Org A', 'org-a-test'),
  ('a1000000-0000-4000-8000-000000000002', 'customer', 'Org B', 'org-b-test');
insert into public.workspaces (id, org_id, name, kind, is_default) values
  ('b1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'Default', 'default', true),
  ('b1000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'Client A2', 'client', false),
  ('b1000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000002', 'Default', 'default', true);
insert into public.memberships (id, org_id, user_id, roles, workspace_id, display_name, status) values
  ('c1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', '{org_owner,admin}', null, 'Persona Admin', 'active'),
  ('c1000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '{recruiter}', 'b1000000-0000-4000-8000-000000000001', 'Persona Recruiter', 'active'),
  ('c1000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003', '{recruiter}', null, 'Persona Invited', 'invited'),
  ('c1000000-0000-4000-8000-000000000004', 'a1000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000004', '{org_owner,admin}', null, 'Persona B Admin', 'active');

-- op() = the operator. who(name): a member of org A by name, a worker or trace_api bound to org A, or cand:<typ> = the
-- candidate of the claims below.
create function pg_temp.op() returns void language plpgsql as $f$
begin
  perform set_config('role', 'none', true), set_config('request.jwt.claims', '', true),
    set_config('trace.job_org_id', '', true), set_config('trace.api_org_id', '', true);
end
$f$;
grant execute on function pg_temp.op() to public;
create function pg_temp.who(p_who text) returns void language plpgsql as $f$
declare
  v_org text := 'a1000000-0000-4000-8000-000000000001';
  v_sub text := case p_who when 'admin' then '1' when 'recruiter' then '2' when 'invited' then '3' end;
begin
  if v_sub is not null then
    perform set_config('request.jwt.claims', jsonb_build_object('sub', '00000000-0000-4000-8000-00000000000' || v_sub,
      'aal', 'aal2', 'role', 'authenticated', 'amr', '[{"method": "otp", "timestamp": 1760000000},
      {"method": "totp", "timestamp": 1760000100}]'::jsonb)::text, true), set_config('role', 'authenticated', true);
  elsif p_who like 'cand:%' then
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'e1000000-0000-4000-8000-000000000001',
      'org_id', v_org, 'invitation_id', 'd1000000-0000-4000-8000-000000000001', 'candidate_id',
      'e1000000-0000-4000-8000-000000000001', 'typ', split_part(p_who, ':', 2))::text, true),
      set_config('role', 'trace_candidate', true);
  else
    perform set_config('trace.job_org_id', v_org, true), set_config('trace.api_org_id', v_org, true),
      set_config('role', p_who, true);
  end if;
end
$f$;
-- bare(table, role): only the columns and the policies are left, and the role may write every column.
create function pg_temp.bare(p_table text, p_role text) returns void language plpgsql as $f$
declare r record;
begin
  set constraints all immediate;
  execute format('alter table %s disable trigger user', p_table);
  for r in select c.conrelid::regclass as t, c.conname from pg_catalog.pg_constraint as c
    where c.conrelid = p_table::regclass and c.contype in ('c', 'f', 'p', 'u')
  loop
    execute format('alter table %s drop constraint if exists %I cascade', r.t, r.conname);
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
  execute format('grant insert, update, delete on %s to %I', p_table, p_role);
end
$f$;
-- row_sql(table, values): the INSERT of one row that holds these columns only.
create function pg_temp.row_sql(p_table text, p_row jsonb) returns text language sql as $f$
  select format('insert into %1$s (%2$s) select %2$s from jsonb_populate_record(null::%1$s, %3$L)', p_table,
    string_agg(quote_ident(k), ', ' order by k), p_row) from jsonb_object_keys(p_row) as k
$f$;
create function pg_temp.role_of(p_who text) returns text language sql as $f$
  select case when p_who in ('admin', 'recruiter', 'invited') then 'authenticated' when p_who like 'cand:%' then 'trace_candidate'
    else p_who end
$f$;
-- ins(who, table, own, others): what the policy answers to the caller's own row, then to each other row.
create function pg_temp.ins(p_who text, p_table text, p_own jsonb, variadic p_others jsonb[]) returns text
language plpgsql as $f$
declare v_out text; v_row jsonb;
begin
  perform pg_temp.bare(p_table, pg_temp.role_of(p_who));
  foreach v_row in array array[p_own] || p_others loop
    perform pg_temp.who(p_who);
    v_out := concat_ws(' ', v_out, pg_temp.try(pg_temp.row_sql(p_table, v_row)));
    perform pg_temp.op();
  end loop;
  return v_out;
end
$f$;
grant execute on function pg_temp.row_sql(text, jsonb) to public;
-- cha(who, table, change, own, others): the operator puts the rows there, the caller changes the table without naming a row
-- or reading a column (so no SELECT policy helps), and the answer says of each row whether it was touched.
create function pg_temp.cha(p_who text, p_table text, p_sql text, p_own jsonb, variadic p_others jsonb[]) returns text
language plpgsql as $f$
declare v_out text; v_row jsonb; v_at tid; v_ats tid[] := '{}'; v_there boolean;
begin
  perform pg_temp.bare(p_table, pg_temp.role_of(p_who));
  foreach v_row in array array[p_own] || p_others loop
    execute pg_temp.row_sql(p_table, v_row) || ' returning ctid' into v_at;
    v_ats := v_ats || v_at;
  end loop;
  perform pg_temp.who(p_who);
  v_out := pg_temp.try(p_sql);
  perform pg_temp.op();
  foreach v_at in array v_ats loop
    execute format('select exists (select 1 from %s where ctid = $1)', p_table) into v_there using v_at;
    v_out := v_out || case when v_there then ' kept' else ' touched' end;
  end loop;
  return v_out;
end
$f$;
-- sel(who, table, own, others): the operator puts the rows there; the last digits of the orgs whose rows the caller reads.
create function pg_temp.sel(p_who text, p_table text, p_own jsonb, variadic p_others jsonb[]) returns text
language plpgsql as $f$
declare v_out text; v_row jsonb;
begin
  perform pg_temp.bare(p_table, pg_temp.role_of(p_who));
  foreach v_row in array array[p_own] || p_others loop
    execute pg_temp.row_sql(p_table, v_row);
  end loop;
  perform pg_temp.who(p_who);
  execute format('select string_agg(right(org_id::text, 1), '' '' order by org_id) from %s', p_table) into v_out;
  perform pg_temp.op();
  return v_out;
end
$f$;

-- The scopes: a row of org A, of org B; of the recruiter's workspace, of the other one of A, of B's.
create function pg_temp.o(p_n int, p_more jsonb default '{}') returns jsonb language sql as $f$
  select jsonb_build_object('org_id', 'a1000000-0000-4000-8000-00000000000' || p_n) || p_more
$f$;
create function pg_temp.ws(p_n int, p_more jsonb default '{}') returns jsonb language sql as $f$
  select jsonb_build_object('org_id', 'a1000000-0000-4000-8000-00000000000' || (case p_n when 3 then 2 else 1 end),
    'workspace_id', 'b1000000-0000-4000-8000-00000000000' || p_n) || p_more
$f$;
-- The candidate's own row, and one with a single value of somebody else.
create function pg_temp.c(p_more jsonb default '{}') returns jsonb language sql as $f$
  select '{"org_id": "a1000000-0000-4000-8000-000000000001", "invitation_id": "d1000000-0000-4000-8000-000000000001",
    "candidate_id": "e1000000-0000-4000-8000-000000000001"}'::jsonb || p_more
$f$;

-- ===== What an UPDATE policy checks cannot be changed: its scope columns are not writable, so USING decides alone =====
select is((select string_agg(p.polname || ':' || r.rolname || ':' || a.attname, ' ' order by p.polname, r.rolname, a.attname)
  from pg_catalog.pg_policy as p
  join pg_catalog.pg_roles as r on r.oid = any (p.polroles)
  join pg_catalog.pg_attribute as a on a.attrelid = p.polrelid and a.attnum > 0 and not a.attisdropped
  where p.polcmd = 'w' and has_column_privilege(r.oid, p.polrelid, a.attnum, 'UPDATE')
    and coalesce(pg_get_expr(p.polwithcheck, p.polrelid), pg_get_expr(p.polqual, p.polrelid)) ~ ('\m' || a.attname || '\M')),
  'member_invites_update_admin:authenticated:status memberships_update_invitee:authenticated:status',
  'U: no role may write a column that its UPDATE policy checks, but the two states below');

-- ===== The candidate =====
select is(pg_temp.ins('cand:lobby', t, pg_temp.c(), pg_temp.c('{"org_id": "a1000000-0000-4000-8000-000000000002"}'),
  pg_temp.c('{"invitation_id": "d1000000-0000-4000-8000-000000000002"}'), pg_temp.c('{"candidate_id": "e1000000-0000-4000-8000-000000000002"}')),
  'OK refused refused refused', 'I: ' || t || ': the candidate''s own; not another org, invitation or candidate')
from unnest(array['public.accommodations', 'public.extra_time_requests', 'public.withdrawal_requests']) as t;
select is((select string_agg(pg_temp.ins('cand:' || typ, t, pg_temp.c(jsonb_build_object('invitation_id', 'd1000000-0000-4000-8000-000000000001')),
  pg_temp.c('{"org_id": null}')), ', ' order by n) from unnest(array['lobby', 'session', 'portal', 'other']) with ordinality as x(typ, n)),
  w, 'I: ' || t || ': by the purpose of the token')
from (values ('public.accommodations', 'OK refused, refused refused, refused refused, refused refused'),
  ('public.extra_time_requests', 'OK refused, refused refused, refused refused, refused refused'),
  ('public.withdrawal_requests', 'OK refused, refused refused, OK refused, refused refused')) as v(t, w);

-- ===== Workers and the api: the org of the job only =====
select is(pg_temp.ins('trace_worker', 'public.withdrawal_requests', pg_temp.o(1), pg_temp.o(2), pg_temp.o(1, '{"org_id": null}')), 'OK refused refused',
  'I: withdrawal_requests: the mirror, for the org of its job');
select is(pg_temp.ins('trace_worker', 'public.consents', pg_temp.o(1, '{"event": "withdrawn"}'), pg_temp.o(2, '{"event": "withdrawn"}'),
  pg_temp.o(1, '{"event": "granted"}')), 'OK refused refused', 'I: consents: the mirror records a withdrawal, for its org, and never a consent');
select is(pg_temp.ins('trace_integrity_worker', 'public.integrity_timeline_entries', pg_temp.o(1), pg_temp.o(2)), 'OK refused',
  'I: integrity_timeline_entries: for the org of the job');
select is(pg_temp.ins('trace_worker', 'public.nudges', pg_temp.o(1), pg_temp.o(2)), 'OK refused', 'I: nudges: the mirror, for the org of its job');
select is(pg_temp.ins('trace_authoring_worker', 'public.item_answer_keys', pg_temp.o(1), pg_temp.o(2)), 'OK refused',
  'I: item_answer_keys: the drafts'' worker, for the org of its job');
select is(pg_temp.cha(w, t, format('update %s set %s = null', t, col), pg_temp.o(1), pg_temp.o(2)), 'OK touched kept',
  'U: ' || t || ': ' || w || ' reaches the rows of its org only')
from (values ('trace_worker', 'public.sessions', 'suspended_at'),
  ('trace_worker', 'public.invitations', 'status'),
  ('trace_api', 'public.invitations', 'started_at'),
  ('trace_quality_worker', 'public.reports', 'quality_card_id'),
  ('trace_integrity_worker', 'public.reports', 'integrity_card_id'),
  ('trace_integrity_worker', 'public.integrity_cards', 'review_state'),
  ('trace_authoring_worker', 'public.ai_draft_jobs', 'error_code'),
  ('trace_worker', 'public.nudges', 'corrected_at'),
  ('trace_admin_worker', 'public.member_invites', 'status')) as v(w, t, col);
select is(pg_temp.sel(w, t, pg_temp.o(1), pg_temp.o(2)), '1', 'S: ' || t || ': ' || w || ' reads the rows of its org only')
from (values ('trace_quality_worker', 'public.item_variant_keys'), ('trace_authoring_worker', 'public.items')) as v(w, t);

-- ===== Staff: the caller's workspaces =====
select is(pg_temp.ins('recruiter', t, pg_temp.ws(1), pg_temp.ws(2), pg_temp.ws(3)), 'OK refused refused',
  'I: ' || t || ': a recruiter in the own workspace only')
from unnest(array['public.invitations', 'public.drives', 'public.slots', 'public.invite_uploads', 'public.invite_upload_errors',
  'public.library_copy_requests']) as t;
select is(pg_temp.ins('recruiter', 'public.item_variant_keys', pg_temp.ws(1, '{"library_sourced": false}'),
  pg_temp.ws(2, '{"library_sourced": false}'), pg_temp.ws(3, '{"library_sourced": false}'), pg_temp.ws(1, '{"library_sourced": true}')),
  'OK refused refused refused', 'I: item_variant_keys: the own workspace, and no key that came from the library');
select is(pg_temp.cha('recruiter', t, format('update %s set %s = null', t, col), pg_temp.ws(1), pg_temp.ws(2), pg_temp.ws(3)),
  'OK touched kept kept', 'U: ' || t || ': a recruiter in the own workspace only')
from (values ('public.items', 'archived_at'), ('public.jobs', 'archived_at'), ('public.pools', 'name')) as v(t, col);
select is(pg_temp.cha('recruiter', 'public.import_jobs', 'update public.import_jobs set error_code = null', pg_temp.ws(1, '{"status": "open"}'),
  pg_temp.ws(1, '{"status": "done"}'), pg_temp.ws(2, '{"status": "open"}'), pg_temp.ws(3, '{"status": "open"}')),
  'OK touched kept kept kept', 'U: import_jobs: a job that still runs, in the own workspace');
select is(pg_temp.cha('recruiter', 'public.item_variant_keys', s || ' public.item_variant_keys' || x, pg_temp.ws(1, '{"library_sourced": false}'),
  pg_temp.ws(1, '{"library_sourced": true}'), pg_temp.ws(2, '{"library_sourced": false}'), pg_temp.ws(3, '{"library_sourced": false}')),
  'OK touched kept kept kept', upper(left(s, 1)) || ': item_variant_keys: the own workspace, and no key that came from the library')
from (values ('update', ' set key = null'), ('delete from', '')) as v(s, x);
select is(pg_temp.cha('recruiter', t, 'delete from ' || t, pg_temp.ws(1), pg_temp.ws(2), pg_temp.ws(3)), 'OK touched kept kept',
  'D: ' || t || ': a recruiter in the own workspace only')
from unnest(array['public.item_variants', 'public.item_versions', 'public.sections']) as t;

-- ===== Members: the caller's org, and the two states a policy checks =====
select is(pg_temp.ins('admin', 'public.member_invites', pg_temp.o(1), pg_temp.o(2)), 'OK refused', 'I: member_invites: an admin for the own org');
select is(pg_temp.ins('admin', 'public.memberships', pg_temp.o(1), pg_temp.o(2)), 'OK refused', 'I: memberships: an admin for the own org');
select is(pg_temp.cha('admin', 'public.member_invites', format('update public.member_invites set status = %L', s), pg_temp.o(1, '{"status": "pending"}'),
  pg_temp.o(1, '{"status": "accepted"}'), pg_temp.o(2, '{"status": "pending"}')), w, 'U: member_invites: an admin ' || n)
from (values ('cancelled', 'OK touched kept kept', 'cancels a pending one of the own org'), ('accepted', 'refused kept kept kept', 'can do nothing else with it')) as v(s, w, n);
savepoint invitee;
select is(pg_temp.cha('invited', 'public.memberships', format('update public.memberships set status = %L', s),
  pg_temp.o(2, '{"status": "invited", "user_id": "00000000-0000-4000-8000-000000000003"}'),
  pg_temp.o(2, '{"status": "invited", "user_id": "00000000-0000-4000-8000-000000000009"}')), w, 'U: memberships: who was invited ' || n)
from (values ('suspended', 'refused kept kept', 'sets no other state'), ('active', 'OK touched kept', 'accepts, for nobody else')) as v(s, w, n);
rollback to savepoint invitee;
select is(pg_temp.cha('recruiter', 'public.memberships', 'update public.memberships set status = ''suspended''',
  pg_temp.o(1, '{"status": "active", "user_id": "00000000-0000-4000-8000-000000000002"}'),
  pg_temp.o(1, '{"status": "active", "user_id": "00000000-0000-4000-8000-000000000009"}'),
  pg_temp.o(2, '{"status": "active", "user_id": "00000000-0000-4000-8000-000000000002"}')), 'OK touched kept kept',
  'U: memberships: a member the own row, in an org where it counts');
select is(pg_temp.ins('admin', 'public.teams', pg_temp.o(1), pg_temp.o(2)), 'OK refused', 'I: teams: an admin for the own org');
select is(pg_temp.ins('admin', 'public.workspaces', pg_temp.o(1, '{"kind": "client"}'), pg_temp.o(2, '{"kind": "client"}'), pg_temp.o(1, '{"kind": "default"}')),
  'OK refused refused', 'I: workspaces: an admin for the own org, and only a client''s');
select * from finish();
rollback;
