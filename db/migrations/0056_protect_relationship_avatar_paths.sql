-- Keep ordinary contact edits available, but reserve object keys for trusted writers.
create function public.om_protect_relationship_avatar_paths()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user not in ('postgres', 'supabase_admin', 'service_role') then
    if tg_op = 'INSERT' then
      if new.avatar_manual_path is not null or new.avatar_automatic_path is not null then
        raise exception 'Relationship avatar paths are server-managed' using errcode = '42501';
      end if;
    elsif new.avatar_manual_path is distinct from old.avatar_manual_path
       or new.avatar_automatic_path is distinct from old.avatar_automatic_path then
      raise exception 'Relationship avatar paths are server-managed' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

revoke all on function public.om_protect_relationship_avatar_paths() from public, anon, authenticated;

create trigger om_protect_relationship_avatar_paths
before insert or update of avatar_manual_path, avatar_automatic_path on public.workspace_contacts
for each row execute function public.om_protect_relationship_avatar_paths();
