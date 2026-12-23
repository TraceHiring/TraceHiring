-- MT-16.own_domain: a domain of ours, whose CHECK runs a function without naming it where the domain is used.
create function private.mt_16_positive(a integer) returns boolean language sql immutable set search_path = '' as
'select a > 0';
create domain private.mt_16_count as integer check (private.mt_16_positive(value));
