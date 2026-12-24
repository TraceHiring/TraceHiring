-- The M4 bridge, first file (specs/m4-capture-integrity.md 5.1 bridge-0).
-- The new label alone in its file: a label cannot be used in the transaction that adds it, and every migration file is one
-- transaction (the pattern of 20261222100000_m3b_enums.sql, M3b DB-1).
-- typing: a section or bank item answered by typing a given passage (plan 4; M5 scores it, M4 serves it).
-- BR-DB-5: a lock that is not free within 5 seconds ends the file, and nothing of it stays, instead of holding up every reader of
-- a table that a running test writes. `local`: only in this file's own transaction; the last statement checks that there was one.
set local lock_timeout = '5s';
alter type public.section_format add value 'typing';

-- The CLI sends a file as one transaction. Were it not so, the setting would be gone by now and this file would be half applied
-- after a failure: then stop here.
do $$
begin
  if current_setting('lock_timeout') <> '5s' then
    raise exception 'TRACE_GUARD: this migration did not run as one transaction' using errcode = '25000';
  end if;
end
$$;
