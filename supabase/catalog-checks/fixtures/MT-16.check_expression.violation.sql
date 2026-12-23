-- MT-16.check_expression: a CHECK of a table trace_candidate writes sets a configuration parameter.
create table public.mt_16_note (id integer check (pg_catalog.set_config('trace.mt_16', 'x', true) is not null));
grant insert (id) on public.mt_16_note to trace_candidate;
