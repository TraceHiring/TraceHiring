-- MT-16.proconfig: a function trace_candidate may execute carries a setting of its own.
create function public.mt_16_setting() returns integer language sql set search_path = '' set statement_timeout = '1s' as
'select 1';
grant execute on function public.mt_16_setting() to trace_candidate;
