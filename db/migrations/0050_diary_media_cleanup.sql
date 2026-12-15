-- Diary is currently the only extension with a media field. Its entries
-- (including older recaps) store canonical comma-separated IDs in photos.
create index diary_entry_photos on public.extension_records
using gin (string_to_array(data->>'photos', ','))
where extension_id = 'org.albarque.diary' and collection = 'entries';

-- Storage deletion is a separate API call. Reserve IDs permanently before
-- calling it so delayed or retried record writes cannot reattach them.
create table public.diary_retired_media (
  user_id uuid not null references auth.users(id) on delete cascade,
  media_id text not null,
  primary key (user_id, media_id)
);
alter table public.diary_retired_media enable row level security;
revoke all on public.diary_retired_media from public, anon, authenticated;
grant select, insert on public.diary_retired_media to service_role;

create function public.om_lock_diary_media(p_user_id uuid)
returns void language plpgsql set search_path = '' as $$
begin
  -- The queries after this lock must see the preceding transaction's commit.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Diary media requires read committed isolation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('diary-media:' || p_user_id::text, 0));
end
$$;

create function public.om_check_diary_media()
returns trigger language plpgsql set search_path = '' as $$
begin
  perform public.om_lock_diary_media(new.user_id);
  if exists (
    select 1 from public.diary_retired_media
    where user_id = new.user_id
      and media_id = any(string_to_array(new.data->>'photos', ','))
  ) then
    raise exception 'A Diary photo is no longer available' using errcode = '23503';
  end if;
  return new;
end
$$;

create trigger om_check_diary_media
before insert or update of data, user_id, extension_id, collection on public.extension_records
for each row when (
  new.extension_id = 'org.albarque.diary' and new.collection = 'entries'
  and coalesce(new.data->>'photos', '') <> ''
) execute function public.om_check_diary_media();

create function public.om_claim_diary_media_cleanup(p_user_id uuid, p_ids text[])
returns jsonb language plpgsql set search_path = '' as $$
declare
  unused text[];
begin
  perform public.om_lock_diary_media(p_user_id);
  select array(
    select distinct candidate.id from unnest(p_ids) as candidate(id)
    where candidate.id ~ '^m_[a-f0-9]{24}\.(jpg|png|webp)$'
      and not exists (
        select 1 from public.extension_records
        where user_id = p_user_id and extension_id = 'org.albarque.diary' and collection = 'entries'
          and string_to_array(data->>'photos', ',') @> array[candidate.id]
      )
  ) into unused;
  insert into public.diary_retired_media (user_id, media_id)
  select p_user_id, id from unnest(unused) as candidate(id)
  on conflict do nothing;
  return to_jsonb(unused);
end
$$;

revoke all on function public.om_lock_diary_media(uuid), public.om_check_diary_media(),
  public.om_claim_diary_media_cleanup(uuid, text[]) from public, anon, authenticated;
grant execute on function public.om_lock_diary_media(uuid), public.om_check_diary_media(),
  public.om_claim_diary_media_cleanup(uuid, text[]) to service_role;
