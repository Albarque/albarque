create function public.om_refresh_thread_calendar_proposal(
  p_user_id uuid,
  p_batch_id uuid,
  p_mutation_id text,
  p_conversation_key text,
  p_message_id uuid,
  p_sender_identity text,
  p_expected_revision integer,
  p_expected_payload jsonb,
  p_payload jsonb,
  p_summary text,
  p_reason text
) returns boolean
language plpgsql
set search_path = ''
set openmanager.suggestion_writer = 'refresh'
as $$
declare
  batch public.workspace_proposal_batches;
  mutation public.pending_workspace_mutations;
  edited_paths text[];
begin
  select * into batch from public.workspace_proposal_batches
  where id = p_batch_id and user_id = p_user_id
    and conversation_key = p_conversation_key and primary_item_kind = 'create_calendar_item'
    and status in ('pending', 'partially_approved')
  for update;
  if not found or batch.proposal_revision is distinct from p_expected_revision then
    return false;
  end if;

  -- An owner edit may hold the mutation lock while its guard waits for the batch.
  -- Release the batch on contention so the worker can reread and retry.
  select * into mutation from public.pending_workspace_mutations
  where id = p_mutation_id and user_id = p_user_id
    and proposal_batch_id = p_batch_id and kind = 'create_calendar_item'
  for update skip locked;
  if not found or mutation.payload is distinct from p_expected_payload then
    return false;
  end if;

  insert into public.workspace_proposal_sources (
    user_id, proposal_batch_id, email_message_id, source_type, source_key,
    source_id, source_label, conversation_key, sender_identity, relation
  )
  select p_user_id, p_batch_id, message.id, 'email', 'email:' || message.id,
    message.id::text, message.sender, p_conversation_key, p_sender_identity, 'update'
  from public.email_messages message
  where message.id = p_message_id and message.user_id = p_user_id
  on conflict (user_id, proposal_batch_id, source_type, source_key) do update set
    email_message_id = excluded.email_message_id,
    source_id = excluded.source_id,
    source_label = excluded.source_label,
    conversation_key = excluded.conversation_key,
    sender_identity = excluded.sender_identity,
    relation = excluded.relation;
  if not found then
    return false;
  end if;

  -- Review writes use both calendarItem paths and bare calendar field names.
  select array_agg(case
    when (mutation.payload->'calendarItem') ? field then 'calendarItem.' || field
    else field
  end) into edited_paths
  from unnest(batch.user_edited_fields || mutation.user_edited_fields) as fields(field);

  update public.pending_workspace_mutations
  set payload = public.om_preserve_suggestion_edits(mutation.payload, p_payload, edited_paths),
      evidence_json = p_payload->'evidence'
  where id = mutation.id and user_id = p_user_id;

  update public.workspace_proposal_batches
  set summary = p_summary, reason = p_reason, updated_at = clock_timestamp(),
      proposal_revision = proposal_revision + 1,
      conversation_revision = conversation_revision + 1
  where id = batch.id and user_id = p_user_id;

  return true;
end
$$;

revoke all on function public.om_refresh_thread_calendar_proposal(uuid,uuid,text,text,uuid,text,integer,jsonb,jsonb,text,text) from public, anon, authenticated;
grant execute on function public.om_refresh_thread_calendar_proposal(uuid,uuid,text,text,uuid,text,integer,jsonb,jsonb,text,text) to service_role;
