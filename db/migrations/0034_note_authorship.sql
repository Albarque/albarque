-- New assistant edits mark changed lines on owner-created notes. The server
-- sends {0} to request attribution. Persist only positive line numbers.
alter table public.notes add column assisted_lines integer[] not null default '{}';

create function public.om_track_note_assistance() returns trigger
language plpgsql set search_path to 'public' as $$
declare
  assisted boolean := 0 = any(new.assisted_lines);
  previous text[] := '{}';
  generated text[] := '{}';
begin
  if tg_op='INSERT' and not assisted then return new; end if;
  if tg_op='UPDATE' then
    if old.assisted_lines='{}' and not assisted then return new; end if;
    previous := string_to_array(old.body_md, E'\n');
    select coalesce(array_agg(lower(btrim(previous[i]))),'{}') into generated
      from unnest(old.assisted_lines) i;
  end if;
  -- Preserve moved/duplicated generated lines across later owner edits.
  -- For an assisted save trust only unchanged, previously owner-authored lines.
  select coalesce(array_agg(pos::integer order by pos),'{}') into new.assisted_lines
    from unnest(string_to_array(new.body_md, E'\n')) with ordinality as t(line,pos)
    where btrim(line)<>'' and (lower(btrim(line))=any(generated)
      or (assisted and not (line=any(previous))));
  return new;
end $$;

create trigger track_note_assistance before insert or update of body_md on public.notes
  for each row execute function public.om_track_note_assistance();

-- Exclude generated passages both at inference and when checking returned
-- quotations in the transaction. Never join fragments across a removed line.
create function public.om_owner_note_text(n public.notes) returns text
language sql immutable set search_path to 'public' as $$
  select case when n.created_by <> 'user' then ''
    when n.assisted_lines='{}' then n.body_md
    else coalesce((select string_agg(case when pos=any(n.assisted_lines) then '' else line end,E'\n' order by pos)
      from unnest(string_to_array(n.body_md,E'\n')) with ordinality as t(line,pos)), '') end
$$;
revoke all on function public.om_owner_note_text(public.notes) from public;
grant execute on function public.om_owner_note_text(public.notes) to service_role;

CREATE OR REPLACE FUNCTION public.om_claim_note_memory_learning(p_user_id uuid DEFAULT NULL::uuid) RETURNS TABLE(note_id uuid, user_id uuid, title text, body_md text, source_hash text, observed_at timestamp with time zone, token uuid)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with due as (
    select j.note_id from public.note_memory_learning_jobs j
    join public.notes n on n.id=j.note_id
    join public.workspace_settings w on w.user_id=n.user_id
    where j.run_after<=now() and j.attempts<3 and w.memory_auto_mode='safe'
      and public.om_learnable_note(n) and (p_user_id is null or n.user_id=p_user_id)
    order by j.run_after,j.note_id limit 1 for update of j skip locked
  ), claimed as (
    update public.note_memory_learning_jobs j
    set lease_token=gen_random_uuid(), run_after=now()+interval '5 minutes', attempts=j.attempts+1
    from due where j.note_id=due.note_id returning j.note_id,j.lease_token
  )
  select n.id,n.user_id,n.title,public.om_owner_note_text(n),md5(n.body_md),n.updated_at,c.lease_token
  from claimed c join public.notes n on n.id=c.note_id
$$;

CREATE OR REPLACE FUNCTION public.om_finish_note_memory_learning(p_user_id uuid, p_note_id uuid, p_token uuid, p_source_hash text, p_expected jsonb, p_entries jsonb, p_failed boolean DEFAULT false) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  source public.notes;
  expected jsonb;
  item jsonb;
  fact text;
  heading text;
  category text;
  expiry date;
  new_id uuid;
  saved integer := 0;
begin
  select * into source from public.notes where id=p_note_id and user_id=p_user_id for share;
  if not found or not public.om_learnable_note(source) or md5(source.body_md) is distinct from p_source_hash then return 0; end if;
  source.body_md := public.om_owner_note_text(source);
  perform 1 from public.note_memory_learning_jobs
    where note_id=p_note_id and lease_token=p_token and run_after>now() for update;
  if not found then return 0; end if;
  perform 1 from public.workspace_settings where user_id=p_user_id and memory_auto_mode='safe' for share;
  if not found then return 0; end if;
  if p_failed then
    update public.note_memory_learning_jobs set run_after=now()+interval '15 minutes',lease_token=null where note_id=p_note_id;
    return 0;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,141200));
  select coalesce(jsonb_agg(jsonb_build_array(id,revision) order by id),'[]') into expected
  from public.canonical_memory_entries where user_id=p_user_id and status='active';
  if expected is distinct from p_expected then
    update public.note_memory_learning_jobs set run_after=now()+interval '15 minutes',lease_token=null where note_id=p_note_id;
    return 0;
  end if;
  if jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries)>5 then
    raise exception 'NOTE_MEMORY_INVALID_RESULT';
  end if;

  -- Preserve the previous content in Memory history if its exact source was removed.
  update public.canonical_memory_entries set status='archived', revision=revision+1, updated_at=now()
  where user_id=p_user_id and status='active' and revision=1
    and reconciliation->'noteLearning'->>'noteId'=p_note_id::text
    and strpos(source.body_md,reconciliation->'noteLearning'->>'quote')=0;

  for item in select value from jsonb_array_elements(p_entries) loop
    fact := item->>'quote'; heading := item->>'title'; category := item->>'section'; expiry := null;
    if fact is null or length(fact) not between 12 and 480 or strpos(source.body_md,fact)=0
       or heading is null or length(btrim(heading)) not between 1 and 100
       or category is null or category not in ('preferences','user_profile','durable_memory') then
      raise exception 'NOTE_MEMORY_INVALID_EVIDENCE';
    end if;
    if item->>'expiresOn' is not null then
      if item->>'expiresOn' !~ '^\d{4}-\d{2}-\d{2}$' or strpos(fact,item->>'expiresOn')=0 or category<>'durable_memory' then
        raise exception 'NOTE_MEMORY_INVALID_DATE';
      end if;
      expiry := (item->>'expiresOn')::date;
    end if;

    if exists (select 1 from public.canonical_memory_entries e where e.user_id=p_user_id
      and (e.status='active' or e.reconciliation->'noteLearning'->>'noteId'=p_note_id::text)
      and lower(regexp_replace(btrim(e.body_md),'[[:space:]]+',' ','g'))=lower(regexp_replace(btrim(fact),'[[:space:]]+',' ','g'))) then
      continue;
    end if;

    insert into public.canonical_memory_entries
      (user_id,section,topic_title,topic_key,body_md,normalized_key,status,confidence,sensitivity,
       source_type,source_label,reason,created_by,first_observed_at,last_observed_at,reconciliation)
    values (p_user_id,category,heading,lower(heading),fact,md5(lower(regexp_replace(btrim(fact),'[[:space:]]+',' ','g'))),
      'active','high','normal','system',source.title,'Learned from a user-authored Note.','system',
      source.updated_at,source.updated_at,
      jsonb_build_object('reason','Learned from a user-authored Note.','targets','[]'::jsonb,'supersededIds','[]'::jsonb,
        'sources',jsonb_build_array(jsonb_build_object('sourceType','note','sourceId',source.id,'sourceLabel',source.title,
          'sourceHash',p_source_hash,'evidenceQuote',fact,'verified',true,'observedAt',source.updated_at)),
        'noteLearning',jsonb_build_object('noteId',source.id,'quote',fact,'expiresOn',expiry)))
    on conflict do nothing returning id into new_id;
    if new_id is not null then
      insert into public.canonical_memory_entry_events(user_id,entry_id,event_type,reason,source)
      values(p_user_id,new_id,'active','Learned from a user-authored Note.','note_learning');
      saved := saved + 1;
    end if;
  end loop;
  update public.note_memory_learning_jobs set run_after='infinity',lease_token=null where note_id=p_note_id;
  return saved;
end
$_$;

CREATE OR REPLACE FUNCTION public.om_agent_memory_sources(p_user_id uuid) RETURNS TABLE(source_kind text, source_id uuid, title text, body text, observed_at timestamp with time zone, content_hash text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'extensions'
    AS $$
 select 'memory',e.id,coalesce(e.topic_title,e.section),e.body_md,e.last_observed_at,md5(e.body_md)
 from public.canonical_memory_entries e where e.user_id=p_user_id and e.status='active'
 and (e.revision<>1 or not coalesce(e.reconciliation ? 'noteLearning',false) or exists(
   select 1 from public.notes n where n.id::text=e.reconciliation->'noteLearning'->>'noteId'
     and n.user_id=e.user_id and public.om_learnable_note(n)
     and strpos(public.om_owner_note_text(n),e.reconciliation->'noteLearning'->>'quote')>0))
 union all
 select 'note',n.id,n.title,n.body_md,n.created_at,md5(n.body_md)
 from public.notes n where n.user_id=p_user_id and
   (n.trust_state::text in ('approved','active') or public.om_learnable_note(n))
 union all
 select 'conversation',m.id,c.title,m.body,m.created_at,md5(m.body)
 from public.manager_conversation_messages m join public.manager_conversations c on c.id=m.conversation_id and c.user_id=m.user_id
 where m.user_id=p_user_id and c.archived_at is null
$$;
