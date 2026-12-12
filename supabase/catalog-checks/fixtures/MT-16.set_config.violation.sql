-- MT-16.set_config: a trigger function on a table trace_candidate writes calls set_config, in a body without any schema
-- name that points at it (only the trigger leads there).
create table public.mt_16_note (id integer);
create function private.mt_16_trigger() returns trigger language plpgsql set search_path = '' as
'begin perform set_config(''trace.mt_16'', ''x'', true); return new; end';
create trigger mt_16_trigger before insert on public.mt_16_note
for each row execute function private.mt_16_trigger();
grant insert (id) on public.mt_16_note to trace_candidate;
