-- Live updates (Phase 4g). Hosted Albarque pushed row changes to the browser
-- through Supabase Realtime. Locally, a trigger announces each change on the
-- `albarque_changes` channel and the app relays it to open windows.
--
-- The payload names the table, the operation, the owner and a few columns the
-- browser filters on (trigger arguments), never message bodies.
create or replace function albarque_meta.notify_change() returns trigger
language plpgsql
as $$
declare
  fresh jsonb := case when tg_op = 'DELETE' then null else to_jsonb(new) end;
  stale jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  wanted text[] := array_append(tg_argv::text[], 'id');
  payload text;
begin
  payload := jsonb_build_object(
    'table', tg_table_name,
    'type', tg_op,
    'user_id', coalesce(fresh, stale) ->> 'user_id',
    'new', (select jsonb_object_agg(key, value) from jsonb_each(fresh) where key = any(wanted)),
    'old', (select jsonb_object_agg(key, value) from jsonb_each(stale) where key = any(wanted))
  )::text;
  -- NOTIFY payloads stop at 8000 bytes; a long References header can pass that.
  if octet_length(payload) > 7900 then
    payload := jsonb_build_object(
      'table', tg_table_name,
      'type', tg_op,
      'user_id', coalesce(fresh, stale) ->> 'user_id',
      'new', case when fresh is null then null else jsonb_build_object('id', fresh -> 'id') end,
      'old', case when stale is null then null else jsonb_build_object('id', stale -> 'id') end
    )::text;
  end if;
  perform pg_notify('albarque_changes', payload);
  return null;
end
$$;

create trigger albarque_notify_change after insert or update or delete on public.email_messages
  for each row execute function albarque_meta.notify_change('account_id', 'provider', 'gmail_thread_id', 'references_header', 'in_reply_to', 'message_id');
create trigger albarque_notify_change after insert or update or delete on public.email_drafts
  for each row execute function albarque_meta.notify_change();
create trigger albarque_notify_change after insert or update or delete on public.email_labels
  for each row execute function albarque_meta.notify_change();
create trigger albarque_notify_change after insert or update or delete on public.email_message_labels
  for each row execute function albarque_meta.notify_change();
create trigger albarque_notify_change after insert or update or delete on public.email_action_jobs
  for each row execute function albarque_meta.notify_change();
create trigger albarque_notify_change after insert or update or delete on public.today_project_attention_changes
  for each row execute function albarque_meta.notify_change();
