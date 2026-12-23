-- MT-16.dynamic_sql: a function trace_candidate may execute runs dynamic SQL.
create function public.mt_16_dynamic() returns void language plpgsql set search_path = '' as
'begin execute ''select 1''; end';
grant execute on function public.mt_16_dynamic() to trace_candidate;
