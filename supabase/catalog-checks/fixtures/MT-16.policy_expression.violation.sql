-- MT-16.policy_expression: a policy of a table trace_candidate reads names a claim itself, with no function of ours.
create table public.mt_16_note (id integer);
create policy mt_16_note_select on public.mt_16_note for select to trace_candidate
using (pg_catalog.current_setting('request.jwt.claims', true) = 'x');
grant select (id) on public.mt_16_note to trace_candidate;
