-- Additive. Existing editions shared exactly one source list before the first revision with different sources.
alter table public.knowledge_creations
  add column edition_key uuid,
  add column follow_generation text,
  add column follow_slot smallint check (follow_slot between 1 and 3),
  add constraint creation_follow_pair check ((follow_generation is null) = (follow_slot is null));
create unique index creation_follow_slots on public.knowledge_creations(user_id,follow_generation,follow_slot)
  where follow_generation is not null;

alter table public.knowledge_creation_versions add column sources jsonb, add column evidence_id uuid;
update public.knowledge_creation_versions v set sources = c.sources,
  evidence_id = case when v.revision = 1 then c.id end
  from public.knowledge_creations c
  where v.user_id = c.user_id and v.creation_id = c.id and v.sources is null;
alter table public.knowledge_creation_versions alter column sources set not null;
-- A reviewed update cannot reappear as a new creation, even after restore or archive.
create unique index creation_edition_evidence on public.knowledge_creation_versions(user_id,evidence_id)
  where evidence_id is not null;

create or replace function public.om_record_creation_version() returns trigger language plpgsql set search_path = '' as $$
begin
  insert into public.knowledge_creation_versions(user_id,creation_id,revision,document,sources,evidence_id)
    values(new.user_id,new.id,new.revision,new.document,new.sources,
      case when new.revision = 1 then new.id else new.edition_key end);
  return new;
end $$;

-- Restoring an archived work never silently resumes background processing.
create function public.om_stop_creation_follow() returns trigger language plpgsql set search_path = '' as $$
begin
  new.follow_generation := null;
  new.follow_slot := null;
  return new;
end $$;
create trigger stop_creation_follow before update of library_archived on public.knowledge_creations
  for each row when (new.library_archived) execute function public.om_stop_creation_follow();
revoke all on function public.om_stop_creation_follow() from public, anon, authenticated;
