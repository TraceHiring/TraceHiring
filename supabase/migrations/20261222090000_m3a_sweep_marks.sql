-- M3a: sweep memory (specs/m3a-session-authority.md 1.8 W1-14) and the lock of a candidate's consent.
-- 1. private.sweep_marks: which listed rows the sweep already replayed, or found nothing to replay for. A row that can
--    never land would otherwise be listed every minute for good, and 50 of them would hold every slot. Throttling memory
--    only: no state, outcome or score, and losing a mark costs one more replay of an idempotent message.
-- 2. private.sweep_mark: the only writer, called by the jobs cron after a sweep.
-- 3. private.sweep_pending (from 20261211010000:310-368): leaves out rows marked in the last 3 hours.
-- 4. private.consents_guard (from 20261211020000:532-613): the trace_candidate branch locks FOR UPDATE.

-- ===== 1. private.sweep_marks =====
create table private.sweep_marks (
  org_id uuid not null,
  session_id uuid not null,
  stage text not null constraint sweep_marks_stage_check check (stage in ('session_mirror', 'quality_score', 'integrity_band')),
  marked_at timestamptz not null default now(),
  primary key (org_id, session_id, stage),
  -- Cascade: a mark is a hint, so it never blocks the deletion of an invitation.
  foreign key (org_id, session_id) references public.invitations (org_id, session_id) on delete cascade
);
comment on table private.sweep_marks is
  'Rows private.sweep_pending leaves out for 3 hours (W1-14). Written by private.sweep_mark only; ids and a stage name.';
create index sweep_marks_marked_at_idx on private.sweep_marks (marked_at);
-- No policy and no grant: only the owner's two DEFINER functions reach the table.
alter table private.sweep_marks enable row level security;
revoke all on private.sweep_marks from public, anon, authenticated, service_role;

-- ===== 2. private.sweep_mark =====
-- p_marks: [{org_id, session_id, stage}], at most the 500 rows one sweep may list. The time is the database's. A pair no
-- invitation has is left out, not an error. Returns how many rows were marked. Rows are written in invitation id order:
-- a new mark locks its invitation (the foreign key), and invitations_follow_end and drives_cancel_messages lock many
-- invitations in that order. With it, and the purge skipping locked rows, neither they nor two overlapping cron runs can
-- deadlock with this.
create function private.sweep_mark(p_marks jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_marked int;
begin
  if jsonb_typeof(p_marks) is distinct from 'array' then
    raise exception 'TRACE_GUARD: sweep marks are an array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_marks) > 500 then
    raise exception 'TRACE_GUARD: too many sweep marks' using errcode = '22023';
  end if;
  insert into private.sweep_marks as m (org_id, session_id, stage, marked_at)
  select s.org_id, s.session_id, s.stage, now()
  from (
    select distinct i.id, x.org_id, x.session_id, x.stage
    from jsonb_to_recordset(p_marks) as x(org_id uuid, session_id uuid, stage text)
    join public.invitations as i on i.org_id = x.org_id and i.session_id = x.session_id
  ) as s
  order by s.id, s.stage
  on conflict (org_id, session_id, stage) do update set marked_at = excluded.marked_at;
  get diagnostics v_marked = row_count;
  delete from private.sweep_marks as d
  using (
    select e.org_id, e.session_id, e.stage
    from private.sweep_marks as e
    where e.marked_at <= now() - interval '3 hours'
    for update skip locked
  ) as old
  where d.org_id = old.org_id and d.session_id = old.session_id and d.stage = old.stage;
  return v_marked;
end
$$;
revoke execute on function private.sweep_mark(jsonb) from public, anon, authenticated, service_role;
grant execute on function private.sweep_mark(jsonb) to trace_worker;

-- ===== 3. sweep_pending =====
-- The 3 hours are longer than one message lives in the queue (15 retries, 6,930 s, plus its attempts), so a row is not
-- replayed while its last replay may still land. The test sits inside every branch, before the round-robin and the limit,
-- so a marked row frees its slot.
create or replace function private.sweep_pending(p_limit int)
returns table (org_id uuid, session_id uuid, ruleset_version_id uuid, stage text)
language sql
stable
security definer
set search_path = ''
as $$
  select q.org_id, q.session_id, q.ruleset_version_id, q.stage
  from (
    select p.*, row_number() over (partition by p.stage order by p.age_at, p.org_id, p.session_id) as rn
    from (
    -- A started invitation without a sessions row has no policy yet: conn-v1, the only one, gives the credit cap.
    select i.org_id, i.session_id, v.ruleset_version_id, 'session_mirror'::text as stage, i.started_at as age_at
    from public.invitations as i
    join public.test_versions as v on v.org_id = i.org_id and v.id = i.test_version_id
    where i.status = 'started'
      and i.session_id is not null
      and i.started_at is not null
      and i.started_at
        + make_interval(secs => v.total_time_seconds + (select c.credit_max_seconds from private.conn_policy('conn-v1') as c) + 60)
        + interval '15 minutes' < now()
      and not exists (select 1 from public.sessions as s where s.org_id = i.org_id and s.id = i.session_id)
      and not exists (
        select 1 from private.sweep_marks as m
        where m.org_id = i.org_id and m.session_id = i.session_id and m.stage = 'session_mirror' and m.marked_at > now() - interval '3 hours'
      )
    union all
    -- The first bound lets sessions_in_progress_deadline_idx serve the scan; the second is the exact one.
    select s.org_id, s.id, s.ruleset_version_id, 'session_mirror'::text, s.server_deadline_at
    from public.sessions as s
    cross join lateral private.conn_policy(s.connectivity_policy) as c
    where s.state = 'in_progress'
      and s.server_deadline_at < now() - interval '16 minutes'
      and s.server_deadline_at + make_interval(secs => c.credit_max_seconds + 60) + interval '15 minutes' < now()
      and not exists (
        select 1 from private.sweep_marks as m
        where m.org_id = s.org_id and m.session_id = s.id and m.stage = 'session_mirror' and m.marked_at > now() - interval '3 hours'
      )
    union all
    select s.org_id, s.id, s.ruleset_version_id, 'quality_score'::text, coalesce(s.submitted_at, s.server_deadline_at)
    from public.sessions as s
    where s.state in ('submitted', 'auto_submitted')
      and coalesce(s.submitted_at, s.server_deadline_at) + interval '15 minutes' < now()
      and not exists (select 1 from public.quality_cards as q where q.org_id = s.org_id and q.session_id = s.id)
      and not exists (
        select 1 from private.sweep_marks as m
        where m.org_id = s.org_id and m.session_id = s.id and m.stage = 'quality_score' and m.marked_at > now() - interval '3 hours'
      )
    union all
    select s.org_id, s.id, s.ruleset_version_id, 'integrity_band'::text, coalesce(s.submitted_at, s.server_deadline_at)
    from public.sessions as s
    where s.state in ('submitted', 'auto_submitted')
      and coalesce(s.submitted_at, s.server_deadline_at) + interval '15 minutes' < now()
      and (
        not exists (
          select 1 from public.integrity_cards as c
          where c.org_id = s.org_id and c.session_id = s.id and c.ruleset_version_id = s.ruleset_version_id
        )
        or (
          exists (
            select 1 from public.integrity_cards as c
            where c.org_id = s.org_id and c.session_id = s.id and c.review_state = 'awaiting_quality'
          )
          and exists (select 1 from public.quality_cards as q where q.org_id = s.org_id and q.session_id = s.id)
        )
      )
      and not exists (
        select 1 from private.sweep_marks as m
        where m.org_id = s.org_id and m.session_id = s.id and m.stage = 'integrity_band' and m.marked_at > now() - interval '3 hours'
      )
    ) as p
  ) as q
  order by q.rn, q.stage, q.age_at, q.org_id, q.session_id
  limit greatest(coalesce(p_limit, 0), 0)
$$;
revoke execute on function private.sweep_pending(int) from public, anon, authenticated, service_role;
grant execute on function private.sweep_pending(int) to trace_worker;

-- ===== 4. consents_guard =====
-- FOR UPDATE, not FOR NO KEY UPDATE: consent_mints_session then sets session_id, a key column of two unique constraints, in
-- the same transaction, which needs the stronger lock. Taking it at once leaves no lock upgrade to deadlock on.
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
    from public.invitations as i where i.org_id = new.org_id and i.id = new.invitation_id for update;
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
