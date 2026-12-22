-- MT-16.trigger_expression: the WHEN of a trigger on a table trace_candidate writes sets a configuration parameter.
create table public.mt_16_note (id integer);
create function private.mt_16_keep() returns trigger language plpgsql set search_path = '' as
'begin return new; end';
create trigger mt_16_when before insert on public.mt_16_note
for each row when (pg_catalog.set_config('trace.mt_16', 'x', true) is not null) execute function private.mt_16_keep();
grant insert (id) on public.mt_16_note to trace_candidate;
