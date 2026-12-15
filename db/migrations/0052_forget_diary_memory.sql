-- A merged body cannot be reliably split by removing quotes. Walk the versions
-- recorded by reconciliation and restore only independently active snapshots.
create function public.om_forget_diary_memory(p_user_id uuid, p_entry_ids uuid[]) returns void
language plpgsql security definer set search_path to '' as $$
declare
  affected uuid[];
  restore_rows jsonb;
  withdrawn text[];
  saved public.canonical_memory_entries;
  current_row public.canonical_memory_entries;
  after_row jsonb;
begin
  if coalesce(cardinality(p_entry_ids),0)=0 then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,141200));

  with recursive
  -- Each rewrite records its output version and the inputs it replaced or used.
  rewrites(id, revision, inputs) as materialized (
    select (e.after_json->>'id')::uuid, (e.after_json->>'revision')::int,
           jsonb_build_array(e.before_json->'suggestion') || (e.before_json->'targets')
    from public.canonical_memory_entry_events e
    where e.user_id=p_user_id and e.event_type='approved' and e.before_json ? 'suggestion'
    union all
    select e.entry_id, (keeper->>'revision')::int+1, e.before_json->'entries'
    from public.canonical_memory_entry_events e
    cross join lateral jsonb_array_elements(e.before_json->'entries') keeper
    where e.user_id=p_user_id and e.source='memory_reconciliation' and e.event_type='consolidated'
      and keeper->>'id'=e.entry_id::text
    union all
    select (out_row->>'id')::uuid, (out_row->>'revision')::int, c.before_rows
    from public.memory_notebook_changes c
    cross join lateral jsonb_array_elements(c.after_rows) out_row
    where c.user_id=p_user_id and out_row->>'status'='active'
      and exists (select 1 from jsonb_array_elements(c.before_rows) b
                  where b->>'id'=out_row->>'id' and b->>'revision'<>out_row->>'revision')
    union all
    select (b->>'id')::uuid, (a->>'revision')::int+1, jsonb_build_array(b)
    from public.memory_notebook_changes c
    cross join lateral jsonb_array_elements(c.before_rows) b
    join lateral jsonb_array_elements(c.after_rows) a on a->>'id'=b->>'id'
    where c.user_id=p_user_id and c.undone_at is not null
    union all
    select e.entry_id, (e.after_json->>'revision')::int, jsonb_build_array(e.before_json)
    from public.canonical_memory_entry_events e
    where e.user_id=p_user_id and e.source='diary_forget' and e.event_type='restored'
  ),
  -- Later ordinary edits may retain some of the merged body. Keep following
  -- the most recent rewrite unless a later restore or undo replaced it.
  lineage(root, parent, snapshot) as (
    select m.id, null::jsonb, to_jsonb(m) from public.canonical_memory_entries m
    where m.user_id=p_user_id and m.status in ('active','suggested')
    union
    select l.root, l.snapshot, i
    from lineage l
    cross join lateral (
      select r.inputs from rewrites r where r.id=(l.snapshot->>'id')::uuid
        and r.revision <= (l.snapshot->>'revision')::int
      order by r.revision desc limit 1
    ) r
    cross join lateral jsonb_array_elements(r.inputs) i
    -- All rewrites point to earlier versions. Covered matches do not rewrite
    -- the body and do not depend on the redundant suggestion.
    where i ? 'id'
  ),
  tainted(root, snapshot) as (
    select root, snapshot from lineage where (snapshot->>'id')::uuid=any(p_entry_ids)
    union
    select l.root, l.parent from lineage l join tainted t
      on l.root=t.root and l.snapshot=t.snapshot where l.parent is not null
  ),
  clean as (
    select distinct on (l.snapshot->>'id') l.snapshot
    from lineage l
    join tainted p on p.root=l.root and p.snapshot=l.parent
    join public.canonical_memory_entries m on m.id=l.root and m.user_id=p_user_id and m.status='active'
    where l.snapshot->>'status'='active'
      and exists (
        select 1 from public.canonical_memory_entries current_source
        where current_source.user_id=p_user_id and current_source.id=(l.snapshot->>'id')::uuid
          and (current_source.status='active' or (current_source.status='archived' and exists (
            select 1 from lineage input where input.root=l.root
              and input.snapshot->>'id'=current_source.id::text and input.snapshot->>'status'='active'
              and (input.snapshot->>'revision')::int=current_source.revision-1)))
      )
      and not exists (select 1 from tainted t where t.root=l.root and t.snapshot=l.snapshot)
    order by l.snapshot->>'id', (l.snapshot->>'revision')::int desc
  )
  select coalesce((select array_agg(distinct t.root) from tainted t join lineage l
           on l.root=t.root and l.snapshot=t.snapshot and l.parent is null),'{}'),
         coalesce((select jsonb_agg(snapshot) from clean),'[]')
  into affected, restore_rows;

  -- Invalidate pending reviews too. Bumping revisions prevents stale approval,
  -- receipt undo, and publication of derived recall data after the withdrawal.
  with retired as (
    update public.canonical_memory_entries
    set status='deleted', revision=revision+1, updated_at=now(), last_reviewed_at=now()
    where user_id=p_user_id and status<>'deleted' and id=any(affected||p_entry_ids)
    returning id
  )
  insert into public.canonical_memory_entry_events(user_id,entry_id,event_type,source,reason)
  select p_user_id,id,case when id=any(p_entry_ids) then 'diary_source_withdrawn' else 'deleted' end,
         'diary_forget','Owner withdrew diary memory.' from retired;

  for saved in select * from jsonb_populate_recordset(null::public.canonical_memory_entries,restore_rows) loop
    select * into current_row from public.canonical_memory_entries where user_id=p_user_id and id=saved.id;
    -- Keep newer independent live rows and respect explicit deletions.
    if not found or not (current_row.status='archived'
      or (saved.id=any(affected) and current_row.status='deleted')) then
      continue;
    end if;
    update public.canonical_memory_entries m set
      status='active', body_md=saved.body_md, normalized_key=saved.normalized_key,
      section=saved.section, topic_title=saved.topic_title,
      topic_key=case when exists(select 1 from public.canonical_memory_entries a
        where a.user_id=p_user_id and a.status='active' and a.topic_key=saved.topic_key)
        then saved.topic_key||':'||saved.id::text else saved.topic_key end,
      reconciliation=saved.reconciliation, target_entry_id=saved.target_entry_id,
      sensitivity=saved.sensitivity, confidence=saved.confidence, reason=saved.reason,
      first_observed_at=saved.first_observed_at, last_observed_at=saved.last_observed_at,
      revision=m.revision+1, updated_at=now(), last_reviewed_at=now()
    where m.user_id=p_user_id and m.id=saved.id
    returning to_jsonb(m.*) into after_row;
    insert into public.canonical_memory_entry_events(user_id,entry_id,event_type,source,before_json,after_json,reason)
    values(p_user_id,saved.id,'restored','diary_forget',to_jsonb(saved),after_row,'Restored independently saved memory.');
  end loop;

  -- Covered matches leave the independent body intact, but can copy the diary
  -- quote into source metadata read by notebook inference. Old snapshots may
  -- still carry a quote removed by an earlier withdrawal.
  select p_entry_ids::text[]||coalesce(array_agg(e.entry_id::text),'{}') into withdrawn
  from public.canonical_memory_entry_events e
  where e.user_id=p_user_id and e.source='diary_forget' and e.event_type='diary_source_withdrawn';
  update public.canonical_memory_entries m set
    reconciliation=jsonb_set(m.reconciliation,'{sources}',(
      select coalesce(jsonb_agg(s order by n),'[]')
      from jsonb_array_elements(m.reconciliation->'sources') with ordinality as source(s,n)
      where not coalesce(s->>'entryId'=any(withdrawn),false)
    )), revision=m.revision+1, updated_at=now()
  where m.user_id=p_user_id and m.status in ('active','suggested')
    and exists (select 1 from jsonb_array_elements(m.reconciliation->'sources') s
                where s->>'entryId'=any(withdrawn));
end $$;

revoke all on function public.om_forget_diary_memory(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.om_forget_diary_memory(uuid, uuid[]) to service_role;
