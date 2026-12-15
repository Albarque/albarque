-- Folder paths for the sidebar tree ("Projects/2026"), and unread counts per folder.
alter table public.email_account_folders add column if not exists path text;

create index if not exists email_provider_messages_folder_idx
  on public.email_provider_messages (folder_id) where not removed;

create or replace function public.om_mail_folder_unread(p_user uuid)
  returns table(folder_id uuid, unread bigint)
  language sql stable security definer
  set search_path to 'public'
  as $$
  select f.id, count(distinct m.id)
  from public.email_account_folders f
  join public.email_provider_messages pm
    on pm.user_id = f.user_id and pm.account_id = f.account_id and not pm.removed
   and case when f.role = 'label' then coalesce(pm.flags ? f.provider_id, false) else pm.folder_id = f.id end
  join public.email_messages m on m.id = pm.message_id and m.user_id = f.user_id
  where f.user_id = p_user and f.role in ('custom', 'archive', 'label')
    and m.opened_at is null and m.direction = 'incoming'
  group by f.id
$$;

-- The authenticated folders route calls this through its service role client.
revoke all on function public.om_mail_folder_unread(uuid) from public, anon, authenticated;
grant execute on function public.om_mail_folder_unread(uuid) to service_role;
