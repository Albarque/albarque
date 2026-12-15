CREATE OR REPLACE FUNCTION public.om_finish_connected_update(p_id uuid, p_token uuid, p_assessment jsonb, p_sources jsonb, p_shadow boolean, p_multi boolean DEFAULT false) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare c public.manager_update_candidates;src jsonb;current_src jsonb;s public.manager_proactive_settings;
    specialized_keys text[] := array['situationKey','calendarComparison','comparisonSources','fingerprint',
                                      'scheduleRisk','scheduleKey','scheduleFingerprint','scheduleRisks','scheduleSources'];
    stored_sources jsonb; stored_change_key text; situation_key text;
begin
 select * into c from public.manager_update_candidates where id=p_id for update;
 if c.id is null or c.status<>'running' or c.lease_token is distinct from p_token or c.lease_expires_at<=now() then return 'lost_claim';end if;
 select * into s from public.manager_proactive_settings where user_id=c.user_id for update;
 if s.paused or not(s.connected_preferences->'sources' ? c.source_type) then return 'paused';end if;
 -- The locked candidate, not the submitted assessment, identifies the specialized situation.
 if c.temporal_key like 'consistency:v1:%' then
  stored_sources:=c.assessment->'comparisonSources';
  stored_change_key:=c.assessment->>'fingerprint';
  if c.source_type<>'calendar' or jsonb_typeof(c.assessment->'calendarComparison') is distinct from 'object'
    or c.assessment#>>'{calendarComparison,key}' is distinct from c.assessment->>'situationKey' then
   raise exception 'UPDATE_INVALID_SITUATION';
  end if;
 elsif c.temporal_key like 'schedule:v1:%' then
  stored_sources:=c.assessment->'scheduleSources';
  stored_change_key:=c.assessment->>'scheduleFingerprint';
  if c.source_type not in ('calendar','email') or c.assessment->'scheduleRisk' is distinct from 'true'::jsonb then
   raise exception 'UPDATE_INVALID_SITUATION';
  end if;
 end if;
 if c.temporal_key like 'consistency:v1:%' or c.temporal_key like 'schedule:v1:%' then
  situation_key:=nullif(c.assessment->>'situationKey','');
  if situation_key is null or length(situation_key)>3000 or nullif(stored_change_key,'') is null or
     p_assessment->>'decision' is distinct from 'surface' or
     p_assessment#>>'{importance,situationKey}' is distinct from situation_key or
     p_assessment#>>'{importance,changeKey}' is distinct from stored_change_key or
     jsonb_typeof(stored_sources) is distinct from 'array' or p_sources is distinct from stored_sources then
   raise exception 'UPDATE_INVALID_SITUATION';
  end if;
  if c.temporal_key like 'consistency:v1:%' then
   if jsonb_typeof(c.assessment#>'{calendarComparison,events}') is distinct from 'array' then
    raise exception 'UPDATE_INVALID_SITUATION';
   end if;
   if exists(
    select 1 from jsonb_array_elements(stored_sources) ref
    where ref->>'type' is distinct from 'calendar' or not exists(
     select 1 from jsonb_array_elements(c.assessment#>'{calendarComparison,events}') event
     where event->>'id'=ref->>'id' and event->>'version'=ref->>'version')
   ) or exists(
    select 1 from jsonb_array_elements(c.assessment#>'{calendarComparison,events}') event
    where not exists(select 1 from jsonb_array_elements(stored_sources) ref
     where ref->>'id'=event->>'id' and ref->>'version'=event->>'version')
   ) then raise exception 'UPDATE_INVALID_SITUATION';end if;
  end if;
  p_assessment:=(p_assessment - specialized_keys - 'emailEvidence') ||
   (select jsonb_object_agg(key,value) from jsonb_each(c.assessment) where key=any(specialized_keys) or key='emailEvidence');
 elsif p_assessment ?| specialized_keys then
  raise exception 'UPDATE_INVALID_SITUATION';
 end if;
 if jsonb_array_length(p_sources)>12 or octet_length(p_sources::text)>48000 then raise exception 'UPDATE_PACKET_TOO_LARGE';end if;
 for src in select value from jsonb_array_elements(p_sources) loop
  if not(s.connected_preferences->'sources' ? (src->>'type')) then raise exception 'UPDATE_SOURCE_DISABLED';end if;
  current_src:=public.om_connected_update_source(c.user_id,src->>'type',src->>'id',p_multi);
  if current_src is null or current_src->>'version' is distinct from src->>'version' then raise exception 'UPDATE_SOURCE_CHANGED';end if;
 end loop;
 if not exists(select 1 from jsonb_array_elements(p_sources) x where x->>'type'=c.source_type and x->>'id'=c.source_id and x->>'version'=c.version) then raise exception 'UPDATE_TRIGGER_MISSING';end if;
 if p_assessment ? 'emailEvidence' and not public.om_updates_email_evidence_current(c.user_id,p_assessment->'emailEvidence',true,p_multi) then raise exception 'UPDATES_EVIDENCE_CHANGED';end if;
 -- Keys are assigned from owned source/thread identity and exact evidence by the application.
 if p_assessment->>'decision'='surface' and p_assessment ? 'importance' then
  if exists(select 1 from public.manager_update_findings f where f.user_id=c.user_id and f.shadow=p_shadow
    and f.assessment#>>'{importance,situationKey}'=p_assessment#>>'{importance,situationKey}'
    and (f.dismissal_reason='manual' or
      (f.delivered_message_id is not null and f.assessment#>>'{importance,changeKey}'=p_assessment#>>'{importance,changeKey}'
       and (coalesce((f.assessment->>'urgent')::boolean,false) or not coalesce((p_assessment->>'urgent')::boolean,false))))) then
   update public.manager_update_candidates set status='succeeded',assessment=p_assessment,lease_token=null,lease_expires_at=null where id=c.id;
   return 'unchanged';
  end if;
  -- Coalesce pending revisions into the original briefing slot without creating an extra item.
  if exists(select 1 from public.manager_update_findings f where f.user_id=c.user_id and f.shadow=p_shadow
    and f.delivered_message_id is null and f.dismissed_at is null
    and f.assessment#>>'{importance,situationKey}'=p_assessment#>>'{importance,situationKey}') then
   update public.manager_update_findings f set candidate_id=c.id,assessment=p_assessment,sources=p_sources,
    publish_after=case when coalesce((p_assessment->>'urgent')::boolean,false) then now() else f.publish_after end
   where f.id=(select prior.id from public.manager_update_findings prior where prior.user_id=c.user_id
    and prior.shadow=p_shadow and prior.delivered_message_id is null and prior.dismissed_at is null
    and prior.assessment#>>'{importance,situationKey}'=p_assessment#>>'{importance,situationKey}' order by prior.created_at desc limit 1);
   update public.manager_update_candidates set status='succeeded',assessment=p_assessment,lease_token=null,lease_expires_at=null where id=c.id;
   return 'coalesced';
  end if;
 end if;
 if situation_key is not null then
  if exists(select 1 from public.manager_update_findings f where f.user_id=c.user_id and f.shadow=p_shadow
    and f.assessment->>'situationKey'=situation_key and f.dismissal_reason='manual') then
   update public.manager_update_candidates set status='succeeded',assessment=p_assessment,lease_token=null,lease_expires_at=null where id=c.id;
   return 'dismissed';
  end if;
  if exists(select 1 from public.manager_update_findings f where f.user_id=c.user_id and f.shadow=p_shadow
    and f.assessment->>'situationKey'=situation_key) then
   update public.manager_update_findings f set assessment=p_assessment,sources=p_sources,dismissed_at=null,dismissal_reason=null
    where f.id=(select existing.id from public.manager_update_findings existing where existing.user_id=c.user_id and existing.shadow=p_shadow
      and existing.assessment->>'situationKey'=situation_key order by existing.created_at desc,existing.id limit 1);
   update public.manager_conversation_messages m set body=(p_assessment->>'summary')||E'\n\n'||(p_assessment->>'nextStep'),
    metadata=jsonb_set(coalesce(m.metadata,'{}'::jsonb),'{updateFinding}',jsonb_build_object('id',f.id,'summary',p_assessment->>'summary',
      'importance',p_assessment->'importance','significance',p_assessment->>'significance','nextStep',p_assessment->>'nextStep','urgent',p_assessment->'urgent','sources',p_sources,
      'calendarComparison',p_assessment->'calendarComparison','scheduleRisks',p_assessment->'scheduleRisks'))
    from public.manager_update_findings f where f.user_id=c.user_id and f.shadow=p_shadow and f.assessment->>'situationKey'=situation_key
      and m.id=f.delivered_message_id and m.user_id=c.user_id;
   update public.manager_update_candidates set status='succeeded',assessment=p_assessment,lease_token=null,lease_expires_at=null where id=c.id;
   return 'updated';
  end if;
  insert into public.manager_update_findings(user_id,candidate_id,assessment,sources,shadow,publish_after)
   values(c.user_id,c.id,p_assessment,p_sources,p_shadow,greatest(now(),c.created_at+interval '5 minutes')) on conflict do nothing;
  update public.manager_update_candidates set status='succeeded',assessment=p_assessment,lease_token=null,lease_expires_at=null where id=c.id;
  return 'saved';
 end if;
 if p_assessment->>'decision'='surface' and exists(
  select 1 from public.manager_update_findings f join public.manager_update_candidates old on old.id=f.candidate_id
  where f.user_id=c.user_id and old.source_type=c.source_type and old.source_id=c.source_id and f.shadow=p_shadow
  and f.dismissed_at is null and f.assessment->'urgent' is not distinct from p_assessment->'urgent' and f.assessment->>'summary'=p_assessment->>'summary' and f.assessment->>'nextStep'=p_assessment->>'nextStep'
 ) then
  update public.manager_update_candidates set status='succeeded',assessment=p_assessment,lease_token=null,lease_expires_at=null where id=c.id;
  return 'unchanged';
 end if;
 if p_assessment->>'decision'='surface' then
  -- A dismissed situation remains dismissed across source revisions.
  if not exists(select 1 from public.manager_update_findings f join public.manager_update_candidates old on old.id=f.candidate_id
   where f.user_id=c.user_id and f.dismissal_reason='manual' and f.shadow=p_shadow and old.source_type=c.source_type and old.source_id=c.source_id) then
   insert into public.manager_update_findings(user_id,candidate_id,assessment,sources,shadow,publish_after)
   values(c.user_id,c.id,p_assessment,p_sources,p_shadow,case when coalesce((p_assessment->>'urgent')::boolean,false) then now() else greatest(now(),c.created_at+interval '5 minutes') end) on conflict do nothing;
  end if;
 end if;
 if p_assessment->>'decision'='resolved' or p_assessment->>'decision'='surface' then
  update public.manager_update_findings f set dismissed_at=now(),dismissal_reason=case when p_assessment->>'decision'='resolved' then 'resolved' else 'superseded' end
  from public.manager_update_candidates old where old.id=f.candidate_id and f.user_id=c.user_id and old.source_type=c.source_type and old.source_id=c.source_id and old.id<>c.id and f.dismissed_at is null and f.shadow=p_shadow;
 end if;
 update public.manager_update_candidates set status='succeeded',assessment=p_assessment,lease_token=null,lease_expires_at=null where id=c.id;
 return 'saved';
end $$;
