-- Recurrence supports reviewing a relationship, never a personal memory on its own.
-- Keep the original lease, snapshot, suppression and source-withdrawal checks.
-- Existing memory decisions and pending legacy pairs remain intact.
CREATE OR REPLACE FUNCTION public.om_finish_recurring_context(p_user_id uuid, p_token uuid, p_snapshot jsonb, p_google jsonb, p_entities jsonb, p_failed boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
<<learning>>
declare j public.recurring_context_jobs; mode text; item jsonb; ref jsonb; src jsonb;
  sources jsonb; evidence jsonb; ids jsonb; quotes text; label text; kind text; identity text;
  dates date[]; scopes text[]; first_day date; last_day date; body text;
  reservation jsonb; proposal_id uuid; mutation_id text; link_id uuid; locale text;
  prior public.canonical_memory_entries;
  proposed integer:=0;
begin
  select * into j from recurring_context_jobs where user_id=p_user_id for update;
  if not found or j.token is distinct from p_token or j.lease_until<=now() then
    raise exception 'RECURRING_CONTEXT_STALE_LEASE';
  end if;
  select memory_auto_mode,locale_preference into mode,locale from workspace_settings where user_id=p_user_id for share;
  if mode is null or mode='off' then
    update recurring_context_jobs set token=null,lease_until=null,run_after=now()+interval '1 day' where user_id=p_user_id;
    return jsonb_build_object('skipped',true);
  end if;
  -- Lock all owning rows before comparison so source deletion/edit and memory
  -- corrections cannot commit between evidence verification and publication.
  begin
    perform 1 from manager_conversations c where c.user_id=p_user_id and exists(
      select 1 from jsonb_array_elements(p_snapshot->'sources') s where s->>'scope'='chat:'||c.id) for share nowait;
    perform 1 from manager_conversation_messages m where m.user_id=p_user_id and exists(
      select 1 from jsonb_array_elements(p_snapshot->'sources') s where s->>'id'='chat:'||m.id) for share nowait;
    perform 1 from workspace_calendar_items e where e.user_id=p_user_id and exists(
      select 1 from jsonb_array_elements(p_snapshot->'sources') s where s->>'id'='calendar:'||e.id) for share nowait;
    perform 1 from workspace_contacts where user_id=p_user_id for share nowait;
    perform 1 from canonical_memory_entries where user_id=p_user_id for share nowait;
  exception when lock_not_available then
    update recurring_context_jobs set token=null,lease_until=null,run_after=now()+interval '15 minutes',last_error='source_busy' where user_id=p_user_id;
    return jsonb_build_object('deferred',true);
  end;
  if p_failed or public.om_recurring_context_snapshot(p_user_id) is distinct from p_snapshot then
    update recurring_context_jobs set token=null,lease_until=null,
      run_after=now()+case when attempts>=3 then interval '1 day' else interval '15 minutes' end,
      last_error=case when p_failed then 'learning_failed' else 'source_changed' end where user_id=p_user_id;
    return jsonb_build_object('deferred',true);
  end if;
  if jsonb_typeof(p_entities)<>'array' or jsonb_array_length(p_entities)>8
    or jsonb_typeof(p_google)<>'array' or jsonb_array_length(p_google)>100 then
    raise exception 'RECURRING_CONTEXT_INVALID_RESULT';
  end if;
  sources:=p_snapshot->'sources'||p_google;
  if exists(select 1 from jsonb_array_elements(p_google) g where g->>'kind' is distinct from 'google'
    or g->>'id' not like 'google:%' or g->>'body' is null or length(g->>'body')>500) then
    raise exception 'RECURRING_CONTEXT_INVALID_EXTERNAL_SOURCE';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,141200));
  for item in select value from jsonb_array_elements(p_entities) loop
    label:=btrim(item->>'label');kind:=item->>'kind';
    if label is null or length(label) not between 2 and 120 or kind is null or kind not in ('person','organization','event')
      or jsonb_typeof(item->'evidence')<>'array' or jsonb_array_length(item->'evidence')>12 then
      raise exception 'RECURRING_CONTEXT_INVALID_ENTITY';
    end if;
    -- Ignore legacy workers' event selections. Scheduling alone proves no user fact.
    if kind='event' then continue; end if;
    identity:='recurring:'||kind||':'||public.om_suggestion_text(label);
    evidence:='[]';ids:='[]';dates:='{}';scopes:='{}';quotes:='';
    for ref in select value from jsonb_array_elements(item->'evidence') loop
      select value into src from jsonb_array_elements(sources) where value->>'id'=ref->>'sourceId';
      if src is null or ref->>'quote' is null or length(ref->>'quote') not between length(label) and 480
        or strpos(src->>'body',ref->>'quote')=0 or strpos(ref->>'quote',label)=0
        or (src->>'at')::timestamptz>now() then raise exception 'RECURRING_CONTEXT_INVALID_EVIDENCE'; end if;
      if ids ? (src->>'id') then continue; end if;
      ids:=ids||jsonb_build_array(src->>'id');
      dates:=array_append(dates,((src->>'at')::timestamptz at time zone 'UTC')::date);
      scopes:=array_append(scopes,src->>'scope');
      evidence:=evidence||jsonb_build_array(jsonb_build_object('sourceType',case when src->>'kind'='chat' then 'chat' else 'calendar' end,
        'sourceId',src->>'id','sourceLabel',src->>'body','sourceHash',src->>'hash','evidenceQuote',ref->>'quote','observedAt',src->>'at','verified',true));
      if length(quotes)<600 then quotes:=quotes||case when quotes='' then '' else E'\n' end||left(ref->>'quote',250); end if;
    end loop;
    select array_agg(distinct d order by d) into dates from unnest(dates) d;
    select array_agg(distinct s) into scopes from unnest(scopes) s;
    if coalesce(cardinality(dates),0)<2 or cardinality(scopes)<2 then continue; end if;
    first_day:=dates[1];last_day:=dates[cardinality(dates)];
    -- Re-evidence a system-withdrawn observation; owner edits and dismissals
    -- permanently fence automatic refresh, even when new sources appear.
    -- A reconciled memory keeps its identities in recurringIdentities; an owner
    -- decision there fences refresh too, ahead of a system-withdrawn row.
    select e.* into prior from canonical_memory_entries e where e.user_id=p_user_id
      and (e.normalized_key=identity or e.reconciliation->'recurringContext'->>'identity'=identity
        or e.reconciliation->'recurringIdentities' ? identity)
      order by coalesce((e.reconciliation->'recurringContext'->>'withdrawn')::boolean,false) limit 1;
    if found and (prior.status<>'archived' or not coalesce((prior.reconciliation->'recurringContext'->>'withdrawn')::boolean,false)
      or prior.revision<>coalesce((prior.reconciliation->'recurringContext'->>'generatedRevision')::integer,0)) then continue; end if;
    body:=format(case locale when 'ja' then '%s — %s日分の保存済みチャットまたはカレンダー予定に登場（%s〜%s）。予定は参加実績を意味しません。%s%s'
      when 'zh-CN' then '%s — 出现在%s个不同日期的已保存聊天或日历安排中（%s至%s）。日历安排不代表实际出席。%s%s'
      else '%s — mentioned in saved conversations or scheduled calendar entries on %s distinct dates (%s to %s). Calendar records establish scheduling, not attendance.%s%s' end,
      label,cardinality(dates),first_day,last_day,E'\n',quotes);
    -- Use the first verified source for the batch. Every excerpt is linked below.
    if exists(select 1 from workspace_contacts c where c.user_id=p_user_id
      and (public.om_suggestion_text(c.label)=public.om_suggestion_text(learning.label)
        or exists(select 1 from jsonb_each_text(c.localized_labels) a where public.om_suggestion_text(a.value)=public.om_suggestion_text(learning.label)))) then continue; end if;
    if public.om_memory_contact_is_owner(jsonb_build_object('label',label),public.om_memory_contact_owner(p_user_id)) then continue; end if;
    if exists(select 1 from workspace_proposal_batches b join pending_workspace_mutations m on m.proposal_batch_id=b.id and m.user_id=b.user_id
      where b.user_id=p_user_id and m.kind in ('create_contact','update_contact')
        and not (b.status='superseded' and b.reason='An underlying recurring-context source was changed or withdrawn.')
        and public.om_suggestion_text(coalesce(m.payload->'contact'->>'label',m.payload->'patch'->>'label'))=public.om_suggestion_text(learning.label)) then continue; end if;
    if exists(select 1 from approval_suppressions a where a.user_id=p_user_id and a.revoked_at is null
      and (a.identity_key=identity or position(public.om_suggestion_normalize(label) in public.om_suggestion_normalize(a.identity_key))>0)) then continue; end if;
    reservation:=public.om_reserve_suggestion(p_user_id,identity,'system',ids->>0,'Add relationship: '||label,
      jsonb_build_object('kind','create_contact','reason','Repeated independent mentions; review identity and relationship.',
        'evidence',(select jsonb_agg(value->>'evidenceQuote') from jsonb_array_elements(evidence)),
        'contact',jsonb_build_object('label',label,'entityType',kind,'kind','other','status','active','notes',body,'relationshipSummary',body)));
    proposal_id:=(reservation->>'proposalId')::uuid;mutation_id:=reservation->>'mutationId';
    update workspace_proposal_batches set summary=body,reason='Repeated independent mentions; review before saving.',topic_key=identity where id=proposal_id and user_id=p_user_id;
    for src in select value from jsonb_array_elements(evidence) loop
      insert into workspace_proposal_sources(user_id,proposal_batch_id,source_type,source_key,source_id,source_label)
      values(p_user_id,proposal_id,'system',src->>'sourceId',src->>'sourceId',(src->>'observedAt')||' — '||left(src->>'sourceLabel',120))
      on conflict(user_id,proposal_batch_id,source_type,source_key) do update set source_label=excluded.source_label returning id into link_id;
      insert into workspace_proposal_field_evidence(user_id,proposal_batch_id,mutation_id,source_link_id,field_path,evidence_excerpt,evidence_value)
      values(p_user_id,proposal_id,mutation_id,link_id,'contact.label',src->>'evidenceQuote',to_jsonb(label));
    end loop;
    proposed:=proposed+1;
  end loop;
  update recurring_context_jobs set token=null,lease_until=null,attempts=0,last_error=null,
    last_input=jsonb_build_object('snapshotHash',md5(p_snapshot::text),
      'googleHash',md5(coalesce((select string_agg(g->>'hash',':' order by g->>'hash') from jsonb_array_elements(p_google) g),''))),run_after=now()+interval '1 day'
    where user_id=p_user_id;
  return jsonb_build_object('memories',0,'proposals',proposed);
end
$$;
