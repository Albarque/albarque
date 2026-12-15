-- Existing exceptions have no reliable creation date. Leave their timestamp empty.
alter table public.email_sender_profiles
  add column if not exists remote_images_allowed_at timestamptz;

create function public.om_track_sender_image_exception()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not new.show_remote_images then
    new.remote_images_allowed_at := null;
  elsif tg_op = 'INSERT' then
    new.remote_images_allowed_at := statement_timestamp();
  elsif old.show_remote_images then
    new.remote_images_allowed_at := old.remote_images_allowed_at;
  else
    new.remote_images_allowed_at := statement_timestamp();
  end if;
  return new;
end $$;

create trigger om_track_sender_image_exception
before insert or update of show_remote_images on public.email_sender_profiles
for each row execute function public.om_track_sender_image_exception();

create function public.om_remove_sender_image_exceptions(p_user_id uuid, p_addresses text[])
returns void language sql set search_path = '' as $$
  update public.email_sender_profiles
  set show_remote_images = false, updated_at = statement_timestamp()
  where user_id = p_user_id and identity_type = 'sender'
    and show_remote_images and identity_value = any(p_addresses);
$$;

revoke all on function public.om_remove_sender_image_exceptions(uuid,text[]) from public, anon, authenticated;
grant execute on function public.om_remove_sender_image_exceptions(uuid,text[]) to service_role;
