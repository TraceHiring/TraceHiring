-- M3a-b: the candidate gateway's database side (spec specs/m3a-session-authority.md revision 3 §4.1, §4.3 to §4.6;
-- decisions A-16 to A-18 and A-26; binding rows §1.6 DB-3, DB-9 to DB-12 and §1.7 DB2-3, DB2-5; lead ruling L7; ADR-030).
-- Provisional timestamp (A-27): re-timestamped after the newest M2 file before M3a CLOSE if one lands later.
--
-- The gateway logs in, sets role trace_candidate and writes the verified claims to request.jwt.claims; everything below
-- trusts those claims and nothing else. trace_api keeps every D1 to M2 grant and every rule (A-17).
-- 1. private.audit gains p_candidate_id (A-26). 2. The claim readers, cand_lobby and consent_grant_exp.
-- 3. invitations_guard and consents_guard gain a trace_candidate path. 4. consent_mints_session: the session id and its
-- grant are written in the consent's own transaction (A-18). 5. Grants and policies of trace_candidate.

-- ===== 0. No temporary objects (I-M3a-7) =====
-- PUBLIC may create temporary objects by default, and PostgreSQL looks for a TYPE name in pg_temp first even under
-- search_path = '', so a role with raw SQL could put its own function behind a type that a DEFINER function names, and
-- run it as the owner. No role of ours needs a temporary object (MT-16 temp_privilege); the owner keeps the privilege.
do $$
begin
  execute format('revoke temporary on database %I from public', current_database());
end
$$;

-- ===== 1. private.audit with the candidate's id (A-26, DB2-5) =====
-- DROP + CREATE: adding a parameter with CREATE OR REPLACE would leave two overloads, and every caller ambiguous. The new
-- parameter is last, so positional calls keep their meaning.
drop function private.audit(uuid, text, text, uuid, jsonb, uuid, public.actor_kind, uuid, public.org_role[], uuid);
create function private.audit(
  p_org_id uuid,
  p_action text,
  p_object_table text,
  p_object_id uuid,
  p_details jsonb,
  p_workspace_id uuid default null,
  p_actor_kind public.actor_kind default null,
  p_actor_user_id uuid default null,
  p_actor_roles public.org_role[] default null,
  p_staff_grant_id uuid default null,
  p_candidate_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_operator boolean := private.is_operator();
  v_kind public.actor_kind;
  v_user uuid;
  v_roles public.org_role[];
begin
  if p_actor_kind is not null then
    v_kind := p_actor_kind;
    v_user := p_actor_user_id;
    v_roles := coalesce(p_actor_roles, '{}');
  elsif v_operator then
    v_kind := 'system';
    v_user := null;
    v_roles := '{}';
  else
    v_kind := 'org_user';
    v_user := (select auth.uid());
    v_roles := private.caller_roles(p_org_id);
  end if;

  insert into public.audit_log (
    org_id, actor_kind, actor_user_id, actor_roles, action, object_table, object_id, candidate_id,
    workspace_id, request_id, staff_grant_id, details
  ) values (
    p_org_id, v_kind, v_user, v_roles, p_action, p_object_table, p_object_id, p_candidate_id,
    p_workspace_id, nullif(current_setting('trace.request_id', true), '')::uuid,
    p_staff_grant_id, coalesce(p_details, '{}'::jsonb)
  );
end
$$;
revoke execute on function private.audit(uuid, text, text, uuid, jsonb, uuid, public.actor_kind, uuid, public.org_role[], uuid, uuid)
  from public, anon, authenticated, service_role;

-- ===== 2. The claim readers (A-16, DB-12) =====
-- INVOKER and STABLE, called once per statement through (select ...). Null unless the claims are valid JSON and the value is
-- a lower-case uuid (or one of the three token types), so a policy or guard that compares one with
-- `is distinct from` refuses and one that compares it with `=` matches nothing. They are the only functions reachable by
-- trace_candidate that name the claims (MT-16).
create function private.cand_org_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select case when c.v ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then c.v::uuid end
  from (
    select case when pg_catalog.pg_input_is_valid(s.claims, 'jsonb') then s.claims::jsonb ->> 'org_id' end as v
    from (select current_setting('request.jwt.claims', true) as claims) as s
  ) as c
$$;
revoke execute on function private.cand_org_id() from public, anon, authenticated, service_role;
grant execute on function private.cand_org_id() to trace_candidate;

create function private.cand_invitation_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select case when c.v ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then c.v::uuid end
  from (
    select case when pg_catalog.pg_input_is_valid(s.claims, 'jsonb') then s.claims::jsonb ->> 'invitation_id' end as v
    from (select current_setting('request.jwt.claims', true) as claims) as s
  ) as c
$$;
revoke execute on function private.cand_invitation_id() from public, anon, authenticated, service_role;
grant execute on function private.cand_invitation_id() to trace_candidate;

create function private.cand_candidate_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select case when c.v ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then c.v::uuid end
  from (
    select case when pg_catalog.pg_input_is_valid(s.claims, 'jsonb') then s.claims::jsonb ->> 'candidate_id' end as v
    from (select current_setting('request.jwt.claims', true) as claims) as s
  ) as c
$$;
revoke execute on function private.cand_candidate_id() from public, anon, authenticated, service_role;
grant execute on function private.cand_candidate_id() to trace_candidate;

create function private.cand_typ()
returns text
language sql
stable
set search_path = ''
as $$
  select case when c.v in ('lobby', 'session', 'portal') then c.v end
  from (
    select case when pg_catalog.pg_input_is_valid(s.claims, 'jsonb') then s.claims::jsonb ->> 'typ' end as v
    from (select current_setting('request.jwt.claims', true) as claims) as s
  ) as c
$$;
revoke execute on function private.cand_typ() from public, anon, authenticated, service_role;
grant execute on function private.cand_typ() to trace_candidate;

-- cand_lobby: what the lobby shows and the consent is rendered from, for the invitation a lobby token names. DEFINER, so the
-- candidate needs no grant on test_versions or notice_versions.
create function private.cand_lobby()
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
  consent_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select i.status, i.adult_confirmed_by_inviter, i.adult_self_declared, i.expires_at, i.session_id, v.id,
    v.ruleset_version_id, n.id, n.body_template, v.total_time_seconds, c.id
  from public.invitations as i
  join public.test_versions as v on v.org_id = i.org_id and v.id = i.test_version_id
  join public.notice_versions as n on n.org_id = v.org_id and n.id = v.notice_version_id
  left join public.consents as c on c.org_id = i.org_id and c.invitation_id = i.id and c.event = 'granted'
  where (select private.cand_typ()) = 'lobby'
    and i.org_id = (select private.cand_org_id())
    and i.id = (select private.cand_invitation_id())
    and i.candidate_id = (select private.cand_candidate_id())
$$;
revoke execute on function private.cand_lobby() from public, anon, authenticated, service_role;
grant execute on function private.cand_lobby() to trace_candidate;

-- consent_grant_exp (A-18; M2 R5-66 a): when the session token of a consent given now may last be minted: 5,460 s from now,
-- or 60 s after the last start the drive allows, whichever comes first. Null for a D1 row, which has no window. Not
-- invitation_window: that one is bound to the api's org context, which the gateway does not set.
create function private.consent_grant_exp(p_org uuid, p_invitation uuid)
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_drive uuid;
  v_last_start timestamptz;
begin
  select i.drive_id,
    case when d.mode = 'scheduled' then s.starts_at + make_interval(mins => s.start_window_minutes)
         else private.drive_end(d.org_id, d.id) end
    into v_drive, v_last_start
  from public.invitations as i
  left join public.drives as d on d.org_id = i.org_id and d.id = i.drive_id
  left join public.slots as s on s.org_id = i.org_id and s.id = i.slot_id
  where i.org_id = p_org and i.id = p_invitation;
  if not found then
    raise exception 'TRACE_GUARD: invitation not found' using errcode = '23503';
  end if;
  if v_drive is null then
    return null;
  end if;
  if v_last_start is null then
    raise exception 'TRACE_GUARD: the invitation has no start window' using errcode = '42501';
  end if;
  return least(now() + interval '5460 seconds', v_last_start + interval '60 seconds');
end
$$;
revoke execute on function private.consent_grant_exp(uuid, uuid) from public, anon, authenticated, service_role;

-- ===== 3a. invitations_guard (from 20261027050000:881-1140; new: the trace_candidate case of session_grant_exp and the
-- trace_candidate branch at the end) =====
create or replace function private.invitations_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := current_setting('role');
  v_old_rank int;
  v_new_rank int;
  v_changed text[];
  v_live_grant boolean;
begin
  select coalesce(array_agg(n.key), '{}') into v_changed
  from jsonb_each(to_jsonb(new)) as n join jsonb_each(to_jsonb(old)) as o on o.key = n.key
  where n.value is distinct from o.value;
  -- R5-42: callers cannot be identified inside a DEFINER, so the rule is value-based: expires_at may move forward to
  -- exactly the drive end + 7 days (what the drives/slots trigger writes), for a drive row: alone, or (M2-REV-20) in one
  -- write with the next plan_no that leaves reminders_stale set (already set, and so not a change, when a second
  -- extension comes before the messaging worker's pass).
  if v_changed @> array['expires_at'] and new.drive_id is not null and new.expires_at > old.expires_at
    and new.expires_at = private.drive_end(new.org_id, new.drive_id) + interval '7 days'
    and (
      v_changed = array['expires_at']
      or (v_changed <@ array['expires_at', 'plan_no', 'reminders_stale']
          and new.plan_no = old.plan_no + 1 and new.reminders_stale)
    ) then
    return new;
  end if;
  -- M2-REV-20: private.replan_stale_reminders clears the mark, alone, once it has re-planned the reminders.
  if v_changed = array['reminders_stale'] and old.reminders_stale
    and (v_role = 'trace_messaging_worker' or private.is_operator()) then
    return new;
  end if;
  if v_changed && array['id', 'org_id', 'workspace_id', 'test_id', 'test_version_id', 'candidate_id', 'candidate_label',
      'contact_email', 'adult_confirmed_by_inviter', 'expires_at', 'created_by', 'created_at', 'drive_id', 'upload_id',
      'upload_row_no', 'candidate_ref_id', 'email_bidx', 'phone_bidx', 'language', 'channels',
      'shared_contact_confirmed_by', 'plan_no', 'reminders_stale']
    or (v_role is distinct from 'trace_messaging_worker' and v_changed && array['link_token_hash', 'token_version']) then
    raise exception 'TRACE_GUARD: invitation identity, pin, contact and inviter answer are immutable'
      using errcode = '42501';
  end if;
  -- An update that changes nothing is a no-op (a retried sessionStarted with the stored started_at, L-17).
  if v_changed = '{}' then
    return new;
  end if;
  if old.status in ('submitted', 'expired', 'revoked', 'blocked_age') then
    raise exception 'TRACE_GUARD: the invitation is in a terminal state' using errcode = '42501';
  end if;
  -- Set-once columns.
  if (old.session_id is not null and new.session_id is distinct from old.session_id)
    or (old.started_at is not null and new.started_at is distinct from old.started_at)
    or (old.adult_self_declared is not null and new.adult_self_declared is distinct from old.adult_self_declared)
    or (old.age_block_source is not null and new.age_block_source is distinct from old.age_block_source) then
    raise exception 'TRACE_GUARD: session_id, started_at and the age answer are set once' using errcode = '42501';
  end if;
  -- session_grant_exp (R5-5, R5-41, R5-65 e, R5-66 a, b): defaulted when session_id is set alone (old code, every
  -- fixture), else set by trace_api with or after session_id, forward only, never past now() + 16,200 s.
  if old.session_id is null and new.session_id is not null and new.session_grant_exp is null then
    new.session_grant_exp := now() + interval '16200 seconds';
  elsif new.session_grant_exp is distinct from old.session_grant_exp then
    if new.session_id is null then
      raise exception 'TRACE_GUARD: session_grant_exp needs the session id' using errcode = '42501';
    end if;
    if old.session_grant_exp is not null
      and (new.session_grant_exp is null or new.session_grant_exp < old.session_grant_exp) then
      raise exception 'TRACE_GUARD: session_grant_exp moves forward only' using errcode = '42501';
    end if;
    if new.session_grant_exp > now() + interval '16200 seconds' then
      raise exception 'TRACE_GUARD: session_grant_exp is past the cap' using errcode = '42501';
    end if;
    -- M3a (DB-3, R5-42's value rule): the candidate path sets it once, with the session id its consent mints, and only to
    -- the formula value (null for a D1 row, so never explicitly there).
    if v_role = 'trace_candidate' then
      if old.session_id is not null
        or new.session_grant_exp is distinct from private.consent_grant_exp(new.org_id, new.id) then
        raise exception 'TRACE_GUARD: session_grant_exp follows the consent' using errcode = '42501';
      end if;
    elsif v_role is distinct from 'trace_api' then
      raise exception 'TRACE_GUARD: only the api sets session_grant_exp' using errcode = '42501';
    end if;
    if new.drive_id is not null and old.status not in ('otp_verified', 'started') then
      raise exception 'TRACE_GUARD: session_grant_exp moves only for a consented or started invitation'
        using errcode = '42501';
    end if;
  end if;
  -- R4-4: a grant is live while its expiry has not passed or a sessions row exists; no revoke or expiry strands it.
  v_live_grant := old.session_id is not null and (
    old.session_grant_exp is null or now() <= old.session_grant_exp
    or exists (select 1 from public.sessions as s where s.org_id = old.org_id and s.invitation_id = old.id)
  );
  -- R4-2: every slot move bumps plan_no, so reminders planned for an earlier visit to a slot never collide.
  if new.slot_id is distinct from old.slot_id then
    new.plan_no := old.plan_no + 1;
    -- M2-FIX-N1 (R2-22): lock the old and the new slot in id order here, BEFORE the row is written. The immediate FK
    -- invitations_slot_fk check (an AFTER RI trigger that fires before invitations_book by name) takes FOR KEY SHARE on
    -- the target slot; without this, two opposite moves (s1 -> s2 and s2 -> s1) each key-share their own target and
    -- then deadlock on invitations_book's id-ordered FOR UPDATE. FOR UPDATE (not NO KEY UPDATE) so that a concurrent
    -- FK check waits here instead of slipping in. Covers the staff move, reschedule_invitation and self_reschedule.
    -- Only the invitation's own drive's slots (A-review sec F2): this runs before the role checks, so a slot of another
    -- drive or workspace is never locked on behalf of a caller who is refused below (the FK refuses that move anyway).
    perform 1 from public.slots as s
    where s.org_id = new.org_id and s.drive_id = new.drive_id
      and s.id in (old.slot_id, new.slot_id)
    order by s.id
    for update;
  end if;

  if v_role = 'authenticated' then
    -- D1: revoke from created|sent; M2 drive rows also from otp_verified (R3-3), and slot moves (reschedule_invitation)
    -- and the "Resend invite" counter (R3-1).
    if not (v_changed <@ array['status', 'slot_id', 'invite_resend_no'])
      or ('status' = any (v_changed) and v_changed && array['slot_id', 'invite_resend_no'])
      or (new.drive_id is null and v_changed && array['slot_id', 'invite_resend_no']) then
      raise exception 'TRACE_GUARD: org users may only revoke an invitation' using errcode = '42501';
    end if;
    if 'status' = any (v_changed) then
      if new.status <> 'revoked' or (old.status not in ('created', 'sent')
                                     and not (new.drive_id is not null and old.status = 'otp_verified')) then
        raise exception 'TRACE_GUARD: org users may revoke only a created or sent invitation' using errcode = '42501';
      end if;
      if new.drive_id is not null and v_live_grant then
        raise exception 'TRACE_GUARD: a live session grant blocks this change' using errcode = '42501';
      end if;
      return new;
    end if;
    -- M2-REV-1: a slot move or a resend plans and sends a message, so it needs a scheduled drive; a revoke (above) does
    -- not (R5-59 "Revoke all invitations not yet started" runs on a cancelled drive).
    if not exists (
      select 1 from public.drives as d where d.org_id = new.org_id and d.id = new.drive_id and d.status = 'scheduled'
    ) then
      raise exception 'TRACE_GUARD: the drive is not scheduled' using errcode = '42501';
    end if;
    if 'slot_id' = any (v_changed) then
      if old.status not in ('created', 'sent') then
        raise exception 'TRACE_GUARD: only a created or sent invitation can be moved' using errcode = '42501';
      end if;
      if new.slot_id is null then
        raise exception 'TRACE_GUARD: a scheduled-mode drive invitation needs a slot' using errcode = '42501';
      end if;
    end if;
    if 'invite_resend_no' = any (v_changed)
      and (new.invite_resend_no <> old.invite_resend_no + 1 or old.status not in ('created', 'sent')) then
      raise exception 'TRACE_GUARD: a resend bumps the counter by one for a created or sent invitation'
        using errcode = '42501';
    end if;
    return new;

  elsif v_role = 'trace_api' then
    -- M2 self-reschedule (private.self_reschedule, M2-11): the slot moves only with the one-time counter.
    if v_changed && array['slot_id', 'self_reschedules_used'] then
      if new.drive_id is null or not (v_changed <@ array['slot_id', 'self_reschedules_used'])
        or not ('slot_id' = any (v_changed)) or new.slot_id is null
        or old.self_reschedules_used <> 0 or new.self_reschedules_used <> 1
        or old.status not in ('created', 'sent', 'otp_verified') then
        raise exception 'TRACE_GUARD: the api moves a slot only through the one self-reschedule' using errcode = '42501';
      end if;
      -- R4-4 (Wave 2 B2 review DB-B2-3): a live session grant blocks the self-reschedule here too, not only in the api.
      if v_live_grant then
        raise exception 'TRACE_GUARD: a live session grant blocks this change' using errcode = '42501';
      end if;
      return new;
    end if;
    -- Rule 9: a self-declared minor always blocks, whatever status the caller sent.
    if new.adult_self_declared is false and old.adult_self_declared is null then
      new.status := 'blocked_age';
      new.age_block_source := 'self_declared';
    end if;
    if new.age_block_source is distinct from old.age_block_source
      and not (new.status = 'blocked_age' and new.age_block_source = 'self_declared'
               and new.adult_self_declared is false) then
      raise exception 'TRACE_GUARD: age_block_source follows the self-declared answer' using errcode = '42501';
    end if;
    if new.status is distinct from old.status then
      v_old_rank := case old.status
        when 'created' then 1 when 'sent' then 2 when 'otp_verified' then 3 when 'started' then 4 end;
      v_new_rank := case new.status
        when 'created' then 1 when 'sent' then 2 when 'otp_verified' then 3 when 'started' then 4
        when 'submitted' then 5 end;
      if new.status in ('sent', 'otp_verified', 'started') then
        if v_new_rank <= v_old_rank then
          raise exception 'TRACE_GUARD: invitation status moves forward only' using errcode = '42501';
        end if;
      elsif new.status = 'expired' then
        if new.drive_id is null then
          -- L-32: a lazy expiry lands only before consent minted the session id (D1 rows, R5-48).
          if old.session_id is not null or new.session_id is not null then
            raise exception 'TRACE_GUARD: an invitation with a session cannot expire' using errcode = '42501';
          end if;
        else
          -- R3-3, R4-4: drive rows expire from created|sent|otp_verified, and with a session id only after the grant.
          if old.status not in ('created', 'sent', 'otp_verified') then
            raise exception 'TRACE_GUARD: the api cannot set this invitation status' using errcode = '42501';
          end if;
          if v_live_grant then
            raise exception 'TRACE_GUARD: a live session grant blocks this change' using errcode = '42501';
          end if;
        end if;
      elsif new.status = 'blocked_age' then
        if new.adult_self_declared is not false then
          raise exception 'TRACE_GUARD: blocked_age needs a self-declared minor' using errcode = '42501';
        end if;
      else
        raise exception 'TRACE_GUARD: the api cannot set this invitation status' using errcode = '42501';
      end if;
      if new.status = 'started' then
        -- L-12/L-17: only via sessionStarted after SessionDO.start acknowledged: session id, consent, adult answers
        -- and the DO's started_at.
        if new.session_id is null or new.started_at is null then
          raise exception 'TRACE_GUARD: started needs the session id and the DO start time' using errcode = '42501';
        end if;
        if new.adult_self_declared is not true or new.adult_confirmed_by_inviter is false then
          raise exception 'TRACE_GUARD: started needs an adult self-declaration' using errcode = '42501';
        end if;
        if not exists (
          select 1 from public.consents as c where c.org_id = new.org_id and c.invitation_id = new.id
        ) then
          raise exception 'TRACE_GUARD: started needs a consent' using errcode = '42501';
        end if;
      end if;
    end if;
    if new.started_at is distinct from old.started_at and not (new.status = 'started' and old.status <> 'started') then
      raise exception 'TRACE_GUARD: started_at is set only with the started transition' using errcode = '42501';
    end if;
    if new.session_id is distinct from old.session_id and not exists (
      select 1 from public.consents as c where c.org_id = new.org_id and c.invitation_id = new.id
    ) then
      raise exception 'TRACE_GUARD: the session id is minted only after consent' using errcode = '42501';
    end if;
    return new;

  elsif v_role = 'trace_worker' then
    -- The mirror sets submitted only, from any non-terminal state, once the sessions row is submitted (L-35; M3a: the row
    -- exists from the start, and a suspended one waits for its reschedule, rule 2). No sweep ever expires an invitation
    -- (R5-6).
    if new.session_id is distinct from old.session_id or new.started_at is distinct from old.started_at
      or new.adult_self_declared is distinct from old.adult_self_declared
      or new.age_block_source is distinct from old.age_block_source
      or new.status is distinct from 'submitted' or v_changed && array['slot_id', 'session_grant_exp'] then
      raise exception 'TRACE_GUARD: the mirror may only set submitted' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.sessions as s
      where s.org_id = new.org_id and s.invitation_id = new.id and s.state in ('submitted', 'auto_submitted')
    ) then
      raise exception 'TRACE_GUARD: submitted needs a submitted session' using errcode = '42501';
    end if;
    return new;

  elsif v_role = 'trace_messaging_worker' then
    -- Reached only through private.rotate_link_for_send / private.record_send (DEFINER; no UPDATE grant, R5-42):
    -- rotate the link (token_version + 1) and move a drive row created -> sent (R2-4, R2-16, R3-6).
    if new.drive_id is null or not (v_changed <@ array['link_token_hash', 'token_version', 'status']) then
      raise exception 'TRACE_GUARD: the messaging worker may only rotate the link and mark a drive invitation sent'
        using errcode = '42501';
    end if;
    if ('link_token_hash' = any (v_changed)) <> ('token_version' = any (v_changed))
      or ('token_version' = any (v_changed) and new.token_version <> old.token_version + 1) then
      raise exception 'TRACE_GUARD: a link rotation bumps token_version by one' using errcode = '42501';
    end if;
    if 'status' = any (v_changed) and not (old.status = 'created' and new.status = 'sent') then
      raise exception 'TRACE_GUARD: the messaging worker may only mark a created invitation sent' using errcode = '42501';
    end if;
    return new;

  elsif v_role = 'trace_candidate' then
    -- M3a candidate gateway (A-16 to A-18, DB2-3): only the candidate's own invitation, only under a lobby token. RLS and
    -- the column grants say so too; this also holds inside a SECURITY DEFINER function. A NULL claim refuses (DB-12).
    if new.org_id is distinct from private.cand_org_id() or new.id is distinct from private.cand_invitation_id()
      or new.candidate_id is distinct from private.cand_candidate_id() or private.cand_typ() is distinct from 'lobby' then
      raise exception 'TRACE_GUARD: the invitation is outside the claims' using errcode = '42501';
    end if;
    -- A lobby token lives longer than its link or drive window may (DB-S-4): both end here, in the same words. A D1 row has
    -- no window (null).
    if now() >= new.expires_at or private.consent_grant_exp(new.org_id, new.id) <= now() then
      raise exception 'TRACE_GUARD: the invitation is outside the claims' using errcode = '42501';
    end if;
    -- Both writes below come after the one-time code and before the start.
    if old.status is distinct from 'otp_verified' or new.adult_confirmed_by_inviter is false then
      raise exception 'TRACE_GUARD: the invitation is not ready for this answer' using errcode = '42501';
    end if;
    if 'adult_self_declared' = any (v_changed) and v_changed <@ array['adult_self_declared', 'status', 'age_block_source'] then
      -- (a) The age answer, once (rule 9): a minor is blocked whatever else the statement says; an adult answer changes
      -- nothing else.
      if new.adult_self_declared is false then
        new.status := 'blocked_age';
        new.age_block_source := 'self_declared';
        return new;
      end if;
      if new.adult_self_declared is true and v_changed = array['adult_self_declared'] then
        return new;
      end if;
    elsif 'session_id' = any (v_changed) and v_changed <@ array['session_id', 'session_grant_exp'] then
      -- (b) The session id, minted by private.consent_mints_session(). The set-once rule above refuses a second one; a
      -- drive row takes the grant the formula gives, so the default above (now() + 16,200 s) is for D1 rows alone.
      if old.session_id is null and new.adult_self_declared is true
        and (new.drive_id is null or new.session_grant_exp is not distinct from private.consent_grant_exp(new.org_id, new.id))
        and exists (
          select 1 from public.consents as c
          where c.org_id = new.org_id and c.invitation_id = new.id and c.event = 'granted'
        ) then
        return new;
      end if;
    end if;
    raise exception 'TRACE_GUARD: the candidate may only answer the age question' using errcode = '42501';
  end if;

  raise exception 'TRACE_GUARD: this role cannot change an invitation' using errcode = '42501';
end
$$;
revoke execute on function private.invitations_guard() from public, anon, authenticated, service_role;

-- ===== 3b. consents_guard (from 20261014094801:478-531) =====
-- trace_candidate: its own invitation under a lobby token, checked first and refused in the same words whether the
-- invitation exists, is another candidate's or already has a consent, so nothing is learned (DB-10). Then the invitation is
-- locked FOR NO KEY UPDATE, not FOR SHARE: consent_mints_session updates that row in this same statement, and two FOR SHARE
-- holders that both go on to update would deadlock (a double click). The second click waits, then sees the consent: a no-op.
-- trace_api: D1's rules, unchanged.
create or replace function private.consents_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := current_setting('role');
  v_status public.invitation_status;
  v_inviter boolean;
  v_self boolean;
  v_ws uuid;
  v_test uuid;
  v_tv uuid;
  v_notice uuid;
  v_candidate uuid;
  v_expires timestamptz;
begin
  if v_role = 'trace_candidate' then
    if new.org_id is distinct from private.cand_org_id() or new.invitation_id is distinct from private.cand_invitation_id()
      or private.cand_typ() is distinct from 'lobby' then
      raise exception 'TRACE_GUARD: consent is outside the claims' using errcode = '42501';
    end if;
    select i.status, i.adult_confirmed_by_inviter, i.adult_self_declared, i.workspace_id, i.test_id, i.test_version_id,
        i.candidate_id, i.expires_at
      into v_status, v_inviter, v_self, v_ws, v_test, v_tv, v_candidate, v_expires
    from public.invitations as i where i.org_id = new.org_id and i.id = new.invitation_id for no key update;
    if not found or v_candidate is distinct from private.cand_candidate_id() then
      raise exception 'TRACE_GUARD: consent is outside the claims' using errcode = '42501';
    end if;
    -- A replayed consent (double click, retry) is a no-op at any later step: the gateway re-reads the stored row.
    if exists (
      select 1 from public.consents as c
      where c.org_id = new.org_id and c.invitation_id = new.invitation_id and c.event = new.event
    ) then
      return null;
    end if;
    -- No new consent once the link has expired or the grant it would mint has already ended (DB-S-4).
    if now() >= v_expires or private.consent_grant_exp(new.org_id, new.invitation_id) <= now() then
      raise exception 'TRACE_GUARD: consent is outside the claims' using errcode = '42501';
    end if;
  else
    if v_role is distinct from 'trace_api' then
      raise exception 'TRACE_GUARD: consents are recorded by the api only' using errcode = '42501';
    end if;
    -- The org comes first: without it, the replay no-op below would tell an api call scoped to no org (or another org)
    -- whether a consent exists (lead fix 2026-10-14, rls_d1_api "api without an api org cannot insert").
    if new.org_id is distinct from (select private.api_org_id()) then
      raise exception 'TRACE_GUARD: the consent is outside the api org' using errcode = '42501';
    end if;
    -- A replayed consent (double click, retry) is a no-op at any later step: the api re-reads the stored row.
    if exists (
      select 1 from public.consents as c
      where c.org_id = new.org_id and c.invitation_id = new.invitation_id and c.event = new.event
    ) then
      return null;
    end if;
    -- FOR SHARE: a concurrent status change (NO KEY UPDATE) waits for this insert.
    select i.status, i.adult_confirmed_by_inviter, i.adult_self_declared, i.workspace_id, i.test_id, i.test_version_id
      into v_status, v_inviter, v_self, v_ws, v_test, v_tv
    from public.invitations as i where i.org_id = new.org_id and i.id = new.invitation_id for share;
    if not found then
      raise exception 'TRACE_GUARD: invitation not found' using errcode = '23503';
    end if;
  end if;
  if v_status <> 'otp_verified' then
    raise exception 'TRACE_GUARD: consent needs an otp_verified invitation' using errcode = '42501';
  end if;
  if v_inviter is false or v_self is not true then
    raise exception 'TRACE_GUARD: consent needs both adult answers' using errcode = '42501';
  end if;
  select v.notice_version_id into v_notice
  from public.test_versions as v where v.org_id = new.org_id and v.id = v_tv;
  if new.notice_version_id is distinct from v_notice then
    raise exception 'TRACE_GUARD: consent uses the pinned notice of the test version' using errcode = '42501';
  end if;
  new.workspace_id := v_ws;
  new.test_id := v_test;
  new.occurred_at := now();
  return new;
end
$$;
revoke execute on function private.consents_guard() from public, anon, authenticated, service_role;

-- ===== 4. consent_mints_session (A-18) and the candidate's audit rows (A-26) =====
-- Only for a consent the candidate path inserted: one trace_api inserted mints nothing (A-17). The guard above holds the
-- invitation's lock, and invitations_guard checks what is written here by value. The audit row is written here, after the
-- insert, rather than in the BEFORE guard, where ON CONFLICT DO NOTHING could still drop the row it speaks of.
create function private.consent_mints_session()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('role') is distinct from 'trace_candidate' then
    return null;
  end if;
  update public.invitations as i
  set session_id = gen_random_uuid(), session_grant_exp = private.consent_grant_exp(new.org_id, new.invitation_id)
  where i.org_id = new.org_id and i.id = new.invitation_id and i.session_id is null;
  perform private.audit(new.org_id, 'consent.granted', 'consents', new.id,
    jsonb_build_object('invitation_id', new.invitation_id, 'notice_version_id', new.notice_version_id,
      'ruleset_version_id', new.ruleset_version_id),
    new.workspace_id, 'candidate', p_candidate_id => private.cand_candidate_id());
  return null;
end
$$;
revoke execute on function private.consent_mints_session() from public, anon, authenticated, service_role;
create trigger consents_mint_session after insert on public.consents
  for each row execute function private.consent_mints_session();
alter table public.consents enable always trigger consents_mint_session;

-- outbound_messages_audit (from 20261027060000:202-219): a planned message that the candidate's own "under 18" answer
-- cancelled is audited as that candidate. outbound_messages_guard needs no change: it names no role.
create or replace function private.outbound_messages_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := current_setting('role');
begin
  if new.status is distinct from old.status
    and v_role in ('trace_messaging_worker', 'trace_api', 'trace_candidate') then
    perform private.audit(new.org_id, 'message.' || new.status, 'outbound_messages', new.id,
      jsonb_build_object('invitation_id', new.invitation_id, 'purpose', new.purpose, 'old_status', old.status)
        || case when new.last_error_code is not null then jsonb_build_object('error_code', new.last_error_code)
                else '{}'::jsonb end,
      new.workspace_id,
      case when v_role = 'trace_candidate' then 'candidate' else 'system' end::public.actor_kind,
      p_candidate_id => case when v_role = 'trace_candidate' then (
        select i.candidate_id from public.invitations as i where i.org_id = new.org_id and i.id = new.invitation_id
      ) end);
  end if;
  return null;
end
$$;
revoke execute on function private.outbound_messages_audit() from public, anon, authenticated, service_role;

-- ===== 5. trace_candidate: grants and policies (§4.2, §4.4) =====
-- USAGE opens no function: every function in private has its PUBLIC EXECUTE revoked, and trace_candidate holds EXECUTE on the
-- five granted above only. Every read is a column grant (L7), so a column added later stays invisible until granted.
grant usage on schema private to trace_candidate;
grant select (id, org_id, candidate_id, status, adult_confirmed_by_inviter, adult_self_declared, session_id,
  test_version_id, expires_at, started_at, drive_id)
  on public.invitations to trace_candidate;
grant update (adult_self_declared) on public.invitations to trace_candidate;
grant select (id, org_id, workspace_id, test_id, invitation_id, test_version_id, ruleset_version_id, notice_version_id,
  rendered_sha256, language, event, occurred_at)
  on public.consents to trace_candidate;
grant insert (id, org_id, invitation_id, test_version_id, ruleset_version_id, notice_version_id, rendered_sha256, language,
  event)
  on public.consents to trace_candidate;

create policy invitations_select_candidate on public.invitations for select to trace_candidate
  using (
    org_id = (select private.cand_org_id())
    and id = (select private.cand_invitation_id())
    and candidate_id = (select private.cand_candidate_id())
    and (select private.cand_typ()) in ('lobby', 'session', 'portal')
  );
create policy invitations_update_candidate on public.invitations for update to trace_candidate
  using (
    org_id = (select private.cand_org_id())
    and id = (select private.cand_invitation_id())
    and candidate_id = (select private.cand_candidate_id())
    and (select private.cand_typ()) = 'lobby'
  )
  with check (
    org_id = (select private.cand_org_id())
    and id = (select private.cand_invitation_id())
    and candidate_id = (select private.cand_candidate_id())
    and (select private.cand_typ()) = 'lobby'
  );
-- The last condition is under the candidate's own invitations policy, so it binds the candidate id too (consents hold none).
create policy consents_select_candidate on public.consents for select to trace_candidate
  using (
    org_id = (select private.cand_org_id())
    and invitation_id = (select private.cand_invitation_id())
    and invitation_id in (select i.id from public.invitations as i)
    and (select private.cand_typ()) in ('lobby', 'session', 'portal')
  );
create policy consents_insert_candidate on public.consents for insert to trace_candidate
  with check (
    org_id = (select private.cand_org_id())
    and invitation_id = (select private.cand_invitation_id())
    and (select private.cand_typ()) = 'lobby'
  );
