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
