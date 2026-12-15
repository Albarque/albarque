-- Notes keep their original identity, authorship and version history. No existing note is followed.
alter table public.notes
  add column living_revision bigint not null default 0,
  add column follow_generation text;

create table public.note_conversation_turns (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  note_id uuid not null references public.notes(id) on delete cascade,
  position bigint generated always as identity,
  question text not null,
  answer text not null,
  base_revision bigint not null,
  edit jsonb,
  status text not null check (status in ('answer','pending','dismissed','applied')),
  created_at timestamptz not null default now()
);
create index note_conversation_owner on public.note_conversation_turns(user_id,note_id,position desc);
alter table public.note_conversation_turns enable row level security;
revoke all on public.note_conversation_turns from anon, authenticated;
grant select, insert, update on public.note_conversation_turns to service_role;

-- Archive through any entry point stops monitoring. Restore never revives the opt-in.
create function public.om_living_note_revision() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.trust_state not in ('working','approved') then new.follow_generation := null; end if;
  if new.follow_generation is not null and new.follow_generation is distinct from old.follow_generation then
    perform 1 from public.today_discovery_watches where user_id=new.user_id
      and generation=new.follow_generation and enabled_at is not null for update;
    if not found or (select count(*) from public.notes where user_id=new.user_id
      and follow_generation=new.follow_generation and id<>new.id) >= 3 then
      raise exception 'NOTE_FOLLOW_UNAVAILABLE';
    end if;
  end if;
  new.living_revision := old.living_revision;
  if row(new.title,new.body_md,new.folder_path,new.note_type,new.trust_state,new.follow_generation)
    is distinct from row(old.title,old.body_md,old.folder_path,old.note_type,old.trust_state,old.follow_generation) then
    new.living_revision := old.living_revision + 1;
  end if;
  return new;
end $$;
create trigger living_note_revision before update on public.notes
  for each row execute function public.om_living_note_revision();

-- Lock the reviewed note and its authority before the standard audited update.
create function public.om_apply_living_note_edit(p_user_id uuid, p_note_id uuid, p_revision bigint,
  p_turn_id uuid, p_batch text, p_operations jsonb, p_audit jsonb)
returns table(audit_event_id uuid) language plpgsql set search_path = '' as $$
declare
  generation_now text;
begin
  if (p_turn_id is null) = (p_batch is null) or jsonb_array_length(p_operations) <> 1
    or p_operations->0->>'operation' is distinct from 'update'
    or p_operations->0->>'table' is distinct from 'notes'
    or (p_operations->0->>'targetId')::uuid is distinct from p_note_id then
    raise exception 'NOTE_EDIT_INVALID';
  end if;
  select follow_generation into generation_now from public.notes where id=p_note_id and user_id=p_user_id
    and living_revision=p_revision and trust_state in ('working','approved') for update;
  if not found then raise exception 'NOTE_EDIT_STALE'; end if;
  if p_turn_id is not null then
    update public.note_conversation_turns set status='applied' where id=p_turn_id and note_id=p_note_id
      and user_id=p_user_id and status='pending' and base_revision=p_revision;
  else
    perform 1 from public.today_discovery_watches where user_id=p_user_id and generation=generation_now
      and enabled_at is not null and batch=p_batch for update;
  end if;
  if not found then raise exception 'NOTE_EDIT_STALE'; end if;
  return query select * from public.om_apply_workspace_transaction_v2(p_user_id,p_operations,p_audit=>p_audit);
end $$;
revoke all on function public.om_apply_living_note_edit(uuid,uuid,bigint,uuid,text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.om_apply_living_note_edit(uuid,uuid,bigint,uuid,text,jsonb,jsonb) to service_role;
