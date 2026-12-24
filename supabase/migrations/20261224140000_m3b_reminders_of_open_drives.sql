-- M3b, the fix round after its review. The rest of M3B-REV-15, found by the database review of the fixes: a drive is closed after its last
-- start, and its links live on for a week. Whoever asked for extra time there can use no answer, so nobody is reminded of it either.
-- From 20261224110000 but for the status of the drive.
set local lock_timeout = '5s';
create or replace function private.extra_time_reminders(p_limit int)
returns table (request_id uuid, org_id uuid, user_id uuid, claim_id uuid, email text, org_name text, workspace_name text,
  decision_due_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_row record;
  v_email text;
begin
  if current_setting('role') is distinct from 'trace_worker' then
    raise exception 'TRACE_GUARD: the extra-time job runs as the worker' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'TRACE_BAD_INPUT: the limit is 1 to 500' using errcode = '22023';
  end if;
  select array_agg(x.id) into v_ids
  from (
    select r.id from public.extra_time_requests as r
    join public.invitations as i on i.org_id = r.org_id and i.id = r.invitation_id
    where r.status = 'pending' and r.reminded_at is null and r.requested_at <= now() - interval '24 hours'
      and i.status not in ('withdrawn', 'revoked', 'expired')
      -- The job that writes 'expired' runs later than the link ends, and a drive that is closed or cancelled
      -- leaves its invitations as they were. Nobody can start or move a test on such a drive.
      and i.expires_at > now()
      and not exists (select 1 from public.drives as d where d.org_id = i.org_id and d.id = i.drive_id and d.status <> 'scheduled')
      and not exists (select 1 from public.withdrawal_requests as w where w.org_id = r.org_id and w.invitation_id = r.invitation_id)
      -- An approval is refused once the test has started, so nobody is asked for one.
      and i.started_at is null
      and not exists (select 1 from public.sessions as z where z.org_id = r.org_id and z.invitation_id = r.invitation_id)
      -- With nobody to remind, the request is left for the next run.
      and exists (select 1 from private.extra_time_recipients(r.org_id, r.workspace_id))
    order by r.requested_at, r.id
    limit p_limit
    for update of r skip locked
  ) as x;
  if v_ids is not null then
    insert into private.extra_time_reminder_sends (org_id, request_id, user_id)
    select r.org_id, r.id, d.user_id
    from public.extra_time_requests as r
    cross join lateral private.extra_time_recipients(r.org_id, r.workspace_id) as d
    where r.id = any (v_ids)
    order by r.id, d.user_id;
    perform set_config('trace.extra_time_sla', 'on', true);
    update public.extra_time_requests as r set reminded_at = now() where r.id = any (v_ids);
    perform set_config('trace.extra_time_sla', '', true);
  end if;

  for v_row in
    select s.request_id as req, s.user_id as usr, s.org_id as org, r.status, r.workspace_id, r.decision_due_at as due,
      i.status in ('withdrawn', 'revoked', 'expired') or i.expires_at <= now() or exists (
        select 1 from public.drives as d where d.org_id = i.org_id and d.id = i.drive_id and d.status <> 'scheduled'
      ) or exists (
        select 1 from public.withdrawal_requests as x where x.org_id = i.org_id and x.invitation_id = i.id
      ) or i.started_at is not null or exists (
        select 1 from public.sessions as z where z.org_id = i.org_id and z.invitation_id = i.id
      ) as inv_closed, o.name as org_label, w.name as workspace_label
    from private.extra_time_reminder_sends as s
    join public.extra_time_requests as r on r.org_id = s.org_id and r.id = s.request_id
    join public.invitations as i on i.org_id = r.org_id and i.id = r.invitation_id
    join public.orgs as o on o.id = r.org_id
    join public.workspaces as w on w.org_id = r.org_id and w.id = r.workspace_id
    where s.sent_at is null and s.closed_at is null and s.available_at <= now()
    order by s.available_at, s.request_id, s.user_id
    limit p_limit
    for update of s skip locked
  loop
    select d.email into v_email
    from private.extra_time_recipients(v_row.org, v_row.workspace_id) as d where d.user_id = v_row.usr;
    if v_email is null or v_row.status <> 'pending' or v_row.inv_closed then
      update private.extra_time_reminder_sends as s set closed_at = now(), claim_id = null
      where s.request_id = v_row.req and s.user_id = v_row.usr;
      continue;
    end if;
    update private.extra_time_reminder_sends as s
    set claim_id = gen_random_uuid(), attempts = least(s.attempts + 1, 1000), available_at = now() + interval '10 minutes'
    where s.request_id = v_row.req and s.user_id = v_row.usr
    returning s.claim_id into claim_id;
    request_id := v_row.req;
    org_id := v_row.org;
    user_id := v_row.usr;
    email := v_email;
    org_name := v_row.org_label;
    workspace_name := v_row.workspace_label;
    decision_due_at := v_row.due;
    return next;
  end loop;
end
$$;
