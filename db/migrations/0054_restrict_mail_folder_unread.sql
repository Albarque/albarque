-- Restrict databases that already applied 0017 before it set explicit grants.
revoke all on function public.om_mail_folder_unread(uuid) from public, anon, authenticated;
grant execute on function public.om_mail_folder_unread(uuid) to service_role;
