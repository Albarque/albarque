-- People suggestions on Relationships: Albarque offers the people the owner
-- writes to, from stored mail, with or without AI. "Not a relationship" is kept
-- here so that address is never offered again. Adding a person needs no row:
-- a saved Relationship with that address is enough to stop the suggestion.

create table if not exists public.relationship_suggestion_dismissals (
  user_id uuid not null references auth.users(id) on delete cascade,
  email_normalized text not null check (email_normalized = lower(email_normalized) and position('@' in email_normalized) > 1),
  dismissed_at timestamptz not null default now(),
  primary key (user_id, email_normalized)
);
alter table public.relationship_suggestion_dismissals enable row level security;

-- Undo of an "Add people" batch. It runs in one transaction and locks the saved
-- people first, so an edit can't slip in between the check and the delete. It
-- refuses ("changed") once the owner did anything with one of them after the
-- add: an edit, a chosen photo, a tag, an organization, a task, a deal, an
-- outreach list, a merge decision, or mail matched to them later. Undo never throws that work away.
create or replace function public.om_undo_added_people(p_user_id uuid, p_audit_event_id uuid)
returns table(undone boolean, reason text)
language plpgsql security definer set search_path to 'public'
as $$
declare
  event_row public.workspace_mutation_audit_events%rowtype;
  ids uuid[];
begin
  select * into event_row from public.workspace_mutation_audit_events
   where user_id = p_user_id and id = p_audit_event_id for update;
  if not found then raise exception 'This add can no longer be undone.'; end if;
  if event_row.undone_at is not null then return query select false, 'already_undone'::text; return; end if;
  select coalesce(array_agg((ref->>'objectId')::uuid), '{}') into ids
    from jsonb_array_elements(coalesce(event_row.applied_refs, '[]'::jsonb)) ref
   where ref->>'objectType' = 'relationship' and ref->>'objectId' is not null;
  perform 1 from public.workspace_contacts where user_id = p_user_id and id = any(ids) for update;
  if exists (select 1 from public.workspace_contacts c where c.user_id = p_user_id and c.id = any(ids)
              and (c.updated_at > c.created_at or c.avatar_mode <> 'auto' or c.avatar_manual_path is not null))
     or exists (select 1 from public.workspace_contact_tag_memberships where user_id = p_user_id and contact_id = any(ids))
     or exists (select 1 from public.workspace_relationship_affiliations where user_id = p_user_id and (person_id = any(ids) or organization_id = any(ids)))
     or exists (select 1 from public.workspace_contacts where user_id = p_user_id and (organization_contact_id = any(ids) or parent_organization_id = any(ids)))
     or exists (select 1 from public.workspace_tasks where user_id = p_user_id and contact_id = any(ids))
     or exists (select 1 from public.workspace_opportunities where user_id = p_user_id and contact_id = any(ids))
     or exists (select 1 from public.outreach_candidates where user_id = p_user_id and contact_id = any(ids))
     or exists (select 1 from public.outreach_shortlist_snapshots where user_id = p_user_id and contact_id = any(ids))
     or exists (select 1 from public.contact_identity_decisions where user_id = p_user_id and contact_id = any(ids))
     or exists (select 1 from public.suggestion_saved_matches where user_id = p_user_id and saved_record_id = any(ids))
     or exists (select 1 from public.workspace_object_source_refs where user_id = p_user_id and object_type = 'relationship'
                 and object_id = any(ids) and created_at > event_row.created_at) then
    return query select false, 'changed'::text;
    return;
  end if;
  return query select * from public.om_undo_workspace_mutation_audit_event(p_user_id, p_audit_event_id);
end;
$$;
revoke all on function public.om_undo_added_people(uuid, uuid) from public;
grant all on function public.om_undo_added_people(uuid, uuid) to service_role;
