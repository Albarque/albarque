-- Chat proposals have no workspace effect until the owner approves the reviewed fields.
alter table public.note_conversation_turns add column action_draft jsonb;

create function public.om_apply_note_action(p_user_id uuid, p_note_id uuid, p_revision bigint,
  p_turn_id uuid, p_operations jsonb, p_audit jsonb)
returns table(audit_event_id uuid) language plpgsql set search_path = '' as $$
declare
  op jsonb := p_operations->0;
  payload jsonb := op->'row';
  kind text := case op->>'table'
    when 'workspace_tasks' then 'task'
    when 'workspace_calendar_items' then 'event'
  end;
begin
  if kind is null or jsonb_array_length(p_operations) <> 1 or op->>'operation' is distinct from 'insert'
    or payload->>'source_type' is distinct from 'note'
    or (payload->>'source_id')::uuid is distinct from p_note_id
    or (payload->>'user_id')::uuid is distinct from p_user_id then
    raise exception 'NOTE_ACTION_INVALID';
  end if;
  -- Serialize approvals for the same note, including different turns proposing the same action.
  perform 1 from public.notes where user_id=p_user_id and id=p_note_id
    and living_revision=p_revision and trust_state in ('working','approved') for update;
  if not found then raise exception 'NOTE_EDIT_STALE'; end if;
  update public.note_conversation_turns set status='applied' where user_id=p_user_id
    and note_id=p_note_id and id=p_turn_id and status='pending' and base_revision=p_revision
    and edit is null and action_draft->>'kind'=kind;
  if not found then raise exception 'NOTE_EDIT_STALE'; end if;
  if (kind='task' and exists (
      select 1 from public.workspace_tasks t where t.user_id=p_user_id and t.source_type='note'
        and t.source_id=p_note_id and t.status not in ('done','dismissed')
        and lower(btrim(t.title))=lower(btrim(payload->>'title'))
        and t.deadline_date is not distinct from (payload->>'deadline_date')::date))
    or (kind='event' and exists (
      select 1 from public.workspace_calendar_items e where e.user_id=p_user_id and e.source_type='note'
        and e.source_id=p_note_id and e.starts_at=(payload->>'starts_at')::timestamptz
        and lower(btrim(e.title))=lower(btrim(payload->>'title')))) then
    raise exception 'NOTE_ACTION_DUPLICATE';
  end if;
  return query select * from public.om_apply_workspace_transaction_v2(p_user_id,p_operations,p_audit=>p_audit);
end $$;
revoke all on function public.om_apply_note_action(uuid,uuid,bigint,uuid,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.om_apply_note_action(uuid,uuid,bigint,uuid,jsonb,jsonb) to service_role;
