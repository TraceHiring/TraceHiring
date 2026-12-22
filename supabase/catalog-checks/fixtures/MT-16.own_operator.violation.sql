-- MT-16.own_operator: an operator of ours, which runs its function without naming it.
create function private.mt_16_same(a integer, b integer) returns boolean language sql immutable set search_path = '' as
'select a = b';
create operator private.=#= (leftarg = integer, rightarg = integer, function = private.mt_16_same);
