CREATE OR REPLACE FUNCTION public.om_edit_memory_notebook(p_user_id uuid, p_revision integer, p_edit jsonb, p_job_id uuid DEFAULT NULL::uuid, p_token uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
#variable_conflict use_variable
declare n public.memory_notebooks; g jsonb; members jsonb; e public.canonical_memory_entries;
 gid text:=p_edit->>'groupId'; action text:=p_edit->>'action'; groups jsonb; member jsonb; section_id text;
 old_reconciling text:=current_setting('openmanager.reconciling',true);
begin
 perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,141200));
 -- Calls with worker metadata must not enter an owner edit branch.
 if (p_job_id is not null or p_token is not null) and action is distinct from 'organize'
  then raise exception 'MEMORY_INVALID_ACTION'; end if;
 if action='organize' and (p_job_id is null or p_token is null or not exists(
  select 1 from public.memory_reconciliation_jobs where id=p_job_id and user_id=p_user_id
   and status='running' and lease_token=p_token and lease_expires_at>now())) then raise exception 'MEMORY_STALE_LEASE'; end if;
 insert into public.memory_notebooks(user_id,revision) values(p_user_id,0) on conflict do nothing;
 select * into n from public.memory_notebooks where user_id=p_user_id for update;
 if n.revision is distinct from p_revision then raise exception 'MEMORY_STALE_REVIEW'; end if;
 groups:=n.groups; members:=n.members;
 if action in ('rename','reorder') then
  if gid in ('user_profile','preferences','other') then raise exception 'MEMORY_FIXED_GROUP'; end if;
  if not exists(select 1 from jsonb_array_elements(groups) x where x->>'id'=gid) then raise exception 'MEMORY_INVALID_GROUP'; end if;
  if action='rename' then
   if coalesce(length(trim(p_edit->>'title')),0) not between 1 and 80 then raise exception 'MEMORY_INVALID_GROUP'; end if;
   select jsonb_agg(case when x->>'id'=gid then x||jsonb_build_object('title',trim(p_edit->>'title'),'manual',true) else x end) into groups from jsonb_array_elements(groups) x;
  else
   if jsonb_typeof(p_edit->'ids')<>'array' or jsonb_array_length(p_edit->'ids')<>jsonb_array_length(groups)
    or (select count(distinct x) from jsonb_array_elements_text(p_edit->'ids') x)<>jsonb_array_length(groups)
    or exists(select 1 from jsonb_array_elements_text(p_edit->'ids') x where not exists(select 1 from jsonb_array_elements(groups) y where y->>'id'=x))
    then raise exception 'MEMORY_INVALID_GROUP'; end if;
   select coalesce(jsonb_agg(x||jsonb_build_object('position',a.ord,'manual',true) order by a.ord),'[]') into groups
    from jsonb_array_elements(groups) x join jsonb_array_elements_text(p_edit->'ids') with ordinality a(id,ord) on x->>'id'=a.id;
  end if;
 elsif action in ('move','organize') then
  select * into e from public.canonical_memory_entries where user_id=p_user_id and id=(p_edit->>'entryId')::uuid for update;
  if not found or e.status<>'active' or e.revision is distinct from (p_edit->>'entryRevision')::integer
   or e.section not in ('user_profile','preferences','durable_memory') then raise exception 'MEMORY_STALE_REVIEW'; end if;
  if gid is null or gid !~ '^[a-z][a-z0-9_-]{0,63}$' then raise exception 'MEMORY_INVALID_GROUP'; end if;
  if action='organize' and exists(select 1 from jsonb_array_elements(members) x where x->>'entryId'=e.id::text and x->>'manual'='true') then return to_jsonb(n); end if;
  if gid not in ('user_profile','preferences','other') and not exists(select 1 from jsonb_array_elements(groups) x where x->>'id'=gid) then
   if action<>'organize' or coalesce(length(trim(p_edit->>'groupTitle')),0) not between 1 and 80 then raise exception 'MEMORY_INVALID_GROUP'; end if;
   groups:=groups||jsonb_build_array(jsonb_build_object('id',gid,'title',trim(p_edit->>'groupTitle'),'position',jsonb_array_length(groups),'manual',false));
  end if;
  if action='organize' and (length(coalesce(p_edit->>'summary',''))>240 or
   (coalesce(p_edit->>'summary','')<>'' and position(p_edit->>'summary' in e.body_md)=0)) then raise exception 'MEMORY_INVALID_SUMMARY'; end if;
  section_id:=case when gid in ('user_profile','preferences') then gid else 'durable_memory' end;
  if section_id<>e.section or action='move' then
   perform set_config('openmanager.reconciling','on',true);
   update public.canonical_memory_entries set section=section_id,revision=revision+1,updated_at=now()
    where id=e.id and user_id=p_user_id;
   insert into public.canonical_memory_entry_events(user_id,entry_id,event_type,before_json,after_json,reason,source)
    values(p_user_id,e.id,'organized',to_jsonb(e),jsonb_build_object('section',section_id,'revision',e.revision+1),
     'Moved memory to its appropriate group.','memory_notebook');
   e.revision:=e.revision+1;
  end if;
  select coalesce(jsonb_agg(x),'[]') into members from jsonb_array_elements(members) x where x->>'entryId'<>e.id::text;
  member:=jsonb_build_object('entryId',e.id,'groupId',gid,'revision',e.revision,'summary',case when action='organize' then coalesce(p_edit->>'summary','') else '' end,'manual',action='move');
  members:=members||jsonb_build_array(member);
 else raise exception 'MEMORY_INVALID_ACTION';
 end if;
 update public.memory_notebooks set groups=groups,members=members,revision=revision+1,updated_at=now()
  where user_id=p_user_id returning * into n;
 perform set_config('openmanager.reconciling',coalesce(old_reconciling,''),true);
 return to_jsonb(n);
end $_$;
