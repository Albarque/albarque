-- Keep the owner-scoped status active until the initial Gmail import and recent sort can finish.
CREATE OR REPLACE FUNCTION public.om_email_recent_triage_status(p_user uuid, p_account uuid, p_cancel boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare r public.email_recent_triage_requests; a public.email_accounts; open_jobs integer; sorted integer;
begin
 if p_cancel then
  update public.email_recent_triage_requests set cancelled_at=coalesce(cancelled_at,now())
  where user_id=p_user and account_id=p_account and cancelled_at is null and created_at>now()-interval '24 hours';
 end if;
 select * into r from public.email_recent_triage_requests where user_id=p_user and account_id=p_account
 order by created_at desc limit 1;
 if not found then return null; end if;
 select * into a from public.email_accounts where id=r.account_id and user_id=r.user_id;
 select count(*) filter(where exists(select 1 from public.email_triage_jobs j where j.message_id=i.message_id and j.status in ('pending','running'))),
  count(*) filter(where coalesce(m.llm_called,false))
 into open_jobs,sorted
 from public.email_recent_triage_items i join public.email_messages m on m.id=i.message_id
 where i.request_id=r.id;
 return jsonb_build_object('id',r.id,'days',r.days,'from',r.window_start,'through',r.window_end,
  'createdAt',r.created_at,'expiresAt',r.expires_at,'queued',r.queued_count,'sorted',sorted,'remaining',open_jobs,
  'limited',r.queued_count>=r.max_messages,
  'status',case when r.cancelled_at is not null then 'cancelled'
   when not public.om_recent_triage_authorized(r) then 'paused'
   -- A successful pass may only have imported one page. Gmail's all-mail cursor
   -- carries a history ID once the initial listing has been fully committed.
   when r.expires_at>now() and r.queued_count<r.max_messages and a.transport='gmail_api'
    and not exists(select 1 from public.email_account_folders f
      where f.account_id=a.id and f.user_id=r.user_id and f.provider_id='all'
       and jsonb_typeof(f.cursor->'historyId')='string' and f.cursor->>'historyId'<>'') then 'importing'
   when open_jobs>0 then 'sorting'
   -- Messages can arrive after the last scan, or wait behind normal inbound jobs.
   -- Keep polling while discovery can still admit unreviewed mail in this window.
   when r.expires_at>now() and r.queued_count<r.max_messages and (
    r.last_scan_at is null or exists(select 1 from public.email_messages m
     where m.user_id=r.user_id
      and (m.account_id=a.id or (m.account_id is null and a.legacy_connector_id is not null and m.provider::text=a.provider::text))
      and m.direction='incoming' and m.received_at>=r.window_start and m.received_at<r.window_end
      and coalesce(m.triage_disposition,'inbox')<>'system_hidden'
      and not (coalesce(m.triage_user_locked_fields,'{}'::text[]) && array['queue','disposition']::text[])
      and not coalesce(m.llm_called,false)
      and not exists(select 1 from public.email_recent_triage_items i where i.message_id=m.id)
    )) then 'sorting'
   else 'done' end);
end $$;
