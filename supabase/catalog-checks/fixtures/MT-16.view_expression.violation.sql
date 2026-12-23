-- MT-16.view_expression: a view trace_candidate reads names a claim itself.
create view public.mt_16_view with (security_invoker = true) as
select pg_catalog.current_setting('request.jwt.claims', true) as claims;
grant select on public.mt_16_view to trace_candidate;
