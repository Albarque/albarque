-- The owner explicitly chose a saved record. Never accept an object type,
-- email ID, or suppression identity from the assistant or browser.
-- Confirmation links must never enter unversioned mail evidence lookups.
-- Existing, independently established evidence keeps its original provenance.
alter table public.workspace_object_source_refs add column confirmation_only boolean not null default false;

create function public.om_link_existing_proposal(
  p_user uuid, p_proposal uuid, p_expected timestamptz, p_mutation text,
  p_target uuid, p_revision timestamptz
) returns boolean language plpgsql security definer set search_path = public as $$
declare
  b public.workspace_proposal_batches;
  m public.pending_workspace_mutations;
  k text;
  q timestamptz;
  result jsonb;
  mail uuid;
begin
  select * into b from public.workspace_proposal_batches
    where user_id=p_user and id=p_proposal and status='pending' and not suggestion_admission_required and updated_at=p_expected for update;
  if not found then return false; end if;
  select * into m from public.pending_workspace_mutations
    where user_id=p_user and proposal_batch_id=p_proposal and id=p_mutation for update;
  if not found or cardinality(m.depends_on_mutation_ids)>0
    or exists(select 1 from public.pending_workspace_mutations where user_id=p_user and proposal_batch_id=p_proposal and id<>p_mutation)
    or exists(select 1 from public.canonical_memory_entries where user_id=p_user and proposal_batch_id=p_proposal and status='suggested')
    or exists(select 1 from public.workspace_proposal_dependencies where user_id=p_user and relation='requires'
      and (proposal_batch_id=p_proposal or depends_on_proposal_batch_id=p_proposal))
    then return false; end if;

  case m.kind
    when 'create_calendar_item' then
      k:='calendar_item';
      perform 1 from public.workspace_calendar_items where user_id=p_user and id=p_target and updated_at=p_revision for share;
    when 'create_task' then
      k:='task';
      perform 1 from public.workspace_tasks where user_id=p_user and id=p_target and updated_at=p_revision and status<>'dismissed' for share;
    when 'create_contact' then
      k:='relationship';
      perform 1 from public.workspace_contacts where user_id=p_user and id=p_target and updated_at=p_revision and status<>'archived' for share;
    when 'create_note' then
      k:='note';
      perform 1 from public.notes where user_id=p_user and id=p_target and updated_at=p_revision and trust_state in ('working','approved') for share;
    when 'create_plan' then
      k:='project';
      perform 1 from public.workspace_plans where user_id=p_user and id=p_target and updated_at=p_revision and status<>'archived' for share;
    when 'create_opportunity' then
      k:='opportunity';
      perform 1 from public.workspace_opportunities where user_id=p_user and id=p_target and updated_at=p_revision and status<>'archived' for share;
    else return false;
  end case;
  if not found then return false; end if;

  mail:=b.source_message_id;
  if mail is null then
    select email_message_id into mail from public.workspace_proposal_sources
      where user_id=p_user and proposal_batch_id=p_proposal and email_message_id is not null limit 1;
  end if;
  if mail is not null then
    if exists(select 1 from public.workspace_proposal_sources where user_id=p_user
      and proposal_batch_id=p_proposal and email_message_id<>mail) then return false; end if;
    perform 1 from public.email_messages where user_id=p_user and id=mail for share;
    if not found then return false; end if;
  end if;
  select updated_at into q from public.approval_queue_state
    where user_id=p_user and kind='proposal' and item_id=p_proposal for update;
  result:=public.om_approval_action(p_user,'proposal',p_proposal,p_expected,'dismiss',
    p_reason=>'Linked to existing record',p_queue_expected=>q);
  if result->>'outcome' is distinct from 'dismissed' then return false; end if;
  update public.approval_queue_state set snapshot = snapshot || jsonb_build_object('confirmedLink',
    jsonb_build_object('type',k,'id',p_target,'mail',mail,'version',public.om_approval_source_version(p_user,mail)))
    where user_id=p_user and kind='proposal' and item_id=p_proposal;
  insert into public.workspace_object_source_refs(user_id,object_type,object_id,email_message_id,proposal_batch_id,relation,confirmation_only)
    values(p_user,k,p_target,mail,p_proposal,'evidence',true)
    on conflict(user_id,object_type,object_id,email_message_id,relation) do nothing;
  return true;
end $$;
revoke all on function public.om_link_existing_proposal(uuid,uuid,timestamptz,text,uuid,timestamptz) from public, anon, authenticated;
grant execute on function public.om_link_existing_proposal(uuid,uuid,timestamptz,text,uuid,timestamptz) to service_role;

-- Read through live, owned records only. A changed source, removed link,
-- reopened proposal or archived target must stop suppressing suggestions.
create function public.om_link_confirmations(p_user uuid, p_mail uuid[]) returns jsonb
language sql stable security definer set search_path = public as $$
  with links as (
    select r.object_type, r.object_id, r.email_message_id, r.created_at
    from public.workspace_object_source_refs r
    join public.approval_queue_state q on q.user_id=r.user_id and q.kind='proposal'
      and q.snapshot->'confirmedLink'->>'id'=r.object_id::text
      and q.snapshot->'confirmedLink'->>'type'=r.object_type
      and q.snapshot->'confirmedLink'->>'mail'=r.email_message_id::text
    join public.workspace_proposal_batches b on b.user_id=r.user_id and b.id=q.item_id and b.status='rejected'
    where r.user_id=p_user and r.email_message_id=any(p_mail) and r.relation='evidence'
      and q.snapshot->'confirmedLink'->>'version'=public.om_approval_source_version(p_user,r.email_message_id)
      and exists(select 1 from public.email_messages e where e.user_id=p_user and e.id=r.email_message_id)
  ), live as (
    select l.*, x.* from links l cross join lateral (
      select title, starts_at, ends_at, location, null::text as status, null::timestamptz as due_at
        from public.workspace_calendar_items where l.object_type='calendar_item' and user_id=p_user and id=l.object_id
      union all select title,null,null,null,status,due_at from public.workspace_tasks
        where l.object_type='task' and user_id=p_user and id=l.object_id and status<>'dismissed'
      union all select title,null,null,null,status,null from public.workspace_plans
        where l.object_type='project' and user_id=p_user and id=l.object_id and status<>'archived'
      union all select label,null,null,null,status,null from public.workspace_contacts
        where l.object_type='relationship' and user_id=p_user and id=l.object_id and status<>'archived'
      union all select title,null,null,null,status,null from public.workspace_opportunities
        where l.object_type='opportunity' and user_id=p_user and id=l.object_id and status<>'archived'
      union all select title,null,null,null,null,null from public.notes
        where l.object_type='note' and user_id=p_user and id=l.object_id and trust_state in ('working','approved')
    ) x
  )
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'objectType',object_type,'id',object_id,'confirmedSourceId',email_message_id,'title',left(title,180),
    'startsAt',starts_at,'endsAt',ends_at,'location',left(location,180),'status',status,'dueAt',due_at
  )) order by created_at desc,object_id), '[]'::jsonb) from live;
$$;
revoke all on function public.om_link_confirmations(uuid,uuid[]) from public, anon, authenticated;
grant execute on function public.om_link_confirmations(uuid,uuid[]) to service_role;
