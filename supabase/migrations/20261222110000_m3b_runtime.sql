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
-- 8. Withdrawal and results (W0-24): what the scoring workers ask, and no grader run, score or band after a withdrawal.
-- 9. integrity.results.input_version: which input builder made a result (B-39).
--
-- extra_time_requests and withdrawal_requests are created by the next file. Only plpgsql bodies name them (resolved when
-- the statement runs).
-- A body re-derived from an earlier migration starts with the line "-- m3b:<function name>" (rls_m3b_bodies_live).
set local lock_timeout = '5s';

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
  add constraint session_items_retake_has_reason check ((retake_of is null) = (retake_reason is null)),
  add constraint session_items_position_attempt_key unique (org_id, session_id, section_id, position, attempt),
  add constraint session_items_retake_of_key unique (retake_of),
  add constraint session_items_retake_of_fk foreign key (org_id, retake_of, session_id)
    references public.session_items (org_id, id, session_id) on delete restrict;
grant insert (attempt, retake_of, retake_reason) on public.session_items to trace_worker;
-- D1 granted SELECT on the whole table, so a new column would be read by everybody who had it. Now by name: staff see that
-- an answer was retaken, never why (context, rule 3); the quality worker sees neither (rule 1; M5 asks for what it needs).
-- trace_worker keeps the table grant: it writes these rows. The integrity worker and the api have none.
revoke select on public.session_items from authenticated, trace_quality_worker;
grant select (id, org_id, workspace_id, test_id, session_id, section_id, item_version_id, position, served_at,
  item_variant_id, option_order, draw_seed_sha256, nonce_sha256) on public.session_items
  to authenticated, trace_quality_worker;
grant select (attempt, retake_of) on public.session_items to authenticated;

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
-- INSERT: a withdrawn invitation takes its withdrawn session or, with a request, one that has ended; extra time is checked against the grant.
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
    -- A row in state withdrawn is itself the proof, before its request: the mirror derives that request from the row.
    if v_status = 'blocked_age' or (new.state is distinct from 'withdrawn'
      and v_status in ('expired', 'revoked') and not v_ended_withdrawn) then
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
revoke execute on function private.sessions_guard() from public, anon, authenticated, service_role;

-- ===== 3. Media: voice audio, hidden from every org role until M6 (B-38, DB-10) =====
-- media_objects_guard (from 20261014094801:706-735): the key of a voice answer is built from its session item.
create or replace function private.media_objects_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:media_objects_guard
declare
  v_ws uuid;
  v_test uuid;
  v_key text;
begin
  if tg_op = 'UPDATE' then
    raise exception 'TRACE_GUARD: media objects are insert-only' using errcode = '42501';
  end if;
  if current_setting('role') is distinct from 'trace_worker' then
    raise exception 'TRACE_GUARD: media objects are written by the mirror only' using errcode = '42501';
  end if;
  select s.workspace_id, s.test_id into v_ws, v_test
  from public.sessions as s where s.org_id = new.org_id and s.id = new.session_id;
  if not found then
    raise exception 'TRACE_GUARD: session not found' using errcode = '23503';
  end if;
  if new.kind = 'voice_answer_audio' then
    -- The item row names the attempt, so the key does too; only an item that was served and asks for speech has audio. A
    -- type outside the allow-list has no extension, so its key never matches.
    select 'media/' || new.org_id::text || '/' || new.session_id::text || '/voice/' || si.section_id::text || '-'
        || si.position::text || '-' || si.attempt::text || case new.mime
          when 'audio/webm;codecs=opus' then '.webm'
          when 'audio/ogg;codecs=opus' then '.ogg'
          when 'audio/mp4;codecs=mp4a.40.2' then '.m4a'
          when 'audio/mp4' then '.m4a'
        end
      into v_key
    from public.session_items as si
    join public.item_versions as i on i.org_id = si.org_id and i.id = si.item_version_id
    where si.org_id = new.org_id and si.id = new.session_item_id and si.session_id = new.session_id
      and si.served_at is not null and i.format = 'voice';
    if not found then
      raise exception 'TRACE_GUARD: served voice item not found' using errcode = '23503';
    end if;
  else
    v_key := 'media/' || new.org_id::text || '/' || new.session_id::text || '/start_photo.jpg';
  end if;
  if new.r2_key is distinct from v_key then
    raise exception 'TRACE_GUARD: the media key does not match its org, session and kind' using errcode = '42501';
  end if;
  new.workspace_id := v_ws;
  new.test_id := v_test;
  return new;
end
$$;
revoke execute on function private.media_objects_guard() from public, anon, authenticated, service_role;

-- Only an api filter would keep voice rows out otherwise.
alter policy media_objects_select_staff on public.media_objects
  using (kind = 'start_photo'
    and workspace_id = any ((select private.my_workspace_ids('{org_owner,admin,recruiter}'))::uuid[]));
alter policy media_objects_select_reviewer on public.media_objects
  using (kind = 'start_photo' and test_id = any ((select private.my_assigned_test_ids('{reviewer}'))::uuid[]));

-- The three media functions (from 20261014175327): the check, and each grant's own read of the row. A voice row is refused
-- with the message of every other refusal, so the api learns nothing about it.
create or replace function private.media_viewer_check(p_media_id uuid, p_viewer uuid, p_aal text, p_amr text[])
returns public.org_role[]
language plpgsql
stable
security definer
set search_path = ''
as $$
-- m3b:media_viewer_check
declare
  v_roles public.org_role[];
begin
  select m.roles into v_roles
  from public.media_objects as mo
  join public.orgs as o on o.id = mo.org_id
  join public.memberships as m on m.org_id = mo.org_id
  join public.assignments as a
    on a.org_id = mo.org_id and a.membership_id = m.id and a.test_id = mo.test_id
  where mo.id = p_media_id
    and mo.org_id = private.api_org_id()
    -- B-38: no org role hears a voice answer before M6.
    and mo.kind = 'start_photo'
    and p_viewer is not null
    and m.user_id = p_viewer
    and m.status = 'active'
    and o.status = 'active'
    and (m.workspace_id is null or m.workspace_id = mo.workspace_id)
    and a.as_role = any (m.roles)
    and private.membership_counts_for(p_viewer, m.roles, p_aal, p_amr);
  if not found then
    raise exception 'TRACE_GUARD: media access denied' using errcode = '42501';
  end if;
  return v_roles;
end
$$;
revoke execute on function private.media_viewer_check(uuid, uuid, text, text[])
  from public, anon, authenticated, service_role;
create or replace function private.media_link_grant(p_media_id uuid, p_viewer uuid, p_aal text, p_amr text[], p_link_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:media_link_grant
declare
  v_roles public.org_role[];
  v_org uuid;
  v_ws uuid;
  v_session uuid;
begin
  if p_link_id is null then
    raise exception 'TRACE_GUARD: media access denied' using errcode = '42501';
  end if;
  v_roles := private.media_viewer_check(p_media_id, p_viewer, p_aal, p_amr);
  select mo.org_id, mo.workspace_id, mo.session_id into v_org, v_ws, v_session
  from public.media_objects as mo where mo.id = p_media_id and mo.kind = 'start_photo';
  if not found then
    raise exception 'TRACE_GUARD: media access denied' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('media_link:' || p_link_id::text, 0));
  if exists (
    select 1 from public.audit_log as l
    where l.org_id = v_org and l.occurred_at >= now() - interval '330 seconds'
      and l.action in ('media.link_issued', 'media.view') and l.details ->> 'link_id' = p_link_id::text
  ) then
    raise exception 'TRACE_GUARD: media access denied' using errcode = '42501';
  end if;
  perform private.audit(
    v_org, 'media.link_issued', 'media_objects', p_media_id,
    jsonb_build_object('media_id', p_media_id, 'session_id', v_session, 'link_id', p_link_id, 'ttl_seconds', 300),
    p_workspace_id => v_ws, p_actor_kind => 'org_user', p_actor_user_id => p_viewer, p_actor_roles => v_roles
  );
  return v_session;
end
$$;
revoke execute on function private.media_link_grant(uuid, uuid, text, text[], uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.media_link_grant(uuid, uuid, text, text[], uuid) to trace_api;
create or replace function private.media_view_grant(p_media_id uuid, p_viewer uuid, p_aal text, p_amr text[], p_link_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:media_view_grant
declare
  v_roles public.org_role[];
  v_org uuid;
  v_ws uuid;
  v_session uuid;
  v_key text;
begin
  if p_link_id is null then
    raise exception 'TRACE_GUARD: media access denied' using errcode = '42501';
  end if;
  v_roles := private.media_viewer_check(p_media_id, p_viewer, p_aal, p_amr);
  select mo.org_id, mo.workspace_id, mo.session_id, mo.r2_key into v_org, v_ws, v_session, v_key
  from public.media_objects as mo where mo.id = p_media_id and mo.kind = 'start_photo';
  if not found then
    raise exception 'TRACE_GUARD: media access denied' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('media_link:' || p_link_id::text, 0));
  if not exists (
    select 1 from public.audit_log as l
    where l.org_id = v_org and l.occurred_at >= now() - interval '330 seconds'
      and l.action = 'media.link_issued' and l.object_id = p_media_id and l.actor_user_id = p_viewer
      and l.details ->> 'link_id' = p_link_id::text
  ) or exists (
    select 1 from public.audit_log as l
    where l.org_id = v_org and l.occurred_at >= now() - interval '330 seconds'
      and l.action = 'media.view' and l.details ->> 'link_id' = p_link_id::text
  ) then
    raise exception 'TRACE_GUARD: media access denied' using errcode = '42501';
  end if;
  perform private.audit(
    v_org, 'media.view', 'media_objects', p_media_id,
    jsonb_build_object('media_id', p_media_id, 'session_id', v_session, 'link_id', p_link_id),
    p_workspace_id => v_ws, p_actor_kind => 'org_user', p_actor_user_id => p_viewer, p_actor_roles => v_roles
  );
  return v_key;
end
$$;
revoke execute on function private.media_view_grant(uuid, uuid, text, text[], uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.media_view_grant(uuid, uuid, text, text[], uuid) to trace_api;

-- ===== 4. Voice items in the bank (B-15, B-41, DB-16) =====
do $$
declare
  v_row record;
  v_names name[];
begin
  for v_row in
    select x.tbl::regclass as tbl, x.def from (values
      ('public.item_versions', 'CHECK ((language = ''en''::text))'),
      ('public.item_versions', 'CHECK ((((format = ''mcq''::section_format) AND (options IS NOT NULL) AND private.mcq_options_valid(options) AND (rubric_version_id IS NULL)) OR ((format = ''written''::section_format) AND (options IS NULL) AND (rubric_version_id IS NOT NULL))))'),
      ('public.import_row_errors', 'CHECK ((field = ANY (ARRAY[''row''::text, ''format''::text, ''skill''::text, ''difficulty''::text, ''stem''::text, ''options''::text, ''option_a''::text, ''option_b''::text, ''option_c''::text, ''option_d''::text, ''option_e''::text, ''option_f''::text, ''correct''::text, ''rubric_key''::text, ''image_file''::text, ''image_alt''::text, ''param_spec_json''::text])))'),
      ('public.test_versions', 'CHECK ((package_version = ANY (ARRAY[1, 2])))')
    ) as x(tbl, def)
  loop
    select coalesce(array_agg(c.conname), '{}') into v_names
    from pg_catalog.pg_constraint as c
    where c.conrelid = v_row.tbl and c.contype = 'c' and pg_get_constraintdef(c.oid) = v_row.def;
    if cardinality(v_names) <> 1 then
      raise exception 'M3b-a: expected one % constraint %, found %', v_row.tbl, v_row.def, v_names;
    end if;
    execute format('alter table %s drop constraint %I', v_row.tbl, v_names[1]);
  end loop;
end
$$;

alter table public.item_versions
  add column prep_seconds smallint null check (prep_seconds between 0 and 120),
  add column max_answer_seconds smallint null check (max_answer_seconds between 15 and 300),
  add constraint item_versions_language_check check (language in ('en', 'hi')),
  -- D1's shape CHECK under its name (import_item_batch reads it), with the voice shape: a prompt of at most 2,000
  -- characters, no options and no rubric (M5 decides how speech is scored).
  add constraint item_versions_check check (
    (format = 'mcq' and options is not null and private.mcq_options_valid(options) and rubric_version_id is null)
    or (format = 'written' and options is null and rubric_version_id is not null)
    or (format = 'voice' and options is null and rubric_version_id is null and char_length(stem) <= 2000)
  ),
  -- Both times for a voice item, neither for any other.
  add constraint item_versions_voice_times
    check (num_nonnulls(prep_seconds, max_answer_seconds) = case when format = 'voice' then 2 else 0 end),
  -- A voice item lives in the bank only: a voice section draws from a pool, which holds the spare a retake needs.
  add constraint item_versions_voice_bank check (format <> 'voice' or section_id is null);
grant insert (prep_seconds, max_answer_seconds), update (prep_seconds, max_answer_seconds)
  on public.item_versions to authenticated;

alter table public.import_row_errors add constraint import_row_errors_field_check check (field in (
  'row', 'format', 'skill', 'difficulty', 'stem', 'options', 'option_a', 'option_b', 'option_c', 'option_d', 'option_e',
  'option_f', 'correct', 'rubric_key', 'image_file', 'image_alt', 'param_spec_json', 'prep_seconds', 'max_answer_seconds',
  'language'));

-- item_versions_guard (from 20261023010000:656-985): the two times are content like the prompt, so they freeze when a
-- version leaves draft (I-M1-3). Its locks are unchanged.
create or replace function private.item_versions_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:item_versions_guard
declare
  v_status public.test_version_status;
  v_tv uuid;
  v_test uuid;
  v_ws uuid;
  v_item_ws uuid;
  v_item_format public.section_format;
  v_item_skill text;
  v_role text := current_setting('role');
  v_op boolean := private.is_operator();
  v_uid uuid := (select auth.uid());
  v_lib uuid := private.library_org_id();
  v_content boolean;
  v_approval boolean;
begin
  -- ===== Inline rows: D1's path (20261014065417_d1_authoring.sql), unchanged in substance ==========================
  if (tg_op = 'INSERT' and new.section_id is not null) or (tg_op <> 'INSERT' and old.section_id is not null) then
    if tg_op = 'INSERT' then
      select s.test_version_id, s.test_id, s.workspace_id into v_tv, v_test, v_ws
      from public.sections as s where s.org_id = new.org_id and s.id = new.section_id for share;
      if not found then
        raise exception 'TRACE_GUARD: section not found' using errcode = '23503';
      end if;
      select v.status into v_status
      from public.test_versions as v where v.org_id = new.org_id and v.id = v_tv for share;
      if v_status <> 'draft' then
        raise exception 'TRACE_GUARD: the test version is frozen' using errcode = '42501';
      end if;
      new.test_version_id := v_tv;
      new.test_id := v_test;
      new.workspace_id := v_ws;
      new.created_by := (select auth.uid());
      if new.rubric_version_id is not null then
        perform 1 from public.rubric_versions as r
          where r.org_id = new.org_id and r.id = new.rubric_version_id for share;
      end if;
      -- M1: an inline item is human-written and published by its author (R2-1). A value outside the origin CHECK is
      -- left for the CHECK to refuse (23514, rls_d1_tests); any value inside it is the editor's 'human' (carried n-3).
      if not v_op and new.origin in ('human', 'import', 'ai_draft', 'library') then
        new.origin := 'human';
      end if;
      if new.ai_draft_job_id is not null or new.import_job_id is not null or new.source_item_version_id is not null
        or new.is_parameterised then
        raise exception 'TRACE_GUARD: an inline item has no bank provenance or variants' using errcode = '42501';
      end if;
      if exists (select 1 from public.items as i where i.org_id = new.org_id and i.id = new.item_id) then
        raise exception 'TRACE_GUARD: an inline item cannot take a bank item identity' using errcode = '42501';
      end if;
      if not private.item_media_in_org(new.media, new.org_id, false) then
        raise exception 'TRACE_GUARD: an item image belongs to the item''s org' using errcode = '42501';
      end if;
      new.status := 'approved';
      new.approved_by := null;
      new.approved_at := null;
      new.reviewed_by := null;
      new.key_reviewed_by := null;
      return new;
    end if;

    select v.status into v_status
    from public.test_versions as v where v.org_id = old.org_id and v.id = old.test_version_id for share;
    if v_status <> 'draft' then
      raise exception 'TRACE_GUARD: the test version is frozen' using errcode = '42501';
    end if;
    if tg_op = 'DELETE' then
      return old;
    end if;
    if new.id is distinct from old.id or new.org_id is distinct from old.org_id
      or new.workspace_id is distinct from old.workspace_id or new.test_id is distinct from old.test_id
      or new.test_version_id is distinct from old.test_version_id or new.section_id is distinct from old.section_id
      or new.format is distinct from old.format or new.item_id is distinct from old.item_id
      or new.version_no is distinct from old.version_no or new.origin is distinct from old.origin
      or new.created_by is distinct from old.created_by or new.created_at is distinct from old.created_at then
      raise exception 'TRACE_GUARD: item id, org, scope, section, format and identity are immutable'
        using errcode = '42501';
    end if;
    if new.status is distinct from old.status or new.is_parameterised is distinct from old.is_parameterised
      or new.param_spec is distinct from old.param_spec or new.language is distinct from old.language
      or new.key_reviewed_by is distinct from old.key_reviewed_by or new.approved_by is distinct from old.approved_by
      or new.approved_at is distinct from old.approved_at or new.reviewed_by is distinct from old.reviewed_by
      or new.ai_draft_job_id is distinct from old.ai_draft_job_id or new.import_job_id is distinct from old.import_job_id
      or new.import_row_no is distinct from old.import_row_no
      or new.source_item_version_id is distinct from old.source_item_version_id then
      raise exception 'TRACE_GUARD: an inline item has no review state, variants or provenance' using errcode = '42501';
    end if;
    if new.media is distinct from old.media and not private.item_media_in_org(new.media, new.org_id, false) then
      raise exception 'TRACE_GUARD: an item image belongs to the item''s org' using errcode = '42501';
    end if;
    if new.rubric_version_id is not null and new.rubric_version_id is distinct from old.rubric_version_id then
      perform 1 from public.rubric_versions as r
        where r.org_id = new.org_id and r.id = new.rubric_version_id for share;
    end if;
    return new;
  end if;

  -- ===== Bank rows (section_id null): §4.1 ==========================================================================
  if tg_op = 'INSERT' then
    if not v_op and v_role not in ('authenticated', 'trace_authoring_worker') then
      raise exception 'TRACE_GUARD: bank items are written by org users and the authoring worker only'
        using errcode = '42501';
    end if;
    -- The items row is locked: version numbers are assigned in order and the item cannot be deleted meanwhile.
    select i.workspace_id, i.format, i.skill_key into v_item_ws, v_item_format, v_item_skill
    from public.items as i where i.org_id = new.org_id and i.id = new.item_id for no key update;
    if not found then
      raise exception 'TRACE_GUARD: item not found' using errcode = '23503';
    end if;
    if new.format is distinct from v_item_format then
      raise exception 'TRACE_GUARD: the version format differs from its item' using errcode = '42501';
    end if;
    new.workspace_id := v_item_ws;
    new.skill_key := coalesce(new.skill_key, v_item_skill);
    if not private.skill_key_exists(new.skill_key) then
      raise exception 'TRACE_GUARD: skill not found' using errcode = '23503';
    end if;
    select coalesce(max(v.version_no), 0) + 1 into new.version_no
    from public.item_versions as v where v.org_id = new.org_id and v.item_id = new.item_id and v.section_id is null;
    -- The origin comes from the write path (carried n-3); a value outside the CHECK is left for the CHECK.
    if not v_op and new.origin in ('human', 'import', 'ai_draft', 'library') then
      new.origin := case
        when v_role = 'trace_authoring_worker' then 'ai_draft'
        when new.source_item_version_id is not null then 'library'
        when new.import_job_id is not null then 'import'
        else 'human'
      end;
    end if;
    if new.origin = 'ai_draft' then
      if new.is_parameterised then
        raise exception 'TRACE_GUARD: an AI draft is not parameterised' using errcode = '42501';
      end if;
      -- R5-35: the authoring worker writes only for a running drafting job of the same org and workspace.
      if not v_op and not (private.ai_draft_job_running(new.org_id, new.workspace_id, new.ai_draft_job_id)
                           and private.ai_draft_job_has_room(new.org_id, new.ai_draft_job_id)) then
        raise exception 'TRACE_GUARD: an AI draft needs its running drafting job' using errcode = '42501';
      end if;
      new.status := 'in_review';
    else
      if new.ai_draft_job_id is not null then
        raise exception 'TRACE_GUARD: only an AI draft names a drafting job' using errcode = '42501';
      end if;
      new.status := 'draft';
    end if;
    if new.import_job_id is not null and not v_op
      and not private.import_job_open(new.org_id, new.workspace_id, new.import_job_id) then
      raise exception 'TRACE_GUARD: the import job is not open' using errcode = '42501';
    end if;
    if new.source_item_version_id is not null and not exists (
      select 1 from public.item_versions as s
      where s.org_id = v_lib and s.id = new.source_item_version_id and s.section_id is null and s.status = 'approved'
    ) then
      raise exception 'TRACE_GUARD: a library copy names an approved library item' using errcode = '42501';
    end if;
    if not private.item_media_in_org(new.media, new.org_id, new.origin = 'library') then
      raise exception 'TRACE_GUARD: an item image belongs to the item''s org' using errcode = '42501';
    end if;
    new.approved_by := null;
    new.approved_at := null;
    new.reviewed_by := null;
    new.key_reviewed_by := null;
    new.created_by := case when v_op then new.created_by else v_uid end;
    new.created_at := now();
    if new.rubric_version_id is not null then
      perform 1 from public.rubric_versions as r
        where r.org_id = new.org_id and r.id = new.rubric_version_id for share;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception 'TRACE_GUARD: only a draft item version can be deleted' using errcode = '42501';
    end if;
    return old;
  end if;

  -- UPDATE of a bank row.
  if new.id is distinct from old.id or new.org_id is distinct from old.org_id
    or new.workspace_id is distinct from old.workspace_id or new.test_id is distinct from old.test_id
    or new.test_version_id is distinct from old.test_version_id or new.section_id is distinct from old.section_id
    or new.position is distinct from old.position or new.format is distinct from old.format
    or new.item_id is distinct from old.item_id or new.version_no is distinct from old.version_no
    or new.origin is distinct from old.origin or new.created_by is distinct from old.created_by
    or new.created_at is distinct from old.created_at or new.ai_draft_job_id is distinct from old.ai_draft_job_id
    or new.import_job_id is distinct from old.import_job_id or new.import_row_no is distinct from old.import_row_no
    or new.source_item_version_id is distinct from old.source_item_version_id then
    raise exception 'TRACE_GUARD: item version identity and provenance are immutable' using errcode = '42501';
  end if;
  v_content := new.stem is distinct from old.stem or new.options is distinct from old.options
    or new.rubric_version_id is distinct from old.rubric_version_id or new.content_sha256 is distinct from old.content_sha256
    or new.skill_key is distinct from old.skill_key or new.difficulty is distinct from old.difficulty
    or new.language is distinct from old.language or new.is_parameterised is distinct from old.is_parameterised
    or new.param_spec is distinct from old.param_spec or new.media is distinct from old.media
    or new.prep_seconds is distinct from old.prep_seconds or new.max_answer_seconds is distinct from old.max_answer_seconds;
  v_approval := new.approved_by is distinct from old.approved_by or new.approved_at is distinct from old.approved_at
    or new.reviewed_by is distinct from old.reviewed_by or new.key_reviewed_by is distinct from old.key_reviewed_by;

  if new.status = old.status then
    -- SEC-M1-4 (ABH-6, M1-3): in the library the answer-key review is an attested action of its own: a library member
    -- other than the author records it on the in-review version by setting key_reviewed_by from null to themselves,
    -- changing nothing else. The approval then requires it and cannot set it.
    if old.status = 'in_review' and new.org_id = v_lib and not v_content
      and old.key_reviewed_by is null and new.key_reviewed_by is not null
      and new.approved_by is not distinct from old.approved_by and new.approved_at is not distinct from old.approved_at
      and new.reviewed_by is not distinct from old.reviewed_by then
      if not v_op then
        if new.key_reviewed_by is distinct from v_uid then
          raise exception 'TRACE_GUARD: the key reviewer records their own review' using errcode = '42501';
        end if;
        if not (new.workspace_id = any (private.my_workspace_ids('{org_owner,admin,recruiter,reviewer}'))) then
          raise exception 'TRACE_GUARD: an approver role in the item workspace is required' using errcode = '42501';
        end if;
      end if;
      if new.key_reviewed_by is not distinct from old.created_by then
        raise exception 'TRACE_GUARD: a library item needs a reviewer and a key reviewer other than its author'
          using errcode = '42501';
      end if;
      if not exists (
        select 1 from public.memberships as m
        where m.org_id = v_lib and m.user_id = new.key_reviewed_by and m.status = 'active'
          and m.roles && '{org_owner,admin,recruiter,reviewer}'::public.org_role[]
      ) then
        raise exception 'TRACE_GUARD: the key reviewer is an active library member' using errcode = '42501';
      end if;
      return new;
    end if;
    -- I-M1-3: content is immutable once a version leaves draft; an edit is a new version (Q23).
    if old.status <> 'draft' and (v_content or v_approval) then
      raise exception 'TRACE_GUARD: an item version is frozen once it leaves draft' using errcode = '42501';
    end if;
    if v_approval and not v_op then
      raise exception 'TRACE_GUARD: approval columns are set by the approval only' using errcode = '42501';
    end if;
    if new.skill_key is distinct from old.skill_key and not private.skill_key_exists(new.skill_key) then
      raise exception 'TRACE_GUARD: skill not found' using errcode = '23503';
    end if;
    if new.media is distinct from old.media
      and not private.item_media_in_org(new.media, new.org_id, new.origin = 'library') then
      raise exception 'TRACE_GUARD: an item image belongs to the item''s org' using errcode = '42501';
    end if;
    if new.rubric_version_id is not null and new.rubric_version_id is distinct from old.rubric_version_id then
      perform 1 from public.rubric_versions as r
        where r.org_id = new.org_id and r.id = new.rubric_version_id for share;
    end if;
    return new;
  end if;

  if v_content then
    raise exception 'TRACE_GUARD: content and status change in separate updates' using errcode = '42501';
  end if;

  if old.status = 'draft' and new.status = 'in_review' then
    if v_approval and not v_op then
      raise exception 'TRACE_GUARD: approval columns are set by the approval only' using errcode = '42501';
    end if;
    perform private.item_version_ready(new.org_id, new.id, new.format, new.is_parameterised, new.difficulty);
    return new;
  end if;

  if (old.status = 'in_review' and new.status in ('approved', 'not_approved'))
    or (old.status = 'draft' and new.status = 'approved' and old.origin in ('import', 'library')) then
    -- R5-37: library imports keep expert review; Q23: imports and library copies are approved by the importer / copier.
    if old.status = 'draft' and new.org_id = v_lib then
      raise exception 'TRACE_GUARD: a library item is approved by an expert review' using errcode = '42501';
    end if;
    -- M1-3, R5-38, R5-40: an approver is an owner, admin, recruiter or reviewer of the item's workspace whose membership
    -- counts at its aal. The policies check it too; the library copy trigger writes as the owner, so it is checked here.
    if not v_op and not (new.workspace_id = any (private.my_workspace_ids('{org_owner,admin,recruiter,reviewer}'))) then
      raise exception 'TRACE_GUARD: an approver role in the item workspace is required' using errcode = '42501';
    end if;
    if new.status = 'not_approved' then
      if v_approval and not v_op then
        raise exception 'TRACE_GUARD: approval columns are set by the approval only' using errcode = '42501';
      end if;
      return new;
    end if;
    perform private.item_version_ready(new.org_id, new.id, new.format, new.is_parameterised, new.difficulty);
    if not v_op then
      -- SEC-M1-4: the key review is recorded by its reviewer in an update of its own, before the approval.
      if new.key_reviewed_by is distinct from old.key_reviewed_by then
        raise exception 'TRACE_GUARD: the key review is recorded in its own update' using errcode = '42501';
      end if;
      new.approved_by := v_uid;
      new.approved_at := now();
      if new.org_id = v_lib then
        new.reviewed_by := v_uid;
      else
        new.reviewed_by := null;
        new.key_reviewed_by := null;
      end if;
    else
      new.approved_at := coalesce(new.approved_at, now());
    end if;
    -- ABH-6 expert review in the library: the reviewer and the key reviewer are active library members other than the
    -- author (the key reviewer recorded before the approval, SEC-M1-4).
    if new.org_id = v_lib then
      if new.reviewed_by is null or new.key_reviewed_by is null
        or new.reviewed_by is not distinct from old.created_by or new.key_reviewed_by is not distinct from old.created_by then
        raise exception 'TRACE_GUARD: a library item needs a reviewer and a key reviewer other than its author'
          using errcode = '42501';
      end if;
      if not exists (
        select 1 from public.memberships as m
        where m.org_id = v_lib and m.user_id = new.key_reviewed_by and m.status = 'active'
          and m.roles && '{org_owner,admin,recruiter,reviewer}'::public.org_role[]
      ) then
        raise exception 'TRACE_GUARD: the key reviewer is an active library member' using errcode = '42501';
      end if;
    end if;
    return new;
  end if;

  if old.status = 'approved' and new.status = 'retired' then
    if v_approval then
      raise exception 'TRACE_GUARD: an item version is frozen once it leaves draft' using errcode = '42501';
    end if;
    if not v_op and not (new.workspace_id = any (private.my_workspace_ids('{org_owner,admin,recruiter}'))) then
      raise exception 'TRACE_GUARD: retiring an item needs an owner, admin or recruiter' using errcode = '42501';
    end if;
    return new;
  end if;

  raise exception 'TRACE_GUARD: item status change not allowed' using errcode = '42501';
end
$$;
revoke execute on function private.item_versions_guard() from public, anon, authenticated, service_role;

-- item_version_ready (from 20261024010000:15-62): the voice rule.
create or replace function private.item_version_ready(p_org uuid, p_id uuid, p_format public.section_format,
  p_param boolean, p_difficulty numeric)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
-- m3b:item_version_ready
begin
  if p_format = 'mcq' and not p_param and not exists (
    select 1
    from public.item_answer_keys as k
    join public.item_versions as i on i.org_id = k.org_id and i.id = k.item_version_id
    where k.org_id = p_org and k.item_version_id = p_id
      and jsonb_typeof(i.options) = 'array'
      and exists (select 1 from jsonb_array_elements(i.options) as o where o ->> 'id' = k.key ->> 'option_id')
  ) then
    raise exception 'TRACE_GUARD: a multiple-choice item needs its answer key' using errcode = '42501';
  end if;
  -- Carried Medium (defence in depth behind D1's shape CHECK): a written item reaches review, approval and a pool only
  -- with its rubric. The stored row is read: content (the rubric) and status never change in the same update.
  if p_format = 'written' and exists (
    select 1 from public.item_versions as i where i.org_id = p_org and i.id = p_id and i.rubric_version_id is null
  ) then
    raise exception 'TRACE_GUARD: a written item needs its rubric' using errcode = '42501';
  end if;
  -- B-15 (defence in depth behind the CHECKs, like the rubric above): a voice item reaches review only with its two times
  -- and a prompt the candidate can read in them.
  if p_format = 'voice' and exists (
    select 1 from public.item_versions as i
    where i.org_id = p_org and i.id = p_id
      and (p_param or i.prep_seconds is null or i.max_answer_seconds is null or char_length(i.stem) > 2000)
  ) then
    raise exception 'TRACE_GUARD: a voice item needs its preparation and answer times' using errcode = '42501';
  end if;
  if p_param then
    if not exists (select 1 from public.item_variants as v where v.org_id = p_org and v.item_version_id = p_id) then
      raise exception 'TRACE_GUARD: a parameterised item needs its variants' using errcode = '42501';
    end if;
    if exists (
      select 1 from public.item_variants as v
      where v.org_id = p_org and v.item_version_id = p_id
        and not exists (select 1 from public.item_variant_keys as k where k.org_id = v.org_id and k.item_variant_id = v.id)
    ) then
      raise exception 'TRACE_GUARD: every variant needs its answer key' using errcode = '42501';
    end if;
    if p_difficulty is null or exists (
      select 1 from public.item_variants as v
      where v.org_id = p_org and v.item_version_id = p_id and abs(v.difficulty - p_difficulty) > 0.10
    ) then
      raise exception 'TRACE_GUARD: a variant difficulty must be within 0.10 of its item' using errcode = '23514';
    end if;
  end if;
end
$$;
revoke execute on function private.item_version_ready(uuid, uuid, public.section_format, boolean, numeric)
  from public, anon, authenticated, service_role;

-- library_copy (from 20261027020000): the copy of a voice item keeps its two times.
create or replace function private.library_copy()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:library_copy
declare
  v_lib uuid := private.library_org_id();
  v_uid uuid := (select auth.uid());
  v_src record;
  v_var record;
  v_new uuid;
  v_item uuid;
  v_rubric uuid;
  v_newvar uuid;
  v_out uuid[] := '{}';
  v_needed int;
  v_today int;
begin
  if tg_op <> 'INSERT' then
    raise exception 'TRACE_GUARD: library copy requests are immutable' using errcode = '42501';
  end if;
  if v_lib is null or new.org_id = v_lib then
    raise exception 'TRACE_GUARD: a copy goes from the library into a customer org' using errcode = '42501';
  end if;
  -- The insert policy checks staff of the workspace too; this trigger writes as the owner, so it checks again.
  if not (new.workspace_id = any (private.my_workspace_ids('{org_owner,admin,recruiter}'))) then
    raise exception 'TRACE_GUARD: staff of the workspace required' using errcode = '42501';
  end if;
  if (select count(distinct u) from unnest(new.library_item_version_ids) as u) <> cardinality(new.library_item_version_ids) then
    raise exception 'TRACE_GUARD: a library item is named twice' using errcode = '42501';
  end if;
  if (select count(*) from public.item_versions as v
      where v.org_id = v_lib and v.id = any (new.library_item_version_ids)
        and v.section_id is null and v.status = 'approved') <> cardinality(new.library_item_version_ids) then
    raise exception 'TRACE_GUARD: only approved library items can be copied' using errcode = '42501';
  end if;
  new.requested_by := v_uid;
  new.created_at := now();
  -- R3-8: one copier per org at a time, so the daily cap cannot be raced.
  perform pg_advisory_xact_lock(hashtextextended('library_copy:' || new.org_id::text, 0));
  -- M1-u: a retired copy is not reused, so its library version needs a new copy (and counts for the cap).
  select count(*) into v_needed from unnest(new.library_item_version_ids) as u(id)
  where not exists (
    select 1 from public.item_versions as c
    where c.org_id = new.org_id and c.workspace_id = new.workspace_id and c.source_item_version_id = u.id
      and c.status <> 'retired'
  );
  select count(*) into v_today from public.item_versions as c
  where c.org_id = new.org_id and c.origin = 'library'
    and c.created_at >= (date_trunc('day', now() at time zone 'UTC') at time zone 'UTC');
  if v_today + v_needed > 2000 then
    raise exception 'TRACE_GUARD: library copy cap reached' using errcode = '42501';
  end if;

  for v_src in
    select v.* from unnest(new.library_item_version_ids) with ordinality as u(id, n)
    join public.item_versions as v on v.org_id = v_lib and v.id = u.id
    order by u.n
  loop
    -- Reuse (R3-8): one live copy per org, workspace and library version (M1-u: never a retired one).
    select c.id into v_new from public.item_versions as c
    where c.org_id = new.org_id and c.workspace_id = new.workspace_id and c.source_item_version_id = v_src.id
      and c.status <> 'retired';
    if found then
      v_out := v_out || v_new;
      continue;
    end if;
    v_rubric := null;
    if v_src.rubric_version_id is not null then
      -- The library rubric becomes the customer's own frozen copy (key prefixed 'library-').
      insert into public.rubric_versions (org_id, rubric_key, version_no, criteria, content_sha256)
        select new.org_id, left('library-' || r.rubric_key, 64), r.version_no, r.criteria, r.content_sha256
        from public.rubric_versions as r where r.org_id = v_lib and r.id = v_src.rubric_version_id
        on conflict (org_id, rubric_key, version_no) do nothing;
      select c.id into v_rubric
      from public.rubric_versions as r
      join public.rubric_versions as c
        on c.org_id = new.org_id and c.rubric_key = left('library-' || r.rubric_key, 64) and c.version_no = r.version_no
      where r.org_id = v_lib and r.id = v_src.rubric_version_id and c.content_sha256 = r.content_sha256;
      if v_rubric is null then
        raise exception 'TRACE_GUARD: the library rubric copy differs from its source' using errcode = '42501';
      end if;
    end if;
    insert into public.items (org_id, workspace_id, format, skill_key)
      values (new.org_id, new.workspace_id, v_src.format, v_src.skill_key)
      returning id into v_item;
    -- SEC-M1-1 (I-M1-5): the spec is copied without correctOptionId, the key of every variant; the variant keys arrive
    -- library_sourced, readable by the quality worker only.
    insert into public.item_versions (org_id, item_id, format, stem, options, rubric_version_id, skill_key, difficulty,
        language, is_parameterised, param_spec, media, source_item_version_id, origin, content_sha256, prep_seconds,
        max_answer_seconds)
      values (new.org_id, v_item, v_src.format, v_src.stem, v_src.options, v_rubric, v_src.skill_key, v_src.difficulty,
        v_src.language, v_src.is_parameterised, v_src.param_spec - 'correctOptionId', v_src.media, v_src.id, 'library',
        v_src.content_sha256, v_src.prep_seconds, v_src.max_answer_seconds)
      returning id into v_new;
    insert into public.item_answer_keys (org_id, item_version_id, format, key, library_sourced)
      select new.org_id, v_new, k.format, k.key, true
      from public.item_answer_keys as k where k.org_id = v_lib and k.item_version_id = v_src.id;
    for v_var in
      select lv.* from public.item_variants as lv where lv.org_id = v_lib and lv.item_version_id = v_src.id
      order by lv.variant_no
    loop
      insert into public.item_variants (org_id, item_version_id, variant_no, params, stem, options, difficulty,
          content_sha256)
        values (new.org_id, v_new, v_var.variant_no, v_var.params, v_var.stem, v_var.options, v_var.difficulty,
          v_var.content_sha256)
        returning id into v_newvar;
      insert into public.item_variant_keys (org_id, item_variant_id, key, library_sourced)
        select new.org_id, v_newvar, k.key, true
        from public.item_variant_keys as k where k.org_id = v_lib and k.item_variant_id = v_var.id;
    end loop;
    update public.item_versions set status = 'approved' where org_id = new.org_id and id = v_new;
    v_out := v_out || v_new;
  end loop;
  new.result_item_version_ids := v_out;
  perform private.audit(new.org_id, 'library.copy', 'library_copy_requests', new.id,
    jsonb_build_object('count', v_needed, 'reused', cardinality(v_out) - v_needed), new.workspace_id);
  return new;
end
$$;
revoke execute on function private.library_copy() from public, anon, authenticated, service_role;

-- save_bank_draft (from 20261026210000): content may carry prep_seconds, max_answer_seconds and language. A payload
-- without them means what it meant (English; an update keeps the stored language).
create or replace function public.save_bank_draft(p_org uuid, p_payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
-- m3b:save_bank_draft
declare
  v_mode text := p_payload ->> 'mode';
  v_c jsonb := p_payload -> 'content';
  v_key text := p_payload ->> 'keyOptionId';
  v_item uuid;
  v_ver uuid;
begin
  if p_org is null or jsonb_typeof(p_payload) is distinct from 'object' or jsonb_typeof(v_c) is distinct from 'object'
    or v_mode is null or v_mode not in ('create', 'update', 'clone') then
    raise exception 'TRACE_BAD_INPUT: a bank draft names its mode and its content' using errcode = '22023';
  end if;

  if v_mode = 'update' then
    -- I-M1-3: only a draft is edited; the format and the item never change (the item_versions guard too).
    update public.item_versions
      set stem = v_c ->> 'stem', options = nullif(v_c -> 'options', 'null'::jsonb),
        rubric_version_id = (v_c ->> 'rubric_version_id')::uuid, skill_key = v_c ->> 'skill_key',
        difficulty = (v_c ->> 'difficulty')::numeric, is_parameterised = coalesce((v_c ->> 'is_parameterised')::boolean, false),
        param_spec = nullif(v_c -> 'param_spec', 'null'::jsonb), media = nullif(v_c -> 'media', 'null'::jsonb),
        content_sha256 = v_c ->> 'content_sha256', prep_seconds = (v_c ->> 'prep_seconds')::smallint,
        max_answer_seconds = (v_c ->> 'max_answer_seconds')::smallint, language = coalesce(v_c ->> 'language', language)
      where org_id = p_org and id = (p_payload ->> 'versionId')::uuid and item_id = (p_payload ->> 'itemId')::uuid
        and section_id is null and status = 'draft'
      returning id into v_ver;
    if v_ver is null then
      return null;
    end if;
    delete from public.item_answer_keys where org_id = p_org and item_version_id = v_ver;
  else
    if v_mode = 'create' then
      insert into public.items (org_id, workspace_id, format, skill_key)
        values (p_org, (p_payload ->> 'workspaceId')::uuid, (v_c ->> 'format')::public.section_format,
          v_c ->> 'skill_key')
        returning id into v_item;
    else
      v_item := (p_payload ->> 'itemId')::uuid;
    end if;
    -- The guard numbers the version and sets its origin (human), status (draft) and workspace.
    insert into public.item_versions (org_id, item_id, format, stem, options, rubric_version_id, skill_key, difficulty,
        is_parameterised, param_spec, media, content_sha256, prep_seconds, max_answer_seconds, language)
      values (p_org, v_item, (v_c ->> 'format')::public.section_format, v_c ->> 'stem',
        nullif(v_c -> 'options', 'null'::jsonb), (v_c ->> 'rubric_version_id')::uuid, v_c ->> 'skill_key',
        (v_c ->> 'difficulty')::numeric, coalesce((v_c ->> 'is_parameterised')::boolean, false),
        nullif(v_c -> 'param_spec', 'null'::jsonb), nullif(v_c -> 'media', 'null'::jsonb), v_c ->> 'content_sha256',
        (v_c ->> 'prep_seconds')::smallint, (v_c ->> 'max_answer_seconds')::smallint, coalesce(v_c ->> 'language', 'en'))
      returning id into v_ver;
  end if;
  if v_key is not null then
    insert into public.item_answer_keys (org_id, item_version_id, format, key)
      values (p_org, v_ver, 'mcq', jsonb_build_object('option_id', v_key));
  end if;
  return v_ver;
end
$$;
revoke execute on function public.save_bank_draft(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_bank_draft(uuid, jsonb) to authenticated;

-- import_item_batch (from 20261023030000): rows of format 'voice' with prepSeconds and maxAnswerSeconds, and an optional
-- language on every row. Row errors: missing_field, or bad_format for a value outside its range.
create or replace function public.import_item_batch(p_job uuid, p_rows jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
-- m3b:import_item_batch
declare
  v_org uuid;
  v_ws uuid;
  v_status text;
  v_lib boolean;
  v_row jsonb;
  v_no int;
  v_nos int[] := '{}';
  v_errs jsonb;
  v_format text;
  v_skill text;
  v_diff numeric;
  v_stem text;
  v_opts jsonb;
  v_correct text;
  v_media jsonb;
  v_param jsonb;
  v_rubric uuid;
  v_sha text;
  v_lang text;
  v_prep smallint;
  v_max smallint;
  v_item uuid;
  v_ver uuid;
  v_var jsonb;
  v_var_id uuid;
  v_msg text;
  v_constraint text;
begin
  if p_job is null or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 then
    raise exception 'TRACE_BAD_INPUT: 1 to 100 rows per batch' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('import:' || p_job::text, 0));
  select j.org_id, j.workspace_id, j.status into v_org, v_ws, v_status
  from public.import_jobs as j where j.id = p_job;
  if not found then
    raise exception 'TRACE_GUARD: import job not found' using errcode = '23503';
  end if;
  if v_status not in ('open', 'validating') then
    raise exception 'TRACE_GUARD: the import job is not open' using errcode = '42501';
  end if;
  if v_status = 'open' then
    update public.import_jobs set status = 'validating' where org_id = v_org and id = p_job;
  end if;
  select o.kind = 'trace_library' into v_lib from public.orgs as o where o.id = v_org;
  v_lib := coalesce(v_lib, false);

  for v_row in select e from jsonb_array_elements(p_rows) as e loop
    if jsonb_typeof(v_row) is distinct from 'object' or coalesce(v_row ->> 'rowNo', '') !~ '^[0-9]{1,4}$' then
      raise exception 'TRACE_BAD_INPUT: every row has an integer rowNo' using errcode = '22023';
    end if;
    v_no := (v_row ->> 'rowNo')::int;
    if v_no not between 2 and 2001 then
      raise exception 'TRACE_BAD_INPUT: rowNo is 2 to 2001' using errcode = '22023';
    end if;
    if v_no = any (v_nos) then
      raise exception 'TRACE_BAD_INPUT: a row is sent twice in one batch' using errcode = '22023';
    end if;
    v_nos := v_nos || v_no;
    -- E13: a row stored before (as an item or as errors) is not written again.
    if exists (select 1 from public.item_versions as v
               where v.org_id = v_org and v.import_job_id = p_job and v.import_row_no = v_no)
      or exists (select 1 from public.import_row_errors as e
                 where e.org_id = v_org and e.import_job_id = p_job and e.row_no = v_no) then
      continue;
    end if;

    v_errs := '[]'::jsonb;
    if jsonb_typeof(v_row -> 'errors') = 'array' and jsonb_array_length(v_row -> 'errors') > 0 then
      select jsonb_agg(jsonb_build_object('field', x ->> 'field', 'code', x ->> 'code'))
        into v_errs from jsonb_array_elements(v_row -> 'errors') as x;
    else
      v_format := v_row ->> 'format';
      v_skill := v_row ->> 'skillKey';
      v_stem := v_row ->> 'stem';
      v_opts := v_row -> 'options';
      v_correct := v_row ->> 'correct';
      v_param := case when jsonb_typeof(v_row -> 'paramSpec') = 'object' then v_row -> 'paramSpec' end;
      v_sha := v_row ->> 'contentSha256';
      v_rubric := null;
      v_media := null;
      v_diff := null;
      v_prep := null;
      v_max := null;
      v_lang := coalesce(v_row ->> 'language', 'en');
      if coalesce(v_sha, '') !~ '^[0-9a-f]{64}$' then
        raise exception 'TRACE_BAD_INPUT: every row carries its contentSha256' using errcode = '22023';
      end if;
      if v_format is null then
        v_errs := v_errs || '[{"field": "format", "code": "missing_field"}]';
      elsif v_format not in ('mcq', 'written', 'voice') then
        v_errs := v_errs || '[{"field": "format", "code": "bad_format"}]';
      end if;
      if v_lang not in ('en', 'hi') then
        v_errs := v_errs || '[{"field": "language", "code": "bad_format"}]';
      end if;
      if coalesce(v_skill, '') = '' then
        v_errs := v_errs || '[{"field": "skill", "code": "missing_field"}]';
      elsif v_skill !~ '^[a-z][a-z0-9_]{1,40}$' then
        v_errs := v_errs || '[{"field": "skill", "code": "bad_skill"}]';
      end if;
      if v_row -> 'difficulty' is null or jsonb_typeof(v_row -> 'difficulty') = 'null' then
        v_errs := v_errs || '[{"field": "difficulty", "code": "missing_field"}]';
      elsif jsonb_typeof(v_row -> 'difficulty') <> 'number'
        or (v_row ->> 'difficulty')::numeric not between 0 and 1
        or (v_row ->> 'difficulty')::numeric <> round((v_row ->> 'difficulty')::numeric, 2) then
        v_errs := v_errs || '[{"field": "difficulty", "code": "bad_difficulty"}]';
      else
        v_diff := (v_row ->> 'difficulty')::numeric;
      end if;
      if coalesce(v_stem, '') = '' then
        v_errs := v_errs || '[{"field": "stem", "code": "missing_field"}]';
      elsif char_length(v_stem) > (case when v_format = 'voice' then 2000 else 4000 end) then
        v_errs := v_errs || '[{"field": "stem", "code": "too_long"}]';
      end if;
      if v_format = 'mcq' then
        if v_opts is null or jsonb_typeof(v_opts) = 'null' then
          v_errs := v_errs || '[{"field": "options", "code": "missing_field"}]';
        elsif jsonb_typeof(v_opts) <> 'array' or jsonb_array_length(v_opts) not between 2 and 6
          or exists (select 1 from jsonb_array_elements(v_opts) as o
                     where jsonb_typeof(o) <> 'string' or char_length(o #>> '{}') not between 1 and 500) then
          v_errs := v_errs || '[{"field": "options", "code": "bad_options"}]';
        else
          select jsonb_agg(jsonb_build_object('id', chr(96 + o.n::int), 'text', o.t) order by o.n)
            into v_opts from jsonb_array_elements_text(v_opts) with ordinality as o(t, n);
          if v_param is null then
            if coalesce(v_correct, '') = '' then
              v_errs := v_errs || '[{"field": "correct", "code": "missing_field"}]';
            elsif v_correct !~ '^[a-f]$' or ascii(v_correct) - 96 > jsonb_array_length(v_opts) then
              v_errs := v_errs || '[{"field": "correct", "code": "bad_key"}]';
            end if;
          end if;
        end if;
      elsif v_format = 'written' then
        if coalesce(v_row ->> 'rubricKey', '') = '' then
          v_errs := v_errs || '[{"field": "rubric_key", "code": "missing_field"}]';
        else
          select r.id into v_rubric from public.rubric_versions as r
          where r.org_id = v_org and r.rubric_key = v_row ->> 'rubricKey'
          order by r.version_no desc limit 1;
          if v_rubric is null then
            v_errs := v_errs || '[{"field": "rubric_key", "code": "bad_format"}]';
          end if;
        end if;
      elsif v_format = 'voice' then
        -- B-15: the api fills the defaults (30 and 90 s) before it hashes the content, so both times are always sent.
        if coalesce(jsonb_typeof(v_row -> 'prepSeconds'), 'null') = 'null' then
          v_errs := v_errs || '[{"field": "prep_seconds", "code": "missing_field"}]';
        elsif jsonb_typeof(v_row -> 'prepSeconds') <> 'number' or (v_row ->> 'prepSeconds')::numeric not between 0 and 120
          or (v_row ->> 'prepSeconds')::numeric <> trunc((v_row ->> 'prepSeconds')::numeric) then
          v_errs := v_errs || '[{"field": "prep_seconds", "code": "bad_format"}]';
        else
          v_prep := (v_row ->> 'prepSeconds')::numeric;
        end if;
        if coalesce(jsonb_typeof(v_row -> 'maxAnswerSeconds'), 'null') = 'null' then
          v_errs := v_errs || '[{"field": "max_answer_seconds", "code": "missing_field"}]';
        elsif jsonb_typeof(v_row -> 'maxAnswerSeconds') <> 'number'
          or (v_row ->> 'maxAnswerSeconds')::numeric not between 15 and 300
          or (v_row ->> 'maxAnswerSeconds')::numeric <> trunc((v_row ->> 'maxAnswerSeconds')::numeric) then
          v_errs := v_errs || '[{"field": "max_answer_seconds", "code": "bad_format"}]';
        else
          v_max := (v_row ->> 'maxAnswerSeconds')::numeric;
        end if;
      end if;
      if coalesce(v_row ->> 'imageKey', '') <> '' then
        if coalesce(v_row ->> 'imageAlt', '') = '' then
          v_errs := v_errs || '[{"field": "image_alt", "code": "missing_field"}]';
        elsif char_length(v_row ->> 'imageAlt') > 300 then
          v_errs := v_errs || '[{"field": "image_alt", "code": "too_long"}]';
        end if;
        -- Only an image stored under this org's own prefix (§6.9 content-addressed key).
        if (v_row ->> 'imageKey') !~ ('^item-media/' || v_org::text || '/[0-9a-f]{64}\.(png|jpg|webp)$') then
          v_errs := v_errs || '[{"field": "image_file", "code": "bad_image_ref"}]';
        else
          v_media := jsonb_build_array(jsonb_build_object('key', v_row ->> 'imageKey', 'alt', v_row ->> 'imageAlt'));
        end if;
      end if;
      if v_param is not null then
        if v_format is distinct from 'mcq' then
          v_errs := v_errs || '[{"field": "param_spec_json", "code": "bad_param_spec"}]';
        elsif jsonb_typeof(v_row -> 'variants') is distinct from 'array' or jsonb_array_length(v_row -> 'variants') = 0 then
          v_errs := v_errs || '[{"field": "param_spec_json", "code": "variant_generation_failed"}]';
        end if;
      end if;
      if jsonb_array_length(v_errs) = 0 then
        if exists (select 1 from public.item_versions as v
                   where v.org_id = v_org and v.import_job_id = p_job and v.content_sha256 = v_sha) then
          v_errs := '[{"field": "row", "code": "duplicate_in_file"}]';
        elsif exists (select 1 from public.item_versions as v
                      where v.org_id = v_org and v.workspace_id = v_ws and v.section_id is null
                        and v.import_job_id is distinct from p_job and v.content_sha256 = v_sha
                        and v.status <> 'not_approved') then
          v_errs := '[{"field": "row", "code": "duplicate_in_bank"}]';
        end if;
      end if;
    end if;

    if jsonb_array_length(v_errs) = 0 then
      begin
        insert into public.items (org_id, workspace_id, format, skill_key)
          values (v_org, v_ws, v_format::public.section_format, v_skill)
          returning id into v_item;
        insert into public.item_versions (org_id, item_id, format, stem, options, rubric_version_id, skill_key, difficulty,
            media, is_parameterised, param_spec, content_sha256, import_job_id, import_row_no, language, prep_seconds,
            max_answer_seconds)
          values (v_org, v_item, v_format::public.section_format, v_stem, case when v_format = 'mcq' then v_opts end,
            v_rubric, v_skill, v_diff, v_media, v_param is not null, v_param, v_sha, p_job, v_no, v_lang, v_prep,
            v_max)
          returning id into v_ver;
        if v_format = 'mcq' and v_param is null then
          insert into public.item_answer_keys (org_id, item_version_id, format, key)
            values (v_org, v_ver, 'mcq', jsonb_build_object('option_id', v_correct));
        end if;
        if v_param is not null then
          for v_var in select e from jsonb_array_elements(v_row -> 'variants') as e loop
            insert into public.item_variants (org_id, item_version_id, variant_no, params, stem, options, difficulty,
                content_sha256)
              values (v_org, v_ver, (v_var ->> 'variantNo')::int, v_var -> 'params', v_var ->> 'stem', v_var -> 'options',
                (v_var ->> 'difficulty')::numeric, v_var ->> 'contentSha256')
              returning id into v_var_id;
            insert into public.item_variant_keys (org_id, item_variant_id, key)
              values (v_org, v_var_id, jsonb_build_object('option_id', v_var ->> 'correctOptionId'));
          end loop;
        end if;
        -- Q23: the importer approves at import; R5-37: a library import waits for its expert review.
        update public.item_versions
          set status = case when v_lib then 'in_review' else 'approved' end::public.item_status
          where org_id = v_org and id = v_ver;
      exception when others then
        get stacked diagnostics v_msg = message_text, v_constraint = constraint_name;
        v_errs := case
          when v_msg = 'TRACE_GUARD: skill not found' then '[{"field": "skill", "code": "bad_skill"}]'
          when v_msg in ('TRACE_GUARD: a variant difficulty must be within 0.10 of its item',
              'TRACE_GUARD: a parameterised item needs its variants', 'TRACE_GUARD: every variant needs its answer key')
            or v_constraint like 'item\_variant%' then '[{"field": "param_spec_json", "code": "variant_generation_failed"}]'
          when v_msg in ('TRACE_BAD_ANSWER_KEY', 'TRACE_GUARD: a multiple-choice item needs its answer key')
            then '[{"field": "correct", "code": "bad_key"}]'
          when v_constraint = 'item_versions_media_check' then '[{"field": "image_file", "code": "bad_image_ref"}]'
          when v_constraint in ('item_versions_param_spec_check', 'item_versions_parameterised')
            then '[{"field": "param_spec_json", "code": "bad_param_spec"}]'
          when v_constraint = 'item_versions_check' then '[{"field": "options", "code": "bad_options"}]'
          when v_constraint = 'item_versions_stem_check' then '[{"field": "stem", "code": "too_long"}]'
        end;
        -- Anything else is not a row error: the whole batch fails and the api retries or reports it.
        if v_errs is null then
          raise;
        end if;
      end;
    end if;

    if jsonb_array_length(v_errs) > 0 then
      insert into public.import_row_errors (org_id, import_job_id, row_no, field, error_code)
        select v_org, p_job, v_no, x ->> 'field', x ->> 'code' from jsonb_array_elements(v_errs) as x
        on conflict do nothing;
    end if;
  end loop;

  return jsonb_build_object(
    'accepted', (select count(*) from public.item_versions as v
                 where v.org_id = v_org and v.import_job_id = p_job and v.import_row_no = any (v_nos)),
    'errors', coalesce((
      select jsonb_agg(jsonb_build_object('rowNo', e.row_no, 'field', e.field, 'code', e.error_code)
               order by e.row_no, e.field)
      from public.import_row_errors as e
      where e.org_id = v_org and e.import_job_id = p_job and e.row_no = any (v_nos)), '[]'::jsonb));
end
$$;
revoke execute on function public.import_item_batch(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.import_item_batch(uuid, jsonb) to authenticated;

-- publish_source_v2 (from 20261024030000): a voice item carries its two times and an item that is not English its language.
create or replace function public.publish_source_v2(p_org_id uuid, p_test_version_id uuid, p_frozen boolean)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
-- m3b:publish_source_v2
  with v as (
    select tv.id, tv.org_id
    from public.test_versions as tv
    where tv.org_id = p_org_id and tv.id = p_test_version_id and p_frozen is not null
  ),
  members as (
    select s.id as section_id, iv.id as item_version_id, null::int as exposure_at_publish
    from v
    join public.sections as s on s.org_id = v.org_id and s.test_version_id = v.id and s.pool_id is not null
    join public.pool_items as pi on pi.org_id = s.org_id and pi.pool_id = s.pool_id
    join public.item_versions as iv
      on iv.org_id = pi.org_id and iv.id = pi.item_version_id and iv.status = 'approved' and iv.section_id is null
    where p_frozen is false
    union all
    select s.id, iv.id, null::int
    from v
    join public.sections as s on s.org_id = v.org_id and s.test_version_id = v.id and s.pool_id is null
    join public.item_versions as iv on iv.org_id = s.org_id and iv.section_id = s.id
    where p_frozen is false
    union all
    select sp.section_id, sp.item_version_id, sp.exposure_at_publish
    from v
    join public.section_pool_snapshot as sp on sp.org_id = v.org_id and sp.test_version_id = v.id
    where p_frozen is true
  ),
  items as (
    select iv.id, iv.item_id, iv.test_version_id, iv.section_id, iv.format, iv.position, iv.stem, iv.options,
      iv.rubric_version_id, iv.media, iv.skill_key, iv.difficulty, iv.is_parameterised,
      iv.language, iv.prep_seconds, iv.max_answer_seconds
    from public.item_versions as iv
    where iv.org_id = p_org_id and iv.id in (select m.item_version_id from members as m)
  ),
  variants as (
    select va.id, va.item_version_id, va.variant_no, va.stem, va.options
    from public.item_variants as va
    where va.org_id = p_org_id
      and va.item_version_id in (select i.id from items as i where i.is_parameterised)
  ),
  -- Counted from the event table (index item_exposure_events_item_idx on (org_id, item_id)); the same rows the
  -- exposure view groups, but bounded by the member items instead of aggregating the whole org first.
  exposure as (
    select e.item_id, count(*)::int as served_count
    from public.item_exposure_events as e
    where p_frozen is false and e.org_id = p_org_id and e.item_id in (select i.item_id from items as i)
    group by e.item_id
  )
  select case when exists (select 1 from v) then jsonb_build_object(
    'members', coalesce((select jsonb_agg(to_jsonb(m) order by m.section_id, m.item_version_id) from members as m),
      '[]'::jsonb),
    -- An English MCQ or written item keeps exactly the M1 package columns.
    'items', coalesce((select jsonb_agg((to_jsonb(i) - '{language,prep_seconds,max_answer_seconds}'::text[])
        || case when i.language <> 'en' then jsonb_build_object('language', i.language) else '{}'::jsonb end
        || case when i.format = 'voice' then jsonb_build_object('prep_seconds', i.prep_seconds, 'max_answer_seconds',
             i.max_answer_seconds) else '{}'::jsonb end order by i.id) from items as i), '[]'::jsonb),
    'variants', coalesce((select jsonb_agg(to_jsonb(va) order by va.item_version_id, va.variant_no)
      from variants as va), '[]'::jsonb),
    'exposure', coalesce((select jsonb_agg(to_jsonb(e) order by e.item_id) from exposure as e), '[]'::jsonb)
  ) end
$$;
revoke all on function public.publish_source_v2(uuid, uuid, boolean) from public;
grant execute on function public.publish_source_v2(uuid, uuid, boolean) to authenticated;

-- ===== 5. Voice sections and package version 3 =====
alter table public.test_versions
  add constraint test_versions_package_version_check check (package_version in (1, 2, 3));
-- As sections_written_forward_only: a recording is made once, so a candidate never goes back to it. A voice section has no
-- paste rule either (sections_paste_rule_written).
alter table public.sections add constraint sections_voice_forward_only
  check (navigation is null or format <> 'voice' or navigation = 'forward_only');

-- test_versions_guard (from 20261023020000:617-982): a voice section draws from a pool with a spare item, and a version
-- with one is package 3.
create or replace function private.test_versions_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:test_versions_guard
declare
  v_ws uuid;
  v_band uuid;
  v_uid uuid := (select auth.uid());
  v_member uuid;
  v_role public.org_role;
  v_settings jsonb;
  v_catalog text;
  v_v2 boolean;
  v_timed int;
  v_sections int;
begin
  if tg_op = 'INSERT' then
    -- Lock the test row: serialises version_no assignment and the one-open-draft rule with other inserts.
    select t.workspace_id into v_ws
    from public.tests as t where t.org_id = new.org_id and t.id = new.test_id for no key update;
    if not found then
      raise exception 'TRACE_GUARD: test not found' using errcode = '23503';
    end if;
    if new.status is distinct from 'draft' then
      raise exception 'TRACE_GUARD: a test version starts as a draft' using errcode = '42501';
    end if;
    new.workspace_id := v_ws;
    new.created_by := case when private.is_operator() then new.created_by else v_uid end;  -- as tests_guard (m-1)
    new.published_at := null;
    new.published_by := null;
    if new.version_no is null then
      select coalesce(max(v.version_no), 0) + 1 into new.version_no
      from public.test_versions as v where v.org_id = new.org_id and v.test_id = new.test_id;
    end if;
    -- The M1 columns are set by test_versions_m1_insert (below), so this insert path still runs on a D1-shaped row.
    return new;
  end if;

  -- UPDATE (DELETE has its own trigger).
  if new.id is distinct from old.id or new.org_id is distinct from old.org_id
    or new.workspace_id is distinct from old.workspace_id or new.test_id is distinct from old.test_id
    or new.version_no is distinct from old.version_no or new.created_by is distinct from old.created_by
    or new.created_at is distinct from old.created_at
    or new.ruleset_version_id is distinct from old.ruleset_version_id
    or new.notice_version_id is distinct from old.notice_version_id then
    raise exception 'TRACE_GUARD: test version id, org, workspace, test, number, creator and pins are immutable'
      using errcode = '42501';
  end if;

  if old.status = 'retired' then
    if new is distinct from old then
      raise exception 'TRACE_GUARD: a retired test version is terminal' using errcode = '42501';
    end if;
    return new;
  end if;

  if old.status = 'published' then
    if new.status = 'published' then
      -- Even an identical update is refused, so a second (racing) publisher gets an error, not a silent no-op.
      raise exception 'TRACE_GUARD: a published test version is frozen' using errcode = '42501';
    elsif new.status = 'retired' then
      if new.total_time_seconds is distinct from old.total_time_seconds
        or new.quality_cutoff is distinct from old.quality_cutoff
        or new.content_sha256 is distinct from old.content_sha256
        or new.published_at is distinct from old.published_at
        or new.published_by is distinct from old.published_by
        -- R5-33: the M1 columns freeze with the version.
        or new.min_pool_ratio is distinct from old.min_pool_ratio
        or new.package_version is distinct from old.package_version
        or new.role_template_version_id is distinct from old.role_template_version_id then
        raise exception 'TRACE_GUARD: a published test version is frozen' using errcode = '42501';
      end if;
      return new;
    end if;
    raise exception 'TRACE_GUARD: status change not allowed' using errcode = '42501';
  end if;

  -- old.status = 'draft'
  new.min_pool_ratio := old.min_pool_ratio;
  new.package_version := old.package_version;
  new.role_template_version_id := old.role_template_version_id;
  if new.status = 'draft' then
    new.published_at := null;
    new.published_by := null;
    return new;
  end if;
  if new.status <> 'published' then
    raise exception 'TRACE_GUARD: status change not allowed' using errcode = '42501';
  end if;

  -- Publish. The row lock taken before this trigger fired serialises concurrent publishes of this version; the
  -- tests row lock also serialises against a concurrent draft insert (M0b D9 pattern).
  perform 1 from public.tests as t where t.org_id = new.org_id and t.id = new.test_id for no key update;
  if new.content_sha256 is null then
    raise exception 'TRACE_GUARD: publish needs the content hash' using errcode = '42501';
  end if;
  if new.ruleset_version_id is null or new.notice_version_id is null then
    raise exception 'TRACE_GUARD: publish needs the pinned ruleset and notice' using errcode = '42501';
  end if;
  select r.band_rule_version_id, r.settings, r.catalog_version into v_band, v_settings, v_catalog
  from public.ruleset_versions as r where r.org_id = new.org_id and r.id = new.ruleset_version_id
  for share;
  if v_band is null then
    raise exception 'TRACE_GUARD: publish needs a ruleset with a band rule version' using errcode = '42501';
  end if;
  if not exists (select 1 from public.sections as s where s.org_id = new.org_id and s.test_version_id = new.id) then
    raise exception 'TRACE_GUARD: publish needs at least one section' using errcode = '42501';
  end if;
  -- B-15: a spoken question always comes from a pool, so a retake can ask another one. Checked before the next rule,
  -- which would only say that the section has no item (a voice item is never inline).
  if exists (
    select 1 from public.sections as s
    where s.org_id = new.org_id and s.test_version_id = new.id and s.format = 'voice' and s.pool_id is null
  ) then
    raise exception 'TRACE_GUARD: a voice section draws from a pool' using errcode = '42501';
  end if;
  -- R2-1: replaces D1's "every section has an item": an inline section has its items, a pool section has none of its
  -- own and draws from its pool.
  if exists (
    select 1 from public.sections as s
    where s.org_id = new.org_id and s.test_version_id = new.id and s.pool_id is null
      and not exists (select 1 from public.item_versions as i where i.org_id = s.org_id and i.section_id = s.id)
  ) then
    raise exception 'TRACE_GUARD: every section needs at least one item' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.sections as s
    where s.org_id = new.org_id and s.test_version_id = new.id and s.pool_id is not null
      and exists (select 1 from public.item_versions as i where i.org_id = s.org_id and i.section_id = s.id)
  ) then
    raise exception 'TRACE_GUARD: a section either serves its own items or draws from one pool' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.sections as s
    join public.pools as p on p.org_id = s.org_id and p.id = s.pool_id
    where s.org_id = new.org_id and s.test_version_id = new.id and (p.status <> 'active' or p.format <> s.format)
  ) then
    raise exception 'TRACE_GUARD: a section draws from an active pool of its format' using errcode = '42501';
  end if;
  -- E4 (a pool section needs at least draw_count approved items) is checked on the written snapshot below (DB-M1-9), so
  -- a pool change committed between a check and the snapshot cannot leave a section short.
  if exists (
    select 1 from public.item_versions as i
    where i.org_id = new.org_id and i.test_version_id = new.id and i.format = 'mcq'
      and not exists (
        select 1
        from public.item_answer_keys as k, jsonb_array_elements(i.options) as o
        where k.org_id = i.org_id and k.item_version_id = i.id and o ->> 'id' = k.key ->> 'option_id'
      )
  ) then
    raise exception 'TRACE_GUARD: every multiple-choice item needs a valid answer key' using errcode = '42501';
  end if;
  -- The same for the approved pool items a pool section can draw (each variant of a parameterised item).
  if exists (
    select 1 from public.sections as s
    join public.pool_items as pi on pi.org_id = s.org_id and pi.pool_id = s.pool_id
    join public.item_versions as i on i.org_id = pi.org_id and i.id = pi.item_version_id
    where s.org_id = new.org_id and s.test_version_id = new.id and i.status = 'approved' and i.format = 'mcq'
      and ((not i.is_parameterised and not exists (
              select 1 from public.item_answer_keys as k, jsonb_array_elements(i.options) as o
              where k.org_id = i.org_id and k.item_version_id = i.id and o ->> 'id' = k.key ->> 'option_id'))
        or (i.is_parameterised and (
              not exists (select 1 from public.item_variants as v where v.org_id = i.org_id and v.item_version_id = i.id)
              or exists (
                select 1 from public.item_variants as v
                where v.org_id = i.org_id and v.item_version_id = i.id
                  and not exists (select 1 from public.item_variant_keys as vk
                                  where vk.org_id = v.org_id and vk.item_variant_id = v.id)))))
  ) then
    raise exception 'TRACE_GUARD: every multiple-choice item needs a valid answer key' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.item_versions as i
    where i.org_id = new.org_id and i.test_version_id = new.id and i.format = 'written'
      and i.rubric_version_id is null
  ) or exists (
    -- Carried Medium (defence in depth): the same for the approved written pool items a pool section can draw.
    select 1 from public.sections as s
    join public.pool_items as pi on pi.org_id = s.org_id and pi.pool_id = s.pool_id
    join public.item_versions as i on i.org_id = pi.org_id and i.id = pi.item_version_id
    where s.org_id = new.org_id and s.test_version_id = new.id and i.status = 'approved' and i.format = 'written'
      and i.rubric_version_id is null
  ) then
    raise exception 'TRACE_GUARD: every written item needs a rubric' using errcode = '42501';
  end if;

  -- Package version (R3-1): v2 when the version uses any M1 feature or has settings; a v1 draft publishes as D1.
  v_v2 := v_settings is not null
    or exists (
      select 1 from public.sections as s
      where s.org_id = new.org_id and s.test_version_id = new.id
        and (s.pool_id is not null or s.navigation is not null or s.shuffle_items or s.shuffle_options
          or s.paste_rule is not null or s.blueprint is not null)
    )
    or exists (
      select 1 from public.item_versions as i
      where i.org_id = new.org_id and i.test_version_id = new.id and i.media is not null
    );
  -- R5-34: a draft without settings cannot dodge the org's admin locks.
  if v_settings is null and exists (select 1 from public.org_integrity_locks as l where l.org_id = new.org_id) then
    raise exception 'TRACE_GUARD: settings required while admin locks exist' using errcode = '42501';
  end if;
  if v_v2 and v_settings is null then
    raise exception 'TRACE_GUARD: a version that uses M1 features needs its integrity settings' using errcode = '42501';
  end if;
  if v_settings is not null then
    -- E16: a lock added after the settings were saved is enforced at publish.
    perform private.integrity_settings_check(new.org_id, v_settings, v_catalog);
  end if;

  if v_v2 then
    select count(*), count(s.time_limit_seconds) into v_sections, v_timed
    from public.sections as s where s.org_id = new.org_id and s.test_version_id = new.id;
    if exists (
      select 1 from public.sections as s
      where s.org_id = new.org_id and s.test_version_id = new.id and s.navigation is null
    ) then
      raise exception 'TRACE_GUARD: every section of a version 2 test has its navigation' using errcode = '42501';
    end if;
    -- DB-M1-1 (rule 3, fairness): the candidate's paste rule and the band input come from one setting. A written section
    -- names its paste rule and it equals the settings' paste_written (a paste rule without settings is refused above).
    if exists (
      select 1 from public.sections as s
      where s.org_id = new.org_id and s.test_version_id = new.id and s.format = 'written' and s.paste_rule is null
    ) then
      raise exception 'TRACE_GUARD: a written section of a version 2 test has its paste rule' using errcode = '42501';
    end if;
    if exists (
      select 1 from public.sections as s
      where s.org_id = new.org_id and s.test_version_id = new.id and s.format = 'written'
        and s.paste_rule is distinct from v_settings ->> 'paste_written'
    ) then
      raise exception 'TRACE_GUARD: a written section''s paste rule follows the test''s paste setting'
        using errcode = '42501';
    end if;
    -- R2-13 / Q26: weights sum to 100.
    if (select sum(s.weight) from public.sections as s where s.org_id = new.org_id and s.test_version_id = new.id) <> 100 then
      raise exception 'TRACE_GUARD: section weights must sum to 100' using errcode = '42501';
    end if;
    -- M1-11: every section timed or none; when timed, the total is their sum.
    if v_timed not in (0, v_sections) then
      raise exception 'TRACE_GUARD: either every section is timed or none is' using errcode = '42501';
    end if;
    if v_timed = v_sections and new.total_time_seconds <> (
      select sum(s.time_limit_seconds) from public.sections as s where s.org_id = new.org_id and s.test_version_id = new.id
    ) then
      raise exception 'TRACE_GUARD: the total time is the sum of the section times' using errcode = '42501';
    end if;
    -- R5-9: a candidate is served at most 100 items.
    -- W0-13: a voice item counts twice, since each may be retaken once and a mirror message holds 100 served rows.
    if (select coalesce(sum(s.draw_count * case when s.format = 'voice' then 2 else 1 end), 0) from public.sections as s
        where s.org_id = new.org_id and s.test_version_id = new.id and s.pool_id is not null)
      + (select count(*) from public.item_versions as i where i.org_id = new.org_id and i.test_version_id = new.id) > 100 then
      raise exception 'TRACE_GUARD: a candidate is served at most 100 items' using errcode = '42501';
    end if;
    -- DB-M1-12 (§5 SectionDraft.blueprint, M1-10): strata quotas belong to a pool section and sum to its draw.
    if exists (
      select 1 from public.sections as s
      cross join lateral (
        select case when jsonb_typeof(s.blueprint -> 'strata') = 'array' then s.blueprint -> 'strata' else '[]'::jsonb end
          as strata
      ) as b
      where s.org_id = new.org_id and s.test_version_id = new.id and s.blueprint is not null
        and (s.pool_id is null
          or jsonb_typeof(s.blueprint -> 'strata') is distinct from 'array'
          or exists (
            -- Carried Low: every quota is a whole number of at least 1.
            select 1 from jsonb_array_elements(b.strata) as e
            cross join lateral (
              select case when jsonb_typeof(e -> 'count') = 'number' then (e ->> 'count')::numeric end as n
            ) as q
            where q.n is null or q.n < 1 or q.n <> trunc(q.n)
          )
          or (select coalesce(sum(case when jsonb_typeof(e -> 'count') = 'number' then (e ->> 'count')::numeric end), 0)
              from jsonb_array_elements(b.strata) as e) <> s.draw_count)
    ) then
      raise exception 'TRACE_GUARD: a section''s strata quotas sum to its draw' using errcode = '42501';
    end if;
    -- R3-3: an item may appear in only one section of a version.
    if exists (
      select x.item_version_id from (
        select pi.item_version_id
        from public.sections as s
        join public.pool_items as pi on pi.org_id = s.org_id and pi.pool_id = s.pool_id
        join public.item_versions as i on i.org_id = pi.org_id and i.id = pi.item_version_id and i.status = 'approved'
        where s.org_id = new.org_id and s.test_version_id = new.id
        union all
        select i.id from public.item_versions as i where i.org_id = new.org_id and i.test_version_id = new.id
      ) as x
      group by x.item_version_id having count(*) > 1
    ) then
      raise exception 'TRACE_GUARD: an item may appear in only one section' using errcode = '42501';
    end if;
    -- The snapshot (R3-2): what each section can serve, with the exposure frozen for the weighted draw.
    perform set_config('trace.publishing', new.id::text, true);
    insert into public.section_pool_snapshot (org_id, section_id, item_version_id, workspace_id, test_id, test_version_id,
        exposure_at_publish)
      select s.org_id, s.id, i.id, s.workspace_id, s.test_id, s.test_version_id,
        (select count(*) from public.item_exposure_events as e where e.org_id = i.org_id and e.item_id = i.item_id)
      from public.sections as s
      join public.pool_items as pi on pi.org_id = s.org_id and pi.pool_id = s.pool_id
      join public.item_versions as i on i.org_id = pi.org_id and i.id = pi.item_version_id and i.status = 'approved'
      where s.org_id = new.org_id and s.test_version_id = new.id
      union all
      select s.org_id, s.id, i.id, s.workspace_id, s.test_id, s.test_version_id,
        (select count(*) from public.item_exposure_events as e where e.org_id = i.org_id and e.item_id = i.item_id)
      from public.sections as s
      join public.item_versions as i on i.org_id = s.org_id and i.section_id = s.id
      where s.org_id = new.org_id and s.test_version_id = new.id and s.pool_id is null;
    perform set_config('trace.publishing', '', true);
    -- E4 on the snapshot just written (DB-M1-9): a pool section holds at least draw_count items.
    if exists (
      select 1 from public.sections as s
      where s.org_id = new.org_id and s.test_version_id = new.id and s.pool_id is not null
        and s.draw_count > (
          select count(*) from public.section_pool_snapshot as sp where sp.org_id = s.org_id and sp.section_id = s.id
        )
    ) then
      raise exception 'TRACE_GUARD: the pool has fewer approved items than the section draws' using errcode = '42501';
    end if;
    -- B-17, B-18, W0-16: a retake asks a question no draw of the session holds, so a voice pool keeps at least one spare
    -- question. Bank items are counted, not their versions.
    if exists (
      select 1 from public.sections as s
      where s.org_id = new.org_id and s.test_version_id = new.id and s.format = 'voice'
        and s.draw_count >= (
          select count(distinct i.item_id)
          from public.section_pool_snapshot as sp
          join public.item_versions as i on i.org_id = sp.org_id and i.id = sp.item_version_id
          where sp.org_id = s.org_id and sp.section_id = s.id
        )
    ) then
      raise exception 'TRACE_GUARD: a voice section draws fewer items than its pool holds' using errcode = '42501';
    end if;
    -- E22 (DB-M1-12): a package holds at most 5,000 items (R5-9), which also bounds min_pool_ratio (numeric(6, 2)).
    if (select count(*) from public.section_pool_snapshot as sp
        where sp.org_id = new.org_id and sp.test_version_id = new.id) > 5000 then
      raise exception 'TRACE_GUARD: a version holds at most 5,000 items' using errcode = '42501';
    end if;
    new.min_pool_ratio := (
      select min(round((select count(*) from public.section_pool_snapshot as sp
                        where sp.org_id = s.org_id and sp.section_id = s.id)::numeric / s.draw_count, 2))
      from public.sections as s
      where s.org_id = new.org_id and s.test_version_id = new.id and s.pool_id is not null
    );
    -- TestPackageV3 = v2 plus the voice kind (B-15); a version without a voice section stays v2.
    new.package_version := case when exists (
      select 1 from public.sections as s
      where s.org_id = new.org_id and s.test_version_id = new.id and s.format = 'voice'
    ) then 3 else 2 end;
  else
    new.min_pool_ratio := null;
    new.package_version := 1;
  end if;

  new.published_at := now();
  new.published_by := v_uid;

  -- The ruleset freezes with the version (Q20).
  update public.ruleset_versions
    set published_at = new.published_at
    where org_id = new.org_id and id = new.ruleset_version_id and published_at is null;

  -- The creator is assigned automatically so they can view evidence (R-15). as_role = the highest of
  -- org_owner | admin | recruiter that their membership holds; skipped if the membership is no longer active, or
  -- is scoped to another workspace than the test's (M-1). Only on the test's first publish (DB review m1 m-2): a
  -- later version's publish never re-adds a creator that an owner or admin unassigned.
  select m.id,
    case
      when 'org_owner' = any (m.roles) then 'org_owner'::public.org_role
      when 'admin' = any (m.roles) then 'admin'::public.org_role
      when 'recruiter' = any (m.roles) then 'recruiter'::public.org_role
    end
  into v_member, v_role
  from public.tests as t
  join public.memberships as m on m.org_id = t.org_id and m.user_id = t.created_by and m.status = 'active'
  where t.org_id = new.org_id and t.id = new.test_id
    and (m.workspace_id is null or m.workspace_id = t.workspace_id)
    and not exists (
      select 1 from public.test_versions as v
      where v.org_id = new.org_id and v.test_id = new.test_id and v.id <> new.id and v.published_at is not null
    );
  if v_member is not null and v_role is not null then
    insert into public.assignments (org_id, membership_id, test_id, as_role)
      values (new.org_id, v_member, new.test_id, v_role)
      on conflict (org_id, membership_id, test_id) do nothing;
  end if;
  return new;
end
$$;
revoke execute on function private.test_versions_guard() from public, anon, authenticated, service_role;

-- test_versions_snapshot_digest (from 20261023060000:13-49): package 3 has a snapshot and a digest as package 2.
create or replace function private.test_versions_snapshot_digest()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:test_versions_snapshot_digest
declare
  v_digest text;
begin
  if tg_op = 'INSERT' then
    new.snapshot_digest := null;
    return new;
  end if;
  if old.status <> 'draft' then
    if new.snapshot_digest is distinct from old.snapshot_digest then
      raise exception 'TRACE_GUARD: a published test version is frozen' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.status is distinct from 'published' or coalesce(new.package_version, 1) not in (2, 3) then
    new.snapshot_digest := null;
    return new;
  end if;
  if new.snapshot_digest is null then
    raise exception 'TRACE_GUARD: publish needs the snapshot digest' using errcode = '42501';
  end if;
  select private.snapshot_digest_of(array_agg(sp.section_id::text || ':' || sp.item_version_id::text))
    into v_digest
  from public.section_pool_snapshot as sp
  where sp.org_id = new.org_id and sp.test_version_id = new.id;
  if v_digest is distinct from new.snapshot_digest then
    raise exception 'TRACE_GUARD: the package was built from another snapshot' using errcode = '40001';
  end if;
  return new;
end
$$;
revoke execute on function private.test_versions_snapshot_digest() from public, anon, authenticated, service_role;

-- ===== 6. Attempts (B-17, B-18, I-M3b-6) =====
-- session_items_guard (from 20261023020000:1089-1194): the draw is counted on attempt 1. Its lock is unchanged: the
-- session row FOR NO KEY UPDATE, so inserts of one session are serialised.
create or replace function private.session_items_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:session_items_guard
declare
  v_tv uuid;
  v_ws uuid;
  v_test uuid;
  v_pkg smallint;
  v_item_tv uuid;
  v_section uuid;
  v_param boolean;
  v_format public.section_format;
  v_options jsonb;
  v_pool uuid;
  v_draw int;
begin
  if tg_op = 'UPDATE' then
    raise exception 'TRACE_GUARD: session items are insert-only' using errcode = '42501';
  end if;
  if current_setting('role') is distinct from 'trace_worker' then
    raise exception 'TRACE_GUARD: session items are written by the mirror only' using errcode = '42501';
  end if;
  select s.test_version_id, s.workspace_id, s.test_id, v.package_version into v_tv, v_ws, v_test, v_pkg
  from public.sessions as s
  join public.test_versions as v on v.org_id = s.org_id and v.id = s.test_version_id
  where s.org_id = new.org_id and s.id = new.session_id;
  if not found then
    raise exception 'TRACE_GUARD: session not found' using errcode = '23503';
  end if;
  select i.test_version_id, i.section_id, i.is_parameterised, i.format, i.options
    into v_item_tv, v_section, v_param, v_format, v_options
  from public.item_versions as i where i.org_id = new.org_id and i.id = new.item_version_id;
  if not found then
    raise exception 'TRACE_GUARD: item version not found' using errcode = '23503';
  end if;

  if v_pkg = 1 then
    if v_item_tv is distinct from v_tv then
      raise exception 'TRACE_GUARD: the item belongs to another test version' using errcode = '42501';
    end if;
    if new.section_id is not null and new.section_id is distinct from v_section then
      raise exception 'TRACE_GUARD: the item belongs to another section' using errcode = '42501';
    end if;
    -- R5-43: a version 1 session stores served items only.
    if new.served_at is null then
      raise exception 'TRACE_GUARD: a version 1 item is stored when served' using errcode = '42501';
    end if;
    if new.item_variant_id is not null or new.option_order is not null or new.draw_seed_sha256 is not null then
      raise exception 'TRACE_GUARD: a version 1 item has no variant, option order or draw seed' using errcode = '42501';
    end if;
    new.section_id := v_section;
  else
    if new.section_id is null then
      raise exception 'TRACE_GUARD: a version 2 item names its section' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.section_pool_snapshot as sp
      where sp.org_id = new.org_id and sp.test_version_id = v_tv and sp.section_id = new.section_id
        and sp.item_version_id = new.item_version_id
    ) then
      raise exception 'TRACE_GUARD: the item is not in the published snapshot of its section' using errcode = '42501';
    end if;
    select s.pool_id, s.draw_count into v_pool, v_draw
    from public.sections as s where s.org_id = new.org_id and s.id = new.section_id;
    if v_pool is null and new.served_at is null then
      raise exception 'TRACE_GUARD: an inline item is stored when served' using errcode = '42501';
    end if;
    -- DB-M1-4 (R5-19 slots): a pool section stores at most draw_count rows per session, at positions 1..draw_count. The
    -- session row lock serialises concurrent mirror inserts of the same session.
    if v_pool is not null then
      perform 1 from public.sessions as s where s.org_id = new.org_id and s.id = new.session_id for no key update;
      if new.position > v_draw then
        raise exception 'TRACE_GUARD: the position is outside the section''s draw' using errcode = '42501';
      end if;
      -- B-18: a retake takes the place of its original, not a slot of the draw (session_items_retake_guard checks it).
      if new.attempt = 1 and (select count(*) from public.session_items as si
          where si.org_id = new.org_id and si.session_id = new.session_id and si.section_id = new.section_id
            and si.attempt = 1) >= v_draw then
        raise exception 'TRACE_GUARD: the section''s draw is full' using errcode = '42501';
      end if;
    end if;
    -- R5-39 a: a parameterised item is served as exactly one of its variants.
    if (new.item_variant_id is not null) is distinct from v_param then
      raise exception 'TRACE_GUARD: a parameterised item is served as one of its variants' using errcode = '42501';
    end if;
    if new.item_variant_id is not null then
      select v.options into v_options from public.item_variants as v
      where v.org_id = new.org_id and v.id = new.item_variant_id;
    end if;
    if new.option_order is not null and (
      v_format <> 'mcq'
      or jsonb_array_length(new.option_order) <> jsonb_array_length(v_options)
      or exists (select 1 from jsonb_array_elements(new.option_order) as e where jsonb_typeof(e) <> 'string')
      or (select array_agg(e order by e) from jsonb_array_elements_text(new.option_order) as e)
        is distinct from (select array_agg(o ->> 'id' order by o ->> 'id') from jsonb_array_elements(v_options) as o)
    ) then
      raise exception 'TRACE_GUARD: the option order is a permutation of the served options' using errcode = '42501';
    end if;
  end if;
  new.workspace_id := v_ws;
  new.test_id := v_test;
  return new;
end
$$;
revoke execute on function private.session_items_guard() from public, anon, authenticated, service_role;

-- unique (retake_of) and unique (org_id, session_id, item_version_id) already allow one retake per position and refuse the
-- same version (so the same variant); this adds what they cannot say. An AFTER trigger: the row has its final values, and
-- a replayed row that ON CONFLICT skips is not checked again. It takes no lock.
create function private.session_items_retake_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_section uuid;
  v_position int;
  v_attempt smallint;
  v_served timestamptz;
  v_format public.section_format;
begin
  select o.section_id, o.position, o.attempt, o.served_at, i.format
    into v_section, v_position, v_attempt, v_served, v_format
  from public.session_items as o
  join public.item_versions as i on i.org_id = o.org_id and i.id = o.item_version_id
  where o.org_id = new.org_id and o.id = new.retake_of and o.session_id = new.session_id;
  if not found then
    raise exception 'TRACE_GUARD: the retaken item was not found in this session' using errcode = '23503';
  end if;
  if v_format is distinct from 'voice' then
    raise exception 'TRACE_GUARD: only a voice answer is retaken' using errcode = '42501';
  end if;
  if v_attempt is distinct from 1 or v_section is distinct from new.section_id or v_position is distinct from new.position then
    raise exception 'TRACE_GUARD: a retake takes the section and position of its first attempt' using errcode = '42501';
  end if;
  if v_served is null or new.served_at is null or new.served_at < v_served then
    raise exception 'TRACE_GUARD: a retake is served after its first attempt' using errcode = '42501';
  end if;
  -- W0-16: another version of a bank item this session already drew, served or not, is no new question. session_items_guard
  -- holds the session row, so no concurrent insert can add one unseen.
  if exists (
    select 1
    from public.item_versions as n
    join public.item_versions as u on u.org_id = n.org_id and u.item_id = n.item_id
    join public.session_items as si on si.org_id = u.org_id and si.item_version_id = u.id
    where n.org_id = new.org_id and n.id = new.item_version_id and si.session_id = new.session_id and si.id <> new.id
  ) then
    raise exception 'TRACE_GUARD: a retake asks a new question' using errcode = '42501';
  end if;
  return null;
end
$$;
revoke execute on function private.session_items_retake_guard() from public, anon, authenticated, service_role;
create trigger session_items_retake_guard after insert on public.session_items
  for each row when (new.retake_of is not null) execute function private.session_items_retake_guard();
alter table public.session_items enable always trigger session_items_retake_guard;

-- responses_guard (from 20261023020000:1217-1249): the answer to a voice item is its audio (media_objects). Without this a
-- 'choice' response would pass, since the old rule only told written from everything else.
create or replace function private.responses_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:responses_guard
declare
  v_format public.section_format;
  v_served timestamptz;
begin
  if tg_op = 'UPDATE' then
    raise exception 'TRACE_GUARD: responses are insert-only' using errcode = '42501';
  end if;
  if current_setting('role') is distinct from 'trace_worker' then
    raise exception 'TRACE_GUARD: responses are written by the mirror only' using errcode = '42501';
  end if;
  select i.format, si.served_at into v_format, v_served
  from public.session_items as si
  join public.item_versions as i on i.org_id = si.org_id and i.id = si.item_version_id
  where si.org_id = new.org_id and si.id = new.session_item_id and si.session_id = new.session_id;
  if not found then
    raise exception 'TRACE_GUARD: session item not found' using errcode = '23503';
  end if;
  if v_served is null then
    raise exception 'TRACE_GUARD: an item that was not served has no response' using errcode = '42501';
  end if;
  if v_format = 'voice' then
    raise exception 'TRACE_GUARD: a voice answer is a recording, not a response' using errcode = '42501';
  end if;
  if (v_format = 'written') is distinct from (new.answer_kind = 'text') then
    raise exception 'TRACE_GUARD: the answer kind does not match the item format' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke execute on function private.responses_guard() from public, anon, authenticated, service_role;

-- ===== 7. diary_entries (B-24) and nudges (B-26) =====
-- Written by the final mirror, read by nobody else in M3b (rule 6: M6 opens the diary on the audited path). Neither table
-- has a band, flag, outcome or not_used column (I-M3b-9).
create table public.diary_entries (
  org_id uuid not null references public.orgs (id) on delete restrict,
  session_id uuid not null,
  seq int not null check (seq >= 1),
  workspace_id uuid not null,
  kind text not null check (kind in ('someone_entered', 'power_or_network', 'stepped_away')),
  occurred_at timestamptz not null,
  primary key (org_id, session_id, seq),
  foreign key (org_id, session_id, workspace_id) references public.sessions (org_id, id, workspace_id) on delete restrict
);
comment on table public.diary_entries is
  'What the candidate noted with one tap during the test (B-24): a kind and the server''s time, no free text. Never a flag, a score or a band input. No app role reads it before M6.';
create index diary_entries_workspace_idx on public.diary_entries (org_id, workspace_id);
alter table public.diary_entries enable row level security;

create table public.nudges (
  org_id uuid not null references public.orgs (id) on delete restrict,
  session_id uuid not null,
  -- The key and this CHECK are the cap: at most three nudges per session (I-M3b-7).
  nudge_no smallint not null check (nudge_no between 1 and 3),
  workspace_id uuid not null,
  signal_key text not null check (signal_key in ('fullscreen_exit')),
  shown_at timestamptz not null,
  corrected_at timestamptz null,
  primary key (org_id, session_id, nudge_no),
  foreign key (org_id, session_id, workspace_id) references public.sessions (org_id, id, workspace_id) on delete restrict,
  check (corrected_at is null or corrected_at >= shown_at)
);
comment on table public.nudges is
  'Reminders shown to the candidate (B-26), at most three per session. A corrected nudge is never a flag (Q49). No app role reads it before M6.';
create index nudges_workspace_idx on public.nudges (org_id, workspace_id);
alter table public.nudges enable row level security;

-- One guard for both: the mirror writes, the workspace is copied from the session.
create function private.session_notes_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('role') is distinct from 'trace_worker' then
    raise exception 'TRACE_GUARD: diary entries and nudges are written by the mirror only' using errcode = '42501';
  end if;
  if new.workspace_id is not null then
    raise exception 'TRACE_GUARD: the workspace is copied from the session' using errcode = '42501';
  end if;
  select s.workspace_id into new.workspace_id
  from public.sessions as s where s.org_id = new.org_id and s.id = new.session_id;
  if not found then
    raise exception 'TRACE_GUARD: session not found' using errcode = '23503';
  end if;
  return new;
end
$$;
revoke execute on function private.session_notes_guard() from public, anon, authenticated, service_role;
create trigger diary_entries_guard before insert on public.diary_entries
  for each row execute function private.session_notes_guard();
create trigger nudges_guard before insert on public.nudges
  for each row execute function private.session_notes_guard();

-- A nudge changes once: corrected_at, when full screen came back.
create function private.nudges_correct_once()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('role') is distinct from 'trace_worker' then
    raise exception 'TRACE_GUARD: diary entries and nudges are written by the mirror only' using errcode = '42501';
  end if;
  if old.corrected_at is not null or new.corrected_at is null
    or new.org_id is distinct from old.org_id or new.session_id is distinct from old.session_id
    or new.nudge_no is distinct from old.nudge_no or new.workspace_id is distinct from old.workspace_id
    or new.signal_key is distinct from old.signal_key or new.shown_at is distinct from old.shown_at then
    raise exception 'TRACE_GUARD: a nudge is only ever corrected, once' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke execute on function private.nudges_correct_once() from public, anon, authenticated, service_role;
create trigger nudges_correct_once before update on public.nudges
  for each row execute function private.nudges_correct_once();

-- Append-only for every role, the owner included (the session_disconnects recipe of 20261211010000: the owner keeps UPDATE
-- on one key column, which the foreign key checks need, and TRUNCATE, which the trigger refuses).
create function private.session_notes_append_only()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'TRACE_APPEND_ONLY' using errcode = 'P0001';
end
$$;
revoke execute on function private.session_notes_append_only() from public, anon, authenticated, service_role;
create trigger diary_entries_append_only before update or delete on public.diary_entries
  for each row execute function private.session_notes_append_only();
create trigger diary_entries_no_truncate before truncate on public.diary_entries
  for each statement execute function private.session_notes_append_only();
create trigger nudges_append_only before delete on public.nudges
  for each row execute function private.session_notes_append_only();
create trigger nudges_no_truncate before truncate on public.nudges
  for each statement execute function private.session_notes_append_only();
alter table public.diary_entries enable always trigger diary_entries_guard;
alter table public.diary_entries enable always trigger diary_entries_append_only;
alter table public.diary_entries enable always trigger diary_entries_no_truncate;
alter table public.nudges enable always trigger nudges_guard;
alter table public.nudges enable always trigger nudges_correct_once;
alter table public.nudges enable always trigger nudges_append_only;
alter table public.nudges enable always trigger nudges_no_truncate;
revoke update, delete on public.diary_entries, public.nudges from postgres;
grant update (seq) on public.diary_entries to postgres;
grant update (nudge_no) on public.nudges to postgres;

-- workspace_id is not granted: a supplied value fails loudly.
grant select on public.diary_entries, public.nudges to trace_worker;
grant insert (org_id, session_id, seq, kind, occurred_at) on public.diary_entries to trace_worker;
grant insert (org_id, session_id, nudge_no, signal_key, shown_at, corrected_at), update (corrected_at)
  on public.nudges to trace_worker;
create policy diary_entries_select_worker on public.diary_entries for select to trace_worker
  using (org_id = (select private.job_org_id()));
create policy diary_entries_insert_worker on public.diary_entries for insert to trace_worker
  with check (org_id = (select private.job_org_id()));
create policy nudges_select_worker on public.nudges for select to trace_worker
  using (org_id = (select private.job_org_id()));
create policy nudges_insert_worker on public.nudges for insert to trace_worker
  with check (org_id = (select private.job_org_id()));
create policy nudges_update_worker on public.nudges for update to trace_worker
  using (org_id = (select private.job_org_id())) with check (org_id = (select private.job_org_id()));

-- ===== 8. No score and no band after a withdrawal (W0-24; 3.6, DB-6; rules 1 and 2) =====
-- Both scoring workers ask this before they load an answer. Only a boolean: no stage, no time, no person. A session the
-- caller may not ask about raises, because "false" would mean "go on".
create function private.session_withdrawn(p_org uuid, p_session uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_state text;
  v_invitation uuid;
begin
  if p_org is null or p_org is distinct from (select private.job_org_id()) then
    raise exception 'TRACE_GUARD: not the job org' using errcode = '42501';
  end if;
  select s.state, s.invitation_id into v_state, v_invitation
  from public.sessions as s where s.org_id = p_org and s.id = p_session;
  if not found then
    raise exception 'TRACE_GUARD: session not found' using errcode = '23503';
  end if;
  return v_state = 'withdrawn' or exists (
    select 1 from public.withdrawal_requests as w where w.org_id = p_org and w.invitation_id = v_invitation
  );
end
$$;
revoke execute on function private.session_withdrawn(uuid, uuid) from public, anon, authenticated, service_role;
-- As every other worker role: without USAGE a role cannot name the function (policies resolve job_org_id without it). It
-- opens nothing else: these two functions are all either role may execute in the schema, and neither reads a table there.
grant usage on schema private to trace_quality_worker, trace_integrity_worker;
grant execute on function private.session_withdrawn(uuid, uuid) to trace_quality_worker, trace_integrity_worker;

-- The same question for the three guards below, under a lock: a withdrawal that commits at the same moment is either seen
-- here or waits for this transaction. Every withdrawal locks the invitation first, so does the mirror, and neither holds a
-- score or band row while it waits; the guards take this one lock, in SHARE, so the two scoring workers never block each
-- other. The request is read in a statement of its own, after the lock: a new snapshot.
create function private.withdrawn_under_lock(p_org uuid, p_session uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_state text;
  v_invitation uuid;
begin
  select s.state, s.invitation_id into v_state, v_invitation
  from public.sessions as s where s.org_id = p_org and s.id = p_session;
  perform 1 from public.invitations as i where i.org_id = p_org and i.id = v_invitation for share;
  return v_state is not distinct from 'withdrawn' or exists (
    select 1 from public.withdrawal_requests as w where w.org_id = p_org and w.invitation_id = v_invitation
  );
end
$$;
revoke execute on function private.withdrawn_under_lock(uuid, uuid) from public, anon, authenticated, service_role;

-- A grader run holds a raw score. An unknown session is left to the foreign key.
create function private.grader_runs_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.withdrawn_under_lock(new.org_id, new.session_id) then
    raise exception 'TRACE_GUARD: a withdrawn candidate is not graded' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke execute on function private.grader_runs_guard() from public, anon, authenticated, service_role;
create trigger grader_runs_guard before insert on quality.grader_runs
  for each row execute function private.grader_runs_guard();
alter table quality.grader_runs enable always trigger grader_runs_guard;

-- The two result guards (from 20261211010000:375-451).
create or replace function private.quality_scores_pin_cutoff()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:quality_scores_pin_cutoff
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
  -- W0-24, I-M3b-1: the candidate withdrew after the end. The invitation is locked, so a withdrawal cannot slip in between.
  if private.withdrawn_under_lock(new.org_id, new.session_id) then
    raise exception 'TRACE_GUARD: a withdrawn candidate is not scored' using errcode = '42501';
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
-- m3b:integrity_results_guard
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
  -- W0-24, I-M3b-1: the candidate withdrew after the end. The invitation is locked, so a withdrawal cannot slip in between.
  if private.withdrawn_under_lock(new.org_id, new.session_id) then
    raise exception 'TRACE_GUARD: a withdrawn candidate is not banded' using errcode = '42501';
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

-- ===== 9. integrity.results: which input builder made the result (B-39) =====
-- A stored result keeps the builder it was computed with. ADD COLUMN is not an UPDATE, so integrity_results_guard does not
-- fire: the rows that exist read the default, the only builder there was, and today's INSERT, which does not name the
-- column, stores it. From then on the guard refuses any change. The table grant of trace_integrity_worker (SELECT, INSERT)
-- covers the column; no other role reads this table.
alter table integrity.results
  add column input_version text not null default 'd1-input-v1' check (input_version ~ '^d1-input-v[0-9]{1,3}$');
comment on column integrity.results.input_version is
  'The version of the integrity input builder (B-39). Metadata like engine_version: never a score, a band or a band input.';
