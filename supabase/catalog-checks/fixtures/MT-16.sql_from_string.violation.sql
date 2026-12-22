-- MT-16.sql_from_string: a function trace_candidate may execute runs a query it holds as text.
create function public.mt_16_query() returns xml language sql stable set search_path = '' as
'select pg_catalog.query_to_xml(''select 1'', true, true, '''')';
grant execute on function public.mt_16_query() to trace_candidate;
