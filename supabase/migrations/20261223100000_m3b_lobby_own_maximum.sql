-- M3b, found by the review of the lobby screens (D6-SPEC-2; B-11).
-- cand_lobby: while an extra-time request exists, extra_time_auto_max_pct is the maximum fixed with that request. It is what the
-- database grants when nobody answers and for "Start now"; the employer's policy may have changed since. Without a request
-- it is the current policy, as before. From 20261222120000; one expression changed, the grants stay.
set local lock_timeout = '5s';
create or replace function private.cand_lobby()
returns table (
  status public.invitation_status,
  adult_confirmed_by_inviter boolean,
  adult_self_declared boolean,
  expires_at timestamptz,
  session_id uuid,
  test_version_id uuid,
  ruleset_version_id uuid,
  notice_version_id uuid,
  notice_body_template text,
  total_time_seconds int,
  consent_id uuid,
  notice_version int,
  notice_hi_id uuid,
  notice_hi_body_template text,
  org_policies_version int,
  fiduciary_legal_name text,
  grievance_contact text,
  support_email text,
  support_whatsapp text,
  signal_settings jsonb,
  extra_time_auto_max_pct smallint,
  accommodations_declared boolean,
  extra_time_status text,
  extra_time_requested_pct smallint,
  extra_time_granted_pct smallint,
  extra_time_decision_due_at timestamptz,
  settings jsonb,
  settings_catalog_version text,
  has_voice_section boolean
)
language sql
stable
security definer
set search_path = ''
as $$
-- m3b:cand_lobby
  select i.status, i.adult_confirmed_by_inviter, i.adult_self_declared, i.expires_at, i.session_id, v.id,
    v.ruleset_version_id, n.id, n.body_template, v.total_time_seconds, c.id,
    n.version, h.id, h.body_template,
    p.version, p.fiduciary_legal_name, p.grievance_contact, p.support_email, p.support_whatsapp,
    r.signal_settings, coalesce(x.policy_max_pct, p.extra_time_auto_approve_max_pct),
    exists (select 1 from public.accommodations as a where a.org_id = i.org_id and a.invitation_id = i.id),
    x.status, x.requested_pct, x.granted_pct, x.decision_due_at,
    r.settings, r.catalog_version,
    exists (
      select 1 from public.sections as s where s.org_id = v.org_id and s.test_version_id = v.id and s.format = 'voice'
    )
  from public.invitations as i
  join public.test_versions as v on v.org_id = i.org_id and v.id = i.test_version_id
  join public.ruleset_versions as r on r.org_id = v.org_id and r.id = v.ruleset_version_id
  join public.notice_versions as n on n.org_id = v.org_id and n.id = v.notice_version_id
  join public.org_policies as p on p.org_id = i.org_id
  left join public.notice_versions as h on h.org_id = n.org_id and h.notice_key = n.notice_key and h.version = n.version
    and h.language = 'hi'
  left join public.consents as c on c.org_id = i.org_id and c.invitation_id = i.id and c.event = 'granted'
  left join public.extra_time_requests as x on x.org_id = i.org_id and x.invitation_id = i.id
  where (select private.cand_typ()) = 'lobby'
    and i.org_id = (select private.cand_org_id())
    and i.id = (select private.cand_invitation_id())
    and i.candidate_id = (select private.cand_candidate_id())
$$;
