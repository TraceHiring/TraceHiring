-- MT-16.role_setting: every session of the gateway role starts as trace_candidate already. (A migration cannot store a
-- request. parameter: postgres is refused, so only a superuser could, and the check reads for it too.)
alter role trace_candidate_gateway set role = 'trace_candidate';
