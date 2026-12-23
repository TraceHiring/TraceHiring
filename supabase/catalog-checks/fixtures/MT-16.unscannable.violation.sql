-- MT-16.unscannable: a function trace_candidate may execute holds a dollar-quoted literal, so a quote in it would hide the
-- rest of the body from the scan.
create function public.mt_16_quoted() returns text language sql set search_path = '' as
'select $x$it''s$x$';
grant execute on function public.mt_16_quoted() to trace_candidate;
