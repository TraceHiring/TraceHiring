-- MT-16.own_rule: a rewrite rule of ours, whose statement runs with every insert.
create table public.mt_16_note (id integer);
create rule mt_16_also as on insert to public.mt_16_note
do also select pg_catalog.set_config('trace.mt_16', 'x', true);
