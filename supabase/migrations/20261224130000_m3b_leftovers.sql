-- M3b, the fix round after its review (docs/reviews/M3b.md). Leftovers
-- M2-48: ran once, in 20261027050000. It turns a guard off, so it does not stay.
set local lock_timeout = '5s';
drop function private.backfill_session_grant_exp();
-- Since 20261222130000 trace_api may not insert a consent at all.
drop policy consents_insert_api on public.consents;
-- The mirror never names the id of the consent it writes.
revoke insert (id) on public.consents from trace_worker;
