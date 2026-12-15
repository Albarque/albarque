-- The originating invite identifies the mailbox and recurrence; its organizer is pinned below.
-- Leave existing UID-only items unbound because their origin cannot be established.
alter table public.workspace_calendar_items
  add column calendar_invite_id uuid references public.email_calendar_invites(id) on delete set null;

create index workspace_calendar_items_calendar_invite_id_idx
  on public.workspace_calendar_items (calendar_invite_id) where calendar_invite_id is not null;

CREATE OR REPLACE FUNCTION public.om_record_email_calendar_invites(p_user_id uuid, p_account_id uuid, p_message_id uuid, p_invites jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  item jsonb;
  changed integer := 0;
  n integer;
  v_method text;
  v_recurrence text;
  v_sequence integer;
  v_dtstamp timestamptz;
begin
  if jsonb_typeof(p_invites) is distinct from 'array' then raise exception 'Invites must be an array'; end if;
  if jsonb_array_length(p_invites) > 100 then raise exception 'Too many invites in one message'; end if;
  perform 1 from email_messages where id = p_message_id and user_id = p_user_id
    and (p_account_id is null or account_id is null or account_id = p_account_id);
  if not found then raise exception 'Message not found for this mailbox'; end if;
  if p_account_id is not null then
    perform 1 from email_accounts where id = p_account_id and user_id = p_user_id;
    if not found then raise exception 'Mailbox not found'; end if;
  end if;

  for item in select * from jsonb_array_elements(p_invites) loop
    v_method := upper(item->>'method');
    v_recurrence := nullif(item->>'recurrence_id', '');
    v_sequence := coalesce((item->>'sequence')::integer, 0);
    v_dtstamp := (item->>'dtstamp')::timestamptz;

    if v_method = 'REPLY' then
      if nullif(item->>'attendee_email', '') is null or nullif(item->>'partstat', '') is null then continue; end if;
      update email_calendar_invites i set
        partstat = item->>'partstat', partstat_dtstamp = v_dtstamp, updated_at = now()
      where i.user_id = p_user_id and i.account_id is not distinct from p_account_id
        and i.ical_uid = item->>'uid' and i.recurrence_id is not distinct from v_recurrence
        and i.attendee_email = lower(item->>'attendee_email')
        and v_sequence >= i.sequence
        and v_dtstamp is not null and (i.partstat_dtstamp is null or v_dtstamp > i.partstat_dtstamp);
      get diagnostics n = row_count;
      changed := changed + n;
      continue;
    end if;

    if v_method not in ('REQUEST', 'CANCEL') or nullif(item->>'starts_at', '') is null then continue; end if;
    insert into email_calendar_invites as i (
      user_id, account_id, message_id, ical_uid, recurrence_id, sequence, dtstamp, method, status,
      summary, starts_at, ends_at, all_day, tzid, rrule, location, conference_url,
      organizer_email, organizer_name, attendee_email, attendee_name, partstat, partstat_dtstamp
    ) values (
      p_user_id, p_account_id, p_message_id, item->>'uid', v_recurrence, v_sequence, v_dtstamp, v_method,
      item->>'status', item->>'summary', (item->>'starts_at')::timestamptz, (item->>'ends_at')::timestamptz,
      coalesce((item->>'all_day')::boolean, false), item->>'tzid', item->>'rrule', item->>'location',
      item->>'conference_url', lower(item->>'organizer_email'), item->>'organizer_name',
      lower(item->>'attendee_email'), item->>'attendee_name', item->>'partstat',
      case when item->>'partstat' is not null then v_dtstamp end
    )
    on conflict on constraint email_calendar_invites_identity_key do update set
      message_id = excluded.message_id, sequence = excluded.sequence, dtstamp = excluded.dtstamp,
      method = excluded.method, status = excluded.status, summary = excluded.summary,
      starts_at = excluded.starts_at, ends_at = excluded.ends_at, all_day = excluded.all_day,
      tzid = excluded.tzid, rrule = excluded.rrule, location = excluded.location,
      conference_url = excluded.conference_url,
      organizer_name = excluded.organizer_name, attendee_email = excluded.attendee_email,
      attendee_name = excluded.attendee_name, partstat = excluded.partstat,
      partstat_dtstamp = excluded.partstat_dtstamp, updated_at = now()
    where i.organizer_email is not distinct from excluded.organizer_email
      and (excluded.sequence, coalesce(excluded.dtstamp, '-infinity'::timestamptz))
        > (i.sequence, coalesce(i.dtstamp, '-infinity'::timestamptz));
    get diagnostics n = row_count;
    changed := changed + n;
  end loop;
  return changed;
end $$;
