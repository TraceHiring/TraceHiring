-- MT-16.own_cast: a cast of ours, which runs its function without naming it.
create type private.mt_16_pair as (a integer);
create function private.mt_16_first(p private.mt_16_pair) returns integer language sql immutable set search_path = '' as
'select (p).a';
create cast (private.mt_16_pair as integer) with function private.mt_16_first(private.mt_16_pair);
