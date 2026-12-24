-- M3b, D1-DB-2: the id of a media link is used once, for good. Until now the database looked back 330 seconds for an id that was
-- issued or viewed before, so that rule rested on the edge alone after that time (rule 8). The two checks "never before" now ask
-- the whole audit log, over an index of its media rows; "issued in the last 330 seconds" stays the life of a link.
set local lock_timeout = '5s';
create index audit_log_media_link_idx on public.audit_log ((details ->> 'link_id'))
  where action in ('media.link_issued', 'media.view');

-- The bodies are those of 20261222110000 but for these two checks.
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
    where l.org_id = v_org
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
    where l.org_id = v_org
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
