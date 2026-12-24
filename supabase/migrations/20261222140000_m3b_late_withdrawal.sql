-- M3b, found by the Wave 1 reviews (docs/progress/m3b-wave1-preflight.md W1-11).
-- 1. sessions_guard and sessions_closed_need_request: a session that ended, whose candidate withdrew afterwards and whose
--    invitation expired or was revoked before the withdrawal was recorded, can be stored together with that withdrawal.
-- 2. message_send_context: a message that was already queued when the candidate withdrew is not sent.
set local lock_timeout = '5s';

-- sessions_guard (from 20261222110000; one condition changed, its locks are unchanged).
create or replace function private.sessions_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:sessions_guard
declare
  v_status public.invitation_status;
  v_inviter boolean;
  v_self boolean;
  v_ws uuid;
  v_test uuid;
  v_total int;
  v_grant int;
  v_ended_withdrawn boolean;
begin
  if current_setting('role') is distinct from 'trace_worker' then
    raise exception 'TRACE_GUARD: sessions are written by the mirror only' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    if new.report_release_due_at is not null then
      raise exception 'TRACE_GUARD: the report date is set by the database' using errcode = '42501';
    end if;
    select i.status, i.adult_confirmed_by_inviter, i.adult_self_declared, i.workspace_id, i.test_id
      into v_status, v_inviter, v_self, v_ws, v_test
    from public.invitations as i where i.org_id = new.org_id and i.id = new.invitation_id for share;
    if not found then
      raise exception 'TRACE_GUARD: invitation not found' using errcode = '23503';
    end if;
    -- After an outage a withdrawal from the status page can land before the final mirror (W0-24). With its request, a session
    -- that has ended is still stored, for a withdrawn, expired or revoked invitation: its row is how M7 finds the files to delete.
    -- It is never scored or banded (section 8).
    v_ended_withdrawn := coalesce(
      new.state in ('submitted', 'auto_submitted', 'suspended_awaiting_reschedule', 'withdrawn') and exists (
        select 1 from public.withdrawal_requests as w where w.org_id = new.org_id and w.invitation_id = new.invitation_id
      ), false);
    -- A row in state withdrawn is itself the proof, before its request: the mirror derives that request from the row. Any
    -- other ended session of an expired or revoked invitation needs its request when the transaction commits
    -- (sessions_closed_need_request): the mirror writes the row first, because the request's stage is derived from it.
    if v_status = 'blocked_age' or (v_status in ('expired', 'revoked') and not v_ended_withdrawn
      and new.state not in ('submitted', 'auto_submitted', 'suspended_awaiting_reschedule', 'withdrawn')) then
      raise exception 'TRACE_GUARD: no session for a blocked, expired or revoked invitation' using errcode = '42501';
    end if;
    -- The candidate withdrew (B-27): otherwise only the session they withdrew from is still mirrored.
    if v_status = 'withdrawn' and new.state is distinct from 'withdrawn' and not v_ended_withdrawn then
      raise exception 'TRACE_GUARD: a withdrawn invitation takes no other session' using errcode = '42501';
    end if;
    -- Rule 9: both adult answers (the consent guard already required them; checked again here).
    if v_inviter is false or v_self is not true then
      raise exception 'TRACE_GUARD: a session needs both adult answers' using errcode = '42501';
    end if;
    new.workspace_id := v_ws;
    new.test_id := v_test;
  else
    if new.id is distinct from old.id or new.org_id is distinct from old.org_id
      or new.workspace_id is distinct from old.workspace_id or new.test_id is distinct from old.test_id
      or new.test_version_id is distinct from old.test_version_id
      or new.ruleset_version_id is distinct from old.ruleset_version_id
      or new.invitation_id is distinct from old.invitation_id or new.consent_id is distinct from old.consent_id
      or new.adult_confirmed_at_start is distinct from old.adult_confirmed_at_start
      or new.started_at is distinct from old.started_at
      or new.receipt_ref is distinct from old.receipt_ref or new.created_at is distinct from old.created_at
      or new.connectivity_policy is distinct from old.connectivity_policy
      -- Every mirror carries the extra time, so it is fixed from the first row on (DB-17).
      or new.extra_time_seconds is distinct from old.extra_time_seconds
      or new.report_release_due_at is distinct from old.report_release_due_at
      or (old.accommodation_applied and new.accommodation_applied is distinct from old.accommodation_applied)
      or (old.device_policy is not null and new.device_policy is distinct from old.device_policy)
      or (old.device_tier is not null and new.device_tier is distinct from old.device_tier)
      or (old.input_method is not null and new.input_method is distinct from old.input_method)
      or (old.monitoring_level is not null and new.monitoring_level is distinct from old.monitoring_level)
      or (old.submitted_at is not null and new.submitted_at is distinct from old.submitted_at)
      or (old.submit_kind is not null and new.submit_kind is distinct from old.submit_kind)
      or (old.suspended_at is not null and new.suspended_at is distinct from old.suspended_at) then
      raise exception 'TRACE_GUARD: session pins, times, policy and receipt are set once' using errcode = '42501';
    end if;
    if old.state in ('submitted', 'auto_submitted') then
      raise exception 'TRACE_GUARD: a submitted session is terminal' using errcode = '42501';
    end if;
    if old.state = 'withdrawn' then
      raise exception 'TRACE_GUARD: a withdrawn session is terminal' using errcode = '42501';
    end if;
    if old.state = 'suspended_awaiting_reschedule' and new.state is distinct from old.state then
      raise exception 'TRACE_GUARD: a suspended session stays suspended' using errcode = '42501';
    end if;
    -- Forward-only: every update carries a higher mirror_seq (equal or lower is refused here; mirror_session turns it
    -- into 'duplicate' before it reaches the table, and the progress consumer into a no-op).
    if new.mirror_seq <= old.mirror_seq then
      raise exception 'TRACE_GUARD: mirror_seq moves forward only' using errcode = '42501';
    end if;
    if new.server_deadline_at < old.server_deadline_at then
      raise exception 'TRACE_GUARD: the deadline never moves back' using errcode = '42501';
    end if;
    if new.credited_seconds < old.credited_seconds or new.credited_resumes < old.credited_resumes
      or new.stream_count < old.stream_count or new.outage_count < old.outage_count
      or new.outage_seconds_total < old.outage_seconds_total or new.chain_length < old.chain_length
      or new.last_event_seq < old.last_event_seq or new.relogin_count < old.relogin_count
      or new.outages_near_threshold < old.outages_near_threshold
      or new.paused_edit_refusals < old.paused_edit_refusals or new.nonce_mismatches < old.nonce_mismatches
      or new.clock_regressions < old.clock_regressions then
      raise exception 'TRACE_GUARD: a counter never goes down' using errcode = '42501';
    end if;
    -- A hash chain only grows: another head for a chain of the same length would be another chain.
    if new.chain_head is distinct from old.chain_head and new.chain_length <= old.chain_length then
      raise exception 'TRACE_GUARD: the chain head changes only when the chain grows' using errcode = '42501';
    end if;
  end if;
  select v.total_time_seconds into v_total
  from public.test_versions as v where v.org_id = new.org_id and v.id = new.test_version_id;
  -- B-13, I-M3b-3: extra time stays within the decided grant of this invitation. No request, or one still pending, grants
  -- nothing. A decided request never changes, so it is read without a lock; a row without extra time reads nothing.
  if tg_op = 'INSERT' and new.extra_time_seconds > 0 then
    select r.granted_pct into v_grant
    from public.extra_time_requests as r where r.org_id = new.org_id and r.invitation_id = new.invitation_id;
    if new.extra_time_seconds > v_total * coalesce(v_grant, 0) / 100 then
      raise exception 'TRACE_GUARD: the extra time is past the grant' using errcode = '42501';
    end if;
  end if;
  if new.server_deadline_at > new.started_at
    + make_interval(secs => v_total + new.extra_time_seconds + (select p.credit_max_seconds from private.conn_policy(new.connectivity_policy) as p)) then
    raise exception 'TRACE_GUARD: the deadline is past the cap' using errcode = '42501';
  end if;
  -- B-29: the date the candidate is told. submitted_at is set once, so this is too.
  if new.submitted_at is not null then
    new.report_release_due_at := new.submitted_at + interval '7 days';
  end if;
  return new;
end
$$;

-- What the guard can no longer refuse at the insert is refused at the commit, so nothing new can be stored.
create function private.sessions_closed_need_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
      select 1 from public.invitations as i
      where i.org_id = new.org_id and i.id = new.invitation_id and i.status in ('expired', 'revoked')
    ) and not exists (
      select 1 from public.withdrawal_requests as w where w.org_id = new.org_id and w.invitation_id = new.invitation_id
    ) then
    raise exception 'TRACE_GUARD: no session for a closed invitation without a withdrawal' using errcode = '42501';
  end if;
  return null;
end
$$;
revoke execute on function private.sessions_closed_need_request() from public, anon, authenticated, service_role;
create constraint trigger sessions_closed_need_request after insert on public.sessions
  deferrable initially deferred for each row execute function private.sessions_closed_need_request();
alter table public.sessions enable always trigger sessions_closed_need_request;

-- message_send_context (from 20261027060000; one column changed). A withdrawal cancels planned messages. One already claimed
-- gets the status `withdrawn` here, also when the invitation does not say so (after the end, or a lost start): the sender
-- closes it at once, as for any invitation that is over.
create or replace function private.message_send_context(p_org uuid, p_message uuid, p_claim uuid)
returns table (
  message_id uuid,
  invitation_id uuid,
  purpose text,
  channel text,
  template_id uuid,
  language text,
  idempotency_key text,
  attempts smallint,
  invitation_status public.invitation_status,
  drive_mode public.drive_mode,
  drive_status public.drive_status,
  slot_starts_at timestamptz,
  deadline_at timestamptz,
  duration_seconds int,
  test_name text,
  org_name text,
  full_name_ct text,
  name_key_version int,
  email_ct text,
  contact_key_version int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
-- m3b:message_send_context
begin
  perform private.messaging_worker_check(p_org);
  return query
  select m.id, m.invitation_id, m.purpose, m.channel, m.template_id, i.language, m.idempotency_key, m.attempts,
    case when exists (
      select 1 from public.withdrawal_requests as w where w.org_id = m.org_id and w.invitation_id = m.invitation_id
    ) then 'withdrawn' else i.status end, d.mode, d.status, s.starts_at, d.deadline_at, v.total_time_seconds, t.name, o.name, c.full_name_ct, c.key_version,
    cc.email_ct, cc.key_version
  from public.outbound_messages as m
  join public.invitations as i on i.org_id = m.org_id and i.id = m.invitation_id
  join public.drives as d on d.org_id = m.org_id and d.id = m.drive_id
  left join public.slots as s on s.org_id = i.org_id and s.id = i.slot_id
  join public.test_versions as v on v.org_id = i.org_id and v.id = i.test_version_id
  join public.tests as t on t.org_id = i.org_id and t.id = i.test_id
  join public.orgs as o on o.id = m.org_id
  join public.candidates as c on c.org_id = i.org_id and c.id = i.candidate_ref_id
  join public.candidate_contacts as cc on cc.org_id = i.org_id and cc.candidate_id = i.candidate_ref_id
  where m.org_id = p_org and m.id = p_message and m.status = 'queued' and m.claim_id = p_claim;
end
$$;
