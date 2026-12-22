-- M3b-a, runtime half (specs/m3b-candidate-experience.md 1.10 W0-1; sections 5.2, 5.3; B-8 to B-20, B-23 to B-26, B-36,
-- B-38, B-41). After 20261222100000_m3b_enums.sql, before 20261222120000_m3b_candidate.sql.
--
-- 1. Columns of sessions, session_items and media_objects. Every default is what an M3a statement means today (no extra
--    time, attempt 1, a start photo), so the M3a mirror keeps working unchanged.
-- 2. sessions_guard (from 20261211010000): withdrawn, the extra-time cap, the set-once columns, the report's due date.
-- 3. media_objects_guard, the media policies and the three media functions: voice audio, hidden from every org role (M6).
-- 4. Bank voice items: times, language, library copy, the bank and import functions, the publish source.
-- 5. Publish: package version 3 when a voice section exists.
-- 6. session_items: attempts and the retake guard; responses_guard.
-- 7. diary_entries and nudges.
-- 8. The quality and integrity result guards: nothing is scored or banded after a withdrawal request.
--
-- extra_time_requests and withdrawal_requests are created by the next file. Only plpgsql bodies name them (resolved when
-- the statement runs), and sessions_guard reads the first only for a row that claims extra time.
-- A body re-derived from an earlier migration starts with the line "-- m3b:<function name>" (rls_m3b_bodies_live).

-- ===== 1. Columns =====
-- The constraints M3b replaces, dropped only if each has exactly the definition this migration was written against.
do $$
declare
  v_row record;
  v_names name[];
begin
  for v_row in
    select x.tbl::regclass as tbl, x.def from (values
      ('public.sessions', 'CHECK ((state = ANY (ARRAY[''in_progress''::text, ''submitted''::text, ''auto_submitted''::text, ''suspended_awaiting_reschedule''::text])))'),
      ('public.session_items', 'UNIQUE (org_id, session_id, section_id, "position")'),
      ('public.media_objects', 'CHECK ((kind = ''start_photo''::text))'),
      ('public.media_objects', 'CHECK (((bytes >= 1) AND (bytes <= 1500000)))'),
      ('public.media_objects', 'CHECK ((mime = ''image/jpeg''::text))'),
      ('public.media_objects', 'CHECK (blurred_on_device)'),
      ('public.media_objects', 'UNIQUE (org_id, session_id, kind)')
    ) as x(tbl, def)
  loop
    select coalesce(array_agg(c.conname), '{}') into v_names
    from pg_catalog.pg_constraint as c
    where c.conrelid = v_row.tbl and pg_get_constraintdef(c.oid) = v_row.def;
    if cardinality(v_names) <> 1 then
      raise exception 'M3b-a: expected one % constraint %, found %', v_row.tbl, v_row.def, v_names;
    end if;
    execute format('alter table %s drop constraint %I', v_row.tbl, v_names[1]);
  end loop;
end
$$;

-- sessions. A withdrawn session has its receipt_ref (given at the start) and no submitted_at: the M3a CHECKs on
-- submitted_at and submit_kind already say so for every state they do not name.
alter table public.sessions
  add column withdrawn_at timestamptz null,
  add column extra_time_seconds int not null default 0 check (extra_time_seconds >= 0),
  add column accommodation_applied boolean not null default false,
  add column device_policy text null check (device_policy ~ '^dev-v[0-9]+$'),
  add column device_tier smallint null check (device_tier between 1 and 3),
  add column input_method text null check (input_method in ('keyboard', 'ime', 'touch', 'unknown')),
  add column monitoring_level text null check (monitoring_level in ('low', 'standard', 'full')),
  add column report_release_due_at timestamptz null,
  add constraint sessions_state_check
    check (state in ('in_progress', 'submitted', 'auto_submitted', 'suspended_awaiting_reschedule', 'withdrawn')),
  add constraint sessions_withdrawn_at_state_check check ((withdrawn_at is not null) = (state = 'withdrawn')),
  add constraint sessions_withdrawn_at_start_check check (withdrawn_at is null or withdrawn_at >= started_at);
comment on column public.sessions.accommodation_applied is
  'Whether the candidate declared an accommodation; never which one (B-7, plan 11 #5).';
comment on column public.sessions.device_tier is
  'From the candidate''s device check, client-reported (B-36, B-40): context only, never a flag, a score or a band input.';
comment on column public.sessions.report_release_due_at is
  'submitted_at + 7 days, set by sessions_guard. Null for a session that was never submitted, a withdrawn one included, and for one submitted before M3b.';
-- Staff read all eight (5.2, DB-21). The quality and integrity workers get none (rules 1 and 3; M4 asks for what it needs).
-- report_release_due_at is the guard's: no role may write it, so a supplied value fails loudly.
grant select (withdrawn_at, extra_time_seconds, accommodation_applied, device_policy, device_tier, input_method,
  monitoring_level, report_release_due_at) on public.sessions to authenticated;
grant insert (withdrawn_at, extra_time_seconds, accommodation_applied, device_policy, device_tier, input_method,
  monitoring_level) on public.sessions to trace_worker;
grant update (withdrawn_at, extra_time_seconds, accommodation_applied, device_policy, device_tier, input_method,
  monitoring_level) on public.sessions to trace_worker;

-- session_items: attempt 2 is the one retake of a voice answer (B-17, B-18).
alter table public.session_items
  add column attempt smallint not null default 1 check (attempt between 1 and 2),
  add column retake_of uuid null,
  add column retake_reason text null check (retake_reason in ('no_audio', 'corrupt', 'interrupted')),
  add constraint session_items_attempt_retake_check check ((retake_of is null) = (attempt = 1)),
  add constraint session_items_reason_needs_retake_check check (retake_reason is null or retake_of is not null),
  add constraint session_items_position_attempt_key unique (org_id, session_id, section_id, position, attempt),
  add constraint session_items_retake_of_key unique (retake_of),
  add constraint session_items_retake_of_fk foreign key (org_id, retake_of, session_id)
    references public.session_items (org_id, id, session_id) on delete restrict;
grant insert (attempt, retake_of, retake_reason) on public.session_items to trace_worker;

-- media_objects (rule 8 allow-list, B-38): the start photo as D1 stored it, and the recorded voice answer.
alter table public.media_objects
  alter column blurred_on_device drop not null,
  add column session_item_id uuid null,
  add column duration_ms int null check (duration_ms >= 0),
  add column complete boolean null,
  add constraint media_objects_kind_check check (kind in ('start_photo', 'voice_answer_audio')),
  add constraint media_objects_bytes_check check (bytes >= 1),
  -- Written with "is true" and "is not null", so a NULL never passes (DB-4).
  add constraint media_objects_start_photo_check check (kind <> 'start_photo' or (
    mime = 'image/jpeg' and bytes <= 1500000 and blurred_on_device is true
    and session_item_id is null and duration_ms is null and complete is null)),
  -- The four types the SessionDO normalises to (B-19); 5 MiB is its limit for an assembled answer.
  add constraint media_objects_voice_check check (kind <> 'voice_answer_audio' or (
    mime in ('audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4')
    and bytes <= 5242880 and blurred_on_device is null
    and session_item_id is not null and duration_ms is not null and complete is not null)),
  -- One audio object per attempt. Not partial (a start photo has no item), so it serves the foreign key too.
  add constraint media_objects_session_item_key unique (session_item_id),
  add constraint media_objects_session_item_fk foreign key (org_id, session_item_id, session_id)
    references public.session_items (org_id, id, session_id) on delete restrict;
create unique index media_objects_one_start_photo on public.media_objects (org_id, session_id) where kind = 'start_photo';
-- The dropped unique constraint also served the foreign key to sessions.
create index media_objects_session_idx on public.media_objects (org_id, session_id);
grant insert (session_item_id, duration_ms, complete) on public.media_objects to trace_worker;

-- ===== 2. sessions_guard (from 20261211010000:126-211) =====
-- INSERT: a withdrawn invitation takes only its withdrawn session; extra time is checked against the grant.
-- UPDATE: in_progress may become withdrawn, which is final (I-M3b-1); the M3b columns are set once and the extra time is
-- fixed from the insert. Both: the deadline cap includes the extra time. A suspended or submitted session never becomes
-- withdrawn: after the end the request row is the marker (3.6).
-- Locks: the invitation FOR SHARE on an insert, as before; nothing else.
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
    if v_status in ('blocked_age', 'expired', 'revoked') then
      raise exception 'TRACE_GUARD: no session for a blocked, expired or revoked invitation' using errcode = '42501';
    end if;
    -- The candidate withdrew (B-27): only the session they withdrew from is still mirrored.
    if v_status = 'withdrawn' and new.state is distinct from 'withdrawn' then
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
revoke execute on function private.sessions_guard() from public, anon, authenticated, service_role;
