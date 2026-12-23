-- M3a-a: session authority in Postgres (spec specs/m3a-session-authority.md revision 3 §4.1 to §4.3, §4.5, §4.6; binding
-- rows §1.6 SR-8, DB-1, DB-4 to DB-8, DB-14, DB-16 and §1.7 SR2-4, DB2-1, DB2-4, DB2-5; lead rulings L3 to L7).
-- Provisional timestamp (A-27): re-timestamped after the newest M2 file before M3a CLOSE if one lands later.
--
-- 1. private.conn_policy: the connectivity policy constants the database needs (conn-v1 only).
-- 2. sessions: a fourth state (suspended_awaiting_reschedule), the session-authority columns, NULL-safe CHECKs, and
--    column grants so that the context counters reach neither org users nor the integrity worker (rule 3).
-- 3. sessions_guard: D1's guard, with a deadline and counters that only move forward (D1 froze the deadline).
-- 4. session_disconnects: one append-only row per outage, labelled connectivity, read by the mirror alone in M3a.
-- 5. session_items.nonce_sha256: the hash of the serve nonce.
-- 6. sweep_pending: replays sessions stuck past their cap, and lists only submitted sessions for scoring and banding.
-- 7. The quality and integrity result guards: only a submitted session is scored or banded (I-M3a-4).
-- private.mirror_session keeps its body and its EXECUTE (DB2-1): its in_progress -> final update passes the new guard.

-- ===== 1. Connectivity policy (SR2-4) =====
-- A new policy needs a migration that extends this CASE and relaxes the conn-v1 CHECKs on sessions.
create function private.conn_policy(p_id text, out credit_max_seconds int, out resumes_max int)
returns record
language plpgsql
immutable
set search_path = ''
as $$
begin
  case p_id
    when 'conn-v1' then
      credit_max_seconds := 1800;
      resumes_max := 3;
    else
      raise exception 'TRACE_GUARD: unknown connectivity policy' using errcode = '42501';
  end case;
end
$$;
revoke execute on function private.conn_policy(text) from public, anon, authenticated, service_role;

-- ===== 2. sessions =====
-- The three D1 CHECKs the new state replaces, found by definition (their names are generated) and dropped only if each
-- definition is exactly the one this migration was written against.
do $$
declare
  v_def text;
  v_names name[];
begin
  foreach v_def in array array[
    'CHECK ((state = ANY (ARRAY[''in_progress''::text, ''submitted''::text, ''auto_submitted''::text])))',
    'CHECK (((state = ''in_progress''::text) = ((submitted_at IS NULL) AND (submit_kind IS NULL))))',
    'CHECK (((state = ''auto_submitted''::text) = (submit_kind = ''deadline''::text)))'
  ] loop
    select coalesce(array_agg(c.conname), '{}') into v_names
    from pg_catalog.pg_constraint as c
    where c.conrelid = 'public.sessions'::regclass and c.contype = 'c' and pg_get_constraintdef(c.oid) = v_def;
    if cardinality(v_names) <> 1 then
      raise exception 'M3a-a: expected one sessions constraint %, found %', v_def, v_names;
    end if;
    execute format('alter table public.sessions drop constraint %I', v_names[1]);
  end loop;
end
$$;

alter table public.sessions
  add column connectivity_policy text not null default 'conn-v1' check (connectivity_policy ~ '^conn-v[0-9]+$'),
  -- The two upper bounds are conn-v1's (I-M3a-2).
  add column credited_seconds int not null default 0 check (credited_seconds between 0 and 1800),
  add column credited_resumes smallint not null default 0 check (credited_resumes between 0 and 3),
  add column stream_count int not null default 1 check (stream_count >= 1),
  add column outage_count int not null default 0 check (outage_count >= 0),
  add column outage_seconds_total int not null default 0 check (outage_seconds_total >= 0),
  add column chain_head text null check (chain_head ~ '^[0-9a-f]{64}$'),
  add column chain_length int not null default 0 check (chain_length >= 0),
  add column last_event_seq bigint not null default 0 check (last_event_seq >= 0),
  add column suspended_at timestamptz null,
  add column relogin_count int not null default 0 check (relogin_count >= 0),
  add column outages_near_threshold int not null default 0 check (outages_near_threshold >= 0),
  add column paused_edit_refusals int not null default 0 check (paused_edit_refusals >= 0),
  add column nonce_mismatches int not null default 0 check (nonce_mismatches >= 0),
  add column clock_regressions int not null default 0 check (clock_regressions >= 0),
  add constraint sessions_state_check
    check (state in ('in_progress', 'submitted', 'auto_submitted', 'suspended_awaiting_reschedule')),
  -- state is not null, so each comparison below is true or false, never null (DB-4).
  add constraint sessions_submitted_at_state_check
    check ((submitted_at is not null) = (state in ('submitted', 'auto_submitted'))),
  add constraint sessions_submit_kind_state_check
    check ((submit_kind is not null) = (state in ('submitted', 'auto_submitted'))),
  add constraint sessions_submit_kind_value_check
    check (submit_kind is not distinct from (case state when 'submitted' then 'candidate' when 'auto_submitted' then 'deadline' end)),
  add constraint sessions_suspended_at_state_check
    check ((suspended_at is not null) = (state = 'suspended_awaiting_reschedule')),
  add constraint sessions_chain_head_length_check check (chain_length = 0 or chain_head is not null),
  add constraint sessions_org_id_id_workspace_id_key unique (org_id, id, workspace_id);
create index sessions_in_progress_deadline_idx on public.sessions (server_deadline_at) where state = 'in_progress';

comment on column public.sessions.relogin_count is
  'Context only (rule 3): how often the candidate logged in again. Never a flag, a score or a band input; no app role and not the integrity worker may read it.';
comment on column public.sessions.outages_near_threshold is
  'Context only (rule 3): outages that ended close to the credit threshold. Never a flag, a score or a band input; no app role and not the integrity worker may read it.';
comment on column public.sessions.paused_edit_refusals is
  'Context only (rule 3): edits refused because they claim a time inside an outage. Never a flag, a score or a band input; no app role and not the integrity worker may read it.';
comment on column public.sessions.nonce_mismatches is
  'Context only (rule 3): events refused for a wrong serve nonce. Never a flag, a score or a band input; no app role and not the integrity worker may read it.';
comment on column public.sessions.clock_regressions is
  'Context only (rule 3): alarms or requests that found the server clock behind. Never a flag, a score or a band input; no app role and not the integrity worker may read it.';

-- Column grants: the table-wide SELECT of D1 would show the counters (I-M3a-8). trace_worker keeps its own (it writes
-- them); trace_quality_worker keeps its five D1 columns. A column added later is readable only if a grant names it.
revoke select on public.sessions from authenticated, trace_integrity_worker;
grant select (id, org_id, workspace_id, test_id, test_version_id, ruleset_version_id, invitation_id, consent_id, state,
  submit_kind, adult_confirmed_at_start, started_at, server_deadline_at, submitted_at, mirror_seq, receipt_ref, created_at,
  connectivity_policy, credited_seconds, credited_resumes, stream_count, outage_count, outage_seconds_total, chain_head,
  chain_length, last_event_seq, suspended_at)
  on public.sessions to authenticated, trace_integrity_worker;
grant insert (connectivity_policy, credited_seconds, credited_resumes, stream_count, outage_count, outage_seconds_total,
  chain_head, chain_length, last_event_seq, suspended_at, relogin_count, outages_near_threshold, paused_edit_refusals,
  nonce_mismatches, clock_regressions)
  on public.sessions to trace_worker;
grant update (server_deadline_at, connectivity_policy, credited_seconds, credited_resumes, stream_count, outage_count,
  outage_seconds_total, chain_head, chain_length, last_event_seq, suspended_at, relogin_count, outages_near_threshold,
  paused_edit_refusals, nonce_mismatches, clock_regressions)
  on public.sessions to trace_worker;

-- ===== 3. sessions_guard (from the D1 body, 20261014094801:558-615) =====
-- INSERT: D1's rules. The first mirror to arrive may be a progress mirror (in_progress), a suspend mirror or a final one,
-- so any state is accepted (L6); which other columns go with a state is left to the CHECKs.
-- UPDATE: the pins stay pinned; the deadline and every counter move forward only (I-M3a-1, I-M3a-3); a submitted session
-- never changes; a suspended one stays suspended and may only gain (I-M3a-4; M3b's reschedule is a later migration).
-- Both: the deadline stays within start + duration + the credit cap of the session's policy (I-M3a-1). A NULL is left to
-- NOT NULL, and an unknown version to the foreign key.
create or replace function private.sessions_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.invitation_status;
  v_inviter boolean;
  v_self boolean;
  v_ws uuid;
  v_test uuid;
  v_total int;
begin
  if current_setting('role') is distinct from 'trace_worker' then
    raise exception 'TRACE_GUARD: sessions are written by the mirror only' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    select i.status, i.adult_confirmed_by_inviter, i.adult_self_declared, i.workspace_id, i.test_id
      into v_status, v_inviter, v_self, v_ws, v_test
    from public.invitations as i where i.org_id = new.org_id and i.id = new.invitation_id for share;
    if not found then
      raise exception 'TRACE_GUARD: invitation not found' using errcode = '23503';
    end if;
    if v_status in ('blocked_age', 'expired', 'revoked') then
      raise exception 'TRACE_GUARD: no session for a blocked, expired or revoked invitation' using errcode = '42501';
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
      or (old.submitted_at is not null and new.submitted_at is distinct from old.submitted_at)
      or (old.submit_kind is not null and new.submit_kind is distinct from old.submit_kind)
      or (old.suspended_at is not null and new.suspended_at is distinct from old.suspended_at) then
      raise exception 'TRACE_GUARD: session pins, times, policy and receipt are set once' using errcode = '42501';
    end if;
    if old.state in ('submitted', 'auto_submitted') then
      raise exception 'TRACE_GUARD: a submitted session is terminal' using errcode = '42501';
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
  if new.server_deadline_at > new.started_at
    + make_interval(secs => v_total + (select p.credit_max_seconds from private.conn_policy(new.connectivity_policy) as p)) then
    raise exception 'TRACE_GUARD: the deadline is past the cap' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke execute on function private.sessions_guard() from public, anon, authenticated, service_role;

-- ===== 4. session_disconnects (A-8, DB-7) =====
create table public.session_disconnects (
  org_id uuid not null references public.orgs (id) on delete restrict,
  session_id uuid not null,
  seq int not null check (seq >= 1),
  workspace_id uuid not null,
  test_id uuid not null,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  seconds int not null,
  credited boolean not null,
  ended_by text not null check (ended_by in ('contact', 'suspend')),
  label text not null default 'connectivity' check (label = 'connectivity'),
  created_at timestamptz not null default now(),
  primary key (org_id, session_id, seq),
  foreign key (org_id, session_id, workspace_id) references public.sessions (org_id, id, workspace_id) on delete restrict,
  foreign key (org_id, test_id) references public.tests (org_id, id) on delete restrict,
  check (ended_at > started_at),
  -- An outage that ends in a suspension gives no time back.
  check (not credited or ended_by = 'contact'),
  check (seconds = floor(extract(epoch from ended_at - started_at)))
);
comment on table public.session_disconnects is
  'One row per outage of a session, from the mirror. Context only (rule 3): never a flag, a score or a band input. No app role and neither the quality nor the integrity worker reads it in M3a.';
create index session_disconnects_workspace_idx on public.session_disconnects (org_id, workspace_id);
create index session_disconnects_test_idx on public.session_disconnects (org_id, test_id);
alter table public.session_disconnects enable row level security;

create function private.session_disconnects_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('role') is distinct from 'trace_worker' then
    raise exception 'TRACE_GUARD: outages are written by the mirror only' using errcode = '42501';
  end if;
  if new.workspace_id is not null or new.test_id is not null then
    raise exception 'TRACE_GUARD: the workspace and test of an outage are copied from its session' using errcode = '42501';
  end if;
  select s.workspace_id, s.test_id into new.workspace_id, new.test_id
  from public.sessions as s where s.org_id = new.org_id and s.id = new.session_id;
  if not found then
    raise exception 'TRACE_GUARD: session not found' using errcode = '23503';
  end if;
  return new;
end
$$;
revoke execute on function private.session_disconnects_guard() from public, anon, authenticated, service_role;
create trigger session_disconnects_guard before insert on public.session_disconnects
  for each row execute function private.session_disconnects_guard();
alter table public.session_disconnects enable always trigger session_disconnects_guard;

-- Append-only for every role including the owner (the audit_log recipe). As D1 consents (NOTES D-3): the foreign key checks
-- of sessions and tests run SELECT ... FOR KEY SHARE here as the owner, which needs UPDATE on one column, so the owner
-- keeps it on seq; any UPDATE still hits the trigger. It keeps TRUNCATE too, which the trigger refuses: without it
-- TRUNCATE consents CASCADE would stop at this table with a permission error instead of at consents' own append-only
-- trigger (rls_d1_consents).
create function private.session_disconnects_append_only()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'TRACE_APPEND_ONLY' using errcode = 'P0001';
end
$$;
revoke execute on function private.session_disconnects_append_only() from public, anon, authenticated, service_role;
create trigger session_disconnects_append_only before update or delete on public.session_disconnects
  for each row execute function private.session_disconnects_append_only();
create trigger session_disconnects_no_truncate before truncate on public.session_disconnects
  for each statement execute function private.session_disconnects_append_only();
alter table public.session_disconnects enable always trigger session_disconnects_append_only;
alter table public.session_disconnects enable always trigger session_disconnects_no_truncate;
revoke update, delete on public.session_disconnects from postgres;
grant update (seq) on public.session_disconnects to postgres;

-- workspace_id, test_id, label and created_at are not granted: a supplied value fails loudly.
grant select on public.session_disconnects to trace_worker;
grant insert (org_id, session_id, seq, started_at, ended_at, seconds, credited, ended_by)
  on public.session_disconnects to trace_worker;
create policy session_disconnects_select_worker on public.session_disconnects for select to trace_worker
  using (org_id = (select private.job_org_id()));
create policy session_disconnects_insert_worker on public.session_disconnects for insert to trace_worker
  with check (org_id = (select private.job_org_id()));

-- ===== 5. session_items.nonce_sha256 =====
alter table public.session_items
  add column nonce_sha256 text null check (nonce_sha256 ~ '^[0-9a-f]{64}$');
grant insert (nonce_sha256) on public.session_items to trace_worker;

-- ===== 6. sweep_pending (from 20261014151833:1092-1139) =====
-- Two changes. The mirror stage waits for the longest an honest session can run (its duration, the credit cap and 60 s)
-- plus 15 minutes, and also lists in_progress rows that far past their deadline (DB-14). The scoring and banding stages
-- name the two submitted states, so a suspended session is never listed for either (DB-1, I-M3a-4).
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
    union all
    -- The first bound lets sessions_in_progress_deadline_idx serve the scan; the second is the exact one.
    select s.org_id, s.id, s.ruleset_version_id, 'session_mirror'::text, s.server_deadline_at
    from public.sessions as s
    cross join lateral private.conn_policy(s.connectivity_policy) as c
    where s.state = 'in_progress'
      and s.server_deadline_at < now() - interval '16 minutes'
      and s.server_deadline_at + make_interval(secs => c.credit_max_seconds + 60) + interval '15 minutes' < now()
    union all
    select s.org_id, s.id, s.ruleset_version_id, 'quality_score'::text, coalesce(s.submitted_at, s.server_deadline_at)
    from public.sessions as s
    where s.state in ('submitted', 'auto_submitted')
      and coalesce(s.submitted_at, s.server_deadline_at) + interval '15 minutes' < now()
      and not exists (select 1 from public.quality_cards as q where q.org_id = s.org_id and q.session_id = s.id)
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
    ) as p
  ) as q
  order by q.rn, q.stage, q.age_at, q.org_id, q.session_id
  limit greatest(coalesce(p_limit, 0), 0)
$$;
revoke execute on function private.sweep_pending(int) from public, anon, authenticated, service_role;
grant execute on function private.sweep_pending(int) to trace_worker;

-- ===== 7. Only a submitted session is scored or banded (I-M3a-4; rules 1, 2) =====
-- The two D1 guards (20261014151833:154 and :344) with one refusal more: the sessions row now exists from the start, and
-- may be suspended. A submitted session is terminal (sessions_guard), so reading the state without a lock is safe.
create or replace function private.quality_scores_pin_cutoff()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tv uuid;
  v_cutoff smallint;
  v_state text;
begin
  if tg_op <> 'INSERT' then
    raise exception 'TRACE_GUARD: a quality score is immutable' using errcode = '42501';
  end if;
  select s.test_version_id, v.quality_cutoff, s.state into v_tv, v_cutoff, v_state
  from public.sessions as s
  join public.test_versions as v on v.org_id = s.org_id and v.id = s.test_version_id
  where s.org_id = new.org_id and s.id = new.session_id;
  if not found then
    raise exception 'TRACE_GUARD: session not found' using errcode = '23503';
  end if;
  if v_state not in ('submitted', 'auto_submitted') then
    raise exception 'TRACE_GUARD: only a submitted session is scored' using errcode = '42501';
  end if;
  if new.test_version_id is distinct from v_tv then
    raise exception 'TRACE_GUARD: the score names another test version than the session' using errcode = '42501';
  end if;
  if new.quality_cutoff is distinct from v_cutoff then
    raise exception 'TRACE_GUARD: the cutoff is not the pinned test version cutoff' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke execute on function private.quality_scores_pin_cutoff() from public, anon, authenticated, service_role;

create or replace function private.integrity_results_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rs uuid;
  v_band uuid;
  v_floor smallint;
  v_state text;
begin
  if tg_op <> 'INSERT' then
    raise exception 'TRACE_GUARD: an integrity result is immutable' using errcode = '42501';
  end if;
  select s.ruleset_version_id, r.band_rule_version_id, b.coverage_floor_permille, s.state
    into v_rs, v_band, v_floor, v_state
  from public.sessions as s
  join public.ruleset_versions as r on r.org_id = s.org_id and r.id = s.ruleset_version_id
  left join integrity.band_rule_versions as b on b.org_id = r.org_id and b.id = r.band_rule_version_id
  where s.org_id = new.org_id and s.id = new.session_id;
  if not found then
    raise exception 'TRACE_GUARD: session not found' using errcode = '23503';
  end if;
  if v_state not in ('submitted', 'auto_submitted') then
    raise exception 'TRACE_GUARD: only a submitted session is banded' using errcode = '42501';
  end if;
  -- A null id is left to the NOT NULL constraint (23502).
  if (new.ruleset_version_id is not null and new.ruleset_version_id is distinct from v_rs)
    or (new.band_rule_version_id is not null and new.band_rule_version_id is distinct from v_band) then
    raise exception 'TRACE_GUARD: the result names another ruleset or rule table than the session'
      using errcode = '42501';
  end if;
  -- The coverage floor is the rule table's, so "never Clear on thin coverage" cannot be bypassed with a supplied floor
  -- (rule 3; DB review m3 m-2). An out-of-range value is left to the CHECK (23514).
  if new.coverage_floor_permille between 0 and 1000 and new.coverage_floor_permille is distinct from v_floor then
    raise exception 'TRACE_GUARD: the coverage floor is not the rule table''s' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke execute on function private.integrity_results_guard() from public, anon, authenticated, service_role;
