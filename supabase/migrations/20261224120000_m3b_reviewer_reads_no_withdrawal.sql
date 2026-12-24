-- M3b, the fix round after its review (docs/reviews/M3b.md). M3B-REV-14 (W2-2): an assigned reviewer does not learn that, or when, a candidate withdrew
-- The report reads the consent that was given (its hash and its notice). The withdrawal is for the staff, as withdrawal_requests is.
set local lock_timeout = '5s';
drop policy consents_select_reviewer on public.consents;
create policy consents_select_reviewer on public.consents for select to authenticated
  using (event = 'granted' and test_id = any ((select private.my_assigned_test_ids('{reviewer}'))::uuid[]));
