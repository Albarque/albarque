-- Keep the reviewed proposal immutable and use applied_revision as its settlement marker.
alter table public.workspace_project_chat_updates add column proposed_revision timestamptz;

create or replace function public.om_publish_project_chat(p_run uuid, p_token uuid, p_project uuid, p_expected timestamp with time zone, p_result jsonb) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
declare
  r public.manager_chat_runs; p public.workspace_plans;
  u public.workspace_project_chat_updates;
  update_id uuid := gen_random_uuid(); response jsonb; changed boolean;
  revision timestamptz := clock_timestamp();
begin
  select * into r from public.manager_chat_runs where id=p_run for update;
  if not found then raise exception 'PROJECT_CHAT_RUN_UNAVAILABLE'; end if;
  -- A duplicate publication returns only a previously committed result.
  select * into u from public.workspace_project_chat_updates where run_id=p_run and user_id=r.user_id and project_id=p_project;
  if found then
    if r.lease_token is distinct from p_token or r.status<>'running' or r.lease_expires_at<=now() then raise exception 'PROJECT_CHAT_LEASE_LOST'; end if;
    return jsonb_build_object('reply',u.result->>'reply','citations','[]'::jsonb,'proposedMutations','[]'::jsonb);
  end if;
  if r.status<>'running' or r.lease_token is distinct from p_token or r.lease_expires_at<=now() or r.execution_started_at is null
    or r.payload#>>'{projectChat,projectId}' is distinct from p_project::text then raise exception 'PROJECT_CHAT_LEASE_LOST'; end if;
  select * into p from public.workspace_plans where id=p_project and user_id=r.user_id for update;
  if not found or p.status='archived' or p.project_chat_conversation_id is distinct from r.conversation_id then raise exception 'PROJECT_CHAT_NOT_FOUND'; end if;
  perform 1 from public.manager_conversations where id=r.conversation_id and user_id=r.user_id and archived_at is null for update;
  if not found then raise exception 'PROJECT_CHAT_UNAVAILABLE'; end if;
  -- Admission can allow a draft, never a write. Older and read-only runs save only the reply.
  if r.payload#>'{projectChat,proposeChanges}' is distinct from 'true'::jsonb then
    p_result := jsonb_build_object('reply',p_result->>'reply','event',null,'handoff',null,'milestones','[]'::jsonb);
  end if;
  if jsonb_typeof(p_result->'milestones') is distinct from 'array' or jsonb_array_length(p_result->'milestones')>12
    or length(coalesce(p_result->>'reply','')) not between 1 and 6000 then raise exception 'PROJECT_CHAT_INVALID_RESULT'; end if;
  changed := coalesce(jsonb_typeof(p_result->'event') = 'object', false);
  if changed and p_expected is null then raise exception 'PROJECT_CHAT_INVALID_RESULT'; end if;
  if not changed and (jsonb_array_length(p_result->'milestones')>0 or p_result->'handoff' is distinct from 'null'::jsonb or p_result->>'overview' is not null) then raise exception 'PROJECT_CHAT_INVALID_RESULT'; end if;
  insert into public.workspace_project_chat_updates(id,user_id,project_id,run_id,original_message,result,proposed_revision)
    values(update_id,r.user_id,p_project,r.id,r.payload->>'userMessage',p_result,case when changed then p_expected else null end);
  response := jsonb_build_object('reply',p_result->>'reply','citations','[]'::jsonb,'proposedMutations','[]'::jsonb);
  insert into public.manager_conversation_messages(user_id,conversation_id,role,body,metadata)
    values(r.user_id,r.conversation_id,'assistant',p_result->>'reply',jsonb_build_object('chatRunId',r.id,'projectUpdateId',update_id));
  update public.manager_conversations set updated_at=revision where id=r.conversation_id and user_id=r.user_id;
  update public.agent_chat_turns set status='succeeded',response_json=response,completed_at=revision where id=r.turn_id and user_id=r.user_id;
  return response;
end $$;

-- This RPC receives only the owner and immutable proposal ID from the confirmation route.
create function public.om_approve_project_chat(p_user uuid, p_project uuid, p_update uuid) returns boolean
language plpgsql set search_path = '' as $$
declare
  p public.workspace_plans; u public.workspace_project_chat_updates; m public.workspace_project_milestones;
  p_result jsonb; change jsonb; before_rows jsonb := '[]'; revision timestamptz;
begin
  select * into p from public.workspace_plans where id=p_project and user_id=p_user for update;
  if not found or p.status='archived' then return false; end if;
  select * into u from public.workspace_project_chat_updates where id=p_update and user_id=p_user and project_id=p_project for update;
  if not found or u.proposed_revision is null or u.undone_at is not null then return false; end if;
  if u.applied_revision is not null then return true; end if;
  if p.updated_at is distinct from u.proposed_revision then return false; end if;
  perform 1 from public.manager_chat_runs r
    join public.manager_conversations c on c.id=r.conversation_id and c.user_id=r.user_id
    where r.id=u.run_id and r.user_id=p_user and c.id=p.project_chat_conversation_id and c.archived_at is null
    for update of c;
  if not found then return false; end if;

  p_result := u.result;
  revision := clock_timestamp();
  for change in select value from jsonb_array_elements(p_result->'milestones') loop
    if length(coalesce(change->>'title','')) not between 1 and 160 or change->>'status' not in ('open','in_progress','done','dismissed') then raise exception 'PROJECT_CHAT_INVALID_MILESTONE'; end if;
    if change->>'operation'='update' then
      select * into m from public.workspace_project_milestones where id=(change->>'id')::uuid and project_id=p_project and user_id=p_user and deleted_at is null for update;
      if not found or m.updated_at is distinct from (change->>'expectedUpdatedAt')::timestamptz then raise exception 'PROJECT_CHAT_STALE_MILESTONE'; end if;
      before_rows := before_rows || jsonb_build_array(to_jsonb(m));
      update public.workspace_project_milestones set title=change->>'title',status=change->>'status',due_at=(change->>'dueAt')::timestamptz,
        archived_at=case when change->>'action'='archive' then coalesce(archived_at,revision) when change->>'action'='restore' then null when change->>'status'='dismissed' then coalesce(archived_at,revision) else archived_at end,
        deleted_at=case when change->>'action'='delete' then revision else deleted_at end,
        completed_at=case when change->>'status'='done' then coalesce(completed_at,revision) else null end,updated_at=revision
      where id=m.id and user_id=p_user and project_id=p_project;
    elsif change->>'operation'='create' then
      if exists(select 1 from public.workspace_project_milestones where project_id=p_project and user_id=p_user and deleted_at is null and lower(btrim(title))=lower(btrim(change->>'title'))) then raise exception 'PROJECT_CHAT_DUPLICATE_MILESTONE'; end if;
      before_rows := before_rows || jsonb_build_array(jsonb_build_object('id',change->>'id','created',true));
      insert into public.workspace_project_milestones(id,user_id,project_id,title,status,due_at,completed_at,sort_order,updated_at)
      values((change->>'id')::uuid,p_user,p_project,change->>'title',change->>'status',(change->>'dueAt')::timestamptz,
        case when change->>'status'='done' then revision else null end,
        coalesce((select max(sort_order)+1 from public.workspace_project_milestones where user_id=p_user and project_id=p_project),0),revision);
    else raise exception 'PROJECT_CHAT_INVALID_MILESTONE'; end if;
  end loop;
  update public.workspace_plans set project_context=case when p_result->'handoff' is distinct from 'null'::jsonb
    and not coalesce((project_overview->>'manualStatus')::boolean,false)
    then (p_result->'handoff') || jsonb_build_object('sourceId',u.id) else project_context end,
    summary=coalesce(p_result->>'overview',summary),
    project_overview=project_overview || jsonb_build_object('needsRefresh',false) || case when p_result->'handoff' is distinct from 'null'::jsonb and coalesce((project_overview->>'manualStatus')::boolean,false) then jsonb_build_object('suggestedContext',(p_result->'handoff') || jsonb_build_object('sourceId',u.id)) else '{}'::jsonb end,
    project_version=project_version+1,updated_at=revision where id=p_project and user_id=p_user;
  update public.workspace_project_chat_updates set previous_context=p.project_context,
    previous_milestones=before_rows, previous_summary=p.summary, previous_overview=p.project_overview,
    applied_revision=revision where id=u.id;
  return true;
end $$;

revoke all on function public.om_approve_project_chat(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.om_approve_project_chat(uuid,uuid,uuid) to service_role;
