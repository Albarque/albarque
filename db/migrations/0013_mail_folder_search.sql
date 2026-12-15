-- Inbox search can be limited to one of the provider's own folders (IMAP and Outlook)
-- or Gmail labels: spec key "folder" holds an email_account_folders id. Gmail labels
-- are stored as folders with role 'label' and matched through the message's labels.

CREATE OR REPLACE FUNCTION public.om_conversation_message_matches(m public.email_messages, p_spec jsonb) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
 select
 (coalesce(p_spec->>'from','')='' or strpos(lower(m.sender),lower(p_spec->>'from'))>0 or strpos(lower(coalesce(m.normalized_from_email,'')),lower(p_spec->>'from'))>0)
 and (coalesce(p_spec->>'subject','')='' or strpos(lower(m.subject),lower(p_spec->>'subject'))>0)
 and (p_spec->>'after' is null or m.received_at>=(p_spec->>'after')::timestamptz)
 and (p_spec->>'before' is null or m.received_at<(p_spec->>'before')::timestamptz)
 and (coalesce(p_spec->>'text','')='' or strpos(lower(concat_ws(' ',m.sender,m.normalized_from_email,m.subject,m.card_preview,m.text_body,m.html_body)),lower(p_spec->>'text'))>0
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
 and (coalesce(p_spec->>'text','')='' or strpos(lower(concat_ws(' ',m.sender,m.normalized_from_email,m.subject,m.card_preview,m.text_body,m.html_body)),lower(p_spec->>'text'))>0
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
