-- Recurring-context learning (om_finish_recurring_context) offers a person or
-- organization twice: a memory suggestion under Knowledge > Memory and a
-- Relationship suggestion, both carrying the same identity key. Deciding one
-- now settles the other, so the owner answers once and the same text is never
-- saved in both places.
--
-- Memory remembered or not saved -> the open Relationship suggestion closes.
-- Relationship card approved     -> the memory suggestion is archived; the card holds it.
-- Relationship card dismissed    -> the memory suggestion is dropped.
--
-- A Relationship suggestion the owner already edited is left open, as the
-- source-withdrawal triggers do. The archived memory keeps withdrawn=false, so
-- om_finish_recurring_context treats it as an owner decision and never
-- re-suggests it.

-- Memory reconciliation (om_apply_memory_reconciliation) replaces a suggestion's
-- reconciliation, which drops recurringContext, and archives the suggestions it
-- merged. The pairing must survive that, so a reconciled suggestion keeps the
-- identities in reconciliation.recurringIdentities, and the merged siblings are
-- found through supersededIds.

create or replace function public.om_recurring_identity_list(r jsonb) returns text[]
  language sql immutable set search_path to 'public' as $$
  select array_remove(array[r->'recurringContext'->>'identity'],null)||coalesce(array(
    select jsonb_array_elements_text(case when jsonb_typeof(r->'recurringIdentities')='array' then r->'recurringIdentities' else '[]'::jsonb end)),'{}')
$$;

create or replace function public.om_recurring_identities(p_user_id uuid, r jsonb) returns text[]
  language sql stable security definer set search_path to 'public' as $$
  select coalesce(array(select distinct x from unnest(public.om_recurring_identity_list(r)||coalesce((
    select array_agg(i) from canonical_memory_entries e, unnest(public.om_recurring_identity_list(e.reconciliation)) i
    where e.user_id=p_user_id and jsonb_typeof(r->'supersededIds')='array'
      and e.id::text in (select jsonb_array_elements_text(r->'supersededIds'))),'{}')) x where x is not null),'{}')
$$;

create or replace function public.om_keep_recurring_identities() returns trigger
  language plpgsql set search_path to 'public' as $$
declare kept text[] := public.om_recurring_identities(old.user_id, old.reconciliation);
begin
  if cardinality(kept)=0 or new.reconciliation->'recurringContext' is not null then return new; end if;
  new.reconciliation := coalesce(new.reconciliation,'{}'::jsonb)||jsonb_build_object('recurringIdentities',
    to_jsonb(array(select distinct x from unnest(kept||public.om_recurring_identity_list(new.reconciliation)) x)));
  return new;
end $$;

drop trigger if exists recurring_memory_keeps_identities on public.canonical_memory_entries;
create trigger recurring_memory_keeps_identities
  before update of reconciliation on public.canonical_memory_entries
  for each row when (old.reconciliation is distinct from new.reconciliation)
  execute function public.om_keep_recurring_identities();

create or replace function public.om_settle_relationship_for_memory(p_user_id uuid, r jsonb, p_kept boolean) returns void
  language plpgsql security definer set search_path to 'public' as $$
declare identities text[] := public.om_recurring_identities(p_user_id, r);
begin
  if cardinality(identities)=0 then return; end if;
  update workspace_proposal_batches b set status='superseded',resolved_at=now(),updated_at=now(),
    reason=case when p_kept then 'Kept in Memory instead.' else 'Not saved from Memory.' end
  where b.user_id=p_user_id and b.canonical_identity_key=any(identities) and b.status in ('pending','partially_approved')
    and coalesce(cardinality(b.user_edited_fields),0)=0
    and not exists(select 1 from pending_workspace_mutations m where m.user_id=p_user_id
      and m.proposal_batch_id=b.id and coalesce(cardinality(m.user_edited_fields),0)>0);
end $$;

create or replace function public.om_settle_paired_relationship_suggestion() returns trigger
  language plpgsql security definer set search_path to 'public' as $$
begin
  if old.status <> 'suggested' or new.status not in ('active','deleted') then return new; end if;
  perform public.om_settle_relationship_for_memory(new.user_id, new.reconciliation, new.status='active');
  return new;
end $$;

drop trigger if exists recurring_memory_settles_relationship on public.canonical_memory_entries;
create trigger recurring_memory_settles_relationship
  after update of status on public.canonical_memory_entries
  for each row when (old.status = 'suggested' and new.status in ('active','deleted'))
  execute function public.om_settle_paired_relationship_suggestion();

-- Approving a suggestion that updates existing memories archives the suggestion
-- instead of making it active. Reconciliation also archives merged suggestions,
-- so only the owner's "approved" event settles the Relationship suggestion here.
create or replace function public.om_settle_relationship_on_memory_approval() returns trigger
  language plpgsql security definer set search_path to 'public' as $$
declare r jsonb;
begin
  select e.reconciliation into r from canonical_memory_entries e where e.id=new.entry_id and e.user_id=new.user_id;
  if found then perform public.om_settle_relationship_for_memory(new.user_id, r, true); end if;
  return new;
end $$;

drop trigger if exists recurring_memory_approval_settles_relationship on public.canonical_memory_entry_events;
create trigger recurring_memory_approval_settles_relationship
  after insert on public.canonical_memory_entry_events
  for each row when (new.event_type = 'approved')
  execute function public.om_settle_relationship_on_memory_approval();

create or replace function public.om_settle_paired_memory_suggestion() returns trigger
  language plpgsql security definer set search_path to 'public' as $$
declare kept boolean := new.status in ('approved','partially_approved'); entry public.canonical_memory_entries;
begin
  if new.canonical_identity_key is null or new.canonical_identity_key not like 'recurring:%' then return new; end if;
  for entry in select * from canonical_memory_entries e where e.user_id=new.user_id and e.status='suggested'
    and new.canonical_identity_key=any(public.om_recurring_identities(e.user_id,e.reconciliation)) for update loop
    update canonical_memory_entries e set status=case when kept then 'archived' else 'deleted' end,
      revision=e.revision+1,last_reviewed_at=now(),updated_at=now(),
      reconciliation=case when e.reconciliation ? 'recurringContext'
        then jsonb_set(e.reconciliation,'{recurringContext}',e.reconciliation->'recurringContext'||jsonb_build_object('settledBy','relationship'))
        else e.reconciliation||jsonb_build_object('settledBy','relationship') end
    where e.id=entry.id;
    insert into canonical_memory_entry_events(user_id,entry_id,event_type,reason,source,before_json,after_json)
    values(new.user_id,entry.id,case when kept then 'archived' else 'deleted' end,
      case when kept then 'Saved as a Relationship card instead.' else 'Dismissed from Relationships.' end,
      'relationship_review',to_jsonb(entry),jsonb_build_object('status',case when kept then 'archived' else 'deleted' end));
  end loop;
  return new;
end $$;

drop trigger if exists recurring_relationship_settles_memory on public.workspace_proposal_batches;
create trigger recurring_relationship_settles_memory
  after update of status on public.workspace_proposal_batches
  for each row when (old.status in ('pending','partially_approved') and new.status in ('approved','partially_approved','rejected')
    and old.status is distinct from new.status)
  execute function public.om_settle_paired_memory_suggestion();

-- Helpers take an owner id, so only the service role may call them directly.
revoke all on function public.om_recurring_identities(uuid, jsonb) from public;
revoke all on function public.om_settle_relationship_for_memory(uuid, jsonb, boolean) from public;
grant all on function public.om_recurring_identities(uuid, jsonb) to service_role;
grant all on function public.om_settle_relationship_for_memory(uuid, jsonb, boolean) to service_role;

-- Same as the baseline, except that the earlier-decision lookup also matches
-- identities kept through Memory reconciliation.
CREATE OR REPLACE FUNCTION public.om_finish_recurring_context(p_user_id uuid, p_token uuid, p_snapshot jsonb, p_google jsonb, p_entities jsonb, p_failed boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
<<learning>>
declare j public.recurring_context_jobs; mode text; item jsonb; ref jsonb; src jsonb;
  sources jsonb; evidence jsonb; ids jsonb; quotes text; label text; kind text; identity text;
  dates date[]; scopes text[]; first_day date; last_day date; body text; status text;
  memory_id uuid; reservation jsonb; proposal_id uuid; mutation_id text; link_id uuid; locale text;
  prior public.canonical_memory_entries; metadata jsonb; new_revision integer;
  created integer:=0; proposed integer:=0; has_google boolean; memory_kind text;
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
    if label is null or length(label) not between 2 and 120 or kind not in ('person','organization','event')
      or jsonb_typeof(item->'evidence')<>'array' or jsonb_array_length(item->'evidence')>12 then
      raise exception 'RECURRING_CONTEXT_INVALID_ENTITY';
    end if;
    identity:='recurring:'||kind||':'||public.om_suggestion_text(label);
    evidence:='[]';ids:='[]';dates:='{}';scopes:='{}';quotes:='';has_google:=false;
    for ref in select value from jsonb_array_elements(item->'evidence') loop
      select value into src from jsonb_array_elements(sources) where value->>'id'=ref->>'sourceId';
      if src is null or ref->>'quote' is null or length(ref->>'quote') not between length(label) and 480
        or strpos(src->>'body',ref->>'quote')=0 or strpos(ref->>'quote',label)=0
        or (src->>'at')::timestamptz>now() then raise exception 'RECURRING_CONTEXT_INVALID_EVIDENCE'; end if;
      if ids ? (src->>'id') then continue; end if;
      ids:=ids||jsonb_build_array(src->>'id');
      dates:=array_append(dates,((src->>'at')::timestamptz at time zone 'UTC')::date);
      scopes:=array_append(scopes,src->>'scope');
      has_google:=has_google or src->>'kind'='google';
      evidence:=evidence||jsonb_build_array(jsonb_build_object('sourceType',case when src->>'kind'='chat' then 'chat' else 'calendar' end,
        'sourceId',src->>'id','sourceLabel',src->>'body','sourceHash',src->>'hash','evidenceQuote',ref->>'quote','observedAt',src->>'at','verified',true));
      if length(quotes)<600 then quotes:=quotes||case when quotes='' then '' else E'\n' end||left(ref->>'quote',250); end if;
    end loop;
    select array_agg(distinct d order by d) into dates from unnest(dates) d;
    select array_agg(distinct s) into scopes from unnest(scopes) s;
    if coalesce(cardinality(dates),0)<(case when kind='event' then 3 else 2 end)
      or (kind<>'event' and cardinality(scopes)<2) then continue; end if;
    first_day:=dates[1];last_day:=dates[cardinality(dates)];
    if kind='event' and last_day-first_day<7 then continue; end if;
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
    status:=case when mode='safe' and not has_google then 'active' else 'suggested' end;
    new_revision:=coalesce(prior.revision,0)+1;
    metadata:=jsonb_build_object('reason','Repeated dated observations','targets','[]'::jsonb,'supersededIds','[]'::jsonb,
      'sources',evidence,'recurringContext',jsonb_build_object('identity',identity,'sourceIds',ids,'generatedRevision',new_revision,'withdrawn',false));
    if prior.id is not null then
      update canonical_memory_entries e set body_md=body,status=learning.status,revision=new_revision,
        reconciliation=metadata,last_observed_at=last_day,updated_at=now() where e.id=prior.id and e.user_id=p_user_id
        returning e.id into memory_id;
    else
      insert into canonical_memory_entries(user_id,section,topic_title,topic_key,body_md,normalized_key,status,
      confidence,sensitivity,source_type,source_label,reason,created_by,first_observed_at,last_observed_at,reconciliation)
    values(p_user_id,'durable_memory',label,identity,body,identity,status,'medium','normal','system',
      'Recurring calendar and chat context','Repeated dated observations; no relationship or attendance inferred.','system',
      first_day,last_day,metadata) returning id into memory_id;
    end if;
    insert into canonical_memory_entry_events(user_id,entry_id,event_type,reason,source,before_json,after_json)
      values(p_user_id,memory_id,case when status='active' then 'auto_applied' else 'suggested' end,
        'Learned from independent dated observations.','recurring_context',
        case when prior.id is null then null else to_jsonb(prior) end,jsonb_build_object('bodyMd',body,'status',status,'revision',new_revision));
    created:=created+1;
    -- Activities are memories, not fake people/organizations. Saved or ambiguous
    -- same-name cards are never merged or overwritten by this learning lane.
    if kind='event' or exists(select 1 from workspace_contacts c where c.user_id=p_user_id
      and (public.om_suggestion_text(c.label)=public.om_suggestion_text(learning.label)
        or exists(select 1 from jsonb_each_text(c.localized_labels) a where public.om_suggestion_text(a.value)=public.om_suggestion_text(learning.label)))) then continue; end if;
    if public.om_memory_contact_is_owner(jsonb_build_object('label',label),public.om_memory_contact_owner(p_user_id)) then continue; end if;
    if exists(select 1 from workspace_proposal_batches b join pending_workspace_mutations m on m.proposal_batch_id=b.id and m.user_id=b.user_id
      where b.user_id=p_user_id and m.kind in ('create_contact','update_contact')
        and not (b.status='superseded' and b.reason='An underlying recurring-context source was changed or withdrawn.')
        and public.om_suggestion_text(coalesce(m.payload->'contact'->>'label',m.payload->'patch'->>'label'))=public.om_suggestion_text(learning.label)) then continue; end if;
    if exists(select 1 from approval_suppressions a where a.user_id=p_user_id and a.revoked_at is null
      and (a.identity_key=identity or position(public.om_suggestion_normalize(label) in public.om_suggestion_normalize(a.identity_key))>0)) then continue; end if;
    reservation:=public.om_reserve_suggestion(p_user_id,identity,'system',memory_id::text,'Add relationship: '||label,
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
  return jsonb_build_object('memories',created,'proposals',proposed);
end
$$;
