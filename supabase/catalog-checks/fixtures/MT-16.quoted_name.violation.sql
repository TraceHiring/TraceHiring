-- MT-16.quoted_name: a function whose name needs quotes, which the scan of the bodies cannot find.
create function private."mt_16_Mixed"() returns integer language sql immutable set search_path = '' as
'select 1';
