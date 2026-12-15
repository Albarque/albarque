-- A task-specific background grant. Changing it invalidates old runs and their deduplication scope.
alter table public.manager_recurring_tasks
  add column interest_alert boolean not null default false,
  add constraint recurring_interest_sources check (not interest_alert or source = 'web+knowledge');

CREATE OR REPLACE FUNCTION public.om_manage_recurring_task(p_user uuid, p_action text, p_id uuid, p_revision integer, p_definition jsonb) RETURNS text
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $_$
declare
  task public.manager_recurring_tasks%rowtype;
  days integer[];
  local_at time;
  zone text;
  due_at timestamptz;
  search_query text;
  task_source text;
  reference_ids uuid[];
  alert_enabled boolean;
begin
  if p_action in ('create', 'edit') then
    select array_agg(value::integer) into days from jsonb_array_elements_text(p_definition->'weekdays');
    local_at := (p_definition->>'localTime')::time;
    zone := p_definition->>'timeZone';
    search_query := p_definition->>'query';
    task_source := p_definition->>'source';
    alert_enabled := coalesce((p_definition->>'interestAlert')::boolean, false);
    if alert_enabled and task_source is distinct from 'web+knowledge' then return 'invalid'; end if;
    if p_definition ? 'referenceFileIds' then
      if jsonb_typeof(p_definition->'referenceFileIds') is distinct from 'array' then return 'invalid'; end if;
      if jsonb_array_length(p_definition->'referenceFileIds') > 5 then return 'invalid'; end if;
      if exists (select 1 from jsonb_array_elements_text(p_definition->'referenceFileIds') item
        where item is null or item !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$') then return 'invalid'; end if;
      select array(select distinct item::uuid from jsonb_array_elements_text(p_definition->'referenceFileIds') item
        order by item::uuid) into reference_ids;
      if (select count(*) from public.knowledge_files where user_id = p_user and id = any(reference_ids))
        <> cardinality(reference_ids) then return 'invalid'; end if;
    end if;
    if task_source is not null and task_source not in ('web','email','knowledge','web+email','web+knowledge','email+knowledge','web+email+knowledge') then return 'invalid'; end if;
    due_at := public.om_recurring_task_next(days, local_at, zone, now());
  end if;

  if p_action = 'create' then
    perform pg_advisory_xact_lock(hashtextextended('recurring-tasks:' || p_user::text, 0));
    if (select count(*) from public.manager_recurring_tasks where user_id = p_user) >= 5 then return 'limit'; end if;
    insert into public.manager_recurring_tasks (user_id,title,query,source,interest_alert,reference_file_ids,time_zone,local_time,weekdays,next_due_at,requested_at)
    values (p_user,p_definition->>'title',search_query,coalesce(task_source,'web'),alert_enabled,coalesce(reference_ids,'{}'),zone,local_at,days,due_at,
      case when coalesce((p_definition->>'runImmediately')::boolean, true) then now() end);
    return 'ok';
  end if;

  select * into task from public.manager_recurring_tasks where id = p_id and user_id = p_user for update;
  if not found then return 'missing'; end if;
  if task.revision is distinct from p_revision then return 'stale'; end if;

  if p_action = 'run' then
    if task.paused or task.requested_at is not null or exists (
      select 1 from public.manager_recurring_task_runs where task_id = task.id
        and (outcome = 'running' or created_at > now() - interval '15 minutes')
    ) then return 'run_unavailable'; end if;
    update public.manager_recurring_tasks set requested_at = now() where id = task.id;
    return 'ok';
  end if;

  if p_action = 'delete' then
    delete from public.manager_conversation_messages where user_id = p_user and metadata->>'recurringTaskId' = task.id::text;
    delete from public.manager_recurring_tasks where id = task.id;
    return 'ok';
  end if;

  if p_action not in ('edit','pause','resume') then return 'invalid'; end if;
  update public.manager_recurring_task_runs set outcome = 'cancelled' where task_id = task.id and outcome = 'running';
  if p_action = 'edit' then
    task_source := coalesce(task_source, task.source);
    reference_ids := coalesce(reference_ids, task.reference_file_ids);
    update public.manager_recurring_tasks set revision = revision + 1,
      scope_revision = scope_revision + (interest_alert <> alert_enabled or query <> search_query or source <> task_source or reference_file_ids <> reference_ids)::integer,
      title = p_definition->>'title', query = search_query, interest_alert = alert_enabled, source = task_source, reference_file_ids = reference_ids, time_zone = zone, local_time = local_at,
      weekdays = days, next_due_at = due_at, baseline_ready = baseline_ready and interest_alert = alert_enabled and query = search_query and source = task_source and reference_file_ids = reference_ids,
      requested_at = case when not paused and (interest_alert <> alert_enabled or query <> search_query or source <> task_source or reference_file_ids <> reference_ids or not baseline_ready) then now() end
      where id = task.id;
  else
    update public.manager_recurring_tasks set revision = revision + 1, paused = p_action = 'pause',
      next_due_at = public.om_recurring_task_next(task.weekdays, task.local_time, task.time_zone, now()),
      requested_at = case when p_action = 'resume' and not baseline_ready then now() end where id = task.id;
  end if;
  return 'ok';
end;
$_$;

-- Reuse the scheduler and return the scope protected by its existing task lock.
create function public.om_claim_recurring_task_v4(p_include_email boolean, p_include_multi_source boolean)
returns table(run_id uuid, user_id uuid, query text, lease_token uuid, created_at timestamptz,
  source text, since_at timestamptz, reference_file_ids uuid[], task_id uuid, scope_revision integer, interest_alert boolean)
language plpgsql set search_path = '' as $$
declare claim record;
begin
  select * into claim from public.om_claim_recurring_task_v3(p_include_email, p_include_multi_source);
  if not found then return; end if;
  return query select claim.run_id, claim.user_id, claim.query, claim.lease_token, claim.created_at,
    claim.source, claim.since_at, claim.reference_file_ids, t.id, r.scope_revision, t.interest_alert
    from public.manager_recurring_task_runs r join public.manager_recurring_tasks t on t.id = r.task_id
    where r.id = claim.run_id and t.user_id = claim.user_id;
end;
$$;

-- Publish the encrypted snapshot and record only opaque fingerprints in the same transaction.
-- The existing finish function enforces the current owner, revision, active lease and pause state.
create function public.om_finish_recurring_interest(p_run uuid, p_lease uuid, p_report text, p_fingerprints text[])
returns boolean language plpgsql set search_path = '' as $$
declare task public.manager_recurring_tasks%rowtype;
begin
  select t.* into task from public.manager_recurring_tasks t
    join public.manager_recurring_task_runs r on r.task_id = t.id and r.user_id = t.user_id
    where r.id = p_run and t.interest_alert and not t.paused for update of t;
  if not found then return false; end if;
  if p_fingerprints is null or cardinality(p_fingerprints) > 10 or exists (
    select 1 from unnest(p_fingerprints) f where f is null or f !~ '^[a-f0-9]{64}$'
  ) then raise exception 'Invalid recurring interest fingerprints'; end if;
  if not public.om_finish_recurring_private_report(p_run, p_lease, p_report, cardinality(p_fingerprints) > 0)
    then return false; end if;
  if cardinality(p_fingerprints) > 0 then
    insert into public.manager_recurring_task_seen(task_id,scope_revision,url,title_hash)
      select task.id, task.scope_revision, 'interest', f from unnest(p_fingerprints) f;
    insert into public.manager_update_notifications(user_id,device_id,message_id,urgent)
      select task.user_id,d.id,m.id,false from public.manager_proactive_settings s
      join public.manager_update_devices d on d.user_id = s.user_id and d.active
      join public.manager_conversation_messages m on m.user_id = s.user_id and m.conversation_id = s.conversation_id
      where s.user_id = task.user_id and not s.paused and s.connected_preferences->>'notifications' = 'all'
        and m.metadata->>'recurringTaskRunId' = p_run::text
        and m.metadata->>'recurringTaskId' = task.id::text on conflict do nothing;
  end if;
  return true;
end;
$$;

-- A delayed push must still point to the active owner-approved task and published result.
create function public.om_recurring_interest_current(p_user uuid, p_message uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.manager_conversation_messages m
    join public.manager_proactive_settings s on s.user_id = m.user_id and s.conversation_id = m.conversation_id
    join public.manager_recurring_tasks t on t.user_id = m.user_id and t.id::text = m.metadata->>'recurringTaskId'
    join public.manager_recurring_task_runs r on r.task_id = t.id and r.id::text = m.metadata->>'recurringTaskRunId'
    where m.id = p_message and m.user_id = p_user and m.role = 'assistant' and t.interest_alert and not t.paused
      and r.user_id = p_user and r.revision = t.revision and r.outcome in ('baseline','matched')
      and r.report_ciphertext is not null
  );
$$;

revoke all on function public.om_claim_recurring_task_v4(boolean, boolean),
  public.om_finish_recurring_interest(uuid, uuid, text, text[]),
  public.om_recurring_interest_current(uuid, uuid) from public, anon, authenticated;
grant execute on function public.om_claim_recurring_task_v4(boolean, boolean),
  public.om_finish_recurring_interest(uuid, uuid, text, text[]),
  public.om_recurring_interest_current(uuid, uuid) to service_role;
