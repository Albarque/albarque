-- Search reads one stored, lower-cased text per message (sender, subject, preview, plain text and
-- the HTML with its tags removed) instead of lower-casing every message's whole HTML on every
-- search. It lives in its own table so ordinary message reads don't carry it, and a trigger keeps
-- it current. Mailbox copies get indexes for the lookups by message (folder views, mailbox
-- actions) and by provider id (sync).
create table if not exists public.email_message_search (
  message_id uuid primary key references public.email_messages(id) on delete cascade,
  user_id uuid not null,
  body text not null
);
alter table public.email_message_search enable row level security;

create or replace function public.om_email_search_body(m public.email_messages) returns text
  language sql immutable
  as $$
 select lower(left(regexp_replace(
   coalesce(m.sender, '') || ' ' || coalesce(m.normalized_from_email, '') || ' ' || coalesce(m.subject, '') || ' ' ||
   coalesce(m.card_preview, '') || ' ' || coalesce(m.text_body, '') || ' ' ||
   regexp_replace(coalesce(m.html_body, ''), '<[^>]*>', ' ', 'g'),
   '\s+', ' ', 'g'),
   400000))
$$;

create or replace function public.om_email_message_search_sync() returns trigger
  language plpgsql security definer
  set search_path to 'public'
  as $$
begin
  insert into public.email_message_search(message_id, user_id, body)
  values (new.id, new.user_id, public.om_email_search_body(new))
  on conflict (message_id) do update set body = excluded.body, user_id = excluded.user_id;
  return new;
end $$;

drop trigger if exists email_message_search_sync on public.email_messages;
create trigger email_message_search_sync
  after insert or update of sender, normalized_from_email, subject, card_preview, text_body, html_body
  on public.email_messages
  for each row execute function public.om_email_message_search_sync();

insert into public.email_message_search(message_id, user_id, body)
select m.id, m.user_id, public.om_email_search_body(m) from public.email_messages m
on conflict (message_id) do nothing;

create index if not exists email_provider_messages_message on public.email_provider_messages (user_id, message_id);
create index if not exists email_provider_messages_provider_id on public.email_provider_messages (account_id, provider_id);
create index if not exists email_mailbox_actions_message on public.email_mailbox_actions (message_id);

CREATE OR REPLACE FUNCTION public.om_conversation_message_matches(m public.email_messages, p_spec jsonb) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
 select
 (coalesce(p_spec->>'from','')='' or strpos(lower(m.sender),lower(p_spec->>'from'))>0 or strpos(lower(coalesce(m.normalized_from_email,'')),lower(p_spec->>'from'))>0)
 and (coalesce(p_spec->>'subject','')='' or strpos(lower(m.subject),lower(p_spec->>'subject'))>0)
 and (p_spec->>'after' is null or m.received_at>=(p_spec->>'after')::timestamptz)
 and (p_spec->>'before' is null or m.received_at<(p_spec->>'before')::timestamptz)
 and (coalesce(p_spec->>'text','')='' or coalesce((select strpos(s.body,lower(p_spec->>'text'))>0 from public.email_message_search s where s.message_id=m.id),strpos(lower(concat_ws(' ',m.sender,m.normalized_from_email,m.subject,m.card_preview,m.text_body,m.html_body)),lower(p_spec->>'text'))>0)
  or exists(select 1 from jsonb_array_elements(case when jsonb_typeof(m.attachment_summaries)='array' then m.attachment_summaries else '[]'::jsonb end) a where strpos(lower(coalesce(a->>'filename','')),lower(p_spec->>'text'))>0)
  or exists(select 1 from public.email_attachments a where a.user_id=m.user_id and a.message_id=m.id and strpos(lower(a.filename),lower(p_spec->>'text'))>0))
 and (not(coalesce((p_spec->>'hasAttachment')::boolean,false) or coalesce(p_spec->>'filename','')<>'' or coalesce(p_spec->>'fileType','all')<>'all')
  or exists(select 1 from jsonb_array_elements(case when jsonb_typeof(m.attachment_summaries)='array' then m.attachment_summaries else '[]'::jsonb end) a where public.om_conversation_attachment_matches(a->>'filename',a->>'contentType',p_spec))
  or exists(select 1 from public.email_attachments a where a.user_id=m.user_id and a.message_id=m.id and public.om_conversation_attachment_matches(a.filename,a.content_type,p_spec)))
 and (coalesce(p_spec->>'folder','')='' or exists(
  select 1 from public.email_account_folders f
  join public.email_provider_messages pm on pm.user_id=f.user_id and pm.account_id=f.account_id
  where f.user_id=m.user_id and f.id::text=p_spec->>'folder' and pm.message_id=m.id and not pm.removed
   and case when f.role='label' then coalesce(pm.flags ? f.provider_id,false) else pm.folder_id=f.id end))
$$;

CREATE OR REPLACE FUNCTION public.om_email_matches_search(m public.email_messages, p_spec jsonb) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
 select
 (coalesce(p_spec->>'from','')='' or strpos(lower(m.sender),lower(p_spec->>'from'))>0 or strpos(lower(coalesce(m.normalized_from_email,'')),lower(p_spec->>'from'))>0)
 and (coalesce(p_spec->>'subject','')='' or strpos(lower(m.subject),lower(p_spec->>'subject'))>0)
 and (p_spec->>'after' is null or m.received_at>=(p_spec->>'after')::timestamptz)
 and (p_spec->>'before' is null or m.received_at<(p_spec->>'before')::timestamptz)
 and (coalesce(p_spec->>'text','')='' or coalesce((select strpos(s.body,lower(p_spec->>'text'))>0 from public.email_message_search s where s.message_id=m.id),strpos(lower(concat_ws(' ',m.sender,m.normalized_from_email,m.subject,m.card_preview,m.text_body,m.html_body)),lower(p_spec->>'text'))>0)
  or exists(select 1 from jsonb_array_elements(case when jsonb_typeof(m.attachment_summaries)='array' then m.attachment_summaries else '[]'::jsonb end) a where strpos(lower(coalesce(a->>'filename','')),lower(p_spec->>'text'))>0)
  or exists(select 1 from public.email_attachments a where a.user_id=m.user_id and a.message_id=m.id and strpos(lower(a.filename),lower(p_spec->>'text'))>0))
 and (not(coalesce((p_spec->>'hasAttachment')::boolean,false) or coalesce(p_spec->>'filename','')<>'' or coalesce(p_spec->>'fileType','all')<>'all')
  or exists(select 1 from jsonb_array_elements(case when jsonb_typeof(m.attachment_summaries)='array' then m.attachment_summaries else '[]'::jsonb end) a where public.om_email_attachment_matches(a->>'filename',a->>'contentType',p_spec))
  or exists(select 1 from public.email_attachments a where a.user_id=m.user_id and a.message_id=m.id and public.om_email_attachment_matches(a.filename,a.content_type,p_spec)))
 and (coalesce(p_spec->>'folder','')='' or exists(
  select 1 from public.email_account_folders f
  join public.email_provider_messages pm on pm.user_id=f.user_id and pm.account_id=f.account_id
  where f.user_id=m.user_id and f.id::text=p_spec->>'folder' and pm.message_id=m.id and not pm.removed
   and case when f.role='label' then coalesce(pm.flags ? f.provider_id,false) else pm.folder_id=f.id end))
$$;
