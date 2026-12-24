-- M5-a: the tables of scoring (specs/m5-scoring.md §5; rulings A5-n in docs/progress/m5-prep/spec-vs-code.md).
--
-- Nothing here changes how a test of an older scoring version is scored: the new columns are empty for it and its path stays open.
--  1. private.app_settings: the switch for real candidates (M8 turns it on).
--  2. Grader configs, calibration runs, speaking configs, and the config each test version is bound to.
--  3. grader_runs, scores, quality_cards widened; item_scores, item_holds, job_state, transcripts, vendor_jobs, speaking levels.
--  4. The read models public.quality_progress and public.speaking_cards.
--  5. private.notice_covers: may this purpose use this candidate's words (M5-22).
--  6. The sweeps.
--  7. The operator functions, each with an audit row.
--  8. A default rubric that can be graded (A5-8).
--  9. Grants and policies.
--
-- A body derived again keeps its older marker lines and gets "-- m5:<name>" (rls_m5_invariants checks that it is the live one).

set local lock_timeout = '5s';

-- ===== 1. The switch for real candidates =====
create table private.app_settings (
  org_id uuid primary key references public.orgs (id) on delete restrict,
  real_candidates boolean not null default false,
  updated_at timestamptz not null default now()
);
comment on table private.app_settings is
  'One row, of the library org. real_candidates: from then on no mock and no uncalibrated model grades (M5-7). Changed by private.ops_real_candidates_set only.';
alter table private.app_settings enable row level security;
revoke all on private.app_settings from public, anon, authenticated, service_role;
insert into private.app_settings (org_id) select private.library_org_id() where private.library_org_id() is not null;

-- Without the row the answer is yes: a database that lost its setting must not let a mock grade a person.
create function private.real_candidates()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select a.real_candidates from private.app_settings as a where a.org_id = private.library_org_id()), true)
$$;
revoke execute on function private.real_candidates() from public, anon, authenticated, service_role;

-- ===== 2. Configurations: rows of the library org, written by the operator functions below =====
create table quality.grader_configs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete restrict,
  kind text not null check (kind in ('mock', 'bedrock')),
  first_model_id text not null check (char_length(first_model_id) between 1 and 64),
  first_effort text not null check (first_effort in ('low', 'medium', 'high')),
  escalation_model_id text not null check (char_length(escalation_model_id) between 1 and 64),
  escalation_effort text not null check (escalation_effort in ('low', 'medium', 'high')),
  prompt_version text not null check (char_length(prompt_version) between 1 and 64),
  adapter_version text not null check (char_length(adapter_version) between 1 and 64),
  -- Paise for a million tokens, for the spend alarm only (A5-15).
  first_input_paise int not null check (first_input_paise >= 0),
  first_output_paise int not null check (first_output_paise >= 0),
  escalation_input_paise int not null check (escalation_input_paise >= 0),
  escalation_output_paise int not null check (escalation_output_paise >= 0),
  active boolean not null default false,
  created_at timestamptz not null default now(),
  retired_at timestamptz null,
  unique (org_id, id),
  check (not (active and retired_at is not null)),
  -- The founder allows the India profile and nothing else (F-M5-1).
  constraint grader_configs_india check (case kind
    when 'bedrock' then first_model_id like 'in.anthropic.%' and escalation_model_id like 'in.anthropic.%'
    else first_model_id not like '%anthropic.%' and escalation_model_id not like '%anthropic.%' end)
);
create unique index grader_configs_one_active on quality.grader_configs (org_id) where active;
alter table quality.grader_configs enable row level security;

create table quality.calibration_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete restrict,
  grader_config_id uuid not null,
  -- The set lies outside the repository; here are its hash and the numbers (§10).
  set_sha256 text not null check (set_sha256 ~ '^[0-9a-f]{64}$'),
  rubric_set_sha256 text not null check (rubric_set_sha256 ~ '^[0-9a-f]{64}$'),
  n int not null check (n between 1 and 100000),
  -- Answers within 10 points of the person, per thousand; mean distance in hundredths of a point. One pass, the median of
  -- three, and the escalation model alone, which grades the answers the guard calls `possible`.
  one_pass_within_permille int not null check (one_pass_within_permille between 0 and 1000),
  three_pass_within_permille int not null check (three_pass_within_permille between 0 and 1000),
  escalation_within_permille int not null check (escalation_within_permille between 0 and 1000),
  one_pass_mean_error int not null check (one_pass_mean_error between 0 and 10000),
  three_pass_mean_error int not null check (three_pass_mean_error between 0 and 10000),
  escalation_mean_error int not null check (escalation_mean_error between 0 and 10000),
  passed boolean not null generated always as (
    n >= 300 and one_pass_within_permille >= 850 and three_pass_within_permille >= 850 and escalation_within_permille >= 850
  ) stored,
  computed_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, grader_config_id) references quality.grader_configs (org_id, id) on delete restrict
);
create index calibration_runs_config_idx on quality.calibration_runs (org_id, grader_config_id);
alter table quality.calibration_runs enable row level security;

create table quality.speaking_configs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete restrict,
  version text not null check (char_length(version) between 1 and 64),
  thresholds jsonb not null check (jsonb_typeof(thresholds) = 'object' and octet_length(thresholds::text) <= 2048),
  enabled boolean not null default false,
  -- Set when the level has matched human raters (F-M5-3); no level is shown before that.
  validated_at timestamptz null,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, version)
);
create unique index speaking_configs_one_enabled on quality.speaking_configs (org_id) where enabled;
alter table quality.speaking_configs enable row level security;

create function private.config_passed(p_config uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from quality.grader_configs as c
    join quality.calibration_runs as r on r.org_id = c.org_id and r.grader_config_id = c.id
    where c.id = p_config and c.kind = 'bedrock' and r.passed
  )
$$;
revoke execute on function private.config_passed(uuid) from public, anon, authenticated, service_role;

-- What a config says never changes: only `active` and `retired_at` move, and a retired one stays retired.
create function private.grader_configs_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'TRACE_GUARD: a grader config is never deleted' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    if new.org_id is distinct from private.library_org_id() then
      raise exception 'TRACE_GUARD: grader configs belong to the library org' using errcode = '42501';
    end if;
    return new;
  end if;
  if (to_jsonb(new) - 'active' - 'retired_at') is distinct from (to_jsonb(old) - 'active' - 'retired_at')
    or (old.retired_at is not null and (new.retired_at is distinct from old.retired_at or new.active)) then
    raise exception 'TRACE_GUARD: a grader config is immutable' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke execute on function private.grader_configs_guard() from public, anon, authenticated, service_role;
create trigger grader_configs_guard before insert or update or delete on quality.grader_configs
  for each row execute function private.grader_configs_guard();
alter table quality.grader_configs enable always trigger grader_configs_guard;
create trigger calibration_runs_append_only before update or delete on quality.calibration_runs
  for each row execute function private.results_append_only();
alter table quality.calibration_runs enable always trigger calibration_runs_append_only;

-- The config a test version is graded by, chosen when its first answer is graded, so that one drive has one judge (M5-7).
create table quality.test_version_graders (
  org_id uuid not null references public.orgs (id) on delete restrict,
  test_version_id uuid not null,
  grader_config_id uuid not null references quality.grader_configs (id) on delete restrict,
  bound_at timestamptz not null default now(),
  primary key (org_id, test_version_id),
  foreign key (org_id, test_version_id) references public.test_versions (org_id, id) on delete restrict
);
create index test_version_graders_config_idx on quality.test_version_graders (grader_config_id);
alter table quality.test_version_graders enable row level security;
create function private.test_version_graders_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'TRACE_GUARD: a bound grader is never removed' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and (new.org_id, new.test_version_id) is distinct from (old.org_id, old.test_version_id) then
    raise exception 'TRACE_GUARD: a bound grader stays with its test version' using errcode = '42501';
  end if;
  -- The operator may bind any config that is not retired; a job takes the active one.
  if not exists (
    select 1 from quality.grader_configs as c
    where c.id = new.grader_config_id and c.retired_at is null and (c.active or private.is_operator())
  ) then
    raise exception 'TRACE_GUARD: only the active grader config is bound' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke execute on function private.test_version_graders_guard() from public, anon, authenticated, service_role;
create trigger test_version_graders_guard before insert or update or delete on quality.test_version_graders
  for each row execute function private.test_version_graders_guard();
alter table quality.test_version_graders enable always trigger test_version_graders_guard;

-- The config that grades a test version of the job's org: the bound one, or the active one that the first grade binds. No row: a version
-- of another org, or no config at all. `usable` says what the guard of grader_runs will say, so that nothing is sent in vain.
create function private.scoring_config(p_test_version uuid)
returns table (
  id uuid, bound boolean, usable boolean, kind text, first_model_id text, first_effort text, escalation_model_id text,
  escalation_effort text, prompt_version text, adapter_version text, first_input_paise int, first_output_paise int,
  escalation_input_paise int, escalation_output_paise int
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, g.grader_config_id is not null, not private.real_candidates() or private.config_passed(c.id), c.kind,
    c.first_model_id, c.first_effort, c.escalation_model_id, c.escalation_effort, c.prompt_version, c.adapter_version,
    c.first_input_paise, c.first_output_paise, c.escalation_input_paise, c.escalation_output_paise
  from public.test_versions as v
  left join quality.test_version_graders as g on g.org_id = v.org_id and g.test_version_id = v.id
  join quality.grader_configs as c on c.id = coalesce(g.grader_config_id, (select a.id from quality.grader_configs as a where a.active))
  where v.org_id = private.job_org_id() and v.id = p_test_version
$$;
revoke execute on function private.scoring_config(uuid) from public, anon, authenticated, service_role;

-- The thresholds of the speaking level, while it is switched on. No row: no level is worked out.
create function private.speaking_config()
returns table (version text, thresholds jsonb, validated boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select c.version, c.thresholds, c.validated_at is not null from quality.speaking_configs as c where c.enabled
$$;
revoke execute on function private.speaking_config() from public, anon, authenticated, service_role;

-- Whether a published version uses a rubric that its own org wrote (A5-35). Written by the publish guard of M5-b, never by a
-- client: `authenticated` has UPDATE on test_versions by column name.
alter table public.test_versions add column has_org_rubric boolean null;
comment on column public.test_versions.has_org_rubric is
  'Set at publish from M5-b on and frozen. True: a rubric of this version is not Trace''s, so its results are not calibrated. Null: a version from before M5.';

-- ===== 3. What scoring writes =====
-- One session that is over and was not withdrawn: the condition of every row below (I-M5-2). DEFINER, so it sees the row.
create function private.scoring_row_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.sessions as s
    where s.org_id = new.org_id and s.id = new.session_id and s.state in ('submitted', 'auto_submitted')
  ) then
    raise exception 'TRACE_GUARD: only a submitted session is scored' using errcode = '42501';
  end if;
  if private.withdrawn_under_lock(new.org_id, new.session_id) then
    raise exception 'TRACE_GUARD: a withdrawn candidate is not scored' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke execute on function private.scoring_row_guard() from public, anon, authenticated, service_role;

-- 3a. One result for each item. Null exactly when it could not be assessed; the reason is nowhere in this schema (M5-11).
create table quality.item_scores (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete restrict,
  session_id uuid not null,
  session_item_id uuid not null,
  scoring_version text not null check (char_length(scoring_version) between 1 and 64),
  method text not null check (method in ('mcq_key', 'typing', 'rubric', 'empty', 'not_assessed')),
  score smallint null check (score between 0 and 100),
  detail jsonb not null default '{}' check (jsonb_typeof(detail) = 'object' and octet_length(detail::text) <= 1024),
  computed_at timestamptz not null default now(),
  unique (org_id, session_item_id, scoring_version),
  check ((score is null) = (method = 'not_assessed')),
  check (method <> 'empty' or score = 0),
  foreign key (org_id, session_item_id, session_id) references public.session_items (org_id, id, session_id) on delete restrict
);
create index item_scores_session_idx on quality.item_scores (org_id, session_id);
alter table quality.item_scores enable row level security;

-- 3b. grader_runs. The old key named rubric and model; the new one is what a run is: this pass of this item (A5-14).
alter table quality.grader_runs
  add column scoring_version text null check (char_length(scoring_version) between 1 and 64),
  add column grader_config_id uuid null references quality.grader_configs (id) on delete restrict,
  add column prompt_version text null check (char_length(prompt_version) between 1 and 64),
  add column source text null check (source in ('typed', 'transcript')),
  add column instruction_possible smallint null check (instruction_possible >= 0),
  add column instruction_certain smallint null check (instruction_certain between 0 and 50),
  add column cut_text text null check (octet_length(cut_text) <= 8192),
  add column input_tokens int null check (input_tokens >= 0),
  add column output_tokens int null check (output_tokens >= 0);
do $$
declare
  v_name text;
begin
  if exists (
    select 1 from quality.grader_runs as r group by r.org_id, r.session_item_id, r.pass_no having count(*) > 1
  ) then
    raise exception 'TRACE_GUARD: an answer has two old runs of one pass, look at them first' using errcode = '23505';
  end if;
  select c.conname into strict v_name from pg_catalog.pg_constraint as c
  where c.conrelid = 'quality.grader_runs'::regclass
    and pg_catalog.pg_get_constraintdef(c.oid) = 'UNIQUE NULLS NOT DISTINCT (org_id, session_item_id, rubric_version_id, model_id, pass_no)';
  execute format('alter table quality.grader_runs drop constraint %I', v_name);
  select c.conname into strict v_name from pg_catalog.pg_constraint as c
  where c.conrelid = 'quality.grader_runs'::regclass and c.contype = 'c'
    and pg_catalog.pg_get_constraintdef(c.oid) like '%octet_length((criteria)::text) <= 4096%';
  execute format('alter table quality.grader_runs drop constraint %I', v_name);
end
$$;
alter table quality.grader_runs
  add constraint grader_runs_one_pass unique nulls not distinct (org_id, session_item_id, scoring_version, pass_no),
  add constraint grader_runs_criteria_check
    check (jsonb_typeof(criteria) in ('object', 'array') and octet_length(criteria::text) <= 8192);
create index grader_runs_day_idx on quality.grader_runs (org_id, computed_at);
create index grader_runs_config_idx on quality.grader_runs (grader_config_id) where grader_config_id is not null;

create or replace function private.grader_runs_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m5:grader_runs_guard
declare
  v_state text;
  v_pinned text;
  v_bound uuid;
  v_kind text;
begin
  if private.withdrawn_under_lock(new.org_id, new.session_id) then
    raise exception 'TRACE_GUARD: a withdrawn candidate is not graded' using errcode = '42501';
  end if;
  select s.state, v.scoring_version, g.grader_config_id into v_state, v_pinned, v_bound
  from public.sessions as s
  join public.test_versions as v on v.org_id = s.org_id and v.id = s.test_version_id
  left join quality.test_version_graders as g on g.org_id = s.org_id and g.test_version_id = s.test_version_id
  where s.org_id = new.org_id and s.id = new.session_id;

  -- Tests of an older scoring version: as before, by the mock, and never once real candidates are on.
  if v_pinned is null or v_pinned in ('d1-scoring-v1', 'm1-scoring-v1') then
    if num_nonnulls(new.scoring_version, new.grader_config_id, new.prompt_version, new.source, new.instruction_possible,
        new.instruction_certain, new.cut_text, new.input_tokens, new.output_tokens) > 0 then
      raise exception 'TRACE_GUARD: a run of an older scoring version has no new fields' using errcode = '42501';
    end if;
    if new.grader_kind = 'llm' and private.real_candidates() then
      raise exception 'TRACE_GUARD: a mock does not grade a real candidate' using errcode = '42501';
    end if;
    return new;
  end if;

  if v_state not in ('submitted', 'auto_submitted') then
    raise exception 'TRACE_GUARD: only a submitted session is graded' using errcode = '42501';
  end if;
  if new.scoring_version is distinct from v_pinned then
    raise exception 'TRACE_GUARD: the run names another scoring version than the test' using errcode = '42501';
  end if;
  if new.grader_kind <> 'llm' or new.pass_no not between 1 and 3 or num_nulls(new.rubric_version_id, new.grader_config_id,
      new.prompt_version, new.source, new.instruction_possible, new.instruction_certain, new.input_tokens, new.output_tokens) > 0 then
    raise exception 'TRACE_GUARD: a run names its pass, rubric, config, prompt, source, guard result and tokens' using errcode = '42501';
  end if;
  if v_bound is null or new.grader_config_id is distinct from v_bound then
    raise exception 'TRACE_GUARD: the test version is graded by the config it is bound to' using errcode = '42501';
  end if;
  select c.kind into v_kind from quality.grader_configs as c
  where c.id = v_bound and new.model_id in (c.first_model_id, c.escalation_model_id)
    and c.prompt_version = new.prompt_version and c.adapter_version = new.adapter_version;
  if not found then
    raise exception 'TRACE_GUARD: model, prompt and adapter are those of the config' using errcode = '42501';
  end if;
  if private.real_candidates() and (v_kind = 'mock' or not private.config_passed(v_bound)) then
    raise exception 'TRACE_GUARD: a real candidate is graded by a calibrated config only' using errcode = '42501';
  end if;
  return new;
end
$$;

-- 3c. An item no machine grades: a person has to (M6). One open hold for each item; a re-queue clears it and it can come again.
create table quality.item_holds (
  org_id uuid not null references public.orgs (id) on delete restrict,
  session_id uuid not null,
  session_item_id uuid not null,
  scoring_version text not null check (char_length(scoring_version) between 1 and 64),
  hold_no smallint not null check (hold_no >= 1),
  reason text not null check (reason in ('guard', 'model', 'vendor', 'age')),
  held_at timestamptz not null default now(),
  cleared_at timestamptz null check (cleared_at >= held_at),
  primary key (org_id, session_item_id, scoring_version, hold_no),
  foreign key (org_id, session_item_id, session_id) references public.session_items (org_id, id, session_id) on delete restrict
);
create unique index item_holds_one_open on quality.item_holds (org_id, session_item_id, scoring_version) where cleared_at is null;
create index item_holds_session_idx on quality.item_holds (org_id, session_id);
alter table quality.item_holds enable row level security;
create function private.item_holds_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'TRACE_GUARD: a hold is never deleted' using errcode = '42501';
  end if;
  if (to_jsonb(new) - 'cleared_at') is distinct from (to_jsonb(old) - 'cleared_at')
    or old.cleared_at is not null or new.cleared_at is null then
    raise exception 'TRACE_GUARD: a hold is cleared once and never changed' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke execute on function private.item_holds_guard() from public, anon, authenticated, service_role;
create trigger item_holds_guard before update or delete on quality.item_holds
  for each row execute function private.item_holds_guard();
alter table quality.item_holds enable always trigger item_holds_guard;

-- 3d. The try count and the age clock of a step (§4.3). A working state, so it may change; it holds no result.
create table quality.job_state (
  org_id uuid not null references public.orgs (id) on delete restrict,
  session_id uuid not null,
  session_item_id uuid not null,
  step text not null check (step in ('transcribe', 'grade')),
  pass_no smallint not null default 1 check (pass_no between 1 and 3),
  first_at timestamptz not null default now(),
  tries smallint not null default 0 check (tries >= 0),
  -- Time spent waiting for a quota or a budget: it does not count as age.
  waited_ms bigint not null default 0 check (waited_ms >= 0),
  updated_at timestamptz not null default now(),
  primary key (org_id, session_item_id, step, pass_no),
  foreign key (org_id, session_item_id, session_id) references public.session_items (org_id, id, session_id) on delete restrict
);
create index job_state_session_idx on quality.job_state (org_id, session_id);
alter table quality.job_state enable row level security;

-- 3e. Transcripts lie in R2 beside the sound; this row says which, and what made it (M5-16).
create table quality.transcripts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete restrict,
  session_id uuid not null,
  session_item_id uuid not null,
  media_object_id uuid not null,
  r2_key text not null unique,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  language text not null check (language ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$'),
  duration_ms int not null check (duration_ms >= 0),
  model_id text not null check (char_length(model_id) between 1 and 64),
  adapter_version text not null check (char_length(adapter_version) between 1 and 64),
  created_at timestamptz not null default now(),
  unique (org_id, session_item_id),
  constraint transcripts_key check (r2_key = 'sessions/' || org_id::text || '/' || session_id::text || '/transcripts/'
    || session_item_id::text || '-' || left(sha256, 16) || '.json'),
  foreign key (org_id, session_item_id, session_id) references public.session_items (org_id, id, session_id) on delete restrict,
  foreign key (org_id, media_object_id) references public.media_objects (org_id, id) on delete restrict
);
create index transcripts_session_idx on quality.transcripts (org_id, session_id);
create index transcripts_media_idx on quality.transcripts (org_id, media_object_id);
alter table quality.transcripts enable row level security;

-- 3f. What a speech vendor was given, and when its copy was deleted: the proof M7 reads. The row is there before the call.
create table quality.vendor_jobs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete restrict,
  session_id uuid not null,
  session_item_id uuid not null,
  vendor text not null check (vendor ~ '^[a-z0-9_-]{1,40}$'),
  job_ref text null check (job_ref ~ '^[A-Za-z0-9_-]{8,128}$'),
  submitted_at timestamptz not null default now(),
  fetched_at timestamptz null,
  deleted_at timestamptz null,
  failure_code text null check (failure_code ~ '^[a-z_]{1,40}$'),
  unique (org_id, id),
  foreign key (org_id, session_item_id, session_id) references public.session_items (org_id, id, session_id) on delete restrict
);
create index vendor_jobs_item_idx on quality.vendor_jobs (org_id, session_item_id);
create index vendor_jobs_session_idx on quality.vendor_jobs (org_id, session_id);
create index vendor_jobs_open_idx on quality.vendor_jobs (submitted_at) where deleted_at is null;
alter table quality.vendor_jobs enable row level security;
create function private.vendor_jobs_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'TRACE_GUARD: the record of a vendor job stays' using errcode = '42501';
  end if;
  if (to_jsonb(new) - 'job_ref' - 'fetched_at' - 'deleted_at' - 'failure_code')
      is distinct from (to_jsonb(old) - 'job_ref' - 'fetched_at' - 'deleted_at' - 'failure_code')
    or (old.job_ref is not null and new.job_ref is distinct from old.job_ref)
    or (old.fetched_at is not null and new.fetched_at is distinct from old.fetched_at)
    or (old.deleted_at is not null and new.deleted_at is distinct from old.deleted_at)
    or (old.failure_code is not null and new.failure_code is distinct from old.failure_code) then
    raise exception 'TRACE_GUARD: each time of a vendor job is written once' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke execute on function private.vendor_jobs_guard() from public, anon, authenticated, service_role;
create trigger vendor_jobs_guard before update or delete on quality.vendor_jobs
  for each row execute function private.vendor_jobs_guard();
alter table quality.vendor_jobs enable always trigger vendor_jobs_guard;

-- 3g. The speaking level: a label for people, no part of any score (M5-13).
create table quality.speaking_levels (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete restrict,
  session_id uuid not null,
  version text not null check (char_length(version) between 1 and 64),
  level text not null check (level in ('below_a2', 'a2', 'b1', 'b2', 'c1_plus')),
  fluency smallint not null check (fluency between 0 and 100),
  grammar smallint not null check (grammar between 0 and 100),
  range_of_words smallint not null check (range_of_words between 0 and 100),
  coherence smallint not null check (coherence between 0 and 100),
  speech_ms int not null check (speech_ms >= 30000),
  computed_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, session_id, version),
  foreign key (org_id, session_id) references public.sessions (org_id, id) on delete restrict
);
alter table quality.speaking_levels enable row level security;

do $$
declare
  v_table text;
begin
  foreach v_table in array array['item_scores', 'item_holds', 'transcripts', 'vendor_jobs', 'speaking_levels'] loop
    execute format('create trigger %I before insert on quality.%I for each row execute function private.scoring_row_guard()',
      v_table || '_session', v_table);
    execute format('alter table quality.%I enable always trigger %I', v_table, v_table || '_session');
  end loop;
  foreach v_table in array array['item_scores', 'transcripts', 'speaking_levels'] loop
    execute format('create trigger %I before update or delete on quality.%I for each row execute function private.results_append_only()',
      v_table || '_append_only', v_table);
    execute format('alter table quality.%I enable always trigger %I', v_table, v_table || '_append_only');
  end loop;
end
$$;

-- 3h. The score and its card.
alter table quality.scores
  add column partial boolean null,
  add column items_assessed smallint null check (items_assessed >= 0),
  add column items_planned smallint null check (items_planned >= 1),
  add column grader_config_id uuid null references quality.grader_configs (id) on delete restrict,
  add constraint scores_items_check check (items_assessed <= items_planned),
  add constraint scores_partial_check check (partial = (items_assessed < items_planned));
create index scores_config_idx on quality.scores (grader_config_id) where grader_config_id is not null;
alter table public.quality_cards
  add column partial boolean null,
  add column items_assessed smallint null,
  add column items_planned smallint null,
  add column calibrated boolean null;
comment on column public.quality_cards.calibrated is
  'False when a rubric is the org''s own or the grader has no passed calibration run (F-M5-9). Null: a card from before M5.';

create or replace function private.quality_scores_pin_cutoff()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:quality_scores_pin_cutoff
-- m5:quality_scores_pin_cutoff
declare
  v_tv uuid;
  v_cutoff smallint;
  v_state text;
  v_scoring text;
begin
  if tg_op <> 'INSERT' then
    raise exception 'TRACE_GUARD: a quality score is immutable' using errcode = '42501';
  end if;
  select s.test_version_id, v.quality_cutoff, s.state, v.scoring_version into v_tv, v_cutoff, v_state, v_scoring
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
  -- M5: one session, one score, by the rules its test was published with. A test without a version has one of the two old ones, by
  -- its package; the job knows which. A missing value is for the column's own NOT NULL to refuse.
  if new.scoring_version <> coalesce(v_scoring, new.scoring_version)
    or (v_scoring is null and new.scoring_version not in ('d1-scoring-v1', 'm1-scoring-v1')) then
    raise exception 'TRACE_GUARD: the score is of another scoring version than the test' using errcode = '42501';
  end if;
  if exists (
    select 1 from quality.scores as q
    where q.org_id = new.org_id and q.session_id = new.session_id and q.scoring_version <> new.scoring_version
  ) then
    raise exception 'TRACE_GUARD: the session has a score of another scoring version' using errcode = '42501';
  end if;
  if coalesce(v_scoring in ('d1-scoring-v1', 'm1-scoring-v1'), true) is distinct from (new.partial is null) then
    raise exception 'TRACE_GUARD: a score says whether it is partial from m5-scoring-v1 on' using errcode = '42501';
  end if;
  if num_nonnulls(new.partial, new.items_assessed, new.items_planned) not in (0, 3) or new.items_assessed = 0 then
    raise exception 'TRACE_GUARD: a score counts the items it rests on' using errcode = '42501';
  end if;
  -- I-M5-6: while a person has to grade an item there is no score.
  if exists (
    select 1 from quality.item_holds as h where h.org_id = new.org_id and h.session_id = new.session_id and h.cleared_at is null
  ) then
    raise exception 'TRACE_GUARD: an item waits for a person' using errcode = '42501';
  end if;
  return new;
end
$$;

create or replace function private.quality_cards_fill()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m5:quality_cards_fill
declare
  v_ws uuid;
  v_test uuid;
  v_config uuid;
begin
  if tg_op <> 'INSERT' then
    raise exception 'TRACE_GUARD: a quality card is immutable' using errcode = '42501';
  end if;
  select s.workspace_id, s.test_id into v_ws, v_test
  from public.sessions as s where s.org_id = new.org_id and s.id = new.session_id;
  if not found then
    raise exception 'TRACE_GUARD: session not found' using errcode = '23503';
  end if;
  select q.score, q.section_scores, q.quality_cutoff, q.meets_cutoff, q.scoring_version, q.rubric_set_sha256,
      q.rubric_version_ids, q.grader_model_id, q.grader_adapter_version, q.test_version_id, q.computed_at,
      q.partial, q.items_assessed, q.items_planned, q.grader_config_id
    into new.score, new.section_scores, new.quality_cutoff, new.meets_cutoff, new.scoring_version,
      new.rubric_set_sha256, new.rubric_version_ids, new.grader_model_id, new.grader_adapter_version,
      new.test_version_id, new.computed_at,
      new.partial, new.items_assessed, new.items_planned, v_config
  from quality.scores as q
  where q.org_id = new.org_id and q.id = new.quality_score_id and q.session_id = new.session_id;
  if not found then
    raise exception 'TRACE_GUARD: quality score not found' using errcode = '23503';
  end if;
  new.workspace_id := v_ws;
  new.test_id := v_test;
  -- A supplied value is overwritten. No config: no model graded anything, so there is nothing to calibrate. A version whose
  -- rubrics are not known to be Trace's counts as not calibrated.
  new.calibrated := case when new.partial is null then null else (
    select (v_config is null or private.config_passed(v_config)) and v.has_org_rubric is false
    from public.test_versions as v where v.org_id = new.org_id and v.id = new.test_version_id
  ) end;
  return new;
end
$$;

-- ===== 4. Read models for staff =====
-- How far each section is while there is no total (M5-2). `score_hundredths` only for a section without a machine-graded item.
create table public.quality_progress (
  org_id uuid not null references public.orgs (id) on delete restrict,
  session_id uuid not null,
  section_id uuid not null,
  workspace_id uuid not null,
  test_id uuid not null,
  state text not null check (state in ('grading', 'ready', 'needs_attention', 'not_scorable')),
  score_hundredths int null check (score_hundredths between 0 and 10000),
  updated_at timestamptz not null default now(),
  primary key (org_id, session_id, section_id),
  check (score_hundredths is null or state = 'ready'),
  foreign key (org_id, session_id) references public.sessions (org_id, id) on delete restrict,
  foreign key (org_id, workspace_id) references public.workspaces (org_id, id) on delete restrict,
  foreign key (org_id, test_id) references public.tests (org_id, id) on delete restrict,
  foreign key (org_id, section_id) references public.sections (org_id, id) on delete restrict
);
create index quality_progress_workspace_idx on public.quality_progress (org_id, workspace_id);
create index quality_progress_test_idx on public.quality_progress (org_id, test_id);
create index quality_progress_section_idx on public.quality_progress (org_id, section_id);
alter table public.quality_progress enable row level security;
create function private.quality_progress_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tv uuid;
  v_format public.section_format;
begin
  if tg_op = 'DELETE' then
    raise exception 'TRACE_GUARD: progress is never deleted' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    if (to_jsonb(new) - 'state' - 'score_hundredths' - 'updated_at')
        is distinct from (to_jsonb(old) - 'state' - 'score_hundredths' - 'updated_at') then
      raise exception 'TRACE_GUARD: progress stays with its session and section' using errcode = '42501';
    end if;
    if old.state in ('ready', 'not_scorable') and (new.state, new.score_hundredths) is distinct from (old.state, old.score_hundredths) then
      raise exception 'TRACE_GUARD: a finished section does not change' using errcode = '42501';
    end if;
    new.updated_at := now();
  end if;
  if private.withdrawn_under_lock(new.org_id, new.session_id) then
    raise exception 'TRACE_GUARD: a withdrawn candidate is not scored' using errcode = '42501';
  end if;
  select s.workspace_id, s.test_id, s.test_version_id into new.workspace_id, new.test_id, v_tv
  from public.sessions as s
  where s.org_id = new.org_id and s.id = new.session_id and s.state in ('submitted', 'auto_submitted');
  if not found then
    raise exception 'TRACE_GUARD: only a submitted session is scored' using errcode = '42501';
  end if;
  select c.format into v_format from public.sections as c
  where c.org_id = new.org_id and c.id = new.section_id and c.test_version_id = v_tv;
  if not found then
    raise exception 'TRACE_GUARD: the section is not of this test' using errcode = '23503';
  end if;
  -- A number that a further pass could change is never shown: the total decides about the integrity review (rule 6).
  if new.score_hundredths is not null and v_format not in ('mcq', 'typing') then
    raise exception 'TRACE_GUARD: a machine-graded section shows no early score' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke execute on function private.quality_progress_guard() from public, anon, authenticated, service_role;
create trigger quality_progress_guard before insert or update or delete on public.quality_progress
  for each row execute function private.quality_progress_guard();
alter table public.quality_progress enable always trigger quality_progress_guard;

create table public.speaking_cards (
  org_id uuid not null references public.orgs (id) on delete restrict,
  session_id uuid not null,
  workspace_id uuid not null,
  test_id uuid not null,
  speaking_level_id uuid not null,
  level text not null,
  fluency smallint not null,
  grammar smallint not null,
  range_of_words smallint not null,
  coherence smallint not null,
  speech_ms int not null,
  version text not null,
  computed_at timestamptz not null,
  primary key (org_id, session_id),
  foreign key (org_id, session_id) references public.sessions (org_id, id) on delete restrict,
  foreign key (org_id, workspace_id) references public.workspaces (org_id, id) on delete restrict,
  foreign key (org_id, test_id) references public.tests (org_id, id) on delete restrict,
  foreign key (org_id, speaking_level_id) references quality.speaking_levels (org_id, id) on delete restrict
);
create index speaking_cards_workspace_idx on public.speaking_cards (org_id, workspace_id);
create index speaking_cards_test_idx on public.speaking_cards (org_id, test_id);
create index speaking_cards_level_idx on public.speaking_cards (org_id, speaking_level_id);
alter table public.speaking_cards enable row level security;
create function private.speaking_cards_fill()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op <> 'INSERT' then
    raise exception 'TRACE_GUARD: a speaking card is immutable' using errcode = '42501';
  end if;
  if private.withdrawn_under_lock(new.org_id, new.session_id) then
    raise exception 'TRACE_GUARD: a withdrawn candidate is not scored' using errcode = '42501';
  end if;
  select s.workspace_id, s.test_id, l.level, l.fluency, l.grammar, l.range_of_words, l.coherence, l.speech_ms, l.version, l.computed_at
    into new.workspace_id, new.test_id, new.level, new.fluency, new.grammar, new.range_of_words, new.coherence, new.speech_ms,
      new.version, new.computed_at
  from quality.speaking_levels as l
  join public.sessions as s on s.org_id = l.org_id and s.id = l.session_id
  where l.org_id = new.org_id and l.id = new.speaking_level_id and l.session_id = new.session_id;
  if not found then
    raise exception 'TRACE_GUARD: speaking level not found' using errcode = '23503';
  end if;
  if not exists (
    select 1 from quality.speaking_configs as c
    where c.org_id = private.library_org_id() and c.version = new.version and c.validated_at is not null
  ) then
    raise exception 'TRACE_GUARD: a speaking level is shown only once it is validated' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke execute on function private.speaking_cards_fill() from public, anon, authenticated, service_role;
create trigger speaking_cards_fill before insert or update or delete on public.speaking_cards
  for each row execute function private.speaking_cards_fill();
alter table public.speaking_cards enable always trigger speaking_cards_fill;

-- ===== 5. What the accepted notice covers (M5-22, A5-36) =====
-- No for every doubt. The org is an argument and is checked here, for every caller: M6 asks outside a job.
create function private.notice_covers(p_org uuid, p_session uuid, p_purpose text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select n.version >= needed.version
    from (values
      ('grading', 3), ('speech_to_text', 3), ('speaking_level', 3), ('grader_instruction', 3), ('probe_consistency', 3),
      ('staff_listening', 3)
    ) as needed (purpose, version)
    join public.sessions as s on s.org_id = p_org and s.id = p_session
    join public.consents as c on c.org_id = s.org_id and c.id = s.consent_id
    join public.notice_versions as n on n.org_id = c.org_id and n.id = c.notice_version_id
    where needed.purpose = p_purpose and n.notice_key = 'candidate-notice'
      and (coalesce(current_setting('role'), '') not like 'trace\_%' or p_org = private.job_org_id())
  ), false)
$$;
revoke execute on function private.notice_covers(uuid, uuid, text) from public, anon, authenticated, service_role;

-- ===== 6. The sweeps =====
-- 6a. Tests of an older scoring version, as before; the ones of M5 are listed by 6b.
create or replace function private.sweep_pending_scoring(p_limit int)
returns table (org_id uuid, session_id uuid, ruleset_version_id uuid, stage text)
language sql
stable
security definer
set search_path = ''
as $$
  -- m5:sweep_pending_scoring
  select s.org_id, s.id, s.ruleset_version_id, 'quality_score'::text
  from public.sessions as s
  join public.test_versions as tv on tv.org_id = s.org_id and tv.id = s.test_version_id
  where s.state in ('submitted', 'auto_submitted')
    and (tv.scoring_version is null or tv.scoring_version in ('d1-scoring-v1', 'm1-scoring-v1'))
    and coalesce(s.submitted_at, s.server_deadline_at) + interval '15 minutes' < now()
    and not exists (
      select 1 from public.withdrawal_requests as w where w.org_id = s.org_id and w.invitation_id = s.invitation_id
    )
    and not exists (select 1 from public.quality_cards as q where q.org_id = s.org_id and q.session_id = s.id)
    -- M3b W1-1, A5-34: a test from before M5 with speech or typing is never scored.
    and not exists (
      select 1 from public.sections as v
      where v.org_id = s.org_id and v.test_version_id = s.test_version_id and v.format in ('voice', 'typing')
    )
    and not exists (
      select 1 from private.sweep_marks as m
      where m.org_id = s.org_id and m.session_id = s.id and m.stage = 'quality_score' and m.marked_at > now() - interval '3 hours'
    )
  order by coalesce(s.submitted_at, s.server_deadline_at), s.org_id, s.id
  limit greatest(coalesce(p_limit, 0), 0)
$$;

-- 6b. What a session of a named scoring version still needs. Two stages are enough: `scoring_fast` writes only what is missing and
-- sends each open item again, so it heals a lost message of any step; `probe_check` has no part in the score.
create function private.sweep_pending_scoring_m5(p_limit int, p_versions text[])
returns table (org_id uuid, session_id uuid, ruleset_version_id uuid, stage text)
language sql
stable
security definer
set search_path = ''
as $$
  with over as (
    select s.org_id, s.id, s.ruleset_version_id, s.test_version_id, s.probe_answered, tv.scoring_version,
      coalesce(s.submitted_at, s.server_deadline_at) as ended_at
    from public.sessions as s
    join public.test_versions as tv on tv.org_id = s.org_id and tv.id = s.test_version_id
    -- A version the caller does not name waits for a release that knows it (A5-44).
    where s.state in ('submitted', 'auto_submitted') and tv.scoring_version = any (p_versions)
      and coalesce(s.submitted_at, s.server_deadline_at) + interval '15 minutes' < now()
      and not exists (
        select 1 from public.withdrawal_requests as w where w.org_id = s.org_id and w.invitation_id = s.invitation_id
      )
  ), listed as (
    select o.org_id, o.id, o.ruleset_version_id, 'scoring_fast'::text as stage, o.ended_at
    from over as o
    where not exists (select 1 from public.quality_cards as q where q.org_id = o.org_id and q.session_id = o.id)
      -- Nothing of it moved for half an hour. Every retry and every wait for a budget touches job_state.
      and not exists (
        select 1 from public.quality_progress as p
        where p.org_id = o.org_id and p.session_id = o.id and p.updated_at > now() - interval '30 minutes'
      )
      and not exists (
        select 1 from quality.job_state as j
        where j.org_id = o.org_id and j.session_id = o.id and j.updated_at > now() - interval '30 minutes'
      )
      -- No part of it could be assessed: finished without a card.
      and not (
        exists (select 1 from public.quality_progress as p where p.org_id = o.org_id and p.session_id = o.id)
        and not exists (
          select 1 from public.quality_progress as p
          where p.org_id = o.org_id and p.session_id = o.id and p.state <> 'not_scorable'
        )
      )
      -- It waits for a person, and every other machine-graded question has been graded once. Two attempts are one question.
      and not (
        exists (
          select 1 from quality.item_holds as h where h.org_id = o.org_id and h.session_id = o.id and h.cleared_at is null
        )
        and not exists (
          select 1 from public.session_items as si
          join public.sections as c on c.org_id = si.org_id and c.id = si.section_id and c.format in ('written', 'voice')
          where si.org_id = o.org_id and si.session_id = o.id and si.attempt = 1
            and not exists (
              select 1 from public.session_items as t
              where t.org_id = si.org_id and t.session_id = si.session_id and t.section_id = si.section_id and t.position = si.position
                and (
                  exists (
                    select 1 from quality.item_scores as r
                    where r.org_id = t.org_id and r.session_item_id = t.id and r.scoring_version = o.scoring_version
                  )
                  or exists (
                    select 1 from quality.grader_runs as g
                    where g.org_id = t.org_id and g.session_item_id = t.id and g.scoring_version = o.scoring_version and g.pass_no = 1
                  )
                  or exists (
                    select 1 from quality.item_holds as h
                    where h.org_id = t.org_id and h.session_item_id = t.id and h.scoring_version = o.scoring_version
                      and h.cleared_at is null
                  )
                )
            )
        )
      )
    union all
    select o.org_id, o.id, o.ruleset_version_id, 'probe_check'::text, o.ended_at
    from over as o
    where o.probe_answered
      and not exists (
        select 1 from public.idempotency_keys as k
        where k.org_id = o.org_id and k.scope = 'probe_check' and k.key like o.id::text || ':probe\_check:%'
      )
  )
  select l.org_id, l.id, l.ruleset_version_id, l.stage
  from listed as l
  where not exists (
    select 1 from private.sweep_marks as m
    where m.org_id = l.org_id and m.session_id = l.id and m.stage = l.stage and m.marked_at > now() - interval '3 hours'
  )
  order by l.ended_at, l.org_id, l.id, l.stage
  limit greatest(coalesce(p_limit, 0), 0)
$$;
revoke execute on function private.sweep_pending_scoring_m5(int, text[]) from public, anon, authenticated, service_role;

-- 6c. Copies a speech vendor may still hold, also after a withdrawal and after the sound was erased here (A5-45). A row that never
-- got a reference is listed once it is a day old, so that the job can close it and tell the operator.
create function private.sweep_vendor_jobs(p_limit int)
returns table (org_id uuid, id uuid, session_id uuid, vendor text, job_ref text)
language sql
stable
security definer
set search_path = ''
as $$
  select j.org_id, j.id, j.session_id, j.vendor, j.job_ref
  from quality.vendor_jobs as j
  join public.sessions as s on s.org_id = j.org_id and s.id = j.session_id
  where j.deleted_at is null and case
    when j.job_ref is null then j.failure_code is null and j.submitted_at < now() - interval '24 hours'
    else j.fetched_at is not null or j.failure_code is not null or j.submitted_at < now() - interval '2 hours'
      or s.state = 'withdrawn' or exists (
        select 1 from public.withdrawal_requests as w where w.org_id = s.org_id and w.invitation_id = s.invitation_id
      )
    end
  order by j.submitted_at, j.id
  limit greatest(coalesce(p_limit, 0), 0)
$$;
revoke execute on function private.sweep_vendor_jobs(int) from public, anon, authenticated, service_role;

-- ===== 7. Operator functions: EXECUTE for nobody but the owner, one audit row for each call =====
create function private.ops_require_operator()
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  v_lib uuid := private.library_org_id();
begin
  if not private.is_operator() then
    raise exception 'TRACE_OPERATOR_ONLY' using errcode = '42501';
  end if;
  if v_lib is null then
    raise exception 'TRACE_GUARD: no library org' using errcode = '23503';
  end if;
  return v_lib;
end
$$;

create function private.ops_grader_config_add(
  p_kind text, p_first_model text, p_first_effort text, p_escalation_model text, p_escalation_effort text,
  p_prompt_version text, p_adapter_version text,
  p_first_input_paise int, p_first_output_paise int, p_escalation_input_paise int, p_escalation_output_paise int
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lib uuid := private.ops_require_operator();
  v_id uuid;
begin
  insert into quality.grader_configs (org_id, kind, first_model_id, first_effort, escalation_model_id, escalation_effort,
      prompt_version, adapter_version, first_input_paise, first_output_paise, escalation_input_paise, escalation_output_paise)
    values (v_lib, p_kind, p_first_model, p_first_effort, p_escalation_model, p_escalation_effort, p_prompt_version,
      p_adapter_version, p_first_input_paise, p_first_output_paise, p_escalation_input_paise, p_escalation_output_paise)
    returning id into v_id;
  perform private.audit(v_lib, 'grading.config_add', 'quality.grader_configs', v_id, jsonb_build_object('kind', p_kind));
  return v_id;
end
$$;

-- The one that new test versions are bound to. Versions that have a config keep it.
create function private.ops_grader_config_activate(p_config uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lib uuid := private.ops_require_operator();
  v_old uuid;
begin
  perform 1 from quality.grader_configs as c where c.org_id = v_lib order by c.id for update;
  if not exists (select 1 from quality.grader_configs as c where c.org_id = v_lib and c.id = p_config and c.retired_at is null) then
    raise exception 'TRACE_GUARD: no such config, or it is retired' using errcode = '23503';
  end if;
  if private.real_candidates() and not private.config_passed(p_config) then
    raise exception 'TRACE_GUARD: with real candidates only a calibrated config is made active' using errcode = '42501';
  end if;
  update quality.grader_configs set active = false where org_id = v_lib and active and id <> p_config returning id into v_old;
  update quality.grader_configs set active = true where org_id = v_lib and id = p_config;
  perform private.audit(v_lib, 'grading.config_activate', 'quality.grader_configs', p_config,
    jsonb_build_object('previous_config_id', v_old));
end
$$;

create function private.ops_calibration_run_add(
  p_config uuid, p_set_sha256 text, p_rubric_set_sha256 text, p_n int,
  p_one_pass_within int, p_three_pass_within int, p_escalation_within int,
  p_one_pass_error int, p_three_pass_error int, p_escalation_error int
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lib uuid := private.ops_require_operator();
  v_id uuid;
  v_passed boolean;
begin
  insert into quality.calibration_runs (org_id, grader_config_id, set_sha256, rubric_set_sha256, n, one_pass_within_permille,
      three_pass_within_permille, escalation_within_permille, one_pass_mean_error, three_pass_mean_error, escalation_mean_error)
    values (v_lib, p_config, p_set_sha256, p_rubric_set_sha256, p_n, p_one_pass_within, p_three_pass_within, p_escalation_within,
      p_one_pass_error, p_three_pass_error, p_escalation_error)
    returning id, passed into v_id, v_passed;
  perform private.audit(v_lib, 'grading.calibration_add', 'quality.calibration_runs', v_id,
    jsonb_build_object('grader_config_id', p_config, 'passed', v_passed));
  return v_passed;
end
$$;

create function private.ops_speaking_config_set(p_version text, p_thresholds jsonb, p_enabled boolean, p_validated boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lib uuid := private.ops_require_operator();
  v_id uuid;
begin
  if p_enabled then
    update quality.speaking_configs set enabled = false where org_id = v_lib and enabled and version <> p_version;
  end if;
  insert into quality.speaking_configs as c (org_id, version, thresholds, enabled, validated_at)
    values (v_lib, p_version, p_thresholds, p_enabled, case when p_validated then now() end)
    on conflict (org_id, version) do update
      set enabled = excluded.enabled, validated_at = case when p_validated then coalesce(c.validated_at, now()) end
      -- The numbers of a version never change: another set of thresholds is another version.
      where c.thresholds = excluded.thresholds
    returning c.id into v_id;
  if v_id is null then
    raise exception 'TRACE_GUARD: this version has other thresholds' using errcode = '42501';
  end if;
  perform private.audit(v_lib, 'grading.speaking_set', 'quality.speaking_configs', v_id,
    jsonb_build_object('enabled', p_enabled, 'validated', p_validated));
  return v_id;
end
$$;

create function private.ops_test_version_grader_set(p_org uuid, p_test_version uuid, p_config uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.ops_require_operator();
  insert into quality.test_version_graders as g (org_id, test_version_id, grader_config_id)
    values (p_org, p_test_version, p_config)
    on conflict (org_id, test_version_id) do update set grader_config_id = excluded.grader_config_id, bound_at = now();
  perform private.audit(p_org, 'grading.version_bind', 'quality.test_version_graders', p_test_version,
    jsonb_build_object('grader_config_id', p_config));
end
$$;

create function private.ops_real_candidates_set(p_on boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lib uuid := private.ops_require_operator();
begin
  if p_on is null then
    raise exception 'TRACE_GUARD: on or off' using errcode = '22004';
  end if;
  insert into private.app_settings as a (org_id, real_candidates) values (v_lib, p_on)
    on conflict (org_id) do update set real_candidates = excluded.real_candidates, updated_at = now();
  perform private.audit(v_lib, 'grading.real_candidates', 'private.app_settings', v_lib, jsonb_build_object('enabled', p_on));
end
$$;

-- Lets the machine try again: the holds of a session, or of one item, end, and their clocks start anew. The next sweep sends them.
create function private.ops_requeue_scoring(p_org uuid, p_session uuid, p_session_item uuid default null)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_items uuid[];
begin
  perform private.ops_require_operator();
  with cleared as (
    update quality.item_holds as h set cleared_at = now()
    where h.org_id = p_org and h.session_id = p_session and h.cleared_at is null
      and (p_session_item is null or h.session_item_id = p_session_item)
    returning h.session_item_id
  )
  select coalesce(array_agg(c.session_item_id), '{}') into v_items from cleared as c;
  update quality.job_state as j set first_at = now(), tries = 0, waited_ms = 0, updated_at = now() - interval '31 minutes'
  where j.org_id = p_org and j.session_item_id = any (v_items);
  delete from private.sweep_marks as m where m.org_id = p_org and m.session_id = p_session and m.stage = 'scoring_fast';
  perform private.audit(p_org, 'grading.requeue', 'public.sessions', p_session, jsonb_build_object('items', cardinality(v_items)));
  return cardinality(v_items);
end
$$;

-- Answers whose three passes lie more than 20 points apart (A5-40): ids and numbers, never a text. It changes nothing.
create function private.ops_grade_spread(p_since timestamptz, p_limit int)
returns table (org_id uuid, session_item_id uuid, rubric_version_id uuid, grader_config_id uuid, passes numeric[], spread numeric)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lib uuid := private.ops_require_operator();
begin
  perform private.audit(v_lib, 'grading.spread_read', 'quality.grader_runs', null, '{}'::jsonb);
  return query
    select r.org_id, r.session_item_id, r.rubric_version_id, r.grader_config_id,
      array_agg(r.raw_score order by r.pass_no), max(r.raw_score) - min(r.raw_score)
    from quality.grader_runs as r
    where r.scoring_version is not null and r.pass_no between 1 and 3
    group by r.org_id, r.session_item_id, r.rubric_version_id, r.grader_config_id, r.scoring_version
    having count(*) = 3 and max(r.raw_score) - min(r.raw_score) > 0.20 and max(r.computed_at) >= p_since
    order by max(r.raw_score) - min(r.raw_score) desc, r.org_id, r.session_item_id
    limit greatest(coalesce(p_limit, 0), 0);
end
$$;

do $$
declare
  v_fn regprocedure;
begin
  for v_fn in
    select p.oid::regprocedure from pg_catalog.pg_proc as p
    where p.pronamespace = 'private'::regnamespace and p.proname like 'ops\_%'
  loop
    execute format('revoke execute on function %s from public, anon, authenticated, service_role', v_fn);
  end loop;
end
$$;

-- The mock as the first active config: it grades in dev and staging until the founder's steps are done (F-M5-7). Here and not in
-- seed_org, which reads no quality table (MT-5b).
insert into quality.grader_configs (org_id, kind, first_model_id, first_effort, escalation_model_id, escalation_effort,
    prompt_version, adapter_version, first_input_paise, first_output_paise, escalation_input_paise, escalation_output_paise, active)
  select private.library_org_id(), 'mock', 'mock-grader-v2', 'low', 'mock-grader-v2-escalation', 'medium', 'grade-v1', 'mock-2',
    0, 0, 0, 0, true
  where private.library_org_id() is not null;

-- ===== 8. A default rubric that can be graded (A5-8) =====
-- The mock reads `anchors` as phrases that must occur in the answer. A stand-in for tests, no judgement of a person.
create or replace function private.seed_org_quality(p_org_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
-- m5:seed_org_quality
declare
  v_criteria jsonb := '[{"id":"c1","label":"Answers the question asked","max_points":4,"min_hits":2,'
    || '"anchors":["because","first","then","please","thank you","help","so that","for example"]}]';
begin
  insert into public.rubric_versions (org_id, rubric_key, version_no, criteria, content_sha256)
    values (p_org_id, 'default', 1, v_criteria, encode(sha256(convert_to(v_criteria::text, 'UTF8')), 'hex'))
    on conflict do nothing;
end
$$;

-- The orgs that have the old row, whose `anchors` no grader can read. In place only where nothing at all refers to it; else the row
-- stays byte for byte and version 2 is added. Only the untouched seed: key, version, hash and content are all compared, because a
-- copy from the library has the same hash under another key, and staff may have edited the content. M5-c drops this function.
create function private.default_rubric_repair()
returns table (corrected int, added int, had_version_2 int)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old constant jsonb := '[{"id":"c1","label":"Answers the question asked","max_points":4,'
    || '"anchors":{"0":"Does not answer","2":"Partly answers","4":"Fully answers"}}]';
  v_new constant jsonb := '[{"id":"c1","label":"Answers the question asked","max_points":4,"min_hits":2,'
    || '"anchors":["because","first","then","please","thank you","help","so that","for example"]}]';
  v_old_sha constant text := encode(sha256(convert_to(v_old::text, 'UTF8')), 'hex');
  v_new_sha constant text := encode(sha256(convert_to(v_new::text, 'UTF8')), 'hex');
  r record;
begin
  corrected := 0;
  added := 0;
  had_version_2 := 0;
  for r in
    select v.org_id, v.id from public.rubric_versions as v
    where v.rubric_key = 'default' and v.version_no = 1 and v.content_sha256 = v_old_sha and v.criteria = v_old
    order by v.org_id for update
  loop
    if not exists (select 1 from public.item_versions as i where i.org_id = r.org_id and i.rubric_version_id = r.id)
      and not exists (select 1 from quality.grader_runs as g where g.org_id = r.org_id and g.rubric_version_id = r.id)
      and not exists (select 1 from quality.scores as q where q.org_id = r.org_id and r.id = any (q.rubric_version_ids))
      and not exists (select 1 from public.quality_cards as q where q.org_id = r.org_id and r.id = any (q.rubric_version_ids)) then
      update public.rubric_versions set criteria = v_new, content_sha256 = v_new_sha where org_id = r.org_id and id = r.id;
      corrected := corrected + 1;
    elsif exists (
      select 1 from public.rubric_versions as v where v.org_id = r.org_id and v.rubric_key = 'default' and v.version_no >= 2
    ) then
      had_version_2 := had_version_2 + 1;
    else
      insert into public.rubric_versions (org_id, rubric_key, version_no, criteria, content_sha256)
        values (r.org_id, 'default', 2, v_new, v_new_sha);
      added := added + 1;
    end if;
  end loop;
  return next;
end
$$;
revoke execute on function private.default_rubric_repair() from public, anon, authenticated, service_role;
do $$
declare
  r record;
begin
  select * into r from private.default_rubric_repair();
  raise notice 'default rubric: % corrected in place, % given a version 2, % had one', r.corrected, r.added, r.had_version_2;
end
$$;

-- ===== 9. Grants and policies: the scoring worker, and staff on the two read models =====
-- Which attempt of a spoken answer counts (M5-12). Not which row it repeats, nor why: neither is scoring's business (A5-31).
grant select (attempt) on public.session_items to trace_quality_worker;
grant select (submitted_at) on public.sessions to trace_quality_worker;
grant select (id, org_id, session_id, session_item_id, kind, r2_key, sha256, bytes, mime, duration_ms, complete)
  on public.media_objects to trace_quality_worker;
create policy media_objects_select_quality_worker on public.media_objects for select to trace_quality_worker
  using (kind = 'voice_answer_audio' and org_id = (select private.job_org_id()));

-- Nothing on the three config tables: their rows are the library's, and a policy that does not ask who is calling would open them to
-- every org's job (MT-11). The worker reads what it needs through scoring_config and speaking_config.

grant select on quality.test_version_graders, quality.item_scores, quality.item_holds, quality.job_state, quality.transcripts,
  quality.vendor_jobs, quality.speaking_levels, public.quality_progress, public.speaking_cards to trace_quality_worker;
grant insert (org_id, test_version_id, grader_config_id) on quality.test_version_graders to trace_quality_worker;
grant insert (org_id, session_id, session_item_id, scoring_version, method, score, detail) on quality.item_scores to trace_quality_worker;
grant insert (org_id, session_id, session_item_id, scoring_version, hold_no, reason) on quality.item_holds to trace_quality_worker;
grant insert, update (first_at, tries, waited_ms, updated_at) on quality.job_state to trace_quality_worker;
grant insert (org_id, session_id, session_item_id, media_object_id, r2_key, sha256, language, duration_ms, model_id, adapter_version)
  on quality.transcripts to trace_quality_worker;
grant insert (id, org_id, session_id, session_item_id, vendor), update (job_ref, fetched_at, deleted_at, failure_code)
  on quality.vendor_jobs to trace_quality_worker;
grant insert (org_id, session_id, version, level, fluency, grammar, range_of_words, coherence, speech_ms)
  on quality.speaking_levels to trace_quality_worker;
grant insert (org_id, session_id, section_id, state, score_hundredths), update (state, score_hundredths, updated_at)
  on public.quality_progress to trace_quality_worker;
grant insert (org_id, session_id, speaking_level_id) on public.speaking_cards to trace_quality_worker;
do $$
declare
  v record;
begin
  for v in select * from (values
    ('quality', 'test_version_graders', false), ('quality', 'item_scores', false), ('quality', 'item_holds', false),
    ('quality', 'job_state', true), ('quality', 'transcripts', false), ('quality', 'vendor_jobs', true),
    ('quality', 'speaking_levels', false), ('public', 'quality_progress', true), ('public', 'speaking_cards', false)
  ) as t (s, name, updates) loop
    execute format('create policy %I on %I.%I for select to trace_quality_worker using (org_id = (select private.job_org_id()))',
      v.name || '_select_quality_worker', v.s, v.name);
    execute format('create policy %I on %I.%I for insert to trace_quality_worker with check (org_id = (select private.job_org_id()))',
      v.name || '_insert_quality_worker', v.s, v.name);
    if v.updates then
      execute format('create policy %I on %I.%I for update to trace_quality_worker using (org_id = (select private.job_org_id())) '
        'with check (org_id = (select private.job_org_id()))', v.name || '_update_quality_worker', v.s, v.name);
    end if;
  end loop;
end
$$;

-- As quality_cards: the staff of the workspace, and the reviewer of an assigned test.
grant select on public.quality_progress, public.speaking_cards to authenticated;
create policy quality_progress_select_staff on public.quality_progress for select to authenticated
  using (workspace_id = any ((select private.my_workspace_ids('{org_owner,admin,recruiter}'))::uuid[]));
create policy quality_progress_select_reviewer on public.quality_progress for select to authenticated
  using (test_id = any ((select private.my_assigned_test_ids('{reviewer}'))::uuid[]));
create policy speaking_cards_select_staff on public.speaking_cards for select to authenticated
  using (workspace_id = any ((select private.my_workspace_ids('{org_owner,admin,recruiter}'))::uuid[]));
create policy speaking_cards_select_reviewer on public.speaking_cards for select to authenticated
  using (test_id = any ((select private.my_assigned_test_ids('{reviewer}'))::uuid[]));

grant execute on function private.scoring_config(uuid), private.speaking_config(), private.notice_covers(uuid, uuid, text),
  private.sweep_pending_scoring_m5(int, text[]), private.sweep_vendor_jobs(int) to trace_quality_worker;

do $$
begin
  if current_setting('lock_timeout') <> '5s' then
    raise exception 'TRACE_GUARD: this migration did not run as one transaction' using errcode = '25000';
  end if;
end
$$;
