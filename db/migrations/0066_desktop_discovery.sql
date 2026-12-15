-- Desktop owner consent, encrypted scheduling state and durable change signals.
-- No record contents, message IDs or query text in the wake-up map.
create table public.local_discovery_service (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision uuid not null default gen_random_uuid(),
  sources text[] not null default '{}',
  changes jsonb not null default '{}',
  sealed text not null
);
alter table public.local_discovery_service enable row level security;
revoke all on table public.local_discovery_service from public, anon, authenticated;
grant all on table public.local_discovery_service to service_role;

create function albarque_meta.signal_discovery() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  source_name text := tg_argv[0];
begin
  if source_name = 'extension' then
    source_name := 'extension:' || case when tg_op = 'DELETE' then old.extension_id else new.extension_id end;
  end if;
  update public.local_discovery_service
    set changes = changes || jsonb_build_object(source_name, gen_random_uuid())
    where user_id = owner_id and source_name = any(sources);
  return null;
end
$$;
revoke all on function albarque_meta.signal_discovery() from public, anon, authenticated;

create trigger signal_discovery after insert or update or delete on public.email_messages
  for each row execute function albarque_meta.signal_discovery('email');
create trigger signal_discovery after insert or update or delete on public.workspace_calendar_items
  for each row execute function albarque_meta.signal_discovery('calendar');
create trigger signal_discovery after insert or update or delete on public.manager_update_calendar_cache
  for each row execute function albarque_meta.signal_discovery('calendar');
create trigger signal_discovery after insert or update or delete on public.workspace_tasks
  for each row execute function albarque_meta.signal_discovery('task');
create trigger signal_discovery after insert or update or delete on public.workspace_plans
  for each row execute function albarque_meta.signal_discovery('plan');
create trigger signal_discovery after insert or update or delete on public.notes
  for each row execute function albarque_meta.signal_discovery('note');
create trigger signal_discovery after insert or update or delete on public.canonical_memory_entries
  for each row execute function albarque_meta.signal_discovery('memory');
create trigger signal_discovery after insert or update or delete on public.knowledge_files
  for each row execute function albarque_meta.signal_discovery('file');
create trigger signal_discovery after insert or update or delete on public.extension_records
  for each row execute function albarque_meta.signal_discovery('extension');
