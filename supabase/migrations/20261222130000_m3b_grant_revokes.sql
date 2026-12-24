-- M3b-b (specs/m3b-candidate-experience.md B-30; M3a A-17, DB2-1): the last candidate writes leave trace_api. Since M3a the
-- candidate gateway writes the age answer and the consent as trace_candidate, under that person's own claims, and the
-- consent mints the session id (private.consent_mints_session); since M3a too the jobs write the mirror's rows themselves.
-- What stays with trace_api on invitations: UPDATE of status, started_at and session_grant_exp. On consents: SELECT.
set local lock_timeout = '5s';
revoke update (adult_self_declared, age_block_source, session_id) on public.invitations from trace_api;
revoke insert (id, org_id, invitation_id, test_version_id, ruleset_version_id, notice_version_id, rendered_sha256, language,
  event) on public.consents from trace_api;
revoke execute on function private.mirror_session(uuid, jsonb) from trace_worker;
