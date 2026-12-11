-- MT-16.default_expression: a column default of a table that a function trace_candidate may execute writes sets a claim.
create table private.mt_16_log (id integer, claim text default pg_catalog.set_config('request.jwt.claims', '{}', true));
create function public.mt_16_write() returns void language sql security definer set search_path = '' as
'insert into private.mt_16_log (id) values (1)';
grant execute on function public.mt_16_write() to trace_candidate;
