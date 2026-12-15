-- Check access on the findings the publisher locks, in both worker modes.
create function public.om_publish_connected_updates_batch(p_multi boolean, p_limit integer, p_runtime_available boolean) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare f public.manager_update_findings;s public.manager_proactive_settings;src jsonb;fresh jsonb;valid boolean;mid uuid;n integer:=0;
 w public.workspace_settings;
 trial_usage jsonb;
 local_user_id text := current_setting('albarque.local_user_id', true);
begin
 if not pg_try_advisory_xact_lock(hashtextextended('openmanager.connected-publication',0)) then return 0; end if;
 for f in select q.* from public.manager_update_findings q
 join public.manager_proactive_settings owner on owner.user_id=q.user_id
 where not owner.paused and not q.shadow and q.delivered_message_id is null and q.dismissed_at is null and q.publish_after<=now()
 order by q.publish_after,q.id limit least(200,greatest(0,coalesce(p_limit,0))) for update of q skip locked loop
  select * into s from public.manager_proactive_settings where user_id=f.user_id for update;
  if s.paused then continue;end if;
  valid:=true;
  if f.user_id::text is distinct from local_user_id then
   -- Hold the entitlement row through publication so a concurrent access change
   -- is ordered before the check or after the message and notification writes.
   select * into w from public.workspace_settings where user_id=f.user_id for share;
   valid:=found and public.om_ai_permitted(f.user_id) and w.ai_access_started_at<=f.created_at;
   if valid and w.email_matching_status='trial' and w.email_entitlement_source='temporary_trial' then
    trial_usage:=public.om_ai_trial_usage(f.user_id);
    valid:=not coalesce((trial_usage->>'tokensUsed')::numeric >= (trial_usage->>'tokenCap')::numeric,false);
   end if;
  end if;
  if not valid or not p_runtime_available or (f.assessment->'scheduleRisk'='true'::jsonb and exists(
    select 1 from jsonb_array_elements(case when jsonb_typeof(f.assessment->'scheduleRisks')='array'
     then f.assessment->'scheduleRisks' else '[]'::jsonb end) risk
    where case when jsonb_typeof(risk#>'{second,endsAt}')='string'
      and pg_input_is_valid(risk#>>'{second,endsAt}','timestamp with time zone')
     then (risk#>>'{second,endsAt}')::timestamptz<=now() else false end
   )) then
   update public.manager_update_findings set dismissed_at=now(),dismissal_reason='stale' where id=f.id;
   continue;
  end if;
  for src in select value from jsonb_array_elements(f.sources) loop
   fresh:=public.om_connected_update_source(f.user_id,src->>'type',src->>'id',p_multi);
   if fresh is null or fresh->>'version' is distinct from src->>'version' or not(s.connected_preferences->'sources' ? (src->>'type')) then valid:=false;end if;
  end loop;
  if f.assessment ? 'emailEvidence' and not public.om_updates_email_evidence_current(f.user_id,f.assessment->'emailEvidence',true,p_multi) then valid:=false;end if;
  if not valid then update public.manager_update_findings set dismissed_at=now(),dismissal_reason='stale' where id=f.id;continue;end if;
  mid:=gen_random_uuid();
  insert into public.manager_conversation_messages(id,user_id,conversation_id,role,body,metadata)
   values(mid,f.user_id,s.conversation_id,'assistant',(f.assessment->>'summary')||E'\n\n'||(f.assessment->>'nextStep'),
    jsonb_build_object('updateFinding',jsonb_build_object('id',f.id,'summary',f.assessment->>'summary','nextStep',f.assessment->>'nextStep','importance',f.assessment->'importance','significance',f.assessment->>'significance','urgent',f.assessment->'urgent','sources',f.sources,'relatedLinks',coalesce(f.assessment->'relatedLinks','[]'::jsonb),'calendarComparison',f.assessment->'calendarComparison','scheduleRisks',f.assessment->'scheduleRisks')));
  update public.manager_update_findings set delivered_message_id=mid where id=f.id;
  update public.manager_conversations set updated_at=now() where id=s.conversation_id and user_id=f.user_id;
  insert into public.manager_update_notifications(user_id,device_id,message_id,urgent)
   select f.user_id,d.id,mid,coalesce((f.assessment->>'urgent')::boolean,false) from public.manager_update_devices d
   where d.user_id=f.user_id and d.active and s.connected_preferences->>'notifications'<>'off'
    and(s.connected_preferences->>'notifications'='all' or coalesce((f.assessment->>'urgent')::boolean,false))
    -- The settings row lock serializes concurrent publishers for this owner.
    and(coalesce((f.assessment->>'urgent')::boolean,false) or not(f.assessment ? 'importance') or not exists(
     select 1 from public.manager_update_notifications n join public.manager_conversation_messages m on m.id=n.message_id and m.user_id=n.user_id
     where n.user_id=f.user_id and n.device_id=d.id and not n.urgent
      and jsonb_typeof(m.metadata#>'{updateFinding,importance}')='object'
      and (m.created_at at time zone s.time_zone)::date=(now() at time zone s.time_zone)::date
    )) on conflict do nothing;
  n:=n+1;
 end loop;return n;
end $$;

revoke all on function public.om_publish_connected_updates_batch(boolean, integer, boolean) from public, anon, authenticated, service_role;

create or replace function public.om_publish_connected_updates(p_multi boolean default false)
returns integer language sql security definer set search_path to 'public' as $$
 -- Combined publication needs no inference.
 select public.om_publish_connected_updates_batch(p_multi,20,true)
$$;

create or replace function public.om_publish_due_connected_updates(p_multi boolean, p_runtime_available boolean)
returns integer language sql security definer set search_path to 'public' as $$
 select public.om_publish_connected_updates_batch(p_multi,200,p_runtime_available)
$$;

drop function public.om_publish_connected_updates_batch(boolean, integer, boolean, boolean);
