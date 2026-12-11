-- MT-16.gateway_grant: the gateway role is given a column of its own to read.
create table public.mt_16_note (id integer);
grant select (id) on public.mt_16_note to trace_candidate_gateway;
