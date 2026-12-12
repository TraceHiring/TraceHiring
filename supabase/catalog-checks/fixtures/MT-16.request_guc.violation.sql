-- MT-16.request_guc: a policy of a table trace_candidate reads calls a helper that is not one of the four claim readers
-- and reads the claims itself.
create table public.mt_16_note (id integer);
create function private.mt_16_claim() returns text language sql stable set search_path = '' as
'select pg_catalog.current_setting(''request.jwt.claims'', true)';
create policy mt_16_note_select on public.mt_16_note for select to trace_candidate
using ((select private.mt_16_claim()) = 'x');
grant select (id) on public.mt_16_note to trace_candidate;
