-- MT-16.own_aggregate: an aggregate of ours, which runs its functions without naming them.
create function private.mt_16_add(a integer, b integer) returns integer language sql immutable set search_path = '' as
'select a + b';
create aggregate private.mt_16_sum(integer) (sfunc = private.mt_16_add, stype = integer, initcond = '0');
