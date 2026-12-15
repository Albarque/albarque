-- Updates read mail from the mailboxes connected in Albarque (hosted-leftovers
-- audit). Two functions that gather mail for Updates and its evidence required a
-- configured row in email_connectors, the hosted service's legacy connector
-- table, which the desktop app never fills: every mailbox is in email_accounts.
-- So no email ever became an Update. A connected email_accounts row now counts
-- too (the next condition still requires it to be enabled and connected, and to
-- allow AI for automatic work). The person's own addresses for contact
-- suggestions also include their connected mailboxes.

CREATE OR REPLACE FUNCTION public.om_search_email_evidence(p_user_id uuid, p_terms text[], p_ids uuid[] DEFAULT '{}'::uuid[], p_threads text[] DEFAULT '{}'::text[], p_limit integer DEFAULT 100, p_automatic boolean DEFAULT false, p_multi_account boolean DEFAULT false) RETURNS SETOF jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
 with terms as (select lower(left(btrim(t),100)) t from unnest(p_terms[1:8]) t where length(btrim(t)) between 2 and 100),
 candidates as (
 select e.*,a.automation_revision account_revision,
 (case when e.id=any(p_ids[1:30]) then 100 else 0 end + case when e.gmail_thread_id=any(p_threads[1:24]) then 30 else 0 end +
 (select count(*) from terms where case when length(t)=2 and t~'^[a-z]+$' then lower(coalesce(e.subject,'')||' '||coalesce(e.text_body,'')) ~ ('\m'||t||'\M') else position(t in lower(coalesce(e.subject,'')||' '||coalesce(e.text_body,'')))>0 end)) score
 from public.email_messages e
 left join public.email_accounts a on a.user_id=e.user_id and (a.id=e.account_id or (e.account_id is null and a.provider=e.provider::text and a.legacy_connector_id is not null))
 where e.user_id=p_user_id and e.direction in ('incoming','outgoing') and e.triage_disposition is distinct from 'system_hidden' and public.om_updates_mailbox_eligible(e)
 -- A mailbox connected in Albarque (email_accounts) counts, not only the hosted service's legacy connector.
 and ((p_multi_account and a.id is not null) or exists(select 1 from public.email_connectors c join public.connectors permissions on permissions.user_id=c.user_id and permissions.kind::text=c.provider::text
 where c.user_id=e.user_id and c.provider::text=e.provider::text and c.status='configured' and permissions.enabled_permissions @> array['email_summary']::text[]))
 and ((not p_multi_account and a.id is null) or (a.enabled and a.status='connected' and (not p_automatic or a.ai_enabled)))
 )
 select jsonb_build_object('id',id,'sender',coalesce(sender,''),'subject',coalesce(subject,''),'text_body',left(coalesce(nullif(text_body,''),html_body,''),12000),'received_at',received_at,'processed_at',processed_at,'direction',direction,
 'recipients',recipients,'cc',cc,'gmail_thread_id',gmail_thread_id,'in_reply_to',in_reply_to,'message_id',message_id,'references_header',references_header,
 'source_version',(select public.om_proactive_version(original) from public.email_messages original where original.id=candidates.id and original.user_id=p_user_id),'account_revision',account_revision,'truncated',length(coalesce(nullif(text_body,''),html_body,''))>12000,'score',score)
 from candidates where score>0 order by score desc,received_at desc,id limit least(greatest(p_limit,1),100)
$_$;

CREATE OR REPLACE FUNCTION public.om_updates_email_rows(p_user uuid, p_automatic boolean DEFAULT false, p_multi boolean DEFAULT false, p_ids uuid[] DEFAULT NULL::uuid[], p_threads jsonb DEFAULT NULL::jsonb) RETURNS TABLE(id uuid, account_key text, thread_key text, direction text, received_at timestamp with time zone, processed_at timestamp with time zone, search_text text, body jsonb)
    LANGUAGE sql STABLE
    AS $$
 select e.id,k.account_key,k.thread_key,e.direction::text,e.received_at,e.processed_at,coalesce(e.subject,'')||' '||coalesce(e.text_body,''),
 jsonb_build_object('id',e.id,'account_id',e.account_id,'account_key',k.account_key,'thread_key',k.thread_key,'sender',coalesce(e.sender,''),'subject',coalesce(e.subject,''),'text_body',left(coalesce(nullif(e.text_body,''),e.html_body,''),12000),'received_at',e.received_at,'processed_at',e.processed_at,'direction',e.direction,'recipients',e.recipients,'cc',e.cc,'gmail_thread_id',e.gmail_thread_id,'in_reply_to',e.in_reply_to,'message_id',e.message_id,'references_header',e.references_header,'source_version',public.om_proactive_version(e),'account_revision',a.automation_revision,'truncated',length(coalesce(nullif(e.text_body,''),e.html_body,''))>12000)
 from public.email_messages e
 left join public.email_accounts a on a.user_id=e.user_id and (a.id=e.account_id or(e.account_id is null and a.provider=e.provider::text and a.legacy_connector_id is not null))
 cross join lateral(select coalesce(a.id::text,e.account_id::text,'legacy:'||e.provider::text) account_key,public.om_updates_email_thread_key(e) thread_key) k
 where e.user_id=p_user and e.direction in('incoming','outgoing') and e.triage_disposition is distinct from 'system_hidden' and public.om_updates_mailbox_eligible(e)
 -- A mailbox connected in Albarque (email_accounts) counts, not only the hosted service's legacy connector.
 and ((p_multi and a.id is not null) or exists(select 1 from public.email_connectors c join public.connectors permissions on permissions.user_id=c.user_id and permissions.kind::text=c.provider::text where c.user_id=e.user_id and c.provider::text=e.provider::text and c.status='configured' and permissions.enabled_permissions @> array['email_summary']::text[]))
 and((not p_multi and a.id is null) or(a.enabled and a.status='connected' and(not p_automatic or a.ai_enabled)))
 and((p_ids is null and p_threads is null) or e.id=any(p_ids) or exists(select 1 from jsonb_array_elements(p_threads) t where t->>'accountKey'=k.account_key and t->>'threadKey'=k.thread_key))
$$;

CREATE OR REPLACE FUNCTION public.om_memory_contact_owner(p_user_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
 with addresses as (
  select public.om_contact_mailbox(email) as email from auth.users where id=p_user_id
  union select public.om_contact_mailbox(from_email) from public.email_connectors where user_id=p_user_id and status='configured'
  union select public.om_contact_mailbox(oauth_granted_email) from public.email_connectors where user_id=p_user_id and status='configured'
  -- The person's own mailboxes connected in Albarque, so they are never suggested as a contact.
  union select public.om_contact_mailbox(email) from public.email_accounts where user_id=p_user_id
 ), names as (
  select display_name as name from public.profiles where user_id=p_user_id
  union select raw_user_meta_data->>'full_name' from auth.users where id=p_user_id
  union select raw_user_meta_data->>'name' from auth.users where id=p_user_id
  union select public.om_contact_signature(text_body) from (
   select text_body from public.email_messages where user_id=p_user_id and direction='outgoing'
    and public.om_contact_mailbox(sender) in(select email from addresses) order by received_at desc limit 1000
  ) sent
 ) select jsonb_build_object('emails',(select coalesce(jsonb_agg(email),'[]') from addresses where email is not null),
 'names',(select coalesce(jsonb_agg(name),'[]') from names where length(trim(name)) between 2 and 240));
$$;
