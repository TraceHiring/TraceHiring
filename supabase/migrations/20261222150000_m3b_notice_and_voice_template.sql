-- M3b, together with stream D2 (docs/progress/m3b-wave1-preflight.md §4; spec W0-2, B-15).
-- 1. A new test version pins notice version 2, which the candidate reads in English or Hindi. An org needs a grievance contact
--    before a candidate of a new test can consent (B-31); versions that exist keep the notice they were made with.
-- 2. The BPO Voice template gets its voice section.
-- 3. The api may read when a candidate used the one extra move of their own request, so that it stops offering it.
set local lock_timeout = '5s';

-- test_versions_ruleset_seed (from 20261222120000; one number changed).
create or replace function private.test_versions_ruleset_seed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:test_versions_ruleset_seed
declare
  v_band uuid;
  v_notice uuid;
  v_rs uuid;
begin
  select b.id into v_band from integrity.band_rule_versions as b
  where b.org_id = new.org_id order by b.version_no desc limit 1;
  select n.id into v_notice from public.notice_versions as n
  where n.org_id = new.org_id and n.notice_key = 'candidate-notice' and n.language = 'en' and n.version = 2;
  if v_band is null or v_notice is null then
    raise exception 'TRACE_GUARD: the org has no seeded band rule version or notice' using errcode = '42501';
  end if;
  insert into public.ruleset_versions (org_id, workspace_id, test_id, version_no, band_rule_version_id, signal_settings)
    values (new.org_id, new.workspace_id, new.test_id, new.version_no, v_band,
      '{"paste":{"enabled":true},"drop":{"enabled":true},"untrusted_input":{"enabled":true},'
      '"tab_hidden":{"enabled":true},"fullscreen_exit":{"enabled":true}}'::jsonb)
    returning id into v_rs;
  new.ruleset_version_id := v_rs;
  new.notice_version_id := v_notice;
  return new;
end
$$;

-- blueprint_valid (from 20261023020000; a voice section may be available).
create or replace function private.blueprint_valid(p_blueprint jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
-- m3b:blueprint_valid
  select coalesce(
    case
      when jsonb_typeof(p_blueprint) = 'object' and octet_length(p_blueprint::text) <= 8192
        and (select array_agg(k order by k) from jsonb_object_keys(p_blueprint) as k)
          = array['sections', 'totalTimeSeconds']::text[]
        and jsonb_typeof(p_blueprint -> 'totalTimeSeconds') = 'number'
        and (p_blueprint ->> 'totalTimeSeconds')::numeric between 60 and 7200
        and jsonb_typeof(p_blueprint -> 'sections') = 'array'
        and jsonb_array_length(p_blueprint -> 'sections') between 1 and 10 then
        not exists (
          select 1 from jsonb_array_elements(p_blueprint -> 'sections') as s
          where jsonb_typeof(s) is distinct from 'object'
            or (select array_agg(k order by k) from jsonb_object_keys(s) as k)
              is distinct from array['available', 'drawCount', 'format', 'skillKey', 'title']::text[]
            or jsonb_typeof(s -> 'title') is distinct from 'string' or char_length(s ->> 'title') not between 1 and 120
            or (s ->> 'format') is null or (s ->> 'format') not in ('mcq', 'written', 'voice', 'typing')
            or jsonb_typeof(s -> 'skillKey') is distinct from 'string' or (s ->> 'skillKey') !~ '^[a-z][a-z0-9_]{1,40}$'
            or jsonb_typeof(s -> 'drawCount') is distinct from 'number'
            or (s ->> 'drawCount')::numeric not between 1 and 100
            or jsonb_typeof(s -> 'available') is distinct from 'boolean'
            or ((s ->> 'available')::boolean and (s ->> 'format') not in ('mcq', 'written', 'voice'))
        )
      else false
    end,
    false
  )
$$;

insert into public.role_templates (org_id, template_key, version, name, keywords, blueprint, preset_key, status, published_at)
  select t.org_id, t.template_key, 2, t.name, t.keywords,
    jsonb_set(t.blueprint, '{sections,3,available}', 'true'), t.preset_key, 'published', now()
  from public.role_templates as t
  where t.org_id = private.library_org_id() and t.template_key = 'bpo_voice' and t.version = 1;
update public.role_templates set status = 'retired'
  where org_id = private.library_org_id() and template_key = 'bpo_voice' and version = 1;

grant select (reschedule_used_at) on public.extra_time_requests to trace_api;
